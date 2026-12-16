"""Round-trip dated inventories and verify forecast reports with fictional amounts."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_foundry import _reversed_inventory


def _table(book, name):
    rows = book[name].iter_rows(min_row=5, min_col=2, values_only=True)
    columns = next(rows)
    return (dict(zip(columns, row, strict=True)) for row in rows)


def _held_subscription(new, upload, download, submit):
    header = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,"
        "Usage each,Included units,USD per unit,Rate source,Pricing group,Additional tiers,"
        "Subscription ID,Forecast month,Quote expires UTC"
    )
    start = "r1,Read,Custom meter,eastus,Quoted,1,GB,9,0,0,manual,Storage,"
    for label in ["Prod", ""]:
        pg = new(390)
        expired = f"{header}\n{start}5=2,Dev,2027-03,2020-01-01T00:00:00Z"
        upload(pg, "expired.csv", expired.encode())
        pg.wait_for_selector("#return-list")
        submit(pg)
        pg.click('#lines button[data-do="edit"]')
        assert pg.input_value("#subscription") == "Dev"
        assert pg.input_value("#billing-month") == "2027-03"
        assert "outside its validity window" in pg.inner_text("#price-note")
        pg.fill("#subscription", label)
        assert "Billing details changed" in pg.inner_text("#price-note")
        submit(pg)
        (moved,) = json.loads(download(pg, "#save"))["project"]["rows"]
        assert moved.get("subscription", "") == label
        assert moved["previousRate"]["reason"] == "meter"
        assert moved["previousRate"]["bands"] == "5=2"
        partial = f"{header}\n{start},{label},2027-03,2099-01-01T00:00:00Z"
        upload(pg, "renewal.csv", partial.encode(), "#import")
        pg.wait_for_selector("#return-list")
        assert "missing their tiers" in pg.inner_text("#modal")
        assert pg.inner_text('[data-group="conflicts"] strong') == "0"
        submit(pg)
        assert json.loads(download(pg, "#save"))["project"]["rows"] == [moved]
        pg.close()


def run_billing_exchange(new, upload, download, submit):
    _held_subscription(new, upload, download, submit)
    pg = new(390)
    pg.click("#excel-template")
    pg.fill("#catalog-search", "Virtual Machines")
    pg.click("#check-all")
    template = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    inventory = template["Inventory"]
    headers = [cell.value for cell in inventory[5]]
    for field in ["Subscription", "Billing month"]:
        assert inventory[6][headers.index(field)].number_format == "@"
    template.close()
    # Each account forecasts two months. Four 4-GB rows in each month
    # use one 5-GB grant, leaving 11 GB at a fictional $2/GB.
    header = (
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,"
        "Usage each,Included units,USD per unit,Rate source,Pricing group,Additional tiers,"
        "Subscription,Billing month,Quote reference"
    )
    source = [header]
    for i in range(10000):
        month = "2027-02" if i % 8 < 4 else "2027-03"
        source.append(
            f"r{i},Read {i},Custom meter,eastus,Quoted,1,GB,4,0,0,manual,Storage,5=2,{i // 8:04},{month},Fictional"
        )
    upload(pg, "plan.csv", "\n".join(source).encode())
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "$55,000.00"
    assert "2 billing months" in pg.inner_text("#annual")
    assert "1,250 subscriptions" in pg.inner_text("#billing-summary")
    assert "2,500 pricing groups" in pg.inner_text("#billing-summary")
    pg.click("#input-sheet")
    pg.check("#share-rates")
    data = download(pg, "#submit")
    upload(pg, "reversed.xlsx", _reversed_inventory(data), "#import")
    pg.wait_for_selector("#return-list")
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)

    pg.click("#export")
    report = openpyxl.load_workbook(BytesIO(download(pg, "#submit")), read_only=True)
    periods = list(_table(report, "Billing months"))
    assert [
        (r["Billing month"], r["Charges"], r["Entered total USD"]) for r in periods
    ] == [("2027-02", 5000, 27500), ("2027-03", 5000, 27500)]
    totals = [
        r for r in _table(report, "Pricing groups") if r["Status"] == "Group total"
    ]
    assert (
        len({(r["Billing month"], r["Subscription"]) for r in totals})
        == len(totals)
        == 2500
    )
    assert all(
        (r["Free units"], r["Billed units"], r["Monthly group USD"]) == ("5", "11", 22)
        for r in totals
    )
    first = next(_table(report, "Charges"))
    assert first["Subscription"] == "0000" and first["Billing month"] == "2027-02"
    assert "Annual USD" not in first
    report.close()

    pg.click("#export")
    pg.select_option("#format", "csv")
    report_csv = download(pg, "#submit")
    summary = list(csv.DictReader(StringIO(report_csv.decode("utf-8-sig"))))
    assert summary[-1]["PlanUSD"] == "55000.00" and "AnnualUSD" not in summary[-1]
    assert [r["PlanUSD"] for r in summary if r["Record"] == "Month subtotal"] == [
        "27500.00"
    ] * 2
    saved = download(pg, "#save")
    pg.close()

    # Moving a quote to another agreement must leave it on hold if only
    # the subscription change is approved. All other IDs stay unchanged.
    pg = new(390)
    upload(pg, "forecast.json", saved, "#open")
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    changed = source[1].replace(",0000,", ",New label,")
    upload(pg, "moved.csv", f"{header}\n{changed}".encode(), "#import")
    pg.wait_for_selector("#return-list")
    pg.click('[data-group="conflicts"]')
    pg.locator("#return-list label", has_text="Replace Subscription").locator(
        "input"
    ).check()
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert rows[0]["subscription"] == "New label" and rows[0]["rate"] is None
    assert rows[0]["previousRate"]["bands"] == "5=2"
    assert rows[1:] == json.loads(saved)["project"]["rows"][1:]
    pg.close()
    print(
        "10,000 dated rows retained 2,500 grants and 1,250 subscriptions in Excel, CSV and saved plans. Changed agreement held."
    )
