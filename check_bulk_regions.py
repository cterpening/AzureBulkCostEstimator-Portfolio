"""Verify location selection, spreadsheet guidance and bulk editing offline."""

import csv
import json
from collections import Counter
from contextlib import closing
from io import BytesIO, StringIO

import openpyxl

from check_retail import CHECKED, _page, _price


def _commercial_lookup(new, upload, download, submit):
    """Keep all 71 regions usable, with no sovereign location in a retail request."""
    pg = _page(new, 390)
    places = pg.evaluate("PlanRegions.entries")
    quote_only = {
        "usgovarizona", "usgovtexas", "usgovvirginia", "usdodcentral", "usdodeast",
        "chinaeast", "chinaeast2", "chinaeast3", "chinanorth", "chinanorth2", "chinanorth3",
    }
    assert {p["code"] for p in places if p["cloud"] != "Public"} == quote_only
    public = {p["code"] for p in places} - quote_only
    assert len(public) == 60
    source = "Name,Service,SKU,Region,Quantity,Monthly usage,Usage basis,Unit\n" + "".join(
        f"Disk {i},Managed Disks,P10 LRS,{p['name']},2,1,each,disk-month\n"
        for i, p in enumerate(places)
    )
    upload(pg, "disks.csv", source.encode())
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    pg.click("#retail")
    requests = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(requests) == 60 and {r["region"] for r in requests} == public
    pg.select_option("#retail-tab", "missing")
    assert pg.is_hidden("#retail-requests")
    notices = pg.locator("#retail-list .retail-group").all_inner_texts()
    pg.click("#retail-next")
    notices.extend(pg.locator("#retail-list .retail-group").all_inner_texts())
    assert len(notices) == 11
    for region in quote_only:
        (notice,) = [text for text in notices if f" · {region} · " in text]
        assert "Commercial Cloud" in notice and "quote" in notice.lower()

    pg.select_option("#retail-tab", "ready")
    results = [
        {
            "request": req,
            "item": dict(_price(10, 0.5), armRegionName=req["region"]),
            "checkedAt": CHECKED,
        }
        for req in requests
    ]
    response = {"kind": "azure-retail-results-v1", "results": results}
    upload(pg, "fictional.json", json.dumps(response).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    submit(pg)
    assert pg.inner_text("#monthly") == "$60.00"
    before = json.loads(download(pg, "#save"))["project"]["rows"]
    assert {row["region"] for row in before if row["rate"] is None} == quote_only

    # Return deliberately redacted inputs with quotes only in the 11 blanks.
    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    data = download(pg, "#submit").decode("utf-8-sig")
    records = list(csv.DictReader(StringIO(data)))
    for record in records:
        assert not record["USD per unit"]
        if record["Region"] in quote_only:
            record["USD per unit"] = "1.25"
            record["Quote reference"] = "Fictional " + record["Region"]
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=records[0].keys())
    writer.writeheader()
    writer.writerows(reversed(records))
    upload(pg, "quotes.csv", output.getvalue().encode(), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="updates"] strong') == "11"
    assert pg.inner_text('[data-group="unchanged"] strong') == "60"
    submit(pg)
    assert pg.inner_text("#monthly") == "$87.50"
    after = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(after) == 71
    for old, row in zip(before, after, strict=True):
        if old["region"] in quote_only:
            assert row == dict(old, rate=1.25, source="manual", quoteRef="Fictional " + old["region"])
        else:
            assert row == old and row["source"] == "lookup"
    pg.close()
    print("60 commercial price requests and 11 separate manual quotes passed.")


def _full_inventory(new, upload, download, submit):
    """Independently price 10,000 rows and reconcile every regional subtotal."""
    pg = new()
    places = pg.evaluate("PlanRegions.entries")
    assert len(places) == 71
    expected, counts = Counter(), Counter()
    lines = ["Name,Service,Region,Quantity,Monthly usage,Usage basis,Price,Unit"]
    for i in range(10000):
        place = places[i % len(places)]
        reading = "704,combined" if i % 2 else "176,each"
        cents = i % 19 + 1
        lines.append(f"Fictional {i},VM,{place['name']},4,{reading},{cents / 100:.2f},hour")
        expected[place["code"]] += 704 * cents
        counts[place["code"]] += 1
    upload(pg, "fictional.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#submit:enabled", timeout=45000)
    submit(pg)
    total = sum(expected.values())
    assert pg.inner_text("#monthly") == f"${total / 100:,.2f}"
    assert pg.inner_text("#region-summary") == "71 locations · 0 blank"
    assert pg.inner_text("#coverage-summary") == "50,000 open · 0 linked · 0 excluded"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#view-regions")
    assert "10,000 rows" in pg.inner_text("#regional-subtotal")
    assert pg.is_visible("#regional-pages")
    pg.click("#regional-next")
    assert pg.inner_text("#regional-range") == "13–24 of 71"
    pg.click("#cancel")
    pg.click("#export")
    with closing(openpyxl.load_workbook(BytesIO(download(pg, "#submit")), read_only=True)) as report:
        results = {}
        for row in report["Regional costs"].iter_rows(min_row=6, min_col=2, values_only=True):
            region, count, missing, reviews, samples, dollars = row
            assert region not in results and count == counts[region]
            assert missing == samples == 0 and reviews == count * 5
            results[region] = round(dollars * 100)
        assert results == expected
    pg.close()
    print(f"10,000 rows, 50,000 open checks and 71 Excel subtotals reconciled to ${total / 100:,.2f}.")


def run_regions(new, upload, download, submit):
    pg = new(390)
    pg.click("#first-add")
    assert pg.locator("#regions option").count() == 77
    pg.fill("#region", "Saudi Arabia East")
    assert "Preview" in pg.inner_text("#location-help")
    pg.fill("#region", "China East 3")
    assert "Restricted" in pg.inner_text("#location-help")
    pg.fill("#sku", "Standard_D2s_v5")
    pg.click("#lookup summary")
    assert pg.is_disabled("#vm-url")
    assert "Commercial Cloud" in pg.inner_text("#lookup-status")
    pg.fill("#region", "New Zealand North")
    pg.fill("#sku", "Standard_D2s_v5")
    assert pg.input_value("#region") == "newzealandnorth"
    assert pg.is_enabled("#vm-url")
    pg.click("#cancel")
    pg.click("#paste")
    pg.fill("#pasted", "4 VMs | East US 2\n4 managed disks\n1 VM | Global")
    pg.fill("#list-region", "Canada Central")
    assert pg.locator("#list-regions option").count() == 71
    assert "canadacentral" in pg.inner_text("#match-list")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")))
    source = book["Inventory"]
    assert [source[f"D{i}"].value for i in range(6, 9)] == ["eastus2", "canadacentral", "Global"]
    assert book["Review"]["E6"].value == "4 VMs | East US 2"
    assert list(book.defined_names["RegionCodes"].destinations) == [("Regions", "$B$6:$B$82")]
    assert any(v.type == "list" and "D6" in v and v.formula1 == "RegionCodes"
               for v in source.data_validations.dataValidation)
    region_codes = list(book["Regions"].iter_rows(min_row=6, min_col=2, max_col=5, values_only=True))
    assert len(region_codes) == 77
    assert ("uaecentral", "UAE Central", "Public", "Restricted") in region_codes
    assert ("southeastasia3", "Southeast Asia 3", "Public", "Preview") in region_codes
    book.close()
    submit(pg)
    assert [r["region"] for r in json.loads(download(pg, "#save"))["project"]["rows"]] == [
        "eastus2", "canadacentral", "Global"]
    pg.close()

    pg = new(390)
    source = "Name,Service,Quantity,Hours each,Price,Region\n" + "".join(
        f"Web {i},VM,4,176,0.25,{location}\n"
        for i, location in enumerate(["East US"] * 31 + ["East US 2", "", "Global"])
    )
    upload(pg, "regions.csv", source.encode())
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    assert pg.inner_text("#monthly") == "$5,984.00"
    pg.click("#view-regions")
    assert "34 rows" in pg.inner_text("#regional-subtotal")
    assert pg.locator(".region-cost").count() == 4
    assert "$5,456.00" in pg.locator(".region-cost").first.inner_text()
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.locator(".region-cost").first.click()
    assert pg.inner_text("#clear-region").startswith("eastus ")
    assert "31" in pg.inner_text("#range")
    pg.click("#set-regions")
    assert pg.input_value("#region-source") == "" and pg.is_disabled("#submit")
    pg.select_option("#region-source", "*")
    pg.fill("#region-target", "UK South")
    assert "31 to change" in pg.inner_text("#region-preview")
    assert "31 prices on hold" in pg.inner_text("#region-preview")
    assert pg.is_disabled("#submit")
    pg.click("#region-next")
    assert "Web 4" in pg.inner_text("#region-examples")
    pg.check("#region-confirm")
    pg.fill("#region-target", "UK West")
    assert not pg.is_checked("#region-confirm")
    pg.check("#region-confirm")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$528.00"
    assert "31 prices held" in pg.inner_text("#warning")
    pg.click("#clear-region")
    pg.click("#set-regions")
    pg.fill("#region-target", "Australia East")
    assert "1 to change" in pg.inner_text("#region-preview")
    assert not pg.is_visible("#region-confirm")
    submit(pg)
    assert pg.inner_text("#monthly") == "$352.00"
    pg.click("#set-regions")
    pg.select_option("#region-source", "*")
    pg.fill("#region-target", "West Europe")
    assert "1 protected" in pg.inner_text("#region-preview")
    pg.click("#cancel")
    pg.click("#view-regions")
    pg.select_option("#regional-filter", "missing")
    assert "32 incomplete" in pg.inner_text("#regional-subtotal")
    pg.fill("#regional-search", "UK West")
    assert pg.locator(".region-cost").count() == 1
    assert "31 incomplete" in pg.inner_text("#regional-list")
    pg.click("#cancel")
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(rows) == 34 and len({r["id"] for r in rows}) == 34
    assert [r["region"] for r in rows] == ["ukwest"] * 31 + ["eastus2", "australiaeast", "Global"]
    assert all(r["rate"] is None and r["previousRate"]["rate"] == 0.25 for r in rows[:31])
    assert rows[31]["rate"] == rows[-1]["rate"] == 0.25
    pg.close()
    print("Region workbook choices, exact filters, mobile subtotals and bulk repricing across pages passed.")
    _commercial_lookup(new, upload, download, submit)
    _full_inventory(new, upload, download, submit)
