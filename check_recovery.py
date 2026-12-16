"""Offline recovery estimates on a phone with an expiring Migrate quote."""

import json
from io import BytesIO

import openpyxl

from check_retail import CHECKED, EXPIRES, _page, _price, _response

ASR = "Site Recovery"
MIGRATE = "Azure Migrate"
BLOB = "Blob Storage"
HOT = "GPv2 Hot LRS"
INTER = "Different region within the same continent"
PROTECTED = "VM replicated to Azure after its first 31 days"
QUOTE = "Fictional extended replication offer"
GROUP = "Example Hot LRS"
BANDS = "51200=0.02 | 512000=0.01"

# Service, SKU, unit, quantity, usage, fictional cents per unit, meter ID.
# Cache operations and independent general account traffic are distinct
# readings that share underlying API meters.
OFFERS = {
    "protected": (ASR, PROTECTED, "instance-month", 1, 2.5, 28, 1210),
    "migrate": (
        MIGRATE,
        "Extended server replication",
        "instance-month",
        2,
        1,
        125,
        None,
    ),
    "transfer": ("Bandwidth", INTER, "GB inter-region outbound", 1, 625, 2, 1211),
    "cache-read": (BLOB, HOT + " read", "10K replication operations", 1, 30, 4, 1212),
    "cache-write": (
        BLOB,
        HOT + " write",
        "10K replication operations",
        1,
        150,
        8,
        1213,
    ),
    "capacity": (BLOB, HOT, "GB-month", 1, 400, 3, 1214),
    "workflow": (
        "Logic Apps",
        "Workflow blobs " + HOT,
        "GB-month of workflow storage",
        1,
        112,
        3,
        1214,
    ),
    "read": (BLOB, HOT, "10K read operations", 1, 7.5, 4, 1212),
    "write": (BLOB, HOT, "10K write operations", 1, 2, 8, 1213),
}
QUERIES = (
    "protected",
    "transfer",
    "cache-read",
    "cache-write",
    "capacity",
    "read",
    "write",
)


def _answer(role):
    *_, cents, key = OFFERS[role]
    item = _price(key, cents / 100)
    if role == "protected":
        return _response(
            dict(
                item,
                serviceName="Azure Site Recovery",
                productName="Azure Site Recovery",
                skuName="Azure",
                meterName="VM Replicated to Azure",
                unitOfMeasure="1/Month",
                armRegionName="Global",
            )
        )
    if role == "transfer":
        return _response(
            dict(
                item,
                serviceName="Bandwidth",
                productName="Rtn Preference: MGN",
                productId="DZH318Z0BNVX",
                skuName="Standard",
                meterName="Standard Inter-Region Data Transfer",
                unitOfMeasure="1 GB",
            )
        )
    storage = role == "capacity"
    meter = (
        "Hot LRS Data Stored"
        if storage
        else "Hot Read Operations"
        if role.endswith("read")
        else "Hot LRS Write Operations"
    )
    item.update(
        productName="General Block Blob v2",
        productId="DZH318Z0BPH7",
        skuName="Hot LRS",
        meterName=meter,
        unitOfMeasure="1 GB/Month" if storage else "10K",
        isPrimaryMeterRegion=False,
    )
    local = [item]
    if storage:
        local.extend(
            dict(item, tierMinimumUnits=lower, retailPrice=price, unitPrice=price)
            for lower, price in [(51200, 0.02), (512000, 0.01)]
        )
    # Same-region primary, different product identity for each band.
    paired = [
        dict(r, productName=BLOB, productId="DZH318Z0BNZJ", isPrimaryMeterRegion=True)
        for r in reversed(local)
    ]
    return _response(*local, *paired)


def _rows(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _starter(new, download, submit):
    pg = _page(new, 390)
    pg.click("#paste")
    pg.fill(
        "#pasted",
        f"1 {ASR} | Global | {PROTECTED} | instance-month\n"
        f"1 {MIGRATE} | eastus | Extended server replication | instance-month",
    )
    pg.click("#extras-summary")
    for service in (ASR, MIGRATE):
        labels = ["Replica storage", "Replication transactions"]
        if service == ASR:
            labels.append("Replication egress")
        for label in labels:
            option = pg.locator("#meter-options label", has_text=label)
            option.locator(f'input[data-parent="{service}"]').check()
    book = openpyxl.load_workbook(BytesIO(download(pg, "#list-excel")), read_only=True)
    inv = book["Inventory"]
    header = [c.value for c in inv[5]]
    records = [
        dict(zip(header, line, strict=True))
        for line in inv.iter_rows(min_row=6, values_only=True)
    ]
    book.close()
    submit(pg)
    rows = _rows(pg, download)
    assert len(records) == len(rows) == 7
    by_id = {r["id"]: r for r in rows}
    for record in records:
        row = by_id[record["Planner row ID"]]
        assert (
            record["Service"] == row["service"]
            and record["Billing unit"] == row["unit"]
        )
        if row["service"] in (ASR, MIGRATE):
            units = {by_id[c["link"]]["unit"] for c in row["checks"]}
            expected = {"GB-month", "10K replication operations"}
            if row["service"] == ASR:
                expected.add("GB inter-region outbound")
            assert units == expected
        else:
            assert row["service"] in (BLOB, "Bandwidth")
            assert row["quantity"] is None and row["usage"] is None
    pg.close()


def _inventory():
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group,Quote reference,Quote expires UTC,Manual entry UTC"
    ]
    expected = {}
    for index in range(1250):
        for role in (
            "protected",
            "migrate",
            "transfer",
            "cache-read",
            "cache-write",
            "capacity",
            "workflow",
            "read" if index % 2 == 0 else "write",
        ):
            service, sku, unit, n, usage, cents, key = OFFERS[role]
            row_id = f"example-{index:04d}-{role}"
            region = "Global" if role == "protected" else "eastus"
            scope = GROUP if role in ("capacity", "workflow") else ""
            evidence = (
                f"1.25,manual,,{QUOTE},{EXPIRES},{CHECKED}"
                if not key
                else f",,{scope},,,"
            )
            lines.append(
                f"{row_id},Example {index} {role},{service},{region},{sku},{n},{unit},{usage},0,{evidence}"
            )
            expected[row_id] = (
                service,
                sku,
                region,
                n,
                unit,
                usage,
                cents / 100,
                scope,
                _price(key)["meterId"] if key else None,
            )
    return "\n".join(lines).encode(), expected


def _lookup(pg, submit):
    pg.click("#retail")
    for index, role in enumerate(QUERIES):
        if index == 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(index % 6)
        summary = group.locator("summary")
        if role == "capacity":
            assert (
                summary.locator("strong").inner_text()
                == f"Blob Storage · {HOT} · eastus"
            )
            assert "2,500 rows" in summary.inner_text()
        else:
            _, sku, unit, *_ = OFFERS[role]
            assert sku in summary.inner_text() and unit in summary.inner_text()
        summary.click()
        if role == "capacity":
            names = group.locator("[data-shared-features]").inner_text()
            assert (
                f"{HOT} (1,250)" in names and f"Workflow blobs {HOT} (1,250)" in names
            )
        group.locator("textarea").fill(_answer(role))
    assert pg.inner_text("#retail-pasted") == "Review 7 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth") and pg.is_disabled(
        "#submit"
    )
    pg.check("#retail-all")
    assert "8,750 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)


def _sorted_book(data, rows):
    source = openpyxl.load_workbook(BytesIO(data), read_only=True)
    original = list(source["Inventory"].values)
    source.close()
    assert len(original) == 10005
    headers = original[4]
    usage = headers.index("Monthly usage")
    output = openpyxl.Workbook(write_only=True)
    sheet = output.create_sheet("Inventory")
    for line in original[:5]:
        sheet.append(line)
    for line, row in zip(reversed(original[5:]), reversed(rows), strict=True):
        record = dict(zip(headers, line, strict=True))
        assert (
            record["Planner row ID"] == row["id"]
            and record["Billing unit"] == row["unit"]
        )
        if row.get("scope"):
            assert (
                record["Additional tiers"] == BANDS and record["Pricing group"] == GROUP
            )
        if row["service"] == MIGRATE:
            assert (
                record["Quote reference"] == QUOTE
                and record["Quote expires UTC"] == EXPIRES
            )
        # One more workflow GB-month should use the last shared tier.
        if row["id"] == "example-1249-workflow":
            line = list(line)
            line[usage] += 1
        sheet.append(line)
    result = BytesIO()
    output.save(result)
    return result.getvalue()


def run_recovery(new, upload, download, submit):
    _starter(new, download, submit)
    pg = _page(new, 390)
    data, expected = _inventory()
    upload(pg, "recovery.csv", data)
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    _lookup(pg, submit)
    # Per group: 2.5 paid protected VMs, two quoted migration months,
    # 625 compressed GB, 300k cache reads and 1.5M cache writes.
    # Alternating sets have separate 75k reads or 20k writes. Price
    # (400 + 112) x 1,250 GB-months once across three capacity tiers.
    cents = (
        1250 * (70 + 250 + 1250 + 120 + 1200)
        + 625 * (30 + 16)
        + 51200 * 3
        + 460800 * 2
        + 128000
    )
    assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    rows = _rows(pg, download)
    assert len(rows) == 10_000
    assert {
        r["id"]: (
            r["service"],
            r["sku"],
            r["region"],
            r["quantity"],
            r["unit"],
            r["usage"],
            r["rate"],
            r.get("scope", ""),
            r.get("matchedMeter"),
        )
        for r in rows
    } == expected
    for r in rows:
        if r["service"] == MIGRATE:
            assert (
                r["source"] == "manual"
                and r["quoteUntil"] == EXPIRES
                and r["quoteRef"] == QUOTE
            )
        else:
            assert r["source"] == "lookup" and r["validUntil"] == EXPIRES
        if r.get("scope"):
            assert r["bands"] == BANDS
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _sorted_book(download(pg, "#submit"), rows)
    upload(pg, "sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)
    rows[-2]["usage"] += 1
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == f"${(cents + 1) / 100:,.2f}"
    pg.clock.fast_forward(60000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    for old, current in zip(rows, expired, strict=True):
        assert old["id"] == current["id"] and old["usage"] == current["usage"]
        assert current["rate"] is None and current["source"] == "missing"
        previous = current["previousRate"]
        assert previous["reason"] == "expired"
        for k in ("source", "rate", "matchedMeter", "bands", "quoteRef", "quoteUntil"):
            assert previous.get(k) == old.get(k)
    pg.close()
    print(
        "Recovery, Migrate quotes, regional transfers and shared storage survived sorted Excel, a tier edit and expiry across 10,000 rows."
    )
