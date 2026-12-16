"""Exercise all Virtual WAN charge groups at phone width with fictional prices."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response

POLICY = "Standard Hub with Firewall policies for Third party security provider(s)"
INTEGRATED = "Hub with route maps or third-party policy"
STANDARD = "Standard virtual hub"
APPLIANCE = "Firewall NVA Data Processing"

# SKU, planner unit, API SKU, meter suffix, usage, paired primary (if any).
OFFERS = [
    (STANDARD, "hub-hour", "Standard Hub", " Unit", 2, "Global"),
    (STANDARD, "GB hub processing", "Standard Hub", " Data Processed", 123, "Global"),
    (INTEGRATED, "hub-hour", POLICY, " Unit", 3, "eastus"),
    (INTEGRATED, "GB hub processing", POLICY, " Data Processed", 124, None),
    (
        "VPN S2S Scale Unit",
        "S2S scale unit-hour",
        "VPN S2S Scale Unit",
        "",
        10,
        "Global",
    ),
    (
        "VPN S2S Connection Unit",
        "S2S connection-hour",
        "VPN S2S Connection Unit",
        "",
        5,
        "Global",
    ),
    (
        "VPN P2S Scale Unit",
        "P2S scale unit-hour",
        "VPN P2S Scale Unit",
        "",
        4,
        "Global",
    ),
    (
        "VPN P2S Connection Unit",
        "P2S connection-hour",
        "VPN P2S Connection Unit",
        "",
        66,
        "Global",
    ),
    (
        "ExpressRoute Scale Unit",
        "ExpressRoute scale unit-hour",
        "ExpressRoute Scale Unit",
        "",
        10,
        "Global",
    ),
    (
        "ExpressRoute Additional Scale Unit",
        "ExpressRoute additional scale unit-hour",
        "ExpressRoute Additional Scale Unit",
        "",
        6,
        "Global",
    ),
    (
        "ExpressRoute Connection Unit",
        "ExpressRoute connection-hour",
        "ExpressRoute Connection Unit",
        "",
        4,
        "Global",
    ),
    (
        "NVA Infrastructure Unit",
        "NVA unit-hour",
        "NVA Infrastructure Unit",
        "",
        16,
        None,
    ),
    (
        "Routing Infrastructure Unit",
        "routing unit-hour",
        "Routing Infrastructure Unit",
        "",
        1,
        "eastus",
    ),
    (APPLIANCE, "GB firewall NVA processing", APPLIANCE, " Data Processed", 120, None),
]
for tier in ("Basic", "Standard", "Premium"):
    sku = tier + " Secured Virtual Hub"
    offer = "Standard Secure Virtual Hub" if tier == "Standard" else sku
    OFFERS.extend(
        [
            (sku, "secured hub firewall-hour", offer, " Deployment", 4, "Global"),
            (
                sku,
                "GB secured hub firewall processing",
                offer,
                " Data Processed",
                77,
                "Global",
            ),
        ]
    )


def _region(i):
    return "belgiumcentral" if i == 11 else "westus2"


def _reply(i):
    _, unit, api, suffix, _, paired = OFFERS[i]
    service = "Azure Firewall" if i >= 14 else "Virtual WAN"
    item = dict(
        _price(970 + i, (i + 1) / 100),
        serviceName=service,
        productName=service,
        skuName=api,
        meterName=api + suffix,
        unitOfMeasure="1 GB" if unit.startswith("GB ") else "1 Hour",
        armRegionName=paired or _region(i),
    )
    if paired:
        return _response(
            item, dict(item, armRegionName=_region(i), isPrimaryMeterRegion=False)
        )
    return _response(item)


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def run_virtual_wan(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    cents = 0
    for index in range(500):
        for i, (sku, unit, _, _, usage, primary) in enumerate(OFFERS):
            row_id = f"hub-{index}-{i}"
            region = _region(i)
            lines.append(
                f"{row_id},Example hub {index}-{i},Virtual WAN,{region},{sku},1,{unit},{usage},0,,"
            )
            expected[row_id] = (
                sku,
                unit,
                region,
                usage,
                (i + 1) / 100,
                _price(970 + i)["meterId"],
                primary,
            )
            cents += (i + 1) * usage
    upload(pg, "hubs.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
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
        group.locator("textarea").fill(_reply(i))
    assert pg.inner_text("#retail-pasted") == "Review 20 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    rows = _rows(pg, download)
    assert len(rows) == 10_000 and all(r["source"] == "lookup" for r in rows)
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["region"],
            r["usage"],
            r["rate"],
            r["matchedMeter"],
            r.get("primaryRegion"),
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
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    pg.close()
    print(
        "Virtual WAN retained twenty offers across 10,000 rows and a reversed workbook."
    )
