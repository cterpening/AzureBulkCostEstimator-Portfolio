"""Select compatible retail offers while building an unpriced inventory."""

import json

from check_reviews import _xlsx

SINGLE = "Manual throughput, single write region"
MULTIPLE = "Manual throughput, multiple write regions"
METER = "00000000-0000-4000-8000-000000000001"
LINES = ["Cosmos DB | eastus"] * 13 + [
    "Cosmos DB | westus",
    f"Cosmos DB | eastus | {MULTIPLE}",
    "Cosmos DB | usgovvirginia",
    "Cosmos DB | eastus | | million RUs",
    "Cosmos DB | eastus | | Custom billed unit",
    f"Cosmos DB | eastus | | 100 RU/s-hour | {METER}",
    "Cosmos DB | eastus | | 100 RU/s-hour | | Separate account",
]
FIRST = '#match-list button[data-offer-line="0"]'


def _workbook(pg, download):
    data = download(pg, "#list-excel")
    rows = _xlsx(data, "Inventory")
    review = _xlsx(data, "Review")
    assert len(rows) == len(review) == len(LINES)
    assert len({row["Planner row ID"] for row in rows}) == len(LINES)
    for number, (row, source) in enumerate(zip(rows, review, strict=True), start=1):
        assert row["Planner row ID"] and row["Planner row ID"] == source["Planner row ID"]
        assert (source["Source line"], source["Original"]) == (number, LINES[number - 1])
        assert row["Service"] == "Cosmos DB"
        assert row["USD per unit"] is None and row["Monthly usage"] is None
    return data, rows


def _mobile(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    pasted = "\n".join(LINES)
    pg.fill("#pasted", pasted)
    _, before = _workbook(pg, download)
    assert all(row["SKU"] == (MULTIPLE if i == 14 else None) for i, row in enumerate(before))
    assert before[16]["Billing unit"] == "million RUs"
    assert before[18]["Retail meter ID"] == METER
    assert before[19]["Pricing group"] == "Separate account"
    pg.press(FIRST, "Enter")
    assert pg.is_visible("#list-offer-picker")
    assert pg.is_visible("#list-offer-all") and not pg.is_checked("#list-offer-all")
    values = pg.locator("#list-offer option").evaluate_all("opts=>opts.map(o=>o.value)")
    assert SINGLE in values and MULTIPLE in values
    assert "Serverless" not in values and "Transactional storage" not in values
    pg.select_option("#list-offer", MULTIPLE)
    pg.check("#list-offer-all")
    pg.fill("#list-offer-search", "no matched sku")
    assert pg.is_disabled("#list-offer-apply") and not pg.is_checked("#list-offer-all")
    pg.fill("#list-offer-search", "single write")
    assert pg.input_value("#list-offer") == "" and pg.is_disabled("#list-offer-apply")
    pg.press("#list-offer-search", "Enter")
    assert pg.evaluate("document.activeElement.id") == "list-offer"
    pg.select_option("#list-offer", SINGLE)
    pg.check("#list-offer-all")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.press("#list-offer-apply", "Enter")
    assert pg.input_value("#pasted") == pasted and pg.is_visible("#modal")
    _, assigned = _workbook(pg, download)
    assert assigned == [dict(row, SKU=SINGLE) if i < 13 else row for i, row in enumerate(before)]

    pg.click("#match-next")
    assert pg.is_visible('#match-list button[data-clear-offer="12"]')
    assert pg.is_visible('#match-list button[data-offer-line="13"]')
    for index in (14, 15, 17, 18):
        assert not pg.locator(f'#match-list button[data-offer-line="{index}"]').count()
    pg.click('#match-list button[data-offer-line="13"]')
    assert pg.is_hidden("#list-offer-all")
    pg.press("#list-offer-search", "Escape")
    assert pg.is_hidden("#list-offer-picker") and pg.is_visible("#modal")
    pg.click('#match-list button[data-clear-offer="12"]')
    assert pg.input_value("#pasted") == pasted
    sheet, final = _workbook(pg, download)
    assert final == [dict(row, SKU=SINGLE) if i < 12 else row for i, row in enumerate(before)]
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    for row, original in zip(saved, final, strict=True):
        assert row["id"] == original["Planner row ID"]
        assert row["sku"] == (original["SKU"] or "")
        assert row["region"] == original["Region"] and row["unit"] == original["Billing unit"]
        assert row["rate"] is None and row["source"] == "missing"

    upload(pg, "offers.xlsx", sheet, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == str(len(LINES))
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == saved
    pg.close()


def _full_inventory(new, download, submit):
    pg = new()
    pg.click("#paste")
    pg.locator("#pasted").evaluate(
        """(input, value) => {
            const clip = new DataTransfer();
            clip.setData("text/plain", value);
            input.dispatchEvent(new ClipboardEvent("paste", {clipboardData:clip, cancelable:true}));
        }""",
        "Cosmos DB\n" * 10_000,
    )
    assert "10,000" in pg.inner_text("#match-count") and not pg.locator(FIRST).count()
    pg.fill("#list-region", "East US")
    pg.click(FIRST)
    pg.select_option("#list-offer", MULTIPLE)
    pg.check("#list-offer-all")
    pg.click("#list-offer-apply")
    undo = pg.locator('[data-undo-batch="0"]')
    assert "10,000" in undo.inner_text()
    undo.click()
    assert pg.is_visible(FIRST) and not pg.locator("[data-clear-offer]").count()
    pg.click(FIRST)
    pg.select_option("#list-offer", MULTIPLE)
    pg.click("#list-offer-apply")
    pg.fill("#list-region", "West US")
    assert pg.is_visible(FIRST) and "Region changed" in pg.inner_text("#list-offer-note")
    pg.fill("#list-region", "East US")
    pg.click(FIRST)
    pg.select_option("#list-offer", SINGLE)
    pg.check("#list-offer-all")
    pg.click("#list-offer-apply")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == len({r["id"] for r in rows}) == 10_000
    assert all(
        r["service"] == "Cosmos DB" and r["region"] == "eastus" and r["sku"] == SINGLE
        and r["unit"] == "100 RU/s-hour" and r["rate"] is None and r["quantity"] is None
        for r in rows
    )
    pg.close()


def run_list_offers(new, upload, download, submit):
    _mobile(new, upload, download, submit)
    _full_inventory(new, download, submit)
    print("Paste offer selection, cross-page edits, Excel IDs and 10,000 default-region rows passed.")
