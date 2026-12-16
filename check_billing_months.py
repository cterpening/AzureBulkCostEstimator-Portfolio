"""Dated billing scopes, cross-month reviews and inventory drill-down in Chromium."""

import csv
import json
from io import StringIO


def _open(new, upload, submit, rows):
    pg = new(390)
    plan = pg.evaluate(
        "rows=>PlanFiles.save({name:'Flow forecasts',budget:2,rows})", rows
    )
    upload(pg, "forecast.json", plan.encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    return pg


def run_billing_months(new, upload, download, submit):
    pg = new(390, "#sheet/months")
    pg.click("#example-usage")
    assert "5 lines" in pg.inner_text("#list-offer-note")
    submit(pg)
    assert "2 months · 2 subscriptions · 3 pricing groups" in pg.inner_text(
        "#billing-card"
    )
    assert pg.inner_text("#monthly") == "—"
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 5 and all(r["rate"] is None for r in rows)
    pg.close()
    priced = [
        dict(r, id=chr(97 + i), rate=0, bands="5=1", source="manual")
        for i, r in enumerate(rows)
    ]
    pg = _open(new, upload, submit, priced)
    assert pg.inner_text("#monthly") == "$6.00"
    assert "per year" not in pg.inner_text("#annual")
    assert "2 billing months" in pg.inner_text("#annual")
    assert "Peak monthly subtotal · $3.00" in pg.inner_text("#headroom")
    assert pg.evaluate("document.body.scrollWidth<=innerWidth")
    pg.click("#view-billing")
    assert pg.inner_text("#billing-list").count("$1.00 over budget") == 2
    pg.select_option("#billing-mode", "subscriptions")
    assert pg.locator("[data-period]").count() == 3
    pg.select_option("#billing-mode", "grants")
    assert pg.inner_text("#billing-list").count("8 GB gross − 5 free = 3 billed") == 2
    assert "4 GB gross − 4 free = 0 billed" in pg.inner_text("#billing-list")
    assert pg.evaluate("modal.scrollWidth<=modal.clientWidth")
    pg.fill("#billing-search", "prod 2027-02")
    assert pg.locator("[data-period]").count() == 1
    pg.click("[data-period]")
    assert pg.locator("#lines tr").count() == 2
    pg.click("#grid-edit")
    assert pg.locator("#grid-cells tr").count() == 2
    pg.click("#cancel")
    pg.click("#clear-billing")
    assert pg.locator("#lines tr").count() == 5
    pg.locator('[data-id="a"] [data-do="edit"]').first.click()
    assert pg.input_value("#billing-month") == "2027-01"
    assert pg.input_value("#subscription") == "Prod"
    pg.fill("#billing-month", "2027-02")
    submit(pg)
    assert pg.inner_text("#monthly") == "$7.00"
    assert json.loads(download(pg, "#save"))["project"]["rows"][0]["rate"] == 0
    pg.locator('[data-id="a"] [data-do="edit"]').first.click()
    pg.fill("#billing-month", "")
    submit(pg)
    assert "Assign a billing month" in pg.inner_text("#billing-note")
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#view-billing")
    pg.locator("[data-period]", has_text="Missing month").click()
    assert pg.locator("#lines tr").count() == 1
    pg.click("#export")
    note = pg.inner_text("#report-note")
    assert "all 5 rows" in note and "1 row needs a billing month" in note
    pg.select_option("#format", "csv")
    raw = download(pg, "#submit").decode("utf-8-sig")
    report = list(csv.DictReader(StringIO(raw)))
    assert sum(r["Record"] == "Item" for r in report) == 5
    unassigned, = [r for r in report if r["Status"] == "Assign month"]
    assert not unassigned["BillingMonth"] and not unassigned["BudgetUSD"]
    assert report[-1]["Record"] == "Total" and not report[-1]["PlanUSD"]
    assert report[-1]["Status"] == "Incomplete"
    pg.close()

    # Equal labels on separate months must open independent allowance checks.
    repeated = [
        dict(r, scope="First" if i % 2 == 0 else "Second")
        for i, r in enumerate(priced[:4])
    ]
    pg = _open(new, upload, submit, repeated)
    pg.click("#review-charges")
    pg.fill("#review-search", "duplicate free allowance")
    assert "2027-01" in pg.inner_text("#grant-groups")
    assert "2027-02" not in pg.inner_text("#grant-groups")
    pg.select_option("#review-action", "merge")
    assert "$3.00" in pg.inner_text("#grant-preview")
    pg.check("#grant-confirm")
    submit(pg)
    assert pg.inner_text("#monthly") == "$3.00"
    if pg.is_visible("#modal"):
        pg.click("#cancel")
    current = json.loads(download(pg, "#save"))["project"]["rows"]
    assert current[0]["scope"] == current[1]["scope"]
    assert current[2:] == repeated[2:]
    pg.close()
    print(
        "Dated examples, budget, period filters, table editing and cross-month grant review passed."
    )
