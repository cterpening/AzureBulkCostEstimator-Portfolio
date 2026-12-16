"""Mobile paste-to-Excel checks with fictional inputs and prices."""

import json
from io import BytesIO

import openpyxl

LINES = [
    "2 VMs | eastus | Example-VM",
    "2 managed disks",
    "3 Container Apps | westus | Example-Consumption",
    "Microsoft.Web/sites",
    "4 TestWidget | northcentralus | 0007 | widget-month",
    "5 Cosmos DB",
]

# Quantity, monthly usage per resource, fictional unit price and expected monthly USD.
ANSWERS = [
    (2, 10, 0.5, 10),
    (2, 1, 8, 16),
    (3, 100, 0.01, 3),
    (1, 200, 0.005, 1),  # Optional Container Apps memory
    (2, 10, 0.1, 2),
    (4, 1, 0.25, 1),
    (8, 10, 0.125, 10),  # Throughput blocks, independent of the five accounts
]


def _workbook_bytes(book):
    data = BytesIO()
    book.save(data)
    return data.getvalue()


def _check_draft(book, resolved):
    assert book.sheetnames == ["Inventory", "Guidance", "Review", "Retail offers", "Cost checks", "Regions"]
    assert book["Inventory"]["M5"].value == "Retail meter ID"
    assert "Managed Disks" in {cell.value for cell in book["Retail offers"]["B"]}
    sheet, review = book["Inventory"], book["Review"]
    assert sheet.max_row == review.max_row == 12
    assert list(sheet.iter_rows(min_row=6, min_col=3, max_col=7, values_only=True)) == [
        ("Virtual Machines", "eastus", "Example-VM", 2, "hour"),
        ("Managed Disks", None, None, 2, "disk-month"),
        ("Container Apps", "westus", "Example-Consumption", 3, "vCPU-second"),
        ("Container Apps", "westus", None, None, "GiB-second"),
        ("App Service", None, None, None, "instance-hour")
        if resolved
        else ("Microsoft.Web/sites", None, None, None, None),
        ("TestWidget", "northcentralus", "0007", 4, "widget-month"),
        ("Cosmos DB", None, None, None, "100 RU/s-hour"),
    ]
    ids = []
    for i, line in enumerate([1, 2, 3, 3, 4, 5, 6], start=6):
        assert all(sheet[f"{column}{i}"].value is None for column in "HJK")
        key = sheet[f"L{i}"].value
        assert key and review[f"C{i}"].value == key
        assert review[f"B{i}"].value == i and review[f"D{i}"].value == line
        assert review[f"E{i}"].value == LINES[line - 1]
        ids.append(key)
    assert len(set(ids)) == 7
    assert review["H9"].value == "Memory"
    assert review["F10"].value.lower() == "microsoft.web/sites"
    assert all(label in review["G10"].value for label in ("App Service", "Functions"))
    assert "100 RU/s" in review["I12"].value
    return ids


def run_sheet(new, upload, download, submit):
    for add_first in (False, True):
        pg = new(390)
        pg.click("#paste")
        pg.fill("#pasted", "\n".join(LINES))
        assert "1 unresolved" in pg.inner_text("#match-count")
        assert pg.is_disabled("#submit") and pg.is_enabled("#list-excel")
        assert "100 RU/s" in pg.inner_text("#match-list")
        if add_first:
            pg.select_option('[data-index="3"]', "App Service")
            assert pg.is_enabled("#submit")
        pg.click("#extras-summary")
        assert "overlap with Managed Disks" in pg.inner_text("#meter-options")
        pg.check('input[data-parent="Container Apps"][data-meter="0"]')
        assert "7 Excel rows" in pg.inner_text("#sheet-size")
        assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
        book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")))
        ids = _check_draft(book, add_first)
        sheet = book["Inventory"]
        if add_first:
            submit(pg)
            rows = json.loads(download(pg, "#save"))["project"]["rows"]
            assert [row["id"] for row in rows] == ids
            assert all(row["rate"] is None for row in rows)
        else:
            pg.click("#cancel")
            # Excel can resolve the ambiguous service. A price still needs a unit.
            sheet["J10"] = 0.1
            upload(pg, "missing-unit.xlsx", _workbook_bytes(book))
            pg.locator("#dialog-title", has_text="Check the returned sheet").wait_for()
            error = pg.inner_text("#body")
            assert "Row 10" in error and "unit" in error.lower(), error
            pg.click("#cancel")
            sheet["C10"], sheet["G10"] = "App Service", "instance-hour"

        for i, (count, usage, rate, _) in enumerate(ANSWERS, start=6):
            sheet[f"F{i}"], sheet[f"H{i}"], sheet[f"J{i}"] = count, usage, rate
        completed = _workbook_bytes(book)
        book.close()
        first_group = "updates" if add_first else "additions"
        for group in (first_group, "unchanged"):
            button = "#drop" if group == "additions" else "#import"
            upload(pg, "completed.xlsx", completed, button)
            pg.wait_for_selector("#return-list")
            for name in ("updates", "additions", "unchanged", "conflicts", "absent"):
                expected = len(ids) if name == group else 0
                assert pg.inner_text(f'[data-group="{name}"] strong') == str(expected), name
            submit(pg)
            assert pg.inner_text("#monthly") == "$43.00"
            assert pg.inner_text("#annual") == "$516.00 per year"
            assert pg.locator("#lines tr").count() == len(ids)
            for key, (_, _, _, amount) in zip(ids, ANSWERS):
                assert pg.inner_text(f'#lines tr[data-id="{key}"] b') == f"${amount:.2f}"
        pg.close()
    print(
        "Mobile Excel list, optional charges and repeat imports into blank and draft plans passed."
    )
