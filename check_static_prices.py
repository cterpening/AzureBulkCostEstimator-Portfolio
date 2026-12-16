"""Check Microsoft's Static Web Apps pricing table against one retail response.

Run python check_static_prices.py --live with Node.js available. Responses and
amounts stay in memory. Output contains coverage and mismatched labels only.
"""

import argparse
import json
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

PRICING = "https://azure.microsoft.com/en-us/pricing/details/app-service/static/"
RETAIL = "https://prices.azure.com/api/retail/prices"


def load(url, content_type):
    with urlopen(url, timeout=30) as response:
        if response.headers.get_content_type() != content_type:
            raise ValueError("Unexpected Microsoft response type.")
        data = response.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Microsoft response exceeds 8 MiB.")
    return data.decode("utf-8")


def load_retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "serviceName eq 'Azure App Service' and productName eq 'Static Web Apps' "
            "and priceType eq 'Consumption'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


# The published page labels prices by selector value (e.g. us-east-2).
# Use the option's display name to match a region. Never reorder the slug.
class _Standard(HTMLParser):
    def __init__(self):
        super().__init__()
        self.locations = {}
        self.rates = {}
        self.region_select = False
        self.option = None
        self.column = None
        self.cell = None
        self.allowance = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "select":
            self.region_select = attrs.get("id") == "region-selector"
        elif tag == "option" and self.region_select:
            self.option = attrs.get("value")
            self.title = ""
        elif tag == "table":
            self.column = None
        elif tag == "tr":
            self.cells = []
            self.amount = None
        elif tag in ("td", "th"):
            self.cell = ""
        elif (
            tag == "span"
            and self.cell is not None
            and self.column == len(self.cells)
            and "data-amount" in attrs
        ):
            if self.amount is not None:
                raise ValueError("Ambiguous Standard price cell.")
            self.amount = json.loads(
                attrs["data-amount"], parse_int=Decimal, parse_float=Decimal
            )["regional"]

    def handle_data(self, data):
        if self.option:
            self.title += data
        if self.cell is not None:
            self.cell += data

    def handle_endtag(self, tag):
        if tag == "option" and self.option:
            if self.option in self.locations:
                raise ValueError("Duplicate location in the pricing selector.")
            self.locations[self.option] = " ".join(self.title.split())
            self.option = None
        elif tag == "select":
            self.region_select = False
        elif tag in ("td", "th"):
            self.cells.append(" ".join(self.cell.split()))
            self.cell = None
        elif tag == "tr" and self.cells:
            self._read_row()
        elif tag == "table":
            self.column = None

    def _read_row(self):
        if self.column is None:
            for i, cell in enumerate(self.cells):
                if cell.startswith("Standard ("):
                    self.column = i
            return
        label, value = self.cells[0], self.cells[self.column]
        if label == "Included Bandwidth":
            if self.allowance or value != "100 GB per subscription":
                raise ValueError("Check the published Standard subscription allowance.")
            self.allowance = True
        if label in METERS:
            unit = (
                "per GB per subscription"
                if label == "Bandwidth Overage"
                else "/app/month"
            )
            if unit not in value or not self.amount or label in self.rates:
                raise ValueError(
                    f"Missing or ambiguous published unit or rate for {label}."
                )
            self.rates[label] = self.amount


# Each tuple describes a public meter, its planner SKU and the conversion
# from retail units to one whole planner unit.
METERS = {
    "Price": ("Standard App", "Standard", "app-month", "1/Month", 1),
    "Enterprise-grade edge": (
        "Standard Azure Front Door Add-on",
        "Enterprise-grade edge",
        "edge app-month",
        "1 Hour",
        730,
    ),
    "Bandwidth Overage": (
        "Standard Bandwidth Usage",
        "Standard bandwidth",
        "GB of total bandwidth",
        "1 GB",
        1,
    ),
}


def _pricing_table(html):
    page = _Standard()
    page.feed(html)
    page.close()
    if not page.allowance or page.rates.keys() != METERS.keys():
        raise ValueError("Missing a Standard price or allowance on the pricing page.")
    keys = page.rates["Price"].keys()
    if any(rates.keys() != keys for rates in page.rates.values()):
        raise ValueError("The Standard components list different pricing locations.")
    plans = {}
    for location in keys & page.locations.keys():
        name = page.locations[location]
        code = name.lower().replace(" ", "")
        if code in plans or not name:
            raise ValueError("Ambiguous region name on the pricing page.")
        plans[code] = (
            name,
            {label: rates[location] for label, rates in page.rates.items()},
        )
    return plans, keys - page.locations.keys()


# Only region names and component labels can leave the subprocess. Exercise
# the same selector and calculator used for an actual pasted price response.
CHECK = r"""
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const locations = require("./docs/plan-regions.js");
const {response, checks} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const page = JSON.parse(response);
const failed = [];
for (const {region, name, label, meter, sku, unit, rate, cents} of checks) {
  try {
    const place = locations.find(name);
    if (place?.code !== region || place.name !== name || place.cloud !== "Public") throw Error();
    const Items = page.Items.filter(r => r.armRegionName === region && r.meterName === meter);
    const bandwidth = label === "Bandwidth Overage";
    const row = {id:"app", name:"Example", service:"Static Web Apps", region, sku, unit,
      quantity:1, usage:bandwidth ? 80 : 1, included:0, ...(bandwidth ? {scope:"Example"} : {})};
    const quote = retail.read(row, JSON.stringify({...page, Items, Count:Items.length}));
    if (quote.source !== "lookup" || !quote.matchedMeter ||
        quote.rate !== (bandwidth ? 0 : Number(rate)) ||
        quote.bands !== (bandwidth ? "100=" + model.decimalText(Number(rate)) : undefined)) throw Error();
    const first = {...row, ...quote};
    const rows = bandwidth ? [first, {...first, id:"second"}] : [first];
    const result = model.calculate({name:"Example", budget:null, rows});
    if (result.total !== cents || result.missing || result.rows.some(r=>r.billed !== (bandwidth ? 30 : 1)))
      throw Error();
    if (bandwidth && result.pricingGroups[0].free !== "100") throw Error();
  } catch {
    failed.push(region + " / " + meter);
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(html, response):
    plans, hidden = _pricing_table(html)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if not items or page["Count"] != len(items) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete nonempty retail response.")
    regions = {r["armRegionName"] for r in items}
    common = regions & plans.keys()
    if not common:
        raise ValueError("No selectable price locations matched the retail regions.")
    for label, names in (
        ("Retail regions without a selectable published price", regions - plans.keys()),
        ("Selectable published regions absent from retail", plans.keys() - regions),
        ("Published keys without a region selector label", hidden),
    ):
        if names:
            print(label + " — " + ", ".join(sorted(names)))

    checks, failures = [], []
    for region in sorted(common):
        name, prices = plans[region]
        for label, (meter, sku, unit, api_unit, scale) in METERS.items():
            rate = prices[label]
            bandwidth = label == "Bandwidth Overage"
            records = [
                r
                for r in items
                if r["armRegionName"] == region and r["meterName"] == meter
            ]
            records.sort(key=lambda r: r["tierMinimumUnits"])
            if (
                not isinstance(rate, Decimal)
                or not rate.is_finite()
                or rate <= 0
                or [r["tierMinimumUnits"] for r in records]
                != ([0, 100] if bandwidth else [0])
                or any(r["unitOfMeasure"] != api_unit for r in records)
                or (bandwidth and records[0]["retailPrice"] != 0)
                or records[-1]["retailPrice"] * scale != rate
            ):
                failures.append(region + " / " + meter)
                continue
            # A full Standard app-month, 730 hours of edge, or two apps
            # sharing 160 GB under one monthly subscription allowance.
            cents = (rate * (6000 if bandwidth else 100)).to_integral_value(
                rounding=ROUND_HALF_UP
            )
            checks.append(
                {
                    "name": name,
                    "region": region,
                    "label": label,
                    "meter": meter,
                    "sku": sku,
                    "unit": unit,
                    "rate": str(rate),
                    "cents": int(cents),
                }
            )

    result = subprocess.run(
        ["node", "-e", CHECK],
        cwd=Path(__file__).resolve().parent,
        input=json.dumps({"response": response, "checks": checks}),
        text=True,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if result.returncode:
        raise ValueError("The local planner could not verify the retail response.")
    failures.extend(json.loads(result.stdout))
    if failures:
        raise ValueError("Check missing or mismatched offers — " + ", ".join(failures))
    print(
        f"Verified {len(checks)} Static Web Apps prices and costs in {len(common)} shared regions."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the Microsoft pricing page and one Retail Prices API response",
    )
    cli.parse_args()
    try:
        verify(load(PRICING, "text/html"), load_retail())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Unexpected Microsoft pricing data. Review the page or API schema."
        ) from exc
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
