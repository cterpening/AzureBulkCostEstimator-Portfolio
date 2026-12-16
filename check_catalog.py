"""Exercise the full catalog through the local planner's editable Excel workflow."""

import json
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO

import openpyxl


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
        assert all(row[k].value is None for k in ("Quantity", "Usage each", "USD per unit"))

        # Fictional prices in 64ths exercise six decimal places and half-cent ties.
        quantity = 1 + i % 5
        usage = i + Decimal("0.25")
        included = Decimal(i // 12 + 1) / 2 if i % 12 == 0 else 0
        # The 0.07 price also checks openpyxl's 0.07000000000000001 serialization.
        rate = Decimal("0.07") if i == 1 else Decimal(i + 1) / 64
        replacements += int(included > 0)
        row["Quantity"].value = quantity
        row["Usage each"].value = usage
        row["Included units"].value = included
        row["USD per unit"].value = rate
        gross = quantity * usage
        billed = max(0, gross - included)
        monthly = (billed * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        total += monthly
        expected[key] = {
            "Service": draft["service"],
            "Unit": draft["unit"],
            "Quantity": quantity,
            "Usage each": usage,
            "Included units": included,
            "USD per unit": float(rate),
            "Rate source": "manual",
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
            assert charge[field] == value, (charge["Service"], field, charge[field], value)
    assert not remaining, remaining.keys()
    report.close()


def run_catalog(new, upload, download, submit):
    pg = new()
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
    answers, expected, total, replacements = _complete_inputs(download(pg, "#submit"), drafts)
    for updates in (count, 0):
        upload(pg, "catalog.xlsx", answers, "#import")
        pg.wait_for_selector('#return-list, #dialog-title:text("Check the returned sheet")')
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
    pg.close()
    print("All 135 guides and custom meter passed reordered Excel returns and per-ID costs twice.")
