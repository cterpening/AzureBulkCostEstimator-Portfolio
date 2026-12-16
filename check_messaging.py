"""Exercise Service Bus and Relay billing in Chromium with fictional retail pairs."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price, _response

BUS = "Service Bus"
RELAY = "Relay"
OFFERS = {
    "Standard": (BUS, "subscription-hour", 730),
    "Standard operations": (BUS, "million operations", 2504),
    "Standard brokered connections": (BUS, "connection-month", 501000),
    "Hybrid Connections": (RELAY, "listener-month", 1),
    "Hybrid transfer": (RELAY, "GB of total hybrid transfer", 13),
}
CHILDREN = {
    "Messaging operations": "Standard operations",
    "Brokered connections": "Standard brokered connections",
    "Hybrid data overage": "Hybrid transfer",
}


def _inventory(pg, upload, download, submit):
    pg.click("#paste")
    pg.fill(
        "#pasted",
        "1 Service Bus | eastus | Standard | subscription-hour\n"
        "1 Relay | eastus | Hybrid Connections | listener-month",
    )
    pg.click("#extras-summary")
    for label, sku in CHILDREN.items():
        service, unit, _ = OFFERS[sku]
        option = pg.locator("#meter-options label", has_text=f"{label} · {unit}")
        option.locator(f'input[data-parent="{service}"]').check()
    assert "5 Excel rows" in pg.inner_text("#sheet-size")
    data = download(pg, "#list-excel")
    submit(pg)
    draft = json.loads(download(pg, "#save"))["project"]["rows"]
    by_id = {r["id"]: r for r in draft}
    assert len(by_id) == len(draft) == len(OFFERS)
    assert {r["sku"] for r in draft} == set(OFFERS)
    assert {
        c["label"]: by_id[c["link"]]["sku"]
        for r in draft for c in r.get("checks", [])
    } == CHILDREN

    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    assert len(records) == len(draft)
    for cells in records:
        record = dict(zip(headers, cells, strict=True))
        row = by_id[record["Planner row ID"].value]
        sku = record["SKU"].value
        service, unit, usage = OFFERS[sku]
        assert sku == row["sku"] and service == row["service"]
        assert record["Region"].value == row["region"] == "eastus"
        assert record["Billing unit"].value == row["unit"] == unit
        record["Quantity"].value = 1
        record["Monthly usage"].value = usage
        if sku in CHILDREN.values():
            record["Pricing group"].value = f"March {sku}"
    for a, b in zip(records[0], records[-1], strict=True):
        a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    upload(pg, "messaging.xlsx", edited.getvalue(), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "5"
    submit(pg)
    return {r["sku"]: r["id"] for r in draft}


def _pair(number, meter, unit, bands):
    primary = [
        dict(
            _price(number, rate),
            serviceName=BUS,
            productName=BUS,
            skuName="Standard" if meter.startswith("Standard") else "Hybrid Connections",
            meterName=meter,
            unitOfMeasure=unit,
            tierMinimumUnits=minimum,
            armRegionName="Global",
        )
        for minimum, rate in bands
    ]
    regional = [dict(p, armRegionName="eastus", isPrimaryMeterRegion=False) for p in primary]
    result = {"item": primary[0], "regionalItem": regional[0], "checkedAt": CHECKED}
    if len(primary) > 1:
        result.update(tiers=primary[1:], regionalTiers=regional[1:])
    return result


def _bulk(pg, upload, download, submit):
    fixtures = {
        "Standard": _pair(701, "Standard Base Unit", "1/Hour", [(0, 0.1)]),
        "Standard operations": _pair(
            702, "Standard Messaging Operations", "1M",
            [(0, 0), (13, 1), (100, 0.5), (2500, 0.25)],
        ),
        "Standard brokered connections": _pair(
            703, "Standard Brokered Connection", "1",
            [(0, 0), (1000, 0.01), (100000, 0.005), (500000, 0.0025)],
        ),
        "Hybrid Connections": _pair(704, "Hybrid Connections Listener Unit", "1 Hour", [(0, 0.03)]),
        "Hybrid transfer": _pair(705, "Hybrid Connections Data Transfer", "1 GB", [(0, 0), (5, 0.2)]),
    }
    pg.click("#retail")
    meters = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(meters) == len(OFFERS)
    for request in meters:
        sku = request["sku"]
        service, unit, _ = OFFERS[sku]
        assert request == {"service": service, "sku": sku, "unit": unit, "region": "eastus"}
        fixtures[sku]["request"] = request

    # Reject the alternate base unit even when the regional and Global rates agree.
    base = fixtures["Standard"]
    group = pg.locator("#retail-list details", has_text="subscription-hour")
    group.locator("summary").click()
    wrong = [dict(base[k], unitOfMeasure="1/Month") for k in ("item", "regionalItem")]
    group.locator("textarea").fill(_response(*wrong))
    group.locator("[data-read]").click()
    assert pg.is_visible("#error") and not pg.locator("[data-price]").count()

    result = {"kind": "azure-retail-results-v1", "results": list(reversed(fixtures.values()))}
    upload(pg, "synthetic.json", json.dumps(result).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.locator("[data-price]").count() == len(OFFERS), pg.inner_text("#retail-list")
    pg.check("#retail-all")
    # Base 73, operations 87 + 1200 + 1, connections 990 + 2000 + 2.50,
    # listener 730 x 0.03, transfer (13 - 5) x 0.20.
    assert "$4,377.00" in pg.inner_text("#retail-summary")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$4,377.00"
    return fixtures


def run_messaging(new, upload, download, submit):
    pg = _page(new, 390)
    ids = _inventory(pg, upload, download, submit)
    fixtures = _bulk(pg, upload, download, submit)
    data = download(pg, "#save")
    project = json.loads(data)["project"]
    for row in project["rows"]:
        sku = row["sku"]
        assert row["id"] == ids[sku] and row["usage"] == OFFERS[sku][2]
        assert row["region"] == "eastus" and row["primaryRegion"] == "Global"
        assert row["matchedMeter"] == fixtures[sku]["item"]["meterId"]
        assert row["source"] == "lookup" and row["validUntil"] == EXPIRES
        if sku in CHILDREN.values():
            assert row["scope"] == f"March {sku}" and row["included"] == 0
            assert row["rate"] == 0
            assert row["bands"] == " | ".join(
                f"{tier['tierMinimumUnits']}={tier['retailPrice']}" for tier in fixtures[sku]["tiers"]
            )
        else:
            assert row["rate"] == (0.1 if sku == "Standard" else 21.9)
    pg.close()

    pg = _page(new, 390)
    upload(pg, "messaging.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"] == project
    assert pg.inner_text("#monthly") == "$4,377.00"
    listener = ids["Hybrid Connections"]
    pg.click(f'#lines tr[data-id="{listener}"] button[data-do="edit"]')
    pg.fill("#rate", "22.90")
    pg.click("#quote-options summary")
    pg.fill("#quote-ref", "Example monthly listener contract")
    submit(pg)
    assert pg.inner_text("#monthly") == "$4,378.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "$22.90"
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 5
    for row in rows:
        if row["id"] == listener:
            assert row["source"] == "manual" and row["rate"] == 22.9
            assert row["quoteRef"] == "Example monthly listener contract"
            assert "primaryRegion" not in row and "matchedMeter" not in row
        else:
            assert row["rate"] is None and row["previousRate"]["reason"] == "expired"
    pg.close()
    print("Service Bus and Relay companion meters, graduated prices and monthly quote passed.")
