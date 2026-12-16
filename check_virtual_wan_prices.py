"""Verify Virtual WAN and secured hub charges against the Microsoft price tables.

Run python check_virtual_wan_prices.py --live with Node.js installed.
The public page and two retail responses stay in memory only.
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

PRICING = "https://azure.microsoft.com/en-us/pricing/details/virtual-wan/"
FIREWALL_FAQ = "https://learn.microsoft.com/en-us/azure/firewall/firewall-faq"
WAN = "Virtual WAN"
FIREWALL = "Azure Firewall"
BASIC = "Standard Virtual WAN Hub"
POLICY = (
    BASIC + " with route maps or a Firewall Manager Policy for 3rd Party Integrations"
)
PROCESSING = BASIC + " Data Processing"
ADDITIONAL = "ExpressRoute Additional Scale Unit"
ROUTING = "Routing Infrastructure Unit 4"
APPLIANCE = "Firewall NVA Data Processing (Load Balancer Related Charges)"
SCHEDULE = {
    "Standard virtual hub": ("Standard Hub", BASIC),
    "Hub with route maps or third-party policy": (
        "Standard Hub with Firewall policies for Third party security provider(s)",
        POLICY,
    ),
}
SECURITY = ("Basic", "Standard", "Premium")
SCALE = {
    "VPN S2S Scale Unit": "VPN S2S Scale Unit 1",
    "VPN S2S Connection Unit": "VPN S2S Connection Unit 2",
    "VPN P2S Scale Unit": "VPN P2S Scale Unit",
    "VPN P2S Connection Unit": "VPN P2S Connection Unit",
    "ExpressRoute Scale Unit": "ExpressRoute Scale Unit 3",
    ADDITIONAL: ADDITIONAL,
    "ExpressRoute Connection Unit": "ExpressRoute Connection Unit",
    "NVA Infrastructure Unit": "NVA Infrastructure Unit",
    "Routing Infrastructure Unit": ROUTING,
    "Firewall NVA Data Processing": APPLIANCE,
}


def _retail(service):
    offers = (
        "skuName ne 'App Gateway Unit' and skuName ne 'VPN Policy Unit' and skuName ne 'Hub to Hub Transfer'"
        if service == WAN
        else "contains(skuName,'Hub')"
    )
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": f"serviceName eq '{service}' and productName eq '{service}' and priceType eq 'Consumption' and "
            + offers,
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _published(html):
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
    table = {}
    tier = None
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if not cells:
            continue
        label = _text(cells[0])
        if label in SECURITY:
            tier = label
            if _text(cells[1]) != "Secured Virtual Hubs Deployment Unit":
                raise ValueError("Review the secured hub deployment units.")
        if label == "Secured Virtual Hubs Data Processed Unit":
            if not tier:
                raise ValueError("Missing firewall tier.")
            label = tier + "GB"
            tier = None
        if label in table:
            raise ValueError("Duplicate Virtual WAN charge.")
        unit = (
            "/GB"
            if label in (PROCESSING, APPLIANCE) or label.endswith("GB")
            else "/hour"
        )
        if not _text(cells[-2]).endswith(unit):
            raise ValueError("Unexpected billing unit for " + label)
        table[label] = _amount(cells[-2])
    if "Scale unit 6 to 10 are charged in an increment of $- /hour" not in _text(html):
        raise ValueError("Review the ExpressRoute scale bands.")
    table[ADDITIONAL] = _amount(
        html.split("Scale unit 6 to 10")[1].split("</span></span>")[0]
    )
    expected = {
        BASIC,
        POLICY,
        PROCESSING,
        *SCALE.values(),
        *SECURITY,
        *(tier + "GB" for tier in SECURITY),
    }
    if set(table) != expected:
        raise ValueError("Review the Virtual WAN pricing table.")
    return places, table


def _catalog(service):
    return _node(
        "process.stdout.write(JSON.stringify(require('./docs/retail-connectivity.js').filter(r=>r.service==='Virtual WAN'&&r.apiService==="
        + json.dumps(service)
        + ")))"
    )


def _regions(places):
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    return {x["code"]: places.get(x["name"]) for x in regions if x["cloud"] == "Public"}


def _expected(offer):
    sku = offer["sku"]
    data = offer["unit"].startswith("GB ")
    if sku in SCHEDULE:
        api_sku, label = SCHEDULE[sku]
        return (
            api_sku,
            api_sku + (" Data Processed" if data else " Unit"),
            PROCESSING if data else label,
        )
    if sku in SCALE:
        return sku, sku + (" Data Processed" if data else ""), SCALE[sku]
    tier = sku.split()[0]
    if tier not in SECURITY:
        raise ValueError("Unexpected hub offer.")
    sku = (
        "Standard Secure Virtual Hub"
        if tier == "Standard"
        else tier + " Secured Virtual Hub"
    )
    return (
        sku,
        sku + (" Data Processed" if data else " Deployment"),
        tier + ("GB" if data else ""),
    )


CHECK = r"""
const retail = require("./docs/plan-retail.js"), model = require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Count:Items.length,Items});
const blocked=fn=>{try{fn();}catch{return true;}return false;};
for(const {region,sku,unit,apiSku,meter,service,rate,cost,conflict,pair} of checks) {
  const row={id:"sample",name:"Example",service:"Virtual WAN",region,sku,unit,
    usage:37.5,quantity:3,included:0};
  let stage="request";
  try {
    if(rate===null) {
      if(!blocked(()=>retail.request(row))) throw Error();
      continue;
    }
    const params=new URL(retail.url(retail.request(row))).searchParams;
    const localOnly="armRegionName eq '"+region+"'";
    const area=region===pair ? localOnly : "("+localOnly+" or armRegionName eq '"+pair+"')";
    const filter=area+" and priceType eq 'Consumption' and "+
      "serviceName eq '"+service+"' and productName eq '"+service+"' and "+
      "skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if(params.get("$filter")!==filter || params.has("meterRegion") ||
      params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    stage="wrong offer";
    const records=page.Items.filter(r=>[region,pair].includes(r.armRegionName));
    const wrong=records.find(r=>r.meterName!==meter && r.armRegionName===region && r.isPrimaryMeterRegion);
    if(wrong && !blocked(()=>retail.read(row,payload([wrong])))) throw Error();
    stage="retail match";
    const own=records.filter(r=>r.meterName===meter && r.skuName===apiSku);
    if(conflict) {
      if(!blocked(()=>retail.read(row,payload(own)))) throw Error();
      continue;
    }
    const local=own.find(r=>r.armRegionName===region);
    const quote=retail.read(row,payload(own));
    if(quote.matchedMeter!==local.meterId || (quote.primaryRegion===pair)!==!local.isPrimaryMeterRegion ||
      quote.rate!==Number(rate)) throw Error();
    stage="cost";
    const result=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    if(result.total!==cost) throw Error();
  } catch(err) {failures.push(region+" / "+meter+" / "+stage+" "+err.message);}
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(html, response, service):
    places, table = _published(html)
    public = _regions(places)
    rules = _catalog(service)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete consumption page.")
    records = {}
    for item in items:
        if item["productName"] != service or item["serviceName"] != service:
            raise ValueError("Unexpected retail product.")
        k = item["skuName"], item["meterName"], item["armRegionName"]
        if k in records:
            raise ValueError("Ambiguous regional retail records.")
        records[k] = item
    checks = []
    listed = 0
    conflicts = []
    for offer in rules:
        api_sku, meter, label = _expected(offer)
        rates = table[label]
        pair = "eastus" if label in (POLICY, ROUTING) else "Global"
        for region, place in public.items():
            # The official FAQ overrides Qatar prices shown on the pricing page.
            rate = (
                None
                if service == FIREWALL and region == "qatarcentral"
                else rates.get(place)
            )
            conflict = False
            if rate is not None:
                listed += 1
                local = records[api_sku, meter, region]
                if local["retailPrice"] != rate or local["unitOfMeasure"] != (
                    "1 GB" if offer["unit"].startswith("GB ") else "1 Hour"
                ):
                    raise ValueError(
                        "Regional price or unit mismatch for " + region + " / " + meter
                    )
                if not local["isPrimaryMeterRegion"]:
                    primary = records[api_sku, meter, pair]
                    if (
                        primary["retailPrice"] != rate
                        or primary["meterId"] != local["meterId"]
                    ):
                        raise ValueError(
                            "Conflicting primary record for " + region + " / " + meter
                        )
                    if primary["effectiveStartDate"] != local["effectiveStartDate"]:
                        conflict = True
                        conflicts.append(region + " / " + meter)
            cost = (
                int(
                    (rate * Decimal("37.5") * 3 * 100).quantize(
                        Decimal(1), rounding=ROUND_HALF_UP
                    )
                )
                if rate is not None
                else None
            )
            checks.append(
                {
                    "region": region,
                    "sku": offer["sku"],
                    "unit": offer["unit"],
                    "apiSku": api_sku,
                    "meter": meter,
                    "service": service,
                    "rate": str(rate) if rate is not None else None,
                    "cost": cost,
                    "conflict": conflict,
                    "pair": pair,
                }
            )
    if not listed or len(rules) != (14 if service == WAN else 6):
        raise ValueError("Review the scope of the Virtual WAN rules.")
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures))
    print(
        f"{service} matched {listed - len(conflicts)}/{listed} eligible meter-region pairs. Rejected {len(checks) - listed} unsupported or unlisted combinations."
    )
    if conflicts:
        print(f"Held {len(conflicts)} pairs for conflicting effective dates.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--live", action="store_true", required=True)
    cli.add_argument("--service", choices=[WAN, FIREWALL])
    args = cli.parse_args()
    try:
        html = load(PRICING, "text/html")
        for index, service in enumerate(
            [args.service] if args.service else (WAN, FIREWALL)
        ):
            if index:
                sleep(75)
            if (
                service == FIREWALL
                and "Azure Firewall in secured virtual hubs (vWAN) isn't currently supported in Qatar."
                not in _text(load(FIREWALL_FAQ, "text/html"))
            ):
                raise ValueError(
                    "Review availability of secured virtual hubs in Qatar."
                )
            verify(html, _retail(service), service)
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
