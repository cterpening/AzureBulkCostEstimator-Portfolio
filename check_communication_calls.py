"""Offline mobile checks for Communication Services using fictional prices."""

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

# Each planner offer is scoped to an exact public consumption meter.
# Planner SKU, unit, service, product, API SKU, meter, API unit, product ID, region policy.
OFFERS = [
    (
        "Voice and video over IP",
        "user-minute",
        "Voice",
        "Voice and Video Calling",
        "A2AGroupCalling",
        "A2AGroupCalling User Minute",
        "1",
        "DZH318Z0DJ0L",
        "eastus",
    ),
    (
        "Mixed audio",
        "mixed recording minute",
        "Voice",
        "Call Recording",
        "Single Channel Mixed Audio",
        "Single Channel Mixed Audio Recording",
        "1 Minute",
        "DZH318Z08NHH",
        "Global",
    ),
    (
        "Mixed audio and video",
        "mixed recording minute",
        "Voice",
        "Call Recording",
        "Mixed Audio and Video",
        "Mixed Audio and Video Recording",
        "1 Minute",
        "DZH318Z08NHH",
        "Global",
    ),
    (
        "Unmixed audio",
        "recorded participant-minute",
        "Voice",
        "Call Recording",
        "Unmixed Audio",
        "Unmixed Audio Recording Participant",
        "1 Minute",
        "DZH318Z08NHH",
        "Global",
    ),
    (
        "Closed captions",
        "caption minute",
        "Voice",
        "Closed Captions",
        "Standard",
        "Standard Minute",
        "1",
        "DZH318Z0FW2C",
        "Global",
    ),
    (
        "Basic chat messages",
        "chat message sent",
        "Messaging",
        "Chat",
        "Basic",
        "Basic Sent Message",
        "1",
        "DZH318Z0D973",
        "eastus",
    ),
    (
        "Email sends",
        "email sent",
        "Email",
        "Email",
        "Basic",
        "Basic Sent Email",
        "1",
        "DZH318Z09TM8",
        "paired",
    ),
    (
        "Email transfer",
        "MB of email data",
        "Email",
        "Email",
        "Basic",
        "Basic Data Transferred",
        "1 MB",
        "DZH318Z09TM8",
        "paired",
    ),
]

# Fictional example: 100 calls x 3 app participants x 5 minutes. Each of
# the three recording formats covers 20 different calls. Email includes
# 500 recipient sends of 0.2 MB each. The eight charges total $52 per set.
USAGE = [1500, 100, 100, 300, 100, 2000, 500, 100]
RATES = [0.02, 0.01, 0.05, 0.03, 0.02, 0.001, 0.004, 0.01]


def _response_for(i):
    _, _, service, product, api_sku, meter, unit, product_id, region = OFFERS[i]
    primary = dict(
        _price(940 + i, RATES[i]),
        serviceFamily="Azure Communication Services",
        serviceName=service,
        productName=product,
        productId=product_id,
        skuName=api_sku,
        meterName=meter,
        unitOfMeasure=unit,
        armRegionName="Global" if region == "paired" else region,
    )
    if region == "paired":
        return _response(
            primary, dict(primary, armRegionName="eastus", isPrimaryMeterRegion=False)
        )
    return _response(primary)


def run_communication_calls(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    for index in range(1250):
        for i, (sku, unit, *_, region) in enumerate(OFFERS):
            row_id = f"app-{index}-{i}"
            billed = "eastus" if region == "paired" else region
            lines.append(
                f"{row_id},App {index},Communication Services,{billed},{sku},1,{unit},{USAGE[i]},0,,"
            )
            expected[row_id] = (
                sku,
                unit,
                billed,
                USAGE[i],
                RATES[i],
                _price(940 + i)["meterId"],
                "Global" if region == "paired" else None,
            )
    upload(pg, "apps.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    # Noninterchangeable charges use the same API data type. Verify the
    # planner's labels as well as the optional parent meter evidence.
    for i, (sku, unit, *_) in enumerate(OFFERS):
        if i == 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        assert sku in summary.inner_text() and unit in summary.inner_text()
        summary.click()
        group.locator("textarea").fill(_response_for(i))
    assert pg.inner_text("#retail-pasted") == "Review 8 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    assert pg.inner_text("#monthly") == "$65,000.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    saved = _rows(pg, download)
    assert len(saved) == 10_000 and all(r["source"] == "lookup" for r in saved)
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
        for r in saved
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    inventory = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", inventory, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == saved
    assert pg.inner_text("#monthly") == "$65,000.00"
    pg.close()
    print(
        "Communication Services retained eight billing offers across 10,000 rows and a reversed workbook."
    )
