"""Mobile 10,000-row domain and load-balancer workbook with fictional prices."""

import json
from io import BytesIO

import openpyxl

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response

DOMAIN = "Entra Domain Services"
LB = "Load Balancer"
# Service, SKU, billing unit, meter, usage. Nonidentical synthetic rates
# distinguish user and resource forests and regional and Global balancers.
OFFERS = [
    (DOMAIN, "Standard", "domain-hour", "Standard User Forest", 48),
    (DOMAIN, "Enterprise user forest", "domain-hour", "Enterprise User Forest", 31),
    (
        DOMAIN,
        "Enterprise resource forest",
        "domain-hour",
        "Enterprise Resource Forest",
        20,
    ),
    (DOMAIN, "Premium user forest", "domain-hour", "Premium User Forest", 32),
    (DOMAIN, "Premium resource forest", "domain-hour", "Premium Resource Forest", 9),
    (
        LB,
        "Standard first 5 rules",
        "rule bundle-hour",
        "Standard Included LB Rules and Outbound Rules",
        5,
    ),
    (
        LB,
        "Standard additional rules only",
        "rule-hour",
        "Standard Overage LB Rules and Outbound Rules",
        6,
    ),
    (LB, "Standard", "GB processed", "Standard Data Processed", 25),
    (
        LB,
        "Global first 5 rules",
        "rule bundle-hour",
        "Global Included LB Rules and Outbound Rules",
        10,
    ),
    (
        LB,
        "Global additional rules only",
        "rule-hour",
        "Global Overage LB Rules and Outbound Rules",
        33,
    ),
]


def _response_for(i):
    service, sku, unit, meter, _ = OFFERS[i]
    api_unit = {
        "domain-hour": "1/Hour",
        "rule-hour": "1/Hour",
        "rule bundle-hour": "1 Hour",
        "GB processed": "1 GB",
    }[unit]
    product = "Microsoft Entra Domain Services" if service == DOMAIN else LB
    item = dict(
        _price(1150 + i, (i + 1) / 100),
        serviceName=product,
        productName=product,
        skuName=sku.split()[0],
        productId="DZH318Z0BQFM" if service == DOMAIN else "DZH318Z0BNXH",
        meterName=meter,
        armRegionName="Global",
        unitOfMeasure=api_unit,
    )
    if service == DOMAIN:
        return _response(
            item, dict(item, armRegionName="eastus", isPrimaryMeterRegion=False)
        )
    return _response(item)


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _starter(new, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.fill("#pasted", "1 Entra Domain Services | eastus | Standard | domain-hour")
    pg.click("#extras-summary")
    for label in (
        "Standard load balancer bundle",
        "Additional load balancing rules",
        "Load balancer traffic",
    ):
        option = pg.locator("#meter-options label", has_text=label)
        option.locator(f'input[data-parent="{DOMAIN}"]').check()
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")), read_only=True)
    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    records = [
        dict(zip(headers, cells, strict=True))
        for cells in sheet.iter_rows(min_row=6, values_only=True)
    ]
    book.close()
    submit(pg)
    rows = _rows(pg, download)
    assert len(records) == len(rows) == 4
    assert {c["link"] for c in rows[0]["checks"]} == {r["id"] for r in rows[1:]}
    for i, (record, row) in enumerate(zip(records, rows, strict=True)):
        service, sku, unit = OFFERS[0 if not i else i + 4][:3]
        assert record["Service"] == row["service"] == service
        assert record["SKU"] == row["sku"] == sku
        assert record["Billing unit"] == row["unit"] == unit
        assert record["Region"] == row["region"] == ("Global" if i else "eastus")
        assert record["Planner row ID"] == row["id"]
        if i:
            assert row["quantity"] is None and row["usage"] is None
    pg.close()


def run_domain_services(new, upload, download, submit):
    _starter(new, download, submit)
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    cents = 0
    for index in range(1000):
        for i, (service, sku, unit, _, usage) in enumerate(OFFERS):
            row_id = f"domain-{index}-{i}"
            region = "eastus" if service == DOMAIN else "Global"
            lines.append(
                f"{row_id},Example resource {index}-{i},{service},{region},{sku},1,{unit},{usage},0,,"
            )
            expected[row_id] = (
                service,
                sku,
                unit,
                region,
                usage,
                (i + 1) / 100,
                _price(1150 + i)["meterId"],
                "Global" if service == DOMAIN else None,
            )
            cents += (i + 1) * usage
    upload(pg, "domains.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    for i, (_, sku, unit, *_) in enumerate(OFFERS):
        if i and i % 6 == 0:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        assert sku in summary.inner_text() and unit in summary.inner_text()
        summary.click()
        group.locator("textarea").fill(_response_for(i))
    assert pg.inner_text("#retail-pasted") == "Review 10 pasted prices"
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
            r["service"],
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
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    assert all(
        r["source"] == "missing"
        and r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"]["matchedMeter"] == before["matchedMeter"]
        and r["id"] == before["id"]
        for r, before in zip(expired, rows, strict=True)
    )
    pg.close()
    print(
        "Five Entra forest and five Load Balancer offers retained evidence through 10,000 rows, sorted Excel and expiry."
    )
