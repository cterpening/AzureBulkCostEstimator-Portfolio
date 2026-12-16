"""Compare Microsoft's Redis price table with one East US retail response in memory.

Run python check_managed_redis.py --live with Node.js available. No price files
are read or written. The API-only X1 has no published PAYG pair to verify.
"""

import argparse
import json
import re
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

PRICING = "https://azure.microsoft.com/en-us/pricing/details/managed-redis/"
RETAIL = "https://prices.azure.com/api/retail/prices"
SKUS = [
    f"{tier}{size}"
    for tier, sizes in (
        ("M", [10, 20, 50, 100, 150, 250, 350, 500, 700, 1000, 1500, 2000]),
        ("B", [0, 1, 3, 5, 10, 20, 50, 100, 150, 250, 350, 500, 700, 1000]),
        ("X", [3, 5, 10, 20, 50, 100, 150, 250, 350, 500, 700]),
        ("A", [250, 500, 700, 1000, 1500, 2000, 4500]),
    )
    for size in sizes
]

# Pass prices through stdin only. Keep all records for each SKU so the real
# selector can reject ambiguous meters, extra tiers or mismatched dimensions.
CHECK = r"""
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const {response, expected} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const page = JSON.parse(response);
if (!Array.isArray(page.Items) || page.Count !== page.Items.length || page.NextPageLink !== null)
  throw Error("Expected a single complete response.");
const rules = retail.options("Managed Redis");
const failed = [];
for (const [sku, plans] of Object.entries(expected)) {
  try {
    const Items = page.Items.filter(item => item.skuName === sku);
    const primary = Items.filter(item => item.isPrimaryMeterRegion === true);
    const offers = rules.filter(rule => rule.apiSku === sku);
    if (primary.length !== 1 || offers.length !== 2) throw Error();
    const text = JSON.stringify({...page, Count:Items.length, Items});
    for (const [i, plan] of plans.entries()) {
      const label = sku + (i === 0 ? ", non-HA" : ", high availability");
      const rule = offers.find(r => r.sku.endsWith(label));
      if (!rule || (rule.multiplier ?? 1) !== i + 1 || rule.unit !== "cache-hour" ||
          rule.apiUnit !== "1 Hour" || rule.thresholds)
        throw Error();
      const row = {
        id:sku, name:"Example", service:"Managed Redis", region:"eastus",
        sku:rule.sku, unit:rule.unit, quantity:3, usage:10.5, included:0
      };
      const quote = retail.read(row, text);
      if (quote.source !== "lookup" || quote.matchedMeter !== primary[0].meterId.toLowerCase() ||
          quote.rate !== Number(plan.rate) || quote.bands !== undefined) throw Error();
      const price = model.calculate({name:"Example", budget:null, rows:[{...row, ...quote}]});
      if (price.rows[0].billed !== 31.5 || price.total !== plan.cents) throw Error();
    }
  } catch {
    failed.push(sku);
  }
}
process.stdout.write(JSON.stringify(failed));
"""


class _Plans(HTMLParser):
    """Match each PAYG pair to its SKU, never to adjacent reservation prices."""

    def __init__(self):
        super().__init__()
        self.locations = {}
        self.plans = {}
        self.option = None
        self.cell = None
        self.payg = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "option":
            self.option = attrs.get("value")
            self.label = ""
        elif tag == "table":
            self.payg = False
        elif tag == "tr":
            self.cells = []
            self.rates = {}
        elif tag in ("th", "td"):
            self.cell = ""
        elif (
            tag == "span"
            and self.payg
            and self.cell is not None
            and len(self.cells) in (4, 5)
        ):
            if "data-amount" in attrs:
                if len(self.cells) in self.rates or "/hour" not in attrs.get(
                    "data-hour-format", ""
                ):
                    raise ValueError("Ambiguous or non-hourly Redis price.")
                data = json.loads(
                    attrs["data-amount"], parse_float=Decimal, parse_int=Decimal
                )
                self.rates[len(self.cells)] = data["regional"]

    def handle_data(self, data):
        if self.option:
            self.label += data
        if self.cell is not None:
            self.cell += data

    def handle_endtag(self, tag):
        if tag == "option" and self.option:
            self.locations[self.option] = "".join(self.label.lower().split())
            self.option = None
        elif tag in ("td", "th"):
            self.cells.append(" ".join(self.cell.split()))
            self.cell = None
        elif tag == "tr":
            if len(self.cells) >= 6 and self.cells[1] == "SKU":
                self.payg = self.cells[4].startswith(
                    "PAYG One Node (Non-High Availability)"
                ) and (self.cells[5] == "PAYG Two Node (High Availability)")
            elif self.payg:
                self._add_pair()
        elif tag == "table":
            self.payg = False

    def _add_pair(self):
        match = re.fullmatch(r"([MBXA]\d+)(?: \(Preview\))?", self.cells[1])
        if not match or self.rates.keys() != {4, 5}:
            raise ValueError("Unrecognized Managed Redis SKU or missing PAYG column.")
        sku = match[1]
        one, two = self.rates[4], self.rates[5]
        if not one or one.keys() != two.keys():
            raise ValueError(f"{sku} has mismatched one-node and two-node regions.")
        for location, base in one.items():
            # For example, us-east maps to East US. Ignore hidden amounts
            # without a selectable region rather than guessing an ARM name.
            region = self.locations.get(location)
            if not region:
                continue
            key = sku, region
            if key in self.plans or not re.fullmatch(r"[a-z][a-z0-9]+", region):
                raise ValueError(f"Ambiguous price location for {sku} in {location}.")
            if base <= 0 or two[location] != 2 * base:
                raise ValueError(f"Check PAYG multipliers for {sku} in {region}.")
            self.plans[key] = base, two[location]


def load_plans() -> dict[tuple[str, str], tuple[Decimal, Decimal]]:
    """Return (non-HA, HA) hourly USD by (SKU, ARM region) from the pricing page."""
    parser = _Plans()
    with urlopen(PRICING, timeout=30) as response:
        parser.feed(response.read().decode("utf-8"))
    parser.close()
    if {sku[0] for sku, _ in parser.plans} != set("MBXA"):
        raise ValueError(
            "Missing a Managed Redis PAYG tier. Check the Microsoft pricing page."
        )
    return parser.plans


def load_retail() -> str:
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "serviceName eq 'Redis Cache' and contains(productName, 'Azure Managed Redis') "
            "and priceType eq 'Consumption' and armRegionName eq 'eastus'",
        }
    )
    with urlopen(RETAIL + "?" + query, timeout=30) as response:
        if response.headers.get_content_type() != "application/json":
            raise ValueError("Expected an Azure retail JSON response.")
        data = response.read(262145)
    if len(data) > 262144:
        raise ValueError("The retail response exceeds 256 KiB.")
    return data.decode("utf-8")


def verify(plans, response):
    # Three caches running for 630 minutes each. Round the entire line once.
    expected = {
        sku: [
            {
                "rate": str(rate),
                "cents": int((3150 * rate).to_integral_value(rounding=ROUND_HALF_UP)),
            }
            for rate in plans[sku, "eastus"]
        ]
        for sku in SKUS
        if (sku, "eastus") in plans
    }
    result = subprocess.run(
        ["node", "-e", CHECK],
        cwd=Path(__file__).resolve().parent,
        input=json.dumps({"expected": expected, "response": response}),
        text=True,
        check=False,
        capture_output=True,
        timeout=30,
    )
    if result.returncode:
        raise ValueError(
            "Cannot verify the complete retail response with the local planner."
        )
    failures = [sku for sku in SKUS if sku not in expected] + json.loads(result.stdout)
    if failures:
        raise ValueError(
            "Missing or mismatched East US Redis offers: " + ", ".join(failures)
        )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read Microsoft's pricing HTML and one Azure retail response",
    )
    cli.parse_args()
    try:
        verify(load_plans(), load_retail())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        message = f"HTTP {exc.code}. No retry attempted."
        if wait:
            message += " Retry-After: " + wait
        raise SystemExit(message) from exc
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
    print(
        f"Verified {len(SKUS) * 2} East US PAYG selections and costs for {len(SKUS)} Managed Redis SKUs."
    )
