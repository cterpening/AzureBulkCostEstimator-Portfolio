"""Verify WEB-14 in offline Chromium. Run with Python and Playwright installed.

python check_vm_trace.py         Uses a generated fixture, with no network.
python check_vm_trace.py --live  Reads a bounded prefix of the public VM table.

Source and schema for Azure Public Dataset V2 (Resource Central, SOSP 2017)
https://github.com/Azure/AzurePublicDataset/blob/master/AzurePublicDatasetV2.md
https://github.com/Azure/AzurePublicDataset/blob/master/AzurePublicDatasetLinksV2.txt

Elapsed time is a fictional usage input only. The trace is not a bill.
Only ordinal names and mock inputs reach the page. No trace files are saved.
"""

import argparse
import gzip
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

URL = (
    "https://github.com/Azure/AzurePublicDataset/releases/download/"
    "dataset-v2/trace_data_vmtable_vmtable.csv.gz"
)
PREFIX = 2 * 1024 * 1024
COUNT = 10_000
INDEX = (Path(__file__).resolve().parent / "docs/index.html").as_uri()


def trace_prefix():
    request = Request(
        URL, headers={"Range": f"bytes=0-{PREFIX - 1}", "Accept-Encoding": "identity"}
    )
    with urlopen(request, timeout=30) as response:
        if response.status != 206 or not response.headers.get(
            "Content-Range", ""
        ).startswith(f"bytes 0-{PREFIX - 1}/"):
            raise ValueError("Expected a bounded HTTP range starting at byte zero.")
        return response.read(PREFIX)


def fixture():
    # Per ten rows, one unknown and 140 cents including two half-cent ties.
    seconds = (0, 1, 71, 72, 73, 3600, 1, 3601, 7199, 5400)
    group = "".join(f"fake,x,x,10,{10 + s},x,x,x,x,x,x\n" for s in seconds)
    # A malformed next record makes reading past row 10,000 fail.
    return gzip.compress((group * 1000 + "stop\n").encode())


def readings(prefix):
    """Read only the two timestamp columns, retaining the original file order."""
    with gzip.GzipFile(fileobj=BytesIO(prefix)) as table:
        for i in range(1, COUNT + 1):
            line = table.readline(1025)
            cols = line.rstrip(b"\r\n").split(b",")
            if (
                len(line) > 1024
                or not line.endswith(b"\n")
                or len(cols) != 11
                or not cols[3].isdigit()
                or not cols[4].isdigit()
            ):
                raise ValueError(f"Unexpected VM trace format at record {i}")
            seconds = int(cols[4]) - int(cols[3])
            if seconds < 0:
                raise ValueError(f"Negative elapsed time at record {i}")
            if not seconds:
                yield i, None, None
                continue
            hours = (Decimal(seconds) / 3600).quantize(
                Decimal("0.000001"), rounding=ROUND_HALF_UP
            )
            cents = (hours * Decimal("0.25") * 100).quantize(
                Decimal(1), rounding=ROUND_HALF_UP
            )
            yield i, str(hours), int(cents)


def inventory(rows):
    lines = ["Name,Service,Region,SKU,Quantity,Unit,Usage each,Price,Rate source"]
    for i, hours, _ in rows:
        charge = f"{hours},0.25,sample" if hours else ",,missing"
        lines.append(f"VM {i:05d},Virtual Machines,,,1,hour,{charge}")
    return ("\n".join(lines) + "\n").encode()


def upload(page, data, first=False):
    with page.expect_file_chooser() as chooser:
        page.click("#drop" if first else "#import")
    chooser.value.set_files(
        {"name": "fictional.csv", "mimeType": "text/csv", "buffer": data}
    )
    page.wait_for_selector("#mapped")
    if not first:
        page.select_option("#mode", "replace")


def usd(cents):
    return "$" + f"{cents // 100:,}.{cents % 100:02d}"


def verify(page, rows, first=False):
    upload(page, inventory(rows), first)
    page.wait_for_selector("#submit:enabled")
    page.click("#submit")
    page.wait_for_selector("#modal", state="hidden")

    # Compare every production-model charge to the independent decimal calculation.
    result = page.evaluate(
        """expected => {
        const {rows, missing, samples, known, total, annual} = PlanModel.calculate(PlannerUI.current());
        const bad = rows.findIndex((r, k) => {
            const [ordinal, hours, cents] = expected[k];
            return r.name !== 'VM ' + String(ordinal).padStart(5, '0') ||
                r.service !== 'Virtual Machines' || r.region || r.sku ||
                r.unit !== 'hour' || r.quantity !== 1 ||
                r.usage !== (hours === null ? null : Number(hours)) ||
                r.rate !== (hours === null ? null : 0.25) ||
                r.source !== (hours === null ? 'missing' : 'sample') || r.cost !== cents;
        });
        return {count:rows.length, missing, samples, known, total, annual, bad};
    }""",
        rows,
    )
    priced = sum(hours is not None for _, hours, _ in rows)
    missing = len(rows) - priced
    known = sum(cents or 0 for _, _, cents in rows)
    assert result == {
        "count": len(rows),
        "missing": missing,
        "samples": priced,
        "known": known,
        "total": None if missing else known,
        "annual": None if missing else known * 12,
        "bad": -1,
    }, result
    assert page.inner_text("#monthly") == (usd(known) if priced else "—")
    # Even the complete subset covers entered VM hours only. Disks and other
    # related charges are still open and the dashboard must say subtotal.
    assert page.inner_text("#sum-label") == "Priced subtotal"
    if priced:
        assert "sample" in page.inner_text("#source")
    if missing:
        assert page.inner_text("#annual") == f"{priced:,} of {len(rows):,} priced"
        assert page.inner_text("#daily") == "Final totals pending"
    else:
        assert page.inner_text("#annual") == usd(known * 12) + " per year"
        assert "entered rows only" in page.inner_text("#daily")
    print(
        f"{len(rows):,} rows, {missing:,} unanswered, {priced:,} sample rates, "
        + (
            "totals pending"
            if not priced
            else f"subtotal {usd(known)}, totals pending"
            if missing
            else f"entered VM hours {usd(known)}, annualized {usd(known * 12)}"
        )
    )


def reject_extra(page, rows):
    page.evaluate("() => { window.beforeLimit = JSON.stringify(PlannerUI.current()); }")
    # Manufacture the overflow row locally, never read an extra trace record.
    upload(page, inventory(rows) + b"Extra,Virtual Machines,,,1,hour,,,missing\n")
    page.wait_for_selector("#error")
    assert "10000 data rows" in page.inner_text("#error").replace(",", "")
    assert page.is_disabled("#submit")
    page.click("#cancel")
    assert page.evaluate("window.beforeLimit === JSON.stringify(PlannerUI.current())")
    print("10,001 rows rejected in replace mode, existing plan unchanged.")


def run(live):
    rows = list(readings(trace_prefix() if live else fixture()))
    positive = [row for row in rows if row[1] is not None]
    expected = (9422, 14_933_950) if live else (9000, 140_000)
    observed = len(positive), sum(cents for _, _, cents in positive)
    assert len(rows) == COUNT and observed == expected, observed
    errors, requests = [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(offline=True)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "request",
            lambda r: requests.append(r.url) if not r.url.startswith("file:") else None,
        )
        page.set_default_timeout(45_000)
        page.goto(INDEX)
        verify(page, [(i, None, None) for i, _, _ in rows], first=True)
        verify(page, rows)
        reject_extra(page, rows)
        verify(page, positive)
        browser.close()
    assert not errors and not requests, (errors, requests)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Use the public V2 trace instead of the offline fixture",
    )
    run(parser.parse_args().live)
