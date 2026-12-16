"""Traffic Manager on mobile, 1,000 sets of ten charges with fictional rates."""

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

# Planner SKU, unit, quantity, reading, fictional price, API SKU and meter.
OFFERS = [
    (
        "Azure Endpoint queries",
        "million queries",
        1,
        2,
        0.24,
        "Azure Endpoint",
        "DNS Queries",
    ),
    (
        "Azure basic checks",
        "monitored endpoint-month",
        4,
        1,
        0.25,
        "Azure Endpoint",
        "Azure Endpoint Health Checks",
    ),
    (
        "Azure fast checks",
        "fast check endpoint-month",
        2,
        1,
        0.5,
        "Azure Endpoint",
        "Azure Endpoint Fast Interval Health Check Add-ons",
    ),
    (
        "Azure HTTPS checks",
        "HTTPS check endpoint-month",
        3,
        1,
        0.25,
        "Azure Endpoint",
        "Azure Endpoint HTTPS Health Check Add-On",
    ),
    (
        "External basic checks",
        "monitored endpoint-month",
        3,
        1,
        0.5,
        "Non-Azure Endpoint",
        "Non-Azure Endpoint Health Checks",
    ),
    (
        "External fast checks",
        "fast check endpoint-month",
        1,
        1,
        0.75,
        "Non-Azure Endpoint",
        "Non-Azure Endpoint Fast Interval Health Check Add-ons",
    ),
    (
        "External HTTPS checks",
        "HTTPS check endpoint-month",
        2,
        1,
        0.5,
        "Non-Azure Endpoint",
        "Non-Azure Endpoint HTTPS Health Check Add-On",
    ),
    (
        "Nested profiles",
        "nested endpoint-month",
        1,
        1,
        2,
        "Nested Endpoint",
        "Nested Endpoint Nested Endpoint",
    ),
    (
        "Azure region measurements",
        "million measurements",
        1,
        6,
        0,
        "Azure Region",
        "Azure Region Real User Measurements",
    ),
    (
        "Traffic View",
        "million data points",
        1,
        2,
        0.75,
        "Traffic View",
        "Traffic View Data Points Processed",
    ),
]


def _reply(index):
    _, unit, _, _, rate, sku, meter = OFFERS[index]
    base = dict(
        _price(980 + index, rate),
        serviceName="Traffic Manager",
        productName="Traffic Manager",
        productId="DZH318Z0BNXM",
        armRegionName="Global",
        armSkuName=sku if sku == "Nested Endpoint" else "",
        skuName=sku,
        meterName=meter,
        unitOfMeasure="1" if unit.endswith("endpoint-month") else "1M",
    )
    if index == 0:
        excess = dict(base, tierMinimumUnits=1000, retailPrice=0.1, unitPrice=0.1)
        return _response(excess, base)
    return _response(base)


def run_traffic_manager(new, upload, download, submit):
    pg = _page(new, 390)
    inventory = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group"
    ]
    expected = {}
    for n in range(1000):
        for i, (sku, unit, count, usage, rate, *_) in enumerate(OFFERS):
            key = f"tm-{n}-{i}"
            scope = "Monthly queries" if i == 0 else ""
            inventory.append(
                f"{key},Profile {n},Traffic Manager,Global,{sku},{count},{unit},{usage},0,,,{scope}"
            )
            expected[key] = (
                sku,
                unit,
                count,
                usage,
                rate,
                _price(980 + i)["meterId"],
                scope,
                "1000=0.1" if i == 0 else "",
            )
    upload(pg, "traffic.csv", "\n".join(inventory).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Monthly queries" not in requests and b"Profile 99" not in requests
    for i, (sku, unit, *_) in enumerate(OFFERS):
        if i == 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        assert sku in summary.inner_text() and unit in summary.inner_text()
        summary.click()
        group.locator("textarea").fill(_reply(i))
    assert pg.inner_text("#retail-pasted") == "Review 10 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # One group with two million queries per profile costs $240 + $100.
    # Other charges total $9.50 per profile, including the zero meter.
    assert pg.inner_text("#monthly") == "$9,840.00"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(
        r["source"] == "lookup" and r["region"] == "Global" for r in rows
    )
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["quantity"],
            r["usage"],
            r["rate"],
            r["matchedMeter"],
            r.get("scope", ""),
            r.get("bands", ""),
        )
        for r in rows
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == rows
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    assert all(
        r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"]["rate"] == expected[r["id"]][4]
        for r in expired
    )
    pg.close()
    print(
        "Traffic Manager preserved DNS tiers, endpoint extras and zero-price evidence on 10,000 returned rows."
    )
