"""Exercise the catalog, paste list and editable workbook with all service guides."""

import json
from io import BytesIO

import openpyxl

from check_foundry import _reversed_inventory
from check_starter_lists import _rows


def run_guide_examples(new, upload, download, submit):
    pg = new(390, "#sheet/guide/Managed%20Grafana")
    assert pg.input_value("#example-kind") == "guide/Managed Grafana"
    assert pg.is_visible("#example-usage")
    assert _rows(pg, download)[0]["Monthly usage"] is None
    pg.click("#example-clear")
    # Use the same page controls for each standalone example. The check is
    # intentionally offline, including navigation and example selection.
    failures = pg.evaluate("""() => {
      const $=id=>document.getElementById(id);
      const errors=[];
      for (const row of Object.values(PlanExamples)) {
        $('example-kind').value='guide/'+row.service;
        $('try-list').click();
        if (!$('example-guide').innerText.includes(row.unit) ||
            $('example-usage').hidden || $('pasted').value.split('\\n').length!==1) errors.push(row.service);
        $('example-usage').click();
        if (!$('example-usage').hidden || $('list-excel').disabled || !$('error').hidden ||
            $('modal').scrollWidth>$('modal').clientWidth) errors.push(row.service);
        $('example-clear').click();
      }
      return errors;
    }""")
    assert not failures, failures[:5]
    pg.click("#cancel")
    pg.click("#pick-examples")
    pg.fill("#catalog-search", "Entra Workload ID")
    assert "Quote or meter ID" in pg.inner_text("#catalog-items")
    pg.click("#check-all")
    pg.fill("#catalog-search", "Managed Grafana")
    assert "Retail lookup" in pg.inner_text("#catalog-items")
    pg.click("#check-all")
    assert pg.inner_text("#submit") == "Preview 2 examples"
    submit(pg)
    pg.click("#example-usage")
    rows = _rows(pg, download)
    assert {row["Service"] for row in rows} == {"Managed Grafana", "Entra Workload ID"}
    # Replacing a bundled list must discard fictional readings, including
    # those on a line that has not been edited.
    pg.fill("#pasted", pg.input_value("#pasted") + "\n2 Azure Files")
    pg.wait_for_selector("#example-guide", state="hidden")
    assert all(r["Monthly usage"] is None for r in _rows_without_examples(pg, download))
    pg.close()

    pg = new(390, "#examples")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#check-all")
    assert pg.inner_text("#submit") == "Preview 135 examples"
    submit(pg)
    pg.click("#example-usage")
    assert "135 lines" in pg.inner_text("#list-offer-note")
    assert "Retail lookup · 131" in pg.inner_text("#example-hint")
    examples = pg.evaluate("Object.values(PlanExamples)")
    assert len(examples) == 135
    data = download(pg, "#list-excel")
    book = openpyxl.load_workbook(BytesIO(data), read_only=True)
    sheet = book["Inventory"].iter_rows(min_row=5, values_only=True)
    header = next(sheet)
    rows = [dict(zip(header, r, strict=True)) for r in sheet]
    book.close()
    ids = [r["Planner row ID"] for r in rows]
    assert len(set(ids)) == 135 and all(ids)
    for ex, row in zip(examples, rows, strict=True):
        assert row["Resource name"].startswith("Example · ")
        assert row["USD per unit"] is None and row["Rate source"] is None
        assert row["Usage basis"] == "each"
        for key, field in (
            ("service", "Service"),
            ("sku", "SKU"),
            ("unit", "Billing unit"),
            ("region", "Region"),
            ("usage", "Monthly usage"),
            ("quantity", "Quantity"),
            ("scope", "Pricing group"),
        ):
            assert row[field] == ex.get(key), (row["Service"], field)
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]
    assert pg.inner_text("#monthly") == "—"
    for row, ex, identity in zip(saved["rows"], examples, ids, strict=True):
        assert row["rate"] is None and row["source"] == "missing"
        assert row["id"] == identity and ex.items() <= row.items(), ex["service"]
    upload(pg, "reordered.xlsx", _reversed_inventory(data, 135), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "135"
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"] == saved
    pg.close()
    print(
        "135 individual examples, combined mobile selection and reversed editable Excel passed."
    )


def _rows_without_examples(pg, download):
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")), read_only=True)
    table = book["Inventory"].iter_rows(min_row=5, values_only=True)
    fields = next(table)
    rows = [dict(zip(fields, row, strict=True)) for row in table]
    book.close()
    assert len(rows) == 3
    assert all(not r["Resource name"].startswith("Example · ") for r in rows)
    return rows
