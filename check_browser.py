"""Run the local planner through Chromium using fictional data and temporary files."""

import json
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path

import openpyxl
from playwright.sync_api import sync_playwright

root = (Path(__file__).resolve().parent / "docs/index.html").as_uri()
with sync_playwright() as p:
    browser = p.chromium.launch()
    errors = []
    network = []

    def new(width=1280):
        pg = browser.new_page(accept_downloads=True, viewport={"width": width, "height": 900})
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text[:150]) if m.type == "error" else None)
        pg.set_default_timeout(15000)
        pg.goto(root)
        pg.on("request", lambda r: network.append(r.url))
        return pg

    def upload(pg, filename, data, button="#drop"):
        with pg.expect_file_chooser() as f:
            pg.click(button)
        f.value.set_files(
            {"name": filename, "mimeType": "application/octet-stream", "buffer": data}
        )
        pg.wait_for_selector("#modal", state="visible")

    def download(pg, target):
        with pg.expect_download() as download:
            pg.click(target)
        return download.value.path().read_bytes()

    def submit(pg):
        pg.click("#submit")
        if pg.is_visible("#error"):
            raise Exception(pg.inner_text("#error"))

    pg = new()
    pg.click("#first-add")
    pg.fill("#resource", "Web A")
    pg.fill("#region", "eastus")
    pg.fill("#sku", "Standard_D2s_v5")
    pg.fill("#quantity", "2")
    pg.click("#helper summary")
    pg.fill("#factor-a", "6")
    pg.fill("#factor-b", "20")
    pg.click("#apply-usage")
    assert pg.input_value("#usage") == "120"
    submit(pg)
    assert (
        pg.inner_text("#monthly") == "—"
        and pg.is_visible("#warning")
        and pg.is_disabled("#compare")
    )
    pg.click("#fix-next")
    pg.click("#lookup summary")
    vm = {
        "schema": 1,
        "currency": "USD",
        "region": "eastus",
        "sku": "Standard_D2s_v5",
        "compute": 7.654321,
        "fetchedAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    pg.set_input_files(
        "#rate-file",
        {"name": "compute.json", "mimeType": "application/json", "buffer": json.dumps(vm).encode()},
    )
    pg.click("#apply-price")
    pg.wait_for_selector("#lookup:not([open]), #error:not([hidden])")
    assert float(pg.input_value("#rate") or "0") > 0, pg.inner_text("#error")
    pg.fill("#rate", "0.5")
    submit(pg)
    assert pg.inner_text("#monthly") == "$120.00"
    pg.click("#edit-budget")
    pg.fill("#p-budget", "250")
    submit(pg)
    assert "130.00 remaining" in pg.inner_text("#headroom")
    pg.click("#compare")
    pg.click("#add")
    pg.select_option("#service", label="Blob Storage")
    pg.click("#suggestions button:nth-of-type(2)")
    pg.fill("#rate", "0.1")
    submit(pg)
    assert pg.inner_text("#delta") == "+$50.00", pg.inner_text("#delta")
    saved = download(pg, "#save")
    pg.click("#export")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")), read_only=True)
    assert book.sheetnames == ["Summary", "Charges", "Comparison"]
    assert book["Summary"]["B6"].value == 170
    book.close()
    pg.click("#export")
    pg.select_option("#format", "csv")
    export = download(pg, "#submit")
    assert "MonthlyDeltaUSD" in export.decode("utf-8-sig")
    pg.close()
    print(
        "Guided VM, usage helper, draft, lookup, costs, budget, comparison and Excel/CSV exports passed."
    )
    pg = new(390)
    upload(pg, "test.json", saved, "#open")
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert pg.inner_text("#delta") == "+$50.00"
    assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
    pg.click("#lines button[data-do=edit]")
    pg.click("#cancel")
    pg.close()
    pg = new()
    pg.click("#excel-template")
    pg.click("#check-all")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    assert book.sheetnames == ["Inventory", "Guidance"]
    ws = book["Inventory"]
    assert ws.max_row == 22
    ws.delete_rows(8, 15)
    ws["B6"] = "web"
    ws["F6"] = 4
    ws["H6"] = 120
    ws["J6"] = 0.25
    ws["B7"] = "disk"
    ws["F7"] = 4
    ws["H7"] = 1
    ws["J7"] = "=50"
    buf = BytesIO()
    book.save(buf)
    book.close()
    upload(pg, "inputs.xlsx", buf.getvalue())
    pg.wait_for_selector("#submit:enabled")
    assert "1 incomplete" in pg.inner_text("#import-review"), pg.inner_text("#import-review")
    assert "Row 7" in pg.inner_text("#import-review")
    assert "Row,Field" in download(pg, "#issue-list").decode()
    submit(pg)
    assert pg.inner_text("#monthly") == "$120.00" and pg.is_visible("#warning")
    pg.click("#show-gaps")
    assert pg.locator("#lines tr").count() == 1
    pg.click("#bulk")
    pg.fill("#b-rate", "10")
    submit(pg)
    assert pg.inner_text("#monthly") == "$160.00"
    pg.close()
    print(
        "Plan reopen on mobile, guided Excel template, row mapping, formula rejection, issues download and bulk repair passed."
    )
    pg = new()
    bulk = "Owner label,Resource type,Location,Size,Count,MonthlyHours,Price\n" + "".join(
        f"Web-{i},Microsoft.Compute/virtualMachines,eastus,Standard_D2s_v5,1,100,\n"
        for i in range(10000)
    )
    upload(pg, "many.csv", bulk.encode())
    pg.wait_for_selector("#map-name")
    pg.select_option("#map-name", "0")
    pg.wait_for_selector("#submit:enabled")
    assert "10,000 incomplete" in pg.inner_text("#import-review")
    submit(pg)
    assert pg.locator("#lines tr").count() == 25
    pg.click("#next")
    assert "Web-25" in pg.inner_text("#lines")
    pg.click("#bulk")
    pg.fill("#b-rate", "0.05")
    submit(pg)
    assert pg.inner_text("#monthly") == "$50,000.00", pg.inner_text("#monthly")
    pg.fill("#search", "Web-9876")
    assert pg.locator("#lines tr").count() == 1
    pg.click("#export")
    blob = download(pg, "#submit")
    upload(pg, "report.xlsx", blob, "#import")
    pg.wait_for_selector("#map-name", timeout=30000)
    pg.select_option("#mode", "replace")
    pg.wait_for_selector("#submit:enabled")
    assert "10,000 rows · 0 incomplete" in pg.inner_text("#import-review"), pg.inner_text(
        "#import-review"
    )
    submit(pg)
    assert pg.inner_text("#monthly") == "$50,000.00"
    print(
        "10,000 CSV rows mapped, priced across pages, filtered, exported and reimported from Excel."
    )
    assert not errors, errors[:4]
    assert not network, network[:4]
    pg.close()
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "4 VMs\n4 managed disks\nSQL Database\nBlob Storage")
    submit(pg)
    assert pg.locator("#lines tr").count() == 4
    assert pg.is_visible("#warning")
    pg.click("#fix-next")
    assert pg.input_value("#quantity") == "4"
    pg.click("#suggestions button:nth-of-type(1)")
    pg.fill("#rate", "0.75")
    pg.check("#again")
    submit(pg)
    assert pg.input_value("#service") == "Managed Disks"
    pg.click("#cancel")
    assert pg.inner_text("#monthly") == "$528.00"
    assert "3 rows need" in pg.inner_text("#warning")
    assert not errors, errors[:4]
    assert not network, network[:4]
    browser.close()
    print("No browser errors, uploads or additional web requests during editing.")
