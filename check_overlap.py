"""Check related-charge overlap in Chromium with synthetic local inputs only."""

import json
from pathlib import Path

from playwright.sync_api import sync_playwright


def _extra(pg, parent, label):
    return pg.locator("#meter-options label", has_text=label).locator(
        f'input[data-parent="{parent}"]'
    )


def _submit(pg):
    pg.click("#submit")
    assert not pg.is_visible("#error"), pg.inner_text("#error")


def _saved(pg):
    with pg.expect_download() as download:
        pg.click("#save")
    return json.loads(download.value.path().read_bytes())


def _paste(pg, text, button="#paste"):
    pg.click(button)
    pg.fill("#pasted", text)
    pg.click("#extras-summary")


def _bulk(pg, group):
    pg.click("#bulk")
    options = pg.locator("#b-group option").all_text_contents()
    pg.select_option(
        "#b-group", index=next(i for i, name in enumerate(options) if name.startswith(group))
    )


def run_overlap(new):
    pg = new(390)
    _paste(pg, "1 VM\n1 AKS")
    vm = _extra(pg, "Virtual Machines", "Log ingestion")
    cluster = _extra(pg, "Kubernetes Service", "Log ingestion")
    vm.check()
    assert pg.is_hidden("#extra-review")
    cluster.check()
    for phrase in ("Log Analytics", "1 from Virtual Machines", "1 from Kubernetes Service"):
        assert phrase in pg.inner_text("#extra-review")
    assert "allowance" not in pg.inner_text("#extra-review")
    pg.fill("#pasted", "1 VM\n1 AKS\n1 Log Analytics")
    assert "1 already in the list" in pg.inner_text("#extra-review")
    pg.fill("#pasted", "1 VM\n1 AKS")
    cluster.uncheck()
    assert pg.is_hidden("#extra-review")
    cluster.check()
    assert "4 Excel rows" in pg.inner_text("#sheet-size")
    assert pg.is_enabled("#list-excel") and pg.is_enabled("#submit")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    _submit(pg)

    # The same rate alone or explicit zero usage should never require confirmation.
    _bulk(pg, "Log Analytics")
    assert "shared usage" in pg.inner_text("#b-warning")
    pg.fill("#b-rate", "0.2")
    pg.fill("#b-quantity", "1")
    assert pg.is_enabled("#submit") and pg.is_hidden("#b-confirm")
    pg.fill("#b-usage", "0")
    assert pg.is_enabled("#submit") and pg.is_hidden("#b-confirm")
    pg.fill("#b-usage", "10")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", "Monthly logging")
    assert pg.is_disabled("#submit") and pg.is_visible("#b-confirm")
    pg.fill("#b-scope", "")
    assert pg.is_disabled("#submit") and pg.is_visible("#b-confirm")
    pg.check("#b-confirm")
    assert pg.is_enabled("#submit")
    pg.fill("#b-usage", "12.5")
    assert pg.is_disabled("#submit") and not pg.is_checked("#b-confirm")
    assert "2 rows will each use 12.5 GB" in pg.inner_text("#b-warning")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#b-confirm")
    _submit(pg)
    saved = _saved(pg)
    rows = saved["project"]["rows"]
    logs = [r for r in rows if r["service"] == "Log Analytics"]
    assert len(rows) == len({r["id"] for r in rows}) == 4
    assert len(logs) == 2 and all(r["usage"] == 12.5 and r["rate"] == 0.2 for r in logs)
    assert pg.inner_text("#monthly") == "$5.00"
    pg.close()

    # Keep inclusions independent. Flag possible reuse in hidden matching rows.
    assert {row["parentService"] for row in logs} == {"Virtual Machines", "Kubernetes Service"}
    for i, row in enumerate(logs):
        row["name"] = f"Renamed logs {i}"
        row["included"] = 2
    pg = new()
    with pg.expect_file_chooser() as chooser:
        pg.click("#open")
    chooser.value.set_files(
        {
            "name": "synthetic.json",
            "mimeType": "application/json",
            "buffer": json.dumps(saved).encode(),
        }
    )
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    _submit(pg)
    assert pg.inner_text("#monthly") == "$4.20"
    _paste(pg, "1 App Service", "#paste-more")
    _extra(pg, "App Service", "Log ingestion").check()
    assert "2 already in the plan" in pg.inner_text("#extra-review")
    assert "already deducts included units" in pg.inner_text("#extra-review")
    pg.click("#cancel")
    pg.fill("#search", logs[0]["id"])
    _bulk(pg, "Log Analytics")
    warning = pg.inner_text("#b-warning")
    assert "shared usage" in warning and "Virtual Machines" in warning
    assert "2 matching rows deduct included units" in warning and "filtered-out" in warning
    pg.check("#overwrite")
    pg.fill("#b-usage", "13")
    assert pg.is_enabled("#submit") and pg.is_hidden("#b-confirm")
    pg.click("#cancel")
    assert _saved(pg)["project"]["rows"] == rows
    pg.close()

    # Repeated ordinary resources are normal. Charges with a different
    # billing unit also remain independent even within one service.
    pg = new()
    _paste(pg, "1 Container Apps\n1 Container Apps | eastus | Consumption | GiB-second")
    _extra(pg, "Container Apps", "Requests").check()
    assert pg.is_hidden("#extra-review")
    _extra(pg, "Container Apps", "Memory").check()
    assert "1 already in the list" in pg.inner_text("#extra-review")
    pg.fill("#pasted", "1 VM\n2 VMs")
    _extra(pg, "Virtual Machines", "Managed disks").check()
    assert "2 from Virtual Machines" in pg.inner_text("#extra-review")
    _submit(pg)
    _bulk(pg, "Virtual Machines")
    pg.fill("#b-usage", "120")
    assert pg.is_hidden("#b-overlap") and pg.is_enabled("#submit")
    _submit(pg)
    assert len(_saved(pg)["project"]["rows"]) == 4
    pg.close()
    print("Repeated related charges, separate usage and allowance warnings passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        root = (Path(__file__).resolve().parent / "docs/index.html").as_uri()
        errors = []
        requests = []

        def local_page(width=1280):
            pg = browser.new_page(accept_downloads=True, viewport={"width": width, "height": 900})
            pg.context.set_offline(True)
            pg.on("pageerror", lambda error: errors.append(str(error)))
            pg.on("request", lambda r: requests.append(r.url) if r.url.startswith("http") else None)
            pg.set_default_timeout(8000)
            pg.goto(root)
            return pg

        run_overlap(local_page)
        assert not errors and not requests, (errors, requests)
        browser.close()
