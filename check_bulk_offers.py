"""Exercise bulk offer selection offline without retrieving any live prices."""

import json

SQL_SKU = "General Purpose Gen5, 4 vCores, compute only"


def _inventory():
    # Ten blocks put matching rows on every page. The first row is always
    # unpriced so its group is first under Missing details or quote.
    lines = ["Name,Service,SKU,Region,Unit,Quantity,Monthly usage,Usage basis,Included,Price"]
    for i in range(10000):
        index = i % 1000
        service, sku, region, unit = "SQL Database", "General Purpose", "eastus", "database-hour"
        price = ""
        if index == 1:
            price = "0.25"
        elif index == 2:
            price = "0"
        elif index == 3:
            region = "westus"
        elif index == 4:
            sku = "Business Critical"
        elif index == 5:
            unit = "GB-month of data"
        elif index == 6:
            service, sku, unit = "Virtual Machines", "Standard_D2s_v5", "hour"
        reading = "704,combined" if i % 2 else "176,each"
        allowance = 4 if index == 7 else 0
        lines.append(f"Fictional {i},{service},{sku},{region},{unit},4,{reading},{allowance},{price}")
    return "\n".join(lines).encode()


def _verify(rows, original):
    assert len(rows) == len(original) == 10000
    for i, (row, prior) in enumerate(zip(rows, original, strict=True)):
        expected = prior if 1 <= i % 1000 <= 6 else {**prior, "sku": SQL_SKU}
        assert row == expected, f"Unexpected changes on inventory row {i + 2}"


def run_bulk_offers(new, upload, download, submit):
    pg = new()
    upload(pg, "fictional-databases.csv", _inventory())
    pg.wait_for_selector("#submit:enabled", timeout=45000)
    submit(pg)
    original = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(original) == len({r["id"] for r in original}) == 10000
    assert all(r["origin"] == f"CSV row {i + 2}" for i, r in enumerate(original))
    assert original[1]["rate"] == 0.25 and original[2]["rate"] == 0
    assert original[7]["included"] == 4 and original[7]["usageBasis"] == "combined"
    assert pg.inner_text("#monthly") == "$1,760.00"

    pg.click("#retail")
    pg.click("#retail-missing")
    assert pg.input_value("#retail-tab") == "missing"
    pg.locator("#retail-list [data-choose]").first.click()
    pg.select_option("#offer-choice", SQL_SKU)
    assert pg.is_disabled("#submit") and not pg.is_checked("#offer-confirm")
    assert "9,940 of 9,940" in pg.inner_text("#offer-preview")
    assert "× 4 per database-hour" in pg.inner_text("#offer-detail")
    pg.check("#offer-confirm")
    pg.click("#offer-next")
    pg.uncheck('#offer-rows [data-row="6"]')
    assert "9,939 of 9,940" in pg.inner_text("#offer-preview")
    assert pg.is_disabled("#submit") and not pg.is_checked("#offer-confirm")
    pg.check("#offer-all")
    assert "9,940 of 9,940" in pg.inner_text("#offer-preview")
    pg.check("#offer-confirm")
    submit(pg)
    pg.wait_for_selector("#retail-requests")
    assert pg.input_value("#retail-tab") == "ready"
    assert "9,940 rows" in pg.inner_text("#retail-list")
    # One query covers 9,940 rows. Resource IDs and usages remain local.
    meters = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(meters) == 2
    assert {"service": "SQL Database", "region": "eastus", "sku": SQL_SKU, "unit": "database-hour"} in meters
    assert {"service": "Virtual Machines", "region": "eastus", "sku": "Standard_D2s_v5", "unit": "hour"} in meters
    pg.click("#cancel")
    assert pg.inner_text("#monthly") == "$1,760.00"
    _verify(json.loads(download(pg, "#save"))["project"]["rows"], original)

    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    returned = download(pg, "#submit")
    upload(pg, "returned-databases.csv", returned, "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    _verify(json.loads(download(pg, "#save"))["project"]["rows"], original)
    pg.close()
    print("Bulk offer selection preserved 10,000 inputs and prepared one query for 9,940 SQL rows.")
