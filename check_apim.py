"""Price 10,000 fictional APIM rows at phone width, then edit and sort in Excel."""

import json
from io import BytesIO

import openpyxl

from check_retail import _page, _price, _response

SERVICE = "API Management"
HOUR = "gateway unit-hour"
EXTRA = "additional gateway unit-hour"
CALLS = "10K gateway operations"
# Planner SKU, unit, retail SKU, exact meter, synthetic cents, reading.
# A request reading below is the gross monthly allowance. Each such
# service adds two half-allowance readings and a third record for excess.
OFFERS = [
    ("Consumption", "10K API operations", "Consumption", "Consumption Calls", 4, 100),
    (
        "Basic v2 first unit only",
        HOUR,
        "Basic v2",
        "Basic v2 Unit",
        23,
        12,
    ),
    ("Basic v2 additional units", EXTRA, "Basic v2", "Basic v2 Secondary Unit", 13, 24),
    (
        "Basic v2 calls (add gateway separately)",
        CALLS,
        "Basic v2",
        "Basic v2 Calls",
        8,
        1000,
    ),
    (
        "Standard v2 first unit only",
        HOUR,
        "Standard v2",
        "Standard v2 Unit",
        40,
        13,
    ),
    (
        "Standard v2 additional units",
        EXTRA,
        "Standard v2",
        "Standard v2 Secondary Unit",
        17,
        14,
    ),
    (
        "Standard v2 calls (add gateway separately)",
        CALLS,
        "Standard v2",
        "Standard v2 Calls",
        12,
        5000,
    ),
    ("Premium v2 first unit only", HOUR, "Premium v2", "Premium v2 Unit", 75, 16),
    (
        "Premium v2 additional units",
        EXTRA,
        "Premium v2",
        "Premium v2 Secondary Unit",
        38,
        33,
    ),
    ("Developer classic", HOUR, "Developer", "Developer Unit", 20, 12),
    ("Basic classic all units", HOUR, "Basic", "Basic Unit", 25, 24),
    ("Standard classic all units", HOUR, "Standard", "Standard Unit", 42, 48),
    ("Premium classic first unit only", HOUR, "Premium", "Premium Unit", 80, 12),
    ("Premium classic additional units", EXTRA, "Secondary", "Secondary Unit", 40, 36),
]


def _answer(i):
    _, unit, tier, meter, cents, reading = OFFERS[i]
    calls = unit.startswith("10K")
    item = dict(
        _price(1260 + i, cents / 100),
        serviceName=SERVICE,
        productName=SERVICE,
        productId="DZH318Z0BQCM",
        skuName=tier,
        meterName=meter,
        unitOfMeasure="10K" if calls else "1 Hour",
    )
    if calls:
        return _response(
            dict(item, tierMinimumUnits=reading), dict(item, retailPrice=0, unitPrice=0)
        )
    if "v2" not in tier:
        return _response(
            dict(item, armRegionName="Global"), dict(item, isPrimaryMeterRegion=False)
        )
    return _response(item)


def _inputs():
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group"
    ]
    expected = {}
    for index in range(500):
        for i, (sku, unit, tier, _, cents, value) in enumerate(OFFERS):
            calls = unit.startswith("10K")
            scope = f"Example {index} {tier}" if calls else ""
            for part, usage in enumerate(
                (value / 2, value / 2, 12.5) if calls else (value,)
            ):
                key = f"apim-{index:03d}-{i:02d}-{part}"
                lines.append(
                    f"{key},Example {index},{SERVICE},eastus,{sku},1,{unit},{usage},0,,,{scope}"
                )
                expected[key] = (
                    sku,
                    unit,
                    usage,
                    scope,
                    0 if calls else cents / 100,
                    _price(1260 + i)["meterId"],
                    None if calls or "v2" in tier else "Global",
                    f"{value}={cents / 100}" if calls else None,
                )
    return "\n".join(lines).encode(), expected


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _edited(data):
    source = openpyxl.load_workbook(BytesIO(data), read_only=True)
    rows = list(source["Inventory"].values)
    source.close()
    assert len(rows) == 10005
    result = openpyxl.Workbook(write_only=True)
    sheet = result.create_sheet("Inventory")
    for line in rows[:5]:
        sheet.append(line)
    headers = rows[4]
    # Only the last classic Premium additional unit-hour line changes.
    # Keep all evidence and reverse the full inventory before return.
    changed = list(rows[-1])
    assert changed[headers.index("Planner row ID")] == "apim-499-13-0"
    assert changed[headers.index("Billing unit")] == EXTRA
    changed[headers.index("Monthly usage")] += 1
    rows[-1] = changed
    for line in reversed(rows[5:]):
        sheet.append(line)
    output = BytesIO()
    result.save(output)
    return output.getvalue()


def run_apim(new, upload, download, submit):
    pg = _page(new, 390)
    data, expected = _inputs()
    upload(pg, "apim.csv", data)
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    for i, (sku, unit, *_) in enumerate(OFFERS):
        if i and i % 6 == 0:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        assert sku in summary.inner_text() and unit in summary.inner_text()
        summary.click()
        group.locator("textarea").fill(_answer(i))
    assert pg.inner_text("#retail-pasted") == "Review 14 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # Per workload, all three call groups exceed their own allowances by
    # 12.5 packs. Every dedicated tier has its own distinct unit prices.
    v2 = 23 * 12 + 13 * 24 + 40 * 13 + 17 * 14 + 75 * 16 + 38 * 33
    classic = 20 * 12 + 25 * 24 + 42 * 48 + 80 * 12 + 40 * 36
    cents = 500 * (v2 + classic + 50 + 100 + 150)
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(
        r["service"] == SERVICE and r["region"] == "eastus" and r["source"] == "lookup"
        for r in rows
    )
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["usage"],
            r.get("scope", ""),
            r["rate"],
            r["matchedMeter"],
            r.get("primaryRegion"),
            r.get("bands"),
        )
        for r in rows
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _edited(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)
    rows[-1]["usage"] += 1
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == f"${(cents + 40) / 100:,.2f}"
    pg.clock.fast_forward(60000)
    assert pg.inner_text("#monthly") == "—"
    for old, row in zip(rows, _rows(pg, download), strict=True):
        assert old["id"] == row["id"] and old["usage"] == row["usage"]
        assert row["rate"] is None and row["source"] == "missing"
        prior = row["previousRate"]
        assert prior["reason"] == "expired"
        for field in ("rate", "source", "bands", "matchedMeter", "primaryRegion"):
            assert old.get(field) == prior.get(field)
    pg.close()
    print(
        "Fourteen API Management offers retained tier, meter and row identity through 10,000 rows, an Excel edit and expiry."
    )
