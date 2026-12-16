"""Offline retail UI checks using fictional rates and meter identifiers."""

import json
from urllib.parse import parse_qs, urlsplit

CHECKED = "2026-03-02T10:58:00Z"
EXPIRES = "2026-03-02T11:01:00Z"


def _page(new, width):
    pg = new(width)
    pg.clock.install(time="2026-03-02T10:59:00Z")
    pg.clock.pause_at("2026-03-02T11:00:00Z")
    return pg


def _price(size, rate=4.25):
    return {
        "serviceName": "Storage",
        "productName": "Premium SSD Managed Disks",
        "skuName": f"P{size} LRS",
        "meterName": f"P{size} LRS Disk",
        "unitOfMeasure": "1/Month",
        "armRegionName": "eastus",
        "meterId": f"00000000-0000-4000-8000-{size:012d}",
        "type": "Consumption",
        "isPrimaryMeterRegion": True,
        "currencyCode": "USD",
        "retailPrice": rate,
        "unitPrice": rate,
        "tierMinimumUnits": 0,
        "effectiveStartDate": "2026-01-01T00:00:00Z",
        "effectiveEndDate": EXPIRES,
    }


def _response(*offers):
    return json.dumps(
        {
            "BillingCurrency": "USD",
            "CustomerEntityType": "Retail",
            "CustomerEntityId": "Default",
            "Count": len(offers),
            "NextPageLink": None,
            "Items": offers,
        }
    )


def _editor(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Managed Disks")
    pg.fill("#resource", "Example private disk")
    pg.fill("#region", "eastus")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "1")
    pg.select_option("#offer", label="P10 LRS · disk-month")
    assert pg.input_value("#sku") == "P10 LRS"
    assert pg.input_value("#unit") == "disk-month"
    assert pg.is_enabled("#vm-url") and "P10 LRS Disk" in pg.inner_text("#lookup-status")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    disk = _price(10)
    pg.fill("#json-rate", _response(dict(disk, unitOfMeasure="1 Hour")))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and not pg.input_value("#rate")
    pg.fill("#json-rate", _response(disk))
    pg.click("#apply-price")
    assert disk["meterId"] in pg.inner_text("#price-note")
    assert "$8.50" in pg.inner_text("#preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "$8.50"
    saved = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert saved["source"] == "lookup" and saved["rate"] == 4.25
    assert saved["checkedAt"] == "2026-03-02T11:00:00.000Z"
    assert saved["matchedMeter"] == disk["meterId"] and saved["validUntil"] == EXPIRES
    pg.click('#lines button[data-do="edit"]')
    pg.select_option("#offer", label="P15 LRS · disk-month")
    assert not pg.input_value("#rate") and "excluded" in pg.inner_text("#price-note")
    pg.click("#cancel")
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert expired["rate"] is None and expired["source"] == "missing"
    assert "matchedMeter" not in expired and expired["previousRate"]["reason"] == "expired"
    pg.close()


def _pasted_batch(pg):
    # P10 covers three disks on two rows. P60 is on page two and costs $6.45.
    # The existing manual quote contributes $2.25 throughout.
    first = _response(_price(10))
    second = _response(_price(60, 6.45))
    assert pg.input_value("#retail-answer-0") == first
    assert not pg.is_visible("#retail-pasted")
    pg.click("#retail-next")
    pg.click("#retail-list details:first-child summary")
    pg.fill("#retail-answer-6", second)
    assert pg.inner_text("#retail-pasted") == "Review 2 pasted prices"
    pg.fill("#retail-search", "P60")
    assert pg.input_value("#retail-answer-0") == second
    assert "1 outside this filter" in pg.inner_text("#retail-summary")
    pg.press("#retail-pasted", "Enter")
    assert pg.is_hidden("#retail-pasted") and pg.is_hidden("#retail-paste-hint")
    assert pg.locator("[data-price]").count() == 2
    assert pg.is_disabled("#submit")
    pg.check("#retail-all")
    summary = pg.inner_text("#retail-summary")
    assert "3 rows selected" in summary and "$21.45" in summary, summary
    pg.click("#retail-reset")
    assert pg.inner_text("#monthly") == "$2.25"
    assert pg.input_value("#retail-answer-0") == first

    # An ambiguous P10 stays in review without suppressing the valid P60.
    pg.click("#retail-list details:first-child summary")
    pg.fill("#retail-answer-0", _response(_price(10), _price(10, 8)))
    pg.click("#retail-pasted")
    assert pg.locator("[data-price]").count() == 1
    pg.select_option("#retail-tab", "failed")
    issues = pg.inner_text("#retail-list")
    assert "No single flat rate" in issues and "No result returned" in issues, issues
    pg.select_option("#retail-tab", "matched")
    pg.check("#retail-all")
    assert "$8.70" in pg.inner_text("#retail-summary")
    pg.click("#retail-reset")
    assert pg.inner_text("#monthly") == "$2.25"
    pg.click("#retail-next")
    assert pg.input_value("#retail-answer-6") == second
    pg.click("#retail-prev")


def _pasted_expiry(new, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.fill("#pasted", "1 Managed Disks | eastus | P10 LRS\n1 Managed Disks | eastus | P15 LRS")
    submit(pg)
    pg.click("#retail")
    for group in pg.locator("#retail-list summary").all():
        group.click()
    later = "2026-04-01T00:00:00Z"
    pg.fill("#retail-answer-0", _response(dict(_price(10), effectiveEndDate=later)))
    pg.clock.fast_forward(30_000)
    pg.fill("#retail-answer-1", _response(dict(_price(15), effectiveEndDate=later)))
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#retail-pasted")
    assert pg.locator("[data-price]").count() == 2
    pg.click("#retail-reset")
    # Rechecking cannot refresh an old response. Only the second one
    # remains valid, with 30 seconds left on its own lookup clock.
    pg.clock.fast_forward(86_370_000)
    pg.click("#retail-pasted")
    assert pg.locator("[data-price]").count() == 1
    pg.select_option("#retail-tab", "failed")
    assert "P10" in pg.inner_text("#retail-list") and "24 hours" in pg.inner_text("#retail-list")
    pg.select_option("#retail-tab", "matched")
    pg.check("#retail-all")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert rows[0]["rate"] is None and rows[1]["rate"] == 4.25
    assert rows[1]["checkedAt"] == "2026-03-02T11:00:30.000Z"
    pg.close()


def _batch(new, upload, download, submit):
    pg = _page(new, 1280)
    # Two unpriced P10 groups share a query. A third has an explicit quote.
    sizes = [10, 15, 20, 30, 40, 50, 60, 70, 80, 6]
    meters = [
        {
            "service": "Managed Disks",
            "region": "eastus",
            "sku": f"P{size} LRS",
            "unit": "disk-month",
        }
        for size in sizes
    ]
    meters.append(
        {
            "service": "Digital Twins",
            "region": "eastus",
            "sku": "Twin operations",
            "unit": "million operations",
        }
    )
    rows = [
        dict(
            m,
            id=f"private-{i}",
            name=f"Fictional resource {i}",
            quantity=1,
            usage=1,
            included=0,
            rate=None,
            source="missing",
        )
        for i, m in enumerate(meters)
    ]
    rows += [
        dict(rows[0], id="duplicate", name="Another disk", quantity=2, origin="List line 12"),
        dict(
            rows[0],
            id="quoted",
            name="Price already known",
            source="manual",
            rate=1.125,
            quantity=2,
        ),
        dict(rows[0], id="unknown", name="Needs a quote", sku="Unsupported sample tier"),
    ]
    plan = {
        "version": 1,
        "baseline": None,
        "project": {"name": "Fictional private budget", "budget": 999, "rows": rows},
    }
    upload(pg, "example.json", json.dumps(plan).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    stats = " ".join(pg.inner_text(".retail-stats").split())
    assert "11 queries for 12 rows" in stats, stats
    requests = json.loads(download(pg, "#retail-requests"))
    # Exact allowlist. The request must omit names, IDs, usage, quantities,
    # prices, budget and all unsupported rows.
    assert requests == {"kind": "azure-retail-requests-v1", "meters": meters}
    pg.select_option("#retail-tab", "missing")
    assert "Needs a quote" in pg.inner_text("#retail-list")
    pg.select_option("#retail-tab", "ready")
    pg.click("#retail-list details:first-child summary")
    link = urlsplit(pg.locator("#retail-list a").first.get_attribute("href"))
    assert link.scheme == "https" and link.netloc == "prices.azure.com"
    filters = parse_qs(link.query)["$filter"][0]
    assert "P10 LRS Disk" in filters and "eastus" in filters and "private" not in filters
    # Pasted multi-rate results require review. Resetting a successful preview
    # must not apply a price.
    pg.fill("#retail-answer-0", _response(_price(10), _price(10)))
    pg.click('[data-read="0"]')
    assert pg.is_visible("#error")
    pg.fill("#retail-answer-0", _response(_price(10)))
    pg.click('[data-read="0"]')
    pg.check('[data-price="0"]')
    assert "$15.00" in pg.inner_text("#retail-summary")
    pg.click("#retail-reset")
    _pasted_batch(pg)
    results = [
        {"request": meters[i], "checkedAt": CHECKED, "item": _price(size)}
        for i, size in enumerate(sizes)
    ]
    results[6]["item"]["tierMinimumUnits"] = 1
    results[7]["checkedAt"] = "2026-03-01T10:59:59Z"
    results[8] = {"request": meters[8], "error": "Example lookup failure"}
    results.pop()  # P6 absent
    twin = dict(
        _price(99, 0.002),
        serviceName="Digital Twins",
        productName="Digital Twins",
        skuName="Standard",
        meterName="Standard Operations",
        unitOfMeasure="1K",
    )
    results.append({"request": meters[-1], "checkedAt": CHECKED, "item": twin})
    batch = {"kind": "azure-retail-results-v1", "results": results}
    upload(pg, "results.json", json.dumps(batch).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    assert pg.is_disabled("#submit")
    pg.select_option("#retail-tab", "failed")
    issues = pg.inner_text("#retail-list")
    assert pg.locator(".retail-group").count() == 4
    for failure in ("primary USD consumption meter", "24 hours", "Example lookup failure", "No result returned"):
        assert failure in issues, issues
    pg.select_option("#retail-tab", "matched")
    pg.check("#retail-all")
    assert "8 rows selected" in pg.inner_text("#retail-summary")
    pg.click("#retail-next")
    assert pg.is_checked('[data-price="6"]') and "$2 per million operations" in pg.inner_text(
        "#retail-list"
    )
    pg.uncheck("#retail-all")
    assert pg.is_disabled("#submit")
    pg.check('[data-price="6"]')
    pg.click("#retail-prev")
    assert pg.locator("#retail-all").evaluate("el=>el.indeterminate")
    pg.check('[data-price="0"]')
    assert "3 rows selected" in pg.inner_text("#retail-summary")
    assert "$17.00" in pg.inner_text("#retail-summary")
    submit(pg)
    assert pg.inner_text("#monthly") == "$17.00"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == len(rows)
    for original, actual in zip(rows, saved):
        if original["id"] in ("private-0", "duplicate", "private-10"):
            scaled = original["service"] == "Digital Twins"
            expected = dict(
                original,
                source="lookup",
                rate=2 if scaled else 4.25,
                matchedMeter=twin["meterId"] if scaled else _price(10)["meterId"],
                checkedAt=CHECKED,
                validUntil=EXPIRES,
            )
            assert expected == actual
        else:
            assert original == actual
    pg.close()


def run_retail(new, upload, download, submit):
    _editor(new, download, submit)
    _batch(new, upload, download, submit)
    _pasted_expiry(new, download, submit)
    print(
        "Mobile and batch retail selection, request privacy, deduplication, scaling and expiry passed."
    )
