"""Exercise Integration Account price units and regional restrictions offline."""

import json
from io import BytesIO

import openpyxl

from check_retail import _page, _price, _response
from check_time_prices import _inputs, _rows


def _account(number, tier, region, rate):
    return dict(
        _price(number, rate),
        serviceName="Logic Apps",
        productName="Logic Apps Integration Account",
        skuName=tier,
        meterName=tier + " Unit",
        armRegionName=region,
    )


STANDARD = _account(951, "Standard", "Global", 73.035)
COPY = dict(STANDARD, armRegionName="eastus", isPrimaryMeterRegion=False)
BASIC = _account(952, "Basic", "germanynorth", 19)


def _enter(pg, submit):
    pg.click("#first-add")
    pg.select_option("#service", "Integration Accounts")
    pg.fill("#region", "brazilsoutheast")
    pg.select_option("#offer", label="Premium integration account · account-hour")
    assert pg.is_disabled("#vm-url") and "quote" in pg.inner_text("#lookup-status")
    pg.fill("#region", "Global")
    pg.select_option("#offer", label="Basic integration account · account-month")
    assert pg.is_disabled("#vm-url")

    pg.fill("#region", "eastus")
    assert pg.is_enabled("#vm-url")
    pg.fill("#json-rate", _response(_account(953, "Basic", "Global", 17)))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.select_option("#offer", label="Standard integration account · account-hour")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "730")
    assert "730" in pg.inner_text("#lookup-status")
    pg.fill(
        "#json-rate",
        _response(STANDARD, dict(COPY, effectiveStartDate="2025-09-01T00:00:00Z")),
    )
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(COPY, STANDARD))
    pg.focus("#apply-price")
    pg.keyboard.press("Enter")
    assert pg.inner_text("#lookup-amount") == "$73.035 per 730 account-hours"
    assert pg.is_hidden("#rate") and not pg.input_value("#rate")
    assert "$146.07" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$146.07"

    # Direct regional month. It takes precedence over a distinct Global primary.
    pg.click("#add")
    pg.select_option("#service", "Integration Accounts")
    pg.fill("#region", "germanynorth")
    pg.select_option("#offer", label="Basic integration account · account-month")
    pg.fill("#quantity", "1")
    pg.fill("#usage", "1")
    pg.fill("#json-rate", _response(_account(953, "Basic", "Global", 17), BASIC))
    pg.click("#apply-price")
    assert pg.input_value("#rate") == "19"
    submit(pg)
    assert pg.inner_text("#monthly") == "$165.07"


def _return(pg, upload, download, submit):
    rows = _rows(pg, download)
    hourly, monthly = rows
    assert hourly["rate"] == STANDARD["retailPrice"] and hourly["priceUnits"] == 730
    assert hourly["matchedMeter"] == STANDARD["meterId"]
    assert hourly["region"] == "eastus" and hourly["primaryRegion"] == "Global"
    assert monthly["matchedMeter"] == BASIC["meterId"]
    assert "priceUnits" not in monthly and "primaryRegion" not in monthly
    book = openpyxl.load_workbook(BytesIO(_inputs(pg, download, "xlsx")))
    sheet = book["Inventory"]
    names = [cell.value for cell in sheet[5]]
    account = dict(zip(names, sheet[6], strict=True))
    assert account["Planner row ID"].value == hourly["id"]
    assert account["Primary meter region"].value == "Global"
    assert account["USD per unit"].value is None
    assert account["Lookup price USD"].value == 73.035
    assert account["Units per price"].value == 730
    assert account["Monthly usage"].value == 730
    # Two accounts each active half a pricing month. Rounding a per-hour
    # rate before multiplying 730 hours would lose a cent here.
    account["Monthly usage"].value = 365
    for left, right in zip(sheet[6], sheet[7], strict=True):
        left.value, right.value = right.value, left.value
    stream = BytesIO()
    book.save(stream)
    book.close()
    for changed in (True, False):
        upload(pg, "hours.xlsx", stream.getvalue(), "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == (
            "1" if changed else "2"
        )
        if changed:
            pg.locator("#return-list label", has_text="Monthly usage").locator(
                "input"
            ).check()
        submit(pg)
        assert pg.inner_text("#monthly") == "$92.04"
        assert _rows(pg, download) == [dict(hourly, usage=365), monthly]
    return json.loads(download(pg, "#save"))


def _open(new, upload, submit, data):
    pg = _page(new, 390)
    upload(pg, "accounts.json", json.dumps(data).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    return pg


def run_account_hours(new, upload, download, submit):
    pg = _page(new, 390)
    _enter(pg, submit)
    data = _return(pg, upload, download, submit)
    pg.close()

    pg = _open(new, upload, submit, data)
    assert pg.inner_text("#monthly") == "$92.04"
    assert _rows(pg, download) == data["project"]["rows"]
    pg.close()

    # Older files allowed a Global-only month. Also simulate a lost
    # divisor. Keep lookupBasis consistent so the offer itself is checked.
    hourly, monthly = data["project"]["rows"]
    assert hourly.pop("priceUnits") == data["lookupBasis"][hourly["id"]].pop() == 730
    monthly["region"] = "Global"
    data["lookupBasis"][monthly["id"]][1] = "Global"
    pg = _open(new, upload, submit, data)
    assert pg.inner_text("#monthly") == "—"
    held = _rows(pg, download)
    assert [r["id"] for r in held] == [hourly["id"], monthly["id"]]
    assert [r["usage"] for r in held] == [365, 1]
    assert [r["previousRate"]["rate"] for r in held] == [73.035, 19]
    assert all(
        r["rate"] is None and r["previousRate"]["reason"] == "unverified" for r in held
    )
    pg.close()
    print(
        "Account-hour and monthly prices survived sorted returns. Missing divisors and Global-only prices stayed on hold."
    )
