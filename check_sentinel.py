"""Offline mobile Sentinel estimates using synthetic rates and identifiers."""

import csv
import json
from io import StringIO

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows, _xlsx

SERVICE = "Microsoft Sentinel"
# Planner SKU, unit, reading, API rate, SKU, meter and unit.
OFFERS = [
    (
        "Analytics pay-as-you-go",
        "GB",
        60,
        0.5,
        "Pay-as-you-go",
        "Pay-as-you-go Analysis",
        "1 GB",
    ),
    (
        "Analytics retention after 90 days",
        "GB-month analytics retention",
        180,
        0.03,
        "Analytics Logs",
        "Analytics Logs Data Retention",
        "1 GB/Month",
    ),
    (
        "Data lake ingestion",
        "GB lake-only ingestion",
        24,
        0.8,
        "Data lake ingestion",
        "Data lake ingestion Data Processed",
        "1 GB",
    ),
    (
        "Data lake processing",
        "GB lake-only processing",
        24,
        0.2,
        "Data processing",
        "Data processing Data Processed",
        "1 GB",
    ),
    (
        "Data lake storage",
        "compressed GB-month",
        100,
        0.03,
        "Data lake storage",
        "Data lake storage Data Stored",
        "1 GB/Month",
    ),
    (
        "Data lake query",
        "GB scanned",
        60,
        0.07,
        "Data lake query",
        "Data lake query Data Analyzed",
        "1 GB",
    ),
    (
        "Advanced Data Insights",
        "compute-hour",
        96,
        0.1,
        "Advanced Data Insights",
        "Advanced Data Insights",
        "1 Hour",
    ),
    ("Custom graph build", "graph build-second", 300, 2.4, "Graph", "Graph", "1 Hour"),
    (
        "Custom graph query",
        "billed graph query-second",
        60,
        2.4,
        "Graph",
        "Graph",
        "1 Hour",
    ),
]


def _meter(i):
    _, _, _, rate, sku, name, unit = OFFERS[i]
    product = "Log Analytics" if i == 1 else "Sentinel"
    return dict(
        _price(1700 + min(i, 7), rate),
        serviceName=product,
        productName=product,
        productId="DZH318Z0BQD2" if i == 1 else "DZH318Z0CF6H",
        skuName=sku,
        meterName=name,
        unitOfMeasure=unit,
        armRegionName="Global" if i == 1 else "eastus",
    )


def _inventory():
    data = StringIO()
    writer = csv.writer(data)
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
        ]
    )
    expected = {}
    for n in range(1000):
        for slot in range(10):
            i = min(slot, 8)
            sku, unit, usage, rate, *_ = OFFERS[i]
            quantity = 1
            if slot == 9:
                quantity, usage = 2, 90
            key = f"sec-{n}-{slot}"
            writer.writerow(
                [
                    key,
                    f"Private workspace {n}",
                    SERVICE,
                    "eastus",
                    sku,
                    quantity,
                    unit,
                    usage,
                    0,
                    "",
                    "",
                ]
            )
            expected[key] = (
                sku,
                unit,
                quantity,
                usage,
                {7: 117.6, 8: 14.4}.get(i, rate),
                3600 if i > 6 else None,
                _meter(i)["meterId"],
                "Global" if i == 1 else None,
            )
    return data.getvalue().encode(), expected


def run_sentinel(new, upload, download, submit):
    pg = _page(new, 390)
    data, expected = _inventory()
    upload(pg, "sentinel.csv", data)
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private workspace" not in requests
    assert json.loads(requests)["meters"] == [
        {"service": SERVICE, "region": "eastus", "sku": sku, "unit": unit}
        for sku, unit, *_ in OFFERS
    ]
    for i, (sku, unit, *_) in enumerate(OFFERS):
        if i == 6:
            pg.click("#retail-next")
        card = pg.locator("#retail-list details").nth(i % 6)
        title = card.locator("summary")
        assert sku in title.inner_text() and unit in title.inner_text()
        title.click()
        box = card.locator("textarea")
        offer = _meter(i)
        invalid = offer if i == 1 else _meter(6 if i > 6 else 7)
        box.fill(_response(invalid))
        card.locator("[data-read]").click()
        assert pg.is_visible("#error") and pg.is_hidden("#submit")
        if i == 1:
            box.fill(
                _response(
                    offer,
                    dict(offer, armRegionName="eastus", isPrimaryMeterRegion=False),
                )
            )
        else:
            box.fill(_response(offer))
    assert pg.inner_text("#retail-pasted") == "Review 9 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # Notebook $9.60, 49-core 300s build $9.80, three 6-core queries
    # at 60, 90 and 90s $0.96, ingestion/storage/scans $66.60.
    assert pg.inner_text("#monthly") == "$86,960.00"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(r["source"] == "lookup" for r in rows)
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["quantity"],
            r["usage"],
            r["rate"],
            r.get("priceUnits"),
            r["matchedMeter"],
            r.get("primaryRegion"),
        )
        for r in rows
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    workbook = download(pg, "#submit")
    units = {r["SKU"]: r["API unit"] for r in _xlsx(workbook, "Retail offers") if r["Service"] == SERVICE}
    assert units["Custom graph build"] == "1 Hour × 49 per 3600 graph build-second"
    assert units["Custom graph query"] == "1 Hour × 6 per 3600 billed graph query-second"
    book = _reversed_inventory(workbook)
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == rows and pg.inner_text("#monthly") == "$86,960.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    for row, old in zip(_rows(pg, download), rows, strict=True):
        assert row["id"] == old["id"] and row["rate"] is None
        prior = row["previousRate"]
        assert prior["reason"] == "expired"
        for key in ("priceUnits", "rate", "matchedMeter", "primaryRegion"):
            assert prior.get(key) == old.get(key)
    pg.close()
    print(
        "10,000 Sentinel inputs preserved workspace retention and separate notebook, graph build and query costs through sorted Excel and expiry."
    )
