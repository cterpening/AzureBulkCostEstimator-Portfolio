"""Offline mobile Azure DevOps checks using synthetic Global retail and quote data."""

import json
from io import BytesIO

import openpyxl

from check_devops_prices import RUNNERS
from check_retail import CHECKED, EXPIRES, _page, _price
from check_reviews import _rows

DEVOPS = "Azure DevOps"
PIPELINES = "Azure Pipelines"
SECURITY = "GitHub Advanced Security"
BANDS = "2=0.8 | 10=0.4 | 100=0.2 | 1000=0.1"
QUOTE = "Fictional agreement for bundled security"


def _fixtures():
    rows, answers, cost = [], [], 0

    def add(
        service, sku, unit, product, api_sku, meter, measure, cents, usage, api=DEVOPS
    ):
        nonlocal cost
        request = {"service": service, "sku": sku, "unit": unit, "region": "Global"}
        item = dict(
            _price(500 + len(answers), cents / 100),
            serviceName=api,
            productName=product,
            skuName=api_sku,
            meterName=meter,
            unitOfMeasure=measure,
            armRegionName="Global",
        )
        for daily in (False, True) if unit in {"user-month", "job-month"} else (False,):
            if daily:
                request = dict(
                    request, sku=sku + " (daily)", unit=unit.replace("-month", "-day")
                )
            answer = {"request": request, "item": item, "checkedAt": CHECKED}
            answers.append(answer)
            row = dict(
                request,
                quantity=1,
                usage=usage,
                included=0,
                rate=None,
                source="missing",
            )
            rows.append(row)
            if product == "Azure Artifacts":
                row["scope"] = "All feeds in one organization"
                answer["tiers"] = [
                    dict(
                        item, tierMinimumUnits=start, retailPrice=price, unitPrice=price
                    )
                    for start, price in [(8, 0.4), (98, 0.2), (998, 0.1)]
                ]
            else:
                cost += (usage * cents + 15) // 31 if daily else usage * cents

    add(
        DEVOPS,
        "Basic after entitlements and 5 free seats",
        "user-month",
        "Azure Repos and Boards (Basic)",
        "Basic",
        "Basic User",
        "1/Month",
        107,
        7,
    )
    add(
        "Test Plans",
        "Basic + Test Plans after trial and entitlements",
        "user-month",
        "Azure Test Plans",
        "Standard",
        "Standard User",
        "1/Month",
        231,
        11,
    )
    for name, rate in [("Microsoft-hosted", 410), ("Self-hosted", 220)]:
        add(
            PIPELINES,
            name + " paid parallel job after grants",
            "job-month",
            PIPELINES,
            name + " CI/CD",
            name + " CI/CD Concurrent Job",
            "1/Month",
            rate,
            5,
        )
    for i, size in enumerate(RUNNERS, 1):
        add(
            PIPELINES,
            "GitHub-hosted " + size,
            "agent-minute",
            PIPELINES,
            size,
            size + " Job",
            "1/Minute",
            i,
            20 + i,
        )
    for charge, api_sku, rate in [
        ("Code Security", "Code Scanning for AzDO", 154),
        ("Secret Protection", "Secret Scanning for AzDO", 239),
    ]:
        add(
            DEVOPS,
            charge + " (AzDO active committers)",
            charge + " committer-month",
            SECURITY,
            api_sku,
            api_sku + " Committer",
            "1/Month",
            rate,
            17,
            "GitHub",
        )
    for sku, product, cents in [
        ("Copilot code review (AzDO)", "GitHub Copilot for AzDO", 2),
        ("Copilot Autofix (AzDO Code Security)", SECURITY, 3),
    ]:
        add(
            DEVOPS,
            sku,
            "GitHub AI credit",
            product,
            "AI Credit for AzDO",
            "AI Credit for AzDO GAC",
            "1",
            cents,
            35,
            "GitHub",
        )
    add(
        DEVOPS,
        "Artifacts storage (constant 31 days)",
        "GiB-month",
        "Azure Artifacts",
        "Standard",
        "Standard Data Stored",
        "1 GB/Month",
        80,
        1,
    )
    # One grant and one set of gross thresholds across every feed.
    feeds = 10_000 - len(rows)
    rows.extend(rows[-1].copy() for _ in range(feeds - 1))
    cost += 8 * 80 + 90 * 40 + 900 * 20 + (feeds - 1000) * 10
    rows.append(
        {
            "service": DEVOPS,
            "sku": "Legacy bundled security",
            "unit": "bundled committer-month",
            "region": "Global",
            "quantity": 1,
            "usage": 3,
            "included": 0,
            "source": "manual",
            "rate": 7.25,
            "quoteRef": QUOTE,
            "quoteUntil": EXPIRES,
            "checkedAt": CHECKED,
        }
    )
    cost += 3 * 725
    for i, r in enumerate(rows):
        r.update(id=f"dev-{i:05d}", name=f"Workload {i:05d}")
    plan = {
        "version": 1,
        "baseline": None,
        "project": {"name": "Example DevOps", "budget": None, "rows": rows},
    }
    return plan, answers, cost


def _sorted_book(pg, download, rows):
    pg.click("#input-sheet")
    pg.select_option("#input-format", "xlsx")
    pg.check("#share-rates")
    book = openpyxl.load_workbook(BytesIO(download(pg, "#submit")))
    sheet = book["Inventory"]
    headers = [c.value for c in sheet[5]]
    cells = list(sheet.iter_rows(min_row=6, max_row=10005))
    for line, r in zip(cells, rows, strict=True):
        rec = dict(zip(headers, (c.value for c in line), strict=True))
        assert rec["Planner row ID"] == r["id"] and rec["Billing unit"] == r["unit"]
        if r.get("priceUnits"):
            assert rec["Units per price"] == 31 and rec["Lookup price USD"] == r["rate"]
            assert rec["USD per unit"] is None
        if r.get("bands"):
            assert (
                rec["Pricing group"] == r["scope"] and rec["Additional tiers"] == BANDS
            )
        if r.get("quoteRef"):
            assert (
                rec["Quote reference"] == QUOTE and rec["Quote expires UTC"] == EXPIRES
            )
    # Change just one feed and sort all 10,000 rows by ID descending.
    usage = "Monthly usage" if "Monthly usage" in headers else "Usage each"
    cells[-2][headers.index(usage)].value = 4
    for a, b in zip(cells[:5000], reversed(cells[5000:]), strict=True):
        for x, y in zip(a, b, strict=True):
            x.value, y.value = y.value, x.value
    output = BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()


def run_devops(new, upload, download, submit):
    pg = _page(new, 390)
    plan, answers, cents = _fixtures()
    upload(pg, "devops.json", json.dumps(plan).encode(), "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    pg.click("#retail")
    requests = json.loads(download(pg, "#retail-requests"))["meters"]
    assert len(requests) == 19 and requests == [a["request"] for a in answers]
    result = {"kind": "azure-retail-results-v1", "results": list(reversed(answers))}
    upload(pg, "results.json", json.dumps(result).encode(), "#retail-load")
    pg.wait_for_selector("[data-price]")
    pg.check("#retail-all")
    assert "9,999 rows selected" in pg.inner_text("#retail-summary")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$" + f"{cents / 100:,.2f}", pg.inner_text(
        "#monthly"
    )
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    rows = _rows(pg, download)
    assert len(rows) == 10_000 and rows[-1]["quoteRef"] == QUOTE
    for i, r in enumerate(rows[:-1]):
        item = answers[min(i, 18)]["item"]
        assert r["id"] == f"dev-{i:05d}" and r["source"] == "lookup"
        assert r["matchedMeter"] == item["meterId"] and r["validUntil"] == EXPIRES
        if r["unit"].endswith("-day"):
            assert r["priceUnits"] == 31
        if i >= 18:
            assert r["rate"] == 0 and r["bands"] == BANDS
    upload(pg, "sorted.xlsx", _sorted_book(pg, download, rows), "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "9,999"
    pg.check("[data-choice]")
    submit(pg)
    rows[-2]["usage"] = 4
    assert _rows(pg, download) == rows
    assert pg.inner_text("#monthly") == "$" + f"{(cents + 30) / 100:,.2f}"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    held = _rows(pg, download)
    for old, r in zip(rows, held, strict=True):
        assert old["id"] == r["id"] and old["usage"] == r["usage"]
        assert r["rate"] is None and r["source"] == "missing"
        prior = r["previousRate"]
        assert prior["reason"] == "expired"
        for key in (
            "rate",
            "source",
            "priceUnits",
            "bands",
            "matchedMeter",
            "quoteRef",
            "quoteUntil",
        ):
            assert prior.get(key) == old.get(key)
    pg.close()
    print(
        "19 DevOps offers and a separate bundled quote survived sorted Excel. All 10,000 rates held at expiry."
    )
