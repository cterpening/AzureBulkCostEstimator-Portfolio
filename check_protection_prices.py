"""Check DDoS plan charges and Azure Migrate eligibility against Microsoft.

Run python check_protection_prices.py --live with Node.js available.
Reads public reference pages and one Retail API response in memory only.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

ROOT = "https://azure.microsoft.com/en-us/pricing/details/"
PLAN = "Monthly charge (includes protection for 100 public IP resources)"
RESOURCE = "Overage charges (more than 100 public IP resources)"


def _retail():
    # Check likely server-migration identifiers and distinguish similarly
    # named database migration and disaster recovery services explicitly.
    terms = [
        "serviceName eq 'Azure DDOS Protection'",
        "serviceName eq 'Azure Site Recovery'",
    ] + [
        f"contains({field},'{name}')"
        for field in ("serviceName", "productName", "meterName")
        for name in ("Migrat", "Catalyst")
    ]
    query = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and (" + " or ".join(terms) + ")",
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
    prices = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if not cells:
            continue
        label = _text(cells[0])
        if label in (PLAN, RESOURCE):
            if label in prices or "month" not in _text(cells[-1]):
                raise ValueError("Check Network Protection billing periods.")
            prices[label] = _amount(cells[-1])
    # The plan table also contains us-east-3 outside the page selector.
    # The resource table cannot verify this unpublished location.
    if set(prices) != {PLAN, RESOURCE} or any(
        "us-east" not in rates or set(rates).difference(places.values()) - {"us-east-3"}
        for rates in prices.values()
    ):
        raise ValueError("Confirm the plan, resource allowance and pricing regions.")
    return places, prices


def _migration(html):
    text = _text(html)
    if "Server migration is free for first 180 days for each machine." not in text:
        raise ValueError("Confirm the server migration free period.")
    (amount,) = re.findall(r"After 180 days,\s*<span[^>]+data-amount='([0-9.]+)'", html)
    if Decimal(amount) <= 0 or "/month per instance replicated" not in text:
        raise ValueError("Confirm the extended server replication fee.")
    return Decimal(amount)


def _cents(amount):
    return int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {response,checks,migration}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Count:Items.length,Items});
const total=rows=>model.calculate({name:"Example",budget:null,rows}).total;
const blocked=fn=>{try{fn();}catch{return true;}return false;};
const service="DDoS Protection";
for(const {region,plan,resource,partial,combined,conflicts} of checks) {
  const records=page.Items.filter(r=>r.serviceName==="Azure DDOS Protection" &&
    [region,"Global"].includes(r.armRegionName) && r.skuName==="Network Protection");
  const rows=[];
  for(const [sku,unit,name,rate] of [
    ["Network Protection (730 h)","plan-month","Plan",plan],
    ["Network Protection","plan-hour","Plan",plan],
    ["All protected IPs (730 h)","protected IP-month","Resource",resource]
  ]) {
    const ip=name==="Resource", hourly=unit==="plan-hour";
    const row={id:ip?"first-network":unit,name:"Example",service,region,sku,unit,quantity:ip?70:1,
      usage:hourly?100:1,included:0,...(ip?{scope:"Example plan"}:{})};
    let stage="request";
    try {
      if(rate===null) {
        if(!blocked(()=>retail.request(row))) throw Error();
        continue;
      }
      const meter="Network Protection "+name;
      const params=new URL(retail.url(retail.request(row))).searchParams;
      const filter="(armRegionName eq '"+region+"' or armRegionName eq 'Global') and priceType eq 'Consumption' and "+
        "serviceName eq 'Azure DDOS Protection' and productName eq 'Azure DDOS Protection' and "+
        "skuName eq 'Network Protection' and meterName eq '"+meter+"'";
      if(params.get("$filter")!==filter || params.has("meterRegion") ||
         params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      stage="wrong offer";
      for(const other of records.filter(r=>r.meterName!==meter)) {
        if(!blocked(()=>retail.read(row,payload([other])))) throw Error();
      }
      stage="retail match";
      const own=records.filter(r=>r.meterName===meter);
      if(conflicts.includes(name)) {
        if(!blocked(()=>retail.read(row,payload(own)))) throw Error();
        continue;
      }
      const local=own.find(r=>r.armRegionName===region);
      const quote=retail.read(row,payload(own));
      if(local.unitOfMeasure!=="1 Hour" || quote.matchedMeter!==local.meterId ||
         (quote.primaryRegion==="Global")!==!local.isPrimaryMeterRegion ||
         retail.scale(local.retailPrice,730)!==Number(rate)) throw Error();
      stage="cost";
      const priced={...row,...quote};
      if(hourly) {
        if(total([priced])!==partial) throw Error();
      } else {
        rows.push(priced);
        if(ip) {
          if(quote.rate!==0 || quote.bands!=="100="+model.decimalText(Number(rate))) throw Error();
          rows.push({...priced,id:"second-network",quantity:40});
        }
      }
    } catch(err) {failures.push(region+" / "+sku+" / "+stage+" "+err.message);}
  }
  if(combined!==null && total(rows)!==combined) failures.push(region+" / full month");
}
// A reference price is a manual input. Do not infer a migration meter from
// an Azure Site Recovery or Database Migration Service record.
const example={id:"server",name:"Example",service:"Azure Migrate",sku:"Extended server replication",
  unit:"instance-month",region:"eastus",quantity:3,usage:1,included:0};
if(!blocked(()=>retail.request(example)) || total([{...example,rate:Number(migration.rate),source:"manual"}])!==migration.cost)
  failures.push("Review migration quote path.");
process.stdout.write(JSON.stringify(failures));
"""


def verify(protection_html, migration_html, response):
    page = json.loads(response)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete consumption page.")
    supported = {
        "Azure DDOS Protection",
        "Azure Site Recovery",
        "Azure Database Migration Service",
    }
    if any(r["serviceName"] not in supported for r in page["Items"]):
        raise ValueError("Review possible new server migration offers.")
    places, prices = _published(protection_html)
    migration = _migration(migration_html)
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    records = {}
    for item in page["Items"]:
        if item["meterName"] not in (
            "Network Protection Plan",
            "Network Protection Resource",
        ):
            continue
        k = (item["armRegionName"], item["meterName"].split()[-1])
        if k in records:
            raise ValueError("Ambiguous protection record.")
        records[k] = item
    checks = []
    listed = 0
    date_conflicts = []
    for location in regions:
        if location["cloud"] != "Public":
            continue
        key = places.get(location["name"])
        plan, resource = prices[PLAN].get(key), prices[RESOURCE].get(key)
        if (plan is None) != (resource is None):
            raise ValueError("Plan and resource regions differ.")
        # One monthly plan plus 110 full-month IPs on two networks, of
        # which ten exceed the bundled allowance. Round each charge once.
        offered = plan is not None
        listed += offered
        conflicts = []
        if offered:
            for name in ("Plan", "Resource"):
                local = records[location["code"], name]
                primary = records["Global", name]
                if (
                    not local["isPrimaryMeterRegion"]
                    and local["effectiveStartDate"] != primary["effectiveStartDate"]
                ):
                    if (
                        local["meterId"] != primary["meterId"]
                        or local["retailPrice"] != primary["retailPrice"]
                    ):
                        raise ValueError("Conflicting protection meter or price.")
                    conflicts.append(name)
                    date_conflicts.append(location["code"] + " " + name)
        checks.append(
            {
                "region": location["code"],
                "plan": str(plan) if offered else None,
                "resource": str(resource) if offered else None,
                "partial": _cents(plan * 100 / 730) if offered else None,
                "combined": _cents(plan) + _cents(resource * 10)
                if offered and not conflicts
                else None,
                "conflicts": conflicts,
            }
        )
    if not listed:
        raise ValueError("No public pricing regions.")
    failures = _node(
        CHECK,
        {
            "response": response,
            "checks": checks,
            "migration": {"rate": str(migration), "cost": _cents(migration * 3)},
        },
    )
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures))
    print(
        f"Network Protection matched {2 * listed - len(date_conflicts)}/{2 * listed} listed meter-region pairs. "
        f"Rejected {3 * (len(checks) - listed)} unlisted combinations."
    )
    if date_conflicts:
        print("Conflicting dates held for " + ", ".join(date_conflicts))
    print(
        "Migrate reference price and three full billable instance-months checked. "
        "No dedicated server migration meter established by these filters."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--live", action="store_true", required=True)
    cli.parse_args()
    try:
        verify(
            load(ROOT + "ddos-protection/", "text/html"),
            load(ROOT + "azure-migrate/", "text/html"),
            _retail(),
        )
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
