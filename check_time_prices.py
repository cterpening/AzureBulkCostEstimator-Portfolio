"""Preserve hourly and monthly retail prices on second and day readings."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_retail import _page, _price, _response

ARC = dict(
    _price(901, 5),
    serviceName="Azure Update Manager",
    productName="Azure Update Manager",
    skuName="Basic",
    meterName="Basic Server",
    armRegionName="Global",
)
CPU = dict(
    _price(902, 0.025),
    serviceName="Container Instances",
    productName="Container Instances",
    skuName="Standard",
    meterName="Standard vCPU Duration",
    unitOfMeasure="1 Hour",
)


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _edit(pg, row):
    pg.locator(f'#lines tr[data-id="{row["id"]}"] button[data-do="edit"]').first.click()


def _individual(pg, download, submit):
    pg.click("#first-add")
    pg.select_option("#service", "Update Manager")
    pg.select_option("#offer", label="Arc after benefits · server-day · Global")
    pg.fill("#region", "Global")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "7")
    pg.fill("#json-rate", _response(ARC))
    pg.click("#apply-price")
    assert pg.inner_text("#lookup-amount") == "$5 per 31 server-days"
    assert pg.is_hidden("#rate") and not pg.input_value("#rate")
    assert "$2.26" in pg.inner_text("#preview")
    assert "31 server-days" in pg.inner_text("#preview")
    submit(pg)
    assert "$5 per 31 server-days" in pg.inner_text("#lines")
    arc = _rows(pg, download)[0]
    assert (arc["priceUnits"], arc["rate"]) == (31, 5)
    _edit(pg, arc)
    pg.fill("#quantity", "4")
    assert "$4.52" in pg.inner_text("#preview")
    pg.fill("#sku", "Another offer")
    assert "31 original units" in pg.inner_text("#price-note")
    assert pg.is_visible("#rate") and not pg.input_value("#rate")
    pg.click("#cancel")

    pg.click("#add")
    pg.select_option("#service", "Container Instances")
    pg.select_option("#offer", label="Standard · vCPU-second")
    pg.fill("#region", "eastus")
    pg.fill("#quantity", "1")
    pg.fill("#usage", "720")
    pg.click("#group-options summary")
    pg.fill("#scope", "CPU test")
    pg.fill("#json-rate", _response(CPU))
    pg.click("#apply-price")
    assert pg.inner_text("#lookup-amount") == "$0.025 per 3,600 vCPU-seconds"
    assert "$0.025 per 3,600 vCPU-seconds" in pg.inner_text("#tier-detail")
    # 720 * 0.025 / 3600 is exactly half a cent. A rounded 9-decimal
    # per-second rate would have made this row appear free.
    assert "$0.01" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$2.27"
    rows = _rows(pg, download)
    assert (rows[1]["priceUnits"], rows[1]["rate"]) == (3600, 0.025)
    return rows


def _inputs(pg, download, fmt):
    pg.click("#input-sheet")
    pg.select_option("#input-format", fmt)
    assert "Lookup price USD" not in pg.inner_text("#sheet-table")
    pg.check("#share-rates")
    assert "Lookup price USD" in pg.inner_text("#sheet-table")
    assert "Units per price" in pg.inner_text("#sheet-table")
    return download(pg, "#submit")


def _returns(pg, rows, upload, download, submit):
    data = _inputs(pg, download, "csv")
    records = list(csv.DictReader(StringIO(data.decode("utf-8-sig"))))
    assert [r["Units per price"] for r in records] == ["31", "3600"]
    assert [r["Lookup price USD"] for r in records] == ["5", "0.025"]
    assert all(not r["USD per unit"] for r in records)
    upload(pg, "inputs.csv", data, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "2"
    submit(pg)

    book = openpyxl.load_workbook(BytesIO(_inputs(pg, download, "xlsx")))
    sheet = book["Inventory"]
    for cells, row in zip([sheet[6], sheet[7]], rows, strict=True):
        record = dict(zip((c.value for c in sheet[5]), cells, strict=True))
        assert record["Planner row ID"].value == row["id"]
        assert record["USD per unit"].value is None
        assert record["Lookup price USD"].value == row["rate"]
        assert record["Units per price"].value == row["priceUnits"]
        if row["unit"] == "server-day":
            record["Monthly usage"].value = 14
    for a, b in zip(sheet[6], sheet[7], strict=True):
        a.value, b.value = b.value, a.value
    edited = BytesIO()
    book.save(edited)
    book.close()
    for changed in (True, False):
        upload(pg, "usage.xlsx", edited.getvalue(), "#import")
        pg.wait_for_selector("#return-list")
        assert pg.inner_text('[data-group="unchanged"] strong') == (
            "1" if changed else "2"
        )
        if changed:
            pg.locator("#return-list label", has_text="Monthly usage").locator(
                "input"
            ).check()
        submit(pg)
        assert _rows(pg, download) == [dict(rows[0], usage=14), rows[1]]
        assert pg.inner_text("#monthly") == "$4.53"
    return edited.getvalue()


def _manual(pg, rows, download, submit):
    _edit(pg, rows[0])
    pg.focus("#replace-rate")
    pg.keyboard.press("Enter")
    assert pg.is_visible("#rate") and not pg.input_value("#rate")
    assert pg.inner_text("#rate-label") == "USD per server-day"
    pg.fill("#rate", "0.25")
    assert "$7.00" in pg.inner_text("#preview")
    submit(pg)
    arc = _rows(pg, download)[0]
    assert arc["source"] == "manual" and arc["rate"] == 0.25
    assert "priceUnits" not in arc and "matchedMeter" not in arc

    _edit(pg, rows[1])
    pg.clock.fast_forward(60_000)
    assert "3,600 original units" in pg.inner_text("#price-note")
    assert pg.is_visible("#rate") and not pg.input_value("#rate")
    pg.click("#cancel")
    assert pg.inner_text("#monthly") == "$7.00"
    pg.click("#bulk")
    pg.select_option("#b-group", "1")
    pg.fill("#b-rate", "0.01")
    assert "vCPU-second" in pg.inner_text("#b-quote-warning")
    assert pg.is_disabled("#submit")
    pg.check("#b-quote-confirm")
    submit(pg)
    assert pg.inner_text("#monthly") == "$14.20"
    cpu = _rows(pg, download)[1]
    assert cpu["source"] == "manual" and cpu["rate"] == 0.01
    assert "priceUnits" not in cpu and "previousRate" not in cpu


def _bulk(new, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.select_option("#paste-kind", "table")
    data = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group\n"
        + "\n".join(
            f"job-{i},Sample job {i},Container Instances,eastus,Standard,1,vCPU-second,7200,0,,,Compute"
            for i in range(10_000)
        )
    )
    pg.locator("#pasted").evaluate(
        """(input, value) => {
            const clip = new DataTransfer();
            clip.setData("text/plain", value);
            input.dispatchEvent(new ClipboardEvent("paste", {clipboardData:clip, cancelable:true}));
        }""",
        data,
    )
    submit(pg)
    pg.wait_for_selector("#return-list", timeout=30_000)
    submit(pg)
    pg.click("#retail")
    group = pg.locator("#retail-list details")
    assert group.count() == 1
    group.locator("summary").click()
    group.locator("textarea").fill(_response(CPU))
    group.locator("[data-read]").click()
    pg.wait_for_selector("[data-price]")
    assert "$0.025 per 3,600 vCPU-seconds" in pg.inner_text("#retail-list")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 72,000,000 seconds are 20,000 hours. A pre-rounded per-second
    # rate of 0.000006944 would incorrectly give $499.97 for this group.
    assert pg.inner_text("#monthly") == "$500.00"
    rows = _rows(pg, download)
    assert len(rows) == 10_000
    for i, row in enumerate(rows):
        assert row["id"] == f"job-{i}" and row["usage"] == 7200
        assert row["priceUnits"] == 3600 and row["rate"] == 0.025
        assert row["matchedMeter"] == CPU["meterId"]
    pg.click("#bulk")
    pg.check("#overwrite")
    pg.fill("#b-rate", "0.001")
    assert "10,000 converted lookups" in pg.inner_text("#b-quote-warning")
    assert pg.is_disabled("#submit")
    assert "$72,000.00" in pg.inner_text("#b-preview")
    pg.check("#b-quote-confirm")
    submit(pg)
    assert pg.inner_text("#monthly") == "$72,000.00"
    manual = _rows(pg, download)
    assert len(manual) == len(rows)
    for before, after in zip(rows, manual, strict=True):
        assert before["id"] == after["id"] and after["source"] == "manual"
        assert (
            after["rate"] == 0.001
            and "priceUnits" not in after
            and "matchedMeter" not in after
        )
    pg.close()


def run_time_prices(new, upload, download, submit):
    pg = _page(new, 390)
    rows = _individual(pg, download, submit)
    detached = _returns(pg, rows, upload, download, submit)
    saved = download(pg, "#save")
    pg.close()

    pg = _page(new, 390)
    upload(pg, "prices.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert _rows(pg, download) == [dict(rows[0], usage=14), rows[1]]
    assert pg.inner_text("#monthly") == "$4.53"
    _manual(pg, rows, download, submit)
    pg.close()

    pg = _page(new, 390)
    upload(pg, "detached.xlsx", detached)
    pg.wait_for_selector("#return-list")
    submit(pg)
    held = _rows(pg, download)
    assert all(row["rate"] is None for row in held)
    assert [r["previousRate"]["priceUnits"] for r in held] == [3600, 31]
    pg.close()
    _bulk(new, download, submit)
    print(
        "Arc days and container seconds retained exact prices through edits, workbook returns and 10,000 rows."
    )
