"""Verify managed online endpoint offers against Microsoft Learn and East US PAYG.

Run python check_endpoint_prices.py --live. All responses stay in memory.
These checks cannot establish subscription access, quota or regional deployment support.
"""

import argparse
import json
import re
import time
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _text

SIZES = "https://learn.microsoft.com/en-us/azure/machine-learning/reference-managed-online-endpoints-vm-sku-list?view=azureml-api-2"

CHECK = r"""
const {response,costs}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const page=JSON.parse(response), failures=[];
for (const r of retail.options("Machine Learning")) {
  const {service,sku,unit}=r;
  if (!Object.hasOwn(costs,sku)) continue;
  const row={id:"test",name:"Replica",service,sku,unit,region:"eastus",quantity:3,usage:19.75,included:0};
  const filter="armRegionName eq 'eastus' and priceType eq 'Consumption' and serviceName eq 'Virtual Machines'"+
    " and productName eq '"+r.product+"' and skuName eq '"+r.apiSku+"' and meterName eq '"+r.meter+"' and armSkuName eq '"+sku+"'";
  try {
    const q=new URL(retail.url(retail.request(row))).searchParams;
    if(q.get("$filter")!==filter || q.get("meterRegion")!=="'primary'" || q.get("currencyCode")!=="'USD'") throw Error("query");
    const Items=page.Items.filter(i=>i.productName===r.product && i.skuName===r.apiSku &&
      i.meterName===r.meter && i.armSkuName===sku);
    const price=retail.read(row,JSON.stringify({...page,Count:Items.length,Items}));
    const plan=model.calculate({name:"Test",budget:null,rows:[{...row,...price}]});
    if(price.source!=="lookup" || price.matchedMeter!==Items[0].meterId || price.rate!==Items[0].retailPrice ||
       plan.missing || plan.total!==Number(costs[sku])) throw Error("calculation");
  } catch (error) { failures.push(sku+" "+error.message); }
}
console.log(JSON.stringify(failures));
"""


def supported():
    html = load(SIZES, "text/html")
    names = set()
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.DOTALL)
        if len(cells) > 1 and _text(cells[1]).upper().startswith("STANDARD_"):
            names.add(_text(cells[1]).upper())
    return names


def prices(rules):
    products = sorted({r["product"] for r in rules})
    filters = " or ".join(f"productName eq '{name}'" for name in products)
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "serviceName eq 'Virtual Machines' and armRegionName eq 'eastus' "
            f"and priceType eq 'Consumption' and ({filters})",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def verify(rules, names, response):
    page = json.loads(response)
    if page.get("NextPageLink") or page["Count"] != len(page["Items"]):
        raise ValueError("Incomplete VM price response.")
    costs = {}
    for rule in rules:
        sku = rule["sku"]
        if sku.upper() not in names or sku in costs:
            raise ValueError("Unlisted or duplicate endpoint SKU " + sku)
        matches = [
            m
            for m in page["Items"]
            if m["armSkuName"] == sku
            and m["productName"] == rule["product"]
            and not any(
                token in (m["meterName"] + m["skuName"]).lower()
                for token in ("spot", "priority", "windows", "promo")
            )
        ]
        if len(matches) != 1 or matches[0]["unitOfMeasure"] != "1 Hour":
            raise ValueError("Missing or ambiguous on-demand meter for " + sku)
        amount = Decimal(str(matches[0]["retailPrice"])) * 3 * Decimal("19.75")
        costs[sku] = int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    failed = _node(CHECK, {"response": response, "costs": costs})
    if failed:
        raise ValueError(
            "Endpoint evidence or calculation failed for " + ", ".join(failed[:5])
        )
    return len(costs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        offers = _node(
            'console.log(JSON.stringify(require("./docs/plan-retail.js").options("Machine Learning")))'
        )
        listed = supported()
        # Keep both OData queries below the filter complexity limit.
        first = [r for r in offers if r["sku"][9] in "DE"]
        second = [r for r in offers if r not in first]
        count = verify(first, listed, prices(first))
        print(
            f"Checked {count} D and E sizes. Waiting 95 seconds between retail queries.",
            flush=True,
        )
        time.sleep(95)
        count += verify(second, listed, prices(second))
    except HTTPError as exc:
        raise SystemExit(f"Microsoft returned HTTP {exc.code}. Retry later.") from None
    print(
        f"Matched {count} endpoint sizes and costs in East US. {len(listed) - count} listed sizes outside this check."
    )
