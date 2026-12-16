"""Check regional Cosmos DB prices against fictional Global primary meters."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_retail import EXPIRES, _page, _response

THROUGHPUT = "Manual throughput, single write region"
STORAGE = "Transactional storage"


def _pair(number, meter, unit, rate):
    primary = {
        "serviceName": "Azure Cosmos DB",
        "productName": "Azure Cosmos DB",
        "skuName": "RUs",
        "meterName": meter,
        "unitOfMeasure": unit,
        "armRegionName": "Global",
        "meterId": f"00000000-0000-4000-8000-{number:012d}",
        "type": "Consumption",
        "isPrimaryMeterRegion": True,
        "currencyCode": "USD",
        "retailPrice": rate,
        "unitPrice": rate,
        "tierMinimumUnits": 0,
        "effectiveStartDate": "2026-01-01T00:00:00Z",
        "effectiveEndDate": EXPIRES,
    }
    regional = dict(primary, armRegionName="eastus", isPrimaryMeterRegion=False)
    return regional, primary


def _enter(pg, submit, sku, unit, quantity, usage, pair):
    regional, primary = pair
    pg.click("#first-add" if sku == THROUGHPUT else "#add")
    pg.select_option("#service", "Cosmos DB")
    pg.fill("#resource", sku)
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label=f"{sku} · {unit}")
    pg.fill("#quantity", str(quantity))
    pg.fill("#usage", str(usage))
    assert pg.is_enabled("#vm-url")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    if sku == THROUGHPUT:
        for invalid in [
            [primary],
            [regional],
            [dict(regional, armRegionName="westus2"), primary],
            [regional, dict(primary, retailPrice=1, unitPrice=1)],
            [regional, dict(primary, effectiveStartDate="2026-02-01T00:00:00Z")],
        ]:
            pg.fill("#json-rate", _response(*invalid))
            pg.click("#apply-price")
            assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(*(pair if sku == THROUGHPUT else pair[::-1])))
    pg.click("#apply-price")
    assert not pg.is_visible("#error"), pg.inner_text("#error")
    assert float(pg.input_value("#rate")) == primary["unitPrice"]
    assert primary["meterId"] in pg.inner_text("#price-note")
    submit(pg)


def _check_evidence(records, rows):
    assert len(records) == 2
    for record, row in zip(records, rows, strict=True):
        assert record["Planner row ID"] == row["id"]
        assert record["Region"] == row["region"] == "eastus"
        assert record["Primary meter region"] == row["primaryRegion"] == "Global"
        assert record["Matched meter ID"] == row["matchedMeter"]
        assert record["Billing unit"] == row["unit"]
        assert float(record["USD per unit"]) == row["rate"]
        assert record["Rate source"] == row["source"] == "lookup"


def _reorder(data, fmt, rows):
    if fmt == "csv":
        records = list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))
        _check_evidence(records, rows)
        stream = StringIO()
        writer = csv.DictWriter(stream, fieldnames=records[0].keys())
        writer.writeheader()
        writer.writerows(reversed(records))
        return stream.getvalue().encode("utf-8-sig")
    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Inventory"]
    headings = [cell.value for cell in sheet[5]]
    records = [
        dict(zip(headings, values, strict=True))
        for values in sheet.iter_rows(min_row=6, values_only=True)
    ]
    _check_evidence(records, rows)
    for a, b in zip(sheet[6], sheet[7], strict=True):
        a.value, b.value = b.value, a.value
    output = BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()


def run_cosmos(new, upload, download, submit):
    pg = _page(new, 390)
    blocks = _pair(1, "100 RU/s", "1/Hour", 0.125)
    storage = _pair(2, "Data Stored", "1 GB/Month", 0.20)
    # 400 RU/s provisioned for 20 hours, plus 25 GB-months of data.
    _enter(pg, submit, THROUGHPUT, "100 RU/s-hour", 4, 20, blocks)
    assert pg.inner_text("#monthly") == "$10.00"
    _enter(pg, submit, STORAGE, "GB-month of data", 1, 25, storage)
    assert pg.inner_text("#monthly") == "$15.00"
    _, child = json.loads(download(pg, "#save"))["project"]["rows"]
    pg.click("#review-charges")
    pg.fill("#review-search", STORAGE)
    assert pg.inner_text("#review-label") == STORAGE
    pg.select_option("#review-action", "link")
    pg.select_option("#review-target", child["id"])
    submit(pg)
    pg.click("#cancel")
    assert pg.inner_text("#coverage-summary") == "1 open · 1 linked · 0 excluded"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    data = download(pg, "#save")
    project = json.loads(data)["project"]
    rows = project["rows"]
    assert rows[0]["checks"][0]["link"] == rows[1]["id"]
    for row, (_, primary) in zip(rows, (blocks, storage), strict=True):
        assert row["region"] == "eastus" and row["primaryRegion"] == "Global"
        assert row["matchedMeter"] == primary["meterId"]
        assert row["checkedAt"] == "2026-03-02T11:00:00.000Z"
        assert row["validUntil"] == EXPIRES and row["rate"] == primary["unitPrice"]
    pg.close()

    pg = _page(new, 390)
    upload(pg, "cosmos.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"] == project
    for fmt in ("xlsx", "csv"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        returned = _reorder(download(pg, "#submit"), fmt, rows)
        upload(pg, "cosmos." + fmt, returned, "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == "2"
        submit(pg)
        assert json.loads(download(pg, "#save"))["project"] == project
        assert pg.inner_text("#monthly") == "$15.00"

    # A user-supplied replacement has no primary retail meter. It remains
    # valid when the independent storage lookup reaches its deadline.
    pg.click(f'#lines tr[data-id="{rows[0]["id"]}"] button[data-do="edit"]')
    pg.fill("#rate", "0.25")
    submit(pg)
    manual, unchanged = json.loads(download(pg, "#save"))["project"]["rows"]
    assert manual["source"] == "manual" and manual["rate"] == 0.25
    assert not {"primaryRegion", "matchedMeter", "validUntil"}.intersection(manual)
    assert unchanged == rows[1] and pg.inner_text("#monthly") == "$25.00"
    pg.clock.fast_forward(60_000)
    current, held = json.loads(download(pg, "#save"))["project"]["rows"]
    assert current == manual and pg.inner_text("#monthly") == "$20.00"
    assert held["source"] == "missing" and held["rate"] is None
    assert "primaryRegion" not in held and "matchedMeter" not in held
    assert held["previousRate"]["reason"] == "expired"
    assert held["previousRate"]["matchedMeter"] == rows[1]["matchedMeter"]
    pg.close()
    print(
        "Regional Cosmos DB pairs, linked storage, saved rates and sorted returns passed."
    )
