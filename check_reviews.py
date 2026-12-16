"""Verify related charge decisions in the local planner with fictional workloads."""

import csv
import json
import re
from io import BytesIO, StringIO

import openpyxl


def _counts(pg):
    summary = pg.inner_text("#coverage-summary")
    found = re.fullmatch(r"(\d+) open · (\d+) linked · (\d+) excluded", summary)
    assert found, summary
    return tuple(map(int, found.groups()))


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _csv(data):
    return list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))


def _xlsx(data, tab):
    book = openpyxl.load_workbook(BytesIO(data), read_only=True)
    try:
        rows = book[tab].iter_rows(min_row=5, min_col=2, values_only=True)
        headings = next(rows)
        return [dict(zip(headings, row, strict=True)) for row in rows]
    finally:
        book.close()


def _choose(pg, label, action):
    pg.select_option("#review-service", "Virtual Machines")
    pg.fill("#review-search", label)
    assert pg.inner_text("#review-label") == label
    pg.select_option("#review-action", action)


def _manual_rows(pg, submit):
    for button, name, service, usage, rate in [
        ("#first-add", "Four hosts", "Virtual Machines", "176", "0.25"),
        ("#add", "Existing disks", "Managed Disks", "1", "8"),
    ]:
        pg.click(button)
        pg.select_option("#service", service)
        pg.fill("#resource", name)
        pg.fill("#region", "eastus")
        pg.fill("#quantity", "4")
        pg.fill("#usage", usage)
        pg.fill("#rate", rate)
        submit(pg)
    assert pg.inner_text("#monthly") == "$208.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.locator("#lines tr[data-id]").count() == 2


def _link_and_exclude(pg, download, submit, reason):
    before = _rows(pg, download)
    checks, linked, excluded = _counts(pg)
    assert checks >= 4 and linked == excluded == 0
    disk = next(row for row in before if row["service"] == "Managed Disks")
    assert disk["quantity"] == 4
    pg.click("#review-charges")
    _choose(pg, "Managed disks", "draft")
    assert pg.is_visible("#review-duplicate") and pg.is_disabled("#submit")
    pg.select_option("#review-action", "link")
    pg.fill("#review-target-search", "no such target")
    assert pg.is_disabled("#submit")
    pg.fill("#review-target-search", disk["id"])
    pg.select_option("#review-target", disk["id"])
    assert "quantity 4" in pg.inner_text("#review-selected")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert "2 plan rows" in pg.inner_text("#review-status")
    pg.click("#cancel")
    assert _counts(pg) == (checks - 1, 1, 0)
    assert pg.inner_text("#monthly") == "$208.00"
    after = _rows(pg, download)
    assert [{k: v for k, v in row.items() if k != "checks"} for row in after] == before
    owner = next(row for row in after if row["service"] == "Virtual Machines")
    assert owner["checks"][0]["link"] == disk["id"]

    pg.click("#review-charges")
    _choose(pg, "Software licensing", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", reason)
    submit(pg)
    pg.click("#cancel")
    assert _counts(pg) == (checks - 2, 1, 1)
    pg.click("#export")
    pg.select_option("#format", "csv")
    report = _csv(download(pg, "#submit"))
    assert len(report) == 3
    total = report[-1]
    assert total["Status"] == "Priced subtotal" and total["MonthlyUSD"] == "208.00"
    assert (total["OpenRelated"], total["LinkedRelated"], total["ExcludedRelated"]) == (
        str(checks - 2), "1", "1"
    )
    details = next(r["RelatedDetails"] for r in report if r["ID"] == owner["id"])
    assert disk["id"] in details and reason in details


def _draft_and_report(pg, download, submit, reason):
    pg.click("#review-charges")
    _choose(pg, "Backup protection", "draft")
    submit(pg)
    assert "3 plan rows" in pg.inner_text("#review-status")
    pg.click("#cancel")
    assert _counts(pg)[1:] == (2, 1)
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert len(rows) == 3
    draft = next(r for r in rows if r["service"] == "Backup")
    assert draft["parentService"] == "Virtual Machines"
    assert all(draft[key] is None for key in ("quantity", "usage", "rate"))
    assert draft["source"] == "missing" and pg.inner_text("#monthly") == "$208.00"
    pg.click("#export")
    pg.select_option("#format", "excel")
    report = _xlsx(download(pg, "#submit"), "Related charges")
    links = {r["Linked row ID"] for r in report if r["State"] == "Linked"}
    assert links == {r["id"] for r in rows if r["service"] != "Virtual Machines"}
    assert [r["Exclusion reason"] for r in report if r["State"] == "Excluded"] == [reason]
    assert sum(r["State"] == "Open" for r in report) == _counts(pg)[0]
    return saved


def _return_sheets(new, upload, download, submit, saved, expected):
    rows = json.loads(saved)["project"]["rows"]
    owner = next(r for r in rows if r["service"] == "Virtual Machines")
    pg = new()
    upload(pg, "review.json", saved, "#open")
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert _counts(pg) == expected
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == "$208.00"
    for fmt in ("xlsx", "csv"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        assert not pg.is_checked("#share-rates")
        data = download(pg, "#submit")
        records = _csv(data) if fmt == "csv" else _xlsx(data, "Inventory")
        assert len(records) == 3 and all(not r["USD per unit"] for r in records)
        original = next(r for r in records if r["Planner row ID"] == owner["id"])
        assert json.loads(original["Related decisions"]) == owner["checks"]

        # A return to the source plan preserves prices. In a fresh tab the
        # same checks remain linked, without recovering the withheld rates.
        upload(pg, "charges." + fmt, data, "#import")
        pg.wait_for_selector("#return-list")
        assert not pg.locator("[data-choice]").count()
        submit(pg)
        assert _counts(pg) == expected and _rows(pg, download) == rows
        detached = new()
        upload(detached, "charges." + fmt, data)
        detached.wait_for_selector("#return-list")
        submit(detached)
        assert _counts(detached) == expected
        restored = _rows(detached, download)
        assert [r["id"] for r in restored] == [r["id"] for r in rows]
        assert all(r["rate"] is None for r in restored)
        assert next(r for r in restored if r["id"] == owner["id"])["checks"] == owner["checks"]
        detached.close()

    # Reusing the same target ID after a quantity change needs a fresh
    # decision. The original link stays visible for comparison.
    disk = next(r for r in rows if r["service"] == "Managed Disks")
    pg.click(f'#lines tr[data-id="{disk["id"]}"] button[data-do="edit"]')
    pg.fill("#quantity", "3")
    submit(pg)
    assert _counts(pg) == (expected[0] + 1, expected[1] - 1, expected[2])
    pg.click("#review-charges")
    _choose(pg, "Managed disks", "link")
    assert "changed" in pg.inner_text("#review-current")
    assert disk["id"] in pg.inner_text("#review-current")
    pg.select_option("#review-target", disk["id"])
    assert "quantity 3" in pg.inner_text("#review-selected")
    submit(pg)
    pg.click("#cancel")
    assert _counts(pg) == expected and len(_rows(pg, download)) == 3
    pg.close()


def _bulk(new, download, submit):
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "4 VMs\n2 VMs\n1 VM\n4 Managed Disks")
    submit(pg)
    count, linked, excluded = _counts(pg)
    assert linked == excluded == 0
    pg.click("#review-charges")
    _choose(pg, "Software licensing", "exclude")
    assert "of 3" in pg.inner_text("#review-range")
    pg.fill("#review-reason", "First answer")
    pg.check("#review-batch")
    pg.fill("#review-reason", "Existing guest rights")
    assert not pg.is_checked("#review-batch")
    pg.check("#review-batch")
    assert pg.inner_text("#submit") == "Exclude 3"
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    pg.click("#cancel")
    assert _counts(pg) == (count - 3, 0, 3)
    rows = _rows(pg, download)
    assert len(rows) == 4
    for row in rows:
        if row["service"] == "Virtual Machines":
            assert len(row["checks"]) == 1
            assert row["checks"][0]["reason"] == "Existing guest rights"
        else:
            assert "checks" not in row
    pg.click("#review-charges")
    pg.select_option("#review-filter", "all")
    _choose(pg, "Software licensing", "reset")
    assert "Existing guest rights" in pg.inner_text("#review-current")
    submit(pg)
    pg.click("#cancel")
    assert _counts(pg) == (count - 2, 0, 2)
    assert len(_rows(pg, download)) == 4
    pg.close()

    # One shared cost and two separate charges on the same regional subset.
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "2 VMs | UK South\n2 VMs | uksouth\n1 VM | ukwest\n4 Managed Disks | uksouth")
    submit(pg)
    disk = _rows(pg, download)[-1]
    pg.click("#review-charges")
    _choose(pg, "Managed disks", "link")
    pg.select_option("#review-target", disk["id"])
    pg.check("#review-share")
    assert pg.inner_text("#submit") == "Link 2 rows"
    submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    assert len(rows) == 4 and _counts(pg)[1] == 2
    assert all(r["checks"][0]["link"] == disk["id"] for r in rows[:2])
    assert "checks" not in rows[2]
    pg.click("#review-charges")
    _choose(pg, "Backup protection", "draft")
    pg.check("#review-many")
    assert pg.inner_text("#submit") == "Add 2 drafts"
    submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    assert len(rows) == 6 and _counts(pg)[1] == 4
    assert {r["checks"][1]["link"] for r in rows[:2]} == {r["id"] for r in rows[4:]}
    assert all(r["service"] == "Backup" and r["rate"] is None for r in rows[4:])
    assert "checks" not in rows[2]
    pg.close()


def run_reviews(new, upload, download, submit):
    reason = 'Included in our "shared", fictional plan'
    pg = new(390)
    _manual_rows(pg, submit)
    _link_and_exclude(pg, download, submit, reason)
    saved = _draft_and_report(pg, download, submit, reason)
    expected = _counts(pg)
    pg.close()
    _return_sheets(new, upload, download, submit, saved, expected)
    _bulk(new, download, submit)
    print("Related charge links, exclusions, drafts, reports and redacted inventory returns passed.")
