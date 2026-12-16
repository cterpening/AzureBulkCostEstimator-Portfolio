"""Run the local planner through Chromium using fictional data and temporary files."""

import csv
import json
from datetime import UTC, datetime
from io import BytesIO, StringIO
from pathlib import Path

import openpyxl
from playwright.sync_api import sync_playwright

from check_account_hours import run_account_hours
from check_ai_language import run_ai_language
from check_allowances import run_allowances
from check_alternate_units import run_alternate_units
from check_analytics_usage import run_analytics_usage
from check_apim import run_apim
from check_avd import run_avd
from check_bandwidth import run_bandwidth
from check_billing_exchange import run_billing_exchange
from check_billing_months import run_billing_months
from check_bulk_offers import run_bulk_offers
from check_bulk_regions import run_regions
from check_capacity_offers import run_capacity_offers
from check_catalog import run_catalog, run_mixed_inventory
from check_communication_calls import run_communication_calls
from check_companions import run_companions
from check_container_grants import run_container_grants
from check_content_understanding import run_content_understanding
from check_cosmos import run_cosmos
from check_ddos_plans import run_ddos_plans
from check_defender_cloud import run_defender_cloud
from check_devops import run_devops
from check_dns_zones import run_dns_zones
from check_domain_services import run_domain_services
from check_edge_windows import run_edge_windows
from check_endpoints import run_endpoints
from check_evidence import run_evidence, run_repricing
from check_expiry import run_expiry
from check_external_access import run_external_access
from check_fabric import run_fabric
from check_focus_inventory import run_focus_inventory
from check_foundry import run_foundry
from check_grant_review import run_grant_review
from check_grid import run_grid
from check_groups import run_groups
from check_guide_examples import run_guide_examples
from check_key_vault import run_key_vault
from check_license_overlap import run_license_overlap
from check_list_counts import run_list_counts
from check_list_offers import run_list_offers
from check_list_usage import run_list_usage
from check_managed_nodes import run_managed_nodes
from check_messaging import run_messaging
from check_messaging_base import run_messaging_base
from check_network_charges import run_network_charges
from check_offer_search import run_file_shares, run_offer_search
from check_operations import run_operations
from check_overlap import run_overlap
from check_price_search import run_price_search
from check_quote_editor import run_quote_editor
from check_quote_help import run_quote_help
from check_quote_inventory import run_quote_inventory
from check_recovery import run_recovery
from check_redis import run_redis
from check_regional_examples import run_regional_examples
from check_retail import run_retail
from check_return_consent import run_return_consent
from check_reviews import run_reviews
from check_row_grants import run_row_grants
from check_schedule_return import run_schedule_return
from check_sentinel import run_sentinel
from check_sheet import run_sheet
from check_split_links import run_split_links
from check_starter_lists import run_starter_lists
from check_static_web import run_static_web
from check_storage_meters import run_storage_meters
from check_time_prices import run_time_prices
from check_traffic_manager import run_traffic_manager
from check_usage import run_usage
from check_virtual_wan import run_virtual_wan
from check_workflow_storage import run_workflow_storage

root = (Path(__file__).resolve().parent / "docs/index.html").as_uri()
with sync_playwright() as p:
    browser = p.chromium.launch()
    errors = []
    network = []

    def new(width=1280, fragment=""):
        pg = browser.new_page(accept_downloads=True, viewport={"width": width, "height": 900})
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text[:150]) if m.type == "error" else None)
        pg.set_default_timeout(15000)
        pg.goto(root + fragment)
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
            raise RuntimeError(pg.inner_text("#error"))

    def returned_csv(rows):
        buffer = StringIO()
        writer = csv.DictWriter(buffer, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
        return buffer.getvalue().encode()

    run_repricing(new, upload, download, submit)
    run_guide_examples(new, upload, download, submit)
    run_billing_exchange(new, upload, download, submit)
    run_billing_months(new, upload, download, submit)
    run_regional_examples(new, upload, download, submit)
    run_grid(new, upload, download, submit)
    run_container_grants(new, upload, download, submit)
    run_license_overlap(new, upload, download, submit)
    run_return_consent(new, upload, download, submit)
    run_endpoints(new, upload, download, submit)
    run_operations(new, upload, download, submit)
    run_apim(new, upload, download, submit)
    run_external_access(new, upload, download, submit)
    run_sentinel(new, upload, download, submit)
    run_time_prices(new, upload, download, submit)
    run_starter_lists(new, upload, download, submit)
    run_analytics_usage(new, upload, download, submit)
    run_account_hours(new, upload, download, submit)
    run_edge_windows(new, upload, download, submit)
    run_ddos_plans(new, upload, download, submit)
    run_communication_calls(new, upload, download, submit)
    run_devops(new, upload, download, submit)
    run_content_understanding(new, upload, download, submit)
    run_domain_services(new, upload, download, submit)
    run_recovery(new, upload, download, submit)
    run_workflow_storage(new, upload, download, submit)
    run_ai_language(new, upload, download, submit)
    run_key_vault(new, upload, download, submit)
    run_storage_meters(new, upload, download, submit)
    run_network_charges(new, upload, download, submit)
    run_traffic_manager(new, upload, download, submit)
    run_defender_cloud(new, upload, download, submit)
    run_virtual_wan(new, upload, download, submit)
    run_dns_zones(new, upload, download, submit)
    run_managed_nodes(new, upload, download, submit)
    run_usage(new, upload, download, submit)
    run_reviews(new, upload, download, submit)
    run_split_links(new, upload, download, submit)
    run_cosmos(new, upload, download, submit)
    run_avd(new, upload, download, submit)
    run_bandwidth(new, upload, download, submit)
    run_grant_review(new, upload, download, submit)
    run_row_grants(new, upload, download, submit)
    run_messaging(new, upload, download, submit)
    run_messaging_base(new, upload, download, submit)
    run_schedule_return(new, upload, download, submit)
    run_redis(new, upload, download, submit)
    run_static_web(new, upload, download, submit)
    run_list_counts(new, upload, download, submit)
    run_list_offers(new, upload, download, submit)
    run_list_usage(new, upload, download, submit)
    run_regions(new, upload, download, submit)
    run_fabric(new, upload, download, submit)
    run_foundry(new, upload, download, submit)
    run_focus_inventory(new, upload, download, submit)
    run_groups(new, upload, download, submit)
    run_allowances(new, upload, download, submit)
    run_capacity_offers(new, upload, download, submit)
    run_offer_search(new, upload, download, submit)
    run_file_shares(new, upload, download, submit)
    run_quote_help(new, upload, download, submit)
    run_quote_editor(new, upload, download, submit)
    run_quote_inventory(new, upload, download, submit)
    run_alternate_units(new, upload, download, submit)
    run_companions(new, upload, download, submit)
    run_overlap(new)
    run_catalog(new, upload, download, submit)
    run_mixed_inventory(new, upload, download, submit)
    run_evidence(new, upload, download, submit)
    run_expiry(new, upload, download, submit)
    run_retail(new, upload, download, submit)
    run_price_search(new, upload, download, submit)
    run_bulk_offers(new, upload, download, submit)
    run_sheet(new, upload, download, submit)
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "1 VM")
    pg.click("#find-types summary")
    pg.fill("#type-search", "VNet")
    pg.press("#type-search", "Enter")
    pg.keyboard.press("Enter")
    assert pg.input_value("#pasted") == "1 VM\nmicrosoft.network/virtualnetworks"
    pg.fill("#type-search", "Workspace")
    assert pg.locator("#type-results button").count() >= 3
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#cancel")
    pg.close()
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
    assert book.sheetnames == ["Summary", "Charges", "Comparison", "Related charges", "Regional costs"]
    assert book["Summary"]["B6"].value == 170
    book.close()
    pg.click("#export")
    pg.select_option("#format", "csv")
    export = download(pg, "#submit")
    assert "MonthlyDeltaUSD" in export.decode("utf-8-sig")
    pg.click("#export")
    pg.click("#edit-inputs")
    assert pg.is_visible("#sheet-table")
    assert not pg.is_checked("#share-rates")
    pg.check("#share-rates")
    assert "2 prices included" in pg.inner_text("#rate-note")
    pg.select_option("#input-format", "csv")
    inputs = download(pg, "#submit")
    priced = list(csv.DictReader(StringIO(inputs.decode("utf-8-sig"))))
    assert [r["USD per unit"] for r in priced] == ["0.5", "0.1"]
    assert priced[0]["SKU"] == "Standard_D2s_v5"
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
    changed = dict(priced[0], Quantity="3")
    changed["USD per unit"] = ""
    upload(pg, "answers.csv", returned_csv([changed]), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="absent"] strong') == "1"
    assert pg.inner_text('[data-group="conflicts"] strong') == "1"
    assert "No changes" in pg.inner_text("#apply-summary")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("[data-choice]")
    submit(pg)
    assert pg.inner_text("#monthly") == "$230.00"
    assert pg.inner_text("#delta") == "+$110.00"
    upload(pg, "duplicates.csv", returned_csv([changed, changed]), "#import")
    pg.locator("#dialog-title", has_text="Check the returned sheet").wait_for()
    assert "Duplicate Planner row ID" in pg.inner_text("#body")
    pg.click("#cancel")
    assert pg.inner_text("#monthly") == "$230.00"
    pg.close()
    pg = new(390)
    pg.click("#first-add")
    # Switch every guide in place to catch stale prices or units from the prior selection.
    broken = pg.evaluate("""() => {
        const byId = id => document.getElementById(id);
        const invalid = [];
        for (const [name, profile] of Object.entries(PlanServices.profiles)) {
            byId('rate').value = '0.25';
            const picker = byId('service');
            picker.value = name;
            picker.dispatchEvent(new Event('change', {bubbles: true}));
            if (picker.value !== name || byId('rate').value || byId('usage').value ||
                byId('sku').value || byId('unit').value !== profile.unit ||
                byId('service-help').getAttribute('href') !== profile.url ||
                byId('lookup').hidden || !byId('lookup-title').textContent ||
                byId('offer-wrap').hidden !== (PlanRetail.options(name).length === 0) ||
                byId('modal').scrollWidth > byId('modal').clientWidth) invalid.push(name);
            for (const button of document.querySelectorAll('#suggestions button')) {
                button.click();
                const field = byId('usage');
                if (!(field.valueAsNumber > 0 && field.checkValidity())) invalid.push(name);
            }
        }
        return invalid;
    }""")
    assert not broken, broken
    pg.click("#cancel")
    pg.click("#browse")
    assert pg.inner_text("#catalog-count") == "135 results"
    pg.fill("#catalog-search", "postgres")
    pg.keyboard.press("Enter")
    assert pg.input_value("#service") == "PostgreSQL Flexible Server"
    assert pg.input_value("#unit") == "server-hour"
    assert pg.input_value("#rate") == pg.input_value("#usage") == ""
    assert "postgres" in pg.get_attribute("#service-help", "href")
    pg.click("#cancel")
    pg.locator("#quick-categories button", has_text="AI").click()
    assert pg.input_value("#catalog-category") == "AI"
    pg.click('[data-mode="plan"]')
    pg.check('#catalog-items input[value="OpenAI"]')
    pg.select_option("#catalog-category", "Networking")
    pg.check('#catalog-items input[value="VPN Gateway"]')
    pg.click("#catalog-chosen")
    assert pg.inner_text("#catalog-count") == "2 results"
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.locator("#lines tr").count() == 2
    assert pg.inner_text("#monthly") == "—"
    pg.click("#browse-more")
    pg.fill("#catalog-search", "Microsoft.App/containerApps")
    pg.click('[data-service="Container Apps"]')
    assert pg.input_value("#unit") == "vCPU-second"
    pg.fill("#rate", "0.00001")
    pg.fill("#usage", "100000")
    submit(pg)
    assert pg.inner_text("#monthly") == "$1.00"
    pg.click("#input-sheet")
    guided = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    assert {guided["Inventory"][f"C{i}"].value for i in range(6, 9)} == {
        "OpenAI",
        "VPN Gateway",
        "Container Apps",
    }
    assert all(guided["Inventory"][f"J{i}"].value is None for i in range(6, 9))
    assert "OpenAI" in [cell.value for cell in guided["Guidance"]["B"]]
    guided.close()
    pg.close()
    pg = new()
    pg.click("#excel-template")
    pg.select_option("#catalog-category", "AI")
    pg.click("#check-all")
    pg.select_option("#catalog-category", "Databases")
    pg.fill("#catalog-search", "Postgres")
    pg.click("#check-all")
    assert pg.inner_text("#catalog-chosen") == "14 selected"
    selection = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    assert selection["Inventory"].max_row == 19
    assert selection["Guidance"].max_row == 19
    selection.close()
    print("Search by alias, category and ARM type, multi-select drafts and guided Excel passed.")
    pg.click("#excel-template")
    pg.click("#check-all")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    assert book.sheetnames == ["Inventory", "Guidance", "Retail offers", "Cost checks", "Regions"]
    offers = list(book["Retail offers"].iter_rows(min_row=6, min_col=2, values_only=True))
    assert len(offers) == pg.evaluate(
        "PlanRetail.rules.length + Object.keys(PlanRetail.linuxUnits).length"
    )
    assert any(row[:3] == ("Managed Disks", "P10 LRS", "disk-month") for row in offers)
    ws = book["Inventory"]
    assert ws.max_row == 5 + 136  # 135 service guides and one custom meter
    assert ws["C6"].value == "Virtual Machines"
    assert ws["C7"].value == "Managed Disks"
    assert book["Guidance"].max_row == ws.max_row
    assert all(ws[f"J{i}"].value is None for i in range(6, ws.max_row + 1))
    ws.delete_rows(8, ws.max_row - 7)
    ws["B6"] = "web"
    ws["F6"] = 4
    assert ws["N5"].value == "Usage basis"
    assert ws["P5"].value == "Quote expires UTC"
    assert any(str(rule.sqref).startswith("N6:N") for rule in ws.data_validations.dataValidation)
    assert ws["N6"].value == "each"
    ws["N6"] = "combined"
    ws["H6"] = 480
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
    pg.click("#input-sheet")
    workbook = download(pg, "#submit")
    upload(pg, "bulk-answers.xlsx", workbook, "#import")
    pg.wait_for_selector("#return-list", timeout=30000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    pg.click("#questions")
    assert "10,000 of 10,000" == pg.inner_text("#question-count")
    pg.fill("#question-search", "Web-9876")
    q = list(csv.DictReader(StringIO(download(pg, "#questions-csv").decode("utf-8-sig"))))
    assert len(q) == 1 and q[0]["Source location"] == "CSV row 9878"
    assert q[0]["Missing field"] == "Price"
    pg.click("#cancel")
    pg.click("#next")
    assert "Web-25" in pg.inner_text("#lines")
    pg.click("#bulk")
    pg.fill("#b-rate", "0.05")
    submit(pg)
    assert pg.inner_text("#monthly") == "$50,000.00", pg.inner_text("#monthly")
    pg.fill("#search", "Web-9876")
    assert pg.locator("#lines tr").count() == 1
    pg.click("#input-sheet")
    assert "10,000 rows" in pg.inner_text("#body")
    pg.click("#input-next")
    assert "Web-10" in pg.inner_text("#sheet-table")
    pg.select_option("#input-format", "csv")
    bulk_draft = download(pg, "#submit")
    upload(pg, "answers.csv", bulk_draft, "#import")
    pg.wait_for_selector("#return-list", timeout=30000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert pg.inner_text("#monthly") == "$50,000.00"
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
    pg.click("#try-list")
    assert pg.is_disabled("#submit")
    assert "1 unresolved" in pg.inner_text("#match-count")
    pg.locator("#unmatched").focus()
    pg.keyboard.press("Space")
    assert pg.locator(".match-line").count() == 1
    pg.select_option('[data-index="2"]', "SQL Database")
    assert pg.locator(".match-line").count() == 5
    assert "database-hour" in pg.inner_text("#match-list")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.locator("#lines tr").count() == 5
    pg.click("#input-sheet")
    assert pg.is_disabled("#share-rates")
    pg.select_option("#input-format", "csv")
    data = download(pg, "#submit")
    sheet_rows = list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))
    assert [r["Quantity"] for r in sheet_rows] == ["4", "4", "", "", "1"]
    assert all(not r["USD per unit"] and not r["Monthly usage"] and r["Usage basis"] == "each" for r in sheet_rows)
    pg.click("#input-sheet")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    ws = book["Inventory"]
    assert "Guidance" in book and ws.max_row == 10
    assert [ws[f"F{i}"].value for i in range(6, 11)] == [4, 4, None, None, 1]
    assert [ws[f"L{i}"].value for i in range(6, 11)] == [r["Planner row ID"] for r in sheet_rows]
    assert all(ws[f"{col}{i}"].value is None for col in "HJ" for i in range(6, 11))
    ws["F8"] = 2
    # The repeated VM labels must follow their IDs even after reordering.
    for a, b in zip(ws[6], ws[10]):
        a.value, b.value = b.value, a.value
    answers = BytesIO()
    book.save(answers)
    for updates in [1, 0]:
        upload(pg, "completed.xlsx", answers.getvalue(), "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="updates"] strong') == str(updates)
        assert pg.inner_text('[data-group="additions"] strong') == "0"
        assert pg.inner_text('[data-group="unchanged"] strong') == str(5 - updates)
        submit(pg)
        assert pg.locator("#lines tr").count() == 5
    draft = json.loads(download(pg, "#save"))
    assert [r["quantity"] for r in draft["project"]["rows"]] == [4, 4, 2, None, 1]
    assert draft["project"]["rows"][2]["origin"] == "List line 3"
    pg.click("#questions")
    assert "11 of 11" == pg.inner_text("#question-count")
    pg.select_option("#question-kind", "usage")
    assert "5 of 11" == pg.inner_text("#question-count")
    pg.fill("#question-search", "SQL")
    single = list(csv.DictReader(StringIO(download(pg, "#questions-csv").decode("utf-8-sig"))))
    assert len(single) == 1
    assert single[0]["Row ID"] == sheet_rows[2]["Planner row ID"]
    assert single[0]["Source location"] == "List line 3"
    pg.locator(".question").first.focus()
    pg.keyboard.press("Enter")
    assert pg.evaluate("document.activeElement.id") == "usage"
    assert pg.input_value("#quantity") == "2"
    pg.fill("#usage", "0")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    assert "Final totals pending" in pg.inner_text("#daily")
    pg.click("#questions")
    assert "10 of 10" == pg.inner_text("#question-count")
    pg.fill("#question-search", "List line 3")
    assert "1 of 10" == pg.inner_text("#question-count")
    pg.click(".question")
    assert pg.evaluate("document.activeElement.id") == "rate"
    assert pg.input_value("#usage") == "0"
    pg.click("#cancel")
    after = json.loads(download(pg, "#save"))
    draft["project"]["rows"][2]["usage"] = 0
    assert draft == after
    pg.click("#paste-more")

    def paste_large(count):
        pg.locator("#pasted").evaluate(
            r"""(el,n) => {
              const data = new DataTransfer();
              data.setData('text/plain', 'VM\n'.repeat(n) + '2 Unlisted\nUnlisted');
              el.select();
              el.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, cancelable:true}));
            }""",
            count,
        )

    paste_large(9998)
    assert "10,000" in pg.inner_text("#error")
    paste_large(9993)
    pg.check("#unmatched")
    assert pg.locator(".match-line").count() == 2
    pg.check("#repeat-9993")
    pg.select_option('[data-index="9993"]', "Custom meter")
    assert pg.is_enabled("#submit")
    pg.keyboard.press("Escape")
    assert pg.locator("#lines tr").count() == 5
    pg.close()
    print(
        "List review, ambiguous names, duplicate groups and cancellation at the row limit passed."
    )
    pg = new()
    pg.click("#examples")
    submit(pg)
    pg.click("#input-sheet")
    assert pg.is_disabled("#share-rates")
    pg.select_option("#input-format", "csv")
    sample = download(pg, "#submit")
    pg.close()
    pg = new()
    upload(pg, "sample.csv", sample)
    pg.wait_for_selector("#confirm-samples")
    assert pg.is_disabled("#submit") and "Sample inputs" in pg.inner_text("#return-list")
    pg.check("#confirm-samples")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    pg.close()
    print("Reordered answers, repeat imports, baseline, sample and question checks passed.")
    pg = new(390)
    pg.click("#paste")
    long_label = "Example group " + "A" * 100
    pg.fill("#pasted", f"1ES Example\n{long_label}\nWorkspace\nWorkspace\nSQL")
    assert long_label in pg.inner_text("#match-list")
    pg.check("#unmatched")
    pg.click("#custom-batch")
    assert "3 unresolved" in pg.inner_text("#match-count")
    assert pg.locator(".workspace-help").count() == 2
    assert pg.locator("#repeat-2").count() == 0
    pg.click("#custom-batch")
    assert "5 unresolved" in pg.inner_text("#match-count")
    pg.click("#custom-batch")
    pg.select_option('[data-index="2"]', "API Center workspace")
    pg.select_option('[data-index="3"]', "Virtual Desktop workspace")
    pg.select_option('[data-index="4"]', "SQL Database")
    submit(pg)
    pg.click("#bulk")
    assert pg.locator("#b-group option").count() == 5
    pg.click("#cancel")
    saved_rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert saved_rows[1]["name"] == long_label
    assert all(r["quantity"] is None and r["rate"] is None for r in saved_rows)
    assert [r["service"] for r in saved_rows[2:4]] == [
        "API Center workspace",
        "Virtual Desktop workspace",
    ]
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
    pg.close()
    # A price from the same VM helper must also respect cloud scope in the fleet editor.
    fleet = browser.new_page()
    fleet.on("pageerror", lambda e: errors.append(str(e)))
    fleet.goto(root.rsplit("/", 1)[0] + "/fleet.html")
    fleet.on("request", lambda r: network.append(r.url))
    fleet.click("#edit")
    original = fleet.input_value("#rate-compute")
    for region in ("chinaeast3", "eastus"):
        price = dict(vm, region=region, fetchedAt=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"))
        fleet.set_input_files(
            "#price-file",
            {"name": "compute.json", "mimeType": "application/json", "buffer": json.dumps(price).encode()},
        )
        if region == "eastus":
            fleet.locator("#vm-note", has_text="eastus").wait_for()
            assert float(fleet.input_value("#rate-compute")) == price["compute"]
            assert fleet.is_hidden("#price-error")
        else:
            fleet.locator("#price-error", has_text="Commercial Cloud").wait_for()
            assert fleet.input_value("#rate-compute") == original
    fleet.close()
    assert not errors, errors[:4]
    assert not network, network[:4]
    browser.close()
    print("No browser errors, uploads or additional web requests during editing.")
