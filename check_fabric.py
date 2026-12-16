"""Exercise Fabric capacity pricing on mobile with a fictional per-CU rate."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _response

SERVICE = "Microsoft Fabric"
SIZES = [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048]
CHECKS = ["OneLake storage", "Capacity overage", "Power BI Pro licenses"]
CU_PRICE = {
    "serviceName": SERVICE,
    "productName": "Fabric Capacity",
    "skuName": "Compute Pool Capacity Usage",
    "meterName": "Compute Pool Capacity Usage CU",
    "unitOfMeasure": "1 Hour",
    "armRegionName": "eastus",
    "meterId": "00000000-0000-4000-8000-000000000001",
    "type": "Consumption",
    "isPrimaryMeterRegion": True,
    "currencyCode": "USD",
    "retailPrice": 0.125,
    "unitPrice": 0.125,
    "tierMinimumUnits": 0,
    "effectiveStartDate": "2026-01-01T00:00:00Z",
    "effectiveEndDate": EXPIRES,
}


def _editor(new, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", SERVICE)
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label="F64, pay as you go · capacity-hour")
    assert "Each capacity-hour covers 64 CUs" in pg.inner_text("#lookup-status")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "3")
    overage = dict(
        CU_PRICE,
        skuName="Capacity Overage Capacity Usage",
        meterName="Capacity Overage Capacity Usage CU",
    )
    pg.fill("#json-rate", _response(overage))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(CU_PRICE))
    pg.click("#apply-price")
    assert float(pg.input_value("#rate")) == 8
    assert "$48.00" in pg.inner_text("#preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "$48.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.close()


def _complete(data, rows):
    book = openpyxl.load_workbook(BytesIO(data))
    offers = list(book["Retail offers"].iter_rows(min_row=6, min_col=2, values_only=True))
    for size in SIZES:
        sku = f"F{size}, pay as you go"
        (offer,) = [r for r in offers if r[:2] == (SERVICE, sku)]
        assert offer[2:4] == ("capacity-hour", "Exact ARM region")
        assert offer[4].startswith("Fabric Capacity · Compute Pool Capacity Usage CU")
        assert f"Each capacity-hour covers {size} CUs" in offer[4]
        assert offer[5] == f"1 Hour × {size}"
    checks = book["Cost checks"].iter_rows(min_row=6, min_col=2, values_only=True)
    assert set(CHECKS) <= {r[1] for r in checks if r[0] == SERVICE}
    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    for i, (cells, row) in enumerate(zip(records, rows, strict=True)):
        record = dict(zip(headers, cells, strict=True))
        assert record["Planner row ID"].value == row["id"]
        assert record["Billing unit"].value == "capacity-hour"
        # Two capacity-hours on each line, including two distinct F2 rows.
        record["Quantity"].value = 2 if row["sku"].startswith("F2,") else 1
        record["Monthly usage"].value = 1 if i == 0 else 2
        if i == len(rows) - 1:
            record["Usage basis"].value = "combined"
    for i in range(len(records) // 2):
        for a, b in zip(records[i], records[-1 - i], strict=True):
            a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    return edited.getvalue()


def run_fabric(new, upload, download, submit):
    _editor(new, submit)
    pg = _page(new, 390)
    sizes = [*SIZES, 2]
    pg.click("#paste")
    pg.fill("#pasted", "\n".join(
        f"1 {SERVICE} | eastus | F{size}, pay as you go | capacity-hour"
        for size in sizes
    ))
    data = download(pg, "#list-excel")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len({r["id"] for r in rows}) == len(rows) == 12
    completed = _complete(data, rows)
    upload(pg, "capacity.xlsx", completed, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "12"
    submit(pg)
    pg.click("#retail")
    requests = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(requests) == 11
    for size in SIZES:
        assert {
            "service": SERVICE, "sku": f"F{size}, pay as you go",
            "unit": "capacity-hour", "region": "eastus",
        } in requests
    results = [
        {"request": request, "item": CU_PRICE, "checkedAt": CHECKED}
        for request in reversed(requests)
    ]
    response = {"kind": "azure-retail-results-v1", "results": results}
    upload(pg, "fictional.json", json.dumps(response).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "12 rows selected" in pg.inner_text("#retail-summary")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    # 4,096 CUs across all sizes including the repeated F2 × 2 hours × $0.125.
    assert pg.inner_text("#monthly") == "$1,024.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.inner_text("#coverage-summary") == "72 open · 0 linked · 0 excluded"
    pg.click("#review-charges")
    for label in CHECKS:
        pg.fill("#review-search", label)
        assert pg.inner_text("#review-label") == label
    pg.click("#cancel")
    saved = json.loads(download(pg, "#save"))["project"]
    for before, row, size in zip(rows, saved["rows"], sizes, strict=True):
        assert before["id"] == row["id"]
        assert row["sku"] == f"F{size}, pay as you go"
        assert row["unit"] == "capacity-hour" and row["rate"] == size * 0.125
        assert row["source"] == "lookup" and row["matchedMeter"] == CU_PRICE["meterId"]
        assert row["checkedAt"] == CHECKED and row["validUntil"] == EXPIRES
    assert saved["rows"][-1]["usageBasis"] == "combined"
    for _ in range(2):
        upload(pg, "capacity.xlsx", completed, "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == "12"
        submit(pg)
        assert json.loads(download(pg, "#save"))["project"] == saved
        assert pg.inner_text("#monthly") == "$1,024.00"
    pg.close()
    print("Fabric F2 through F2048, separate overage and repeated Excel returns passed.")
