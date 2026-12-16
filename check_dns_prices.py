"""Check hosted DNS zones and queries against Microsoft's public table.

Run python check_dns_prices.py --live. No inventories or prices are saved.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/dns/"


def _table(html):
    labels = [
        "First 25 hosted DNS zones",
        "Additional hosted DNS zones (over 25)",
        "First billion DNS queries/month",
        "Additional DNS queries (over 1 billion)/month",
    ]
    amounts = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)
        if not cells or _text(cells[0]) not in labels:
            continue
        label = _text(cells[0])
        unit = "per million" if "queries" in label else "per zone per month"
        if label in amounts or len(cells) != 2 or unit not in _text(cells[1]):
            raise ValueError(f"Check DNS units for {label}.")
        rates = _amount(cells[1])
        if rates["zone1"] <= 0 or any(
            rates[k] != rates["zone1"] for k in ("zone2", "zone3", "zone4")
        ):
            raise ValueError("The public zones no longer share a schedule.")
        amounts[label] = rates["zone1"]
    if set(amounts) != set(labels):
        raise ValueError("Review the current Microsoft pricing table.")
    return [amounts[k] for k in labels]


CHECK = """
const fs=require('node:fs'), retail=require('./docs/plan-retail.js'), model=require('./docs/plan-model.js');
const {response,cases}=JSON.parse(fs.readFileSync(0,"utf8")), page=JSON.parse(response);
const failed=[];
for (const {sku,apiSku,meter,unit,rates,limit,totals} of cases) {
  const draft={service:'DNS',region:'Nonregional',sku,unit,scope:'Test group',
    name:'Example',id:'z',quantity:1,usage:1,included:0,rate:null,source:'missing'};
  const params=new URL(retail.url(retail.request(draft))).searchParams;
  const expected="armRegionName eq '' and priceType eq 'Consumption' and serviceName eq 'Azure DNS' "+
    "and productName eq 'Azure DNS' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
  if(params.get("$filter")!==expected || params.get("meterRegion")!=="'primary'" ||
      params.get("currencyCode")!=="'USD'" || params.get("api-version")!=="2023-01-01-preview") throw Error();
  const Items=page.Items.filter(r=>r.skuName===apiSku && r.meterName===meter).reverse();
  const read=records=>retail.read(draft,JSON.stringify({...page,Items:records,Count:records.length}));
  const quote=read(Items);
  if (quote.rate!==Number(rates[0]) || quote.bands!==limit+'='+model.decimalText(Number(rates[1]))) throw Error();
  let rejected=false;
  try { read(Items.slice(0,1)); } catch { rejected=true; }
  if(!rejected) throw Error();
  for (const [quantity,cost] of totals) {
    const amounts=[1,quantity-1];
    const rows=amounts.map((n,i)=>({...draft,...quote,id:'r'+i,quantity:n}));
    if(model.calculate({name:'Example',rows,budget:null}).total!==cost) failed.push(sku+' at '+quantity);
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(html, response):
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete primary price response.")
    prices = _table(html)
    cases = []
    for kind, resource in [
        ("Public", "Zone"),
        ("Private", "Zone"),
        ("Public", "Queries"),
    ]:
        zone = resource == "Zone"
        name = kind + " " + resource
        records = sorted(
            [
                r
                for r in page["Items"]
                if r["meterName"] == name and r["skuName"] == kind
            ],
            key=lambda r: r["tierMinimumUnits"],
        )
        limit, rates = (25, prices[:2]) if zone else (1000, prices[2:])
        if [r["tierMinimumUnits"] for r in records] != [0, limit] or [
            r["retailPrice"] for r in records
        ] != rates:
            raise ValueError(f"Published and API bands disagree for {name}.")
        totals = []
        for n in (limit - 1, limit, limit + 1, 10000):
            cost = min(n, limit) * rates[0] + max(n - limit, 0) * rates[1]
            totals.append(
                [n, int((cost * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))]
            )
        cases.append(
            {
                "sku": kind + " zones (full month)" if zone else "Public queries",
                "apiSku": kind,
                "meter": name,
                "limit": limit,
                "unit": "zone-month" if zone else "million queries",
                "rates": list(map(str, rates)),
                "totals": totals,
            }
        )
    failed = _node(CHECK, {"cases": cases, "response": response})
    if failed:
        raise ValueError("Review the DNS calculations for " + ", ".join(failed))
    print(
        "Verified 3 DNS schedules, 12 pooled calculations and rejection of incomplete schedules."
    )
    private = sorted(
        r["tierMinimumUnits"]
        for r in page["Items"]
        if r["meterName"] == "Private Queries"
    )
    if private != [0]:
        raise ValueError(
            "The Private Queries schedule changed. Check both bands before supporting it."
        )
    print("Private queries still need a quote. Only the first band appeared.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live", action="store_true", required=True, help="Contact Microsoft."
    )
    cli.parse_args()
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "serviceName eq 'Azure DNS' and armRegionName eq '' and priceType eq 'Consumption'",
        }
    )
    try:
        verify(
            load(PRICING, "text/html"), load(RETAIL + "?" + query, "application/json")
        )
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (ValueError, KeyError, TypeError, OSError) as exc:
        raise SystemExit(f"Check DNS evidence. {exc}") from exc
