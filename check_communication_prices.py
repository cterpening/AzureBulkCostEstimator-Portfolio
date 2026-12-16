"""Compare eligible Communication Services offers with Microsoft.

Run python check_communication_prices.py --live. Reads a public price table
and one complete USD API result in memory. Never loads customer inventories.
"""

import argparse
import json
import re
from collections import Counter
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/communication-services/"
FAMILY = "Azure Communication Services"

# Label, billing units in order, usage guide SKU for each amount.
TABLE = {
    "Voice and Video Calling – Over IP": (
        "$- /User minute",
        ("Voice and video over IP",),
    ),
    "Call Recording": (
        "Mixed Audio Recording: $- /minute Mixed Audio and Video Recording: $- /minute Unmixed Audio Recording: $- /minute/participant",
        ("Mixed audio", "Mixed audio and video", "Unmixed audio"),
    ),
    "Closed Captions": ("$- /minute", ("Closed captions",)),
    "Chat": ("$- /Message sent", ("Basic chat messages",)),
    "Email": ("$- /Email sent $- /MB transferred", ("Email sends", "Email transfer")),
}

# Plan unit, location policy and fictional usage for each published SKU.
# Do not price Teams interoperability or carrier traffic as app-to-app.
BASIS = {
    "Voice and video over IP": ("user-minute", "eastus", "103.5"),
    "Mixed audio": ("mixed recording minute", "Global", "107"),
    "Mixed audio and video": ("mixed recording minute", "Global", "79"),
    "Unmixed audio": ("recorded participant-minute", "Global", "184"),
    "Closed captions": ("caption minute", "Global", "94"),
    "Basic chat messages": ("chat message sent", "eastus", "1047"),
    "Email sends": ("email sent", "paired", "5000"),
    "Email transfer": ("MB of email data", "paired", "1000"),
}


def _published(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for key, label in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(label)
        if name in places or key in places.values():
            raise ValueError("Ambiguous public pricing location.")
        places[name] = key
    rates = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if len(cells) < 2 or _text(cells[-2]) not in TABLE:
            continue
        label = _text(cells[-2])
        units, names = TABLE[label]
        amounts = re.findall(r"data-amount='([^']+)'", cells[-1])
        if _text(cells[-1]) != units or len(amounts) != len(names):
            raise ValueError("Check the published units for " + label)
        for sku, raw in zip(names, amounts, strict=True):
            if sku in rates:
                raise ValueError("Duplicate price table entry for " + sku)
            rates[sku] = json.loads(raw, parse_float=Decimal, parse_int=Decimal)[
                "regional"
            ]
    if set(rates) != set(BASIS) or any("us-east" not in r for r in rates.values()):
        raise ValueError("Missing Communication Services reference prices.")
    return places, rates


def _retail():
    products = (
        "Voice and Video Calling",
        "Call Recording",
        "Closed Captions",
        "Chat",
        "Email",
    )
    where = " or ".join(f"productName eq '{p}'" for p in products)
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": f"serviceFamily eq '{FAMILY}' and priceType eq 'Consumption' and ({where})",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response),failed=[];
const payload=Items=>JSON.stringify({...page,Items,Count:Items.length});
for (const {sku,region,unit,usage,rate,cents,mode,reason} of checks) {
  const row={id:"one",name:"Sample",service:"Communication Services",sku,unit,region,
             quantity:1,usage,included:0};
  let stage="request";
  try {
    if (reason==="unlisted" || reason==="nonprimary") {
      try {retail.request(row);} catch {continue;}
      throw Error();
    }
    const req=retail.request(row), params=new URL(retail.url(req)).searchParams;
    const rule=retail.options(row.service).find(item=>item.sku===sku && item.unit===unit);
    const area="armRegionName eq '"+region+"'";
    const filter=(mode==="paired"?"("+area+" or armRegionName eq 'Global')":area)+
      " and priceType eq 'Consumption' and serviceName eq '"+rule.apiService+"' and productName eq '"+
      rule.product+"' and skuName eq '"+rule.apiSku+"' and meterName eq '"+rule.meter+"'";
    if (params.get("$filter")!==filter || params.get("meterRegion")!==(mode==="paired"?null:"'primary'") ||
        params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    const items=page.Items.filter(r=>r.serviceName===rule.apiService && r.productName===rule.product &&
      r.skuName===rule.apiSku && r.meterName===rule.meter &&
      (r.armRegionName===region || (mode==="paired" && r.armRegionName==="Global")) &&
      (mode==="paired" || r.isPrimaryMeterRegion));
    stage="source";
    if (items.length!==(mode==="paired"?2:1) ||
        items.some(r=>r.serviceFamily!=="Azure Communication Services" || r.productId!==rule.productId ||
          r.retailPrice!==Number(rate))) throw Error();
    if (reason==="date") {
      try {retail.read(row,payload(items));} catch (err) {
        if (err.message.includes("validity period")) continue;
      }
      throw Error();
    }
    stage="selection";
    const quote=retail.read(row,payload(items));
    const primary=items.find(r=>r.isPrimaryMeterRegion);
    if (quote.rate!==Number(rate) || quote.matchedMeter!==primary.meterId ||
        quote.primaryRegion!==(mode==="paired"?"Global":undefined)) throw Error();
    stage="cost";
    if (model.calculate({name:"Example",rows:[{...row,...quote}],budget:null}).total!==cents) throw Error();
  } catch { failed.push(sku+" / "+region+" / "+stage); }
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(html, response):
    places, rates = _published(html)
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete page of Communication Services offers.")
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {
        r["code"]: places.get(r["name"]) for r in regions if r["cloud"] == "Public"
    }
    checks = []
    for sku, (unit, mode, usage) in BASIS.items():
        prices = {k: rates[sku][v] for k, v in public.items() if v in rates[sku]}
        if "eastus" not in prices:
            raise ValueError("Missing East US pricing for " + sku)
        if mode == "Global":
            if len(set(prices.values())) != 1:
                raise ValueError("A single Global price does not cover " + sku)
            print(f"{sku} - one Global rate across {len(prices)} published locations.")
            selected = {"Global": prices["eastus"]}
        else:
            selected = {region: prices.get(region) for region in public}
        if mode == "eastus":
            meter = (
                "A2AGroupCalling User Minute"
                if sku == "Voice and video over IP"
                else "Basic Sent Message"
            )
            items = [r for r in page["Items"] if r["meterName"] == meter]
        if mode == "paired":
            meter = (
                "Basic Sent Email" if sku == "Email sends" else "Basic Data Transferred"
            )
            items = [
                r
                for r in page["Items"]
                if r["productName"] == "Email" and r["meterName"] == meter
            ]
            (primary,) = [
                r
                for r in items
                if r["armRegionName"] == "Global" and r["isPrimaryMeterRegion"]
            ]
        for region, price in selected.items():
            reason = None
            if price is None:
                reason = "unlisted"
            elif mode == "eastus" and region != "eastus":
                (local,) = [r for r in items if r["armRegionName"] == region]
                if local["isPrimaryMeterRegion"] or local["retailPrice"] != price:
                    raise ValueError(
                        f"Recheck public price and primary scope for {sku} in {region}."
                    )
                reason = "nonprimary"
            elif mode == "paired":
                (local,) = [r for r in items if r["armRegionName"] == region]
                if local["effectiveStartDate"] != primary["effectiveStartDate"]:
                    reason = "date"
            cents = (
                None
                if price is None
                else int(
                    (Decimal(usage) * price * 100).quantize(
                        Decimal(1), rounding=ROUND_HALF_UP
                    )
                )
            )
            checks.append(
                {
                    "sku": sku,
                    "unit": unit,
                    "region": region,
                    "mode": mode,
                    "usage": float(usage),
                    "rate": str(price),
                    "cents": cents,
                    "reason": reason,
                }
            )
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified planner comparison - " + ", ".join(failures))
    counts = Counter(c["reason"] for c in checks)
    print(
        f"Verified {counts[None]} exact prices and costs. Rejected {counts['nonprimary']} unsupported regional copies, "
        f"{counts['unlisted']} unlisted offers and {counts['date']} conflicting dates."
    )
    dates = {c["region"] for c in checks if c["reason"] == "date"}
    if dates:
        print("Email dates differ in " + ", ".join(sorted(dates)) + ".")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read Microsoft pricing and retail data.",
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
        raise SystemExit("Check the Azure Communication Services schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
