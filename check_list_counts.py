"""Keep original inventory counts separate from confirmed billing quantities."""

import csv
from io import StringIO

from check_reviews import _csv, _rows, _xlsx

CASSANDRA = "Managed Instance for Apache Cassandra"
SIZE = 9994
LINES = [
    f"{3 if i % 2 == 0 else 6} {CASSANDRA} | eastus | D2s v4 | node-hour"
    for i in range(SIZE)
] + [
    f"9 {CASSANDRA} | westus | D2s v4 | node-hour",
    f"12 {CASSANDRA} | eastus | D4s v4 | node-hour",
    "2 DocumentDB | eastus | M30 | node-hour",
    "4 DocumentDB | eastus | M200 | node-hour",
    f"15 {CASSANDRA} | eastus | D2s v4 | node-hour | | Separate group",
    f"18 {CASSANDRA} | eastus | D2s v4 | node-hour | 00000000-0000-4000-8000-000000000001",
]
ORIGINAL = "\n".join(LINES)


def _find(pg, index):
    pg.fill("#list-search", f"#{index + 1}")
    assert pg.locator(".match-line").count() == 1
    pg.press("#list-search", "Enter")
    assert pg.evaluate("document.activeElement.dataset.index") == str(index)


def _confirm(pg, index):
    pg.press(f'[data-count-line="{index}"]', "Enter")
    count = LINES[index].split()[0]
    assert pg.inner_text("#list-count-preview") == f"1 line · Billing count {count}"
    assert not pg.is_checked("#list-count-all")
    pg.press("#list-count-all", "Space")
    preview = pg.inner_text("#list-count-preview")
    # 4,997 lines of three nodes plus 4,997 lines of six nodes.
    assert "9,994" in preview and "44,973" in preview, preview
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.press("#list-count-apply", "Enter")
    assert pg.input_value("#pasted") == ORIGINAL
    assert pg.evaluate("document.activeElement.dataset.usageLine") == str(index)


def _usage(pg, index):
    pg.press(f'[data-usage-line="{index}"]', "Enter")
    pg.fill("#list-usage-value", "720")
    pg.select_option("#list-usage-basis", "each")
    pg.check("#list-usage-all")
    preview = pg.inner_text("#list-usage-preview")
    assert "44,973" in preview and "32,380,560" in preview, preview
    pg.press("#list-usage-apply", "Enter")


def _workbook(pg, download):
    assert pg.input_value("#pasted") == ORIGINAL
    data = download(pg, "#list-excel")
    inventory, review = _xlsx(data, "Inventory"), _xlsx(data, "Review")
    assert len(inventory) == len(review) == 10_000
    ids = [r["Planner row ID"] for r in inventory]
    assert all(ids) and len(set(ids)) == 10_000
    for i, (item, source) in enumerate(zip(inventory, review, strict=True)):
        assert source["Original"] == LINES[i] and source["Source line"] == i + 1
        assert source["Planner row ID"] == ids[i]
        count = int(LINES[i].split()[0])
        # One cleared line and all six controls still need a decision.
        confirmed = i < SIZE - 1
        assert item["Quantity"] == (count if confirmed else None)
        assert item["Monthly usage"] == (720 if confirmed else None)
        assert item["Billing unit"] == "node-hour" and item["USD per unit"] is None
        assert item["SKU"] == LINES[i].split("|")[2].strip()
        assert item["Region"] == LINES[i].split("|")[1].strip()
    assert sum(row["Quantity"] or 0 for row in inventory) == 44_967
    return data, inventory


def _return_csv(pg, upload, download, submit, saved):
    # The return worksheet has no origin column. PlanLoader restores the
    # source line from the saved plan by ID after merging numeric changes.
    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    records = _csv(download(pg, "#submit"))
    expected = list(saved)
    for i, (row, record) in enumerate(zip(saved, records, strict=True)):
        assert row["origin"] == f"List line {i + 1}"
        assert record["Planner row ID"] == row["id"]
    # One team confirms six Cassandra nodes. Another reports four billed
    # DocumentDB nodes across two source shards, including their standbys.
    for i, count, hours in [(SIZE - 1, 6, 720), (SIZE + 2, 4, 540)]:
        records[i]["Quantity"] = str(count)
        records[i]["Monthly usage"] = str(hours)
        expected[i] = dict(saved[i], quantity=count, usage=hours)
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=records[0].keys())
    writer.writeheader()
    writer.writerows(reversed(records))
    for group, count in [("updates", "2"), ("unchanged", "10,000")]:
        upload(pg, "confirmed.csv", output.getvalue().encode(), "#import")
        pg.wait_for_selector("#return-list", timeout=45_000)
        assert pg.inner_text(f'[data-group="{group}"] strong') == count
        submit(pg)
        assert _rows(pg, download) == expected


def run_list_counts(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    pg.locator("#pasted").evaluate(
        """(field, lines) => {
          const data = new DataTransfer();
          data.setData("text/plain", lines);
          field.dispatchEvent(new ClipboardEvent("paste", {clipboardData:data, cancelable:true}));
        }""",
        ORIGINAL,
    )
    _find(pg, SIZE - 1)
    assert pg.is_hidden(f'[data-usage-line="{SIZE - 1}"]')
    _confirm(pg, SIZE - 1)
    _usage(pg, SIZE - 1)
    _find(pg, 0)
    assert pg.is_visible('[data-clear-usage="0"]')
    pg.press('[data-undo-count="0"]', "Enter")
    assert pg.is_visible('[data-count-line="0"]')
    assert pg.is_hidden('[data-usage-line="0"]')

    # A new confirmation must not resurrect the previous usage, even on
    # other pages. The preview should show all 44,973 units as unanswered.
    _confirm(pg, 0)
    _usage(pg, 0)
    _find(pg, SIZE - 1)
    pg.press(f'[data-clear-count="{SIZE - 1}"]', "Enter")
    assert pg.is_visible(f'[data-count-line="{SIZE - 1}"]')
    assert pg.is_hidden(f'[data-clear-usage="{SIZE - 1}"]')
    _find(pg, SIZE + 2)
    assert pg.is_visible(f'[data-count-line="{SIZE + 2}"]')
    # Opening a single related guide for review, then cancelling, must
    # leave its original source count visible and billing quantity blank.
    pg.press(f'[data-count-line="{SIZE + 2}"]', "Enter")
    assert pg.inner_text("#list-count-preview") == "1 line · Billing count 2"
    assert pg.is_hidden("#list-count-all")
    pg.press("#list-count-apply", "Escape")
    assert pg.is_hidden("#list-count-picker") and pg.is_visible("#modal")
    sheet, inventory = _workbook(pg, download)
    submit(pg)
    saved = _rows(pg, download)
    assert len(saved) == 10_000
    for row, source in zip(saved, inventory, strict=True):
        assert row["id"] == source["Planner row ID"]
        assert row["quantity"] == source["Quantity"]
        assert row["usage"] == source["Monthly usage"] and row["rate"] is None
    upload(pg, "counts.xlsx", sheet, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == saved
    _return_csv(pg, upload, download, submit, saved)
    pg.close()
    print(
        "Mixed billing counts, undo and 10,000 source labels across Excel and sorted CSV returns passed."
    )
