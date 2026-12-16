"""Check Windows desktop session host compute with fictional VM meters offline."""

import json
from io import BytesIO
from urllib.parse import parse_qs, urlsplit

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price, _response

SERVICE = "Virtual Desktop"
SIZE = "Standard_D2s_v5"
WIN11 = "Windows 11 " + SIZE
WIN10 = "Windows 10 " + SIZE
SERVER = "Windows Server " + SIZE
COMPUTE = dict(
    _price(801, 0.25),
    serviceName="Virtual Machines",
    serviceFamily="Compute",
    productName="Virtual Machines Dsv5 Series",
    armSkuName=SIZE,
    skuName="D2s v5",
    meterName="D2s v5",
    unitOfMeasure="1 Hour",
)
LICENSED = dict(
    COMPUTE,
    meterId=_price(802)["meterId"],
    productName="Virtual Machines Dsv5 Series Windows",
    unitPrice=0.75,
    retailPrice=0.75,
)
SPOT = dict(
    COMPUTE,
    meterId=_price(803)["meterId"],
    meterName="D2s v5 Spot",
    unitPrice=0.01,
    retailPrice=0.01,
)


def _editor(new, download, submit):
    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", SERVICE)
    pg.fill("#region", "eastus")
    pg.fill("#quantity", "4")
    pg.fill("#usage", "100")
    pg.click("#lookup summary")
    assert pg.input_value("#unit") == "VM-hour"
    help_text = pg.inner_text("#lookup-help")
    assert "Windows Server" in help_text and "Linux" in help_text
    for unsupported in (SIZE, SERVER):
        pg.fill("#sku", unsupported)
        assert pg.is_disabled("#vm-url")
        pg.fill("#json-rate", _response(COMPUTE))
        pg.click("#apply-price")
        assert pg.is_visible("#error") and pg.input_value("#rate") == ""
    assert pg.is_hidden("#host-os")
    pg.fill("#sku", SIZE)
    assert pg.is_visible("#host-os") and pg.input_value("#host-os") == ""
    pg.select_option("#host-os", "Windows 11")
    assert pg.input_value("#sku") == WIN11 and pg.is_enabled("#vm-url")
    for invalid in (
        _response(SPOT, LICENSED),
        _response(COMPUTE, COMPUTE),
        _response(dict(COMPUTE, armSkuName="Standard_D4s_v5")),
    ):
        pg.fill("#json-rate", invalid)
        pg.click("#apply-price")
        assert pg.is_visible("#error") and pg.input_value("#rate") == ""
    pg.fill("#json-rate", _response(LICENSED, COMPUTE, SPOT))
    pg.click("#apply-price")
    assert pg.input_value("#sku") == WIN11 and pg.input_value("#rate") == "0.25"
    assert COMPUTE["meterId"] in pg.inner_text("#price-note")
    assert "$100.00" in pg.inner_text("#preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$100.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    (priced,) = json.loads(download(pg, "#save"))["project"]["rows"]
    assert priced["sku"] == WIN11 and priced["source"] == "lookup"

    # Changing the desktop OS must require a fresh decision even if the
    # two supported versions use the same underlying ARM size.
    pg.click('#lines button[data-do="edit"]')
    assert pg.input_value("#host-os") == "Windows 11"
    pg.select_option("#host-os", "Windows 10")
    assert pg.input_value("#sku") == WIN10
    assert not pg.input_value("#rate") and "excluded" in pg.inner_text("#price-note")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    (held,) = json.loads(download(pg, "#save"))["project"]["rows"]
    assert held["id"] == priced["id"] and held["sku"] == WIN10
    assert held["rate"] is None and held["source"] == "missing"
    assert held["previousRate"]["reason"] == "meter"
    assert held["previousRate"]["matchedMeter"] == COMPUTE["meterId"]
    pg.close()


def _sorted_inputs(pg, download, rows):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    offers = book["Retail offers"].iter_rows(min_row=6, min_col=2, values_only=True)
    host = next(r for r in offers if r[0] == SERVICE and r[2] == "VM-hour")
    assert host[1] == WIN11 and host[5] == "1 Hour"
    assert "Windows 10" in host[4] and "Linux" in host[4]
    sheet = book["Inventory"]
    headers = [cell.value for cell in sheet[5]]
    records = list(sheet.iter_rows(min_row=6))
    for cells, row in zip(records, rows, strict=True):
        record = dict(zip(headers, (cell.value for cell in cells), strict=True))
        assert record["Planner row ID"] == row["id"]
        assert record["SKU"] == row["sku"] and record["Service"] == SERVICE
        assert record["Billing unit"] == "VM-hour"
        assert record["Matched meter ID"] == row.get("matchedMeter")
        assert record["USD per unit"] == row["rate"]
    for i in range(len(records) // 2):
        for left, right in zip(records[i], records[-1 - i], strict=True):
            left.value, right.value = right.value, left.value
    stream = BytesIO()
    book.save(stream)
    book.close()
    return stream.getvalue()


def run_avd(new, upload, download, submit):
    _editor(new, download, submit)
    pg = _page(new, 390)
    source = (
        "Name,Service,Region,SKU,Unit,Quantity,Monthly usage,Usage basis\n"
        f"Pool A,{SERVICE},eastus,{WIN11},VM-hour,2,10,each\n"
        f"Pool B,{SERVICE},eastus,{WIN10},VM-hour,3,40,combined\n"
        f"Pool C,{SERVICE},eastus,{WIN11},VM-hour,1,20,each\n"
        f"Unknown OS,{SERVICE},eastus,{SIZE},VM-hour,3,80,each\n"
        f"Server,{SERVICE},eastus,{SERVER},VM-hour,2,100,each\n"
    )
    upload(pg, "desktop.csv", source.encode())
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    draft = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [row["sku"] for row in draft] == [WIN11, WIN10, WIN11, SIZE, SERVER]
    pg.click("#retail")
    meters = [
        {"service": SERVICE, "region": "eastus", "sku": sku, "unit": "VM-hour"}
        for sku in (WIN11, WIN10)
    ]
    assert json.loads(download(pg, "#retail-requests")) == {
        "kind": "azure-retail-requests-v1",
        "meters": meters,
    }
    # The public queries must use the ARM size alone. No links are opened.
    urls = pg.locator("#retail-list details a").evaluate_all(
        "links => links.map(a => a.href)"
    )
    assert len(urls) == 2 and urls[0] == urls[1]
    filters = parse_qs(urlsplit(urls[0]).query)["$filter"][0]
    assert (
        "serviceName eq 'Virtual Machines'" in filters
        and f"armSkuName eq '{SIZE}'" in filters
    )
    results = [
        {"request": request, "item": COMPUTE, "checkedAt": CHECKED}
        for request in reversed(meters)
    ]
    response = {"kind": "azure-retail-results-v1", "results": results}
    upload(pg, "compute.json", json.dumps(response).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "3 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 20 + 40 + 20 VM-hours at $0.25. The two unverified rows stay open.
    assert pg.inner_text("#monthly") == "$20.00"
    saved = download(pg, "#save")
    project = json.loads(saved)["project"]
    updated = project["rows"]
    for i, (before, row) in enumerate(zip(draft, updated, strict=True)):
        if i < 3:
            assert row == dict(
                before,
                source="lookup",
                rate=0.25,
                checkedAt=CHECKED,
                validUntil=EXPIRES,
                matchedMeter=COMPUTE["meterId"],
            )
        else:
            assert row == before and row["rate"] is None
    sheet = _sorted_inputs(pg, download, updated)
    pg.close()

    pg = _page(new, 390)
    upload(pg, "desktop.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"] == project
    upload(pg, "desktop.xlsx", sheet, "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "5"
    submit(pg)
    assert pg.inner_text("#monthly") == "$20.00"
    assert json.loads(download(pg, "#save"))["project"] == project
    pg.close()
    print(
        "Virtual Desktop OS selection, compute price holds and sorted returns passed."
    )
