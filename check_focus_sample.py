"""Run WEB-11 against the pinned public FOCUS 1.0 sample in local Chromium.

Use python check_focus_sample.py --live with the browser test dependencies.
The only external read is an anonymous, hash-checked GitHub sample. No Azure
lookups, real inventories or persistent sample files are used.
"""

import argparse
import csv
import gzip
import hashlib
import json
import re
from collections import defaultdict
from io import BytesIO, StringIO, TextIOWrapper
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

import openpyxl
from playwright.sync_api import sync_playwright

PIN = "adbdd17a132984d6e8583c149c236d2199c3f5bc"
FILENAME = "focus_sample_100000.csv.gz"
BASE = "https://raw.githubusercontent.com/FinOps-Open-Cost-and-Usage-Spec/FOCUS-Sample-Data"
SIZE = 9_173_495
DIGEST = "76e9158659d40cdef0fecfe6fbc8b874a438ef9fb440205b9190ed1600bf6f8a"


def _sample():
    with urlopen(f"{BASE}/{PIN}/FOCUS-1.0/{FILENAME}", timeout=60) as response:
        data = response.read(SIZE + 1)
    if len(data) != SIZE or hashlib.sha256(data).hexdigest() != DIGEST:
        raise ValueError(
            "Unexpected FOCUS archive. Check the pinned commit and digest."
        )
    return data


PAGE = (Path(__file__).resolve().parent / "docs/index.html").as_uri()
FIELDS = {
    "view": "Source grouping",
    "resource": "Source resource ID",
    "price": "Source price ID",
    "type": "Source resource type",
    "service": "Source service",
    "charge": "Source charge",
    "unit": "Source pricing unit",
    "regions": "Source regions",
    "resources": "Source resource count",
    "lines": "Source rows",
}


def _reference(data):
    """Independently group the pinned CSV. Ignore all usage and price amounts."""
    with gzip.GzipFile(fileobj=BytesIO(data)) as compressed:
        rows = []
        for number, r in enumerate(
            csv.DictReader(TextIOWrapper(compressed, encoding="utf-8-sig")), 1
        ):
            if r["ProviderName"] == "Microsoft":
                rows.append(r)
    assert number == 100000 and len(rows) == 4964
    result = {}
    for view, keys, expected in (
        ("type", ["ResourceType"], 45),
        ("resource", ["ResourceId"], 546),
        ("meter", ["ResourceId", "SkuPriceId"], 1770),
    ):
        groups = defaultdict(list)
        for r in rows:
            groups[tuple(r[k] for k in keys)].append(r)
        assert len(groups) == expected
        result[view] = {}
        for key, members in groups.items():
            values = {}
            for name, field in (
                ("type", "ResourceType"),
                ("service", "ServiceName"),
                ("charge", "ChargeDescription"),
                ("unit", "PricingUnit"),
            ):
                entries = {r[field] for r in members}
                if view == "meter":
                    assert len(entries) == 1
                values[name] = entries.pop() if len(entries) == 1 else "Multiple"
            result[view][key] = {
                **values,
                "view": view,
                "resource": key[0] if view != "type" else "",
                "price": key[1] if view == "meter" else "",
                "regions": " | ".join(sorted({r["RegionId"] for r in members})),
                "resources": len({r["ResourceId"] for r in members}),
                "lines": len(members),
            }
    return result


def _download(pg, button):
    with pg.expect_download() as result:
        pg.click(button)
    download = result.value
    data = download.path().read_bytes()
    download.delete()
    return data


def _upload(pg, button, name, data):
    with pg.expect_file_chooser() as choice:
        pg.click(button)
    choice.value.set_files(
        {"name": name, "mimeType": "application/octet-stream", "buffer": data}
    )
    pg.wait_for_selector("#modal", state="visible")


def _sheet(data):
    book = openpyxl.load_workbook(BytesIO(data), read_only=True)
    try:
        records = book["Inventory"].iter_rows(min_row=5)
        header = [cell.value for cell in next(records)]
        result = []
        for cells in records:
            assert not any(c.data_type == "f" for c in cells)
            for field in ("Planner row ID", "Source resource ID", "Source price ID"):
                value = cells[header.index(field)].value
                assert value is None or isinstance(value, str)
            row = ["" if c.value is None else str(c.value) for c in cells]
            result.append(dict(zip(header, row, strict=True)))
        return result
    finally:
        book.close()


def _source_key(s):
    if s["view"] == "type":
        return (s["type"],)
    if s["view"] == "resource":
        return (s["resource"],)
    return (s["resource"], s["price"])


def _check_view(pg, expected):
    raw = _download(pg, "#focus-csv")
    records = list(csv.DictReader(StringIO(raw.decode("utf-8-sig"))))
    workbook = _download(pg, "#focus-excel")
    sheet = _sheet(workbook)
    assert len(records) == len(sheet) == len(expected)
    assert list(records[0])[-len(FIELDS) :] == list(FIELDS.values())
    pg.click("#submit")
    pg.wait_for_selector("#modal", state="hidden")
    rows = json.loads(_download(pg, "#save"))["project"]["rows"]
    assert len(rows) == len(expected)
    by_id = {r["id"]: r for r in rows}
    assert len(by_id) == len(rows)
    assert {_source_key(r["inventorySource"]) for r in rows} == set(expected)
    for r in rows:
        src = r["inventorySource"]
        assert src == expected[_source_key(src)]
        assert r["service"] == "Confirm meter" and not r["sku"] and not r["unit"]
        assert r["quantity"] is r["usage"] is r["rate"] is None
        assert r["source"] == "missing" and r["included"] == 0
        location = src["regions"]
        # EUAP is not in the commercial region list. Preserve its source
        # spelling but leave the billing location open for verification.
        assert r["region"] == (
            "" if " | " in location or location == "eastus2euap"
            else "Global" if location == "global" else location
        )
    for table in (records, sheet):
        assert {r["Planner row ID"] for r in table} == set(by_id)
        for record in table:
            r = by_id[record["Planner row ID"]]
            assert record["Resource name"] == r["name"]
            assert record["Region"] == r["region"]
            assert record["Service"] == "Confirm meter"
            assert all(
                not record[name]
                for name in (
                    "SKU",
                    "Quantity",
                    "Billing unit",
                    "USD per unit",
                    "Rate source",
                )
            )
            assert not record.get("Retail meter ID")
            assert not record[
                "Monthly usage" if "Monthly usage" in record else "Usage each"
            ]
            for key, column in FIELDS.items():
                value = str(r["inventorySource"][key])
                # Negative identifiers must remain text in Excel. CSV protects
                # spreadsheet readers with an apostrophe on the leading minus.
                if key == "price" and value == "-2" and table is records:
                    value = "'-2"
                assert record[column] == value, column
    assert pg.inner_text("#monthly") == "—"
    returned = _returned(pg, workbook, 0, len(expected), "answers.xlsx")
    assert {r["id"]: r for r in returned} == by_id
    return by_id, records, raw


def _csv(rows):
    text = StringIO()
    writer = csv.DictWriter(text, fieldnames=rows[0].keys())
    writer.writeheader()
    writer.writerows(rows)
    return text.getvalue().encode()


def _returned(pg, data, updates, unchanged, filename="answers.csv"):
    _upload(pg, "#import", filename, data)
    pg.wait_for_selector("#return-list")
    for key, count in (
        ("updates", updates),
        ("unchanged", unchanged),
        ("conflicts", 0),
        ("additions", 0),
        ("absent", 0),
    ):
        assert pg.inner_text(f'[data-group="{key}"] strong').replace(",", "") == str(
            count
        ), key
    pg.click("#submit")
    pg.wait_for_selector("#modal", state="hidden")
    return json.loads(_download(pg, "#save"))["project"]["rows"]


def _correct(pg, by_id, records):
    conflicts = {i for i, r in by_id.items() if " | " in r["inventorySource"]["regions"]}
    assert len(conflicts) == 3
    unknown = {i for i, r in by_id.items() if r["inventorySource"]["regions"] == "eastus2euap"}
    assert {i for i,r in by_id.items() if not r["region"]} == conflicts | unknown
    corrected = {}
    for record in records:
        # Only single, recognizable Premium SSD charges. Do not copy
        # historical usage or prices into a forecast.
        label = re.fullmatch(
            r"Premium SSD Managed Disks - (P\d+ LRS) - .+", record["Source charge"]
        )
        if label and record["Source resource type"] == "Disk":
            sku = label.group(1)
            record.update(
                {"Service": "Managed Disks", "SKU": sku, "Billing unit": "disk-month"}
            )
            corrected[record["Planner row ID"]] = sku
    assert len(corrected) == 46
    answers = _csv(list(reversed(records)))
    for updates in (len(corrected), 0):
        rows = _returned(pg, answers, updates, 546 - updates)
        assert len(rows) == 546 and {r["id"] for r in rows} == set(by_id)
        assert {r["id"] for r in rows if not r["region"]} == conflicts | unknown
        for row in rows:
            key = row["id"]
            expected = by_id[key]
            if key in corrected:
                expected = dict(
                    expected,
                    service="Managed Disks",
                    sku=corrected[key],
                    unit="disk-month",
                )
            assert row == expected


def _meters(pg, by_id, records, raw):
    lines = [r["inventorySource"] for r in by_id.values()]
    vm = [s for s in lines if s["service"] == "Virtual Machines"]
    kv = [s for s in lines if s["service"] == "Key Vault"]
    assert sum(s["lines"] for s in vm) == 330
    assert (
        sum(
            s["lines"]
            for s in vm
            if s["type"] == "Disk" and "Managed Disks" in s["charge"]
        )
        == 207
    )
    assert sum(s["lines"] for s in kv) == 62
    assert sum(s["lines"] for s in kv if "Defender" in s["charge"]) == 48
    assert sum(s["price"] == "-2" for s in lines) == 1
    rows = _returned(pg, raw, 0, 1770)
    assert {r["id"]: r for r in rows} == by_id
    bad = next(
        r for r in records if r["Source resource type"] == "Disk" and r["Region"]
    )
    for change, message in (
        (
            {"Billing unit": "hour", "USD per unit": "1", "Rate source": "manual"},
            "Confirm the billable service",
        ),
        ({"Source price ID": "wrong-price-id"}, "Source details differ"),
    ):
        _upload(pg, "#import", "invalid.csv", _csv([{**bad, **change}]))
        pg.locator("#body", has_text=message).wait_for()
        pg.click("#cancel")
    rows = json.loads(_download(pg, "#save"))["project"]["rows"]
    assert {r["id"]: r for r in rows} == by_id


def verify(data):
    reference = _reference(data)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        requests, errors = [], []
        for view, expected in reference.items():
            pg = browser.new_page(
                viewport={"width": 390, "height": 900}, accept_downloads=True
            )
            pg.set_default_timeout(30000)
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.on(
                "request",
                lambda r: (
                    requests.append(r.url)
                    if r.url.startswith(("http:", "https:"))
                    else None
                ),
            )
            pg.route(re.compile("^https?://"), lambda route: route.abort())
            pg.goto(PAGE)
            _upload(pg, "#drop", FILENAME, data)
            pg.wait_for_selector("#focus-view")
            assert pg.input_value("#focus-view") == "meter"
            if view != "meter":
                pg.select_option("#focus-view", view)
            assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
            by_id, records, raw = _check_view(pg, expected)
            if view == "resource":
                _correct(pg, by_id, records)
            if view == "meter":
                _meters(pg, by_id, records, raw)
            pg.close()
            assert not requests and not errors
        browser.close()
    print(
        "WEB-11 verified 4,964 Microsoft records. 45 type counts, 546 resources and 1,770 resource and price pairs survived CSV, Excel and plan export. Two corrected returns retained 546 IDs and three open regions."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Download the pinned public FOCUS sample.",
    )
    cli.parse_args()
    try:
        verify(_sample())
    except HTTPError as exc:
        raise SystemExit(
            f"GitHub returned HTTP {exc.code}. No retry attempted."
        ) from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
