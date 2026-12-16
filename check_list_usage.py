"""Exercise per-resource and combined readings while building a mobile inventory."""

import csv
import json
from io import StringIO

from check_reviews import _csv, _xlsx

VM = "4 VMs | eastus | Standard_D2s_v5 | hour"
LINES = [VM] * 13 + [
    "4 VMs | westus | Standard_D2s_v5 | hour",
    "4 VMs | eastus | Standard_D4s_v5 | hour",
    "4 VMs | eastus | Standard_D2s_v5 | VM-day",
    VM + " | | Another group",
    VM + " | 00000000-0000-4000-8000-000000000001",
]
ORIGINAL = "\n".join(LINES)


def _sheet(pg, download):
    assert pg.input_value("#pasted") == ORIGINAL
    data = download(pg, "#list-excel")
    rows, review = _xlsx(data, "Inventory"), _xlsx(data, "Review")
    assert len(rows) == len(review) == len(LINES)
    assert len({r["Planner row ID"] for r in rows}) == len(LINES)
    for i, (row, source) in enumerate(zip(rows, review, strict=True)):
        assert source["Planner row ID"] == row["Planner row ID"]
        assert source["Source line"] == i + 1 and source["Original"] == LINES[i]
        assert row["Quantity"] == 4 and row["USD per unit"] is None
    return data, rows


def _set(pg, index, value, basis, gross, *, across_pages=False):
    pg.click(f'[data-usage-line="{index}"]')
    assert pg.input_value("#list-usage-basis") == ""
    assert not pg.is_checked("#list-usage-all")
    pg.fill("#list-usage-value", value)
    assert pg.is_disabled("#list-usage-apply")
    pg.select_option("#list-usage-basis", basis)
    if across_pages:
        pg.check("#list-usage-all")
    preview = pg.inner_text("#list-usage-preview")
    assert gross in preview, preview
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#list-usage-apply")
    assert pg.input_value("#pasted") == ORIGINAL


def _paste(pg, download, submit):
    pg.click("#paste")
    pg.fill("#pasted", ORIGINAL)
    _, blank = _sheet(pg, download)
    assert all(r["Monthly usage"] is None and r["Usage basis"] == "each" for r in blank)
    _set(pg, 0, "176.125", "each", "9,158.5", across_pages=True)
    _, assigned = _sheet(pg, download)
    expected = [
        {**r, "Monthly usage": 176.125} if i < 13 else r for i, r in enumerate(blank)
    ]
    assert assigned == expected
    pg.click("#match-next")
    pg.click('[data-clear-usage="12"]')
    _, partial = _sheet(pg, download)
    assert partial == expected[:12] + blank[12:]
    pg.click("#match-prev")
    pg.click('[data-undo-usage="0"]')
    assert _sheet(pg, download)[1] == blank

    # The first line is already answered. Apply the combined reading to
    # the twelve remaining matching lines, including one on the next page.
    _set(pg, 0, "176.125", "each", "704.5")
    _set(pg, 1, "704.25", "combined", "8,451", across_pages=True)
    sheet, rows = _sheet(pg, download)
    assert (
        rows
        == [expected[0]]
        + [
            {**r, "Monthly usage": 704.25, "Usage basis": "combined"}
            for r in blank[1:13]
        ]
        + blank[13:]
    )
    pg.click('[data-clear-usage="0"]')
    assert _sheet(pg, download)[1] == [blank[0], *rows[1:]]
    _set(pg, 0, "176.125", "each", "704.5")
    assert pg.input_value("#pasted") == ORIGINAL
    submit(pg)
    return sheet, rows


def _search(new, download, submit):
    pg = new(390)
    pg.click("#paste")
    lines = [
        f"{2 if i % 2 else 4} VMs | eastus | Standard_D2s_v5 | hour"
        for i in range(10_000)
    ]
    original = "\n".join(lines)
    pg.locator("#pasted").evaluate(
        """(input, value) => {
        const clip = new DataTransfer();
        clip.setData("text/plain", value);
        input.dispatchEvent(new ClipboardEvent("paste", {clipboardData:clip, cancelable:true}));
    }""",
        original,
    )
    assert pg.inner_text("#list-ready").startswith("0 of 10,000")
    pg.select_option("#list-step", "usage")
    assert "10,000 matches" in pg.inner_text("#list-hits")
    pg.fill("#list-search", "#10001")
    assert "No matching" in pg.inner_text("#list-hits")
    assert pg.locator(".match-line").count() == 0 and pg.is_enabled("#list-excel")
    pg.fill("#list-search", "virtual eastus #10000 D2s")
    assert "1 match." in pg.inner_text("#list-hits") and "full list" in pg.inner_text(
        "#list-hits"
    )
    pg.press("#list-search", "Enter")
    assert pg.evaluate("document.activeElement.dataset.index") == "9999"
    pg.click('[data-usage-line="9999"]')
    pg.select_option("#list-usage-basis", "each")
    pg.check("#list-usage-all")
    for invalid in ("-1", "0.0000001", "1000000001", ""):
        pg.fill("#list-usage-value", invalid)
        assert pg.is_disabled("#list-usage-apply")
    pg.fill("#list-usage-value", "0.000001")
    assert "0.03 hours" in pg.inner_text("#list-usage-preview")
    pg.fill("#list-usage-value", "176.125")
    assert "5,283,750 hours" in pg.inner_text("#list-usage-preview")
    pg.click("#list-usage-apply")
    assert "10,000" in pg.inner_text("#list-offer-note")
    assert pg.inner_text("#list-ready").startswith("10,000 of 10,000")
    assert pg.locator(".match-line").count() == 0
    assert "No matching" in pg.inner_text("#list-hits")
    pg.select_option("#list-step", "ready")
    assert pg.input_value("#pasted") == original
    pg.fill("#list-search", "#1000")
    assert pg.locator(".match-line").count() == 1
    assert pg.is_visible('[data-clear-usage="999"]')
    pg.fill("#list-search", "")
    assert "1–12 of 10,000" in pg.inner_text("#match-range")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len({r["id"] for r in rows}) == len(rows) == 10_000
    assert all(
        r["quantity"] == (2 if i % 2 else 4) and r["usage"] == 176.125
        for i, r in enumerate(rows)
    )
    pg.close()


def _filter_steps(new, download):
    pg = new(390)
    pg.click("#paste")
    lines = [
        VM, "1 VMs | | Standard_D2s_v5", "3 Site Recovery | Global",
        "2 DNS Security Policy | Zone 3 | Queries with rules configured",
        "2 VMs | usgovvirginia | Standard_D2s_v5", "1 Custom Item",
    ]
    pg.fill("#pasted", "\n".join(lines))

    def check(mode, expected):
        pg.select_option("#list-step", mode)
        assert pg.locator("#match-list [data-index]").evaluate_all(
            "els=>els.map(e=>Number(e.dataset.index))"
        ) == expected
        assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")

    check("count", [2])
    check("region", [1])
    pg.fill("#list-region", "East US")
    check("region", [])
    check("pricing", [2, 4])
    assert "authorized USD quote" in pg.inner_text("#match-list")
    pg.check("#unmatched")
    assert pg.input_value("#list-step") == "all"
    pg.select_option('[data-index="5"]', "Custom meter")
    check("unit", [5])
    check("usage", [0, 1, 2, 3, 4, 5])
    pg.click('[data-usage-line="3"]')
    pg.fill("#list-usage-value", "2.5")
    pg.select_option("#list-usage-basis", "combined")
    pg.click("#list-usage-apply")
    check("ready", [3])
    assert pg.inner_text("#list-ready").startswith("1 of 6")
    data = download(pg, "#list-excel")
    rows = _xlsx(data, "Inventory")
    assert len(rows) == len(lines) and rows[3]["Monthly usage"] == 2.5
    assert rows[3]["Usage basis"] == "combined" and rows[3]["Region"] == "Zone 3"
    assert rows[1]["Region"] == "eastus" and rows[4]["Region"] == "usgovvirginia"
    assert [r["Original"] for r in _xlsx(data, "Review")] == lines
    pg.close()


def run_list_usage(new, upload, download, submit):
    _filter_steps(new, download)
    _search(new, download, submit)
    pg = new(390)
    sheet, rows = _paste(pg, download, submit)
    saved = download(pg, "#save")
    draft = json.loads(saved)["project"]["rows"]
    for row, record in zip(draft, rows, strict=True):
        assert row["id"] == record["Planner row ID"]
        assert row["usage"] == record["Monthly usage"]
        assert row.get("usageBasis", "each") == record["Usage basis"]
        assert row["quantity"] == 4 and row["rate"] is None
    pg.close()

    pg = new(390)
    upload(pg, "usage.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    upload(pg, "usage.xlsx", sheet, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == str(len(LINES))
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == draft

    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    records = _csv(download(pg, "#submit"))
    for record, row in zip(records, draft, strict=True):
        assert record["Planner row ID"] == row["id"]
        assert record["Usage basis"] == row.get("usageBasis", "each")
        if row["usage"] is not None:
            assert float(record["Monthly usage"]) == row["usage"]
            record["USD per unit"] = "1"
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=records[0].keys())
    writer.writeheader()
    writer.writerows(reversed(records))
    upload(pg, "priced.csv", output.getvalue().encode(), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "13"
    submit(pg)
    # 4 × 176.125 + 12 × 704.25 hours. The control rows remain unpriced.
    assert pg.inner_text("#monthly") == "$9,155.50"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    priced = json.loads(download(pg, "#save"))["project"]["rows"]
    assert priced == [dict(r, rate=1, source="manual") for r in draft[:13]] + draft[13:]
    pg.close()
    print("Pasted usage, cross-page scope, batch undo and sorted rate returns passed.")
