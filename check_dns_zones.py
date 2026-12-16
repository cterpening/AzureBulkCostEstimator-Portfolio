"""Verify full-month DNS volume bands and hold partial populations offline."""

from decimal import Decimal

from check_retail import _page, _price, _response
from check_reviews import _csv, _rows


def _tiers(kind):
    first = dict(
        _price(971 if kind == "Public" else 972, 0.56),
        serviceName="Azure DNS",
        productName="Azure DNS",
        skuName=kind,
        meterName=kind + " Zone",
        armRegionName="",
        unitOfMeasure="1",
    )
    return first, dict(first, tierMinimumUnits=25, unitPrice=0.23, retailPrice=0.23)


def _inventory(new, upload, download, submit):
    pg = _page(new, 390)
    ids = [f"zone-{i}" for i in range(10_000)]
    header = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,"
        "Usage each,Included units,USD per unit,Rate source,Pricing group\n"
    )
    lines = "\n".join(
        f"{key},Example {key},DNS,Nonregional,Public zones (full month),1,zone-month,1,0,,,Example DNS"
        for key in ids
    )
    upload(pg, "zones.csv", (header + lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    group = pg.locator("#retail-list details")
    assert group.count() == 1
    group.locator("summary").click()
    first, lower = _tiers("Public")
    group.locator("textarea").fill(_response(first))
    group.locator("[data-read]").click()
    assert pg.is_visible("#error") and not pg.locator("[data-price]").count()
    group.locator("textarea").fill(_response(lower, first))
    group.locator("[data-read]").click()
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 25 zones at $0.56 plus 9,975 at $0.23. Count the first band once.
    assert pg.inner_text("#monthly") == "$2,308.25"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    rows = _rows(pg, download)
    assert [r["id"] for r in rows] == ids
    assert all(
        r["scope"] == "Example DNS"
        and r["region"] == "Nonregional"
        and r["usage"] == 1
        and r["source"] == "lookup"
        and r["matchedMeter"] == first["meterId"]
        and r["bands"] == "25=0.23"
        and r["rate"] == 0.56
        for r in rows
    )
    pg.click("#export")
    pg.select_option("#format", "csv")
    priced = _csv(download(pg, "#submit"))
    shares = {
        r["ID"]: Decimal(r["MonthlyUSD"]) for r in priced if r["Record"] == "Item"
    }
    assert set(shares) == set(ids) and sum(shares.values()) == Decimal("2308.25")
    assert priced[-1]["Status"] == "Priced subtotal"
    pg.locator('#lines tr[data-id="zone-0"] button[data-do="edit"]').first.click()
    detail = pg.inner_text("#tier-detail").replace(",", "")
    assert "25 zone-month × $0.56" in detail and "9975 zone-month × $0.23" in detail, (
        detail
    )
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.fill("#usage", "0.5")
    assert "Group pending" in pg.inner_text("#preview")
    assert "daily" in pg.inner_text("#preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    assert _rows(pg, download) == [dict(rows[0], usage=0.5), *rows[1:]]
    # The whole scope needs a daily quote, including its unchanged members.
    pg.click("#export")
    pg.select_option("#format", "csv")
    report = _csv(download(pg, "#submit"))
    items = [r for r in report if r["Record"] == "Item"]
    assert [r["ID"] for r in items] == ids
    assert all(
        not r["MonthlyUSD"] and not r["BilledUnits"] and "daily" in r["Status"]
        for r in items
    )
    assert report[-1]["IncompleteRows"] == "10000" and not report[-1]["KnownMonthlyUSD"]
    pg.close()


def _mixed(new, download, submit):
    pg = _page(new, 390)
    for button, kind in (("#first-add", "Public"), ("#add", "Private")):
        pg.click(button)
        pg.select_option("#service", "DNS")
        pg.fill("#region", "Nonregional")
        pg.select_option(
            "#offer",
            label=f"{kind} zones (full month) · zone-month · Nonregional · graduated",
        )
        pg.fill("#scope", kind + " scope")
        pg.fill("#quantity", "26")
        pg.fill("#usage", "1")
        pg.fill("#json-rate", _response(*_tiers(kind)))
        pg.click("#apply-price")
        assert "$14.23" in pg.inner_text("#preview")
        submit(pg)
    assert pg.inner_text("#monthly") == "$28.46"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#review-charges")
    pg.fill("#review-search", "DNS volume bands")
    assert pg.inner_text("#review-label") == "DNS volume bands"
    assert "first 25 zones" in pg.inner_text("#review-detail")
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    reason = "Two separately billed subscriptions with independent DNS volume bands."
    pg.fill("#review-reason", reason)
    submit(pg)
    pg.click("#cancel")
    rows = _rows(pg, download)
    (owner,) = [
        r["id"]
        for r in rows
        for c in r.get("checks", [])
        if c["label"] == "DNS volume bands" and c["reason"] == reason
    ]
    # A change to another member reopens the shared billing decision.
    (other,) = [r["id"] for r in rows if r["id"] != owner]
    pg.locator(f'#lines tr[data-id="{other}"] button[data-do="edit"]').first.click()
    pg.fill("#quantity", "27")
    submit(pg)
    assert pg.inner_text("#monthly") == "$28.69"
    pg.click("#review-charges")
    pg.fill("#review-search", "DNS volume bands")
    assert pg.inner_text("#review-label") == "DNS volume bands"
    pg.close()


def run_dns_zones(new, upload, download, submit):
    _mixed(new, download, submit)
    _inventory(new, upload, download, submit)
    print(
        "10,000 DNS zones shared one price schedule. A partial month held the group and a quantity change reopened review."
    )
