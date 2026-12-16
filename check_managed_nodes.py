"""Exercise mixed DocumentDB and Cassandra estimates with fictional rates."""

import json

from check_foundry import _reversed_inventory
from check_retail import EXPIRES, _page, _price, _response

CASSANDRA = "Managed Instance for Apache Cassandra"
DATA = "General Purpose Storage"
CORE = dict(
    _price(921, 0.0625),
    serviceName="Azure Cosmos DB",
    productName="Azure DocumentDB",
    productId="DZH318Z0J95H",
    armSkuName="Azure_Cosmos_DB_for_MongoDB_Coordinator_Node_1vCore",
    skuName="Coordinator Node 1 vCore",
    meterName="vCore",
    unitOfMeasure="1 Hour",
)
STORAGE = dict(
    _price(922, 0.125),
    serviceName="Azure Cosmos DB",
    productName="Azure DocumentDB",
    productId="DZH318Z0J95H",
    armSkuName="Azure_Cosmos_DB_for_MongoDB_General_Purpose_Storage",
    skuName=DATA,
    meterName="General Purpose Storage Data Stored",
    unitOfMeasure="1 GB/Month",
)
NODE = dict(
    _price(923, 0.25),
    serviceName="Azure " + CASSANDRA,
    productName="Azure " + CASSANDRA + " - Compute",
    skuName="Standard D2s v4",
    meterName="Standard D2s v4 vCore",
    unitOfMeasure="1 Hour",
)


def _inventory():
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    for i in range(2500):
        hours = 718 + i % 5
        # Three M30 shards and one M200 shard each have a standby.
        # Eight provisioned volumes are billed for the full month.
        for key, service, sku, count, unit, usage, meter, rate in (
            ("small", "DocumentDB", "M30", 6, "node-hour", hours, CORE, 0.125),
            ("large", "DocumentDB", "M200", 2, "node-hour", hours, CORE, 4),
            ("disk", "DocumentDB", DATA, 8, "GiB-month of data", 512, STORAGE, 0.125),
            ("cluster", CASSANDRA, "D2s v4", 3, "node-hour", hours, NODE, 0.25),
        ):
            row_id = f"{key}-{i}"
            lines.append(
                f"{row_id},Demo {i},{service},eastus,{sku},{count},{unit},{usage},0,,"
            )
            expected[row_id] = (
                service,
                sku,
                count,
                unit,
                usage,
                meter["meterId"],
                rate,
            )
    return "\n".join(lines).encode(), expected


def _match(pg):
    pg.click("#retail")
    groups = pg.locator("#retail-list details")
    assert groups.count() == 4
    # Check that no matching hourly label can override the offer dimensions.
    for sku, wrong in (
        ("M30", dict(CORE, productId="Another product")),
        ("M200", dict(CORE, armSkuName="Worker")),
        (DATA, CORE),
        ("D2s v4", dict(NODE, skuName="Standard_D2s_v4")),
    ):
        group = groups.filter(has_text=sku)
        group.locator("summary").click()
        group.locator("textarea").fill(_response(wrong))
    pg.click("#retail-pasted")
    assert pg.locator("[data-price]").count() == 0 and pg.is_hidden("#submit")
    pg.click("#retail-reset")
    for sku, meter in (
        ("D2s v4", NODE),
        (DATA, STORAGE),
        ("M200", CORE),
        ("M30", CORE),
    ):
        group = groups.filter(has_text=sku)
        group.locator("summary").click()
        group.locator("textarea").fill(_response(meter))
    pg.press("#retail-pasted", "Enter")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    assert pg.locator("[data-price]").count() == 4
    assert pg.is_disabled("#submit")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")


def run_managed_nodes(new, upload, download, submit):
    pg = _page(new, 390)
    data, expected = _inventory()
    upload(pg, "mixed-nodes.csv", data)
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    _match(pg)
    submit(pg)
    # 2,500 pools averaging 720 hours. DocumentDB has 6 x 2 + 2 x 64
    # vCores. The Cassandra hourly rate covers one node, not each vCPU.
    # 2500 * (720 * (140 * 0.0625 + 3 * 0.25) + 8 * 512 * 0.125).
    assert pg.inner_text("#monthly") == "$18,380,000.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == 10_000
    assert all(
        row["source"] == "lookup"
        and row["checkedAt"] == "2026-03-02T11:00:00.000Z"
        and row["validUntil"] == EXPIRES
        for row in saved
    )
    assert {
        row["id"]: (
            row["service"],
            row["sku"],
            row["quantity"],
            row["unit"],
            row["usage"],
            row["matchedMeter"],
            row["rate"],
        )
        for row in saved
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    inventory = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", inventory, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == saved
    assert pg.inner_text("#monthly") == "$18,380,000.00"
    pg.close()
    print(
        "DocumentDB and Cassandra preserved 10,000 node and storage rows across a reversed workbook."
    )
