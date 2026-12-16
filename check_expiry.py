"""Exercise lookup deadlines in an open planner with a simulated clock."""

import csv
import json
from io import StringIO


def run_expiry(new, upload, download, submit):
    pg = new()
    pg.clock.install(time="2026-03-02T10:59:00Z")
    pg.clock.pause_at("2026-03-02T11:00:00Z")

    def row(key, rate, **dates):
        return {
            "id": key,
            "name": key,
            "service": "Virtual Machines",
            "region": "eastus",
            "sku": "Standard_D2s_v5",
            "unit": "hour",
            "quantity": 2,
            "usage": 10,
            "included": 0,
            "rate": rate,
            "source": "lookup" if dates else "manual",
            **dates,
        }

    def unsaved():
        return pg.evaluate("!window.dispatchEvent(new Event('beforeunload', {cancelable:true}))")

    def csv_download():
        return list(csv.DictReader(StringIO(download(pg, "#submit").decode("utf-8-sig"))))

    rows = [
        row("offer", 0.75, checkedAt="2026-03-02T10:00:00Z", validUntil="2026-03-02T11:01:00Z"),
        row("window", 0.5, checkedAt="2026-03-01T11:02:00Z"),
        row("delayed", 0.125, checkedAt="2026-03-01T11:03:00Z"),
        row("manual", 0.25),
    ]
    plan = {"name": "Fictional deadlines", "budget": None, "rows": rows}
    saved = json.dumps({"version": 1, "project": plan, "baseline": plan}).encode()
    upload(pg, "deadlines.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert pg.inner_text("#monthly") == pg.inner_text("#before") == "$32.50"
    assert not unsaved()

    # An offer can end sooner than the normal 24-hour lookup lifetime.
    pg.click('#lines tr[data-id="offer"] button[data-do="edit"]')
    pg.fill("#usage", "12")
    pg.clock.fast_forward(59_999)
    assert pg.inner_text("#monthly") == "$32.50"
    pg.clock.fast_forward(1)
    assert pg.inner_text("#monthly") == "$17.50"
    assert pg.is_visible("#modal") and pg.input_value("#usage") == "12"
    assert pg.input_value("#rate") == "" and "excluded" in pg.inner_text("#price-note")
    assert not unsaved()
    submit(pg)
    assert unsaved() and pg.inner_text("#monthly") == "$17.50"
    assert pg.inner_text("#before") == "$32.50" and pg.inner_text("#delta") == "—"
    assert "1 price held for review" in pg.inner_text("#warning")

    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    pg.check("#share-rates")
    assert pg.inner_text("#rate-note") == "3 prices included"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "$7.50"
    assert pg.inner_text("#rate-note") == "2 prices included"
    assert pg.input_value("#input-format") == "csv" and pg.is_checked("#share-rates")

    # Jump the wall clock without firing the timer, as in a suspended tab.
    pg.clock.set_system_time("2026-03-02T11:03:00Z")
    inputs = csv_download()
    assert [r["USD per unit"] for r in inputs] == ["", "", "", "0.25"]
    assert pg.inner_text("#monthly") == "$5.00" and unsaved()
    assert "3 prices held for review" in pg.inner_text("#warning")
    pg.click("#export")
    pg.select_option("#format", "csv")
    report = csv_download()
    assert report[-1]["KnownMonthlyUSD"] == "5.00"
    assert report[-1]["MonthlyUSD"] == report[-1]["AnnualUSD"] == ""
    assert report[-1]["BaselineMonthlyUSD"] == "32.50"

    saved = json.loads(download(pg, "#save"))
    assert saved["baseline"] == plan and not unsaved()
    current = saved["project"]["rows"]
    assert current[0]["usage"] == 12 and current[3] == rows[3]
    for held, original in zip(current[:3], rows[:3], strict=True):
        assert held["rate"] is None and held["source"] == "missing"
        assert held["previousRate"]["reason"] == "expired"
        assert held["previousRate"]["rate"] == original["rate"]

    # Restoring the historical plan makes its inputs subject to review again.
    pg.click("#manage")
    pg.select_option("#decision", "restore")
    submit(pg)
    assert pg.inner_text("#monthly") == "$5.00"
    assert "3 prices held for review" in pg.inner_text("#warning")
    pg.close()
    print("Lookup expiry passed during editing, export, saving and baseline restore.")
