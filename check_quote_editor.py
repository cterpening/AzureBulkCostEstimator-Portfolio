"""Exercise optional manual quote terms with synthetic data and a simulated UTC clock."""

import json

from check_retail import EXPIRES, _page, _price, _response

FUTURE = "2027-12-01T00:00:00.000Z"
EDIT = '#lines button[data-do="edit"]'


def _single(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Managed Disks")
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label="P10 LRS · disk-month")
    pg.fill("#usage", "1")
    pg.fill("#quantity", "2")
    pg.fill("#rate", "4")
    pg.click("#quote-options summary")
    pg.fill("#quote-ref", "Synthetic <P10> & Co")
    pg.fill("#quote-until", "2026-03-02T10:00:00Z")
    assert "expired" in pg.inner_text("#preview")
    pg.click("#submit")
    assert "expired" in pg.inner_text("#error")
    pg.fill("#quote-until", "2026-03-02T12:00")
    assert "UTC" in pg.inner_text("#preview")
    pg.fill("#quote-until", EXPIRES)
    assert "$8.00" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)

    def saved():
        return json.loads(download(pg, "#save"))["project"]["rows"][0]

    initial = saved()
    assert initial["quoteRef"] == "Synthetic <P10> & Co" and initial["quoteUntil"] == EXPIRES
    assert initial["source"] == "manual" and "validUntil" not in initial
    pg.clock.fast_forward(1000)
    pg.click(EDIT)
    pg.fill("#quantity", "3")
    submit(pg)
    assert saved() == dict(initial, quantity=3)
    pg.click(EDIT)
    pg.fill("#usage", "0.5")
    pg.clock.fast_forward(58_999)
    assert pg.inner_text("#monthly") == "$12.00"
    pg.clock.fast_forward(1)
    assert pg.inner_text("#monthly") == "—" and pg.input_value("#usage") == "0.5"
    assert not pg.input_value("#rate") and "excluded" in pg.inner_text("#price-note")
    assert "Synthetic <P10>" in pg.inner_text("#price-note")
    submit(pg)
    held = saved()
    assert held["rate"] is None and "quoteUntil" not in held and "quoteRef" not in held
    assert held["previousRate"]["quoteUntil"] == EXPIRES
    assert held["previousRate"]["quoteRef"] == initial["quoteRef"]

    pg.click(EDIT)
    pg.fill("#rate", "3")
    pg.click("#quote-options summary")
    pg.fill("#quote-ref", "Renewal")
    pg.fill("#quote-until", FUTURE)
    assert pg.is_disabled("#submit")
    pg.check("#quote-confirm")
    submit(pg)
    renewed = saved()
    assert renewed["quoteRef"] == "Renewal" and renewed["quoteUntil"] == FUTURE
    assert "previousRate" not in renewed and pg.inner_text("#monthly") == "$4.50"

    # Deadlines beyond the browser's maximum timer delay must stay active.
    pg.clock.fast_forward(24 * 86_400_000)
    pg.clock.fast_forward(86_400_000)
    pg.click(EDIT)
    pg.fill("#rate", "2")
    assert not pg.input_value("#quote-ref") and not pg.input_value("#quote-until")
    assert pg.is_visible("#quote-confirm") and pg.is_disabled("#submit")
    pg.click("#cancel")
    assert saved() == renewed

    # A fresh lookup replaces manual evidence and uses its own expiry.
    pg.click(EDIT)
    pg.click("#lookup-title")
    lookup = dict(_price(10), effectiveEndDate="2026-06-01T00:00:00Z")
    pg.fill("#json-rate", _response(lookup))
    pg.click("#apply-price")
    assert pg.is_hidden("#quote-options")
    submit(pg)
    priced = saved()
    assert priced["source"] == "lookup" and priced["validUntil"] == lookup["effectiveEndDate"]
    assert "quoteRef" not in priced and "quoteUntil" not in priced
    pg.close()


def _bulk(new, upload, download, submit):
    pg = _page(new, 390)
    source = b"Name,Service,Quantity,Monthly usage each,Price\nA,Bandwidth,1,3,\nB,Bandwidth,1,4,\nC,Bandwidth,1,8,2"
    upload(pg, "rates.csv", source)
    pg.wait_for_selector("#submit:enabled")
    submit(pg)

    def saved():
        return json.loads(download(pg, "#save"))["project"]["rows"]

    pg.click("#bulk")
    pg.fill("#b-rate", "1")
    pg.click("#b-quote-options summary")
    pg.fill("#b-quote-ref", "=Invalid")
    assert pg.is_disabled("#submit")
    pg.fill("#b-quote-ref", "Contract A")
    pg.fill("#b-quote-until", EXPIRES)
    assert "2 prices" in pg.inner_text("#b-preview")
    pg.clock.fast_forward(60_000)
    assert pg.is_disabled("#submit") and "expired" in pg.inner_text("#b-preview")
    pg.fill("#b-quote-until", FUTURE)
    submit(pg)
    initial = saved()
    assert all(r["quoteUntil"] == FUTURE and r["quoteRef"] == "Contract A" for r in initial[:2])
    assert "quoteRef" not in initial[2] and initial[2]["rate"] == 2
    assert pg.inner_text("#monthly") == "$23.00"

    # Changing a reference retains its expiry and affects just this row.
    pg.locator(EDIT).first.click()
    pg.click("#quote-options summary")
    pg.fill("#quote-ref", "Contract A revised")
    assert pg.is_disabled("#submit")
    pg.check("#quote-confirm")
    submit(pg)
    initial[0]["quoteRef"] = "Contract A revised"
    assert saved() == initial

    pg.click("#bulk")
    pg.check("#overwrite")
    pg.fill("#b-usage", "5")
    submit(pg)
    assert saved() == [dict(r, usage=5) for r in initial]
    pg.click("#bulk")
    pg.check("#overwrite")
    pg.fill("#b-rate", "0")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", "Test subscription")
    pg.fill("#b-bands", "5=2")
    assert pg.is_disabled("#submit") and pg.is_visible("#b-quote-confirm")
    pg.check("#b-quote-confirm")
    pg.click("#b-quote-options summary")
    pg.fill("#b-quote-ref", "Contract B")
    pg.fill("#b-quote-until", FUTURE)
    assert pg.is_disabled("#submit") and not pg.is_checked("#b-quote-confirm")
    pg.check("#b-quote-confirm")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$20.00"
    assert all(r["quoteRef"] == "Contract B" and r["bands"] == "5=2" for r in saved())
    pg.locator(EDIT).first.click()
    pg.fill("#region", "eastus")
    assert "Contract B" in pg.inner_text("#price-note") and "5=2" in pg.inner_text("#price-note")
    submit(pg)
    held = saved()[0]["previousRate"]
    assert held["quoteRef"] == "Contract B" and held["bands"] == "5=2"

    pg.click("#bulk")
    pg.select_option("#b-group", index=1)
    pg.check("#overwrite")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", "Other subscription")
    assert "on hold" in pg.inner_text("#b-warning")
    submit(pg)
    assert all(r["rate"] is None and r["previousRate"]["quoteUntil"] == FUTURE for r in saved())
    pg.close()


def _filters(new, upload, download, submit):
    pg = _page(new, 390)
    charge = {
        "service": "Bandwidth", "region": "eastus", "sku": "Example", "unit": "GB",
        "quantity": 1, "usage": 2, "included": 0, "rate": 1, "source": "manual",
    }
    quote = dict(charge, quoteUntil=EXPIRES, quoteRef="Spring quote")
    rows = [dict(quote, id=f"q{i}", name=f"Transfer {i}") for i in range(26)]
    rows.extend([
        dict(quote, id="west", name="West", region="westus"),
        dict(charge, id="future", name="Unverified", checkedAt=FUTURE),
        dict(charge, id="blank", name="Draft", source="missing", rate=None),
        dict(charge, id="valid", name="Current"),
    ])
    plan = {"name": "Filter checks", "budget": None, "rows": rows}
    data = pg.evaluate("plan => PlanFiles.save(plan)", plan).encode()
    upload(pg, "filters.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.select_option("#filter", label="Expired prices")
    assert pg.inner_text("#range") == "0 rows" and pg.is_disabled("#bulk")
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#range") == "1–25 of 27"
    assert pg.inner_text("#show-held") == "28 prices held for review"
    assert pg.inner_text("#show-expired") == "27 expired"
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth")

    # Dropdown filters refine the region. Dashboard counts span the whole plan.
    pg.click("#view-regions")
    pg.fill("#regional-search", "eastus")
    pg.click(".region-cost")
    pg.select_option("#filter", label="Prices on hold")
    assert pg.inner_text("#range") == "1–25 of 27"
    pg.fill("#search", "Spring quote")
    assert pg.inner_text("#range") == "1–25 of 26"
    pg.click("#next")
    pg.click("#show-held")
    assert pg.input_value("#filter") == "held" and pg.inner_text("#range") == "1–25 of 28"
    assert pg.is_hidden("#clear-region") and not pg.input_value("#search")
    pg.click("#show-expired")
    assert pg.input_value("#filter") == "expired" and pg.inner_text("#range") == "1–25 of 27"

    # Renew only the 26 matching charges across both pages.
    pg.fill("#search", "eastus")
    pg.click("#bulk")
    assert "26 missing rate" in pg.inner_text("#b-counts")
    pg.fill("#b-rate", "3")
    pg.check("#b-quote-confirm")
    submit(pg)
    assert pg.inner_text("#range") == "0 rows" and pg.is_disabled("#set-regions")
    assert pg.inner_text("#show-held") == "2 prices held for review"
    pg.click("#show-expired")
    assert pg.inner_text("#range") == "1–1 of 1" and "West" in pg.inner_text("#lines")
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert all(r["rate"] == 3 for r in saved[:26])
    assert saved[26]["previousRate"]["reason"] == "expired"
    assert saved[27]["previousRate"]["reason"] == "unverified"
    assert saved[28:] == rows[28:]
    pg.close()


def run_quote_editor(new, upload, download, submit):
    _single(new, download, submit)
    _bulk(new, upload, download, submit)
    _filters(new, upload, download, submit)
    print("Manual quotes, deadline holds, inventory filters, renewals, tier edits and retail replacement passed.")
