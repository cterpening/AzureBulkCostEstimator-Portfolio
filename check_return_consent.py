"""Check that a returned sheet cannot restore declined values on its next import."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_time_prices import _edit, _rows


def _daily_prices(data):
    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    cells = dict(zip(headers, sheet[6], strict=True))
    assert cells["Quantity"].value is None
    assert cells["Billing unit"].value == "physical core-month"
    for label, value in {
        "SKU": "L1 Standard after trial",
        "Billing unit": "physical core-day",
        "Quantity": 4,
        "Monthly usage": 30,
        "Usage basis": "each",
        "USD per unit": 0.4,
        "Rate source": "manual",
    }.items():
        cells[label].value = value
    # The subsequent return has the same answers and ID in a different format.
    text = StringIO()
    writer = csv.writer(text)
    writer.writerow(headers)
    writer.writerow(cell.value for cell in sheet[6])
    content = BytesIO()
    book.save(content)
    book.close()
    return content.getvalue(), text.getvalue().encode()


def _accept(pg, submit, count, labels):
    assert pg.inner_text('[data-group="conflicts"] strong') == str(count)
    pg.click('[data-group="conflicts"]')
    for name in labels:
        pg.locator("#return-list label", has_text=name).locator("input").check()
    submit(pg)


def run_return_consent(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    pg.fill(
        "#pasted",
        "4 Azure Local | Global | | physical core-month",
    )
    workbook, text = _daily_prices(download(pg, "#list-excel"))
    submit(pg)
    row = _rows(pg, download)[0]
    upload(pg, "daily.xlsx", workbook, "#import")
    pg.wait_for_selector("#return-list")
    assert not row["sku"]
    assert pg.inner_text('[data-group="updates"] strong') == "0"
    _accept(pg, submit, 5, [])
    assert _rows(pg, download) == [row]

    upload(pg, "daily.xlsx", workbook, "#import")
    pg.wait_for_selector("#return-list")
    pg.locator("#return-list label", has_text="Replace SKU").locator("input").check()
    pg.click("#submit")
    assert "Select the matching Billing unit" in pg.inner_text("#error")
    _accept(pg, submit, 5, ["Replace Billing unit"])
    assert pg.inner_text("#monthly") == "—"

    # Saving a row in the editor must not grant unrelated permissions.
    _edit(pg, row)
    submit(pg)
    saved = download(pg, "#save")
    held = json.loads(saved)["project"]["rows"][0]
    assert held["id"] == row["id"]
    assert held["unit"] == "physical core-day"
    assert all(held[k] is None for k in ("quantity", "usage", "rate"))
    assert held["confirmQuantity"] and held["confirmUsage"] and held["confirmRate"]
    pg.click(f'#lines tr[data-id="{row["id"]}"] button[data-do="copy"]')
    submit(pg)
    original, copy = _rows(pg, download)
    assert original == held and copy["id"] != held["id"]
    assert not any(k.startswith("confirm") for k in copy)
    pg.close()

    pg = new(390)
    upload(pg, "partial.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    upload(pg, "daily.csv", text, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "0"
    assert "Confirm this count" in pg.inner_text("#return-list")
    assert "Confirm the quote" in pg.inner_text("#return-list")
    _accept(pg, submit, 3, ["Replace Quantity", "Replace Monthly usage"])
    partial = _rows(pg, download)[0]
    assert partial["quantity"] == 4 and partial["usage"] == 30
    assert partial["rate"] is None and partial["confirmRate"]
    assert pg.inner_text("#monthly") == "—"

    upload(pg, "daily.xlsx", workbook, "#import")
    pg.wait_for_selector("#return-list")
    _accept(pg, submit, 1, ["Replace USD unit price"])
    assert pg.inner_text("#monthly") == "$48.00"
    complete = _rows(pg, download)[0]
    assert complete["id"] == row["id"] and complete["rate"] == 0.4
    assert not any(k.startswith("confirm") for k in complete)
    upload(pg, "daily.csv", text, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "1"
    submit(pg)
    assert _rows(pg, download) == [complete]
    pg.close()
    for heading, expected in [("Resource count", "—"), ("Quantity", "$24.00")]:
        pg = new(390)
        data = (
            f"Service,Region,SKU,{heading},Billing unit,Usage each,USD per unit\n"
            "Azure Local,Global,L1 Standard after trial,2,physical core-day,30,0.4\n"
        )
        upload(pg, "cores.csv", data.encode())
        pg.wait_for_selector("#map-name")
        if heading == "Resource count":
            assert "physical cores" in pg.inner_text("#import-review")
        submit(pg)
        assert pg.inner_text("#monthly") == expected
        pg.close()
    print("Declined values stayed blank across Excel, row edits, saved plans and CSV.")
