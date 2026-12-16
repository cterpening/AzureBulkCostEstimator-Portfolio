"""Test Static Web Apps, edge proration and a shared grant with fictional rates."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, _page, _price, _response

SERVICE = "Static Web Apps"
SCOPE = "Example subscription in March"
QUOTE = "Example app agreement"
APP = ("Standard", "app-month")
EDGE = ("Enterprise-grade edge", "edge app-month")
TRAFFIC = ("Standard bandwidth", "GB of total bandwidth")
LINES = [APP, APP, EDGE, TRAFFIC, TRAFFIC]


def _inputs(pg, upload, download, submit):
    pg.click("#paste")
    pg.fill(
        "#pasted",
        "\n".join(
            f"1 {SERVICE} | eastus2 | {sku} | {unit}"
            + (f" | | {SCOPE}" if sku == TRAFFIC[0] else "")
            for sku, unit in LINES
        ),
    )
    data = download(pg, "#list-excel")
    submit(pg)
    draft = json.loads(download(pg, "#save"))["project"]["rows"]
    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    readings = [1, 1, 0.5, 80, 80]
    for cells, row, offer, usage in zip(records, draft, LINES, readings, strict=True):
        record = dict(zip(headers, cells, strict=True))
        assert record["Planner row ID"].value == row["id"]
        assert (record["SKU"].value, record["Billing unit"].value) == offer
        assert record["Pricing group"].value == (SCOPE if offer == TRAFFIC else None)
        record["Quantity"].value = 1
        record["Monthly usage"].value = usage
    # A negotiated rate on just the first app must survive bulk pricing.
    records[0][headers.index("USD per unit")].value = 8
    records[0][headers.index("Quote reference")].value = QUOTE
    for i in range(len(records) // 2):
        for a, b in zip(records[i], records[-i - 1], strict=True):
            a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    upload(pg, "web.xlsx", edited.getvalue(), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "5"
    submit(pg)
    assert pg.inner_text("#monthly") == "$8.00"
    return draft


def _meter(number, name, unit, rate):
    return dict(
        _price(number, rate),
        serviceName="Azure App Service",
        productName=SERVICE,
        skuName="Standard",
        meterName=name,
        unitOfMeasure=unit,
        armRegionName="eastus2",
    )


def _bulk(pg, upload, download, submit):
    pg.click("#retail")
    meters = json.loads(download(pg, "#retail-requests"))["meters"]
    expected = [
        {"service": SERVICE, "sku": sku, "unit": unit, "region": "eastus2"}
        for sku, unit in (APP, EDGE, TRAFFIC)
    ]
    assert meters == expected
    app = _meter(601, "Standard App", "1/Month", 10)
    edge = _meter(602, "Standard Azure Front Door Add-on", "1 Hour", 0.02)
    free = _meter(603, "Standard Bandwidth Usage", "1 GB", 0)
    paid = dict(free, tierMinimumUnits=100, retailPrice=0.10, unitPrice=0.10)
    # Reject a zero rate without the paid band, even if each app uses <100 GB.
    group = pg.locator("#retail-list details", has_text=TRAFFIC[0])
    group.locator("summary").click()
    group.locator("textarea").fill(_response(free))
    group.locator("[data-read]").click()
    assert pg.is_visible("#error") and not pg.locator("[data-price]").count()
    results = [
        {"request": meters[2], "item": free, "tiers": [paid], "checkedAt": CHECKED},
        {"request": meters[1], "item": edge, "checkedAt": CHECKED},
        {"request": meters[0], "item": app, "checkedAt": CHECKED},
    ]
    response = {"kind": "azure-retail-results-v1", "results": results}
    upload(pg, "fictional.json", json.dumps(response).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.locator("[data-price]").count() == 3
    pg.check("#retail-all")
    # $8 quoted + $10 app + 365 edge hours at $0.02 + 60 GB at $0.10.
    summary = pg.inner_text("#retail-summary")
    assert "4 rows selected" in summary and "$31.30" in summary
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.locator("#lines tr b").all_inner_texts() == [
        "$8.00",
        "$10.00",
        "$7.30",
        "$3.00",
        "$3.00",
    ]


def run_static_web(new, upload, download, submit):
    pg = _page(new, 390)
    draft = _inputs(pg, upload, download, submit)
    _bulk(pg, upload, download, submit)
    pg.click("#review-charges")
    for index, label, target in (
        (0, "Enterprise-grade edge", 2),
        (0, "Bandwidth overage", 3),
        (1, "Bandwidth overage", 4),
    ):
        pg.fill("#review-search", draft[index]["id"] + " " + label)
        assert pg.inner_text("#review-label") == label
        pg.select_option("#review-action", "link")
        pg.select_option("#review-target", draft[target]["id"])
        submit(pg)
    pg.click("#cancel")
    assert "3 linked" in pg.inner_text("#coverage-summary")
    assert pg.inner_text("#monthly") == "$31.30"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    data = download(pg, "#save")
    project = json.loads(data)["project"]
    rows = project["rows"]
    assert [r["id"] for r in rows] == [r["id"] for r in draft]
    assert rows[0]["source"] == "manual" and rows[0]["quoteRef"] == QUOTE
    assert [r["rate"] for r in rows] == [8, 10, 14.6, 0, 0]
    for row in rows[1:]:
        assert row["source"] == "lookup" and row["checkedAt"] == CHECKED
    for row in rows[3:]:
        assert row["scope"] == SCOPE and row["usage"] == 80
        assert row["bands"] == "100=0.1" and row["included"] == 0
    pg.close()

    pg = _page(new, 390)
    upload(pg, "web.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"] == project
    assert pg.inner_text("#monthly") == "$31.30"
    assert "3 linked" in pg.inner_text("#coverage-summary")
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "$8.00"
    pg.close()
    print(
        "Static Web Apps quote, prorated edge, pooled bandwidth and review links passed."
    )
