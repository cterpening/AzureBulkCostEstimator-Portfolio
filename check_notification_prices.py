"""Check Notification Hubs retail offers with python check_notification_prices.py --live.

Uses one Microsoft pricing page and one public API request. Amounts and raw
responses stay in memory. Node.js runs the same selectors as the estimator.
"""

import argparse
import json
import subprocess
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from html.parser import HTMLParser
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load

PRICING = "https://azure.microsoft.com/en-us/pricing/details/notification-hubs/"
BASE = "Base charge per namespace"
GRANT = "Included pushes per subscription per tier"
PUSHES = "Additional pushes per subscription per tier (price per million pushes)"
ZONE = "Availability Zones"
PRIVATE = "Private Link"
METERS = {
    "Basic Unit": ("Basic", "Basic base charge", "namespace-month", [0]),
    "Standard Unit": ("Standard", "Standard base charge", "namespace-month", [0]),
    "Basic Pushes": ("Basic", "Basic pushes", "million pushes", [0, 10]),
    "Standard Pushes": ("Standard", "Standard pushes", "million pushes", [0, 10, 100]),
    "Availability Zones Unit": (
        "Availability Zones SKU",
        "Availability zone add-on",
        "zone add-on month",
        [0],
    ),
    "Private Link Unit": (
        "Private Link",
        "Private Link add-on",
        "Private Link add-on month",
        [0],
    ),
}


def load_retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "serviceName eq 'Notification Hubs' and productName eq 'Notification Hubs' and priceType eq 'Consumption'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


class _Hubs(HTMLParser):
    """Preserve region conditions on both whole cells and individual bands."""

    def __init__(self):
        super().__init__()
        self.locations = {}
        self.rows = {}
        self.region_select = self.pricing = False
        self.option = self.cell = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "select":
            self.region_select = attrs.get("id") == "region-selector"
        elif tag == "option" and self.region_select:
            self.option = attrs.get("value")
            self.title = ""
        elif tag == "table":
            self.pricing = False
        elif tag == "tr":
            self.cells = []
        elif tag in ("td", "th"):
            self.cell = []
            self._segment(attrs)
        elif tag == "span" and self.cell is not None:
            if "data-condition-region" in attrs:
                self._segment(attrs)
            if "data-amount" in attrs and self.pricing:
                if self.cell[-1]["rates"]:
                    raise ValueError("Duplicate prices in one band.")
                self.cell[-1]["rates"] = json.loads(
                    attrs["data-amount"], parse_int=Decimal, parse_float=Decimal
                )["regional"]

    def _segment(self, attrs):
        self.cell.append(
            {
                "text": "",
                "regions": set(attrs.get("data-condition-region", "").split()),
                "invert": "wa-conditionalDisplay-invertMatch"
                in attrs.get("class", "").split(),
                "rates": {},
            }
        )

    def handle_data(self, text):
        if self.option:
            self.title += text
        if self.cell is not None:
            self.cell[-1]["text"] += text

    def handle_endtag(self, tag):
        if tag == "option" and self.option:
            name = " ".join(self.title.split())
            if (
                not name
                or name in self.locations
                or self.option in self.locations.values()
            ):
                raise ValueError("Ambiguous location in region selector.")
            self.locations[name] = self.option
            self.option = None
        elif tag == "select":
            self.region_select = False
        elif tag in ("td", "th") and self.cell is not None:
            for segment in self.cell:
                segment["text"] = " ".join(segment["text"].split())
            self.cells.append(self.cell)
            self.cell = None
        elif tag == "tr" and self.cells:
            titles = [cell[0]["text"] for cell in self.cells]
            if titles == ["", "Free", "Basic", "Standard"]:
                self.pricing = True
            elif self.pricing and titles[0] in (BASE, GRANT, PUSHES, ZONE, PRIVATE):
                if titles[0] in self.rows:
                    raise ValueError("Repeated Notification Hubs pricing row.")
                self.rows[titles[0]] = self.cells[1:]
        elif tag == "table":
            self.pricing = False

    def visible(self, key, location):
        return [
            [
                (s["text"], s["rates"].get(location))
                for s in cell
                if s["text"]
                and (not s["regions"] or (location in s["regions"]) != s["invert"])
            ]
            for cell in self.rows[key]
        ]

    def published(self, location):
        result = {}
        base = self.visible(BASE, location)
        grant = [text for cell in self.visible(GRANT, location) for text, _ in cell]
        pushes = self.visible(PUSHES, location)
        if len(base) != 3 or len(grant) != 3 or len(pushes) != 3:
            raise ValueError("Unexpected tier columns for " + location)
        for i, tier in enumerate(["Basic", "Standard"], 1):
            ((text, rate),) = base[i]
            if rate is None and not pushes[i]:
                continue
            if not text.endswith("/month") or rate is None:
                raise ValueError("Missing monthly namespace price for " + location)
            result[tier + " Unit"] = [rate]
            labels = ["0-10 million pushes - Included"]
            labels += (
                ["10+ million pushes -"]
                if i == 1
                else ["10-100 million pushes -", "100+ million pushes -"]
            )
            if (
                grant[i] != "10 million"
                or len(pushes[i]) != len(labels)
                or any(
                    not text.startswith(expected)
                    for expected, (text, _) in zip(labels, pushes[i], strict=True)
                )
                or pushes[i][0][1] is not None
            ):
                raise ValueError(
                    "Unexpected subscription grant or push bands for " + location
                )
            result[tier + " Pushes"] = [Decimal(0)] + [
                price for _, price in pushes[i][1:]
            ]
        for addon in [ZONE, PRIVATE]:
            free, basic, standard = self.visible(addon, location)
            ((text, rate),) = free
            if free != basic or free != standard or not text.endswith("/month"):
                raise ValueError("Unexpected add-on prices for " + location)
            if rate is not None:
                result[addon + " Unit"] = [rate]
        for key, rates in result.items():
            paid = rates[1:] if key.endswith(" Pushes") else rates
            if any(
                not isinstance(v, Decimal) or not v.is_finite() or v <= 0 for v in paid
            ):
                raise ValueError("Invalid public price for " + key + " / " + location)
        return result


# Do not feed the planner a pre-selected price. Match its generated query, then
# use the full set of records for that query, including any Global primary.
CHECK = r"""
const retail = require("./docs/plan-retail.js"), model = require("./docs/plan-model.js");
const {response,checks} = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page = JSON.parse(response), failed = [];
const service = "Notification Hubs";
for (const {region,meter,apiSku,sku,unit,starts,rates,usage,cents,blocked} of checks) {
  let stage="request";
  try {
    const direct=meter==="Private Link Unit";
    const row={id:"one",name:"Example",service,sku,region,unit,quantity:1,usage,included:0,
      ...(starts.length>1?{scope:"One subscription"}:{})};
    const params=new URL(retail.url(retail.request(row))).searchParams;
    const local="armRegionName eq '"+region+"'";
    const filter=(direct?local:"("+local+" or armRegionName eq 'Global')")+" and "+
      "priceType eq 'Consumption' and serviceName eq 'Notification Hubs' and productName eq 'Notification Hubs' "+
      "and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if (params.get("meterRegion")!==(direct?"'primary'":null) || params.get("$filter")!==filter ||
        params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    const Items=page.Items.filter(r=>(direct ? r.armRegionName===region && r.isPrimaryMeterRegion===true :
      [region,"Global"].includes(r.armRegionName)) && r.serviceName===service && r.productName===service &&
      r.type==="Consumption" && r.skuName===apiSku && r.meterName===meter);
    stage="selection";
    let quote;
    try { quote=retail.read(row,JSON.stringify({...page,Items,Count:Items.length})); }
    catch (error) { if (blocked) continue; throw error; }
    if (blocked) throw Error();
    stage="evidence";
    const record=Items.find(r=>r.armRegionName===region);
    const bands=starts.slice(1).map((n,i)=>n+"="+model.decimalText(Number(rates[i+1]))).join(" | ");
    if (quote.source!=="lookup" || quote.matchedMeter!==record.meterId ||
        quote.primaryRegion!==(record.isPrimaryMeterRegion?undefined:"Global") ||
        quote.rate!==Number(rates[0]) || quote.bands!==(bands||undefined)) throw Error();
    stage="calculation";
    const priced={...row,...quote};
    const calc=model.calculate({name:"Example",budget:null,rows:[priced]});
    if (calc.missing || calc.total!==cents || calc.rows[0].billed!==usage-(bands?10:0)) throw Error();
    if (bands) {
      stage="shared allowance";
      const rows=[{...priced,usage:7},{...priced,id:"two",usage:usage-7}];
      const shared=model.calculate({name:"Example",budget:null,rows});
      if (shared.missing || shared.total!==cents || shared.pricingGroups.length!==1 ||
          shared.pricingGroups[0].free!=="10") throw Error();
    }
  } catch { failed.push(region+" / "+meter+" / "+stage); }
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(html, response):
    page = _Hubs()
    page.feed(html)
    page.close()
    data = json.loads(response, parse_float=Decimal)
    items = data["Items"]
    if not items or data["Count"] != len(items) or data["NextPageLink"] is not None:
        raise ValueError("Expected a complete nonempty retail response.")
    planner = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {r["code"]: r["name"] for r in planner if r["cloud"] == "Public"}
    published = {
        code: page.published(page.locations[name])
        for code, name in public.items()
        if name in page.locations
    }
    if "eastus" not in published:
        raise ValueError("Missing East US in the pricing selector.")
    if absent := public.keys() - published.keys():
        print(
            "Public regions outside the pricing selector - " + ", ".join(sorted(absent))
        )
    checks = []
    rejected = defaultdict(set)
    for meter, (api_sku, sku, unit, starts) in METERS.items():
        api_unit = "1M" if len(starts) > 1 else "1/Month"
        records = defaultdict(list)
        for item in items:
            if item["meterName"] == meter and item["unitOfMeasure"] == api_unit:
                records[item["armRegionName"]].append(item)
        for rows in records.values():
            rows.sort(key=lambda r: r["tierMinimumUnits"])
        primary = records["Global"]
        if (
            meter != "Private Link Unit"
            and [r["tierMinimumUnits"] for r in primary] != starts
        ):
            raise ValueError("Missing Global schedule for " + meter)
        for region, offers in published.items():
            rates = offers.get(meter, [])
            local = records[region]
            blocked = None
            if not rates and not local:
                blocked = "unlisted"
            elif [r["tierMinimumUnits"] for r in local] != starts or [
                r["retailPrice"] for r in local
            ] != rates:
                raise ValueError(
                    "Published and retail schedules differ for "
                    + region
                    + " / "
                    + meter
                )
            elif not local[0]["isPrimaryMeterRegion"]:
                fields = (
                    "meterId",
                    "type",
                    "currencyCode",
                    "reservationTerm",
                    "tierMinimumUnits",
                    "serviceFamily",
                    "armSkuName",
                    "serviceId",
                    "serviceName",
                    "productName",
                    "meterName",
                    "unitOfMeasure",
                    "effectiveStartDate",
                    "effectiveEndDate",
                    "retailPrice",
                    "unitPrice",
                    "productId",
                    "skuName",
                )
                differences = {
                    k
                    for a, b in zip(local, primary, strict=True)
                    for k in fields
                    if a.get(k) != b.get(k)
                }
                if differences:
                    blocked = "Global mismatch in " + ", ".join(sorted(differences))
                    rejected[meter, blocked].add(region)
            usage = 140 if len(starts) > 1 else 2
            amount = (
                sum(
                    (end - start) * rate
                    for start, end, rate in zip(
                        starts, starts[1:] + [usage], rates, strict=True
                    )
                )
                if rates
                else Decimal(0)
            )
            checks.append(
                {
                    "meter": meter,
                    "region": region,
                    "apiSku": api_sku,
                    "sku": sku,
                    "unit": unit,
                    "starts": starts,
                    "usage": usage,
                    "cents": int(
                        (amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
                    ),
                    "rates": list(map(str, rates)),
                    "blocked": blocked,
                }
            )
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Failed planner checks - " + ", ".join(failures[:8]))
    if any(c["blocked"] for c in checks if c["region"] == "eastus"):
        raise ValueError("Missing East US evidence.")
    for (meter, reason), regions in rejected.items():
        print(f"Rejected {meter} / {reason} - " + ", ".join(sorted(regions)))
    for meter in METERS:
        cases = [c for c in checks if c["meter"] == meter and c["rates"]]
        print(
            f"{meter} - {sum(not c['blocked'] for c in cases)} verified of {len(cases)} listed"
        )
    passed = sum(not c["blocked"] for c in checks)
    listed = sum(bool(c["rates"]) for c in checks)
    print(
        f"Verified {passed}/{listed} listed offers and costs across {len(published)} pricing regions. "
        f"Rejected {len(checks) - listed} unlisted combinations."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the Microsoft price table and one Retail Prices API response",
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
