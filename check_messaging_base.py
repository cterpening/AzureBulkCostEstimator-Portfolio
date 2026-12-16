"""Check that standalone usage still requires a base charge decision on mobile."""

import json


def _paste(pg, submit, count, service, sku, unit, usage, tiers):
    header = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,"
        "Usage each,Included units,USD per unit,Rate source,Pricing group,Additional tiers\n"
    )
    content = header + "\n".join(
        f"op-{i},Example {i},{service},eastus,{sku},1,{unit},{usage},0,0,manual,April,{tiers}"
        for i in range(count)
    )
    pg.click("#paste")
    pg.select_option("#paste-kind", "table")
    if count == 10_000:
        # Exercise the long-paste handler with the full input in one event.
        pg.locator("#pasted").evaluate(
            """(input, value) => {
                const clip = new DataTransfer();
                clip.setData("text/plain", value);
                input.dispatchEvent(new ClipboardEvent("paste", {clipboardData:clip, cancelable:true}));
            }""",
            content,
        )
    else:
        pg.fill("#pasted", content)
    submit(pg)
    pg.wait_for_selector("#return-list", timeout=30_000)
    assert pg.inner_text('[data-group="additions"] strong') == f"{count:,}"
    submit(pg)
    assert pg.inner_text("#count") == f"{count:,}"


def _check(pg, monthly, resolved=False):
    assert pg.inner_text("#monthly") == monthly
    assert not pg.is_visible("#warning")
    assert pg.inner_text("#sum-label") == (
        "Monthly estimate" if resolved else "Priced subtotal"
    )
    expected = (
        "0 open · 0 linked · 1 excluded"
        if resolved
        else "1 open · 0 linked · 0 excluded"
    )
    assert pg.inner_text("#coverage-summary") == expected
    assert pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def run_messaging_base(new, upload, download, submit):
    pg = new(390)
    tiers = "13=1 | 100=0.5 | 2500=0.25"
    _paste(
        pg,
        submit,
        10_000,
        "Service Bus",
        "Standard operations",
        "million operations",
        1,
        tiers,
    )
    # 13 million included once, then 87 × $1 + 2,400 × $0.50 + 7,500 × $0.25.
    monthly = "$3,162.00"
    _check(pg, monthly)
    pg.locator('#lines button[data-do="edit"]').first.click()
    detail = pg.text_content("#tier-detail")
    assert "10000 total − 13 free" in detail and "9987 billed" in detail
    pg.click("#cancel")

    label = "Standard subscription base"
    reason = "The subscription owner already budgets the April base fee."
    pg.click("#review-charges")
    assert pg.inner_text("#review-label") == label
    assert pg.locator('#review-action option[value="draft"][disabled]').count() == 1
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", reason)
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    pg.click("#cancel")
    _check(pg, monthly, resolved=True)
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert len(rows) == 10_000 and {r["id"] for r in rows} == {
        f"op-{i}" for i in range(10_000)
    }
    assert all(
        r["scope"] == "April" and r["bands"] == tiers and r["source"] == "manual"
        for r in rows
    )
    (decision,) = [c for r in rows for c in r.get("checks", [])]
    assert decision["label"] == label and decision["reason"] == reason
    pg.close()

    pg = new(390)
    upload(pg, "operations.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    _check(pg, monthly, resolved=True)
    assert pg.inner_text("#count") == "10,000"
    pg.click("#review-charges")
    pg.select_option("#review-filter", "all")
    assert pg.inner_text("#review-label") == label
    assert reason in pg.inner_text("#review-current")
    pg.close()

    pg = new(390)
    _paste(
        pg,
        submit,
        2,
        "Relay",
        "Hybrid transfer",
        "GB of total hybrid transfer",
        3,
        "5=0.2",
    )
    _check(pg, "$0.20")
    pg.click("#review-charges")
    assert pg.inner_text("#review-label") == "Hybrid Connections listeners"
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.close()
    print(
        "10,000 pooled operation rows and independent Relay transfer require one base review per group."
    )
