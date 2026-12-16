"""Check whole-cache billing against one synthetic Azure Managed Redis node meter."""

import csv
import json
from io import StringIO

from check_retail import CHECKED, EXPIRES, _page, _price, _response
from check_reviews import _csv, _xlsx

HA = "Balanced B3, high availability"
SINGLE = "Balanced B3, non-HA"
REQUEST = {"service": "Managed Redis", "region": "eastus", "unit": "cache-hour"}
NODE = dict(
    _price(303, 0.125),
    serviceName="Redis Cache",
    productName="Azure Managed Redis - Balanced",
    skuName="B3",
    meterName="B3 Cache Instance",
    unitOfMeasure="1 Hour",
)
EDIT = '#lines button[data-do="edit"]'


def _editor(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Managed Redis")
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label=f"{HA} · cache-hour")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "4")
    # Do not substitute a different Redis product or capacity.
    for item in (dict(NODE, productName="Azure Redis Cache Standard"), dict(NODE, skuName="B5")):
        pg.fill("#json-rate", _response(item))
        pg.click("#apply-price")
        assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(NODE))
    pg.click("#apply-price")
    assert float(pg.input_value("#rate")) == 0.25
    assert "$2.00" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)

    pg.click(EDIT)
    pg.select_option("#offer", label=f"{SINGLE} · cache-hour")
    assert not pg.input_value("#rate") and "excluded" in pg.inner_text("#price-note")
    assert pg.input_value("#quantity") == "2" and pg.input_value("#usage") == "4"
    pg.fill("#json-rate", _response(NODE))
    pg.click("#apply-price")
    assert float(pg.input_value("#rate")) == 0.125
    submit(pg)
    assert pg.inner_text("#monthly") == "$1.00"

    # A manual quote covers the whole cache already. Changing modes
    # must invalidate it even when both lookups use the same meter ID.
    pg.click(EDIT)
    pg.select_option("#offer", label=f"{HA} · cache-hour")
    pg.fill("#rate", "0.5")
    submit(pg)
    assert pg.inner_text("#monthly") == "$4.00"
    pg.click(EDIT)
    pg.select_option("#offer", label=f"{SINGLE} · cache-hour")
    submit(pg)
    held = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert held["rate"] is None and held["sku"] == SINGLE and "matchedMeter" not in held
    assert held["previousRate"]["rate"] == 0.5 and held["previousRate"]["source"] == "manual"
    assert held["previousRate"]["reason"] == "meter" and pg.inner_text("#monthly") == "—"
    pg.close()


def _inventory(count):
    data = StringIO()
    writer = csv.writer(data)
    writer.writerow([
        "Resource name", "Service", "Region", "SKU", "Quantity", "Billing unit",
        "Monthly usage", "Included units", "USD per unit", "Rate source", "Planner row ID", "Usage basis",
    ])
    for i in range(count):
        # Each row represents two caches for four hours, in either usage basis.
        combined = i % 4 >= 2
        writer.writerow([
            f"Example {i}", "Managed Redis", "eastus", SINGLE if i % 2 else HA, 2, "cache-hour",
            8 if combined else 4, 0, "", "", f"cache-{i}", "combined" if combined else "each",
        ])
    return data.getvalue().encode()


def _bulk(pg, count, upload, download, submit):
    upload(pg, "caches.csv", _inventory(count))
    pg.wait_for_selector("#return-list")
    submit(pg)
    pg.click("#retail")
    requests = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(requests) == 2 and all(dict(REQUEST, sku=sku) in requests for sku in (HA, SINGLE))
    # Reuse precisely the same per-node price and return requests out of order.
    results = [{"request": req, "item": NODE, "checkedAt": CHECKED} for req in reversed(requests)]
    data = json.dumps({"kind": "azure-retail-results-v1", "results": results}).encode()
    upload(pg, "example.json", data, "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.locator("[data-price]").count() == 2
    for sku, rate in ((HA, "0.25"), (SINGLE, "0.125")):
        group = pg.locator("#retail-list .retail-group", has_text=sku)
        assert "$" + rate + " per cache-hour" in group.inner_text()
        assert "$0.125 per 1 Hour" in group.inner_text()
    pg.check("#retail-all")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$" + format(count * 1.5, ",.2f")
    assert pg.locator("#lines tr b").all_inner_texts()[:4] == ["$2.00", "$1.00"] * 2
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == count
    for i, row in enumerate(rows):
        assert row["id"] == f"cache-{i}" and row["sku"] == (SINGLE if i % 2 else HA)
        assert row["unit"] == "cache-hour" and row["quantity"] == 2
        assert row["usage"] == (8 if i % 4 >= 2 else 4)
        assert row.get("usageBasis", "each") == ("combined" if i % 4 >= 2 else "each")
        assert row["rate"] == (0.125 if i % 2 else 0.25) and row["source"] == "lookup"
        assert row["matchedMeter"] == NODE["meterId"]
        assert row["checkedAt"] == CHECKED and row["validUntil"] == EXPIRES
    return rows


def _guidance(data):
    offers = {r["SKU"]: r for r in _xlsx(data, "Retail offers") if r["Service"] == "Managed Redis"}
    sizes = {sku.split(", ")[0] for sku in offers}
    assert len(sizes) == 44 and len(offers) == 88
    for size in sizes:
        ha = offers[f"{size}, high availability"]
        single = offers[f"{size}, non-HA"]
        assert ha["Billing unit"] == single["Billing unit"] == "cache-hour"
        assert ha["API unit"] == "1 Hour × 2" and single["API unit"] == "1 Hour"
        assert ha["Offer to verify"].split(" · ")[:2] == single["Offer to verify"].split(" · ")[:2]


def run_redis(new, upload, download, submit):
    _editor(new, download, submit)
    pg = _page(new, 390)
    rows = _bulk(pg, 4, upload, download, submit)
    for fmt in ("csv", "xlsx"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        data = download(pg, "#submit")
        if fmt == "xlsx":
            _guidance(data)
        records = _csv(data) if fmt == "csv" else _xlsx(data, "Inventory")
        for record, row in zip(records, rows, strict=True):
            assert record["Planner row ID"] == row["id"] and record["SKU"] == row["sku"]
            assert record["Billing unit"] == "cache-hour" and float(record["USD per unit"]) == row["rate"]
            assert record["Matched meter ID"] == NODE["meterId"] and record["Rate source"] == "lookup"
        upload(pg, "cache-rates." + fmt, data, "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == "4"
        submit(pg)
        assert pg.inner_text("#monthly") == "$6.00"
        assert json.loads(download(pg, "#save"))["project"]["rows"] == rows
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    pg.close()

    pg = _page(new, 1280)
    _bulk(pg, 10_000, upload, download, submit)
    pg.close()
    print("Managed Redis availability modes, shared meter prices, CSV/Excel returns and 10,000 rows passed.")
