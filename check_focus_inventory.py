"""Bulk FOCUS meter confirmation and editable forecast returns with fictional data."""

import csv
import json
from io import StringIO

from check_reviews import _csv, _rows

# Each control differs from the main billing signature by just one field.
# The negative price ID belongs to a second charge on the first resource.
CONTROLS = (
    {"price": "-2"},
    {"type": "Snapshot"},
    {"service": "Storage Accounts"},
    {"charge": "Premium SSD Managed Disks - P20 LRS"},
    {"unit": "1/Day"},
    {"regions": "westus"},
)
MATCHED = 10000 - len(CONTROLS)
QUOTE = "Synthetic disk quote"
SERVICE = "Managed Disks"


def _source(i):
    source = {
        "view": "meter",
        "resource": f"/d/{i if i != MATCHED else 0}",
        "price": "disk-001",
        "type": "Disk",
        "service": "Virtual Machines",
        "charge": "Premium SSD Managed Disks - P10 LRS",
        "unit": "1/Month",
        "regions": "eastus",
        "resources": 1,
        "lines": 2 if i == 0 else 1,
    }
    if i >= MATCHED:
        source.update(CONTROLS[i - MATCHED])
    return source


def _fixture():
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "ProviderName",
            "ResourceId",
            "SkuPriceId",
            "ResourceType",
            "ServiceName",
            "ChargeDescription",
            "PricingUnit",
            "RegionId",
            "PricingQuantity",
            "BilledCost",
        ]
    )
    writer.writerow(
        [
            "Other",
            "/not-in-plan",
            "other",
            "Other",
            "Other",
            "Other",
            "1",
            "eastus",
            1,
            8,
        ]
    )
    for i in range(10000):
        s = _source(i)
        # Historical billing amounts must never prefill a new forecast.
        for _ in range(s["lines"]):
            writer.writerow(
                [
                    "Microsoft",
                    s["resource"],
                    s["price"],
                    s["type"],
                    s["service"],
                    s["charge"],
                    s["unit"],
                    s["regions"],
                    777,
                    456,
                ]
            )
    return output.getvalue().encode()


def _map(pg):
    button = pg.locator('[data-focus-map="0"]')
    if not button.is_visible():
        pg.locator("#focus-items details summary").first.click()
    button.press("Enter")
    assert pg.is_disabled("#focus-apply")
    pg.select_option("#focus-service", SERVICE)
    assert pg.input_value("#focus-unit") == "disk-month"
    assert "Source unit 1/Month" in pg.inner_text("#focus-unit-check")
    assert "Forecast unit disk-month" in pg.inner_text("#focus-unit-check")
    assert pg.inner_text("#focus-scope").startswith("1 row")
    assert not pg.is_checked("#focus-all")
    pg.press("#focus-all", "Space")
    assert f"{MATCHED:,}" in pg.inner_text("#focus-scope")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.press("#focus-apply", "Enter")
    assert f"{MATCHED:,}" in pg.inner_text("#focus-summary")


def _inventory(pg, download):
    _map(pg)
    pg.click("#focus-undo")
    assert "0 mapped" in pg.inner_text("#focus-summary")
    before = _csv(download(pg, "#focus-csv"))
    assert len(before) == 10000
    assert all(
        r["Service"] == "Confirm meter" and not r["Billing unit"] for r in before
    )
    ids = [r["Planner row ID"] for r in before]
    assert all(ids) and len(set(ids)) == 10000
    _map(pg)
    # Switching views must not leak the bulk mapping or lose the original IDs.
    pg.select_option("#focus-view", "resource")
    assert "9,999 unpriced rows" in pg.inner_text("#focus-summary")
    assert pg.is_hidden("#focus-undo") and not pg.locator("[data-focus-map]").count()
    pg.select_option("#focus-view", "meter")
    pg.check("#focus-pending")
    assert pg.inner_text("#focus-range") == "1–5 of 6"
    pg.click("#focus-next")
    assert pg.inner_text("#focus-range") == "6–6 of 6"
    pg.fill("#focus-search", "-2")
    assert pg.inner_text("#focus-range") == "1–1 of 1"
    pg.locator("#focus-items details summary").first.click()
    pg.click(f'[data-focus-map="{MATCHED}"]')
    assert pg.is_hidden("#focus-all")
    pg.select_option("#focus-service", SERVICE)
    pg.click("#focus-apply")
    assert pg.inner_text("#focus-range") == "No matches"
    pg.click("#focus-undo")
    assert pg.inner_text("#focus-range") == "1–1 of 1"
    assert f"{MATCHED:,} mapped" in pg.inner_text("#focus-summary")
    # The preview now shows just one line. Downloads and submission use all.
    records = _csv(download(pg, "#focus-csv"))
    assert [r["Planner row ID"] for r in records] == ids
    for i, r in enumerate(records):
        s = _source(i)
        assert r["Service"] == (SERVICE if i < MATCHED else "Confirm meter")
        assert r["Billing unit"] == ("disk-month" if i < MATCHED else "")
        assert r["Source resource ID"] == s["resource"]
        assert r["Source price ID"] == ("'-2" if i == MATCHED else s["price"])
        assert r["Region"] == s["regions"]
        assert all(
            not r[k]
            for k in (
                "SKU",
                "Quantity",
                "Monthly usage",
                "USD per unit",
                "Rate source",
                "Retail meter ID",
            )
        )
    return records


def _answers(records):
    for record in records[:MATCHED]:
        record.update(
            {
                "Quantity": "1",
                "Monthly usage": "1",
                "SKU": "P10 LRS",
                "USD per unit": "2.25",
                "Rate source": "manual",
                "Quote reference": QUOTE,
            }
        )
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=records[0].keys())
    writer.writeheader()
    writer.writerows(reversed(records))
    return output.getvalue().encode()


def _return(pg, upload, download, submit, records):
    answers = _answers(records)
    initial = _rows(pg, download)
    assert len(initial) == 10000
    for i, (r, record) in enumerate(zip(initial, records, strict=True)):
        assert r["id"] == record["Planner row ID"] and r["inventorySource"] == _source(
            i
        )
        assert r["service"] == record["Service"] and r["unit"] == record["Billing unit"]
        assert r["quantity"] is r["usage"] is r["rate"] is None
    expected = [
        dict(
            r,
            sku="P10 LRS",
            quantity=1,
            usage=1,
            rate=2.25,
            source="manual",
            quoteRef=QUOTE,
        )
        if i < MATCHED
        else r
        for i, r in enumerate(initial)
    ]
    for updates in (MATCHED, 0):
        upload(pg, "forecasts.csv", answers, "#import")
        pg.wait_for_selector("#return-list", timeout=45000)
        for group, count in (
            ("updates", updates),
            ("unchanged", 10000 - updates),
            ("conflicts", 0),
            ("additions", 0),
            ("absent", 0),
        ):
            assert pg.inner_text(f'[data-group="{group}"] strong') == f"{count:,}"
        submit(pg)
        # Six deliberately different source signatures still need a meter.
        assert pg.inner_text("#sum-label") == "Priced subtotal"
        assert pg.inner_text("#monthly") == f"${MATCHED * 2.25:,.2f}"
        assert _rows(pg, download) == expected
    return expected


def _summary(new, upload, download, submit):
    pg = new(390)
    body = (
        "ProviderName,ResourceId,SkuPriceId,ResourceType,ServiceName,ChargeDescription,PricingUnit,RegionId\n"
        "Microsoft,/disk/1,1,Disk,Virtual Machines,Capacity,GB,East US\n"
        "Microsoft,/disk/1,2,Disk,Virtual Machines,Operations,Transactions,East US\n"
    )
    upload(pg, "small.csv", body.encode(), "#drop")
    pg.select_option("#focus-view", "resource")
    submit(pg)
    pg.locator('#lines button[data-do="edit"]').first.click()
    assert pg.input_value("#region") == "eastus"
    pg.fill("#custom", "Quoted disk bundle")
    pg.fill("#unit", "bundle")
    pg.fill("#quantity", "1")
    pg.fill("#usage", "1")
    pg.fill("#rate", "25")
    submit(pg)
    assert pg.inner_text("#monthly") == "$25.00"
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    pg.click("#review-charges")
    assert pg.inner_text("#review-label") == "FOCUS charge coverage"
    pg.select_option("#review-action", "exclude")
    assert pg.is_disabled("#submit")
    pg.fill("#review-reason", "Fictional bundle includes capacity and transactions.")
    submit(pg)
    if pg.is_visible("#cancel"):
        pg.click("#cancel")
    assert pg.inner_text("#sum-label") == "Monthly estimate"
    assert _rows(pg, download)[0]["inventorySource"]["charge"] == "Multiple"
    pg.close()


def run_focus_inventory(new, upload, download, submit):
    _summary(new, upload, download, submit)
    pg = new(390)
    upload(pg, "focus.csv", _fixture(), "#drop")
    pg.wait_for_selector("#focus-view")
    assert pg.input_value("#focus-view") == "meter"
    records = _inventory(pg, download)
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    rows = _return(pg, upload, download, submit, records)
    first = rows[0]
    pg.locator(
        f'#lines tr[data-id="{first["id"]}"] button[data-do="edit"]'
    ).first.click()
    pg.locator(".source-info details summary").click()
    assert "/d/0" in pg.inner_text(".source-info")
    assert "disk-001" in pg.inner_text(".source-info")
    pg.fill("#quantity", "2")
    submit(pg)
    assert pg.inner_text("#monthly") == f"${(MATCHED + 1) * 2.25:,.2f}"
    rows[0] = dict(first, quantity=2)
    data = download(pg, "#save")
    assert json.loads(data)["project"]["rows"] == rows
    pg.close()

    pg = new(390)
    upload(pg, "forecasts.json", data, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert _rows(pg, download) == rows
    pg.close()
    print(
        "10,000 FOCUS pairs retained their sources through mapping, undo, two sorted CSV returns and an editor change."
    )
