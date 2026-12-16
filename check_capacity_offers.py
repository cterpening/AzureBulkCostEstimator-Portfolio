"""Check dedicated capacity and its optional charges offline with fictional inputs."""

import json
from io import BytesIO

import openpyxl

APIM = "API Management"
GRID = "Event Grid"
# Paste the original labels to exercise saved inventories and their linked meters.
BASIC = "Basic v2 first unit only (quote requests above 10M/month separately)"
STANDARD = "Standard v2 first unit only (quote requests above 50M/month separately)"
NAMESPACE = "Standard namespace"
GATEWAY = "gateway unit-hour"
THROUGHPUT = "throughput unit-hour"
EXTRAS = {
    APIM: {
        "Gateway requests": "10K gateway operations",
        "Additional gateway units": "additional gateway unit-hour",
    },
    GRID: {
        "Standard event operations": "million event operations",
        "Standard MQTT operations": "million MQTT operations",
    },
}
LINES = [
    "1 API Management | eastus | Consumption | 10K API operations | | Test subscription",
    f"2 API Management | eastus | {BASIC} | {GATEWAY}",
    "1 Event Grid | Global | Basic | million operations | | Test basic",
    f"3 Event Grid | eastus | {NAMESPACE} | {THROUGHPUT}",
    f"1 API Management | westus2 | {STANDARD} | {GATEWAY}",
]


def _links(rows):
    by_id = {r["id"]: r for r in rows}
    assert len(by_id) == len(rows)
    targets = set()
    for row in rows:
        if row["unit"] not in (GATEWAY, THROUGHPUT):
            assert "checks" not in row
            continue
        service = row["service"]
        checks = row["checks"]
        assert sorted(c["label"] for c in checks) == sorted(EXTRAS[service])
        for check in checks:
            child = by_id[check["link"]]
            targets.add(child["id"])
            assert child["parentService"] == child["service"] == service
            assert child["unit"] == EXTRAS[service][check["label"]]
            assert child["region"] == row["region"]
            assert not child.get("scope")
            assert all(child[k] is None for k in ("usage", "quantity", "rate"))
            if service == GRID:
                kind = "MQTT" if "MQTT" in child["unit"] else "Event"
                expected = f"Standard namespace {kind} operations"
            elif check["label"] == "Gateway requests":
                tier = row["sku"].split(" first unit")[0]
                expected = tier + " calls (add gateway separately)"
            else:
                expected = row["sku"].split(" first unit")[0] + " additional units"
            assert child["sku"] == expected
    assert targets == {r["id"] for r in rows if "parentService" in r}
    return len(targets)


def _check_workbook(data, rows):
    book = openpyxl.load_workbook(BytesIO(data))
    checks = list(book["Cost checks"].iter_rows(min_row=6, min_col=2, values_only=True))
    expected = [
        (APIM, "Starting meter", APIM, "10K API operations"),
        (APIM, "Capacity meter", APIM, GATEWAY),
        (GRID, "Starting meter", GRID, "million operations"),
        (GRID, "Capacity meter", GRID, THROUGHPUT),
    ]
    for service, charges in EXTRAS.items():
        expected.extend(
            (service, label, service, unit) for label, unit in charges.items()
        )
    assert sorted(row[:4] for row in checks) == sorted(expected)
    assert all(
        row[4] and row[5].startswith("https://azure.microsoft.com/") for row in checks
    )

    # Each schedule has its own allowance. Repeated inventory lines must
    # not duplicate the scope guidance on the reference sheet.
    offers = list(
        book["Retail offers"].iter_rows(min_row=6, min_col=2, values_only=True)
    )
    for service, sku, threshold in [
        (APIM, "Consumption", "100"),
        (APIM, "Basic v2 calls (add gateway separately)", "1,000"),
        (APIM, "Standard v2 calls (add gateway separately)", "5,000"),
        (GRID, "Basic", "0.1"),
        (GRID, "Standard namespace Event operations", "1"),
        (GRID, "Standard namespace MQTT operations", "1"),
    ]:
        (offer,) = [r for r in offers if r[:2] == (service, sku)]
        assert f"First {threshold} {offer[2]}" in offer[4]
        assert offer[4].count("free per month") == 1

    sheet = book["Inventory"]
    headings = [c.value for c in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    assert len(records) == len(rows) == 11
    for index, (cells, row) in enumerate(zip(records, rows, strict=True), 6):
        record = dict(zip(headings, (c.value for c in cells), strict=True))
        assert record["Planner row ID"] == row["id"]
        assert record["Billing unit"] == row["unit"]
        assert (record["SKU"] or "") == row["sku"]
        assert record["Pricing group"] == row.get("scope")
        assert record["USD per unit"] is None
        assert json.loads(record["Related decisions"] or "[]") == row.get("checks", [])
        assert book["Review"][f"C{index}"].value == row["id"]
    # Reorder entire rows so the links must resolve by ID, even when
    # the child appears before the owner's capacity row.
    for i in range(len(records) // 2):
        for a, b in zip(records[i], records[-i - 1], strict=True):
            a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    return edited.getvalue()


def _mixed(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "\n".join([LINES[0], LINES[2]]))
    assert pg.is_hidden("#extras")
    pg.fill("#pasted", "\n".join(LINES))
    pg.click("#extras-summary")
    assert pg.locator("#meter-options legend").all_inner_texts() == [
        "API Management · 2 lines",
        "Event Grid · 1 line",
    ]
    hints = pg.locator("#meter-options fieldset > small").all_inner_texts()
    assert len(hints) == 2 and "gateway" in hints[0] and "throughput" in hints[1]
    size = 5
    assert "5 Excel rows" in pg.inner_text("#sheet-size")
    for service, charges in EXTRAS.items():
        for label, unit in charges.items():
            choice = pg.locator(
                "#meter-options label", has_text=f"{label} · {unit}"
            ).locator("input")
            assert not choice.is_checked()
            choice.check()
            size += 2 if service == APIM else 1
            assert f"{size} Excel rows" in pg.inner_text("#sheet-size")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    workbook = download(pg, "#list-excel")
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert _links(saved) == 6
    assert [r["quantity"] for r in saved if "parentService" not in r] == [1, 2, 1, 3, 1]
    assert [r.get("scope") for r in saved if r.get("scope")] == [
        "Test subscription",
        "Test basic",
    ]
    for label in (BASIC, STANDARD):
        old = next(r for r in saved if r["sku"] == label)
        pg.click(f'#lines tr[data-id="{old["id"]}"] button[data-do="edit"]')
        assert pg.input_value("#sku") == label
        selected = pg.locator("#offer option:checked").inner_text()
        assert selected == f"{label.split(' (quote')[0]} · {GATEWAY}"
        assert pg.is_enabled("#vm-url")
        pg.click("#cancel")
    pg.click("#retail")
    for tier in ("Basic v2", "Standard v2"):
        offer = pg.locator("#retail-list details", has_text=f"{tier} first unit only")
        assert "quote requests" not in offer.locator("strong").text_content()
        assert f"under {tier} calls" in offer.text_content()
    pg.click("#cancel")
    edited = _check_workbook(workbook, saved)
    pg.close()

    pg = new()
    for button, group in [("#drop", "additions"), ("#import", "unchanged")]:
        upload(pg, "capacity.xlsx", edited, button)
        pg.wait_for_selector("#return-list")
        assert pg.inner_text(f'[data-group="{group}"] strong') == "11"
        submit(pg)
        returned = json.loads(download(pg, "#save"))["project"]["rows"]
        assert _links(returned) == 6
        original = {r["id"]: r.get("checks") for r in saved}
        assert {r["id"]: r.get("checks") for r in returned} == original
        assert pg.evaluate("PlanReview.inspect(PlannerUI.current().rows).linked") == 6
        assert pg.inner_text("#monthly") == "—"
    pg.close()


def _individual(new, download, submit):
    for service, sku, unit in [
        (APIM, "Basic v2 first unit only", GATEWAY),
        (GRID, NAMESPACE, THROUGHPUT),
    ]:
        pg = new(390)
        pg.click("#first-add")
        pg.select_option("#service", service)
        pg.fill("#region", "eastus")
        assert pg.is_hidden("#companions")
        pg.select_option("#offer", label=f"{sku} · {unit}")
        pg.click("#companion-count")
        assert pg.locator("#companion-options input").count() == 2
        for label, extra_unit in EXTRAS[service].items():
            option = pg.locator(
                "#companion-options label", has_text=f"{label} · {extra_unit}"
            )
            option.locator("input").check()
        pg.fill("#usage", "12")
        pg.fill("#rate", "0.5")
        submit(pg)
        rows = json.loads(download(pg, "#save"))["project"]["rows"]
        assert _links(rows) == 2
        assert pg.inner_text("#monthly") == "$6.00"
        assert pg.inner_text("#daily") == "Final totals pending"
        for child in rows[1:]:
            if not child["sku"]:
                continue
            pg.click(f'#lines tr[data-id="{child["id"]}"] button[data-do="edit"]')
            assert pg.is_hidden("#companions")
            if child["unit"] == "additional gateway unit-hour":
                assert pg.is_enabled("#vm-url")
                pg.click("#lookup summary")
                assert "Secondary Unit" in pg.inner_text("#lookup-status")
                pg.click("#cancel")
                continue
            assert pg.is_disabled("#vm-url")
            pg.click("#lookup summary")
            assert pg.inner_text("#lookup-status").count("free per month") == 1
            pg.fill("#scope", "One eligible group")
            assert pg.is_enabled("#vm-url")
            assert pg.inner_text("#lookup-status").count("free per month") == 1
            pg.click("#cancel")
        pg.close()


def _mixed_tiers(new, download, submit):
    pg = new(390)
    pg.click("#first-add")
    pg.select_option("#service", APIM)
    pg.fill("#region", "eastus")
    pg.select_option("#offer", label="Premium v2 first unit only · gateway unit-hour")
    pg.click("#companion-count")
    choices = pg.locator("#companion-options input")
    assert choices.count() == 1 and "Gateway requests" not in pg.inner_text("#companion-options")
    choices.check()
    pg.fill("#sku", "Basic classic all units")
    assert pg.is_hidden("#companions") and choices.count() == 0
    pg.fill("#sku", "Premium classic first unit only")
    assert choices.count() == 1 and not choices.is_checked()
    choices.check()
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 2 and rows[1]["sku"] == "Premium classic additional units"
    pg.close()

    premium = "1 API Management | eastus | Premium classic first unit only | gateway unit-hour"
    standard = (
        "1 API Management | eastus | Standard v2 first unit only | gateway unit-hour"
    )
    for lines in ((premium, standard), (standard, premium)):
        pg = new(390)
        pg.click("#paste")
        pg.fill("#pasted", "\n".join(lines))
        pg.click("#extras-summary")
        assert pg.locator("#meter-options fieldset").count() == 2
        requests = pg.locator("#meter-options label", has_text="Gateway requests")
        assert requests.count() == 1
        requests.locator("input").check()
        assert "3 Excel rows" in pg.inner_text("#sheet-size")
        submit(pg)
        rows = json.loads(download(pg, "#save"))["project"]["rows"]
        assert len(rows) == 3
        calls = next(r for r in rows if r["unit"] == "10K gateway operations")
        assert calls["sku"] == "Standard v2 calls (add gateway separately)"
        assert pg.evaluate("document.body.scrollWidth <= innerWidth")
        pg.close()


def run_capacity_offers(new, upload, download, submit):
    _mixed_tiers(new, download, submit)
    _mixed(new, upload, download, submit)
    _individual(new, download, submit)
    print(
        "Dedicated gateway and namespace offers, scope hints and sorted Excel links passed."
    )
