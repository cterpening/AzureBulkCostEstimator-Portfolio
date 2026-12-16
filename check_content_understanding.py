"""Linked Foundry charges on a phone-sized planner, with fictional prices."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

SERVICE = "AI Content Understanding"
OPENAI = "Azure OpenAI"
GPT5 = "Azure OpenAI GPT5"
ANALYZER = "Azure Content Understanding"
ROLES = [
    "million model input tokens",
    "million cached model input tokens",
    "million model output tokens",
]

# One analyzer processes 1,000 pages with standard contextualization.
# Four million input tokens include one million cache reads. The completion
# produced half a million tokens. Count each role only once.
OFFERS = [
    (
        "Basic document extraction",
        "1K pages",
        1,
        3,
        ANALYZER,
        "Doc Content Extraction Basic",
        "1K",
    ),
    (
        "Standard contextualization",
        "million context tokens",
        1,
        1.5,
        ANALYZER,
        "Std Contextualization",
        "1K",
    ),
]
for size in ("", " mini", " nano", " 5.2"):
    newer = size == " 5.2"
    label = (
        "gpt-5.2 2025-12-11"
        if newer
        else "gpt-4.1" + size.replace(" ", "-") + " 2025-04-14"
    )
    skus = (
        ["GPT 5.2 " + part + " Gl" for part in ("inp", "cd inp", "opt")]
        if newer
        else [
            "gpt 4.1" + size + " " + part + " glbl"
            for part in ("Inp", "cached Inp", "Outp")
        ]
    )
    for role, api, usage, rate in zip(
        ROLES, skus, [3, 1, 0.5], [2, 0.5, 6], strict=True
    ):
        OFFERS.append(
            (
                label + " Global Standard",
                role,
                usage,
                rate * 2 if newer else rate,
                GPT5 if newer else OPENAI,
                api,
                "1M" if newer else "1K",
            )
        )


def _offer(i):
    _, _, _, price, product, sku, unit = OFFERS[i]
    denominator = 1000 if i and unit == "1K" else 1
    suffix = " Pages" if i == 0 else " 1M Tokens" if unit == "1M" else " Tokens"
    item = dict(
        _price(1600 + i, price / denominator),
        serviceName="Foundry Tools" if product == ANALYZER else "Foundry Models",
        productName=product,
        skuName=sku,
        meterName=sku + suffix,
        unitOfMeasure=unit,
    )
    if product != ANALYZER:
        item["productId"] = "DZH318Z0T9WD" if product == GPT5 else "DZH318Z0HHG7"
    return item


def run_content_understanding(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    for n in range(2000):
        offset = 2 + (n % 4) * 3
        for i in [0, 1, offset, offset + 1, offset + 2]:
            sku, unit, usage, rate, *_ = OFFERS[i]
            key = f"analysis-{n}-{i}"
            lines.append(
                f"{key},Private analyzer {n},{SERVICE},eastus,{sku},1,{unit},{usage},0,,"
            )
            expected[key] = (sku, unit, usage, rate, _price(1600 + i)["meterId"])
    upload(pg, "analyzers.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private analyzer" not in requests and b"analysis-0-" not in requests
    assert len(json.loads(requests)["meters"]) == 14
    for i, (sku, unit, *_) in enumerate(OFFERS):
        if i and not i % 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        title = summary.inner_text()
        assert sku in title and unit in title
        summary.click()
        box = group.locator("textarea")
        if i in (2, 11):
            box.fill(_response(_offer(i + 1)))
            group.locator("[data-read]").click()
            assert pg.is_visible("#error") and pg.is_hidden("#submit")
        box.fill(_response(_offer(i)))
    assert pg.inner_text("#retail-pasted") == "Review 14 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 1,500 analyzers at $14 and 500 at $23.50.
    assert pg.inner_text("#monthly") == "$32,750.00"
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(r["source"] == "lookup" for r in rows)
    assert {
        r["id"]: (r["sku"], r["unit"], r["usage"], r["rate"], r["matchedMeter"])
        for r in rows
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == rows and pg.inner_text("#monthly") == "$32,750.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    held = _rows(pg, download)
    assert len(held) == 10000 and all(
        r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"]["matchedMeter"] == expected[r["id"]][-1]
        for r in held
    )
    pg.close()
    print(
        "Four linked Foundry deployments retained separate token roles, extraction and context across 10,000 rows."
    )
