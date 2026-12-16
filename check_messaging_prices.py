"""Check Microsoft's Service Bus and Relay pricing table against one retail response.

Run python check_messaging_prices.py --live with Node.js available. Responses and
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

PRICING = "https://azure.microsoft.com/en-us/pricing/details/service-bus/"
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
            "$filter": "serviceName eq 'Service Bus' and productName eq 'Service Bus' "
            "and (skuName eq 'Standard' or skuName eq 'Hybrid Connections' "
            "or skuName eq 'Basic' or skuName eq 'Premium') "
            "and priceType eq 'Consumption'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


# Published table, planner fields, API unit, conversion, usage beyond the
# last tier, published units and thresholds. The page includes 5 GB with
# Hybrid Connections in the overage label rather than in a separate row.
METERS = {
    "Standard Base Unit": (
        "Standard",
        "Standard",
        "subscription-hour",
        "1/Hour",
        1,
        730,
        "/hour",
        {0: "Base charge1"},
    ),
    "Standard Messaging Operations": (
        "Standard",
        "Standard operations",
        "million operations",
        "1M",
        1,
        2550,
        "per million operations",
        {
            0: "First 13M ops/month",
            13: "Next 87M ops (13-100M ops)/month",
            100: "Next 2,400M ops (100-2,500M ops)/month",
            2500: "Over 2,500M ops/month",
        },
    ),
    "Standard Brokered Connection": (
        "Standard Tier",
        "Standard brokered connections",
        "connection-month",
        "1",
        1,
        500025,
        "per connection/month",
        {
            0: "First 1K/month",
            1000: "Next 99K (1K-100K)/month",
            100000: "Next 400K (100K-500K)/month",
            500000: "Over 500K/month",
        },
    ),
    "Hybrid Connections Listener Unit": (
        "Hybrid Connection Pricing",
        "Hybrid Connections",
        "listener-month",
        "1 Hour",
        730,
        1,
        "per listener",
        {0: "Connection charge (includes 5 GB of data/month)"},
    ),
    "Hybrid Connections Data Transfer": (
        "Hybrid Connection Pricing",
        "Hybrid transfer",
        "GB of total hybrid transfer",
        "1 GB",
        1,
        12,
        "/GB",
        {0: None, 5: "Data transfer overage (data exceeding the included 5 GB/month)*"},
    ),
    "Basic Messaging Operations": (
        "Basic",
        "Basic messaging operations",
        "million operations",
        "1M",
        1,
        17,
        "per million operations",
        {0: "Operations"},
    ),
    "Premium Messaging Unit": (
        "Premium",
        "Premium (confirm billed units across partitions and daily peak)",
        "messaging unit-hour",
        "1/Hour",
        1,
        144,
        "/hour",
        {0: "Hourly1"},
    ),
}


def _offers():
    # The published per-listener price covers 730 hours. Validate both
    # planner choices independently against that price and one API meter.
    for meter, spec in METERS.items():
        yield meter, spec, 1
    meter = "Hybrid Connections Listener Unit"
    table, _, _, unit, scale, _, published, rows = METERS[meter]
    hourly = (
        table, "Hybrid Connections (whole hours)", "listener-hour",
        unit, scale, 365, published, rows,
    )
    yield meter, hourly, 730


# Only the rows shown for each selector count. The UAE operation table
# starts with a paid block. Malaysia and South Africa keep the matching
# Included rows from the main tables, followed by one paid tier.
_UAE_OPERATIONS = {
    0: "First 87M ops/month",
    87: "Next 2,400M ops (87-2,487M ops)/month",
    2487: "Over 2,487M ops/month",
}
_CONNECTIONS = {0: "First 1K/month", 1000: "Over 1K/month"}
LOCAL_SCHEDULES = {
    "Standard Messaging Operations": {
        "uaecentral": _UAE_OPERATIONS,
        "uaenorth": _UAE_OPERATIONS,
        "malaysiawest": {0: "First 13M ops/month", 13: "Over 13M ops/month"},
    },
    "Standard Brokered Connection": {
        "malaysiawest": _CONNECTIONS,
        "southafricanorth": _CONNECTIONS,
        "southafricawest": _CONNECTIONS,
    },
}


class _Pricing(HTMLParser):
    def __init__(self):
        super().__init__()
        self.locations = {}
        self.rates = {}
        self.region_select = False
        self.option = self.cell = self.table = None
        self.units = {
            (table, label): ("Included" if len(rows) > 1 and start == 0 else unit)
            for table, *_, unit, rows in METERS.values()
            for start, label in rows.items()
            if label
        }
        for meter, schedules in LOCAL_SCHEDULES.items():
            table, *_, unit, _labels = METERS[meter]
            for labels in schedules.values():
                for label in labels.values():
                    self.units.setdefault((table, label), unit)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "select":
            self.region_select = attrs.get("id") == "region-selector"
        elif tag == "option" and self.region_select:
            self.option = attrs.get("value")
            self.title = ""
        elif tag == "table":
            self.table = None
        elif tag == "tr":
            self.cells = []
            self.amount = None
            self.visible = set(attrs.get("data-condition-region", "").split())
        elif tag in ("td", "th"):
            self.cell = ""
        elif (
            tag == "span"
            and self.cell is not None
            and len(self.cells) == 1
            and (self.table, self.cells[0]) in self.units
            and "data-amount" in attrs
        ):
            if self.amount is not None:
                raise ValueError("Duplicate price in one published cell.")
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
            name = " ".join(self.title.split())
            if (
                not name
                or self.option in self.locations
                or name in self.locations.values()
            ):
                raise ValueError("Ambiguous location in the pricing selector.")
            self.locations[self.option] = name
            self.option = None
        elif tag == "select":
            self.region_select = False
        elif tag in ("td", "th"):
            self.cells.append(" ".join(self.cell.split()))
            self.cell = None
        elif tag == "tr" and self.cells:
            if self.table is None:
                self.table = self.cells[0]
            key = self.table, self.cells[0]
            if key in self.units:
                self._record(key)
        elif tag == "table":
            self.table = None

    def _record(self, key):
        unit = self.units[key]
        if unit == "Included" and self.cells[1] == "Included" and self.amount is None:
            amounts = dict.fromkeys(self.visible, Decimal(0))
        elif unit != "Included" and self.cells[1].endswith(unit) and self.amount:
            amounts = {
                k: v
                for k, v in self.amount.items()
                if not self.visible or k in self.visible
            }
            if any(
                not isinstance(v, Decimal) or not v.is_finite() or v <= 0
                for v in amounts.values()
            ):
                raise ValueError("Invalid published rate for " + key[1])
        else:
            raise ValueError("Check published unit for " + key[1])
        rates = self.rates.setdefault(key, {})
        if not amounts or rates.keys() & amounts.keys():
            raise ValueError("Missing or duplicate published rates for " + key[1])
        rates.update(amounts)


# Check the generated filters before selecting their exact subset of our
# single response. Require rejection when the local schedule is incomplete
# or cannot be paired with the Global primary. Never log a raw response.
CHECK = r"""
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const {response, checks} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const page = JSON.parse(response);
const failed = [];
for (const {region, meter, sku, unit, apiUnit, usage, starts, rates, cents, blocked, direct} of checks) {
  let stage = "request";
  try {
    const relay = meter.startsWith("Hybrid Connections ");
    const apiSku = relay ? "Hybrid Connections" : meter.split(" ")[0];
    const row = {id:"one",name:"Test",service:relay ? "Relay" : "Service Bus",region,sku,unit,
      quantity:1,usage,included:0,...(starts.length > 1 ? {scope:"Test"} : {})};
    const params = new URL(retail.url(retail.request(row))).searchParams;
    const localFilter = "armRegionName eq '" + region + "'";
    const regionFilter = direct ? localFilter : "(" + localFilter + " or armRegionName eq 'Global')";
    const filter = regionFilter + " and " +
      "priceType eq 'Consumption' and serviceName eq 'Service Bus' and productName eq 'Service Bus' " +
      "and skuName eq '" + apiSku + "' and meterName eq '" + meter + "'";
    if (params.get("meterRegion") !== (direct ? "'primary'" : null) || params.get("$filter") !== filter ||
        params.get("api-version") !== "2023-01-01-preview" || params.get("currencyCode") !== "'USD'") throw Error();
    const Items = page.Items.filter(r => (direct
      ? r.armRegionName === region && r.isPrimaryMeterRegion === true
      : [region,"Global"].includes(r.armRegionName)) &&
      r.serviceName === "Service Bus" && r.productName === "Service Bus" && r.type === "Consumption" &&
      r.skuName === apiSku && r.meterName === meter);
    // The planner sees the complete query, including any Standard monthly
    // base records. Only the independent expected meter uses the API unit.
    if (meter === "Standard Base Unit") {
      const monthly = Items.filter(r => r.unitOfMeasure === "1/Month");
      if (monthly.length) {
        stage = "monthly records without hourly evidence";
        let accepted = false;
        try {
          retail.read(row, JSON.stringify({...page,Items:monthly,Count:monthly.length}));
          accepted = true;
        } catch {}
        if (accepted) throw Error();
      }
    }
    stage = "selection";
    let quote;
    try {
      quote = retail.read(row, JSON.stringify({...page,Items,Count:Items.length}));
    } catch (error) {
      if (blocked) continue;
      throw error;
    }
    if (blocked) throw Error();
    stage = "evidence";
    const local = Items.find(r=>r.armRegionName===region && r.unitOfMeasure===apiUnit);
    const bands = starts.slice(1).map((n,i)=>n+"="+model.decimalText(Number(rates[i+1]))).join(" | ");
    if (quote.source !== "lookup" || quote.matchedMeter !== local.meterId ||
        quote.primaryRegion !== (local.isPrimaryMeterRegion ? undefined : "Global") ||
        quote.rate !== Number(rates[0]) || quote.bands !== (bands || undefined)) throw Error();
    stage = "calculation";
    const result = model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    const free = Number(rates[0]) === 0 ? starts[1] : 0;
    if (result.missing || result.total !== cents || result.rows[0].billed !== usage - free ||
        (bands && result.pricingGroups[0].free !== String(free))) throw Error();
  } catch {
    failed.push(region+" / "+meter+" / "+unit+" / "+stage);
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def _node(code, data=None):
    result = subprocess.run(
        ["node", "-e", code],
        cwd=Path(__file__).resolve().parent,
        input=json.dumps(data),
        text=True,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if result.returncode:
        raise ValueError("The local planner could not verify the retail response.")
    return json.loads(result.stdout)


def verify(html, response):
    page = _Pricing()
    page.feed(html)
    page.close()
    if page.rates.keys() != page.units.keys():
        raise ValueError("Missing published rows. Review the Service Bus pricing page.")
    data = json.loads(response, parse_float=Decimal)
    items = data["Items"]
    if not items or data["Count"] != len(items) or data["NextPageLink"] is not None:
        raise ValueError("Expected one complete nonempty retail response.")
    regions = {r["armRegionName"] for r in items}
    planner = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {r["name"]: r["code"] for r in planner if r["cloud"] == "Public"}
    locations = {
        public[name]: key for key, name in page.locations.items() if name in public
    }
    common = regions & locations.keys()
    if "eastus" not in common or "Global" not in regions:
        raise ValueError("Missing East US or Global evidence.")
    for label, names in (
        (
            "Selector names outside the public planner",
            set(page.locations.values()) - public.keys(),
        ),
        (
            "Retail regions without a selectable public match",
            regions - locations.keys() - {"Global"},
        ),
        ("Selectable public regions absent from retail", locations.keys() - regions),
        ("Public planner regions without a selector", set(public.values()) - locations.keys()),
        (
            "Published keys without a selector",
            set().union(*page.rates.values()) - page.locations.keys(),
        ),
    ):
        if names:
            print(label + " - " + ", ".join(sorted(names)))

    checks, failures, excluded = [], [], {}
    for meter, spec, divisor in _offers():
        table, sku, unit, api_unit, scale, usage, _, default = spec
        offer = meter + " / " + unit
        schedules = LOCAL_SCHEDULES.get(meter, {})
        failures.extend(
            region + " / " + offer for region in sorted(schedules.keys() - common)
        )
        records = {}
        for item in items:
            if item["meterName"] == meter:
                key = item["armRegionName"], item["unitOfMeasure"]
                records.setdefault(key, []).append(item)
        for group in records.values():
            group.sort(key=lambda r: r["tierMinimumUnits"])
        primary = records.get(("Global", api_unit))
        if not primary:
            raise ValueError("Missing Global meter for " + offer)
        for region in sorted(common):
            location = locations[region]
            local = records.get((region, api_unit), [])
            direct = region in schedules
            labels = schedules.get(region, default)
            starts = list(labels)
            rates = [
                page.rates[table, label].get(location) if label else Decimal(0)
                for label in labels.values()
            ]
            blocked = None
            cents = 0
            if not local:
                blocked = "no local meter"
            elif None in rates:
                failures.append(region + " / " + offer + " / missing published rate")
                continue
            elif direct and not all(r["isPrimaryMeterRegion"] for r in local):
                failures.append(region + " / " + offer + " / missing regional primary")
                continue
            elif [r["tierMinimumUnits"] for r in local] != starts:
                failures.append(region + " / " + offer + " / tier thresholds")
                continue
            elif [r["retailPrice"] * scale for r in local] != rates:
                failures.append(region + " / " + offer + " / published rate mismatch")
                continue
            elif not local[0]["isPrimaryMeterRegion"] and any(
                a["effectiveStartDate"] != b["effectiveStartDate"]
                for a, b in zip(local, primary, strict=True)
            ):
                blocked = "different effective dates"
            else:
                rates = [rate / divisor for rate in rates]
                cost = sum(
                    (stop - start) * rate
                    for start, stop, rate in zip(
                        starts, starts[1:] + [usage], rates, strict=True
                    )
                )
                cents = int((cost * 100).to_integral_value(rounding=ROUND_HALF_UP))
            if blocked:
                excluded.setdefault(offer + " / " + blocked, []).append(region)
                if region == "eastus" or direct:
                    failures.append(region + " / " + offer + " / " + blocked)
            checks.append(
                {
                    "region": region,
                    "meter": meter,
                    "sku": sku,
                    "unit": unit,
                    "apiUnit": api_unit,
                    "usage": usage,
                    "starts": starts,
                    "rates": list(map(str, rates)),
                    "cents": cents,
                    "blocked": blocked,
                    "direct": direct,
                }
            )

    failures.extend(_node(CHECK, {"response": response, "checks": checks}))
    for reason, names in excluded.items():
        print("Rejected " + reason + " - " + ", ".join(names))
    if failures:
        raise ValueError("Check missing or mismatched offers - " + ", ".join(failures))
    for meter, spec, _ in _offers():
        unit = spec[2]
        matched = [c for c in checks if c["meter"] == meter and c["unit"] == unit]
        held = sum(bool(c["blocked"]) for c in matched)
        print(f"{meter} / {unit} - {len(matched) - held} verified, {held} excluded")
    queried = common | {"Global"}
    monthly = sum(
        r["meterName"] == "Standard Base Unit"
        and r["unitOfMeasure"] == "1/Month"
        and r["armRegionName"] in queried
        for r in items
    )
    print(f"Standard Base Unit - {monthly} monthly records tested alongside hourly records.")
    passed = sum(not c["blocked"] for c in checks)
    complete = common - {c["region"] for c in checks if c["blocked"]}
    print(
        f"Verified {passed} Service Bus and Relay offers and costs across {len(common)} shared regions. "
        f"All eight passed in {len(complete)} regions including East US."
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
        source = "Retail API" if exc.url.startswith(RETAIL) else "Pricing page"
        raise SystemExit(
            f"{source} HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Unexpected Microsoft pricing data. Review the page or API schema."
        ) from exc
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
