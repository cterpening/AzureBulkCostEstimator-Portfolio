"""Offline spreadsheet-style edits on phones and full inventories."""

import json


def _cell(row, field):
    return f'[data-grid-row="{row}"][data-grid-field="{field}"]'


def _paste(pg, row, field, content):
    target = _cell(row, field)
    pg.focus(target)
    pg.locator(target).evaluate(
        """(cell, content) => {
      const data = new DataTransfer();
      data.setData('text/plain',content);
      cell.dispatchEvent(new ClipboardEvent('paste',{
        bubbles:true,cancelable:true,clipboardData:data
      }));
    }""",
        content,
    )


def run_grid(new, upload, download, submit):
    pg = new()
    pg.evaluate("""() => {
      const rows=Array.from({length:51},(_,i)=>({
        name:(i%2?'Other ':'Project ')+String(51-i).padStart(2,'0'),
        id:'sample-'+i, unit:'GB', quantity:1, usage:null, included:0,
        source:'missing', rate:null, service:'Custom meter', region:'eastus',sku:'Fictional'
      }));
      PlannerUI.setPlan({name:'Table demo',budget:null,rows});
    }""")
    pg.fill("#search", "Project")
    pg.click('[data-sort="name"]')
    pg.set_viewport_size({"width": 390, "height": 900})
    pg.click("#grid-edit")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    assert pg.inner_text("#grid-range") == "1–20 of 26"
    _paste(pg, 0, "quantity", "2\t4\t0.25\n2\t=1+1\t0.25")
    assert "Row 2" in pg.inner_text("#error")
    assert pg.input_value(_cell(0, "quantity")) == "1"
    assert pg.is_disabled("#submit")
    _paste(pg, 0, "quantity", "2\t4\t0.25\n3\t0\t0.12")
    assert pg.input_value(_cell(0, "usage")) == "4"
    pg.focus(_cell(1, "usage"))
    assert pg.input_value("#grid-column") == "usage"
    assert pg.inner_text("#grid-focus") == "Row 2"
    pg.focus(_cell(0, "usage"))
    pg.check("#grid-blanks")
    pg.click("#grid-fill")
    assert pg.input_value(_cell(1, "usage")) == "0"
    pg.click("#grid-next")
    assert pg.input_value(_cell(25, "usage")) == "4"
    pg.click("#grid-undo")
    assert pg.input_value(_cell(25, "usage")) == ""
    pg.fill("#grid-jump", "1")
    pg.click("#grid-go")
    pg.click("#grid-fill")
    submit(pg)
    assert pg.is_visible("#grid-preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    assert "sample-50" in pg.inner_text("#grid-updates")
    assert pg.is_disabled("#submit")
    pg.click("#grid-back")
    pg.click("#cancel")
    before = json.loads(download(pg, "#save"))["project"]["rows"]
    assert all(r["usage"] is None for r in before)
    pg.click("#grid-edit")
    pg.fill(_cell(0, "usage"), "5")
    pg.fill("#grid-through", "25")
    pg.click("#grid-fill")
    submit(pg)
    pg.check("#grid-confirm")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["id"] for r in rows] == [r["id"] for r in before]
    for i, row in enumerate(rows):
        assert row["usage"] == (5 if i and i % 2 == 0 else None)
    pg.close()

    pg = new()
    pg.evaluate("""() => {
      const rows=Array.from({length:10000},(_,i)=>({
        id:'editable-'+i, name:'Demo '+i, service:'Custom meter', unit:'GB',region:'eastus',
        sku:'Fictional', quantity:1, usage:null, included:0, source:'missing', rate:null
      }));
      PlannerUI.setPlan({name:'Large grid',budget:null,rows});
    }""")
    pg.click("#grid-edit")
    _paste(
        pg, 0, "quantity", "\r\n".join(f"2\t{i % 3 + 1}\t0.25" for i in range(10000))
    )
    assert "10,000 rows edited" in pg.inner_text("#grid-status")
    pg.select_option("#grid-column", "month")
    pg.fill(_cell(0, "month"), "2027-04")
    pg.click("#grid-fill")
    pg.fill("#grid-jump", "10000")
    pg.click("#grid-go")
    assert pg.input_value(_cell(9999, "month")) == "2027-04"
    assert pg.input_value(_cell(9999, "usage")) == "1"
    submit(pg)
    assert "10,000 manual" in pg.inner_text("#grid-warnings")
    assert "$9,999.50" in pg.inner_text("#grid-preview")
    pg.check("#grid-confirm")
    submit(pg)
    assert pg.inner_text("#monthly") == "$9,999.50"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == 10000
    for i, row in enumerate(saved):
        assert row["id"] == "editable-" + str(i)
        assert row["month"] == "2027-04"
        assert row["quantity"] == 2 and row["usage"] == i % 3 + 1
        assert row["rate"] == 0.25 and row["source"] == "manual" and row["checkedAt"]
    pg.close()
    print(
        "Table edits kept filtered order, blanks and IDs. 10,000 pasted rows reconciled to $9,999.50."
    )
