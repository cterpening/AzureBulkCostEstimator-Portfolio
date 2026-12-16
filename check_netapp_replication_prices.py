"""Audit the NetApp replication unit mismatch. No rates are stored or imported.

Run python check_netapp_replication_prices.py --live. Microsoft bills cumulative
GiB to the original destination at the configured frequency. A numeric match
to a GiB/Hour API record cannot prove the unit or a directional route.
https://learn.microsoft.com/en-us/azure/azure-netapp-files/replication#cost-model-for-cross-region-replication
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_netapp_prices import PRICING, SERVICE, _public, _published
from check_time_meters import _amount, _text

BASE = "Cross Region Replication"
FREQUENCIES = {
    "Minutes": ("Minutes", "every 10 mins"),
    "Hourly": ("Hours", "every 1 hour"),
    "Daily": ("Days", "once a day"),
}


def _table(html):
    locations = _public(_published(html)[0])
    prices = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        text = _text(row)
        if not text.startswith(BASE):
            continue
        for name, (suffix, period) in FREQUENCIES.items():
            if text == f"{BASE} {name} Replication frequency is {period} $- /GiB *":
                if suffix in prices:
                    raise ValueError("Duplicate NetApp replication rate table.")
                rates = _amount(row)
                prices[suffix] = {
                    code: rates[key] for code, key in locations.items() if key in rates
                }
                break
        else:
            raise ValueError("Inspect the NetApp price unit or schedule.")
    if len(prices) != 3 or any(
        "westus" not in rates or "eastus" not in rates for rates in prices.values()
    ):
        raise ValueError("Missing destination rates.")
    return prices


def _response():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": f"priceType eq 'Consumption' and serviceName eq '{SERVICE}' and (contains(meterName,'Replication') or contains(skuName,'Replication') or contains(productName,'Replication') or contains(skuName,'CRR') or contains(meterName,'CRR'))",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


# Never turn the API response into a per-GiB price. Test the calculator
# independently with the published destination quote and fictional usage.
CHECK = r"""
const retail=require('./docs/plan-retail.js'),model=require('./docs/plan-model.js');
const cases=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const failures=[];
for(const {region,sku,cost,rate} of cases) {
  const row={id:"example",name:"Replication",service:"NetApp Files",unit:"GiB replicated",
    sku,region,quantity:1,included:0,usage:500+360+0.8};
  let rejected=false;
  try {retail.request(row);} catch {rejected=true;}
  const priced={...row,source:"manual",rate:Number(rate),checkedAt:new Date().toISOString()};
  const result=model.calculate({name:"Example",budget:null,rows:[priced]});
  if(!rejected || result.missing || result.total!==cost) failures.push([region,sku]);
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(html, response):
    prices = _table(html)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if not items or len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete NetApp replication response.")
    generic = {}
    directional = []
    for item in items:
        if (
            item["serviceName"] != SERVICE
            or item["productName"] != SERVICE
            or item["productId"] != "DZH318Z0BXV9"
            or item["type"] != "Consumption"
            or item["currencyCode"] != "USD"
            or not item["isPrimaryMeterRegion"]
            or item["tierMinimumUnits"] != 0
            or item["unitPrice"] != item["retailPrice"]
            or item["unitOfMeasure"] != "1 GiB/Hour"
        ):
            raise ValueError(
                "Inspect changed replication identifiers, price or unit for "
                f"{item['meterName']} in {item['armRegionName']} ({item['unitOfMeasure']})."
            )
        if item["skuName"] != BASE:
            directional.append(item)
            continue
        key = (item["armRegionName"], item["meterName"])
        if key in generic:
            raise ValueError("Ambiguous destination meter.")
        generic[key] = item["retailPrice"]
    cases = []
    for suffix, rates in prices.items():
        meter = BASE + " " + suffix
        for region, rate in rates.items():
            if rate <= 0 or generic.get((region, meter)) != rate:
                raise ValueError(f"Inspect {region} {meter} numeric discrepancy.")
            cost = int(
                (rate * Decimal("860.8") * 100).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
            )
            cases.append(
                {"region": region, "sku": meter, "rate": str(rate), "cost": cost}
            )
    route = BASE + " - US East to US West"
    sample = [
        i
        for i in directional
        if i["skuName"] == route
        and i["armRegionName"] == "eastus"
        and i["meterName"] == route + " Minutes"
    ]
    if len(sample) != 1 or sample[0]["retailPrice"] == prices["Minutes"]["westus"]:
        raise ValueError(
            "Recheck the East US to West US ten-minute directional price discrepancy."
        )
    failures = _node(CHECK, cases)
    if failures:
        raise ValueError(
            f"Inspect held offers or independent per-GiB quote totals: {failures[:5]}"
        )
    print(
        f"All {len(items)} replication records use 1 GiB/Hour. "
        f"Held {len(cases)} numeric matches and verified per-GiB quote calculations. "
        "East US to West US ten-minute route differs from the published destination rate."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        verify(load(PRICING, "text/html"), _response())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit("Inspect the replication pricing schema.") from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
