"""Manual, read-only audit of docs/plan-regions.js against Microsoft Learn.

Run python check_regions.py --live with Node.js available. No page is saved.
"""

import argparse
import json
import re
import subprocess
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import urlopen

SOURCES = {
    "Public": "https://learn.microsoft.com/en-us/azure/reliability/regions-list",
    "US Government": "https://learn.microsoft.com/en-us/azure/azure-government/documentation-government-welcome",
    "US DoD": "https://learn.microsoft.com/en-us/azure/azure-government/documentation-government-overview-dod",
    "China": "https://learn.microsoft.com/en-us/azure/china/overview-regions",
}
# The public page's legend calls the coming-soon icon in the Region column a preview.
ICONS = {"icon-region-restricted.svg": "Restricted", "icon-region-coming-soon.svg": "Preview"}
SDK_LOCATIONS = "https://raw.githubusercontent.com/Azure/azure-sdk-for-net/main/sdk/core/Azure.Core/src/AzureLocation.cs"


class FirstTable(HTMLParser):
    """Read the first table only. Later tables can repeat regions by geography."""

    def __init__(self):
        super().__init__()
        self.tables = 0
        self.rows = []
        self.notes = []
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.tables += 1
        if self.tables != 1:
            return
        if tag == "tr":
            self.row = []
            self.icon = ""
        elif tag in ("td", "th"):
            self.cell = ""
        elif self.cell is not None and tag == "br":
            self.cell += "|"  # The DoD table lists several names per cell.
        elif self.cell is not None and not self.row and tag == "img":
            # Neither an availability-zone icon nor a paired region's status
            # says anything about access to the region in this row.
            src = dict(attrs).get("src", "").rsplit("/", 1)[-1]
            if self.icon or src not in ICONS:
                raise ValueError(f"Unexpected region icon {src!r}")
            self.icon = ICONS[src]

    def handle_endtag(self, tag):
        if self.tables != 1:
            return
        if tag in ("td", "th"):
            self.row.append(" ".join(self.cell.split()))
            self.cell = None
        elif tag == "tr":
            self.rows.append((self.row, self.icon))

    def handle_data(self, data):
        if self.tables == 1:
            if self.cell is not None:
                self.cell += data
            else:
                self.notes.append(data)


def parse(cloud, html):
    table = FirstTable()
    table.feed(html)
    table.close()
    if len(table.rows) < 2:
        raise ValueError("Missing region table")
    header = table.rows[0][0]
    if header[0] != ("Regions" if cloud == "US DoD" else "Region"):
        raise ValueError(f"Unexpected region columns {header!r}")
    code_column = header.index("Programmatic name") if "Programmatic name" in header else None
    if cloud in ("Public", "US Government") and code_column is None:
        raise ValueError("Missing Programmatic name column")
    notes = " ".join("".join(table.notes).split()).lower()
    if cloud == "US DoD" and "reserved for exclusive dod use" not in notes:
        raise ValueError("Check the DoD reservation statement")
    regions = {}
    for cells, icon in table.rows[1:]:
        if len(cells) != len(header) or not cells[0]:
            raise ValueError(f"Unexpected region row {cells!r}")
        code = cells[code_column] if code_column is not None else None
        if code == "":
            raise ValueError(f"Missing programmatic name for {cells[0]}")
        for name in cells[0].split("|"):
            name = name.strip()
            status = icon
            if cloud == "US DoD":
                if name.startswith("US Gov "):
                    continue  # Audited using the separate Government table.
                if not name.startswith("US DoD ") or icon:
                    raise ValueError(f"Unexpected DoD entry {name!r}")
                status = "Reserved"
            elif cloud == "China" and name.endswith("*"):
                if icon or "this region is access restricted" not in notes:
                    raise ValueError("Check the China restriction footnote")
                status = "Restricted"
                name = name[:-1].strip()
            elif status == "Preview" and "region is in preview" not in notes:
                raise ValueError("Check the preview icon legend")
            if not name or name in regions:
                raise ValueError(f"Empty or repeated region {name!r}")
            regions[name] = (code, status)
    if not regions:
        raise ValueError("No regions in table")
    return regions


def local_entries():
    raw = subprocess.check_output(
        ["node", "-e", "console.log(JSON.stringify(require('./docs/plan-regions.js').entries))"],
        cwd=Path(__file__).resolve().parent,
        timeout=15,
    )
    entries = json.loads(raw)
    local = {(r["cloud"], r["name"]): (r["code"], r["status"]) for r in entries}
    if len(local) != len(entries) or len({r["code"] for r in entries}) != len(entries):
        raise ValueError("Duplicate name or code in docs/plan-regions.js")
    return local


def differences(local, live):
    for key in sorted(local.keys() | live.keys()):
        label = " / ".join(key)
        if key not in live:
            yield f"Only in planner: {label}"
        elif key not in local:
            yield f"Only on Microsoft Learn: {label}"
        else:
            code, status = live[key]
            old_code, old_status = local[key]
            if code is not None and old_code != code:
                yield f"{label} code {old_code!r} differs from {code!r}"
            if old_status != status:
                yield f"{label} status {old_status!r} differs from {status!r}"


def audit():
    local = local_entries()
    live = {}
    for cloud, url in SOURCES.items():
        try:
            with urlopen(url, timeout=30) as response:
                regions = parse(cloud, response.read().decode("utf-8"))
        except (OSError, ValueError) as exc:
            raise SystemExit(f"Cannot audit {cloud} at {url}: {exc}") from exc
        live.update({(cloud, name): data for name, data in regions.items()})
        counts = Counter(status for _, status in regions.values() if status)
        flags = "".join(f", {n} {key.lower()}" for key, n in sorted(counts.items()))
        print(f"{cloud}: {len(regions)} regions{flags}")
    # The China and DoD tables do not publish programmatic names. Verify
    # those names separately against the Azure SDK's location constants.
    omitted = [key for key, (code, _) in live.items() if code is None]
    if omitted:
        try:
            with urlopen(SDK_LOCATIONS, timeout=30) as response:
                sdk = response.read().decode("utf-8")
        except OSError as exc:
            raise SystemExit(f"Cannot verify SDK location codes at {SDK_LOCATIONS}: {exc}") from exc
        codes_by_name = {name: code for code, name in re.findall(
            r'CreateStaticReference\("([a-z0-9]+)",\s*"([^"]+)"\)', sdk
        )}
        for key in omitted:
            if key[1] not in codes_by_name:
                raise SystemExit(f"Missing SDK code for {key[1]}")
            live[key] = (codes_by_name[key[1]], live[key][1])
        print(f"Verified {len(omitted)} additional codes against the Azure SDK for .NET.")
    drift = list(differences(local, live))
    if drift:
        raise SystemExit("Region catalog drift:\n" + "\n".join(drift))
    codes = sum(code is not None for code, _ in live.values())
    print(f"Matched {len(live)} names and statuses, plus {codes} published programmatic names.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True, help="Read four Microsoft Learn pages")
    parser.parse_args()
    audit()
