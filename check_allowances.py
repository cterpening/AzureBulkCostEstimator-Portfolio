"""Exercise an eligible shared Automation grant using fictional prices offline."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_retail import CHECKED, _page, _price, _response

SCOPE = "Fictional subscription A"
REQUEST = {
    "service": "Automation",
    "sku": "Process automation",
    "region": "Global",
    "unit": "job minute",
}
FREE = dict(
    _price(501, 0),
    serviceName="Automation",
    productName="Process Automation",
    skuName="Basic",
    meterName="Basic Runtime",
    unitOfMeasure="1 Minute",
    armRegionName="Global",
)
PAID = dict(FREE, tierMinimumUnits=500, retailPrice=0.25, unitPrice=0.25)


def _results(*tiers):
    entry = {"request": REQUEST, "checkedAt": CHECKED, "item": FREE, "tiers": tiers}
    return json.dumps({"kind": "azure-retail-results-v1", "results": [entry]}).encode()


def _verify_group(pg, download):
    assert pg.inner_text("#monthly") == "$75.00"
    assert pg.locator("#lines tr b").all_inner_texts() == ["$37.50", "$37.50"]
    plan = download(pg, "#save")
    rows = json.loads(plan)["project"]["rows"]
    assert len({r["id"] for r in rows}) == len(rows) == 2
    for row in rows:
        assert all(row[key] == value for key, value in REQUEST.items())
        assert row["source"] == "lookup" and row["matchedMeter"] == FREE["meterId"]
        assert row["scope"] == SCOPE and row["usage"] == 400 and row["included"] == 0
        assert row["rate"] == 0 and row["bands"] == "500=0.25"
        assert row["checkedAt"] == CHECKED
    return plan


def _choose_group(new, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.fill(
        "#pasted",
        "\n".join(f"{n} Automation | Global | | job minute" for n in (1, 2, 3)),
    )
    submit(pg)
    original = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(original) == 3
    assert all(
        not r["sku"] and "scope" not in r and r["rate"] is None for r in original
    )

    pg.click("#retail")
    pg.select_option("#retail-tab", "missing")
    pg.click("#retail-list [data-choose]")
    pg.select_option("#offer-choice", REQUEST["sku"])
    allowance = pg.inner_text("#offer-allowance")
    assert "500 job minute" in allowance and "subscription" in allowance
    pg.fill("#offer-scope", "   ")
    if pg.is_enabled("#offer-confirm"):
        pg.check("#offer-confirm")
    assert pg.is_disabled("#submit")

    # The acknowledgement applies only to this exact group and selection.
    pg.fill("#offer-scope", "Other subscription")
    pg.check("#offer-confirm")
    assert pg.is_enabled("#submit")
    pg.fill("#offer-scope", SCOPE)
    assert not pg.is_checked("#offer-confirm") and pg.is_disabled("#submit")
    pg.check("#offer-confirm")
    pg.uncheck('#offer-rows [data-row="1"]')
    assert not pg.is_checked("#offer-confirm") and pg.is_disabled("#submit")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#offer-confirm")
    submit(pg)
    pg.wait_for_selector("#retail-requests")
    assert pg.input_value("#retail-tab") == "ready"
    assert "2 rows" in pg.inner_text("#retail-list")
    assert json.loads(download(pg, "#retail-requests")) == {
        "kind": "azure-retail-requests-v1",
        "meters": [REQUEST],
    }
    pg.click("#cancel")
    # Choosing an offer does not grant free usage or apply any charge.
    assert pg.inner_text("#monthly") == "—"
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert rows == [
        dict(original[0], sku=REQUEST["sku"], scope=SCOPE),
        original[1],
        dict(original[2], sku=REQUEST["sku"], scope=SCOPE),
    ]
    pg.close()


def _bulk(new, upload, download, submit):
    pg = _page(new, 1280)
    pg.click("#paste")
    line = "1 Automation | Global | Process automation | job minute"
    pg.fill("#pasted", line + "\n" + line)
    submit(pg)
    pg.click("#retail")
    assert pg.is_hidden("#retail-requests")
    assert "pricing group" in pg.inner_text("#retail-list").lower()
    pg.click("#cancel")
    pg.click("#bulk")
    pg.fill("#b-usage", "400")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", SCOPE)
    submit(pg)

    pg.click("#retail")
    # The two readings consume one allowance. Only the public selector
    # leaves the browser, without the local group name or row identifiers.
    assert json.loads(download(pg, "#retail-requests")) == {
        "kind": "azure-retail-requests-v1",
        "meters": [REQUEST],
    }
    upload(pg, "missing-overage.json", _results(), "#retail-load")
    pg.wait_for_selector("#retail-reset")
    assert pg.input_value("#retail-tab") == "failed"
    assert not pg.locator("[data-price]").count() and pg.is_disabled("#submit")
    pg.click("#retail-reset")
    upload(pg, "complete.json", _results(PAID), "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.is_disabled("#submit")
    assert "500=0.25" in pg.inner_text("#retail-list")
    pg.check("#retail-all")
    assert "2 rows selected" in pg.inner_text("#retail-summary")
    assert "$75.00" in pg.inner_text("#retail-summary")
    submit(pg)
    saved = _verify_group(pg, download)
    pg.click("#export")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")), read_only=True)
    rows = list(
        book["Pricing groups"].iter_rows(min_row=6, min_col=2, values_only=True)
    )
    assert [r[6:10] for r in rows[:2]] == [
        ("0", "500", "0", "0"),
        ("500", "300", "0.25", "75"),
    ]
    assert rows[-1][-3:] == ("500", "300", 75)
    book.close()
    pg.close()

    # A zero first rate is valid evidence only together with the paid tier.
    pg = _page(new, 1280)
    upload(pg, "verified.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert json.loads(_verify_group(pg, download)) == json.loads(saved)
    for fmt in ("xlsx", "csv"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        data = download(pg, "#submit")
        if fmt == "csv":
            exported = list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))
            assert len(exported) == 2
            for row in exported:
                assert row["Pricing group"] == SCOPE and row["USD per unit"] == "0"
                assert row["Additional tiers"] == "500=0.25"
                assert row["Matched meter ID"] == FREE["meterId"]
        upload(pg, "same-scope." + fmt, data, "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == "2"
        submit(pg)
        assert json.loads(_verify_group(pg, download)) == json.loads(saved)

    # Return a sorted sheet with one edited reading. The same verified
    # schedule now covers all 500 minutes under one free allowance.
    exported[0]["Monthly usage"] = "100"
    edited = StringIO()
    writer = csv.DictWriter(edited, fieldnames=exported[0].keys())
    writer.writeheader()
    writer.writerows(reversed(exported))
    upload(pg, "reduced.csv", edited.getvalue().encode(), "#import")
    pg.wait_for_selector("#return-rule")
    assert pg.locator("#return-list input").count() == 1
    pg.check("#return-list input")
    submit(pg)
    assert pg.inner_text("#monthly") == "$0.00"
    changed = json.loads(download(pg, "#save"))["project"]["rows"]
    expected = json.loads(saved)["project"]["rows"]
    expected[0]["usage"] = 100
    assert changed == expected
    pg.close()

    # Without the original plan, imported evidence stays on hold. In
    # particular, a copied zero price must never make the whole group free.
    pg = _page(new, 1280)
    upload(pg, "detached.csv", data)
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    held = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["id"] for r in held] == [
        r["id"] for r in json.loads(saved)["project"]["rows"]
    ]
    for row in held:
        assert row["rate"] is None and row["scope"] == SCOPE
        assert (
            row["previousRate"]["rate"] == 0
            and row["previousRate"]["bands"] == "500=0.25"
        )
    pg.close()


def _individual(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Automation")
    pg.fill("#region", "Global")
    offer = pg.locator("#offer option", has_text="Process automation · job minute")
    pg.select_option("#offer", offer.get_attribute("value"))
    assert pg.is_disabled("#vm-url") and pg.is_visible("#scope")
    pg.fill("#usage", "500")
    pg.fill("#json-rate", _response(FREE, PAID))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#scope", SCOPE)
    pg.fill("#included", "500")
    assert pg.is_disabled("#vm-url")
    pg.fill("#included", "0")
    assert pg.is_enabled("#vm-url")
    for incomplete in (_response(FREE), _response(PAID)):
        pg.fill("#json-rate", incomplete)
        pg.click("#apply-price")
        assert pg.is_visible("#error")
        assert pg.input_value("#rate") == pg.input_value("#bands") == ""
    pg.fill("#json-rate", _response(PAID, FREE))
    pg.click("#apply-price")
    assert pg.input_value("#rate") == "0" and pg.input_value("#bands") == "500=0.25"
    assert "$0.00" in pg.inner_text("#preview")
    pg.fill("#usage", "501")
    assert "$0.25" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$0.25"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    row = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert row["rate"] is None and "bands" not in row
    assert row["previousRate"]["reason"] == "expired"
    assert (
        row["previousRate"]["rate"] == 0 and row["previousRate"]["bands"] == "500=0.25"
    )
    pg.close()


def run_allowances(new, upload, download, submit):
    _choose_group(new, download, submit)
    _bulk(new, upload, download, submit)
    _individual(new, download, submit)
    print(
        "Bulk group selection, shared free tier, overage, incomplete responses, reimport and mobile expiry passed."
    )
