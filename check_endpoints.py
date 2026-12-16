"""Offline mobile check of endpoint replicas, training and shared VM charges."""

import json
from urllib.parse import parse_qs, urlsplit

from check_foundry import _reversed_inventory
from check_retail import EXPIRES, _page, _price, _response
from check_reviews import _rows

ML = "Machine Learning"
VM = "Virtual Machines"
CPU = "Standard_D2ds_v5"
GPU = "Standard_NC16as_T4_v3"
ENDPOINT = "endpoint node-hour"
OVERLAP = "Potential duplicate meter"
OFFERS = [
    (ML, CPU, ENDPOINT, 2, 12.5),
    (ML, CPU, "node-hour", 3, 4),
    (VM, CPU, "hour", 1, 8),
    (ML, GPU, ENDPOINT, 2, 1.25),
]


def _machine(size):
    gpu = size == GPU
    label = "NC16asT4 v3" if gpu else "D2ds v5"
    return dict(
        _price(1801, 2.8) if gpu else _price(1800, 0.28),
        serviceName=VM,
        serviceFamily="Compute",
        armSkuName=size,
        productId="DZH318Z0DF49" if gpu else "DZH318Z08MC6",
        productName="Virtual Machines NCasT4 v3 Series"
        if gpu
        else "Virtual Machines Ddsv5 Series",
        skuName=label if gpu else size,
        meterName=label,
        unitOfMeasure="1 Hour",
    )


def _inventory():
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    inventory = [OFFERS[0]] * 9997 + OFFERS[1:]
    for n, (service, size, unit, count, hours) in enumerate(inventory):
        key = f"ml-{n:04d}"
        lines.append(
            f"{key},Private deployment {n},{service},eastus,{size},{count},{unit},{hours},0,,"
        )
        offer = _machine(size)
        expected[key] = (
            service,
            size,
            unit,
            count,
            hours,
            offer["meterId"],
            offer["retailPrice"],
        )
    return "\n".join(lines).encode(), expected


def _lookups(pg, download, submit):
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private deployment" not in requests and b"ml-0000" not in requests
    assert json.loads(requests)["meters"] == [
        {"service": service, "sku": size, "unit": unit, "region": "eastus"}
        for service, size, unit, *_ in OFFERS
    ]
    for i, (service, size, unit, *_) in enumerate(OFFERS):
        card = pg.locator("#retail-list details").nth(i)
        title = card.locator("summary")
        assert (
            service in title.inner_text()
            and size in title.inner_text()
            and unit in title.inner_text()
        )
        title.click()
        target = urlsplit(card.locator("a").get_attribute("href"))
        params = parse_qs(target.query)
        assert target.hostname == "prices.azure.com" and params["meterRegion"] == [
            "'primary'"
        ]
        predicate = params["$filter"][0]
        assert (
            "armSkuName eq '" + size + "'" in predicate
            and "armRegionName eq 'eastus'" in predicate
        )
        meter = _machine(size)
        box = card.locator("textarea")
        spot = dict(
            meter,
            meterId=_price(1802)["meterId"],
            meterName=meter["meterName"] + " Spot",
            skuName=meter["skuName"] + " Spot",
            retailPrice=0.01,
            unitPrice=0.01,
        )
        if unit == ENDPOINT:
            for field in ("productName", "skuName", "meterName"):
                assert field + " eq '" + meter[field] + "'" in predicate
            for wrong in (
                spot,
                dict(meter, productId="Other"),
                dict(meter, armSkuName="Standard_D4ds_v5"),
                dict(meter, serviceFamily="Other"),
            ):
                box.fill(_response(wrong))
                card.locator("[data-read]").click()
                assert pg.is_visible("#error") and pg.is_hidden("#submit")
            box.fill(_response(meter))
        else:
            # Training and standalone VMs return a broader Linux PAYG query.
            assert "productName eq" not in predicate
            windows = dict(
                meter,
                meterId=_price(1803)["meterId"],
                productName=meter["productName"] + " Windows",
                retailPrice=0.99,
                unitPrice=0.99,
            )
            box.fill(_response(windows, spot, meter))
    assert pg.inner_text("#retail-pasted") == "Review 4 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)


def _review(pg, submit):
    pg.click("#review-charges")
    pg.fill("#review-search", OVERLAP)
    assert pg.inner_text("#review-label") == OVERLAP
    detail = pg.inner_text("#review-detail")
    assert "9,999 rows" in detail and "D2ds v5" in detail
    assert "NC16asT4" not in detail
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", "Distinct replica, training and standalone VM hours.")
    submit(pg)
    pg.click("#cancel")


def run_endpoints(new, upload, download, submit):
    pg = _page(new, 390)
    data, expected = _inventory()
    upload(pg, "endpoints.csv", data)
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    _lookups(pg, download, submit)
    # 9,997 deployments x 25 replica-hours, 12 training hours and 8
    # standalone hours at $0.28 plus 2.5 GPU hours at $2.80.
    assert pg.inner_text("#monthly") == "$69,991.60"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    _review(pg, submit)
    rows = _rows(pg, download)
    assert rows[0]["checks"][0]["label"] == OVERLAP
    assert len(rows) == 10000 and all(
        r["source"] == "lookup" and r["validUntil"] == EXPIRES for r in rows
    )
    assert {
        r["id"]: (
            r["service"],
            r["sku"],
            r["unit"],
            r["quantity"],
            r["usage"],
            r["matchedMeter"],
            r["rate"],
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
    saved = json.loads(download(pg, "#save"))
    assert (
        saved["project"]["rows"] == rows and pg.inner_text("#monthly") == "$69,991.60"
    )
    pg.clock.fast_forward(60000)
    assert pg.inner_text("#monthly") == "—"
    for old, row in zip(rows, _rows(pg, download), strict=True):
        assert row["id"] == old["id"] and row["rate"] is None
        assert row["previousRate"]["reason"] == "expired"
        assert row["previousRate"]["matchedMeter"] == old["matchedMeter"]
    pg.close()

    # Editing an amount or switching the deployment size must break the
    # lookup evidence for that ID only, even when a valid CPU rate exists.
    changed = saved["project"]["rows"]
    changed[0]["rate"] = 0.01
    changed[-1]["sku"] = CPU
    pg = _page(new, 390)
    upload(pg, "changed.json", json.dumps(saved).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    held = _rows(pg, download)
    assert held[1:-1] == rows[1:-1]
    for row in (held[0], held[-1]):
        assert row["rate"] is None and row["previousRate"]["reason"] == "unverified"
    assert pg.inner_text("#monthly") == "$69,977.60"
    pg.click("#review-charges")
    pg.fill("#review-search", OVERLAP)
    assert "10,000 rows" in pg.inner_text("#review-detail")
    assert "Pending" in pg.inner_text("#review-current")
    pg.close()
    print(
        "10,000 endpoint, training and VM rows preserved IDs, roles and review through Excel. Changed or expired rates were held."
    )
