"""Compare published Integration Accounts hourly prices with Microsoft retail.

Run python check_integration_accounts.py --live. The one pricing page and
one USD consumption response stay in memory. No account or workbook needed.
"""

import argparse
import json
import re
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/logic-apps/"
TIERS = ("Basic", "Standard", "Premium (Bring Your Own Storage)")
# The pricing page multiplies each monthly amount by this finite decimal
# to publish its hourly equivalent. Compare the complete data-amount value.
# For costs, use the exact monthly numerator divided by 730 only once.
HOURLY_FACTOR = (Decimal(1) / 730).quantize(Decimal("1e-17"))


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "priceType eq 'Consumption' and serviceName eq 'Logic Apps' "
            "and productName eq 'Logic Apps Integration Account'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _location_rates(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for key, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if not name or name in places or key in places.values():
            raise ValueError("Ambiguous pricing region.")
        places[name] = key
    tables = []
    for tbl in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.DOTALL):
        if not ("EDI Trading Agreements" in tbl and "Batch Configs" in tbl):
            continue
        cols, *rows = re.findall(r"<tr\b[^>]*>(.*?)</tr>", tbl, re.DOTALL)
        tiers = [
            _text(cell)
            for cell in re.findall(r"<th\b[^>]*>(.*?)</th>", cols, re.DOTALL)
        ]
        if tuple(tiers) != ("", *TIERS):
            raise ValueError(f"Unexpected billing tiers {tiers}")
        (amounts,) = [
            cells
            for row in rows
            if (cells := re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.DOTALL))
            and _text(cells[0]) == "Price/Hour"
        ]
        prices = {}
        for tier, cell in zip(TIERS, amounts[1:], strict=True):
            values = _amount(cell)
            if not values or any(not v.is_finite() or v <= 0 for v in values.values()):
                raise ValueError("Expected positive hourly prices.")
            prices[tier.split()[0]] = values
        tables.append(prices)
    if not tables or any(t != tables[0] for t in tables):
        raise ValueError("Missing or conflicting account tables.")
    return places, tables[0]


# Reproduce each exact query by subsetting a single response. A non-primary
# regional record must be paired with the same active Global primary.
CHECK = r"""
const retail=require("./docs/plan-retail.js");
const model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failed=[];
for(const {tier,region,blocked,costs,rate,id,paired} of checks) {
  for (const [unit,usage,units] of [["account-month",1,1],["account-hour",137,730]]) {
    const row={id:"account",name:"Example",quantity:3,usage,included:0,region,unit,
      service:"Integration Accounts",sku:tier+" integration account"};
    let stage="request";
    try {
      const url=new URL(retail.url(retail.request(row)));
      const expected="(armRegionName eq '"+region+"' or armRegionName eq 'Global') and "+
        "priceType eq 'Consumption' and serviceName eq 'Logic Apps' and "+
        "productName eq 'Logic Apps Integration Account' and skuName eq '"+tier+
        "' and meterName eq '"+tier+" Unit'";
      const params=url.searchParams;
      stage="filter";
      if (url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" ||
          params.size!==3 || params.get("$filter")!==expected ||
          params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      const Items=page.Items.filter(r=>[region,"Global"].includes(r.armRegionName) &&
        r.serviceName==="Logic Apps" && r.productName==="Logic Apps Integration Account" &&
        r.type==="Consumption" && r.skuName===tier && r.meterName===tier+" Unit");
      stage="selection";
      const quote=retail.read(row,JSON.stringify({...page,Items,Count:Items.length}));
      stage="evidence";
      if (blocked || quote.source!=="lookup" || quote.rate!==Number(rate) || quote.matchedMeter!==id ||
          quote.primaryRegion!==(paired?"Global":undefined) || (quote.priceUnits??1)!==units) throw Error();
      stage="cost";
      const result=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
      if (result.missing || result.total!==costs[unit] || result.rows[0].billed!==usage*3) throw Error();
    } catch {
      if (!blocked || !["request","selection"].includes(stage)) failed.push(region+" / "+tier+" / "+unit+" / "+stage);
    }
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def _check(region, tier, records, hourly):
    case = {"region": region, "tier": tier}
    local = records.get(region)
    if hourly is None:
        return dict(case, blocked="unlisted")
    if not local:
        return dict(case, blocked="no local record")
    monthly = local["retailPrice"]
    if (
        local["unitOfMeasure"] != "1/Month"
        or local["tierMinimumUnits"] != 0
        or local["unitPrice"] != monthly
        or monthly <= 0
    ):
        raise ValueError(f"Unexpected billing terms in {region} for {tier}.")
    if monthly * HOURLY_FACTOR != hourly:
        return dict(case, blocked="price differs from public table")
    paired = not local["isPrimaryMeterRegion"]
    if paired:
        primary = records["Global"]
        if any(
            primary.get(k) != local.get(k)
            for k in ("effectiveStartDate", "effectiveEndDate")
        ):
            return dict(case, blocked="conflicting Global dates")
        if primary["meterId"] != local["meterId"] or primary["retailPrice"] != monthly:
            return dict(case, blocked="different Global meter or price")
    costs = {
        unit: int(
            (monthly * 3 * usage * 100 / divisor).quantize(
                Decimal(1), rounding=ROUND_HALF_UP
            )
        )
        for unit, usage, divisor in (
            ("account-month", 1, 1),
            ("account-hour", 137, 730),
        )
    }
    return dict(
        case, paired=paired, rate=str(monthly), id=local["meterId"], costs=costs
    )


def verify(html, response):
    places, rates = _location_rates(html)
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if (
        not page["Items"]
        or page["Count"] != len(page["Items"])
        or page["NextPageLink"] is not None
    ):
        raise ValueError("Expected one complete retail price response.")
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {
        r["code"]: places.get(r["name"]) for r in regions if r["cloud"] == "Public"
    }
    checks = []
    for tier, by_region in rates.items():
        records = {}
        for item in page["Items"]:
            if item["skuName"] != tier or item["meterName"] != tier + " Unit":
                continue
            loc = item["armRegionName"]
            if loc in records:
                raise ValueError(f"Ambiguous {tier} records for {loc}.")
            records[loc] = item
        if not records.get("Global", {}).get("isPrimaryMeterRegion"):
            raise ValueError(f"Missing Global primary meter for {tier}.")
        current = [
            _check(code, tier, records, by_region.get(key))
            for code, key in public.items()
        ]
        reasons = defaultdict(list)
        for case in current:
            if "blocked" in case:
                reasons[case["blocked"]].append(case["region"])
        for reason, codes in reasons.items():
            print(f"{tier} - {reason}: " + ", ".join(sorted(codes)))
        checks.extend(current)
    if any("blocked" in c and c["region"] == "eastus" for c in checks):
        raise ValueError("Missing East US evidence.")
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unexpected planner results - " + ", ".join(failures[:8]))
    for tier in rates:
        offers = [
            c for c in checks if c["tier"] == tier and c.get("blocked") != "unlisted"
        ]
        passed = [c for c in offers if "blocked" not in c]
        n = sum(c["paired"] for c in passed)
        print(
            f"{tier}: {len(passed)}/{len(offers)} listed regions verified ({n} Global pairs)."
        )
    count = sum("blocked" not in c for c in checks)
    print(
        f"{2 * count} hourly and monthly calculations passed. Held {2 * (len(checks) - count)} unverified combinations."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read one pricing page and one retail response.",
    )
    cli.parse_args()
    try:
        verify(load(PRICING, "text/html"), _retail())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Check the Microsoft pricing table and Retail API schema."
        ) from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
