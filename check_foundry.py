"""Offline Foundry hosted session pricing with fictional rates and usage."""

import json
from io import BytesIO

import openpyxl

from check_retail import _page, _price, _response


def _hosted(number, meter, rate):
    return dict(
        _price(number, rate),
        serviceName="Foundry Tools",
        productName="Foundry Agents",
        skuName="Hosted",
        meterName=meter,
        unitOfMeasure="1 Hour",
    )


CPU = _hosted(911, "Hosted vCPU Usage", 0.125)
MEMORY = _hosted(912, "Hosted Memory Usage", 0.0325)


def _reversed_inventory(data, count=10_000):
    # Simulate sorting the editable inventory before sending it back.
    source = openpyxl.load_workbook(BytesIO(data), read_only=True)
    rows = list(source["Inventory"].values)
    source.close()
    assert len(rows) == count + 5
    outgoing = openpyxl.Workbook(write_only=True)
    sheet = outgoing.create_sheet("Inventory")
    for row in rows[:5]:
        sheet.append(row)
    for row in reversed(rows[5:]):
        sheet.append(row)
    stream = BytesIO()
    outgoing.save(stream)
    return stream.getvalue()


def run_foundry(new, upload, download, submit):
    pg = _page(new, 390)
    lines = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source,Pricing group"
    ]
    expected = {}
    for i in range(5000):
        # A single active session per deployment with 1 vCPU and 2 GiB.
        hours = i % 5 + 1
        for role, unit, usage, offer in (
            ("CPU", "vCPU-hour", hours, CPU),
            ("memory", "GiB-hour", 2 * hours, MEMORY),
        ):
            key = f"agent-{i}-{role}"
            sku = f"Hosted agent {role}"
            lines.append(
                f"{key},Agent {i},Foundry Agent Service,eastus,{sku},1,{unit},{usage},0,,,{role}"
            )
            expected[key] = (
                sku,
                unit,
                usage,
                role,
                offer["meterId"],
                offer["retailPrice"],
            )
    upload(pg, "agents.csv", "\n".join(lines).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    groups = pg.locator("#retail-list details")
    assert groups.count() == 2
    for group in groups.all():
        group.locator("summary").click()

    # Both offers use the same API SKU and the same hourly unit. Swapping
    # the two responses must leave all rows unpriced.
    for unit, wrong in (("vCPU-hour", MEMORY), ("GiB-hour", CPU)):
        groups.filter(has_text=unit).locator("textarea").fill(_response(wrong))
    pg.click("#retail-pasted")
    assert pg.locator("[data-price]").count() == 0 and pg.is_hidden("#submit")
    pg.click("#retail-reset")
    for unit, offer in (("GiB-hour", MEMORY), ("vCPU-hour", CPU)):
        group = groups.filter(has_text=unit)
        group.locator("summary").click()
        group.locator("textarea").fill(_response(offer))
    pg.press("#retail-pasted", "Enter")
    assert pg.locator("[data-price]").count() == 2 and pg.is_disabled("#submit")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    # 15,000 vCPU-hours at $0.125 plus 30,000 GiB-hours at $0.0325.
    assert pg.inner_text("#monthly") == "$2,850.00"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(saved) == 10_000 and all(r["source"] == "lookup" for r in saved)
    assert {
        r["id"]: (
            r["sku"],
            r["unit"],
            r["usage"],
            r["scope"],
            r["matchedMeter"],
            r["rate"],
        )
        for r in saved
    } == expected

    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "reversed.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert json.loads(download(pg, "#save"))["project"]["rows"] == saved
    assert pg.inner_text("#monthly") == "$2,850.00"
    pg.close()
    print(
        "Foundry CPU and memory stayed distinct across 10,000 rows and a reversed workbook."
    )
