"""Mobile Logic Apps Standard storage, standalone links and bulk Excel returns."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price
from check_reviews import _rows

SERVICE = "Logic Apps"
CAPACITY = "GB-month of workflow storage"
OPERATIONS = "10K storage operations"
GROUP = "Shared Hot LRS scale"
BANDS = "51200=0.05 | 512000=0.03"


def _existing_account(new, upload, download, submit):
    pg = _page(new, 390)
    rows = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source\n"
        "standard,Workflow host,Logic Apps,eastus,Standard plan,1,vCPU-hour,20,0,0.35,manual\n"
        "table,Workflow state,Table Storage,eastus,Standard LRS,1,GB-month,10,0,0.05,manual\n"
        "queue,Queue writes,Queue Storage,eastus,GPv2 LRS Class 1,1,10K operations,2.5,0,0.04,manual\n"
    )
    upload(pg, "storage.csv", rows.encode())
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "$7.60"
    pg.click("#review-charges")
    for label, target in [
        ("Workflow storage", "table"),
        ("Storage operations", "queue"),
    ]:
        pg.select_option("#review-service", SERVICE)
        pg.fill("#review-search", label)
        assert pg.inner_text("#review-label") == label
        pg.select_option("#review-action", "link")
        pg.select_option("#review-target", target)
        assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
        submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    assert [r["id"] for r in rows] == ["standard", "table", "queue"]
    assert {c["link"] for c in rows[0]["checks"]} == {"table", "queue"}
    assert pg.inner_text("#monthly") == "$7.60"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.close()


def _inventory():
    requests = []
    results = []
    rows = []

    def add(sku, unit, usage, meter, **fields):
        request = {"service": SERVICE, "sku": sku, "region": "eastus", "unit": unit}
        requests.append(request)
        answers = {"request": request, "item": meter, "checkedAt": CHECKED, **fields}
        results.append(answers)
        rows.append(dict(request, usage=usage, rate=None, source="missing"))

    q = dict(
        _price(610, 0.12),
        productId="DZH318Z0BNZ4",
        productName="Queues v2",
        skuName="Standard LRS",
        meterName="LRS Class 1 Operations",
        unitOfMeasure="10K",
    )
    add("Workflow queues GPv2 LRS Class 1", OPERATIONS, 12500 / 10000, q)

    table = dict(
        _price(611, 0.05),
        productId="DZH318Z0BNZ5",
        productName="Tables",
        skuName="Standard LRS",
        meterName="Read Operations",
        unitOfMeasure="10K",
        armRegionName="Global",
    )
    add(
        "Workflow tables Standard ZRS read",
        OPERATIONS,
        20,
        table,
        regionalItem=dict(
            table,
            skuName="Standard ZRS",
            armRegionName="eastus",
            isPrimaryMeterRegion=False,
        ),
    )

    share = dict(
        _price(612, 0.09),
        productId="DZH318Z0BP0B",
        productName="Files",
        skuName="Standard LRS",
        meterName="LRS Data Stored",
        unitOfMeasure="1 GB/Month",
        armRegionName="Global",
    )
    add(
        "Workflow files transaction optimized LRS",
        CAPACITY,
        100,
        share,
        regionalItem=dict(share, armRegionName="eastus", isPrimaryMeterRegion=False),
    )

    rows.append(
        {
            "service": SERVICE,
            "region": "eastus",
            "sku": "Quoted extra requests",
            "unit": OPERATIONS,
            "usage": 5,
            "source": "manual",
            "rate": 0.14,
            "checkedAt": CHECKED,
            "quoteUntil": EXPIRES,
            "quoteRef": "Synthetic storage quote",
        }
    )
    primary = [
        dict(
            _price(613, rate),
            productId="DZH318Z0BNZJ",
            productName="Blob Storage",
            skuName="Hot LRS",
            meterName="Hot LRS Data Stored",
            unitOfMeasure="1 GB/Month",
            tierMinimumUnits=start,
        )
        for start, rate in [(0, 0.08), (51200, 0.05), (512000, 0.03)]
    ]
    paired = [
        dict(
            i,
            productName="General Block Blob v2",
            productId="DZH318Z0BPH7",
            isPrimaryMeterRegion=False,
        )
        for i in primary
    ]
    add(
        "Workflow blobs GPv2 Hot LRS",
        CAPACITY,
        60,
        primary[0],
        tiers=primary[1:],
        regionalItem=paired[0],
        regionalTiers=paired[1:],
    )
    rows[-1]["scope"] = GROUP
    rows.extend(rows[-1].copy() for _ in range(9995))
    for i, r in enumerate(rows):
        r.update(id=f"item-{i:05d}", name=f"Entry {i:05d}", quantity=1, included=0)
    data = {
        "version": 1,
        "baseline": None,
        "project": {"name": "Fictional storage", "budget": None, "rows": rows},
    }
    return data, requests, results


def _workbook(pg, download, rows):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    cells = list(sheet.iter_rows(min_row=6, max_row=10005))
    for line, row in zip(cells, rows, strict=True):
        record = dict(zip(headers, (cell.value for cell in line), strict=True))
        assert (
            record["Planner row ID"] == row["id"]
            and record["Billing unit"] == row["unit"]
        )
        if row.get("bands"):
            assert (
                record["Pricing group"] == GROUP and record["Additional tiers"] == BANDS
            )
    # Edit volume after a sort. Only that ID should change. Even at this
    # size, all workflows use one graduated schedule and one set of tiers.
    for left, right in zip(cells[:5000], reversed(cells[5000:]), strict=True):
        for x, y in zip(left, right, strict=True):
            x.value, y.value = y.value, x.value
    usage = "Monthly usage" if "Monthly usage" in headers else "Usage each"
    cells[0][headers.index(usage)].value = 100
    output = BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()


def run_workflow_storage(new, upload, download, submit):
    _existing_account(new, upload, download, submit)
    pg = _page(new, 390)
    data, requests, results = _inventory()
    upload(pg, "workflow.json", json.dumps(data).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    assert json.loads(download(pg, "#retail-requests"))["meters"] == requests
    payload = json.dumps(
        {"kind": "azure-retail-results-v1", "results": list(reversed(results))}
    )
    upload(pg, "workflow-prices.json", payload.encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "9,999 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    cents = 15 + 100 + 900 + 70 + 51200 * 8 + 460800 * 5 + (9996 * 60 - 512000) * 3
    assert pg.inner_text("#monthly") == "$" + f"{cents / 100:,.2f}"
    rows = _rows(pg, download)
    assert len(rows) == 10_000 and rows[3]["quoteRef"] == "Synthetic storage quote"
    assert rows[1]["primaryRegion"] == rows[2]["primaryRegion"] == "Global"
    for i, row in enumerate(rows):
        assert row["id"] == f"item-{i:05d}"
        if i >= 4:
            assert row["scope"] == GROUP and row["bands"] == BANDS
            assert (
                row["source"] == "lookup"
                and row["matchedMeter"] == results[3]["item"]["meterId"]
            )
    upload(pg, "sorted.xlsx", _workbook(pg, download, rows), "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)
    rows[-1]["usage"] = 100
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == "$" + f"{(cents + 120) / 100:,.2f}"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    for original, held in zip(rows, _rows(pg, download), strict=True):
        assert held["id"] == original["id"] and held["rate"] is None
        assert held["previousRate"]["reason"] == "expired"
        assert held["previousRate"].get("bands") == original.get("bands")
    pg.close()
    print(
        "10,000 Logic Apps storage rows retained all three blob tiers, linked accounts and separate operations."
    )
