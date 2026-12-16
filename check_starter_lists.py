"""Check the list examples on mobile, including the maximum-size draft."""

import json
from io import BytesIO

import openpyxl


def _use(pg, key, count, apply=True):
    pg.select_option("#example-kind", key)
    pg.focus("#try-list")
    pg.keyboard.press("Enter")
    assert pg.inner_text("#sheet-size").startswith(f"{count:,} Excel rows")
    assert not pg.is_visible("#example-kind")
    assert "Fictional inventory" in pg.inner_text("#example-guide")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    if apply:
        pg.focus("#example-usage")
        pg.keyboard.press("Enter")
        assert "Fictional usage applied" in pg.inner_text("#list-offer-note")
        assert pg.is_hidden("#example-usage")


def _rows(pg, download, read_only=False):
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")), read_only=read_only)
    table = book["Inventory"].iter_rows(min_row=5, values_only=True)
    fields = next(table)
    rows = [dict(zip(fields, row, strict=True)) for row in table]
    book.close()
    for row in rows:
        assert row["Resource name"].startswith("Example · ")
        assert row["USD per unit"] is None
    return rows


def run_starter_lists(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    for key, units in [
        ("storage", ["GiB-month", "GiB-month of cool storage", "GiB moved between tiers"]),
        ("database", ["node-hour", "GiB-month of data"]),
        ("cassandra", ["node-hour", "disk-month", "GB-month of backup"]),
    ]:
        _use(pg, key, len(units), apply=False)
        rows = _rows(pg, download)
        assert [r["Billing unit"] for r in rows] == units, key
        assert all(r["Quantity"] is None and r["Monthly usage"] is None for r in rows)
        assert rows[1]["Region"] == "eastus"
        if key == "storage":
            assert rows[1]["SKU"] == "Cool capacity removed from hot pool (730 h)"
        if key == "cassandra":
            assert not rows[1]["SKU"] and rows[2]["SKU"] == "Backup beyond two included copies"
        pg.click("#example-clear")
    for key, readings in [
        ("language", [200, 150, 100, 100, 50, 20]),
        ("vault", [15, 2.5, 2, 3, 1]),
        ("registry", [30, 45, 12000]),
        ("recovery", [2.5, 30, 150, 625]),
        ("workflow", [720, 2520, 500, 120, 51000]),
        ("documents", [1, 1, 3, 1, 0.5]),
        ("domain", [720, 720, 340]),
        ("endpoint", [80, 720]),
        ("gateway", [720, 120, 5400]),
        ("sentinel", [240, 80, 600, 150]),
        ("ledger", [720, 35]),
        ("policy", [2.5, 4]),
        ("nodes", [760, 1, 1]),
        ("desktop", [180, 1]),
    ]:
        _use(pg, key, len(readings))
        example = _rows(pg, download)
        assert [r["Monthly usage"] for r in example] == readings
        linked = {"workflow": [1, 2, 3], "documents": [1, 2, 3, 4], "domain": [1, 2], "recovery": [1, 2, 3]}
        if key in {"endpoint", "gateway", "sentinel", "ledger", "policy", "nodes", "desktop"}:
            linked[key] = list(range(1, len(readings)))
        if key in linked:
            checks = json.loads(example[0]["Related decisions"])
            actual = [t["link"] for c in checks for t in c.get("links", [c])]
            assert sorted(actual) == sorted(example[i]["Planner row ID"] for i in linked[key]), key
            if key == "recovery":
                operations = next(c for c in checks if c["label"] == "Replication transactions")
                assert {t["link"] for t in operations["links"]} == {
                    example[i]["Planner row ID"] for i in (1, 2)
                }
            assert all(not r["Related decisions"] for r in example[1:])
        if key == "workflow":
            assert example[2]["Pricing group"] == example[4]["Pricing group"] == "Example capacity"
        if key == "recovery":
            assert [r["Region"] for r in example] == ["Global", "eastus", "eastus", "eastus"]
            assert [r["Quantity"] for r in example] == [1] * 4
            assert [r["SKU"] for r in example[1:3]] == ["GPv2 Hot LRS read", "GPv2 Hot LRS write"]
        if key == "language":
            assert [r["Pricing group"] for r in example] == ["Example text"] * 5 + [None]
        if key == "vault":
            assert example[-1]["Quantity"] == 260 and example[-1]["Pricing group"] == "Example keys"
        pg.click("#example-clear")
    _use(pg, "vpn", 3)
    gateways = _rows(pg, download)
    assert [r["Monthly usage"] for r in gateways] == [730, 20, 30]
    assert all(r["Quantity"] == 3 and r["SKU"] == "VpnGw1AZ" for r in gateways)
    pg.click("#example-clear")
    _use(pg, "wan", 5, apply=False)
    hub = _rows(pg, download)
    assert [r["SKU"] for r in hub] == [
        "Standard virtual hub", "Standard virtual hub", "ExpressRoute Scale Unit",
        "ExpressRoute Additional Scale Unit", "ExpressRoute Connection Unit",
    ]
    assert all(r["Monthly usage"] is None and r["Region"] == "eastus" for r in hub)
    pg.click("#example-clear")
    _use(pg, "hours", 2)
    assert [r["Monthly usage"] for r in _rows(pg, download)] == [137, 365]
    pg.click("#example-clear")
    _use(pg, "dns", 3)
    zones = _rows(pg, download)
    assert [r["Quantity"] for r in zones] == [20, 8, 1]
    assert [r["Monthly usage"] for r in zones] == [1, 1, 1200]
    assert [r["Pricing group"] for r in zones] == ["Example zones", "Example zones", "Example queries"]
    pg.click("#example-clear")
    _use(pg, "jobs", 3)
    jobs = _rows(pg, download)
    assert [r["Monthly usage"] for r in jobs] == [300, None, 14]
    assert [r["Quantity"] for r in jobs] == [1500, None, 10]
    assert [r["Billing unit"] for r in jobs] == ["vCPU-second", "GB-second", "server-day"]
    pg.fill("#pasted", "1500 Container Instances | eastus | Standard | vCPU-second")
    assert pg.is_hidden("#example-guide") and pg.is_hidden("#try-list")
    assert pg.inner_text("#sheet-size") == "1 Excel row"
    workbook = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")))
    assert workbook["Inventory"]["H6"].value is None
    assert not workbook["Inventory"]["B6"].value.startswith("Example · ")
    workbook.close()
    pg.fill("#pasted", "")
    _use(pg, "pushes", 2, apply=False)
    assert pg.is_hidden("#example-usage")
    hubs = _rows(pg, download)
    assert [r["SKU"] for r in hubs] == ["Basic base charge", "Basic pushes"]
    assert all(r["Quantity"] is None for r in hubs)
    pg.click("#example-clear")
    assert pg.input_value("#pasted") == "" and pg.is_disabled("#submit")
    _use(pg, "logs", 3)
    rows = _rows(pg, download)
    assert [r["Monthly usage"] for r in rows] == [4, 8, 13]
    assert all(r["Pricing group"] == "Example logs" for r in rows)
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["Planner row ID"] for r in rows] == [r["id"] for r in saved]
    assert pg.inner_text("#monthly") == "—"
    pg.close()

    pg = new(390)
    pg.click("#paste")
    _use(pg, "bulk", 10000)
    rows = _rows(pg, download, read_only=True)
    ids = [r["Planner row ID"] for r in rows]
    assert len(set(ids)) == len(rows) == 10000
    assert all(r["Monthly usage"] == 1 and r["Pricing group"] == "Example traffic" for r in rows)
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["id"] for r in saved] == ids
    assert all(r["rate"] is None and r["usage"] == 1 for r in saved)
    assert pg.inner_text("#coverage-summary").startswith("1 open")
    pg.click("#retail")
    assert pg.locator("#retail-list details").count() == 1
    pg.close()
    pg = new(390)
    pg.click("#try-fleet")
    assert pg.is_visible("#example-usage") and pg.inner_text("#list-ready").startswith("0 of 10,000")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.close()

    pg = new(390, fragment="#sheet/fleet")
    assert pg.input_value("#example-kind") == "fleet"
    assert pg.inner_text("#sheet-size").startswith("10,000 Excel rows")
    assert pg.inner_text("#list-ready").startswith("0 of 10,000")
    pg.press("#example-usage", "Enter")
    assert pg.inner_text("#list-ready").startswith("10,000 of 10,000")
    pg.select_option("#list-step", "ready")
    pg.fill("#list-search", "Australiaeast #10000")
    assert pg.locator(".match-line").count() == 1
    rows = _rows(pg, download, read_only=True)
    ids = [r["Planner row ID"] for r in rows]
    assert len(rows) == len(set(ids)) == 10000
    for i in range(0, len(rows), 2):
        vm, disk = rows[i:i+2]
        assert vm["Region"] == disk["Region"]
        assert vm["Monthly usage"] == (176 if vm["Region"] in {"westeurope", "uksouth"} else 720)
        assert disk["SKU"] == "P10 LRS" and disk["Monthly usage"] == 1
        decision, = json.loads(vm["Related decisions"])
        assert decision["label"] == "Managed disks" and decision["link"] == ids[i+1]
    submit(pg)
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["id"] for r in saved] == ids and all(r["rate"] is None for r in saved)
    assert pg.evaluate("PlanReview.inspect(PlannerUI.current().rows).linked") == 5000
    pg.click("#retail")
    meters = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(meters) == len({(r["region"], r["service"]) for r in meters}) == 10
    assert all(set(r) == {"region", "service", "sku", "unit"} for r in meters)
    pg.close()
    print("Examples retained blank prices. The 10,000-line fleet kept 5,000 disk links and ten queries.")
