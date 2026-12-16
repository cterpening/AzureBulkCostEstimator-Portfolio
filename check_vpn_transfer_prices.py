"""Reconcile cross-region VNet-to-VNet VPN transfers in the published source zones.

Run python check_vpn_transfer_prices.py --live. Reads only Microsoft pricing
and retail data, and discards all prices when the process exits.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _text

TABLE = PRICING + "vpn-gateway/"
FILTER = "serviceName eq 'VPN Gateway' and productName eq 'VPN Gateway Bandwidth'"
ZONES = {
    "1": {
        "US West": "westus",
        "US East": "eastus",
        "US North Central": "northcentralus",
        "US South Central": "southcentralus",
        "Europe West": "westeurope",
        "Europe North": "northeurope",
        "France Central": "francecentral",
        "France South": "francesouth",
    },
    "2": {
        "Asia Pacific East": "eastasia",
        "Asia Pacific Southeast": "southeastasia",
        "Japan East": "japaneast",
        "Japan West": "japanwest",
        "India South": "southindia",
        "India West": "westindia",
        "India Central": "centralindia",
    },
    "3": {"Brazil South": "brazilsouth"},
}


def tariffs(html):
    (row,) = [
        tr
        for tr in re.findall(r"<tr\b.*?</tr>", html, re.DOTALL)
        if _text(tr).startswith("Outbound Inter-virtual ")
    ]
    prices = dict(
        re.findall(
            r"From Zone (\d+)\*.*?data-amount=['\"]([0-9.]+)['\"]", row, re.DOTALL
        )
    )
    if prices.keys() != ZONES.keys() or _text(row).count("per GB") != 3:
        raise ValueError("Check public VPN transfer rates and units.")
    rates = {}
    text = _text(html)
    for zone, names in ZONES.items():
        if "Zone " + zone + "—" + ", ".join(names) not in text:
            raise ValueError("Check source locations for Zone " + zone)
        for code in names.values():
            rates[code] = ("Zone " + zone, Decimal(prices[zone]))
    return rates


def prices():
    params = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "priceType eq 'Consumption' and (" + FILTER + ")",
        }
    )
    return load(RETAIL + "?" + params, "application/json")


CHECK = r"""
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const page=JSON.parse(response), failures=[];
const service="VPN Gateway",unit="GB outbound inter-VNet",sku="Cross-region VNet-to-VNet outbound";
for(const [region,cost] of Object.entries(checks)){
  const row={id:"test",name:"VPN",service,region,sku,unit,quantity:2,usage:123.45,included:0};
  try {
    const q=new URL(retail.url(retail.request(row))).searchParams;
    const {zone,cents}=cost;
    const selected=page.Items.filter(i=>i.armRegionName===zone);
    const quote=retail.read(row,JSON.stringify({...page,Count:selected.length,Items:selected}));
    const plan=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    if(q.get("meterRegion")!=="'primary'" || !q.get("$filter").includes("armRegionName eq '"+zone+"'") ||
       !q.get("$filter").includes("productName eq 'VPN Gateway Bandwidth'") ||
       quote.source!=="lookup" || quote.matchedMeter!==selected[0].meterId ||
       plan.missing || plan.total!==cents) throw Error("Evidence or cost mismatch");
  } catch(e){failures.push([region,e.message]);}
}
console.log(JSON.stringify(failures));
"""


def verify(rates, response):
    page = json.loads(response)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"]:
        raise ValueError("Check VPN response pagination.")
    checks = {}
    for code, (zone, rate) in rates.items():
        items = [i for i in page["Items"] if i["armRegionName"] == zone]
        if len(items) != 1 or Decimal(str(items[0]["retailPrice"])) != rate:
            raise ValueError("Check primary VPN transfer rate for " + code)
        checks[code] = {
            "zone": zone,
            "cents": int(
                (rate * 2 * Decimal("123.45") * 100).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
            ),
        }
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError(f"VPN transfer verification failed for {failures[:3]}")
    return len(checks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        count = verify(tariffs(load(TABLE, "text/html")), prices())
    except HTTPError as exc:
        raise SystemExit(f"Microsoft returned HTTP {exc.code}. Retry later.") from None
    print(f"Matched outbound VPN transfer rates and costs in {count} source regions.")
