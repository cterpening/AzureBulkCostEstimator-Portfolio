"""Bulk manual quote evidence and expiry in a 10,000-row fictional inventory."""

import json

from check_retail import EXPIRES, _page

REFERENCE = "Example contract <A> & renewal".ljust(128, "X")
GROUP = "Shared rate card"
BANDS = "25000=2"
TOTAL = "$125,000.00"


def _saved(pg, download):
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 10_000
    indexed = {row["id"]: row for row in rows}
    assert len(indexed) == len(rows)
    return indexed


def run_quote_inventory(new, upload, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.clock.fast_forward(100)
    pg.locator("#pasted").evaluate(
        """(input, value) => {
            const clip = new DataTransfer();
            clip.setData("text/plain", value);
            input.dispatchEvent(new ClipboardEvent("paste", {clipboardData:clip, cancelable:true}));
        }""",
        "1 Managed Redis | eastus | Fictional cache\n" * 10_000,
    )
    submit(pg)
    assert pg.inner_text("#count") == "10,000"
    draft = _saved(pg, download)
    pg.click("#bulk")
    pg.fill("#b-quantity", "1")
    pg.fill("#b-usage", "5")
    pg.fill("#b-rate", "3")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", GROUP)
    pg.fill("#b-bands", BANDS)
    pg.click("#b-quote-options summary")
    pg.fill("#b-quote-ref", REFERENCE)
    pg.fill("#b-quote-until", EXPIRES)
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    # 50,000 combined hours. The first 25,000 at $3 and the rest at $2.
    assert pg.inner_text("#monthly") == TOTAL
    rows = _saved(pg, download)
    assert rows.keys() == draft.keys()
    for key, row in rows.items():
        assert row["service"] == "Managed Redis" and row["unit"] == "cache-hour"
        assert row["name"] == draft[key]["name"] and row["sku"] == "Fictional cache"
        assert row["quantity"] == 1 and row["usage"] == 5 and row["scope"] == GROUP
        assert row["source"] == "manual" and row["rate"] == 3 and row["bands"] == BANDS
        assert row["quoteRef"] == REFERENCE and row["quoteUntil"] == EXPIRES
        assert row["checkedAt"]
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    data = download(pg, "#submit")
    assert len(data) <= 25 * 1024 * 1024
    pg.close()

    # A fresh planner has no prior terms to mask dropped cells. Repeating
    # the import must also leave the existing answers unchanged.
    pg = _page(new, 390)
    pg.clock.fast_forward(500)
    for button, group in (("#drop", "additions"), ("#import", "unchanged")):
        upload(pg, "quotes.xlsx", data, button)
        pg.wait_for_selector("#return-list", timeout=30_000)
        assert pg.inner_text(f'[data-group="{group}"] strong') == "10,000"
        submit(pg)
        assert pg.inner_text("#monthly") == TOTAL
    returned = _saved(pg, download)
    assert returned.keys() == rows.keys()
    for key, row in returned.items():
        original = rows[key]
        assert {k: v for k, v in row.items() if k != "origin"} == {
            k: v for k, v in original.items() if k != "origin"
        }

    # Cross the exact deadline with an active preview, without reopening
    # the plan or pressing a button that would force a recalculation.
    pg.click("#input-sheet")
    pg.check("#share-rates")
    pg.clock.fast_forward(59_499)
    assert pg.inner_text("#monthly") == TOTAL
    assert "10,000 prices included" in pg.inner_text("#rate-note")
    pg.clock.fast_forward(1)
    assert pg.inner_text("#monthly") == "—"
    assert pg.inner_text("#rate-note") == "Prices left blank"
    assert pg.is_disabled("#share-rates") and not pg.is_checked("#share-rates")
    pg.click("#cancel")
    held = _saved(pg, download)
    assert held.keys() == rows.keys()
    for key, row in held.items():
        assert row["rate"] is None and row["source"] == "missing"
        assert "quoteRef" not in row and "quoteUntil" not in row and "bands" not in row
        assert row["previousRate"] == {
            "source": "manual", "rate": 3, "bands": BANDS, "reason": "expired",
            "checkedAt": rows[key]["checkedAt"], "quoteRef": REFERENCE, "quoteUntil": EXPIRES,
        }
    pg.close()
    print(f"10,000 quoted IDs survived two returns of a {len(data):,}-byte workbook. All held at expiry.")
