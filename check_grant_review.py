"""Review a repeated monthly bandwidth allowance on mobile using fictional rates."""

import json

from check_bandwidth import BANDS, COMPLETE, PRIMARY, SKU
from check_retail import _page
from check_reviews import _csv, _xlsx

LABEL = "Duplicate free allowance"
SOURCE = "March traffic A"
TARGET = "March traffic B"
REASON = "Separate billing profiles each qualify for their own March allowance."


def _priced_pair(pg, download, submit):
    for button, scope in (("#first-add", SOURCE), ("#add", TARGET)):
        pg.click(button)
        pg.select_option("#service", "Bandwidth")
        pg.fill("#resource", scope)
        pg.fill("#region", "eastus")
        pg.select_option("#offer", label=f"{SKU} · GB · graduated")
        pg.fill("#scope", scope)
        pg.fill("#quantity", "1")
        pg.fill("#usage", "80")
        pg.fill("#json-rate", COMPLETE)
        pg.click("#apply-price")
        assert not pg.is_visible("#error"), pg.inner_text("#error")
        submit(pg)
    assert "allowance" in pg.inner_text("#coverage-note").lower()
    assert pg.inner_text("#monthly") == "$0.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    data = download(pg, "#save")
    rows = json.loads(data)["project"]["rows"]
    assert [r["scope"] for r in rows] == [SOURCE, TARGET]
    assert rows[0]["id"] != rows[1]["id"]
    for row in rows:
        assert row["usage"] == 80 and row["unit"] == "GB" and row["quantity"] == 1
        assert row["source"] == "lookup" and row["rate"] == 0 and row["bands"] == BANDS
        assert row["region"] == "eastus" and row["primaryRegion"] == "Global"
        assert row["matchedMeter"] == PRIMARY[0]["meterId"]
    return data


def _reopen(new, upload, submit, data):
    pg = _page(new, 390)
    upload(pg, "traffic.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    return pg


def _review(pg, include_closed=False):
    pg.click("#review-charges")
    if include_closed:
        pg.select_option("#review-filter", "all")
    pg.fill("#review-search", LABEL)
    assert pg.inner_text("#review-label") == LABEL
    assert pg.locator("#grant-groups > div").count() == 2
    assert pg.inner_text("#grant-groups").count("80 GB total − 80 free = 0 billed") == 2
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")


def _reports(pg, download, status):
    pg.click("#export")
    pg.select_option("#format", "excel")
    groups = _xlsx(download(pg, "#submit"), "Pricing groups")
    flagged = {g["Pricing group"]: g["Allowance review"] for g in groups if g["Status"] == "Group total"}
    assert flagged == {SOURCE: status, TARGET: status}
    pg.click("#export")
    pg.select_option("#format", "csv")
    csv = _csv(download(pg, "#submit"))
    assert [r["AllowanceReview"] for r in csv if r["Record"] == "Item"] == [status] * 2


def _independent(pg, new, upload, download, submit):
    _review(pg)
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", REASON)
    submit(pg)
    pg.click("#cancel")
    saved = download(pg, "#save")
    pg.close()

    pg = _reopen(new, upload, submit, saved)
    assert pg.inner_text("#monthly") == "$0.00"
    assert "allowance" not in pg.inner_text("#coverage-note").lower()
    project = json.loads(download(pg, "#save"))["project"]
    assert project == json.loads(saved)["project"]
    assert [r["scope"] for r in project["rows"]] == [SOURCE, TARGET]
    (decision,) = [c for row in project["rows"] for c in row.get("checks", [])]
    assert decision["label"] == LABEL and decision["reason"] == REASON
    _reports(pg, download, "Separate allowances confirmed")
    _review(pg, include_closed=True)
    current = pg.inner_text("#review-current")
    assert "Excluded" in current and REASON in current
    pg.close()


def _merge_preview(pg):
    _review(pg)
    pg.select_option("#review-action", "merge")
    pg.select_option("#grant-from", label=SOURCE)
    pg.select_option("#grant-to", label=TARGET)
    assert "$6.00" in pg.inner_text("#grant-preview")
    assert pg.is_disabled("#submit") and not pg.is_checked("#grant-confirm")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#grant-confirm")
    assert pg.is_enabled("#submit")


def _many_groups(new, upload, submit, original):
    # Each of 10,000 separate groups currently claims its own 100 GB.
    # Let the user inspect the entire selection before confirming anything.
    pg = _page(new, 390)
    example = json.loads(original)["project"]["rows"][0]
    source = pg.evaluate(
        """row=>PlanFiles.save({name:'Synthetic profiles',budget:null,
        rows:Array.from({length:10000},(_,i)=>({...row,id:'row'+i,scope:'Network '+i}))})""",
        example,
    )
    upload(pg, "many.json", source.encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#review-charges")
    assert pg.inner_text("#review-label") == LABEL
    assert pg.inner_text("#grant-range") == "1–5 of 10,000"
    pg.click("#grant-next")
    assert pg.inner_text("#grant-range") == "6–10 of 10,000"
    pg.fill("#grant-search", "Network 9999")
    assert pg.locator("#grant-groups > div").count() == 1
    assert "Network 9999" in pg.inner_text("#grant-groups")
    pg.select_option("#review-action", "exclude")
    assert "10,000" in pg.inner_text("#review-exclude")
    assert pg.is_disabled("#submit") and pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#cancel")
    pg.close()


def run_grant_review(new, upload, download, submit):
    pg = _page(new, 390)
    original = _priced_pair(pg, download, submit)
    _reports(pg, download, "Check for duplicate allowance")
    _independent(pg, new, upload, download, submit)
    _many_groups(new, upload, submit, original)

    # Try the other decision on the original pending plan. Even a checked
    # preview must leave both pricing groups unchanged when cancelled.
    pg = _reopen(new, upload, submit, original)
    before = json.loads(original)["project"]
    pg.click("#compare")
    _merge_preview(pg)
    # Changing the destination must invalidate the earlier approval.
    pg.select_option("#grant-to", label=SOURCE)
    assert pg.is_disabled("#submit") and pg.is_disabled("#grant-confirm")
    pg.select_option("#grant-to", label=TARGET)
    assert pg.is_disabled("#submit") and not pg.is_checked("#grant-confirm")
    pg.check("#grant-confirm")
    pg.click("#cancel")
    assert json.loads(download(pg, "#save"))["project"] == before
    assert pg.inner_text("#monthly") == "$0.00"
    _merge_preview(pg)
    submit(pg)
    pg.click("#cancel")
    # (160 - 100) GB at $0.10, allocated to the two existing charges.
    assert pg.inner_text("#monthly") == "$6.00"
    assert "allowance" not in pg.inner_text("#coverage-note").lower()
    assert pg.locator("#lines tr b").all_inner_texts() == ["$3.00", "$3.00"]
    data = download(pg, "#save")
    merged = json.loads(data)["project"]["rows"]
    assert merged == [dict(row, scope=TARGET) for row in before["rows"]]
    assert json.loads(data)["baseline"] == before
    pg.click("#export")
    pg.select_option("#format", "excel")
    comparison = _xlsx(download(pg, "#submit"), "Comparison")
    assert len(comparison) == 2
    for change in comparison:
        assert change["Baseline allowance review"] == "Check for duplicate allowance"
        assert change["Current allowance review"] is None
        assert change["Change USD"] == 3
    pg.click("#export")
    pg.select_option("#format", "csv")
    items = [r for r in _csv(download(pg, "#submit")) if r["Record"] == "Item"]
    assert len(items) == 2
    for row in items:
        assert row["BaselineAllowanceReview"] == "Check for duplicate allowance"
        assert not row["AllowanceReview"]
    pg.close()
    pg = _reopen(new, upload, submit, data)
    assert pg.inner_text("#monthly") == "$6.00"
    assert json.loads(download(pg, "#save"))["project"]["rows"] == merged
    pg.close()
    print(
        "Duplicate allowance review, independent profiles and confirmed merge passed."
    )
