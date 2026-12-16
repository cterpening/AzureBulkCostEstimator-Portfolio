"""Price fictional Key Vault groups on a phone and edit the inventory in Excel."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response

# SKU, planner unit, API tier, API meter, rate in cents, quantity, usage.
GROUPS = [
    ("Standard", "10K operations", "Standard", "Operations", 2, 3, 2.5),
    ("Premium operations", "10K operations", "Premium", "Operations", 4, 1, 3),
    (
        "Standard advanced key operations",
        "10K advanced key operations",
        "Standard",
        "Advanced Key Operations",
        8,
        1,
        2.5,
    ),
    (
        "Premium advanced key operations",
        "10K advanced key operations",
        "Premium",
        "Advanced Key Operations",
        12,
        2,
        5,
    ),
    (
        "Standard certificate renewals",
        "renewal request",
        "Standard",
        "Certificate Renewal Request",
        33,
        1,
        2,
    ),
    (
        "Premium certificate renewals",
        "renewal request",
        "Premium",
        "Certificate Renewal Request",
        55,
        2,
        1,
    ),
    (
        "Standard automated rotations",
        "scheduled key rotation",
        "Standard",
        "Automated Key Rotation",
        7,
        1,
        3,
    ),
    (
        "Premium automated rotations",
        "scheduled key rotation",
        "Premium",
        "Automated Key Rotation",
        8,
        1,
        2,
    ),
    (
        "Premium HSM RSA 2048",
        "RSA 2048 key version-month",
        "Premium",
        "Premium HSM-protected RSA 2048-bit key",
        15,
        4,
        1,
    ),
    (
        "Premium HSM advanced",
        "advanced key version-month",
        "Premium",
        "Premium HSM-protected Advanced Key",
        20,
        5,
        1,
    ),
]
PRICES = [(250, 0.15), (1500, 0.10), (4000, 0.04)]


REGION = "eastus"


def _reply(i):
    _, _, tier, meter, rate, *_ = GROUPS[i]
    unit = "10K" if i < 4 else "1 Rotation" if i in (6, 7) else "1"
    item = dict(
        _price(1040 + i, rate / 100),
        serviceName="Key Vault",
        productName="Key Vault",
        productId="DZH318Z0BQG0",
        skuName=tier,
        meterName=meter,
        unitOfMeasure=unit,
        armRegionName=REGION,
    )
    rows = [item]
    if i == 9:
        rows.extend(
            dict(item, tierMinimumUnits=start, retailPrice=price, unitPrice=price)
            for start, price in PRICES
        )
    if i in (0, 1, 2, 3, 4, 5, 8, 9):
        partner = {0: "Premium", 3: "Standard", 5: "Standard"}.get(i, tier)
        rows = [dict(r, isPrimaryMeterRegion=False) for r in rows] + [
            dict(r, armRegionName="Global", skuName=partner) for r in rows
        ]
    return _response(*rows)


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def run_key_vault(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group"
    ]
    expected = {}
    for index in range(1000):
        for i, (sku, unit, _, _, rate, quantity, usage) in enumerate(GROUPS):
            row_id = f"vault-{index}-{i}"
            region = REGION
            scope = "Advanced versions" if i == 9 else ""
            lines.append(
                f"{row_id},Example vault {index},Key Vault,{region},{sku},{quantity},{unit},{usage},0,,,{scope}"
            )
            expected[row_id] = (
                sku,
                unit,
                region,
                usage,
                quantity,
                rate / 100,
                _price(1040 + i)["meterId"],
                scope,
                None if i in (6, 7) else "Global",
            )
    upload(pg, "vaults.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    for i, (sku, unit, *_) in enumerate(GROUPS):
        if i and i % 6 == 0:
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
    # Ordinary, advanced, renewals, rotations and RSA fees. Across 5,000
    # advanced versions, price 250 / 1,250 / 2,500 / 1,000 once per group.
    cents = (
        1000 * (15 + 12 + 20 + 120 + 66 + 110 + 21 + 16 + 60)
        + 250 * 20
        + 1250 * 15
        + 2500 * 10
        + 1000 * 4
    )
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    rows = _rows(pg, download)
    assert len(rows) == 10_000 and all(r["source"] == "lookup" for r in rows)
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["region"],
            r["usage"],
            r["quantity"],
            r["rate"],
            r["matchedMeter"],
            r.get("scope", ""),
            r.get("primaryRegion"),
        )
        for r in rows
    } == expected
    assert all(
        r["bands"] == "250=0.15 | 1500=0.1 | 4000=0.04" for r in rows if r.get("scope")
    )
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    assert all(
        r["source"] == "missing"
        and r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"]["matchedMeter"] == before["matchedMeter"]
        and r["previousRate"].get("primaryRegion") == before.get("primaryRegion")
        and r["previousRate"].get("bands") == before.get("bands")
        and r["id"] == before["id"]
        for r, before in zip(expired, rows, strict=True)
    )
    pg.close()
    print(
        "Key Vault kept ten meter identities through 10,000 rows, sorted Excel and expiry."
    )
