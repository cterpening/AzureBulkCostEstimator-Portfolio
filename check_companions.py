"""Check individual related charges and editable Excel using fictional rates."""

import json
from io import BytesIO

import openpyxl


def _saved(pg, download):
    return json.loads(download(pg, "#save"))["project"]["rows"]


def _pending(pg, count, priced):
    assert pg.inner_text("#sum-label") == "Priced subtotal"
    assert pg.inner_text("#annual") == f"{priced} of {count} priced"
    assert pg.inner_text("#daily") == "Final totals pending"
    assert pg.is_visible("#warning") and pg.is_disabled("#compare")


def _mobile(new, download, submit):
    pg = new(390)
    pg.click("#first-add")
    pg.fill("#resource", "Fictional compute")
    pg.fill("#region", "eastus")
    pg.fill("#quantity", "2")
    pg.fill("#usage", "3")
    pg.fill("#rate", "0.5")
    pg.click("#companion-count")
    disks = pg.locator("#companion-options label", has_text="Managed disks")
    disks.locator("input").check()
    hint = disks.locator("small").inner_text()
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    _pending(pg, 2, 1)
    assert pg.inner_text("#monthly") == "$3.00"
    base, disk = _saved(pg, download)
    assert base["service"] == disk["parentService"] == "Virtual Machines"
    assert disk["service"] == "Managed Disks" and disk["unit"] == "disk-month"
    assert disk["region"] == "" and disk["source"] == "missing"
    assert all(disk[field] is None for field in ("quantity", "usage", "rate"))

    # A cross-service child retains its own guidance without recursive choices.
    pg.click(f'#lines tr[data-id="{disk["id"]}"] button[data-do="edit"]')
    assert pg.is_hidden("#companions")
    assert pg.inner_text("#caution") == hint
    pg.click("#cancel")
    pg.click(f'#lines tr[data-id="{base["id"]}"] button[data-do="edit"]')
    pg.click("#companion-count")
    assert base["checks"][0]["link"] == disk["id"]
    assert "Decision recorded" in pg.inner_text("#companion-options")
    assert not disks.count()  # A linked meter cannot accidentally be added a second time.
    # A different unit or service must not submit the old hidden choices.
    pg.locator("#companion-options label", has_text="Outbound bandwidth").locator("input").check()
    pg.fill("#unit", "fictional unit")
    assert pg.is_hidden("#companions")
    assert not pg.locator("#companion-options input:checked").count()
    pg.select_option("#service", "Virtual WAN")
    assert pg.is_visible("#companions")
    assert not pg.locator("#companion-options input:checked").count()
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.click("#cancel")
    assert _saved(pg, download) == [base, disk]
    pg.close()


def _select_all(pg, catalog, submit):
    # Exercise the add-another dialog. Selecting all charges is a coverage
    # fixture, not a recommended configuration.
    pg.click("#first-add")
    checks = []
    for i, (name, guide) in enumerate(catalog.items()):
        pg.select_option("#service", name)
        assert pg.input_value("#unit") == guide["unit"], name
        assert pg.inner_text("#caution") == guide["scope"], name
        source = guide["source"]
        assert pg.get_attribute("#service-help", "href") == source, name
        checks.append((name, "Starting meter", name, guide["unit"], guide["scope"], source))
        extras = guide["extras"]
        assert pg.is_visible("#companions") == bool(extras), name
        if extras:
            # Batch DOM clicks to avoid one browser round trip per checkbox.
            options = pg.locator("#companions").evaluate("""box => {
              if (!box.open) box.querySelector('summary').click();
              return Array.from(box.querySelectorAll('#companion-options label'), label => {
                const input = label.querySelector('input');
                const hint = label.querySelector('small');
                const text = label.querySelector('span').firstChild.textContent.trim();
                const clear = !input.checked;
                input.click();
                return [text, hint.innerText, clear && input.checked && !!hint.offsetHeight];
              });
            }""")
            assert options == [
                [f"{e['label']} · {e['unit']}", e["hint"], True] for e in extras
            ], name
            for e in extras:
                checks.append((name, e["label"], e.get("service", name), e["unit"], e["hint"], source))
        pg.fill("#region", "eastus")
        pg.fill("#usage", "2")
        pg.fill("#rate", "0.5")
        if i + 1 < len(catalog):
            pg.locator("#again").evaluate("input => input.click()")
        submit(pg)
    return checks


def _complete_workbook(data, drafts, checks):
    book = openpyxl.load_workbook(BytesIO(data))
    sheet = book["Cost checks"]
    assert sheet.freeze_panes == "C6"
    assert sheet.auto_filter.ref == f"B5:G{5 + len(checks)}"
    assert tuple(cell.value for cell in sheet[5][1:]) == (
        "Starting service", "Charge to check", "Billable service",
        "Billing unit", "When to include", "Microsoft reference",
    )
    actual = list(sheet.iter_rows(min_row=6, min_col=2, values_only=True))
    assert len(actual) == len(checks)
    assert sorted(actual) == sorted(checks)
    inventory = book["Inventory"]
    headings = [cell.value for cell in inventory[5]]
    rows = list(inventory.iter_rows(min_row=6))
    assert len(rows) == len(drafts)
    usage = {}
    for index, cells in enumerate(rows, 1):
        row = dict(zip(headings, cells))
        key = row["Planner row ID"].value
        draft = drafts[key]
        assert key not in usage
        assert row["Service"].value == draft["service"]
        assert row["Billing unit"].value == draft["unit"]
        assert row["Parent service"].value == draft.get("parentService")
        if "parentService" in draft:
            assert all(row[k].value is None for k in ("Quantity", "Monthly usage", "USD per unit"))
            row["Quantity"].value = 1
            row["Monthly usage"].value = index
            row["USD per unit"].value = 0.25
        else:
            assert row["USD per unit"].value == 0.5
            assert row["Manual entry UTC"].value == draft["checkedAt"]
        usage[key] = row["Monthly usage"].value
    # Move complete rows, including the IDs, before returning answers.
    for i in range(len(rows) // 2):
        for first, last in zip(rows[i], rows[-1-i]):
            first.value, last.value = last.value, first.value
    answers = BytesIO()
    book.save(answers)
    book.close()
    return answers.getvalue(), usage


def run_companions(new, upload, download, submit):
    _mobile(new, download, submit)
    pg = new()
    catalog = pg.evaluate("""() => Object.fromEntries(
      Object.values(PlanServices.profiles).map(p => {
        const note = PlanChargeGuides[p.name];
        return [p.name, {unit:p.unit, scope:note?.scope || p.check,
          source:note?.source || p.url, extras:PlanComponents[p.name] || []}];
      }))""")
    assert len(catalog) == 135
    checks = _select_all(pg, catalog, submit)
    assert len(checks) >= 135 + 384
    _pending(pg, len(checks), len(catalog))
    assert pg.inner_text("#monthly") == "$135.00"
    rows = _saved(pg, download)
    drafts = {r["id"]: r for r in rows}
    assert len(drafts) == len(rows) == len(checks)
    for row, (parent, label, service, unit, _, _) in zip(rows, checks):
        assert (row["service"], row["unit"]) == (service, unit)
        if label == "Starting meter":
            assert "parentService" not in row and row["source"] == "manual"
        else:
            assert row["parentService"] == parent and row["source"] == "missing"
            global_recording = service == "Communication Services" and unit in {
                "mixed recording minute", "recorded participant-minute", "caption minute"
            }
            balancer = parent == "Entra Domain Services" and service == "Load Balancer"
            if balancer:
                assert row["sku"] == {
                    "rule bundle-hour": "Standard first 5 rules",
                    "rule-hour": "Standard additional rules only",
                    "GB processed": "Standard",
                }[unit]
            same_source = service == parent or (
                parent == "Disk Snapshots" and service == "Bandwidth" and unit == "GB inter-region outbound"
            )
            assert row["region"] == (
                "Global" if global_recording or balancer else "eastus" if same_source else ""
            )
            assert row["name"] == f"{label} · {parent}"

    pg.click("#input-sheet")
    pg.check("#share-rates")
    answers, usage = _complete_workbook(download(pg, "#submit"), drafts, checks)
    cents = sum(usage[key] * (25 if "parentService" in row else 50) for key, row in drafts.items())
    for updates in (len(rows) - len(catalog), 0):
        upload(pg, "fictional-charges.xlsx", answers, "#import")
        pg.wait_for_selector("#return-list")
        for group in ("updates", "unchanged", "conflicts", "additions", "absent"):
            expected = {"updates": updates, "unchanged": len(rows) - updates}.get(group, 0)
            assert pg.inner_text(f'[data-group="{group}"] strong') == str(expected), group
        submit(pg)
        assert pg.inner_text("#sum-label") == "Priced subtotal"
        assert "entered rows only" in pg.inner_text("#daily")
        assert not pg.inner_text("#coverage-summary").startswith("0 open")
        assert pg.inner_text("#monthly") == f"${cents / 100:,.2f}"
        assert pg.inner_text("#annual") == f"${cents * 12 / 100:,.2f} per year"
        returned = _saved(pg, download)
        assert len(returned) == len(rows) and {r["id"] for r in returned} == drafts.keys()
        for row in returned:
            key = row["id"]
            assert row["usage"] == usage[key] and row["source"] == "manual"
            for field in ("name", "service", "unit", "region", "parentService"):
                assert row.get(field) == drafts[key].get(field), (key, field)
    pg.close()
    print(f"Individual selection, Cost checks and two Excel returns passed for {len(checks)} rows.")
