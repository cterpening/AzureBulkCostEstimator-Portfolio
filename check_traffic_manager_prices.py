"""Verify commercial Traffic Manager prices against Microsoft in memory.

Run python check_traffic_manager_prices.py --live. No plan or cache is used.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/traffic-manager/"


def _published(html):
    prices = {}
    locations = set()
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        if "data-amount=" not in row:
            continue
        label = _text(row)
        if label in prices:
            raise ValueError("Unexpected duplicate Traffic Manager price.")
        # Sovereign cloud rates can differ from the commercial Global meter.
        regional = {
            key: amount
            for key, amount in _amount(row).items()
            if not key.startswith("usgov-")
        }
        if "us-east" not in regional or len(set(regional.values())) != 1:
            raise ValueError("Recheck the scope for " + label)
        if locations and locations != set(regional):
            raise ValueError("The commercial locations vary between prices.")
        locations = set(regional)
        prices[label] = regional["us-east"]
    if not prices:
        raise ValueError("Missing Traffic Manager pricing table.")
    print(f"Compared published units across {len(locations)} commercial locations.")
    return prices


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "serviceName eq 'Traffic Manager' and priceType eq 'Consumption'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const {Items,...page}=JSON.parse(response), service="Traffic Manager";
const options=retail.options(service);
if (options.length!==checks.length) throw Error();
const failures=[];
for (const {sku,unit,usage,cents,rates} of checks) {
  let stage="scope";
  try {
    const rule=options.find(r=>r.sku===sku && r.unit===unit);
    const row={id:"forecast",name:"Synthetic",service,sku,unit,quantity:1,usage,
        included:0,region:"Global",...(rule.thresholds?{scope:"one"}:{})};
    const req=retail.request(row), params=new URL(retail.url(req)).searchParams;
    const filter="armRegionName eq 'Global' and priceType eq 'Consumption' and "+
      "serviceName eq 'Traffic Manager' and productName eq 'Traffic Manager' and "+
      "skuName eq '"+rule.apiSku+"' and meterName eq '"+rule.meter+"'";
    if(params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
       params.get("currencyCode")!=="'USD'" || params.get("api-version")!=="2023-01-01-preview")
      throw Error();
    stage="selection";
    const matched=Items.filter(r=>r.skuName===rule.apiSku && r.meterName===rule.meter &&
      r.productName===rule.product && r.armRegionName===req.region);
    const source=JSON.stringify({...page,Items:matched,Count:matched.length});
    const quote=retail.read(row,source);
    const primary=matched.find(r=>r.isPrimaryMeterRegion && r.tierMinimumUnits===0);
    if(quote.matchedMeter!==primary.meterId || quote.rate!==Number(rates[0])) throw Error();
    if(rates.length>1 && quote.bands!=="1000="+model.decimalText(Number(rates[1]))) throw Error();
    if(sku==="Azure region measurements") {
      stage="changed zero price";
      if(!rule.freeMeter || rule.productId!=="DZH318Z0BNXM" || quote.rate!==0) throw Error();
      const invalid={...primary,unitPrice:1,retailPrice:1};
      let rejected=false;
      try {retail.read(row,JSON.stringify({...page,Items:[invalid],Count:1}));}
      catch {rejected=true;}
      if(!rejected) throw Error();
    }
    stage="cost";
    if(model.calculate({name:"Check",budget:null,rows:[{...row,...quote}]}).total!==cents)
      throw Error();
  } catch { failures.push(sku+" / "+stage); }
}
process.stdout.write(JSON.stringify(failures));
"""

# Public table heading and denominator for each estimator input. Exactly
# 1,000 million queries consume the first band. Price the excess separately.
DNS = "Azure Endpoint queries"
RUM = "Azure region measurements"


def _offers():
    yield (
        DNS,
        "million queries",
        "Azure Endpoint",
        "DNS Queries",
        "1M",
        (
            "First 1 billion DNS queries/month $- per million queries",
            "Over 1 billion DNS queries/month $- per million queries",
        ),
    )
    for name, endpoint, sku in (
        ("Azure", "Azure", "Azure Endpoint"),
        ("External", "external", "Non-Azure Endpoint"),
    ):
        per_month = f"$- per {endpoint} endpoint/month"
        for kind, unit, meter, label in (
            (
                "basic",
                "monitored",
                "Health Checks",
                f"Basic health checks ({endpoint})",
            ),
            (
                "fast",
                "fast check",
                "Fast Interval Health Check Add-ons",
                f"Fast interval health checks add-on ({endpoint}) 1",
            ),
            (
                "HTTPS",
                "HTTPS check",
                "HTTPS Health Check Add-On",
                f"HTTPS health checks add-on ({endpoint})",
            ),
        ):
            yield (
                f"{name} {kind} checks",
                f"{unit} endpoint-month",
                sku,
                f"{sku} {meter}",
                "1",
                (f"{label} {per_month}",),
            )
    yield (
        "Nested profiles",
        "nested endpoint-month",
        "Nested Endpoint",
        "Nested Endpoint Nested Endpoint",
        "1",
        (
            "Nested endpoints (Traffic Manager profile used as an endpoint) $- per nested endpoint/month",
        ),
    )
    yield (
        RUM,
        "million measurements",
        "Azure Region",
        "Azure Region Real User Measurements",
        "1M",
        ("Measuring Azure Regions 3 $- per million measurements",),
    )
    yield (
        "Traffic View",
        "million data points",
        "Traffic View",
        "Traffic View Data Points Processed",
        "1M",
        ("Data points 5 processed $- per million data points processed",),
    )


def verify(html, response):
    prices = _published(html)
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete Traffic Manager page.")
    checks = []
    meters = set()
    for sku, unit, api_sku, meter, api_unit, headings in _offers():
        rates = [prices.pop(h) for h in headings]
        records = sorted(
            (
                item
                for item in page["Items"]
                if item["armRegionName"] == "Global"
                and item["isPrimaryMeterRegion"] is True
                and item["skuName"] == api_sku
                and item["meterName"] == meter
            ),
            key=lambda item: item["tierMinimumUnits"],
        )
        if [item["tierMinimumUnits"] for item in records] != (
            [0, 1000] if sku == DNS else [0]
        ):
            raise ValueError("Unexpected published billing tiers for " + sku)
        for item, rate in zip(records, rates, strict=True):
            if (
                item["productId"] != "DZH318Z0BNXM"
                or item["unitOfMeasure"] != api_unit
                or item["retailPrice"] != rate
                or item["unitPrice"] != rate
                or (rate == 0) != (sku == RUM)
                or item["meterId"] != records[0]["meterId"]
            ):
                raise ValueError(
                    "Recheck public units, identity and pricing for " + sku
                )
        if records[0]["meterId"] in meters:
            raise ValueError("Another offer uses the same meter as " + sku)
        meters.add(records[0]["meterId"])
        usage = 1500 if sku == DNS else 1 if api_unit == "1" else 27
        amount = (1000 * rates[0] + 500 * rates[1]) if sku == DNS else usage * rates[0]
        checks.append(
            {
                "sku": sku,
                "unit": unit,
                "usage": usage,
                "rates": list(map(str, rates)),
                "cents": int(
                    (amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
                ),
            }
        )
    if prices:
        raise ValueError("Unreviewed changes to the public pricing table.")
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError(
            "Unverified Traffic Manager comparisons - " + ", ".join(failures)
        )
    print(
        f"Verified {len(meters)} Global meters, both query tiers and the zero-price guard."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the Microsoft pricing page and one retail response in memory.",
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
    except (KeyError, TypeError, IndexError) as exc:
        raise SystemExit("Check the Traffic Manager pricing schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
