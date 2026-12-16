"""Offline external access and Azure Local service fee checks with fictional rates."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price, _response
from check_reviews import _rows

AVD = "Virtual Desktop"
USER = "external user-month"
LOCAL = "active vCPU-hour on Azure Local"
FEE = "Azure Local AVD service fee"
OVERLAP = "Potential duplicate external users"
APP = "External users, apps only"
DESKTOP = "External users, desktops + apps"


def _answer(sku, name, meter, rate, index, region):
    host = sku == FEE
    request = {
        "service": AVD,
        "region": region,
        "sku": sku,
        "unit": LOCAL if host else USER,
    }
    item = dict(
        _price(index, rate),
        serviceName="Windows Virtual Desktop",
        productName="Azure Virtual Desktop",
        productId="DZH318Z0D45N",
        skuName=name,
        meterName=meter,
        unitOfMeasure="1/Hour" if host else "1/Month",
    )
    result = {"request": request, "checkedAt": CHECKED, "item": item}
    if region != "eastus":
        result["regionalItem"] = dict(
            item, isPrimaryMeterRegion=False, armRegionName=region
        )
    return result


def _offers():
    return [
        _answer(APP, "App Hosting", "App Hosting App Users", 1.25, 910, "eastus"),
        _answer(
            DESKTOP,
            "Desktop & App Hosting",
            "Desktop & App Hosting Desktop and App Users",
            2.75,
            911,
            "westus",
        ),
        _answer(
            FEE,
            "AVD for Azure Stack HCI",
            "AVD for Azure Stack HCI Service Fee/vCPU",
            0.035,
            912,
            "eastus",
        ),
    ]


def _host(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", AVD)
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label=FEE + " · " + LOCAL)
    assert pg.input_value("#unit") == LOCAL and not pg.is_visible("#host-os")
    pg.fill("#quantity", "3")
    pg.fill("#usage", "1000")
    pg.fill("#json-rate", _response(_offers()[2]["item"]))
    pg.click("#apply-price")
    assert "$105.00" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    pg.click("#review-charges")
    pg.fill("#review-search", "Azure Local host fee")
    pg.select_option("#review-action", "draft")
    submit(pg)
    pg.click("#cancel")
    host, machine = _rows(pg, download)
    assert host["unit"] == LOCAL and host["checks"][0]["link"] == machine["id"]
    assert (
        machine["service"] == "Azure Local" and machine["unit"] == "physical core-month"
    )
    assert not machine["region"] and not machine["sku"]
    assert (
        machine["quantity"] is None
        and machine["rate"] is None
        and machine["usage"] is None
    )
    assert (
        pg.inner_text("#monthly") == "$105.00"
        and pg.inner_text("#sum-label") == "Priced subtotal"
    )
    pg.close()


def _inventory(offers):
    rows = []
    for i in range(9998):
        request = offers[i % 2]["request"]
        row = dict(request, quantity=2, usage=1, rate=None, source="missing")
        if i % 2:
            row.update(usageBasis="combined", usage=2)
        rows.append(row)
    rows.append(
        dict(offers[2]["request"], quantity=3, usage=1000, rate=None, source="missing")
    )
    rows.append(
        {
            "service": "Azure Local",
            "region": "Global",
            "sku": "Existing guest agreement",
            "unit": "physical core-month for Windows guests",
            "quantity": 16,
            "usage": 0.5,
            "source": "manual",
            "rate": 2,
            "quoteRef": "Fictional license",
            "quoteUntil": EXPIRES,
            "checkedAt": CHECKED,
        }
    )
    for i, r in enumerate(rows):
        r.update(id=f"pool-{i:05d}", name=f"Example {i:05d}", included=0)
    return {
        "version": 1,
        "baseline": None,
        "project": {"name": "External users", "budget": None, "rows": rows},
    }


def _edit(pg, rows, download):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    header = [c.value for c in sheet[5]]
    lines = list(sheet.iter_rows(min_row=6, max_row=10005))
    for cells, old in zip(lines, rows, strict=True):
        rec = dict(zip(header, (c.value for c in cells), strict=True))
        assert rec["Planner row ID"] == old["id"] and rec["SKU"] == old["sku"]
        assert (
            rec["Billing unit"] == old["unit"] and rec["Monthly usage"] == old["usage"]
        )
        if old.get("primaryRegion"):
            assert (
                rec["Primary meter region"] == "eastus"
                and rec["Usage basis"] == "combined"
            )
    for left, right in zip(lines[:5000], reversed(lines[5000:]), strict=True):
        for a, b in zip(left, right, strict=True):
            a.value, b.value = b.value, a.value
    # Half a month counts as a complete access month, never half the price.
    lines[-3][header.index("Monthly usage")].value = 0.5
    result = BytesIO()
    book.save(result)
    book.close()
    return result.getvalue()


def run_external_access(new, upload, download, submit):
    _host(new, download, submit)
    pg = _page(new, 390)
    offers = _offers()
    upload(pg, "external.json", json.dumps(_inventory(offers)).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    assert json.loads(download(pg, "#retail-requests"))["meters"] == [
        o["request"] for o in offers
    ]
    result = {"kind": "azure-retail-results-v1", "results": list(reversed(offers))}
    upload(pg, "external-prices.json", json.dumps(result).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "9,999 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    cents = 4999 * 2 * (125 + 275) + 10500 + 1600
    assert pg.inner_text("#monthly") == "$" + f"{cents / 100:,.2f}"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#review-charges")
    pg.fill("#review-search", OVERLAP)
    assert pg.inner_text("#review-label") == OVERLAP
    assert "9,998 rows" in pg.inner_text("#review-detail")
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    reason = "Each population is distinct across pools in the example tenant."
    pg.fill("#review-reason", reason)
    submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    assert rows[0]["checks"][0]["reason"] == reason
    assert rows[-1]["quoteRef"] == "Fictional license"
    for i, r in enumerate(rows[:-1]):
        answer = offers[2 if i == 9998 else i % 2]
        assert r["id"] == f"pool-{i:05d}" and r["sku"] == answer["request"]["sku"]
        assert r["matchedMeter"] == answer["item"]["meterId"]
        assert r["checkedAt"] == CHECKED and r["validUntil"] == EXPIRES
        if "regionalItem" in answer:
            assert r["primaryRegion"] == "eastus"
    upload(pg, "sorted-access.xlsx", _edit(pg, rows, download), "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)
    changed = _rows(pg, download)
    assert changed[:2] == rows[:2] and changed[3:] == rows[3:]
    assert changed[2]["id"] == rows[2]["id"] and changed[2]["usage"] == 0.5
    assert changed[2]["rate"] is None and changed[2]["previousRate"]["rate"] == 1.25
    assert pg.inner_text("#monthly") == "$" + f"{(cents - 250) / 100:,.2f}"
    pg.click("#review-charges")
    pg.fill("#review-search", OVERLAP)
    assert pg.inner_text("#review-label") == OVERLAP
    pg.click("#cancel")
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    for i, (old, r) in enumerate(zip(rows, _rows(pg, download), strict=True)):
        assert old["id"] == r["id"] and r["rate"] is None
        assert r["previousRate"]["reason"] == ("unverified" if i == 2 else "expired")
    pg.close()
    print(
        "10,000 pool and access entries retained tier, ID, scope and quotes after sorting. Partial and expired rates held."
    )
