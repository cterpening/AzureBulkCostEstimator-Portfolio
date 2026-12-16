"""Keep an incomplete returned tier schedule from becoming a free flat quote."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_retail import EXPIRES, _page

WARNING = "returned starting rates are missing their tiers"
REFERENCE = "Example bandwidth quote A"
BLANKS = ("Additional tiers", "Quote reference", "Quote expires UTC", "Manual entry UTC")


def _row(pg, download):
    (row,) = json.loads(download(pg, "#save"))["project"]["rows"]
    return row


def _sheet(pg, download, fmt):
    pg.click("#input-sheet")
    pg.select_option("#input-format", fmt)
    pg.check("#share-rates")
    return download(pg, "#submit")


def _preview(pg, upload, filename, data, conflicts, *, missing=False):
    upload(pg, filename, data, "#import")
    pg.wait_for_selector("#return-list")
    assert (WARNING in pg.inner_text("#modal")) == missing
    assert pg.inner_text('[data-group="conflicts"] strong') == str(conflicts)
    assert not pg.locator("#return-list input:checked").count()
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")


def _select(pg, field):
    label = pg.locator("#return-list label", has_text=field)
    label.locator("input").check()
    return label.inner_text()


def _rename(pg, upload, download, submit):
    pg.click("#first-add")
    pg.select_option("#service", "Static Web Apps")
    pg.fill("#resource", "Example shop bandwidth")
    pg.fill("#region", "eastus2")
    pg.select_option("#offer", label="Standard bandwidth · GB of total bandwidth · graduated")
    pg.fill("#quantity", "1")
    pg.fill("#usage", "250")
    pg.fill("#scope", "Alpha")
    pg.fill("#rate", "0")
    pg.fill("#bands", "100=0.1")
    pg.click("#quote-options summary")
    pg.fill("#quote-ref", REFERENCE)
    pg.fill("#quote-until", EXPIRES)
    submit(pg)
    assert pg.inner_text("#monthly") == "$15.00"
    original = _row(pg, download)
    book = openpyxl.load_workbook(BytesIO(_sheet(pg, download, "xlsx")))
    inventory = book["Inventory"]
    record = {key.value: cell for key, cell in zip(inventory[5], inventory[6], strict=True)}
    assert record["Planner row ID"].value == original["id"]
    assert record["USD per unit"].value == 0 and record["Additional tiers"].value == "100=0.1"
    record["Pricing group"].value = "Beta"
    for field in BLANKS:
        record[field].value = None
    edited = BytesIO()
    book.save(edited)
    book.close()

    # Consent to the new group and the full inherited schedule is required.
    _preview(pg, upload, "group.xlsx", edited.getvalue(), 2)
    rate = _select(pg, "USD unit price")
    assert rate.count("100=0.1") == 2 and rate.count(REFERENCE) == 2
    pg.click("#submit")
    assert pg.is_visible("#error") and "Pricing group" in pg.inner_text("#error")
    _select(pg, "Pricing group")
    submit(pg)
    assert pg.inner_text("#monthly") == "$15.00"
    renamed = _row(pg, download)
    assert renamed == dict(original, scope="Beta")
    return renamed


def _csv(record):
    stream = StringIO()
    writer = csv.DictWriter(stream, fieldnames=record.keys())
    writer.writeheader()
    writer.writerow(record)
    return stream.getvalue().encode("utf-8-sig")


def run_schedule_return(new, upload, download, submit):
    pg = _page(new, 390)
    renamed = _rename(pg, upload, download, submit)
    data = _sheet(pg, download, "csv")
    (record,) = csv.DictReader(StringIO(data.decode("utf-8-sig")))
    assert record["Planner row ID"] == renamed["id"] and record["USD per unit"] == "0"
    record["SKU"] = "Example revised bandwidth"
    for field in BLANKS:
        record[field] = ""
    partial = _csv(record)
    _preview(pg, upload, "offer.csv", partial, 1, missing=True)
    assert "USD unit price" not in pg.inner_text("#return-list")
    _select(pg, "SKU / tier")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    saved = download(pg, "#save")
    (held,) = json.loads(saved)["project"]["rows"]
    assert held["id"] == renamed["id"] and held["sku"] == record["SKU"]
    assert held["rate"] is None and held["source"] == "missing" and held["usage"] == 250
    assert held["previousRate"] == {
        "reason": "meter", "rate": 0, "source": "manual", "bands": "100=0.1",
        "quoteRef": REFERENCE, "quoteUntil": EXPIRES, "checkedAt": renamed["checkedAt"],
    }
    pg.close()

    # A repeated return cannot reactivate only the starting zero after reopening.
    pg = _page(new, 390)
    upload(pg, "held.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    _preview(pg, upload, "offer.csv", partial, 0, missing=True)
    submit(pg)
    assert _row(pg, download) == held and pg.inner_text("#monthly") == "—"

    record["Additional tiers"] = "125=0.4"
    record["Quote reference"] = "Example revision B"
    _preview(pg, upload, "revised.csv", _csv(record), 1)
    assert "125=0.4" in _select(pg, "USD unit price")
    submit(pg)
    revised = _row(pg, download)
    assert revised["id"] == held["id"] and revised["sku"] == held["sku"]
    assert revised["source"] == "manual" and revised["rate"] == 0
    assert revised["bands"] == "125=0.4" and revised["quoteRef"] == "Example revision B"
    assert "previousRate" not in revised and pg.inner_text("#monthly") == "$50.00"
    pg.close()
    print("Excel group rename, held CSV starting rate and confirmed tier correction passed.")
