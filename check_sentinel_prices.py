"""Check Sentinel meters and retention with Microsoft's public USD prices.

Run python check_sentinel_prices.py --live with Node available. Reads one
pricing page and one filtered API response in memory. Does not open a plan.
"""

import argparse
import json
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import PRICING, RETAIL, RETAIN, _Monitor, _node, load

# Microsoft Learn describes a 5-minute graph build using 49 cores, a one-minute
# query using six cores and notebook compute billed separately by pool size.
# https://learn.microsoft.com/en-us/azure/sentinel/billing
# https://learn.microsoft.com/en-us/azure/sentinel/manage-table-tiers-retention
# https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/cost-meters
# Planner SKU, planner unit, API meter, API unit, reading, billable units
# (core-seconds for graph operations, converted to core-hours after pricing).
CASES = (
    ("Analytics pay-as-you-go", "GB", "Pay-as-you-go Analysis", "1 GB", 60, 60),
    (
        "Analytics retention after 90 days",
        "GB-month analytics retention",
        RETAIN,
        "1 GB/Month",
        180,
        180,
    ),
    (
        "Data lake ingestion",
        "GB lake-only ingestion",
        "Data lake ingestion Data Processed",
        "1 GB",
        24,
        24,
    ),
    (
        "Data lake processing",
        "GB lake-only processing",
        "Data processing Data Processed",
        "1 GB",
        24,
        24,
    ),
    (
        "Data lake storage",
        "compressed GB-month",
        "Data lake storage Data Stored",
        "1 GB/Month",
        100,
        600 // 6,
    ),
    ("Data lake query", "GB scanned", "Data lake query Data Analyzed", "1 GB", 60, 60),
    (
        "Advanced Data Insights",
        "compute-hour",
        "Advanced Data Insights",
        "1 Hour",
        96,
        32 * 3,
    ),
    (
        "Custom graph build",
        "graph build-second",
        "Graph",
        "1 Hour",
        300,
        49 * 300,
    ),
    (
        "Custom graph query",
        "billed graph query-second",
        "Graph",
        "1 Hour",
        60,
        6 * 60,
    ),
)


def _retail():
    meters = " or ".join(
        f"meterName eq '{m}'" for m in sorted({r[2] for r in CASES} - {RETAIN})
    )
    filters = (
        "priceType eq 'Consumption' and ((serviceName eq 'Log Analytics' and "
        f"meterName eq '{RETAIN}') or (serviceName eq 'Sentinel' and ({meters})))"
    )
    return load(
        RETAIL
        + "?"
        + urlencode(
            {
                "api-version": "2023-01-01-preview",
                "currencyCode": "'USD'",
                "$filter": filters,
            }
        ),
        "application/json",
    )


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const {Items,...page}=JSON.parse(response),failed=[];
for(const {sku,unit,meter,region,id,cents,usage,partner,blocked} of checks) {
  const row={id:"row",name:"Synthetic",service:"Microsoft Sentinel",region,sku,unit,quantity:1,usage,included:0};
  const check=region+" / "+sku;
  try {
    const req=retail.request(row), params=new URL(retail.url(req)).searchParams;
    if(!params.get("$filter").includes("meterName eq '"+meter+"'") ||
        (partner?params.has("meterRegion"):params.get("meterRegion")!=="'primary'")) throw Error("query");
    const items=Items.filter(i=>i.meterName===meter &&
      (partner?[region,"Global"].includes(i.armRegionName):region===i.armRegionName && i.isPrimaryMeterRegion));
    let quote;
    try {quote=retail.read(row,JSON.stringify({...page,Items:items,Count:items.length}));}
    catch(err) {if(blocked) continue; throw err;}
    if(blocked || quote.matchedMeter!==id || quote.primaryRegion!==(partner==="Global"?"Global":undefined))
      throw Error("unexpected match");
    const result=model.calculate({name:"Test",budget:null,rows:[{...row,...quote}]});
    if(result.total!==cents) throw Error("cost");
  } catch(err) {failed.push(check+" / "+err.message);}
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(html, response):
    table = _Monitor()
    table.feed(html)
    table.close()
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    items = page["Items"]
    if not items or page["Count"] != len(items) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete, nonempty public retail page.")
    planner = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    regions = {r["code"]: r["name"] for r in planner if r["cloud"] == "Public"}
    (primary,) = (
        r for r in items if r["armRegionName"] == "Global" and r["meterName"] == RETAIN
    )
    checks = []
    for sku, unit, meter, api_unit, usage, billed in CASES:
        retention = meter == RETAIN
        service = "Log Analytics" if retention else "Sentinel"
        product = "DZH318Z0BQD2" if retention else "DZH318Z0CF6H"
        seen = set()
        for row in items:
            region = row["armRegionName"]
            if region not in regions or row["meterName"] != meter:
                continue
            if not retention and not row["isPrimaryMeterRegion"]:
                continue
            if (
                region in seen
                or row["serviceName"] != service
                or row["productName"] != service
                or row["productId"] != product
                or row["unitOfMeasure"] != api_unit
                or row["tierMinimumUnits"] != 0
                or row["unitPrice"] != row["retailPrice"]
                or not row["retailPrice"] > 0
            ):
                raise ValueError(f"Unsupported evidence for {region} / {sku}")
            seen.add(region)
            paired = retention and not row["isPrimaryMeterRegion"]
            blocked = (
                paired and primary["effectiveStartDate"] != row["effectiveStartDate"]
            )
            if retention and regions[region] in table.locations:
                key = table.locations[regions[region]]
                if row["retailPrice"] != table.rates[RETAIN][key]:
                    raise ValueError(
                        "Retention rate differs from Azure Monitor in " + region
                    )
            divisor = 3600 if meter == "Graph" else 1
            cents = (row["retailPrice"] * billed * 100 / divisor).quantize(
                Decimal(1), rounding=ROUND_HALF_UP
            )
            checks.append(
                {
                    "sku": sku,
                    "unit": unit,
                    "meter": meter,
                    "region": region,
                    "id": row["meterId"],
                    "cents": int(cents),
                    "usage": usage,
                    "blocked": blocked,
                    "partner": "Global"
                    if paired
                    else "regional"
                    if retention
                    else None,
                }
            )
        if "eastus" not in seen or regions["eastus"] not in table.locations:
            raise ValueError("No East US verification for " + sku)
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Failed Sentinel checks - " + ", ".join(failures[:6]))
    for sku, *_ in CASES:
        accepted = [r for r in checks if r["sku"] == sku and not r["blocked"]]
        if not any(r["region"] == "eastus" for r in accepted):
            raise ValueError("Blocked East US evidence for " + sku)
        print(f"{sku} - verified {len(accepted)} regional costs")
    rejected = [r["region"] for r in checks if r["blocked"]]
    if rejected:
        print(
            "Held retention pairs with inconsistent dates - "
            + ", ".join(sorted(rejected))
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        verify(load(PRICING, "text/html"), _retail())
    except HTTPError as exc:
        delay = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retries."
            + (f" Retry-After {delay}." if delay else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit("Recheck Microsoft's pricing schema.") from exc
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
