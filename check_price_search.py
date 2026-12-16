"""Check mobile filtering and pricing across 10,000 synthetic inventory rows."""

import json

from check_retail import CHECKED, EXPIRES, _page, _price, _response

SIZES = [10, 15, 20, 30, 40, 50, 60, 70, 80, 6]
REGIONS = ["eastus", "westus2"]


def _inventory():
    meters = []
    results = []
    for region in REGIONS:
        for size in SIZES:
            request = {
                "service": "Managed Disks",
                "region": region,
                "sku": f"P{size} LRS",
                "unit": "disk-month",
            }
            meters.append(request)
            # Give each size and region a different price and meter ID.
            n = len(meters)
            item = dict(
                _price(size, n / 100),
                armRegionName=region,
                meterId=f"12345678-4321-4000-8000-{n:012d}",
            )
            results.append({"request": request, "item": item, "checkedAt": CHECKED})
    rows = [
        dict(
            meters[i % 20],
            id=f"local-{i:05d}",
            name=f"Private disk {i}",
            quantity=4,
            usage=0.5,
            included=0,
            rate=None,
            source="missing",
        )
        for i in range(10000)
    ]
    rows[9980].update(rate=0.85, source="manual")
    rows[9981].update(sku="Unverified disk", name="Quote needed")
    rows[-1].update(name="Private orchid", usage=0.75)
    return rows, meters, results


def _requests(pg, download, meters):
    # This exact comparison also rejects private fields, usage, prices,
    # duplicate queries and accidental inclusion of a hidden group.
    exported = json.loads(download(pg, "#retail-requests"))
    assert exported == {"kind": "azure-retail-requests-v1", "meters": meters}


def _single_price(pg, download, meters, results):
    pg.fill("#retail-search", "  MANAGED   disk-month WeStUs2  ")
    _requests(pg, download, meters[10:])
    pg.click("#retail-next")
    pg.locator("#retail-list details").last.locator("summary").click()
    partial = '{"BillingCurrency":"USD",'
    pg.fill("#retail-answer-9", partial)
    pg.click("#retail-clear")
    assert pg.input_value("#retail-search") == ""
    assert pg.input_value("#retail-answer-0") == ""
    _requests(pg, download, meters)

    # Both labels belong to the last member of their respective group.
    # Filtering must find the full query even if the first row has a
    # different name. The draft follows its query, not its list position.
    pg.fill("#retail-search", "local-09998")
    _requests(pg, download, [meters[18]])
    assert pg.input_value("#retail-answer-0") == ""
    pg.fill("#retail-search", "oRcHiD")
    _requests(pg, download, [meters[19]])
    pg.click("#retail-list details summary")
    assert pg.input_value("#retail-answer-0") == partial
    pg.fill("#retail-answer-0", _response(results[-1]["item"]))
    pg.click('[data-read="0"]')
    assert pg.input_value("#retail-search") == ""
    assert pg.locator("[data-price]").count() == 1
    pg.check('[data-price="0"]')
    # 499 rows at $0.40 plus one at $0.60 and the existing $1.70 quote.
    summary = pg.inner_text("#retail-summary")
    assert "500 rows selected" in summary and "$201.90" in summary, summary
    pg.click("#retail-reset")


def _batch(pg, upload, results):
    pg.fill("#retail-search", "no matching query")
    assert pg.locator("#retail-list details").count() == 0
    assert pg.is_disabled("#retail-requests")
    pg.select_option("#retail-tab", "missing")
    assert pg.input_value("#retail-search") == ""
    assert "Quote needed" in pg.inner_text("#retail-list")
    pg.select_option("#retail-tab", "ready")
    pg.fill("#retail-search", "eastus P80")
    # File order need not match either the visible list or the inventory.
    response = {"kind": "azure-retail-results-v1", "results": results[::-1]}
    upload(pg, "fictional.json", json.dumps(response).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.input_value("#retail-search") == "" and pg.is_disabled("#submit")
    pg.fill("#retail-search", "eastus P80")
    assert pg.locator("[data-price]").count() == 1
    pg.check('[data-price="0"]')
    pg.fill("#retail-search", "westus2")
    assert "500 selected rows outside this filter" in pg.inner_text("#retail-summary")
    assert not pg.is_checked("#retail-all")
    pg.check("#retail-all")
    assert "5,500 rows selected" in pg.inner_text("#retail-summary")
    pg.click("#retail-next")
    assert pg.locator("[data-price]:checked").count() == 4
    pg.uncheck("#retail-all")
    summary = pg.inner_text("#retail-summary")
    assert "500 rows selected" in summary and "$91.70" in summary, summary
    pg.check("#retail-all")
    pg.fill("#retail-search", "local-09998")
    assert pg.is_checked('[data-price="0"]')
    pg.uncheck('[data-price="0"]')
    assert "5,000 selected rows outside this filter" in pg.inner_text("#retail-summary")
    pg.click("#retail-clear")
    assert pg.locator("#retail-all").evaluate("el => el.indeterminate")
    assert "5,000 rows selected" in pg.inner_text("#retail-summary")
    assert pg.inner_text("#submit") == "Apply to 5,000 rows"
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")


def run_price_search(new, upload, download, submit):
    rows, meters, results = _inventory()
    plan = {
        "version": 1, "baseline": None,
        "project": {"name": "Private inventory", "budget": 3500, "rows": rows},
    }
    pg = _page(new, 390)
    upload(pg, "inventory.json", json.dumps(plan).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    assert "20 queries for 9,998 rows" in " ".join(pg.inner_text(".retail-stats").split())
    _single_price(pg, download, meters, results)
    _batch(pg, upload, results)
    submit(pg)
    # Ten selected queries at $0.01 to $0.20 per disk-month. Every
    # selected row uses two disk-months except the final row, which uses three.
    assert pg.inner_text("#monthly") == "$1,451.90"
    assert pg.inner_text("#daily") == "Final totals pending"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == 10000
    for i, (before, after) in enumerate(zip(rows, saved, strict=True)):
        chosen = (before["region"] == "eastus") == (before["sku"] == "P80 LRS")
        if chosen:
            item = results[i % 20]["item"]
            assert after == dict(
                before, source="lookup", rate=item["retailPrice"], checkedAt=CHECKED,
                matchedMeter=item["meterId"], validUntil=EXPIRES,
            )
        else:
            assert before == after
    pg.close()
    print("Filtered 20 queries for 10,000 rows on mobile. Only the 5,000 selected rows were priced.")
