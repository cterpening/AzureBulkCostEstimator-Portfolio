"""Mobile DDoS plan charges with a single allowance across a large inventory."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response


def _meter(number, meter, rate):
    local = dict(
        _price(number, rate),
        isPrimaryMeterRegion=False,
        serviceName="Azure DDOS Protection",
        productName="Azure DDOS Protection",
        skuName="Network Protection",
        meterName="Network Protection " + meter,
        unitOfMeasure="1 Hour",
    )
    return local, dict(local, armRegionName="Global", isPrimaryMeterRegion=True)


PLAN = _meter(951, "Plan", 0.05)
RESOURCE = _meter(952, "Resource", 0.001)


def run_ddos_plans(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group",
        "base,Example plan,DDoS Protection,eastus,Network Protection (730 h),1,plan-month,1,0,,,",
    ]
    for i in range(9999):
        lines.append(
            f"ip-{i},Example IP {i},DDoS Protection,eastus,All protected IPs (730 h),1,protected IP-month,1,0,,,Example plan"
        )
    upload(pg, "network.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    groups = pg.locator("#retail-list details")
    assert groups.count() == 2
    for unit, offer in (("plan-month", PLAN), ("protected IP-month", RESOURCE)):
        group = groups.filter(has_text=unit)
        group.locator("summary").click()
        group.locator("textarea").fill(_response(*offer))
    pg.press("#retail-pasted", "Enter")
    assert pg.locator("[data-price]").count() == 2 and pg.is_disabled("#submit")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 730 x $0.05 plus 9,899 excess IPs at 730 x $0.001 each.
    assert pg.inner_text("#monthly") == "$7,262.77"
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 10_000 and rows[0]["id"] == "base"
    assert all(r["region"] == "eastus" and r["primaryRegion"] == "Global" for r in rows)
    assert rows[0]["rate"] == 36.5 and rows[0]["matchedMeter"] == PLAN[0]["meterId"]
    assert all(
        row["id"] == f"ip-{i}"
        and row["unit"] == "protected IP-month"
        and row["scope"] == "Example plan"
        and row["source"] == "lookup"
        and row["rate"] == 0
        and row["bands"] == "100=0.73"
        and row["matchedMeter"] == RESOURCE[0]["meterId"]
        for i, row in enumerate(rows[1:])
    )
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "reversed.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == rows
    assert pg.inner_text("#monthly") == "$7,262.77"
    pg.locator('#lines tr[data-id="ip-0"] button[data-do="edit"]').first.click()
    pg.fill("#usage", "0.5")
    assert "Group pending" in pg.inner_text("#preview")
    submit(pg)
    assert (
        pg.inner_text("#monthly") == "$36.50"
        and pg.inner_text("#sum-label") == "Priced subtotal"
    )
    pg.close()
    print(
        "One DDoS plan and 9,999 IPs shared 100 included IPs and survived a reversed workbook."
    )
