"""Compare Foundry managed hosting charges with Microsoft's pricing table.

Run python check_foundry_prices.py --live. Reads one public pricing page and
one primary USD consumption response into memory. No inventory or cache needed.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/foundry-agent-service/"
# Example deployment with 150.5 billable session-hours at 0.5 vCPU and 1 GiB.
METERS = {
    "vCPU (hour)": ("Hosted vCPU Usage", "Hosted agent CPU", "vCPU-hour", 75.25),
    "Memory (GiB-hour)": (
        "Hosted Memory Usage",
        "Hosted agent memory",
        "GiB-hour",
        150.5,
    ),
}


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "priceType eq 'Consumption' and serviceName eq 'Foundry Tools' "
            "and productName eq 'Foundry Agents' and skuName eq 'Hosted'",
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
    # The Copilot harness row can use identical units. Never match by unit alone.
    (cell,) = [
        cells[1]
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
        if len(cells := re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)) == 2
        and _text(cells[0]) == "Hosted agents"
    ]
    prices = {}
    for part in re.split(r"<br\s*/?>", cell):
        label = _text(part).partition(":")[0]
        if label not in METERS or label in prices:
            raise ValueError("Unexpected Hosted agents billing unit.")
        prices[label] = _amount(part)
    if prices.keys() != METERS.keys():
        raise ValueError("Missing CPU or memory rates.")
    return places, prices


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Items,Count:Items.length});
for (const {region,offers} of checks) {
  const rows=[];
  const records=page.Items.filter(item=>item.armRegionName===region);
  let cents=0;
  for (const {sku,unit,meter,usage,rate,cost} of offers) {
    const row={id:unit,name:"Example",quantity:1,usage,included:0,region,sku,unit,
      service:"Foundry Agent Service"};
    let stage="query";
    try {
      const params=new URL(retail.url(retail.request(row))).searchParams;
      const filter="armRegionName eq '"+region+"' and priceType eq 'Consumption' and "+
        "serviceName eq 'Foundry Tools' and productName eq 'Foundry Agents' and "+
        "skuName eq 'Hosted' and meterName eq '"+meter+"'";
      if (params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
        params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      const own=records.filter(r=>r.meterName===meter);
      const other=records.filter(r=>r.meterName!==meter);
      // Both retail API units are "1 Hour". An exchange must still fail.
      stage="crossed meter";
      for (const item of other) {
        let rejected=false;
        try {retail.read(row,payload([item]));} catch {rejected=true;}
        if (!rejected) throw Error();
      }
      stage="selection";
      const quote=retail.read(row,payload(own));
      stage="matching";
      if (rate===null || own.length!==1 || quote.rate!==Number(rate) ||
          quote.matchedMeter!==own[0].meterId || own[0].unitOfMeasure!=="1 Hour") throw Error();
      stage="calculation";
      const priced={...row,...quote};
      if (model.calculate({name:"Example",rows:[priced],budget:null}).total!==cost) throw Error();
      rows.push(priced);
      cents+=cost;
    } catch {
      if (stage!=="selection" || rate!==null) failures.push(region+" / "+meter+" / "+stage);
    }
  }
  if (rows.length===2 && (rows[0].matchedMeter===rows[1].matchedMeter ||
      model.calculate({name:"Example",rows,budget:null}).total!==cents)) failures.push(region+" / paired charges");
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(html, response):
    places, prices = _published(html)
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete primary price response.")
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {
        r["code"]: places.get(r["name"]) for r in regions if r["cloud"] == "Public"
    }
    if public.get("eastus") != "us-east":
        raise ValueError("Missing East US selector.")
    checks = [{"region": region, "offers": []} for region in public]
    listed = 0
    for label, (meter, sku, unit, usage) in METERS.items():
        rates = prices[label]
        if "us-east" not in rates or set(rates).difference(public.values()):
            raise ValueError(f"Check the published regions for {meter}.")
        missing = []
        for check in checks:
            region = check["region"]
            amount = rates.get(public[region])
            if amount is None:
                missing.append(region)
                cost = None
            else:
                listed += 1
                cost = int(
                    (Decimal(str(usage)) * amount * 100).quantize(
                        Decimal(1), rounding=ROUND_HALF_UP
                    )
                )
            check["offers"].append(
                {
                    "sku": sku,
                    "unit": unit,
                    "meter": meter,
                    "usage": usage,
                    "rate": str(amount) if amount is not None else None,
                    "cost": cost,
                }
            )
        print(
            f"{meter} - {len(public) - len(missing)} listed, {len(missing)} unlisted."
        )
        if missing:
            print("  No published rate for " + ", ".join(sorted(missing)))
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures))
    paired = sum(
        all(offer["rate"] is not None for offer in check["offers"]) for check in checks
    )
    print(
        f"Verified {listed} listed Foundry offers and costs, including both CPU "
        f"and memory in {paired} of {len(public)} public regions. Rejected crossed "
        f"meters and {len(public) * len(METERS) - listed} unlisted combinations."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the public pricing table and primary consumption prices.",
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
        raise SystemExit("Check the Microsoft pricing table or API schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
