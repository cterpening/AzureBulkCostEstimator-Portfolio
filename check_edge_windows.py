"""Verify explicit physical core and device windows offline with synthetic prices."""

import json
from io import BytesIO

import openpyxl

from check_retail import _page, _price, _response
from check_time_prices import _rows

LOCAL = dict(
    _price(961, 0.25),
    armRegionName="Global",
    serviceName="Azure Local",
    productName="Azure Local",
    skuName="L2 - Standard",
    meterName="L2 - Standard Monthly Service Fee",
    unitOfMeasure="1/Day",
)
CENTRAL = dict(
    _price(962, 0.0025),
    armRegionName="Global",
    serviceName="IoT Central",
    productName="IoT Central",
    skuName="Standard",
    meterName="Standard Tier 2",
    unitOfMeasure="1/Hour",
)


def _enter(pg, offer, sku, unit, factor, count, expected, submit):
    pg.select_option("#service", offer["serviceName"])
    assert not pg.input_value("#sku")
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label=f"{sku} · {unit} · Global")
    assert pg.is_disabled("#vm-url")
    pg.fill("#region", "Global")
    pg.fill("#quantity", str(count))
    pg.fill("#usage", "0.5")
    assert pg.is_disabled("#vm-url") and "full period" in pg.inner_text(
        "#lookup-status"
    )
    pg.fill("#json-rate", _response(offer))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#usage", "1")
    assert pg.is_enabled("#vm-url")
    pg.fill("#included", "1")
    assert pg.is_disabled("#vm-url")
    pg.fill("#included", "0")
    assert pg.is_enabled("#vm-url") and f"× {factor}" in pg.inner_text("#lookup-status")
    pg.fill("#json-rate", _response(dict(offer, unitOfMeasure="1/Month")))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(offer))
    pg.click("#apply-price")
    assert expected in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)


def _change(pg, rows, upload, download, submit):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    for cells, row in zip((sheet[6], sheet[7]), rows, strict=True):
        values = dict(zip(headers, cells, strict=True))
        assert values["Planner row ID"].value == row["id"]
        assert values["SKU"].value == row["sku"]
        assert values["Quantity"].value == row["quantity"]
        assert values["Billing unit"].value == row["unit"]
        assert values["USD per unit"].value == row["rate"]
        if row["service"] == "IoT Central":
            values["Monthly usage"].value = 0.5
    for left, right in zip(sheet[6], sheet[7], strict=True):
        left.value, right.value = right.value, left.value
    output = BytesIO()
    book.save(output)
    book.close()
    upload(pg, "periods.xlsx", output.getvalue(), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "1"
    pg.locator("#return-list label", has_text="Monthly usage").locator("input").check()
    submit(pg)
    assert pg.inner_text("#monthly") == "$120.00"
    local, held = _rows(pg, download)
    assert local == rows[0] and held["id"] == rows[1]["id"]
    assert held["usage"] == 0.5 and held["rate"] is None
    assert held["previousRate"]["rate"] == 1.86
    assert held["previousRate"]["reason"] == "unverified"


def run_edge_windows(new, upload, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    _enter(
        pg,
        LOCAL,
        "L2 Standard after trial (30 days)",
        "physical core-month",
        30,
        16,
        "$120.00",
        submit,
    )
    # Five active devices every hour in a single existing app, two free.
    pg.click("#add")
    _enter(
        pg,
        CENTRAL,
        "Standard Tier 2 after two free devices per app (744 h)",
        "device-month",
        744,
        5 - 2,
        "$5.58",
        submit,
    )
    assert pg.inner_text("#monthly") == "$125.58"
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert [row["rate"] for row in rows] == [7.5, 1.86]
    assert [row["matchedMeter"] for row in rows] == [
        LOCAL["meterId"],
        CENTRAL["meterId"],
    ]
    pg.close()

    pg = _page(new, 390)
    upload(pg, "periods.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert _rows(pg, download) == rows
    _change(pg, rows, upload, download, submit)
    pg.close()
    print(
        "Azure Local and IoT fixed windows survived save and reopen. A fractional Excel return held the affected rate."
    )
