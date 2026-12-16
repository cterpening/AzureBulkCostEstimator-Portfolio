"""Fictional Defender for Cloud forecasts in the offline mobile planner."""

import csv
import json
from io import StringIO

from check_retail import CHECKED, _page, _price
from check_reviews import _csv, _rows

SERVICE = "Defender for Cloud"
# SKU, unit, product, API SKU, meter, API unit, synthetic price, quantity,
# reading and independently calculated cents. Each row is a distinct workload.
SCENARIOS = [
    (
        "Defender for Servers Plan 1",
        "server-hour",
        "Servers",
        "Standard P1",
        "Standard P1 Node",
        "1/Hour",
        0.01,
        1,
        40,
        40,
    ),
    (
        "Defender for Servers Plan 2",
        "server-hour",
        "Servers",
        "Standard P2",
        "Standard P2 Node",
        "1/Hour",
        0.03,
        2,
        20,
        120,
    ),
    (
        "Storage per account",
        "storage account-hour",
        "Storage",
        "Standard",
        "Standard Node",
        "1/Hour",
        0.02,
        1,
        15,
        30,
    ),
    (
        "Storage per account (730 h)",
        "storage account-month",
        "Storage",
        "Standard",
        "Standard Node",
        "1/Hour",
        0.02,
        1,
        1,
        1460,
    ),
    (
        "Storage excess above 73M per account",
        "million excess storage transactions",
        "Storage",
        "Standard",
        "Standard Transactions",
        "1M",
        0.25,
        1,
        75 - 73,
        50,
    ),
    (
        "Blob malware scanning",
        "GB scanned",
        "Storage",
        "Malware Scanning",
        "Malware Scanning Data Ingested",
        "1 GB",
        0.25,
        1,
        14,
        350,
    ),
    (
        "Containers worker protection",
        "worker vCore-hour",
        "Containers",
        "Standard vCore",
        "Standard vCore vCore Pack",
        "1/Hour",
        0.05,
        4,
        7,
        140,
    ),
    (
        "Containers excess image assessments",
        "image digest scan",
        "Containers",
        "Standard Images",
        "Standard Images",
        "1",
        0.3,
        1,
        84 - 20 * 4,
        120,
    ),
    (
        "Key Vault per vault",
        "protected vault-hour",
        "Key Vault",
        "Per node Std",
        "Per node Std Node",
        "1/Hour",
        0.001,
        2,
        115,
        23,
    ),
    (
        "Key Vault per vault (730 h)",
        "protected vault-month",
        "Key Vault",
        "Per node Std",
        "Per node Std Node",
        "1/Hour",
        0.001,
        2,
        1,
        146,
    ),
    (
        "AI Services after trial",
        "1K protected tokens",
        "AI Services",
        "Standard",
        "Standard Tokens",
        "1K",
        0.004,
        1,
        250,
        100,
    ),
]


def _fixtures():
    requests = []
    answers = []
    ids = {}
    for sku, unit, family, name, meter, measure, rate, *_ in SCENARIOS:
        region = (
            "Global"
            if family == "AI Services"
            else "westus"
            if family == "Key Vault"
            else "eastus"
        )
        request = {"service": SERVICE, "sku": sku, "unit": unit, "region": region}
        requests.append(request)
        item = dict(
            _price(ids.setdefault(meter, 980 + len(ids)), rate),
            serviceName="Microsoft Defender for Cloud",
            productName="Microsoft Defender for " + family,
            skuName=name,
            meterName=meter,
            unitOfMeasure=measure,
            armRegionName="eastus" if family == "Key Vault" else "Global",
        )
        entry = {"request": request, "checkedAt": CHECKED, "item": item}
        if region != item["armRegionName"]:
            entry["regionalItem"] = dict(
                item, armRegionName=region, isPrimaryMeterRegion=False
            )
        answers.append(entry)
    return requests, answers


def _open_batch(pg, requests, upload, submit):
    rows, cents = [], 0
    for i in range(10000):
        j = i % len(requests)
        quantity, usage, cost = SCENARIOS[j][-3:]
        cents += cost
        rows.append(
            dict(
                requests[j],
                id=f"work-{i}",
                name=f"Workload {i}",
                quantity=quantity,
                usage=usage,
                included=0,
                rate=None,
                source="missing",
            )
        )
    plan = {
        "version": 1,
        "baseline": None,
        "project": {"name": "Fictional security review", "budget": None, "rows": rows},
    }
    upload(pg, "workloads.json", json.dumps(plan).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    return cents


def _change(pg, rows, upload, download, submit):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    pg.check("#share-rates")
    records = _csv(download(pg, "#submit"))
    assert len(records) == 10000
    for r, saved in zip(records, rows, strict=True):
        assert r["Planner row ID"] == saved["id"] and r["SKU"] == saved["sku"]
        assert r["Billing unit"] == saved["unit"]
        assert r["Matched meter ID"] == saved["matchedMeter"]
        assert r["Lookup checked UTC"] == CHECKED
        assert r["Primary meter region"] == saved.get("primaryRegion", "")
        assert float(r["USD per unit"]) == saved["rate"]
    # A shortened account period needs the actual hourly rate.
    usage = "Monthly usage" if "Monthly usage" in records[0] else "Usage each"
    records[3][usage] = "0.5"
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=records[0].keys())
    writer.writeheader()
    writer.writerows(reversed(records))
    upload(pg, "changed.csv", output.getvalue().encode(), "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)


def run_defender_cloud(new, upload, download, submit):
    pg = _page(new, 390)
    requests, answers = _fixtures()
    cents = _open_batch(pg, requests, upload, submit)
    assert json.loads(download(pg, "#retail-requests")) == {
        "kind": "azure-retail-requests-v1",
        "meters": requests,
    }
    result = {"kind": "azure-retail-results-v1", "results": list(reversed(answers))}
    upload(pg, "prices.json", json.dumps(result).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    assert pg.evaluate("modal.scrollWidth<=modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    rows = _rows(pg, download)
    assert len(rows) == 10000
    for i, r in enumerate(rows):
        answer = answers[i % len(answers)]
        assert r["id"] == f"work-{i}" and r["source"] == "lookup"
        assert r["matchedMeter"] == answer["item"]["meterId"]
        assert r["checkedAt"] == CHECKED and r["region"] == answer["request"]["region"]
        if "regionalItem" in answer:
            assert r["primaryRegion"] == answer["item"]["armRegionName"]
    _change(pg, rows, upload, download, submit)
    changed = _rows(pg, download)
    assert changed[:3] == rows[:3] and changed[4:] == rows[4:]
    assert changed[3]["usage"] == 0.5 and changed[3]["rate"] is None
    assert changed[3]["previousRate"]["rate"] == 14.6
    assert pg.inner_text("#monthly") == f"${(cents - 1460) / 100:,.2f}"
    pg.close()
    print(
        "10,000 Defender readings retained all 11 billing offers. A partial storage return put its price on hold."
    )
