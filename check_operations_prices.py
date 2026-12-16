"""Check Automation nodes, Confidential Ledger and DNS Security Policy.

Run python check_operations_prices.py --live with Node available. Reads three
Microsoft pricing pages and one Retail Prices API response in memory. No plan,
price cache or account credentials are used.
"""

import argparse
import json
import re
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text

# Azure pricing page selectors for the commercial ledger deployment regions.
LEDGER = {
    "australiaeast": "australia-east",
    "australiasoutheast": "australia-southeast",
    "canadacentral": "canada-central",
    "centralindia": "central-india",
    "eastus": "us-east",
    "germanywestcentral": "germany-west-central",
    "italynorth": "italy-north",
    "japaneast": "japan-east",
    "northcentralus": "us-north-central",
    "northeurope": "europe-north",
    "southcentralus": "us-south-central",
    "southeastasia": "asia-pacific-southeast",
    "swedencentral": "sweden-central",
    "uaenorth": "uae-north",
    "uksouth": "united-kingdom-south",
    "ukwest": "united-kingdom-west",
    "westeurope": "europe-west",
    "westus": "us-west",
}
ZONES = {f"Zone {n}": f"zone{n}" for n in range(1, 5)}
# Planner service, SKU, unit, API SKU, meter, API unit, sample usage per item.
# Two ledgers at 125 GB and 80 GB have only 25 GB of excess storage.
SPECS = (
    (
        "Automation",
        "Non-Azure nodes (full month)",
        "registered node-month",
        "Non-Azure",
        "Non-Azure Node",
        "1/Month",
        1,
    ),
    (
        "Confidential Ledger",
        "Ledger instance",
        "instance-hour",
        "Standard",
        "Standard Instance",
        "1 Hour",
        168,
    ),
    (
        "Confidential Ledger",
        "Storage above 100 GB per ledger",
        "GB-month",
        "Additional Storage",
        "Additional Storage Data Stored",
        "1 GB/Month",
        sum(max(0, n - 100) for n in [125, 80]),
    ),
    (
        "DNS Security Policy",
        "Queries with rules configured",
        "million queries",
        "DNS Security Policy Queries",
        "DNS Security Policy Queries",
        "1M",
        2.75,
    ),
    (
        "DNS Security Policy",
        "Full 1K domain groups (full month)",
        "1K listed domains-month",
        "DNS Security Policy Domains",
        "DNS Security Policy Domains Managed Domain",
        "1",
        3000 // 1000,
    ),
)
PRODUCTS = {
    "Automation": (
        "Automation",
        "Configuration Management",
        "DZH318Z0BQF4",
        {"Global": "us-east"},
    ),
    "Confidential Ledger": (
        "Azure confidential ledger",
        "Azure confidential ledger",
        "DZH318Z0HC1C",
        LEDGER,
    ),
    "DNS Security Policy": ("Azure DNS", "Azure DNS", "DZH318Z0BNX0", ZONES),
}


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "priceType eq 'Consumption' and (serviceName eq 'Azure confidential ledger' "
            "or (serviceName eq 'Azure DNS' and contains(skuName,'DNS Security Policy')) "
            "or (productName eq 'Configuration Management' and armRegionName eq 'Global'))",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _table(html, label):
    # Whitespace around currency placeholders varies with the surrounding HTML.
    def compact(text):
        return "".join(text.split()).lower()

    matches = [
        row
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
        if compact(_text(row)) == compact(label)
    ]
    if len(matches) != 1:
        raise ValueError("Recheck the pricing row and units for " + label)
    return _amount(matches[0])


def _published(automation, ledger, dns):
    if "pro-rated hourly" not in _text(automation):
        raise ValueError("Recheck the published billing period for registration.")
    if "first 100 GB of storage" not in _text(ledger):
        raise ValueError("Recheck the included storage per ledger.")
    return {
        "Non-Azure Node": _table(automation, "Non-Azure node 5 nodes $- /node"),
        "Standard Instance": _table(ledger, "Ledger $- /hour per instance"),
        "Additional Storage Data Stored": _table(ledger, "Storage $- /GB per month"),
        "DNS Security Policy Queries": _table(
            dns, "Queries (when rules are configured) $- per million queries"
        ),
        "DNS Security Policy Domains Managed Domain": _table(
            dns,
            "Domain Lists $-/month per 1,000 domains in a domain list prorated to hours if discontinued earlier",
        ),
    }


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {checks,response,regions,zones}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
function requireRejection(fn,label) {
  try { fn(); } catch { return; }
  throw Error("unexpected acceptance of "+label);
}
for (const c of checks) {
  const {service,sku,unit,region,usage,apiService,product,apiSku,meter}=c;
  const automation=service==="Automation";
  const row={id:"example",name:"Test",service,sku,unit,region,usage,included:0,quantity:1,
    ...(automation?{quantity:9,scope:"One eligible subscription"}:{})};
  try {
    const rule=retail.pricingRule(row);
    const allowed=service==="Confidential Ledger"?regions:service==="DNS Security Policy"?zones:null;
    const list=rule.allowedRegions || rule.zones;
    if (allowed && (!list || list.length!==allowed.length || allowed.some(r=>!list.includes(r)))) throw Error("locations");
    const params=new URL(retail.url(retail.request(row))).searchParams;
    const where="armRegionName eq '"+region+"' and priceType eq 'Consumption' and serviceName eq '"+
      apiService+"' and productName eq '"+product+"' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if (params.get("$filter")!==where || params.get("meterRegion")!=="'primary'" ||
        params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error("request");
    const Items=page.Items.filter(r=>r.armRegionName===region && r.type==="Consumption" &&
      r.serviceName===apiService && r.productName===product && r.skuName===apiSku && r.meterName===meter &&
      r.isPrimaryMeterRegion===true);
    const read=(items,target=row)=>retail.read(target,JSON.stringify({...page,Items:items,Count:items.length}));
    const quote=read(Items);
    if (quote.matchedMeter!==c.id || quote.source!=="lookup" || quote.priceUnits!==undefined ||
        quote.rate!==(automation?0:Number(c.rate)) ||
        quote.bands!==(automation?"5="+model.decimalText(Number(c.rate)):undefined)) throw Error("rate or evidence");
    const priced={...row,...quote};
    const cost=rows=>model.calculate({name:"Test",budget:null,rows});
    if (cost([priced]).total!==c.cents) throw Error("cost");
    if (automation) {
      const grouped=cost([{...priced,quantity:4},{...priced,id:"second",quantity:5,usage:5,usageBasis:"combined"}]);
      if (grouped.total!==c.cents || grouped.pricingGroups.length!==1 ||
          grouped.pricingGroups[0].free!=="5" || cost([{...priced,usage:0.5}]).total!==null)
        throw Error("five-node subscription grant or partial registration");
      requireRejection(()=>read(Items.slice(1)),"incomplete schedule");
      requireRejection(()=>read(Items,{...row,usage:0.5}),"partial registration");
    } else if (unit==="1K listed domains-month") {
      requireRejection(()=>read(Items,{...row,usage:1.5}),"partial domain group");
    } else if (unit==="GB-month") {
      requireRejection(()=>read(Items,{...row,included:100}),"duplicate storage benefit");
    }
    requireRejection(()=>read(Items.map(item=>({...item,productId:"Other"}))),"another product");
    requireRejection(()=>retail.request({...row,region:service==="Confidential Ledger"?"eastus2":"eastus"}),"another location");
  } catch(err) {failures.push(region+" / "+meter+" / "+err.message);}
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(prices, response):
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    items = page["Items"]
    if not items or len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete page of retail records.")
    checks = []
    for service, sku, unit, api_sku, meter, api_unit, usage in SPECS:
        api_service, product, product_id, places = PRODUCTS[service]
        for region, selector in places.items():
            rate = prices[meter][selector]
            if not rate.is_finite() or rate <= 0:
                raise ValueError(f"Invalid published price for {meter} in {region}")
            match = sorted(
                (
                    r
                    for r in items
                    if r["armRegionName"] == region
                    and r["meterName"] == meter
                    and r["isPrimaryMeterRegion"]
                ),
                key=lambda r: r["tierMinimumUnits"],
            )
            # A nine-node eligible subscription pays for four full node-months.
            bands = [(0, 0), (5, rate)] if service == "Automation" else [(0, rate)]
            if [
                (r["tierMinimumUnits"], r["retailPrice"]) for r in match
            ] != bands or any(
                r["serviceName"] != api_service
                or r["productName"] != product
                or r["productId"] != product_id
                or r["skuName"] != api_sku
                or r["unitOfMeasure"] != api_unit
                or r["type"] != "Consumption"
                or r["unitPrice"] != r["retailPrice"]
                or r["meterId"] != match[0]["meterId"]
                for r in match
            ):
                raise ValueError(
                    f"Retail evidence differs from the table for {meter} in {region}"
                )
            billed = 4 if service == "Automation" else Decimal(str(usage))
            cents = (rate * billed * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
            checks.append(
                {
                    "service": service,
                    "sku": sku,
                    "unit": unit,
                    "region": region,
                    "usage": usage,
                    "apiService": api_service,
                    "product": product,
                    "apiSku": api_sku,
                    "meter": meter,
                    "id": match[0]["meterId"],
                    "rate": str(rate),
                    "cents": int(cents),
                }
            )
    failures = _node(
        CHECK,
        {
            "response": response,
            "checks": checks,
            "regions": list(LEDGER),
            "zones": list(ZONES),
        },
    )
    if failures:
        raise ValueError("Failed planner checks - " + ", ".join(failures[:8]))
    print(
        f"Verified {len(checks)} offer and location pairs against the published prices."
    )
    print(
        f"One five-node grant, {len(LEDGER)} ledger regions and {len(ZONES)} DNS billing zones."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        prices = _published(
            *(
                load(PRICING + name + "/", "text/html")
                for name in ("automation", "confidential-ledger", "dns")
            )
        )
        verify(prices, _retail())
    except HTTPError as exc:
        delay = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {delay}." if delay else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Check the pricing page labels, locations or retail schema."
        ) from exc
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
