"""Offline Automation, ledger and DNS policy checks with fictional prices."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price
from check_reviews import _csv, _rows

AUTOMATION = "Automation"
LEDGER = "Confidential Ledger"
POLICY = "DNS Security Policy"
GROUP = "One eligible subscription"
NODE = "Non-Azure nodes (full month)"
STORAGE = "Storage above 100 GB per ledger"
DOMAINS = "Full 1K domain groups (full month)"


def _fixtures():
    rows, results = [], []

    def add(
        service,
        region,
        sku,
        unit,
        quantity,
        usage,
        api,
        product,
        product_id,
        name,
        meter,
        measure,
        rate,
    ):
        request = {"service": service, "region": region, "sku": sku, "unit": unit}
        item = dict(
            _price(740 + len(results), rate),
            serviceName=api,
            productName=product,
            productId=product_id,
            skuName=name,
            meterName=meter,
            unitOfMeasure=measure,
            armRegionName=region,
        )
        rows.append(
            dict(
                request,
                quantity=quantity,
                usage=usage,
                included=0,
                source="missing",
                rate=None,
            )
        )
        results.append({"request": request, "item": item, "checkedAt": CHECKED})

    ledger = "Azure confidential ledger"
    add(
        LEDGER,
        "eastus",
        "Ledger instance",
        "instance-hour",
        2,
        10,
        ledger,
        ledger,
        "DZH318Z0HC1C",
        "Standard",
        "Standard Instance",
        "1 Hour",
        0.375,
    )
    add(
        LEDGER,
        "eastus",
        STORAGE,
        "GB-month",
        1,
        80,
        ledger,
        ledger,
        "DZH318Z0HC1C",
        "Additional Storage",
        "Additional Storage Data Stored",
        "1 GB/Month",
        0.25,
    )
    for i in range(1, 5):
        add(
            POLICY,
            f"Zone {i}",
            "Queries with rules configured",
            "million queries",
            1,
            2.5,
            "Azure DNS",
            "Azure DNS",
            "DZH318Z0BNX0",
            "DNS Security Policy Queries",
            "DNS Security Policy Queries",
            "1M",
            i / 5,
        )
        add(
            POLICY,
            f"Zone {i}",
            DOMAINS,
            "1K listed domains-month",
            1,
            3,
            "Azure DNS",
            "Azure DNS",
            "DZH318Z0BNX0",
            "DNS Security Policy Domains",
            "DNS Security Policy Domains Managed Domain",
            "1",
            i / 2,
        )
    add(
        AUTOMATION,
        "Global",
        NODE,
        "registered node-month",
        1,
        1,
        AUTOMATION,
        "Configuration Management",
        "DZH318Z0BQF4",
        "Non-Azure",
        "Non-Azure Node",
        "1/Month",
        0,
    )
    results[-1]["tiers"] = [
        dict(results[-1]["item"], tierMinimumUnits=5, retailPrice=1.23, unitPrice=1.23)
    ]
    rows[-1]["scope"] = GROUP
    rows.extend(rows[-1].copy() for _ in range(9989))
    for i, r in enumerate(rows):
        r.update(id=f"op-{i:05d}", name=f"Example {i:05d}")
    return rows, results


def _open(pg, rows, upload, submit):
    plan = {
        "version": 1,
        "baseline": None,
        "project": {"name": "Sample operations", "budget": None, "rows": rows},
    }
    upload(pg, "operations.json", json.dumps(plan).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)


def _drafts(new, upload, download, submit, inputs):
    pg = _page(new, 390)
    automation = dict(
        inputs[-1], unit="job minute", sku="Process automation", scope="Runtime minutes"
    )
    sources = [inputs[0], inputs[8], automation]
    _open(pg, sources, upload, submit)
    pg.click("#review-charges")
    for source, label in zip(
        sources,
        ["Additional ledger storage", "Domain lists", "Non-Azure configuration nodes"],
        strict=True,
    ):
        pg.select_option("#review-service", source["service"])
        pg.fill("#review-search", label)
        assert pg.inner_text("#review-label") == label
        pg.select_option("#review-action", "draft")
        assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
        submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    assert len(rows) == 6
    by_id = {r["id"]: r for r in rows}
    for owner, expected in zip(
        rows[:3], [inputs[1], inputs[9], inputs[-1]], strict=True
    ):
        child = by_id[owner["checks"][0]["link"]]
        assert child["parentService"] == owner["service"]
        for key in ("service", "unit", "sku", "region"):
            assert child[key] == expected[key]
        assert child["quantity"] is None and child["usage"] is None
        assert child["rate"] is None and not child.get("scope")
    pg.close()


def _workbook(pg, rows, download):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    lines = list(sheet.iter_rows(min_row=6, max_row=10005))
    for line, r in zip(lines, rows, strict=True):
        rec = dict(zip(headers, (c.value for c in line), strict=True))
        assert rec["Planner row ID"] == r["id"] and rec["Billing unit"] == r["unit"]
        assert (
            rec["Region"] == r["region"]
            and rec["Matched meter ID"] == r["matchedMeter"]
        )
        if r["service"] == AUTOMATION:
            assert rec["Additional tiers"] == "5=1.23" and rec["Pricing group"] == GROUP
    for a, b in zip(lines[:5000], reversed(lines[5000:]), strict=True):
        for x, y in zip(a, b, strict=True):
            x.value, y.value = y.value, x.value
    usage = headers.index(
        "Monthly usage" if "Monthly usage" in headers else "Usage each"
    )
    lines[0][usage].value = 0.5
    lines[-2][usage].value = 81
    lines[-4][usage].value = 0.25
    out = BytesIO()
    book.save(out)
    book.close()
    return out.getvalue()


def run_operations(new, upload, download, submit):
    inputs, results = _fixtures()
    _drafts(new, upload, download, submit, inputs)
    pg = _page(new, 390)
    _open(pg, inputs, upload, submit)
    pg.click("#retail")
    requests = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(requests) == 11 and requests == [r["request"] for r in results]
    payload = {"kind": "azure-retail-results-v1", "results": list(reversed(results))}
    upload(pg, "rates.json", json.dumps(payload).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # One subscription grant, two ledger instances, one excess reading
    # and four distinct zone-specific domain and query rates.
    cents = (9990 - 5) * 123 + 750 + 80 * 25 + 2000
    assert pg.inner_text("#monthly") == "$" + f"{cents / 100:,.2f}"
    rows = _rows(pg, download)
    assert len(rows) == 10000
    for i, r in enumerate(rows):
        assert r["id"] == inputs[i]["id"] and r["source"] == "lookup"
        assert r["matchedMeter"] == results[min(i, 10)]["item"]["meterId"]
        assert r["checkedAt"] == CHECKED and r["validUntil"] == EXPIRES
    upload(pg, "sorted.xlsx", _workbook(pg, rows, download), "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,997"
    changes = pg.locator("[data-choice]")
    assert changes.count() == 3
    for i in range(3):
        changes.nth(i).check()
    submit(pg)
    assert (
        pg.inner_text("#monthly") == "$46.25"
        and pg.inner_text("#sum-label") == "Priced subtotal"
    )
    edited = _rows(pg, download)
    assert edited[1]["usage"] == 81 and edited[1]["rate"] == 0.25
    assert edited[3]["usage"] == 0.25 and edited[3]["rate"] is None
    assert edited[3]["previousRate"]["reason"] == "unverified"
    assert edited[-1]["usage"] == 0.5
    pg.click("#export")
    pg.select_option("#format", "csv")
    report = _csv(download(pg, "#submit"))
    items = [r for r in report if r["Record"] == "Item"]
    assert [r["ID"] for r in items] == [r["id"] for r in rows]
    assert all(not r["MonthlyUSD"] and not r["BilledUnits"] for r in items[10:])
    assert report[-1]["IncompleteRows"] == "9991"
    pg.clock.fast_forward(60000)
    assert pg.inner_text("#monthly") == "—"
    for i, (original, held) in enumerate(zip(rows, _rows(pg, download), strict=True)):
        assert held["id"] == original["id"] and held["rate"] is None
        prior = held["previousRate"]
        assert prior["matchedMeter"] == original["matchedMeter"]
        assert prior["reason"] == ("unverified" if i == 3 else "expired")
        assert prior.get("bands") == original.get("bands")
    pg.close()
    print(
        "Automation, ledger and four DNS billing zones survived a sorted 10,000-row workbook. Incomplete groups and expired prices stayed out of costs."
    )
