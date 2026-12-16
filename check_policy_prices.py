"""Verify the 730-hour Policy Analytics price against Microsoft in memory.

Run python check_policy_prices.py --live. No policy names or usage are sent.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/firewall-manager/"
FILTER = (
    "armRegionName eq 'Global' and priceType eq 'Consumption' and "
    "serviceName eq 'Azure Firewall Manager' and productName eq 'Azure Firewall Manager' "
    "and skuName eq 'Policy analytics' and meterName eq 'Policy analytics Deployment'"
)


def _monthly(html):
    if "730 hours per month" not in _text(html):
        raise ValueError("Check Microsoft's pricing month.")
    (cell,) = [
        cells[1]
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
        if len(cells := re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)) == 2
        and _text(cells[0]).startswith("Policy Analytics (monthly enablement fee)")
        and "per policy per month" in _text(cells[1])
    ]
    rates = _amount(cell)
    if len(set(rates.values())) != 1 or rates["us-east"] <= 0:
        raise ValueError("Recheck regional differences for the Global meter.")
    return rates["us-east"]


CHECK = """
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {filter,page,examples}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
for(const {sku,unit,usage,price,cents} of examples) {
  const row={name:"Example",id:"example",service:"Firewall Manager",sku,region:"Global",unit,
    included:0,quantity:3,usage,source:"missing",rate:null};
  const params=new URL(retail.url(retail.request(row))).searchParams;
  if(params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'") throw Error();
  const quote=retail.read(row,page);
  if(quote.rate!==Number(price)) throw Error();
  const project={name:"Synthetic",budget:null,rows:[{...row,...quote}]};
  if(model.calculate(project).total!==cents) throw Error();
}
process.stdout.write(JSON.stringify(examples.length));
"""


def verify(html, response):
    monthly = _monthly(html)
    (item,) = json.loads(response, parse_float=Decimal)["Items"]
    hourly = item["retailPrice"]
    if hourly * 730 != monthly:
        raise ValueError("API rate does not agree with the 730-hour price.")
    examples = []
    for hours, usage in ((1, 1), (137, 137), (730, 730), (730, 1)):
        month = hours != usage
        amount = hourly * hours * 3
        examples.append(
            {
                "sku": "Policy Analytics (730 h)" if month else "Policy Analytics",
                "unit": "policy-month" if month else "policy-hour",
                "usage": usage,
                "price": str(monthly if month else hourly),
                "cents": int(
                    (amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
                ),
            }
        )
    n = _node(CHECK, {"filter": FILTER, "page": response, "examples": examples})
    print(
        f"Verified {n} Policy Analytics calculations including the full 730-hour price."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", required=True, help="Contact Microsoft."
    )
    parser.parse_args()
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": FILTER,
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
        raise SystemExit(f"Check policy evidence. {exc}") from exc
