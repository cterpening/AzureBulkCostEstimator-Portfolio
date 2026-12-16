"""Exercise the starting meters without a matching built-in unit. All prices are fictional."""

import json
from io import BytesIO

import openpyxl


def run_quote_help(new, upload, download, submit):
    pg = new(390)
    missing = pg.evaluate("""() => Object.values(PlanServices.profiles).filter(({name,unit}) =>
        !PlanRetail.linuxUnits[name] && !PlanRetail.options(name).some(r => r.unit===unit)
    ).map(({name,unit}) => [name,unit])""")
    assert len(missing) == 27
    pg.click("#first-add")
    pg.locator("#lookup-title").click()
    notes = {}
    for name, unit in missing:
        pg.select_option("#service", name)
        assert pg.input_value("#unit") == unit
        assert not pg.is_enabled("#vm-url") and not pg.input_value("#rate")
        note = pg.inner_text("#lookup-status")
        assert "verified USD quote" in note and unit in note
        notes[name] = note
    pg.click("#cancel")
    pg.click("#paste")
    pg.fill("#pasted", "\n".join(name for name, _ in missing) +
            "\nNetApp Files | eastus | Standard capacity pool | GiB-hour")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")))
    guide = {r[0]: r[-1] for r in book["Guidance"].iter_rows(min_row=6, min_col=2, values_only=True)}
    for name, message in notes.items():
        assert message in guide[name], name
    assert "Flexible" in guide["NetApp Files · GiB-hour"]
    book.close()
    pg.click("#cancel")
    sample = b"Name,Service,Region,Unit,Quantity,Monthly usage each\nShared,Managed Redis,eastus,cache-hour,2,100"
    upload(pg, "quote.csv", sample)
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.click("#retail")
    assert notes["Managed Redis"] in pg.inner_text("#retail-list")
    assert pg.locator("#retail-list a").get_attribute("href").endswith("/managed-redis/")
    pg.click("[data-fix]")
    pg.fill("#rate", "0.25")
    submit(pg)
    assert pg.inner_text("#monthly") == "$50.00"
    row = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert row["source"] == "manual" and row["checkedAt"] and "matchedMeter" not in row
    pg.click('#lines button[data-do="edit"]')
    pg.fill("#sku", "Different availability")
    assert not pg.input_value("#rate") and "excluded" in pg.inner_text("#price-note")
    pg.close()
    print(f"Quote and alternate-unit guidance passed for {len(missing)} starting meters. Changed quote held.")
