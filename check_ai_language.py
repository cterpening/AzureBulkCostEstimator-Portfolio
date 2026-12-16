"""Verify mixed standard text records on mobile using fictional offers."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

FEATURES = [
    ("Standard sentiment analysis", "1K text records", 1),
    ("Standard key phrase extraction", "1K key phrase records", 1.25),
    ("Standard language detection", "1K language detection records", 1.5),
    ("Standard named entity recognition", "1K entity recognition records", 1.75),
    ("Standard PII detection", "1K PII records", 2),
]
SUMMARY = ("Standard summaries (input plus output)", "1K summarization records", 0.5)
SCOPE = "Account volume"
BANDS = "500=6 | 2500=4 | 10000=2"


def _records(summary=False):
    tiers = [(0, 4)] if summary else [(10000, 2), (0, 8), (2500, 4), (500, 6)]
    return [
        dict(
            _price(1201 if summary else 1200, rate),
            serviceName="Foundry Tools",
            productName="Azure Language",
            productId="DZH318Z0BQL9",
            skuName="Standard",
            meterName="Standard Summarization Text Records"
            if summary
            else "Standard Text Records",
            tierMinimumUnits=start,
            unitOfMeasure="1K",
            armRegionName="Global",
        )
        for start, rate in tiers
    ]


def run_ai_language(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group"
    ]
    expected = {}
    # Five features share 1,600 resources. Other workloads summarize only.
    for i, (sku, unit, usage) in enumerate(FEATURES * 1600 + [SUMMARY] * 2000):
        key = f"language-{i}"
        summary = unit == SUMMARY[1]
        scope = "" if summary else SCOPE
        lines.append(
            f"{key},Private job {i},AI Language,Global,{sku},1,{unit},{usage},0,,,{scope}"
        )
        expected[key] = (
            sku,
            unit,
            usage,
            scope,
            4 if summary else 8,
            None if summary else BANDS,
            _price(1201 if summary else 1200)["meterId"],
        )
    upload(pg, "language.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private job" not in requests and SCOPE.encode() not in requests
    assert json.loads(requests)["meters"] == [
        {"region": "Global", "service": "AI Language", "sku": sku, "unit": unit}
        for sku, unit, _ in [FEATURES[0], SUMMARY]
    ]
    text = _records()
    for i, records in enumerate([text, _records(True)]):
        group = pg.locator("#retail-list details").nth(i)
        group.locator("summary").click()
        box = group.locator("textarea")
        if i == 0:
            for feature, _, _ in FEATURES:
                assert feature + " (1,600)" in group.locator("[data-shared-features]").inner_text()
            assert "1 monthly pricing group" in group.inner_text()
            # A missing final band cannot be accepted even for small inputs.
            box.fill(_response(*text[1:]))
            group.locator("[data-read]").click()
            assert pg.is_visible("#error") and pg.is_hidden("#submit")
        box.fill(_response(*records))
    assert pg.inner_text("#retail-pasted") == "Review 2 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    assert pg.locator("[data-shared-features]").count() == 1
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 12M feature records: 500*8 + 2000*6 + 7500*4 + 2000*2 = $50,000.
    # 1M summary records cost $4,000 on their own meter.
    assert pg.inner_text("#monthly") == "$54,000.00"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(
        r["source"] == "lookup" and r["region"] == "Global" for r in rows
    )
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["usage"],
            r.get("scope", ""),
            r["rate"],
            r.get("bands"),
            r["matchedMeter"],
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
    assert _rows(pg, download) == rows and pg.inner_text("#monthly") == "$54,000.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    held = _rows(pg, download)
    assert len(held) == 10000 and all(
        r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"].get("bands") == expected[r["id"]][-2]
        and r["previousRate"]["matchedMeter"] == expected[r["id"]][-1]
        for r in held
    )
    pg.close()
    print(
        "AI Language pooled five text features once and priced summaries separately across 10,000 editable rows."
    )
