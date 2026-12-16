"""Exercise the starting meters without a matching built-in unit. All prices are fictional."""

import json
from io import BytesIO
from pathlib import Path

import openpyxl

from check_retail import _page


def run_quote_help(new, upload, download, submit):
    _worked_example(new, upload, download, submit)
    pg = new(390)
    missing = pg.evaluate("""() => Object.values(PlanServices.profiles).filter(({name,unit}) =>
        !PlanRetail.linuxUnits[name] && !PlanRetail.options(name).some(r => r.unit===unit)
    ).map(({name,unit}) => [name,unit])""")
    assert {name for name, _ in missing} == {"Azure Migrate", "Entra ID", "Entra Workload ID", "Power BI Pro"}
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
    sample = b"Name,Service,Region,Unit,Quantity,Monthly usage each\nShared,Entra Workload ID,Global,identity-month,2,100"
    upload(pg, "quote.csv", sample)
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.click("#retail")
    assert notes["Entra Workload ID"] in pg.inner_text("#retail-list")
    assert pg.locator("#retail-list a").get_attribute("href").endswith("/workload-identities-faqs")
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


def _worked_example(new, upload, download, submit):
    example = Path(__file__).with_name("QUOTE-SCENARIOS.md").read_text(encoding="utf-8")
    inventory = example.split("```csv\n")[1].split("\n```")[0]
    pg = _page(new, 390)
    pg.click("#paste")
    assert not pg.is_visible("#paste-example")
    pg.select_option("#paste-kind", "table")
    assert pg.is_visible("#paste-example")
    assert pg.locator("#paste-example a").get_attribute("href").endswith("QUOTE-SCENARIOS.md#try-the-inventory")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.fill("#pasted", inventory)
    assert not pg.is_visible("#paste-example")
    submit(pg)
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="additions"] strong') == "16"
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == 16 and all(row["source"] == "manual" for row in saved)
    assert pg.inner_text("#monthly") == "$517.00" and pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headings = [cell.value for cell in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    assert len(records) == 16
    for cells in records:
        row = dict(zip(headings, cells, strict=True))
        if row["Planner row ID"].value == "ip-b":
            assert row["Additional tiers"].value == "100=5"
            row["Monthly usage"].value = 60
    for first, last in zip(records[0], records[-1], strict=True):
        first.value, last.value = last.value, first.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    for changes in (1, 0):
        upload(pg, "quotes.xlsx", edited.getvalue(), "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == str(16 - changes)
        if changes:
            pg.locator("#return-list label", has_text="Monthly usage").locator("input").check()
            submit(pg)
        else:
            pg.click("#cancel")
        rows = json.loads(download(pg, "#save"))["project"]["rows"]
        assert rows == [dict(r, usage=60) if r["id"] == "ip-b" else r for r in saved]
        assert pg.inner_text("#monthly") == "$567.00" and pg.inner_text("#sum-label") == "Priced subtotal"
    pg.close()
    print("16 mobile quotes and two reordered Excel returns retained IDs and one shared IP allowance.")
