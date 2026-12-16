"""Exercise the full catalog through the local planner's editable Excel workflow."""

import csv
import json
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO, StringIO

import openpyxl

from check_retail import EXPIRES, _page


def run_mixed_inventory(new, upload, download, submit):
    """One maximum-size inventory covering every guide and optional charge."""
    pg = new()
    meters = pg.evaluate("""() => [
      ...Object.values(PlanServices.profiles).map(p => [p.name,p.unit,'']),
      ...Object.entries(PlanComponents).flatMap(([parent, charges]) =>
        charges.map(c => [c.service || parent,c.unit,parent]))
    ]""")
    assert len(meters) == 135 + 382
    data = StringIO()
    writer = csv.writer(data)
    writer.writerow(
        [
            "Planner row ID",
            "Resource name",
            "Service",
            "Region",
            "SKU",
            "Quantity",
            "Billing unit",
            "Monthly usage",
            "Usage basis",
            "Included units",
            "USD per unit",
            "Rate source",
            "Manual entry UTC",
            "Parent service",
        ]
    )
    expected, total = {}, 0
    stamp = "2026-01-01T12:00:00Z"
    for i in range(10000):
        service, unit, parent = meters[i % len(meters)]
        key = f"charge-{i:05d}"
        quantity, cents = i % 3 + 1, i % 100 + 1
        combined = (i // len(meters)) % 2 == 1
        reading = quantity * 2 if combined else 2
        basis = "combined" if combined else "each"
        total += (quantity * 2 - 1) * cents
        writer.writerow(
            [
                key,
                f"Fictional {i}",
                service,
                "eastus",
                f"{i:05d}",
                quantity,
                unit,
                reading,
                basis,
                1,
                f"{cents / 100:.2f}",
                "manual",
                stamp,
                parent,
            ]
        )
        expected[key] = (service, unit, parent, f"{i:05d}", quantity, cents / 100, reading, basis)

    def verify():
        pg.wait_for_selector("#return-list", timeout=45000)
        assert pg.inner_text('[data-group="additions"] strong') == "10,000"
        submit(pg)
        assert pg.inner_text("#monthly") == f"${total / 100:,.2f}"
        rows = json.loads(download(pg, "#save"))["project"]["rows"]
        assert len(rows) == len(expected)
        assert all(r["checkedAt"] == stamp and r["source"] == "manual" for r in rows)
        assert all(r["included"] == 1 for r in rows)
        actual = {
            r["id"]: (
                r["service"],
                r["unit"],
                r.get("parentService", ""),
                r["sku"],
                r["quantity"],
                r["rate"],
                r["usage"],
                r.get("usageBasis", "each"),
            )
            for r in rows
        }
        assert actual == expected

    upload(pg, "fictional.csv", data.getvalue().encode())
    verify()
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = download(pg, "#submit")
    pg.close()
    pg = new()
    upload(pg, "mixed.xlsx", book)
    verify()
    pg.close()
    print(
        f"10,000 mixed rows across {len(meters)} meters retained IDs, inputs and ${total / 100:,.2f} in CSV and Excel."
    )


def _complete_inputs(workbook, drafts):
    book = openpyxl.load_workbook(BytesIO(workbook))
    sheet = book["Inventory"]
    assert sheet.max_row == len(drafts) + 5
    guidance = {cell.value for cell in book["Guidance"]["B"]}
    assert {draft["service"] for draft in drafts.values()} <= guidance
    headers = [cell.value for cell in sheet[5]]
    data = list(sheet.iter_rows(min_row=6))
    expected = {}
    total = Decimal(0)
    replacements = 0
    for i, cells in enumerate(data):
        row = dict(zip(headers, cells))
        key = row["Planner row ID"].value
        draft = drafts[key]
        assert row["Service"].value == draft["service"]
        assert row["Billing unit"].value == draft["unit"]
        assert all(
            row[k].value is None for k in ("Quantity", "Monthly usage", "USD per unit")
        )

        # Fictional prices in 64ths exercise six decimal places and half-cent ties.
        quantity = 1 + i % 5
        usage = i + Decimal("0.25")
        included = Decimal(i // 12 + 1) / 2 if i % 12 == 0 else 0
        # The 0.07 price also checks openpyxl's 0.07000000000000001 serialization.
        rate = Decimal("0.07") if i == 1 else Decimal(i + 1) / 64
        replacements += int(included > 0)
        row["Quantity"].value = quantity
        basis = "combined" if i % 2 else "each"
        reading = usage * quantity if basis == "combined" else usage
        row["Usage basis"].value = basis
        row["Monthly usage"].value = reading
        row["Included units"].value = included
        row["USD per unit"].value = rate
        reference = f"Fictional quote {i:03d}"
        row["Quote reference"].value = reference
        row["Quote expires UTC"].value = EXPIRES
        gross = quantity * usage
        billed = max(0, gross - included)
        monthly = (billed * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        total += monthly
        expected[key] = {
            "Service": draft["service"],
            "Unit": draft["unit"],
            "Quantity": quantity,
            "Monthly usage": reading,
            "Usage basis": basis,
            "Included units": included,
            "USD per unit": float(rate),
            "Rate source": "manual",
            "Quote reference": reference,
            "Quote expires UTC": EXPIRES,
            "Gross units": gross,
            "Billed units": billed,
            "Monthly USD": float(monthly),
            "Annual USD": float(monthly * 12),
        }
    assert expected.keys() == drafts.keys()

    # Reverse complete rows, including their IDs. The plan must follow the IDs.
    for i in range(len(data) // 2):
        for left, right in zip(data[i], data[-1 - i]):
            left.value, right.value = right.value, left.value
    answers = BytesIO()
    book.save(answers)
    book.close()
    return answers.getvalue(), expected, total, replacements


def _check_charges(workbook, expected):
    report = openpyxl.load_workbook(BytesIO(workbook), read_only=True)
    charges = report["Charges"].iter_rows(min_row=5, values_only=True)
    headers = next(charges)
    remaining = expected.copy()
    for values in charges:
        charge = dict(zip(headers, values))
        wanted = remaining.pop(charge["Charge ID"])
        for field, value in wanted.items():
            assert charge[field] == value, (
                charge["Service"],
                field,
                charge[field],
                value,
            )
    assert not remaining, remaining.keys()
    report.close()


def run_catalog(new, upload, download, submit):
    pg = _page(new, 1280)
    pg.click("#browse")
    guides = set(pg.locator("#catalog-items strong").all_text_contents())
    assert len(guides) == 135
    pg.click('[data-mode="plan"]')
    pg.click("#check-all")
    submit(pg)
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    drafts = {row["id"]: row for row in rows}
    count = len(rows)
    assert len(drafts) == count == len(guides) + 1
    assert {row["service"] for row in rows} == guides | {"Custom meter"}
    assert pg.inner_text("#monthly") == "—"

    pg.click("#input-sheet")
    answers, expected, total, replacements = _complete_inputs(
        download(pg, "#submit"), drafts
    )
    for updates in (count, 0):
        upload(pg, "catalog.xlsx", answers, "#import")
        pg.wait_for_selector(
            '#return-list, #dialog-title:text("Check the returned sheet")'
        )
        assert pg.is_visible("#return-list"), pg.inner_text("#body")
        assert pg.inner_text('[data-group="updates"] strong') == str(updates)
        assert pg.inner_text('[data-group="unchanged"] strong') == str(count - updates)
        assert pg.inner_text('[data-group="additions"] strong') == "0"
        assert pg.inner_text('[data-group="absent"] strong') == "0"
        conflicts = replacements if updates else 0
        assert pg.inner_text('[data-group="conflicts"] strong') == str(conflicts)
        if conflicts:
            # Nonzero allowances replace explicit zeros. Review all pages.
            pg.click('[data-group="conflicts"]')
            while conflicts:
                choices = pg.locator("[data-choice]").all()
                assert 0 < len(choices) <= conflicts
                for choice in choices:
                    assert not choice.is_checked()
                    choice.check()
                conflicts -= len(choices)
                if conflicts:
                    pg.click("#return-next")
        submit(pg)
        assert pg.inner_text("#monthly") == f"${total:,.2f}"
        assert pg.inner_text("#annual") == f"${total * 12:,.2f} per year"
        pg.click("#export")
        _check_charges(download(pg, "#submit"), expected)
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    held = json.loads(download(pg, "#save"))["project"]["rows"]
    assert {r["id"] for r in held} == drafts.keys()
    for row in held:
        prior = row["previousRate"]
        original = expected[row["id"]]
        assert row["rate"] is None and prior["reason"] == "expired"
        assert prior["source"] == "manual" and prior["rate"] == original["USD per unit"]
        assert prior["quoteRef"] == original["Quote reference"] and prior["quoteUntil"] == EXPIRES
    pg.close()
    print("All 135 guides and custom meter passed two reordered Excel returns, per-ID costs and quote expiry.")
