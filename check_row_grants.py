"""Review repeated manual allowances on mobile using fictional bandwidth quotes."""

import json

from check_retail import EXPIRES, _page

LABEL = "Repeated included units"
REFERENCE = "Example bandwidth agreement"
SCOPE = "March subscription bandwidth"
REASON = "These apps belong to separate subscriptions, each with its own allowance."


def _quoted_apps(pg, download, submit):
    for button, name in (("#first-add", "Example shop"), ("#add", "Example blog")):
        pg.click(button)
        pg.select_option("#service", "Static Web Apps")
        pg.fill("#resource", name)
        pg.fill("#region", "eastus2")
        pg.select_option("#offer", label="Standard bandwidth · GB of total bandwidth · graduated")
        pg.fill("#quantity", "1")
        pg.fill("#usage", "80")
        pg.fill("#included", "100")
        pg.fill("#rate", "0.1")
        pg.click("#quote-options summary")
        pg.fill("#quote-ref", REFERENCE)
        pg.fill("#quote-until", EXPIRES)
        submit(pg)
    assert pg.inner_text("#monthly") == "$0.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.inner_text("#coverage-summary").startswith("1 open")
    data = download(pg, "#save")
    rows = json.loads(data)["project"]["rows"]
    assert len(rows) == 2 and rows[0]["id"] != rows[1]["id"]
    for row in rows:
        assert row["sku"] == "Standard bandwidth" and row["unit"] == "GB of total bandwidth"
        assert row["usage"] == 80 and row["quantity"] == 1 and row["included"] == 100
        assert row["source"] == "manual" and row["rate"] == 0.1
        assert row["quoteRef"] == REFERENCE and row["quoteUntil"] == EXPIRES
        assert row["checkedAt"] and not row.get("scope") and not row.get("bands")
    return data


def _reopen(new, upload, submit, data):
    pg = _page(new, 390)
    upload(pg, "apps.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    return pg


def _review(pg, include_closed=False):
    pg.click("#review-charges")
    if include_closed:
        pg.select_option("#review-filter", "all")
    pg.fill("#review-search", LABEL)
    assert pg.inner_text("#review-label") == LABEL
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")


def _separate(pg, new, upload, download, submit):
    _review(pg)
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", REASON)
    submit(pg)
    pg.click("#cancel")
    saved = download(pg, "#save")
    pg.close()

    pg = _reopen(new, upload, submit, saved)
    project = json.loads(download(pg, "#save"))["project"]
    assert project == json.loads(saved)["project"]
    assert pg.inner_text("#monthly") == "$0.00"
    assert pg.inner_text("#sum-label") == "Monthly estimate"
    assert all(r["included"] == 100 and not r.get("scope") for r in project["rows"])
    (decision,) = [c for row in project["rows"] for c in row.get("checks", [])]
    assert decision["label"] == LABEL and decision["reason"] == REASON
    _review(pg, include_closed=True)
    assert REASON in pg.inner_text("#review-current")
    pg.close()


def _preview(pg):
    _review(pg)
    pg.select_option("#review-action", "pool")
    assert pg.is_disabled("#submit")
    pg.fill("#grant-name", SCOPE)
    preview = pg.inner_text("#grant-preview")
    assert preview.index("$0.00") < preview.index("$6.00")
    assert pg.is_disabled("#submit") and not pg.is_checked("#grant-confirm")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#grant-confirm")
    assert pg.is_enabled("#submit")


def run_row_grants(new, upload, download, submit):
    pg = _page(new, 390)
    original = _quoted_apps(pg, download, submit)
    _separate(pg, new, upload, download, submit)

    pg = _reopen(new, upload, submit, original)
    before = json.loads(original)["project"]
    # A checked preview is still reversible until submission.
    _preview(pg)
    pg.click("#cancel")
    assert json.loads(download(pg, "#save"))["project"] == before
    pg.clock.fast_forward(1_000)
    _preview(pg)
    submit(pg)
    pg.click("#cancel")
    # 160 GB share one free 100 GB, so 60 GB are billed at $0.10.
    assert pg.inner_text("#monthly") == "$6.00"
    assert pg.inner_text("#sum-label") == "Monthly estimate"
    assert pg.locator("#lines tr b").all_inner_texts() == ["$3.00", "$3.00"]
    data = download(pg, "#save")
    pooled = json.loads(data)["project"]["rows"]
    assert pooled == [
        dict(row, included=0, scope=SCOPE, rate=0, bands="100=0.1")
        for row in before["rows"]
    ]
    pg.close()

    pg = _reopen(new, upload, submit, data)
    assert pg.inner_text("#monthly") == "$6.00"
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    upload(pg, "pooled.xlsx", download(pg, "#submit"), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "2"
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == pooled
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    for row in json.loads(download(pg, "#save"))["project"]["rows"]:
        assert row["rate"] is None and row["previousRate"]["reason"] == "expired"
        assert row["previousRate"]["quoteRef"] == REFERENCE
        assert row["previousRate"]["bands"] == "100=0.1"
    pg.close()
    print("Manual included units, separate subscriptions and confirmed shared quote passed.")
