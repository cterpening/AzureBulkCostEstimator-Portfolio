"""Exercise a shared Container Apps grant at phone width without a network request."""

import json

from check_retail import _page, _price, _response
from check_reviews import _csv, _rows, _xlsx

LABEL = "Repeated included units"


def _examples(pg, download, submit):
    for button, state in (("#first-add", "active"), ("#add", "idle")):
        pg.click(button)
        pg.select_option("#service", "Container Apps")
        pg.fill("#resource", f"Example {state}")
        pg.fill("#region", "eastus")
        pg.select_option("#offer", label=f"Consumption · {state} memory · GiB-second")
        assert "360,000 GiB-second" in pg.inner_text("#lookup-status")
        pg.fill("#quantity", "1")
        pg.fill("#usage", "400000")
        pg.fill("#included", "360000")
        if state == "active":
            item = dict(
                _price(1501, 0.001),
                serviceName="Azure Container Apps",
                productName="Azure Container Apps",
                skuName="Standard",
                meterName="Standard Memory Active Usage",
                unitOfMeasure="1 GiB Second",
            )
            pg.fill("#json-rate", _response(item))
            pg.click("#apply-price")
        else:
            pg.fill("#rate", "0.001")
            pg.click("#quote-options summary")
            pg.fill("#quote-ref", "Fictional idle rate")
        submit(pg)
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.inner_text("#monthly") == "$80.00"
    assert pg.inner_text("#coverage-summary").startswith("1 open")
    for fmt in ("csv", "excel"):
        pg.click("#export")
        pg.select_option("#format", fmt)
        data = download(pg, "#submit")
        if fmt == "csv":
            report = _csv(data)
            assert report[-1]["Status"] == "Priced subtotal"
            assert report[-1]["AllowanceReview"] == "Check for duplicate allowance"
        else:
            assert all(
                r["Allowance review"] == "Check for duplicate allowance"
                for r in _xlsx(data, "Charges")
            )
    return download(pg, "#save")


def _many(new, upload, submit, saved):
    pg = _page(new, 390)
    rows = json.loads(saved)["project"]["rows"]
    data = pg.evaluate(
        """rows=>PlanFiles.save({name:'Example subscriptions',budget:null,
        rows:Array.from({length:10000},(_,i)=>({...rows[i%2],id:'app'+i}))})""",
        rows,
    )
    upload(pg, "apps.json", data.encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.inner_text("#coverage-summary").startswith("1 open")
    pg.click("#review-charges")
    assert pg.inner_text("#grant-range") == "1–5 of 10,000"
    pg.fill("#grant-search", "app9999")
    assert pg.locator("#grant-groups > div").count() == 1
    assert "idle memory" in pg.inner_text("#grant-groups")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.close()


def run_container_grants(new, upload, download, submit):
    pg = _page(new, 390)
    saved = _examples(pg, download, submit)
    active, idle = json.loads(saved)["project"]["rows"]
    assert active["source"] == "lookup" and idle["source"] == "manual"
    pg.click("#review-charges")
    assert pg.inner_text("#review-label") == LABEL
    assert "720,000 GiB-second" in pg.inner_text("#review-detail")
    assert "360,000 GiB-second" in pg.inner_text("#review-detail")
    assert (
        pg.locator(
            '#review-action option[value="pool"],#review-action option[value="merge"]'
        ).count()
        == 0
    )
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", "Two eligible subscriptions")
    submit(pg)
    pg.click("#cancel")
    assert pg.inner_text("#sum-label") == "Monthly estimate"
    assert pg.inner_text("#monthly") == "$80.00"
    pg.close()
    # Reopen the unconfirmed pair. A verified split consumes one grant,
    # retaining the two independent price sources and raw readings.
    pg = _page(new, 390)
    upload(pg, "apps.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click(f'#lines tr[data-id="{idle["id"]}"] button[data-do="edit"]')
    pg.fill("#included", "0")
    submit(pg)
    assert pg.inner_text("#sum-label") == "Monthly estimate"
    assert pg.inner_text("#monthly") == "$440.00"
    assert _rows(pg, download) == [active, dict(idle, included=0)]
    pg.clock.fast_forward(60000)
    held, current = _rows(pg, download)
    assert held["previousRate"]["reason"] == "expired" and held["rate"] is None
    assert current == dict(idle, included=0)
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.close()
    _many(new, upload, submit, saved)
    print(
        "Container Apps shared active and idle grants, pricing evidence and 10,000-row mobile review passed."
    )
