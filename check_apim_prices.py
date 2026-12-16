"""Audit API Management gateway hours and request schedules against Microsoft.

Use python check_apim_prices.py --live with Node.js available. Public prices
stay in memory. The two consumption requests are spaced 75 seconds apart.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from time import sleep
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

URL = "https://azure.microsoft.com/en-us/pricing/details/api-management/"
FEATURES = (
    "https://learn.microsoft.com/en-us/azure/api-management/api-management-features"
)
SERVICE = "API Management"
TIERS = ("Basic v2", "Standard v2", "Premium v2")
CLASSIC = ("Developer", "Basic", "Standard", "Premium")
INCLUDED = {"Consumption": 100, "Basic v2": 1000, "Standard v2": 5000}
UNIT = "gateway unit-hour"
EXTRA = "additional gateway unit-hour"


def _retail(kind):
    if kind == "v2":
        clause = "(skuName eq 'Consumption' or contains(skuName,'v2')) and (contains(meterName,' Unit') or contains(meterName,' Calls'))"
    else:
        clause = (
            "("
            + " or ".join(f"skuName eq '{s}'" for s in (*CLASSIC, "Secondary"))
            + ") and contains(meterName,' Unit')"
        )
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "serviceName eq 'API Management' and productName eq 'API Management' and priceType eq 'Consumption' and "
            + clause,
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _locations(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for key, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if name in places or key in places.values():
            raise ValueError("Ambiguous pricing region.")
        places[name] = key
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    return {x["code"]: places.get(x["name"]) for x in regions if x["cloud"] == "Public"}


def _rows(html):
    return [
        re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.DOTALL)
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
    ]


def _prices(html):
    rows = _rows(html)

    def row(label):
        (selected,) = [r for r in rows if r and _text(r[0]) == label]
        return selected[1:]

    base = row("Price 1")
    extras = row("Scale-out (per additional unit)")
    calls = row("API requests 2 (per month)")
    classic = row("Price (per unit)")
    if (
        len(base) != 3
        or len(extras) != 3
        or len(classic) != 6
        or tuple(map(_text, rows[2][1:])) != TIERS
        or tuple(map(_text, rows[13][1:]))
        != ("Consumption", *CLASSIC, "Isolated Preview")
    ):
        raise ValueError("Review the pricing table columns.")
    if (
        [_text(c) for c in calls]
        != [
            "10M included $- per 1M additional API requests",
            "50M included $- per 1M additional API requests",
            "Unlimited included",
        ]
        or "1+ million API operations" not in _text(classic[0])
        or "per 10,000 API operations" not in _text(classic[0])
        or "50% of the first unit" not in _text(classic[4])
    ):
        raise ValueError("Review the monthly grants and incremental unit rates.")
    prices = {}
    for i, tier in enumerate(TIERS):
        prices[tier + " Unit"] = _amount(base[i])
        prices[tier + " Secondary Unit"] = _amount(extras[i])
        if tier in INCLUDED:
            # Advertised per 1M operations. API quantities are packs of 10K.
            prices[tier + " Calls"] = {k: v / 100 for k, v in _amount(calls[i]).items()}
    for i, tier in enumerate(CLASSIC, 1):
        prices[tier + " Unit"] = _amount(classic[i])
    prices["Secondary Unit"] = {k: v / 2 for k, v in prices["Premium Unit"].items()}
    rates = re.findall(r"<span\b[^>]+data-amount=[^>]+>", classic[0])
    prices["Consumption Calls"] = {
        k: v for span in rates for k, v in _amount(span).items()
    }
    return prices


def _limits(features):
    rows = _rows(features)
    (headers,) = [r for r in rows if r and _text(r[0]) == "Feature"]
    (limits,) = [r for r in rows if r and _text(r[0]) == "Scale units"]
    if list(map(_text, headers[1:])) != [
        "Consumption",
        "Developer",
        "Basic",
        "Basic v2",
        "Standard",
        "Standard v2",
        "Premium",
        "Premium v2",
    ] or list(map(_text, limits[2:])) != [
        "1",
        "2",
        "10",
        "4",
        "10",
        "12 per region",
        "30",
    ]:
        raise ValueError("Review the concurrent scale limits.")


def _sku(tier, meter):
    if meter.endswith(" Calls"):
        if tier == "Consumption":
            return "Consumption", "10K API operations"
        return tier + " calls (add gateway separately)", "10K gateway operations"
    if tier in TIERS:
        if meter.endswith(" Secondary Unit"):
            return tier + " additional units", EXTRA
        return tier + " first unit only", UNIT
    if tier == "Secondary":
        return "Premium classic additional units", EXTRA
    if tier == "Premium":
        return tier + " classic first unit only", UNIT
    if tier == "Developer":
        return tier + " classic", UNIT
    return tier + " classic all units", UNIT


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {checks,response}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Count:Items.length,Items});
const rejected=fn=>{try{fn();}catch{return true;}return false;};
for(const {sku,region,unit,query,indices,paired,rate,conflict,cost,grant} of checks) {
  const row={id:"test",name:"Example",service:"API Management",region,sku,unit,quantity:1,
     usage:grant?grant+12.5:103,included:0,...(grant?{scope:"One billing group"}:{})};
  let stage="request";
  try {
    if(!query) {
      if(!rejected(()=>retail.request(row))) throw Error();
      continue;
    }
    const params=new URL(retail.url(retail.request(row))).searchParams;
    if(params.get("$filter")!==query || params.get("meterRegion")!==(paired?null:"'primary'") ||
      params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    const items=indices.map(i=>page.Items[i]);
    stage="price";
    if(conflict) {
      if(!rejected(()=>retail.read(row,payload(items)))) throw Error();
      continue;
    }
    const quote=retail.read(row,payload(items));
    const base=items.find(x=>x.armRegionName===region && x.unitOfMeasure!=="1/Month" && !x.tierMinimumUnits);
    if(quote.matchedMeter!==base.meterId || quote.rate!==(grant?0:Number(rate)) ||
       (quote.primaryRegion==="Global")!==!base.isPrimaryMeterRegion ||
       grant && quote.bands!==grant+"="+model.decimalText(Number(rate))) throw Error();
    stage="crossed meter";
    const wrong=items.map(x=>({...x,meterName:x.meterName==="Secondary Unit"?"Premium Unit":"Secondary Unit"}));
    if(!rejected(()=>retail.read(row,payload(wrong)))) throw Error();
    stage="cost";
    const rows=grant ? [{...row,...quote,usage:grant/2},{...row,...quote,id:"split",usage:grant/2+12.5}] : [{...row,...quote}];
    if(model.calculate({name:"Example",budget:null,rows}).total!==cost) throw Error();
  }catch(err){failures.push(region+" / "+sku+" / "+stage+" "+err.message);}
}
process.stdout.write(JSON.stringify(failures));
"""


def _schedule(kind):
    if kind == "v2":
        for tier in TIERS:
            yield tier, tier + " Unit"
            yield tier, tier + " Secondary Unit"
        for tier in INCLUDED:
            yield tier, tier + " Calls"
    else:
        for tier in (*CLASSIC, "Secondary"):
            yield tier, tier + " Unit"


def verify(kind, html, response):
    prices, locations = _prices(html), _locations(html)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if not items or len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete API Management consumption page.")
    offers = set(_schedule(kind))
    records = {}
    for i, r in enumerate(items):
        if (
            r["productId"] != "DZH318Z0BQCM"
            or r["productName"] != SERVICE
            or r["serviceName"] != SERVICE
            or (r["skuName"], r["meterName"]) not in offers
        ):
            raise ValueError("Check API Management product identity.")
        records.setdefault((r["meterName"], r["armRegionName"]), []).append(i)
    checks = []
    conflicts = listed = 0
    paired = kind == "classic"
    for tier, meter in sorted(offers):
        sku, unit = _sku(tier, meter)
        grant = INCLUDED[tier] if meter.endswith(" Calls") else 0
        apiunit = "10K" if grant else "1 Hour"
        for region, code in locations.items():
            check = {"sku": sku, "region": region, "unit": unit}
            checks.append(check)
            rate = prices[meter].get(code)
            if rate is None:
                continue
            local = records.get((meter, region), [])
            bands = [items[i] for i in local if items[i]["unitOfMeasure"] == apiunit]
            bands.sort(key=lambda x: x["tierMinimumUnits"])
            if not bands or grant and len(bands) < 2:
                continue
            if [x["tierMinimumUnits"] for x in bands] != ([0, grant] if grant else [0]):
                raise ValueError(
                    "Unexpected request tiers for " + region + " / " + meter
                )
            # Sweden Central currently disagrees on Secondary.
            if meter == "Secondary Unit" and region == "swedencentral":
                if bands[-1]["retailPrice"] == rate:
                    raise ValueError(
                        "Review previous discrepancy for " + region + " / " + meter
                    )
                continue
            if (
                bands[-1]["retailPrice"] != rate
                or grant
                and bands[0]["retailPrice"] != 0
            ):
                raise ValueError("Pricing page differs for " + region + " / " + meter)
            indices = local.copy()
            conflict = False
            area = f"armRegionName eq '{region}'"
            if paired:
                indices.extend(records[meter, "Global"])
                area = f"({area} or armRegionName eq 'Global')"
                if not bands[0]["isPrimaryMeterRegion"]:
                    (primary,) = [
                        items[i]
                        for i in records[meter, "Global"]
                        if items[i]["unitOfMeasure"] == apiunit
                    ]
                    if (
                        primary["meterId"] != bands[0]["meterId"]
                        or primary["retailPrice"] != rate
                    ):
                        raise ValueError(
                            "Inconsistent regional primary for "
                            + region
                            + " / "
                            + meter
                        )
                    conflict = (
                        primary["effectiveStartDate"] != bands[0]["effectiveStartDate"]
                    )
            query = (
                f"{area} and priceType eq 'Consumption' and serviceName eq 'API Management' and "
                f"productName eq 'API Management' and skuName eq '{tier}' and meterName eq '{meter}'"
            )
            cost = rate * (Decimal("12.5") if grant else 103)
            cents = int((cost * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
            check.update(
                indices=indices,
                query=query,
                paired=paired,
                rate=str(rate),
                conflict=conflict,
                cost=cents,
                grant=grant,
            )
            listed += 1
            conflicts += conflict
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures[:8]))
    if not listed or conflicts >= listed:
        raise ValueError("No verified API Management prices.")
    label = "v2 and Consumption" if kind == "v2" else "Classic"
    print(
        f"{label} matched {listed - conflicts}/{listed} eligible meter-region pairs. "
        f"Held {conflicts} date conflicts and rejected {len(checks) - listed} missing or inconsistent offers."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--live", action="store_true", required=True)
    cli.add_argument("--kind", choices=["v2", "classic"])
    args = cli.parse_args()
    try:
        _limits(load(FEATURES, "text/html"))
        html = load(URL, "text/html")
        for i, kind in enumerate([args.kind] if args.kind else ("v2", "classic")):
            if i:
                sleep(75)
            verify(kind, html, _retail(kind))
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, TypeError, IndexError) as exc:
        raise SystemExit("Check the Microsoft pricing table or API schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
