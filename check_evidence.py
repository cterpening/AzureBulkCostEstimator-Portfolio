"""Verify all curated prices through editable sheets, including nano-dollar precision."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl


def run_repricing(new, upload, download, submit):
    pg = new(390)
    pg.click("#first-add")
    pg.select_option("#service", "Bandwidth")
    assert pg.input_value("#unit") == "GB"
    pg.fill("#quantity", "1")
    pg.fill("#usage", "1024")
    pg.fill("#included", "100")
    pg.fill("#rate", "0.10")
    submit(pg)
    assert pg.inner_text("#monthly") == "$92.40"
    entered = json.loads(download(pg, "#save"))["project"]["rows"][0]["checkedAt"]
    pg.click("#input-sheet")
    pg.check("#share-rates")
    data = download(pg, "#submit")
    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Inventory"]
    assert sheet["N5"].value == "Manual entry UTC" and sheet["N6"].value == entered
    sheet["G6"], sheet["J6"], sheet["N6"] = "TB", 100, None
    stream = BytesIO()
    book.save(stream)
    book.close()
    pg.click("#lines button[data-do=edit]")
    pg.fill("#unit", "TB")
    assert pg.is_visible("#unit-note") and pg.input_value("#included") == "0"
    assert pg.input_value("#usage") == pg.input_value("#rate") == ""
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#cancel")
    upload(pg, "changed.xlsx", stream.getvalue(), "#import")
    pg.wait_for_selector("#return-rule")
    for label in ("Billing unit", "USD unit price"):
        pg.locator("#return-list label").filter(has_text=label).locator("input").check()
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    updated = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert (
        updated["confirmUsage"]
        and updated["usage"] is None
        and updated["included"] == 0
    )
    assert (
        updated["unit"] == "TB"
        and updated["rate"] == 100
        and "checkedAt" not in updated
    )
    upload(pg, "changed.xlsx", stream.getvalue(), "#import")
    pg.wait_for_selector("#return-rule")
    assert "new billing unit" in pg.inner_text("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.close()

    pg = new()
    upload(pg, "manual.xlsx", data)
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "$92.40"
    assert (
        json.loads(download(pg, "#save"))["project"]["rows"][0]["checkedAt"] == entered
    )
    pg.close()

    pg = new()
    upload(
        pg,
        "mismatch.csv",
        b"Service,Quantity,Monthly hours,Price,Currency\n"
        b"Microsoft.KeyVault/vaults,1,730,0.1,USD\n"
        b"Virtual Machines,1,100,2,EUR\n"
        b"Unlisted,3,100,2,USD\n"
        b"Virtual Machines,1,100,2,USD\n",
    )
    pg.wait_for_selector("#submit:enabled")
    assert "3 incomplete" in pg.inner_text("#import-review")
    issues = download(pg, "#issue-list").decode("utf-8-sig")
    assert "USD" in issues and "hours" in issues
    submit(pg)
    assert pg.inner_text("#monthly") == "$200.00" and "pending" in pg.inner_text(
        "#daily"
    )
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert rows[0]["usage"] is None and rows[0]["rate"] is None
    assert rows[1]["rate"] is None and "previousRate" not in rows[1]
    assert rows[2]["unit"] == "" and rows[2]["rate"] is None
    assert rows[3]["source"] == "manual" and "checkedAt" not in rows[3]
    pg.close()
    print(
        "Billing unit changes, repeated returns, manual entry dates and mismatched currencies passed."
    )


def run_evidence(new, upload, download, submit):
    pg = new()
    rules = pg.evaluate("PlanRetail.rules")
    checked = pg.evaluate("new Date(Date.now()-10000).toISOString()")
    end = pg.evaluate("new Date(Date.now()+3600000).toISOString()")
    rows = [
        {
            "id": f"meter-{index}",
            "name": f"Test {index}",
            "service": rule["service"],
            "quantity": 500_000 + rule["thresholds"][0] if rule.get("fullMonth") and rule.get("freeFirst") else 1_000_000 if rule.get("fullMonth") else rule.get("priceUnits", 1),
            **({"priceUnits": rule["priceUnits"]} if rule.get("priceUnits") else {}),
            "region": rule.get("zone")
            or ("Global" if rule.get("global") is True else "eastus"),
            **(
                {
                    "scope": f"test-{index}",
                    "bands": " | ".join(
                        f"{minimum}=0.000001" if rule.get("maxUsage") else f"{minimum}=0.00000001" if rule.get("fullMonth") and rule.get("freeFirst") else f"{minimum}=0.000000005" if rule.get("fullMonth") else f"{minimum}=0.000000001"
                        for minimum in rule["thresholds"]
                    ),
                }
                if rule.get("thresholds")
                else {}
            ),
            "sku": rule["sku"],
            "unit": rule["unit"],
            "usage": 1 if rule.get("fullMonth") else (5000 if rule.get("maxUsage") else 5000000)
            + (rule["thresholds"][0] if rule.get("freeFirst") else 0),
            "included": 0,
            "rate": 0 if rule.get("freeMeter") or rule.get("freeFirst") else 0.000000005 if rule.get("fullMonth") else 0.000000001,
            "source": "lookup",
            "checkedAt": checked,
            "validUntil": end,
            "matchedMeter": f"00000000-0000-4000-8000-{index:012d}",
        }
        for index, rule in enumerate(rules, 1)
    ]
    # A separate meter chosen by its ID must preserve that user input as well.
    extra = {
        **rows[0],
        "id": "by-id",
        "service": "Synthetic service",
        "unit": "1 Hour",
        "sku": "Example",
    }
    extra["meterId"] = extra["matchedMeter"] = "00000000-0000-4000-8000-000000000000"
    rows.append(extra)
    plan = {"name": "Evidence", "budget": None, "rows": rows}
    upload(
        pg,
        "example.json",
        pg.evaluate("plan => PlanFiles.save(plan)", plan).encode(),
        "#open",
    )
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    # 5 million billable price packs at one nanodollar or 5,000 at one
    # microdollar for volume-limited schedules both give half a cent.
    # The IP plan uses 500,000 paid IPs at ten nanodollars after the grant.
    paid = len(rows) - sum(bool(r.get("freeMeter")) for r in rules)
    assert pg.inner_text("#monthly") == f"${paid / 100:.2f}"
    for fmt in ("csv", "xlsx"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        data = download(pg, "#submit")
        if fmt == "xlsx":
            workbook = openpyxl.load_workbook(BytesIO(data))
            sheet = workbook["Inventory"]
            assert (
                sheet["M5"].value == "Retail meter ID"
                and sheet["N5"].value == "Matched meter ID"
            )
            assert sheet["M" + str(len(rows) + 5)].value == extra["meterId"]
            assert sheet["J6"].value == 1e-9
            assert sheet["O6"].value == checked and sheet["P6"].value == end
            assert len(list(workbook["Retail offers"].values)) >= len(rules)
            stream = BytesIO()
            workbook.save(stream)
            data = stream.getvalue()
            workbook.close()
        else:
            values = list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))
            assert values[0]["USD per unit"] == "0.000000001"
            assert values[0]["Matched meter ID"] == rows[0]["matchedMeter"]
        for _ in range(2):
            upload(pg, "prices." + fmt, data, "#import")
            pg.wait_for_selector("#return-list")
            assert pg.inner_text('[data-group="unchanged"] strong') == f"{len(rows):,}"
            submit(pg)
        assert json.loads(download(pg, "#save"))["project"] == plan
    pg.close()

    pg = new()
    upload(pg, "detached.xlsx", data)
    pg.wait_for_selector("#return-list")
    assert "on hold" in pg.inner_text("#body")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    held = json.loads(download(pg, "#save"))["project"]["rows"]
    assert all(r["rate"] is None for r in held)
    assert [r["previousRate"]["matchedMeter"] for r in held] == [
        r["matchedMeter"] for r in rows
    ]
    assert all(r["previousRate"]["checkedAt"] == checked for r in held)
    assert [r["previousRate"].get("priceUnits") for r in held] == [r.get("priceUnits") for r in rows]
    pg.close()
    print(
        f"{len(rules)} offer rows and a custom ID retained nano-dollar rates and lookup evidence. Detached prices held."
    )
