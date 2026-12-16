"""Exercise per-resource and combined measurements in the browser using synthetic usage."""

import json
from io import BytesIO

import openpyxl


def run_usage(new, upload, download, submit):
    pg = new(390)
    pg.click("#first-add")
    pg.fill("#resource", "Four VMs")
    pg.fill("#quantity", "4")
    pg.fill("#rate", "0.25")
    pg.fill("#usage", "176")
    assert "4 × 176 = 704" in pg.inner_text("#usage-math")
    submit(pg)
    assert pg.inner_text("#monthly") == "$176.00"
    pg.click("#lines button[data-do=edit]")
    pg.select_option("#usage-basis", "combined")
    assert pg.input_value("#usage") == ""
    pg.click("#helper summary")
    pg.fill("#factor-a", "8")
    pg.fill("#factor-b", "22")
    pg.click("#apply-usage")
    assert pg.input_value("#usage") == "704"
    assert "counted once" in pg.inner_text("#usage-math")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$176.00"
    assert "704 combined for 4" in pg.inner_text("#lines")
    pg.click("#compare")
    saved = download(pg, "#save")
    for key in ("project", "baseline"):
        row = json.loads(saved)[key]["rows"][0]
        assert row["usageBasis"] == "combined" and row["usage"] == 704 and row["quantity"] == 4
    pg.close()

    pg = new()
    upload(pg, "four.json", saved, "#open")
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    pg.wait_for_selector("#lines button[data-do=edit]")
    assert pg.inner_text("#monthly") == "$176.00"
    pg.click("#lines button[data-do=edit]")
    assert pg.input_value("#usage-basis") == "combined" and pg.input_value("#quantity") == "4"
    pg.click("#cancel")
    pg.click("#input-sheet")
    workbook = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = workbook["Inventory"]
    fields = {c.value: sheet.cell(6, c.column) for c in sheet[5] if c.value}
    basis = fields["Usage basis"]
    assert basis.value == "combined"
    assert fields["Monthly usage"].value == 704
    assert any(v.type == "list" and basis.coordinate in v and v.formula1 == '"each,combined"'
               for v in sheet.data_validations.dataValidation)
    fields["Monthly usage"].value, basis.value = 176, "each"
    answers = BytesIO()
    workbook.save(answers)
    workbook.close()
    for accept in (False, True):
        upload(pg, "changed.xlsx", answers.getvalue(), "#import")
        pg.wait_for_selector("#return-rule")
        assert pg.locator("[data-choice]").count() == 1
        preview = pg.inner_text("#return-list")
        assert "704 combined" in preview and "176 each" in preview, preview
        if accept:
            pg.check("[data-choice]")
        submit(pg)
        assert pg.inner_text("#monthly") == "$176.00"
        result = json.loads(download(pg, "#save"))["project"]["rows"][0]
        assert result["id"] == row["id"] and result["quantity"] == 4
        assert result["usage"] == (176 if accept else 704)
        assert result.get("usageBasis", "each") == ("each" if accept else "combined")
    pg.close()

    pg = new(390)
    upload(pg, "vm.csv", b"Name,Service,Quantity,Hours,Price\nGroup,Virtual Machines,4,176,0.25\n")
    pg.wait_for_selector("#import-basis")
    assert pg.is_disabled("#submit")
    assert "4 × 176 = 704" in pg.inner_text("#import-basis-preview")
    pg.select_option("#import-basis", "combined")
    assert "$44.00" in pg.inner_text("#import-review")
    pg.select_option("#import-basis", "each")
    assert "$176.00" in pg.inner_text("#import-review")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$176.00"
    pg.close()

    pg = new()
    upload(pg, "unknown.csv", b"Service,Quantity,Hours,Rate\nVirtual Machines,,704,0.25\n")
    pg.wait_for_selector("#import-basis")
    assert pg.is_disabled("#submit") and "Count pending" in pg.inner_text("#import-basis-preview")
    pg.select_option("#import-basis", "combined")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.click("#fix-next")
    pg.fill("#quantity", "4")
    submit(pg)
    assert pg.inner_text("#monthly") == "$176.00"
    pg.close()

    pg = new()
    upload(pg, "mixed.csv",
           b"Name,Service,Quantity,Monthly usage,Usage basis,Price\n"
           b"One,Virtual Machines,4,176,each,0.25\n"
           b"Two,Virtual Machines,4,704,combined,0.25\n")
    pg.wait_for_selector("#submit:enabled")
    assert not pg.is_visible("#import-basis")
    submit(pg)
    assert pg.inner_text("#monthly") == "$352.00"
    pg.click("#bulk")
    assert pg.input_value("#b-usage-basis") == ""
    pg.check("#overwrite")
    pg.fill("#b-usage", "704")
    assert pg.is_disabled("#submit")
    pg.select_option("#b-usage-basis", "combined")
    assert "$352.00" in pg.inner_text("#b-preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "$352.00"
    assert all(r["usageBasis"] == "combined" and r["quantity"] == 4 and r["usage"] == 704
               for r in json.loads(download(pg, "#save"))["project"]["rows"])
    pg.close()
    print("Per-resource and combined readings, ambiguous hours, workbook review and mixed bulk edits passed.")
