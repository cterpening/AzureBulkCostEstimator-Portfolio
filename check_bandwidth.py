"""Check a shared outbound traffic allowance with synthetic Microsoft retail pairs."""

import json
from io import BytesIO

import openpyxl

from check_cosmos import _reorder
from check_retail import EXPIRES, _page, _price, _response
from check_reviews import _csv, _xlsx

SKU = "Internet outbound, Microsoft network"
SCOPE = "Example subscription, monthly Internet traffic"
REQUEST = {"service": "Bandwidth", "region": "eastus", "sku": SKU, "unit": "GB"}
BANDS = "100=0.1 | 10335=0.08 | 51295=0.06 | 153695=0.04 | 512095=0.02"
TIERS = [(0, 0), (100, 0.1), (10335, 0.08), (51295, 0.06), (153695, 0.04), (512095, 0.02)]
PRIMARY = [
    dict(
        _price(903, rate),
        serviceName="Bandwidth",
        productName="Rtn Preference: MGN",
        skuName="Standard",
        meterName="Standard Data Transfer Out",
        unitOfMeasure="1 GB",
        armRegionName="Global",
        tierMinimumUnits=start,
    )
    for start, rate in TIERS
]
REGIONAL = [dict(tier, armRegionName="eastus", isPrimaryMeterRegion=False) for tier in PRIMARY]
# Order cannot determine which regional record confirms a price.
COMPLETE = _response(*reversed(REGIONAL), *PRIMARY)


def _individual(new, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Bandwidth")
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label=f"{SKU} · GB · graduated")
    assert pg.is_disabled("#vm-url") and pg.is_visible("#scope")
    pg.fill("#scope", SCOPE)
    pg.fill("#included", "100")
    assert pg.is_disabled("#vm-url")
    pg.fill("#included", "0")
    pg.fill("#usage", "80")
    assert pg.is_enabled("#vm-url")

    # Even unused higher tiers must have a complete, matching pair.
    for invalid in (
        _response(*PRIMARY),
        _response(*REGIONAL, *PRIMARY[:-1]),
        _response(*PRIMARY, *REGIONAL[:-1]),
        _response(*PRIMARY, *REGIONAL[:-1], dict(REGIONAL[-1], retailPrice=1, unitPrice=1)),
    ):
        pg.fill("#json-rate", invalid)
        pg.click("#apply-price")
        assert pg.is_visible("#error")
        assert pg.input_value("#rate") == pg.input_value("#bands") == ""
    pg.fill("#json-rate", COMPLETE)
    pg.click("#apply-price")
    assert not pg.is_visible("#error"), pg.inner_text("#error")
    assert pg.input_value("#rate") == "0" and pg.input_value("#bands") == BANDS
    assert "Global primary meter" in pg.inner_text("#price-note")
    assert "$0.00" in pg.inner_text("#preview")
    # A complete API schedule cannot settle the difference from published bands.
    pg.fill("#usage", "10101")
    assert "quote" in pg.inner_text("#preview").lower()
    pg.fill("#usage", "10100")
    assert "$1,000.00" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$1,000.00"
    pg.close()


def _price_group(pg, download, submit, count, usage, expected):
    pg.click("#paste")
    lines = f"1 Bandwidth | eastus | {SKU} | GB\n" * count
    if len(lines) > 10_000:
        pg.locator("#pasted").evaluate(
            """(input, lines) => {
                const clipboardData = new DataTransfer();
                clipboardData.setData('text/plain', lines);
                input.dispatchEvent(new ClipboardEvent('paste', {clipboardData,cancelable:true}));
            }""",
            lines,
        )
    else:
        pg.fill("#pasted", lines)
    submit(pg)
    pg.click("#bulk")
    pg.fill("#b-usage", str(usage))
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", SCOPE)
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.click("#retail")
    # All rows share one public query. Local billing scopes stay private.
    assert json.loads(download(pg, "#retail-requests")) == {
        "kind": "azure-retail-requests-v1", "meters": [REQUEST],
    }
    pg.click("#retail-list details summary")
    pg.fill("#retail-answer-0", COMPLETE)
    pg.click('[data-read="0"]')
    assert not pg.is_visible("#error"), pg.inner_text("#error")
    assert BANDS in pg.inner_text("#retail-list")
    assert "Global primary meter" in pg.inner_text("#retail-list")
    pg.check("#retail-all")
    assert expected in pg.inner_text("#retail-summary")
    submit(pg)
    assert pg.inner_text("#monthly") == expected
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert len(rows) == len({row["id"] for row in rows}) == count
    for row in rows:
        assert all(row[key] == value for key, value in REQUEST.items())
        assert row["scope"] == SCOPE and row["included"] == 0 and row["usage"] == usage
        assert row["quantity"] == 1 and row["rate"] == 0 and row["bands"] == BANDS
        assert row["primaryRegion"] == "Global" and row["matchedMeter"] == PRIMARY[0]["meterId"]
        assert row["source"] == "lookup" and row["validUntil"] == EXPIRES
    return saved


def _report(pg, download):
    assert pg.locator("#lines tr b").all_inner_texts() == ["$3.00", "$3.00"]
    pg.click("#export")
    pg.select_option("#format", "excel")
    report = download(pg, "#submit")
    # Compare exact tier amounts and the one rounded group total.
    book = openpyxl.load_workbook(BytesIO(report))
    data = book["Pricing groups"].iter_rows(min_row=5, min_col=2, values_only=True)
    header = next(data)
    free, paid, total = (dict(zip(header, row, strict=True)) for row in data)
    book.close()
    assert all(row["Pricing group"] == SCOPE for row in (free, paid, total))
    fields = ["Tier start", "Units in tier", "USD per unit", "Tier USD (exact)"]
    assert [free[k] for k in fields] == ["0", "100", "0", "0"]
    assert [paid[k] for k in fields] == ["100", "60", "0.1", "6"]
    assert (total["Free units"], total["Billed units"], total["Monthly group USD"]) == ("100", "60", 6)
    charges = _xlsx(report, "Charges")
    assert len(charges) == 2
    for charge in charges:
        assert charge["Monthly USD"] == 3 and charge["Billed units"] == 30
        assert charge["Additional tiers"] == BANDS and charge["Primary meter region"] == "Global"


def _returns(new, upload, download, submit, saved):
    pg = _page(new, 390)
    upload(pg, "bandwidth.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    expected = json.loads(saved)["project"]
    assert json.loads(download(pg, "#save"))["project"] == expected
    for fmt in ("csv", "xlsx"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        data = download(pg, "#submit")
        records = _csv(data) if fmt == "csv" else _xlsx(data, "Inventory")
        assert all(r["Pricing group"] == SCOPE and r["Additional tiers"] == BANDS for r in records)
        returned = _reorder(data, fmt, expected["rows"])
        for _ in range(2):
            upload(pg, "bandwidth." + fmt, returned, "#import")
            pg.wait_for_selector("#return-list")
            assert pg.inner_text('[data-group="unchanged"] strong') == "2"
            submit(pg)
            assert pg.inner_text("#monthly") == "$6.00"
            assert json.loads(download(pg, "#save"))["project"] == expected
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    held = json.loads(download(pg, "#save"))["project"]["rows"]
    for original, row in zip(expected["rows"], held, strict=True):
        assert row["id"] == original["id"] and row["scope"] == SCOPE
        assert row["rate"] is None and "bands" not in row and "primaryRegion" not in row
        assert row["previousRate"]["reason"] == "expired"
        assert row["previousRate"]["primaryRegion"] == "Global" and row["previousRate"]["bands"] == BANDS
    pg.close()


def run_bandwidth(new, upload, download, submit):
    _individual(new, submit)
    pg = _page(new, 390)
    saved = _price_group(pg, download, submit, 2, 80, "$6.00")
    _report(pg, download)
    pg.close()
    _returns(new, upload, download, submit, saved)

    # 10,000 GB in one group, with the 100 GB free tier used once.
    pg = _page(new, 1280)
    _price_group(pg, download, submit, 10_000, 1, "$990.00")
    pg.locator('#lines button[data-do="edit"]').first.click()
    pg.fill("#usage", "102")
    assert "quote" in pg.inner_text("#preview").lower()
    submit(pg)
    assert pg.inner_text("#monthly") == "—" and "quote" in pg.inner_text("#lines").lower()
    pg.close()
    print("Bandwidth tier pairs, shared 100 GB, repeated CSV/Excel returns and 10,000 grouped charges passed.")
