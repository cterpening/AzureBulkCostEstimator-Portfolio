"""Exercise storage unit conversions, regional pricing and expiry offline."""

import csv
import json
from io import StringIO

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

REGISTRY = "Container Registry"
TABLE = "Table Storage"
SAN = "Elastic SAN"
PG = "PostgreSQL Flexible Server"
PG_SERVICE = "Azure Database for PostgreSQL"

# Service, planner SKU, billing unit, region, reading and fictional API rate.
# Registry storage is the net 45 GB-days above the daily allowance.
OFFERS = [
    (REGISTRY, "Standard", "day", "Global", 30, 0.7),
    (REGISTRY, "Excess registry storage", "GB-day", "Global", 45, 1.37),
    (REGISTRY, "Shared build tasks", "CPU-second", "Global", 12, 0),
    (TABLE, "Standard LRS", "GB-month", "eastus", 100, 0.03),
    (TABLE, "Standard LRS read", "10K transactions", "eastus", 4, 0.05),
    (SAN, "Premium base unit, LRS", "GiB-month", "eastus", 1024, 0.02),
    (
        SAN,
        "Premium capacity only, LRS",
        "GiB-month of capacity-only storage",
        "eastus",
        2048,
        0.01,
    ),
    (PG, "Excess backup storage (LRS)", "GB-month of backup", "eastus", 90, 0.04),
    (REGISTRY, "Premium", "day", "Global", 30, 1.2),
    (REGISTRY, "Premium geo-replication", "replica-day", "Global", 20, 0.8),
]

# Independent consumption meter fixtures, including exact denominator.
METERS = [
    (REGISTRY, REGISTRY, "Standard", "Standard Registry Unit", "1/Day"),
    (REGISTRY, REGISTRY, "Standard", "Data Stored", "1 GB/Month"),
    (REGISTRY, REGISTRY, "Standard", "Task vCPU Duration", "1 Second"),
    ("Storage", "Tables", "Standard LRS", "LRS Data Stored", "1 GB/Month"),
    ("Storage", "Tables", "Standard LRS", "Read Operations", "10K"),
    (
        "Storage",
        "Azure Elastic SAN",
        "Premium LRS",
        "Premium LRS Provisioned Base Unit",
        "1 GiB/Month",
    ),
    (
        "Storage",
        "Azure Elastic SAN",
        "Premium LRS",
        "Premium LRS Provisioned Capacity Unit",
        "1 GiB/Month",
    ),
    (
        PG_SERVICE,
        PG_SERVICE + " Flexible Server Backup Storage",
        "Backup Storage LRS",
        "Backup Storage LRS Data Stored",
        "1 GB/Month",
    ),
    (REGISTRY, REGISTRY, "Premium", "Premium Registry Unit", "1/Day"),
    (REGISTRY, REGISTRY, "Premium", "Premium Registry Replication Unit", "1/Day"),
]


def _primary(i):
    service, _, _, _, _, rate = OFFERS[i]
    api, product, sku, meter, unit = METERS[i]
    primary = dict(
        _price(1300 + i, rate),
        serviceName=api,
        productName=product,
        skuName=sku,
        meterName=meter,
        unitOfMeasure=unit,
        armRegionName="Global" if service in (REGISTRY, TABLE) else "eastus",
    )
    if service == TABLE:
        primary["productId"] = "DZH318Z0BNZ5"
    return primary


def _response_rows(i):
    primary = _primary(i)
    if i == 2:
        return [
            dict(primary, tierMinimumUnits=6000, retailPrice=0.02, unitPrice=0.02),
            primary,
        ]
    if OFFERS[i][0] == TABLE:
        return [
            primary,
            dict(primary, armRegionName="eastus", isPrimaryMeterRegion=False),
        ]
    return [primary]


def _invalid(i):
    if i == 1:
        return [dict(_primary(i), unitOfMeasure="1 GB/Day")]
    if i == 2:
        return [_primary(i)]
    if i == 3:
        return [_primary(i)]
    if i == 4:
        primary, local = _response_rows(i)
        return [primary, dict(local, unitPrice=1, retailPrice=1)]
    if i in (8, 9):
        return [_primary(17 - i)]
    if i in (5, 6):
        return [_primary(11 - i)]
    return [dict(_primary(i), unitOfMeasure="1 GiB/Month")]


def _inventory():
    out = StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "Planner row ID",
            "Resource name",
            "Service",
            "Region",
            "SKU",
            "Quantity",
            "Billing unit",
            "Usage each",
            "Included units",
            "USD per unit",
            "Rate source",
            "Pricing group",
        ]
    )
    expected = {}
    for n in range(1000):
        for i, (service, sku, unit, region, usage, rate) in enumerate(OFFERS):
            key = f"s-{n}-{i}"
            scope = "Account tasks" if i == 2 else ""
            writer.writerow(
                [
                    key,
                    f"Private workload {n} {'premium' if i >= 8 else service}",
                    service,
                    region,
                    sku,
                    1,
                    unit,
                    usage,
                    0,
                    "",
                    "",
                    scope,
                ]
            )
            expected[key] = (
                service,
                region,
                sku,
                unit,
                usage,
                rate,
                scope,
                _price(1300 + i)["meterId"],
                30 if i == 1 else None,
                "6000=0.02" if i == 2 else None,
                "Global" if service == TABLE else None,
            )
    return out.getvalue().encode(), expected


def _check_held(new, upload, download, submit, saved):
    # Substituting the billing dimensions in a saved file must not attach
    # an existing lookup to a different offer, rate denominator or scope.
    data = json.loads(saved)
    rows = data["project"]["rows"]
    rows[0]["sku"] = "Basic"
    rows[1]["priceUnits"] = 31
    rows[2]["bands"] = "6001=0.02"
    del rows[3]["primaryRegion"]
    rows[4]["region"] = "westus2"
    rows[5]["matchedMeter"] = rows[6]["matchedMeter"]
    rows[6]["sku"] = rows[5]["sku"]
    rows[7]["unit"] = "GiB-month"
    pg = _page(new, 390)
    upload(pg, "changed.json", json.dumps(data).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    checked = _rows(pg, download)
    assert all(
        r["rate"] is None and r["previousRate"]["reason"] == "unverified"
        for r in checked[:8]
    )
    assert checked[8:] == rows[8:]
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.close()


def run_storage_meters(new, upload, download, submit):
    pg = _page(new, 390)
    inventory, expected = _inventory()
    upload(pg, "storage.csv", inventory)
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private workload" not in requests and b"Account tasks" not in requests
    assert json.loads(requests)["meters"] == [
        {"service": service, "sku": sku, "unit": unit, "region": region}
        for service, sku, unit, region, *_ in OFFERS
    ]
    for i, (_, sku, unit, *_) in enumerate(OFFERS):
        if i == 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        title = summary.inner_text()
        assert sku in title and unit in title
        summary.click()
        box = group.locator("textarea")
        if i:
            box.fill(_response(*_invalid(i)))
            group.locator("[data-read]").click()
            assert pg.is_visible("#error") and pg.is_hidden("#submit")
        box.fill(_response(*_response_rows(i)))
    assert pg.inner_text("#retail-pasted") == "Review 10 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # Each set uses storage at $1.37 * 45 / 30 = $2.055 rounded to $2.06.
    # $122.82 * 1,000 sets plus 6,000 paid seconds at $0.02 after a
    # single shared 6,000-second allowance on 12,000 gross CPU-seconds.
    assert pg.inner_text("#monthly") == "$122,940.00"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(r["source"] == "lookup" for r in rows)
    assert {
        r["id"]: (
            r["service"],
            r["region"],
            r["sku"],
            r["unit"],
            r["usage"],
            r["rate"],
            r.get("scope", ""),
            r["matchedMeter"],
            r.get("priceUnits"),
            r.get("bands"),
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
    saved = download(pg, "#save")
    assert json.loads(saved)["project"]["rows"] == rows
    assert pg.inner_text("#monthly") == "$122,940.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    assert len(expired) == len(rows)
    for row, original in zip(expired, rows, strict=True):
        assert row["id"] == original["id"] and row["rate"] is None
        prior = row["previousRate"]
        assert prior["reason"] == "expired"
        for field in ("priceUnits", "rate", "matchedMeter", "bands", "primaryRegion"):
            assert prior.get(field) == original.get(field)
    pg.close()
    _check_held(new, upload, download, submit, saved)
    print(
        "10,000 storage charges retained shared build tiers, regional pairs and monthly unit conversions through Excel, edits and expiry."
    )
