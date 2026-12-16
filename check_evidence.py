"""Verify all curated prices through editable sheets, including nano-dollar precision."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl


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
            "quantity": 1,
            "region": "Global" if rule.get("global") is True else "eastus",
            "sku": rule["sku"],
            "unit": rule["unit"],
            "usage": 5000000,
            "included": 0,
            "rate": 0.000000001,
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
        json.dumps({"version": 1, "project": plan, "baseline": None}).encode(),
        "#open",
    )
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    # 5 million times 1 nanodollar gives half a cent per line.
    assert pg.inner_text("#monthly") == f"${len(rows) / 100:.2f}"
    for fmt in ("csv", "xlsx"):
        pg.click("#input-sheet")
        pg.select_option("#input-format", fmt)
        pg.check("#share-rates")
        data = download(pg, "#submit")
        if fmt == "xlsx":
            workbook = openpyxl.load_workbook(BytesIO(data))
            sheet = workbook["Inventory"]
            assert (
                sheet["M5"].value == "Retail meter ID" and sheet["N5"].value == "Matched meter ID"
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
            assert pg.inner_text('[data-group="unchanged"] strong') == str(len(rows))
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
    assert [r["previousRate"]["matchedMeter"] for r in held] == [r["matchedMeter"] for r in rows]
    assert all(r["previousRate"]["checkedAt"] == checked for r in held)
    pg.close()
    print(
        f"{len(rules)} offer rows and a custom ID retained nano-dollar rates and lookup evidence. Detached prices held."
    )
