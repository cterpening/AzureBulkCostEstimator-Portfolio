"""Check Cassandra node-hours, P30 disks and backup against Microsoft.

Run python check_cassandra_prices.py --live. The public service table and
three primary USD consumption batches stay in memory. No inventory is read.
"""

import argparse
import json
import re
import time
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/managed-instance-apache-cassandra/"
SERVICE = "Azure Managed Instance for Apache Cassandra"
# These table rows have no unambiguous matching node SKU in the Retail API.
QUOTES = {"DS14 v2", "D32s v4"}
DISK = "P30 1 TiB"
BACKUP = "Stored backup data (>2 copies)"
EXTRAS = {
    "disk-month": (DISK, 6, 0.5),
    "GB-month of backup": (BACKUP, 1, 1200),
}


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
    prices = {}
    free_backups = False
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if not cells:
            continue
        label = _text(cells[0])
        if label == "Stored backup data (2 copies)" and _text(cells[-1]) == "Free":
            free_backups = True
            continue
        period = "/month" if label in {DISK, BACKUP} else "/hour"
        if label in prices or not _text(cells[-1]).endswith(period):
            raise ValueError(f"Check billing units for {label}.")
        prices[label] = _amount(cells[-1])
    if not free_backups:
        raise ValueError("Confirm the two included backup copies.")
    return places, prices


def _retail(rules):
    # One service-wide query exceeds the API page limit. Restrict each
    # response to the exact public SKUs, retaining divergent sibling meters.
    terms = " or ".join(f"skuName eq '{rule['apiSku']}'" for rule in rules)
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": f"priceType eq 'Consumption' and serviceName eq '{SERVICE}' "
            f"and productName eq '{SERVICE} - Compute' and ({terms})",
        }
    )
    response = load(RETAIL + "?" + query, "application/json")
    page = json.loads(response)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete primary price response per batch.")
    return response


CATALOG = r"""
const service="Managed Instance for Apache Cassandra";
const rules=require("./docs/plan-retail.js").options(service);
const regions=require("./docs/plan-regions.js").entries.filter(r=>r.cloud==="Public");
process.stdout.write(JSON.stringify({rules,regions}));
"""

CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Items,Count:Items.length});
for (const {region,offers} of checks) {
  const records=page.Items.filter(item=>item.armRegionName===region);
  for(const {sku,unit,apiSku,meter,quantity,usage,rate,cost} of offers) {
    const row={id:"node",name:"Example",quantity,usage,included:0,region,sku,unit,
      service:"Managed Instance for Apache Cassandra"};
    let stage="query";
    try {
      if(rate===null) {
        let blocked=false;
        try {retail.request(row);} catch {blocked=true;}
        if (!blocked || retail.alternatives({...row,sku:"",rate:null,source:"missing"}).some(r=>r.sku===sku)) {
          failures.push(region+" / "+sku+" / unlisted offer");
        }
        continue;
      }
      const params=new URL(retail.url(retail.request(row))).searchParams;
      const filter="armRegionName eq '"+region+"' and priceType eq 'Consumption' and "+
        "serviceName eq 'Azure Managed Instance for Apache Cassandra' and "+
        "productName eq 'Azure Managed Instance for Apache Cassandra - Compute' and "+
        "skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
      if(params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
          params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      const own=records.filter(r=>r.skuName===apiSku && r.meterName===meter);
      const other=records.find(r=>r.skuName===apiSku && r.meterName!==meter) ||
        records.find(r=>r.skuName!==apiSku);
      stage="wrong offer";
      if(other) {
        let rejected=false;
        try {retail.read(row,payload([other]));} catch {rejected=true;}
        if(!rejected) throw Error();
      }
      stage="selection";
      const quote=retail.read(row,payload(own));
      stage="matching";
      if(own.length!==1 || quote.rate!==Number(rate) ||
          quote.matchedMeter!==own[0].meterId) throw Error();
      stage="calculation";
      if(model.calculate({name:"Example",rows:[{...row,...quote}],budget:null}).total!==cost) throw Error();
    } catch {
      failures.push(region+" / "+sku+" / "+stage);
    }
  }
}
process.stdout.write(JSON.stringify(failures));
"""


def _cases(rules, public, prices):
    checks = []
    listed = 0
    for region, place in public.items():
        offers = []
        for rule in rules:
            if rule["unit"] == "node-hour":
                # The table quotes a full node. Three nodes, each running
                # 55.25 hours. Its vCPU count is deliberately not a factor.
                name, quantity, usage = rule["sku"], 3, 55.25
            else:
                name, quantity, usage = EXTRAS[rule["unit"]]
            amount = prices[name].get(place)
            cost = None
            if amount is not None:
                listed += 1
                cost = int(
                    (quantity * Decimal(str(usage)) * amount * 100).quantize(
                        Decimal(1), rounding=ROUND_HALF_UP
                    )
                )
            offers.append(
                {
                    **rule,
                    "quantity": quantity,
                    "usage": usage,
                    "rate": str(amount) if amount is not None else None,
                    "cost": cost,
                }
            )
        checks.append({"region": region, "offers": offers})
    return checks, listed


def verify(html):
    places, prices = _published(html)
    catalog = _node(CATALOG)
    public = {r["code"]: places.get(r["name"]) for r in catalog["regions"]}
    rules = catalog["rules"]
    mapped = {r["sku"] for r in rules if r["unit"] == "node-hour"}
    if mapped != set(prices) - {DISK, BACKUP} - QUOTES or len(mapped) + 2 != len(rules):
        raise ValueError("Reconcile managed node sizes against the pricing table.")
    for name, rates in prices.items():
        if "us-east" not in rates or set(rates).difference(places.values()):
            raise ValueError(f"Check the published regions for {name}.")
    if public.get("eastus") != "us-east":
        raise ValueError("Missing East US selector.")
    failures = []
    total = 0
    for start in range(0, len(rules), 14):
        batch = rules[start : start + 14]
        checks, listed = _cases(batch, public, prices)
        if start:
            time.sleep(75)
        failures.extend(_node(CHECK, {"response": _retail(batch), "checks": checks}))
        total += listed
        print(
            f"Checked {len(batch)} offers with {listed} listed regional prices.",
            flush=True,
        )
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures))
    print(
        f"Verified {len(mapped)} Cassandra node sizes, P30 and backup. "
        f"Matched {total} published offers and costs across {len(public)} public regions. "
        f"Rejected {len(rules) * len(public) - total} unlisted combinations. "
        "DS14 v2 and D32s v4 remain on quotes."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the public pricing table and three consumption responses, spaced 75 seconds apart.",
    )
    cli.parse_args()
    try:
        verify(load(PRICING, "text/html"))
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
