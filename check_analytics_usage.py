"""One PAYG billing group can contain overlapping telemetry despite a shared grant."""

import json

LABEL = "Potential duplicate telemetry"
REASON = "API traces, worker metrics and audit events are disjoint workspace readings."
SKU = "Analytics Logs PAYG (billing account)"
READINGS = [
    ("monitor", "Worker metrics", "Monitor", 8),
    ("workspace", "Audit events", "Log Analytics", 13),
    ("app", "API traces", "Application Insights", 4),
]


def _paste(pg, submit):
    header = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,"
        "Usage each,Included units,USD per unit,Rate source,Pricing group,Additional tiers\n"
    )
    data = "\n".join(
        f"{key},{name},{service},eastus,{SKU},1,GB,{usage},0,0,manual,Example account,5=2"
        for key, name, service, usage in READINGS
    )
    pg.click("#paste")
    pg.select_option("#paste-kind", "table")
    pg.fill("#pasted", header + data)
    submit(pg)
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="additions"] strong') == "3"
    submit(pg)


def _review(pg, *, confirmed=False):
    pg.click("#review-charges")
    if confirmed:
        pg.select_option("#review-filter", "all")
    pg.fill("#review-search", LABEL)
    assert pg.inner_text("#review-range") == "of 1"
    assert pg.inner_text("#review-label") == LABEL
    assert "workspace total" in pg.inner_text("#review-detail")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    assert not pg.locator(
        '#review-action option[value="draft"], #review-action option[value="link"], #review-action option[value="split"]'
    ).count()


def _check(pg, monthly):
    assert pg.inner_text("#count") == "3"
    assert pg.inner_text("#monthly") == monthly
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def run_analytics_usage(new, upload, download, submit):
    pg = new(390)
    _paste(pg, submit)
    # 4 + 8 + 13 = 25 GB, less one 5 GB grant at a fictional $2 per GB.
    _check(pg, "$40.00")
    pg.click('#lines tr[data-id="monitor"] button[data-do="edit"]')
    detail = pg.inner_text("#tier-detail")
    assert "25 total − 5 free" in detail and "20 billed" in detail
    pg.click("#cancel")
    pending = pg.inner_text("#coverage-summary")
    _review(pg)
    assert pg.locator("#review-action option").all_text_contents() == [
        "Choose an action…",
        "Confirm distinct usage",
    ]
    pg.select_option("#review-action", "exclude")
    pg.fill("#review-reason", "   ")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", REASON)
    pg.focus("#submit")
    pg.keyboard.press("Enter")
    pg.click("#cancel")
    _check(pg, "$40.00")
    accepted = pg.inner_text("#coverage-summary")
    assert accepted != pending
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert {r["id"]: (r["service"], r["usage"]) for r in rows} == {
        key: (service, usage) for key, _, service, usage in READINGS
    }
    assert all(
        r["source"] == "manual"
        and r["sku"] == SKU
        and r["unit"] == "GB"
        and r["scope"] == "Example account"
        and r["bands"] == "5=2"
        for r in rows
    )
    (decision,) = [c for r in rows for c in r.get("checks", [])]
    assert decision["label"] == LABEL and decision["reason"] == REASON
    pg.close()

    pg = new(390)
    upload(pg, "telemetry.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    _check(pg, "$40.00")
    assert pg.inner_text("#coverage-summary") == accepted
    _review(pg, confirmed=True)
    assert REASON in pg.inner_text("#review-current")
    pg.click("#cancel")

    # Editing a different member than the decision owner must reopen review.
    pg.click('#lines tr[data-id="workspace"] button[data-do="edit"]')
    pg.fill("#usage", "15")
    submit(pg)
    _check(pg, "$44.00")
    assert pg.inner_text("#coverage-summary") == pending
    _review(pg)
    pg.close()
    print(
        "Shared 5 GB across three guides, independent telemetry review, save and changed usage passed."
    )
