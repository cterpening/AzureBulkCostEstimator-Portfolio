"""Check mixed starting and hourly meters with local, fictional usage and rates."""

import json
from io import BytesIO

import openpyxl

ACI = "Container Instances"
LOGIC = "Logic Apps"
POOL = "NetApp Files"
CPU = "vCPU-hour"
CAPACITY = "GiB-hour"
LINES = [
    f"1 {ACI} | eastus",
    f"1 {ACI} | eastus | Standard | {CPU}",
    f"1 {LOGIC} | Global | Consumption built-in actions | action execution | | One subscription",
    f"1 {LOGIC} | eastus | Standard plan | {CPU}",
    f"1 {POOL} | eastus | Standard capacity pool",
    f"1 {POOL} | eastus | Standard capacity pool | {CAPACITY}",
]

# Each entry pairs an owner with its selected labels and expected charge units.
# Shared checks like log ingestion and backups are selected in only one group.
GROUPS = {
    (ACI, "vCPU-second"): {"Container group memory": "GB-second"},
    (ACI, CPU): {"Hourly container memory": "GB-hour", "Log ingestion": "GB"},
    (LOGIC, "action execution"): {"Standard connector calls": "standard connector call"},
    (LOGIC, CPU): {
        "Standard plan memory": "GiB-hour",
        "Enterprise connector calls": "enterprise connector call",
        "Workflow storage": "GB-month of workflow storage",
    },
    (POOL, "GiB-month"): {"Cool capacity": "GiB-month of cool storage"},
    (POOL, CAPACITY): {
        "Hourly cool capacity": "GiB-hour of cool storage",
        "Backup storage": "GiB-month of backup",
    },
}
ALTERNATES = {
    (ACI, CPU): "3,600",
    (LOGIC, CPU): "idle time",
    (POOL, CAPACITY): "128 MiB/s",
}
# One resource per charge. CPU, memory and hot/cool capacity readings belong
# to separate deployments for each unit. Prices are synthetic USD per unit.
ANSWERS = [
    (3600, 0.001), (5400, 0.0001),
    (10, 0.2), (20, 0.03), (0.5, 2),
    (5000, 0.0001), (100, 0.015),
    (100, 0.2), (350, 0.04), (10, 0.10), (1, 1),
    (1000, 0.20), (24, 0.05),
    (10000, 0.01), (240, 0.001), (10, 0.012),
]


def _check_links(rows):
    by_id = {row["id"]: row for row in rows}
    assert len(rows) == len(by_id) == len(ANSWERS)
    owners = {(r["service"], r["unit"]): r for r in rows if not r.get("parentService")}
    assert owners.keys() == GROUPS.keys()
    children = set()
    for key, expected in GROUPS.items():
        owner = owners[key]
        assert [c["label"] for c in owner["checks"]] == list(expected)
        for check in owner["checks"]:
            child = by_id[check["link"]]
            assert child["parentService"] == owner["service"]
            assert child["unit"] == expected[check["label"]]
            assert child["id"] not in children and not child.get("scope")
            children.add(child["id"])
            if check["label"] == "Log ingestion":
                assert child["service"] == "Log Analytics" and not child["region"]
            else:
                assert child["service"] == owner["service"] and child["region"] == owner["region"]
    assert children == {r["id"] for r in rows if "parentService" in r}


def _fill_workbook(data, rows):
    book = openpyxl.load_workbook(BytesIO(data))
    guide = {
        name: f"{count} {usage}" for name, count, usage in
        book["Guidance"].iter_rows(min_row=6, min_col=2, values_only=True)
    }
    checks = list(book["Cost checks"].iter_rows(min_row=6, min_col=2, values_only=True))
    for (service, unit), extras in GROUPS.items():
        hint = ALTERNATES.get((service, unit))
        if hint:
            assert hint in guide[f"{service} · {unit}"]
        else:
            assert service in guide
        kind = "Alternate meter" if hint else "Starting meter"
        (meter,) = [r for r in checks if r[:4] == (service, kind, service, unit)]
        assert meter[5].startswith("https://")
        if hint:
            assert hint in meter[4]
        for label, child_unit in extras.items():
            assert sum(r[0] == service and r[1] == label and r[3] == child_unit for r in checks) == 1
    for service, label in [(ACI, "Windows software"), (LOGIC, "Storage operations"), (POOL, "Flexible throughput")]:
        assert sum(r[:2] == (service, label) for r in checks) == 1

    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    for cells, row, (usage, rate) in zip(records, rows, ANSWERS, strict=True):
        record = dict(zip(headers, cells, strict=True))
        assert record["Planner row ID"].value == row["id"]
        assert record["Billing unit"].value == row["unit"]
        assert record["Quantity"].value == row["quantity"]
        assert record["Monthly usage"].value is record["USD per unit"].value is None
        assert json.loads(record["Related decisions"].value or "[]") == row.get("checks", [])
        record["Quantity"].value = 1
        record["Monthly usage"].value = usage
        record["USD per unit"].value = rate
        record["Rate source"].value = "manual"
    # Reorder full rows, putting every child before its owner.
    for i in range(len(records) // 2):
        for a, b in zip(records[i], records[-i - 1], strict=True):
            a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    return edited.getvalue()


def _editor(new, download, submit):
    pg = new(390)
    pg.click("#first-add")
    pg.select_option("#service", ACI)
    pg.fill("#region", "eastus")
    pg.fill("#usage", "3600")
    pg.fill("#rate", "0.001")
    pg.click("#companion-count")
    pg.locator("#companion-options label", has_text="Container group memory").locator("input").check()
    pg.select_option("#offer", label="Standard · vCPU-hour")
    assert pg.input_value("#usage") == pg.input_value("#rate") == ""
    assert "3,600" in pg.inner_text("#tip")
    assert pg.locator("#companion-options input:checked").count() == 0
    assert "GB-second" not in pg.inner_text("#companion-options")
    pg.locator("#companion-options label", has_text="Hourly container memory").locator("input").check()
    pg.fill("#usage", "10")
    pg.fill("#rate", "0.2")
    submit(pg)
    cpu, ram = json.loads(download(pg, "#save"))["project"]["rows"]
    assert cpu["checks"][0]["link"] == ram["id"]
    assert cpu["unit"] == CPU and ram["unit"] == "GB-hour"
    assert ram["sku"] == cpu["sku"] == "Standard"
    assert ram["usage"] is ram["rate"] is ram["quantity"] is None
    assert pg.inner_text("#monthly") == "$2.00" and pg.inner_text("#daily") == "Final totals pending"
    pg.close()


def run_alternate_units(new, upload, download, submit):
    _editor(new, download, submit)
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "\n".join(LINES))
    assert "3 services" in pg.inner_text("#extras-summary")
    pg.click("#extras-summary")
    count = len(LINES)
    for (service, unit), extras in GROUPS.items():
        parent = f"{service} · {unit}" if (service, unit) in ALTERNATES else service
        for label, child_unit in extras.items():
            option = pg.locator("#meter-options label", has_text=f"{label} · {child_unit}")
            choice = option.locator(f'input[data-parent="{parent}"]')
            assert not choice.is_checked()
            choice.check()
            count += 1
            assert f"{count} Excel rows" in pg.inner_text("#sheet-size")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    workbook = download(pg, "#list-excel")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    _check_links(rows)
    assert all(r["quantity"] is None for r in rows if r.get("parentService") or r["service"] == POOL)
    assert "10 linked" in pg.inner_text("#coverage-summary")
    edited = _fill_workbook(workbook, rows)
    expected = {
        r["id"]: (r["unit"], r["sku"], r.get("checks"), usage, rate)
        for r, (usage, rate) in zip(rows, ANSWERS, strict=True)
    }
    for group in ["updates", "unchanged"]:
        upload(pg, "sorted.xlsx", edited, "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text(f'[data-group="{group}"] strong') == str(len(rows))
        submit(pg)
        returned = json.loads(download(pg, "#save"))["project"]["rows"]
        _check_links(returned)
        assert all(r["quantity"] == 1 and r["source"] == "manual" for r in returned)
        assert {
            r["id"]: (r["unit"], r["sku"], r.get("checks"), r["usage"], r["rate"])
            for r in returned
        } == expected
        # The links survive sorting, but changed quantities still need review.
        assert "· 0 linked" in pg.inner_text("#coverage-summary")
        assert pg.inner_text("#monthly") == "$347.30"
        assert pg.inner_text("#sum-label") == "Priced subtotal"
    # Reconfirm the hourly memory charge by ID. The seconds-based sibling
    # must stay unavailable and confirming a link cannot add a second cost.
    memory = next(r["id"] for r in rows if r["unit"] == "GB-hour")
    pg.click("#review-charges")
    pg.select_option("#review-service", ACI)
    pg.fill("#review-search", "Hourly container memory")
    pg.select_option("#review-action", "link")
    choices = pg.locator("#review-target option").evaluate_all("els => els.map(el => el.value).filter(Boolean)")
    assert choices == [memory]
    pg.select_option("#review-target", memory)
    submit(pg)
    pg.click("#cancel")
    assert "· 1 linked" in pg.inner_text("#coverage-summary")
    assert pg.inner_text("#monthly") == "$347.30"
    assert pg.inner_text("#count") == "16"
    pg.close()
    print("Six starting and alternate meters, ten linked charges and two sorted Excel returns passed.")
