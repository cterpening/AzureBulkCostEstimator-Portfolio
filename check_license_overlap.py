"""Offline mobile coverage for paid seats, reviewer links and user entitlements."""

import json

from check_foundry import _reversed_inventory
from check_retail import _page
from check_reviews import _rows

LABEL = "Potential duplicate licenses"
TOTAL = "$99,990.00"


def _inventory():
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Quote reference,Parent service"
    ]
    parents = ["", "Microsoft Fabric", "Power BI Embedded"]
    for i in range(9998):
        lines.append(
            f'pro-{i:04d},Cohort {i},Power BI Pro,Global,"Pro, annual commitment",1,user-month,1,0,10,manual,Tenant {i},{parents[i % 3]}'
        )
    lines.extend(
        [
            "workload,Demo application,Entra Workload ID,Global,Premium,1,identity-month,1,0,2,manual,App agreement,",
            "p2,Reviewers,Entra ID,Global,P2,1,user-month,1,0,8,manual,Reviewer agreement,Entra Workload ID",
        ]
    )
    return "\n".join(lines).encode()


def run_license_overlap(new, upload, download, submit):
    pg = _page(new, 390)
    upload(pg, "licenses.csv", _inventory())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    assert pg.inner_text("#monthly") == TOTAL
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#review-charges")
    assert "2 pending" in pg.inner_text("#review-status")
    # A non-owner ID still finds the single review for the entire family.
    pg.fill("#review-search", "pro-9997")
    assert pg.inner_text("#review-label") == LABEL
    pg.press("#license-members summary", "Enter")
    assert pg.inner_text("#license-range") == "1–5 of 9,998"
    pg.click("#license-next")
    assert "pro-0005" in pg.inner_text("#license-rows")
    pg.click("#license-prev")
    pg.fill("#license-search", "Tenant 9997")
    assert pg.inner_text("#license-range") == "1–1 of 1"
    detail = pg.inner_text("#license-rows")
    assert "Microsoft Fabric" in detail and "pro-9997" in detail
    assert "all 9,998 rows" in pg.inner_text("#license-members")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", "Distinct demonstration tenants.")
    submit(pg)
    pg.fill("#review-search", "Access reviewers")
    pg.select_option("#review-action", "link")
    pg.select_option("#review-target", "p2")
    submit(pg)
    assert "0 pending" in pg.inner_text("#review-status")
    pg.click("#cancel")
    assert pg.inner_text("#monthly") == TOTAL
    rows = _rows(pg, download)
    assert rows[0]["checks"][0]["label"] == LABEL
    assert rows[-2]["checks"][0]["link"] == "p2"
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    pg.close()

    pg = _page(new, 390)
    upload(pg, "licenses.xlsx", book)
    pg.wait_for_selector("#return-list", timeout=45_000)
    submit(pg)
    saved = json.loads(download(pg, "#save"))
    for number, (after, before) in enumerate(
        zip(saved["project"]["rows"], reversed(rows), strict=True), 6
    ):
        assert after == dict(before, origin=f"Returned row {number}")
    assert pg.inner_text("#monthly") == TOTAL
    pg.click("#review-charges")
    assert "0 pending" in pg.inner_text("#review-status")
    pg.close()

    # A different tenant quote and fully bundled reviewers both reopen.
    saved["project"]["rows"][0]["included"] = 1
    saved["project"]["rows"][2]["quoteRef"] = "Updated tenant"
    pg = _page(new, 390)
    upload(pg, "revised.json", json.dumps(saved).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert pg.inner_text("#monthly") == "$99,982.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#review-charges")
    assert "2 pending" in pg.inner_text("#review-status")
    pg.fill("#review-search", "Access reviewers")
    assert "covered seats" in pg.inner_text("#review-current")
    assert (
        pg.locator('#review-action option[value="link"]').get_attribute("disabled")
        is not None
    ), pg.inner_html("#review-action")
    pg.select_option("#review-action", "exclude")
    pg.fill("#review-reason", "All reviewers have bundled P2.")
    submit(pg)
    assert "1 pending" in pg.inner_text("#review-status")
    pg.close()
    print(
        "10,000 license rows kept one duplicate review, P2 coverage and quote terms through sorted Excel. Changed terms reopened reviews."
    )
