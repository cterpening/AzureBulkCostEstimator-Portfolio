"""Verify one related charge covered by several fictional inventory rows."""

import json
from io import BytesIO

import openpyxl

from check_reviews import _counts, _csv, _rows, _xlsx

LINKS = ["disk-01", "disk-07", "disk-08"]


def _review(pg, query, action, *, all_reviews=False):
    pg.click("#review-charges")
    if all_reviews:
        pg.select_option("#review-filter", "all")
    pg.select_option("#review-service", "Virtual Machines")
    pg.fill("#review-search", query)
    assert pg.inner_text("#review-label") == "Managed disks"
    pg.select_option("#review-action", action)


def _choose_rows(pg, submit):
    _review(pg, "vm-a managed disks", "split")
    assert pg.inner_text("#split-range") == "1–6 of 8"
    pg.check('#split-list [value="disk-01"]')
    assert pg.is_disabled("#split-confirm") and pg.is_disabled("#submit")
    pg.click("#split-next")
    assert pg.inner_text("#split-range") == "7–8 of 8"
    assert "1 outside this page" in pg.inner_text("#split-count")
    pg.check('#split-list [value="disk-07"]')
    pg.click("#split-prev")
    assert pg.is_checked('#split-list [value="disk-01"]')
    pg.click("#split-clear")
    assert pg.inner_text("#split-count") == "0 selected"
    assert pg.is_disabled("#split-review") and pg.is_disabled("#split-confirm")

    pg.fill("#split-search", "archive West US P20")
    assert pg.inner_text("#split-range") == "1–1 of 1"
    pg.check('#split-list [value="disk-08"]')
    for key in ("disk-07", "disk-01"):
        pg.fill("#split-search", key)
        pg.check(f'#split-list [value="{key}"]')
    assert pg.inner_text("#split-count") == "3 selected · 2 outside this page"
    assert pg.is_disabled("#submit")
    pg.click("#split-review")
    assert sorted(pg.locator("#split-list input:checked").evaluate_all(
        "boxes=>boxes.map(box=>box.value)"
    )) == LINKS
    pg.check("#split-confirm")
    assert pg.inner_text("#submit") == "Link 3 rows"
    pg.click('#split-list [value="disk-01"]')
    assert pg.is_disabled("#submit") and not pg.is_checked("#split-confirm")
    pg.click("#split-review")
    assert pg.input_value("#split-search") == "disk-01"
    pg.check('#split-list [value="disk-01"]')
    pg.check("#split-confirm")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert "Linked 3 existing rows" in pg.inner_text("#review-saved")
    pg.click("#cancel")


def _reports(pg, download):
    pg.click("#export")
    pg.select_option("#format", "csv")
    report = _csv(download(pg, "#submit"))
    assert len(report) == 11 and report[-1]["LinkedRelated"] == "2"
    owner = next(row for row in report if row["ID"] == "vm-a")
    assert owner["LinkedRelated"] == "1" and ", ".join(LINKS) in owner["RelatedDetails"]
    pg.click("#export")
    pg.select_option("#format", "excel")
    records = _xlsx(download(pg, "#submit"), "Related charges")
    linked = {row["Planner row ID"]: row["Linked row ID"] for row in records if row["State"] == "Linked"}
    assert linked == {"vm-a": ", ".join(LINKS), "vm-b": "disk-01"}


def _reordered(pg, download):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    data = list(sheet.iter_rows(min_row=6))
    owner = next(row for row in data if row[headers.index("Planner row ID")].value == "vm-a")
    cell = owner[headers.index("Related decisions")]
    checks = json.loads(cell.value)
    assert [item["link"] for item in checks[0]["links"]] == LINKS
    checks[0]["links"].reverse()
    cell.value = json.dumps(checks)
    for i in range(len(data) // 2):
        for left, right in zip(data[i], data[-1 - i], strict=True):
            left.value, right.value = right.value, left.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    return edited.getvalue()


def _reopen(pg, submit, expected):
    pg.click('#lines tr[data-id="disk-07"] button[data-do="edit"]')
    pg.fill("#quantity", "2")
    submit(pg)
    assert _counts(pg) == (expected[0] + 1, 1, 0)
    _review(pg, "disk-07", "split")
    assert "changed" in pg.inner_text("#review-current")
    assert all(key in pg.inner_text("#review-reference") for key in LINKS)
    assert "vm-b" in pg.inner_text("#review-reference")
    assert pg.inner_text("#split-count").startswith("3 selected") and pg.is_disabled("#submit")
    pg.click("#split-review")
    assert "quantity 2" in pg.inner_text("#split-list")
    assert "shared usage" in pg.inner_text("#split-list")
    pg.check("#split-confirm")
    submit(pg)
    pg.click("#cancel")
    assert _counts(pg) == expected and pg.inner_text("#monthly") == "$38.00"

    pg.click('#lines tr[data-id="disk-08"] button[data-do="remove"]')
    submit(pg)
    _review(pg, "disk-08", "split")
    assert "disk-08 · unavailable" in pg.inner_text("#review-reference")
    assert pg.inner_text("#split-count").startswith("2 selected") and pg.is_disabled("#submit")
    pg.select_option("#review-action", "reset")
    submit(pg)
    pg.click("#cancel")
    assert pg.inner_text("#count") == "9" and _counts(pg)[1] == 1


def _full(new, submit):
    pg = new(390)
    pg.evaluate("""() => {
      const vm={id:'host', name:'Synthetic host', service:'Virtual Machines', unit:'hour',
        quantity:1, usage:1, rate:1, included:0, source:'manual', region:'eastus', sku:'Test'};
      const rows=Array.from({length:9999},(_,index)=>({...vm, id:'usage-'+index,
        name:'Transfer '+index, service:'Bandwidth', unit:'GB'}));
      PlannerUI.setPlan({name:'Large inventory',budget:null,rows:[vm,...rows]});
    }""")
    assert pg.inner_text("#monthly") == "$10,000.00"
    pg.click("#review-charges")
    pg.fill("#review-search", "Outbound bandwidth")
    pg.select_option("#review-action", "split")
    assert pg.inner_text("#split-range") == "1–6 of 9,999"
    assert pg.locator("#split-list input").count() == 6
    pg.check('#split-list [value="usage-0"]')
    pg.fill("#split-search", "usage-9998")
    pg.check('#split-list [value="usage-9998"]')
    pg.click("#split-review")
    assert pg.inner_text("#split-count") == "2 selected"
    pg.check("#split-confirm")
    submit(pg)
    pg.click("#cancel")
    assert pg.inner_text("#count") == "10,000" and pg.inner_text("#monthly") == "$10,000.00"
    assert pg.evaluate("""() => {
      const rows=PlannerUI.current().rows;
      return rows.every(({id},i)=>id===(i?'usage-'+(i-1):'host')) &&
        PlanReview.linkIds(rows[0].checks[0]).join(',')==='usage-0,usage-9998';
    }""")
    assert "· 1 linked ·" in pg.inner_text("#coverage-summary")
    pg.close()


def run_split_links(new, upload, download, submit):
    pg = new(390)
    source = (
        "Resource name,Service,Quantity,Usage each,Billing unit,Region,SKU,Included units,USD per unit,Rate source,Planner row ID\n"
        "First,Virtual Machines,1,100,hour,eastus,B2,0,0.1,manual,vm-a\n"
        "Second,Virtual Machines,1,100,hour,eastus,B2,0,0.1,manual,vm-b\n"
        + "".join(f"Data {i},Managed Disks,1,1,disk-month,eastus,P10,0,2,manual,disk-{i:02d}\n" for i in range(1, 8))
        + "Archive,Managed Disks,1,1,disk-month,westus,P20,0,2,manual,disk-08\n"
    )
    upload(pg, "example.csv", source.encode())
    pg.wait_for_selector("#return-list")
    submit(pg)
    initial = _counts(pg)[0]
    assert pg.inner_text("#monthly") == "$36.00"
    _choose_rows(pg, submit)
    assert _counts(pg) == (initial - 1, 1, 0)
    _review(pg, "vm-b managed disks", "link")
    pg.select_option("#review-target", "disk-01")
    assert "vm-a" in pg.inner_text("#review-selected") and "shared usage" in pg.inner_text("#review-selected")
    submit(pg)
    pg.click("#cancel")
    expected = (initial - 2, 2, 0)
    assert _counts(pg) == expected and pg.inner_text("#monthly") == "$36.00"
    _review(pg, "disk-07", "split", all_reviews=True)
    assert pg.is_disabled("#split-confirm") and "already linked" in pg.inner_text("#split-warning")
    assert "vm-b" in pg.inner_text("#review-reference")
    pg.click("#cancel")
    saved = download(pg, "#save")
    rows = json.loads(saved)["project"]["rows"]
    assert len(rows) == 10
    pg.close()

    pg = new(390)
    upload(pg, "split.json", saved, "#open")
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert _counts(pg) == expected and _rows(pg, download) == rows
    _reports(pg, download)
    workbook = _reordered(pg, download)
    for _ in range(2):
        upload(pg, "split.xlsx", workbook, "#import")
        pg.wait_for_selector("#return-list")
        assert not pg.locator("[data-choice]").count()
        submit(pg)
        assert _counts(pg) == expected and _rows(pg, download) == rows
    pg.close()

    # A new plan must restore all links even with the targets above the owners.
    pg = new(390)
    upload(pg, "split.xlsx", workbook)
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert _counts(pg) == expected and pg.inner_text("#monthly") == "$36.00"
    assert [row["id"] for row in _rows(pg, download)] == [row["id"] for row in reversed(rows)]
    _reopen(pg, submit, expected)
    pg.close()
    _full(new, submit)
    print("Split and shared charges, reviewed quantities, saved plans, reordered Excel and reports passed.")
