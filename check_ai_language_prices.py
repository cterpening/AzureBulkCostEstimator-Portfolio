"""Compare Azure Language Standard web text bands and summaries with Microsoft.

Run python check_ai_language_prices.py --live. Only a public pricing page and
one filtered API response are read. No plans, caches or customer data.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from html import unescape
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/language/"
TEXT = "Standard Text Records"
SUMMARY = "Standard Summarization Text Records"
PRODUCT_ID = "DZH318Z0BQL9"
STEPS = {TEXT: [0, 500, 2500, 10000], SUMMARY: [0]}
UNITS = [
    ("Standard sentiment analysis", "1K text records"),
    ("Standard key phrase extraction", "1K key phrase records"),
    ("Standard language detection", "1K language detection records"),
    ("Standard named entity recognition", "1K entity recognition records"),
    ("Standard PII detection", "1K PII records"),
    (
        "Standard pooled sentiment, key phrases, language detection, entities and PII",
        "1K text records",
    ),
    ("Standard summaries (input plus output)", "1K summarization records"),
]


def _published(html):
    result = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        label = _text(row)
        if label.startswith("Standard (S) - Web Sentiment analysis"):
            if not all(
                feature in label
                for feature in (
                    "Key phrase extraction",
                    "Language detection",
                    "Named entity recognition",
                    "PII detection",
                )
            ) or not label.endswith(
                "0.0M-0.50M - $- 0.5M-2.50M - $- 2.5M-10M - $- 10M+ - $-"
            ):
                raise ValueError("Recheck Standard features and thresholds.")
            meter = TEXT
        elif label == "Summarization (all types) $-":
            meter = SUMMARY
        else:
            continue
        if meter in result:
            raise ValueError("More than one price for " + meter)
        rates = []
        locations = set()
        for raw in re.findall(r"""data-amount='([^']+)'""", row):
            regional = json.loads(
                unescape(raw), parse_float=Decimal, parse_int=Decimal
            )["regional"]
            public = {k: v for k, v in regional.items() if not k.startswith("usgov-")}
            if (
                "us-east" not in public
                or len(set(public.values())) != 1
                or (locations and locations != set(public))
            ):
                raise ValueError("Recheck the Global price for " + meter)
            locations = set(public)
            rates.append(public["us-east"])
        if len(rates) != len(STEPS[meter]):
            raise ValueError("Unexpected price bands for " + meter)
        result[meter] = rates
        print(
            f"{meter} - uniform published rates across {len(locations)} commercial locations."
        )
    if result.keys() != STEPS.keys():
        raise ValueError("Missing Standard text records or summary table.")
    return result


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "armRegionName eq 'Global' and priceType eq 'Consumption' and serviceName eq 'Foundry Tools' "
            "and productName eq 'Azure Language' and skuName eq 'Standard' "
            f"and (meterName eq '{TEXT}' or meterName eq '{SUMMARY}')",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,units,text,summary}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const {Items,...page}=JSON.parse(response), service="AI Language", costs=[];
const rows=units.map(([sku,unit],i)=>{
  const row={id:"job-"+i,name:"Synthetic",sku,unit,region:"Global",service,quantity:1,
    usage:i===6?7.5:i===5?12500:2500,included:0,rate:null,source:"missing",...(i===6?{}:{scope:"one"})};
  const req=retail.request(row), params=new URL(retail.url(req)).searchParams;
  const meter=i===6?summary:text;
  const filter="armRegionName eq 'Global' and priceType eq 'Consumption' and "+
      "serviceName eq 'Foundry Tools' and productName eq 'Azure Language' and "+
      "skuName eq 'Standard' and meterName eq '"+meter+"'";
  if(params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
    params.get("currencyCode")!=="'USD'" || params.get("api-version")!=="2023-01-01-preview") throw Error();
  const matches=Items.filter(r=>r.meterName===meter);
  const source=JSON.stringify({...page,Items:matches,Count:matches.length});
  const quote=retail.read(row,source);
  if(quote.matchedMeter!==matches.find(r=>r.isPrimaryMeterRegion).meterId) throw Error();
  return {...row,...quote};
});
for(const sample of [rows.slice(0,5),[rows[5]],[rows[6]],rows.slice(0,5).concat(rows[6]),rows]) {
  costs.push(model.calculate({name:"Comparison",budget:null,rows:sample}).total);
}
process.stdout.write(JSON.stringify(costs));
"""


def _cents(amount):
    return int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def verify(html, response):
    rates = _published(html)
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete Azure Language response.")
    ids = set()
    for meter, thresholds in STEPS.items():
        records = sorted(
            (
                r
                for r in page["Items"]
                if r["meterName"] == meter and r["isPrimaryMeterRegion"] is True
            ),
            key=lambda r: r["tierMinimumUnits"],
        )
        if [r["tierMinimumUnits"] for r in records] != thresholds:
            raise ValueError("Recheck the primary schedule for " + meter)
        for r, amount in zip(records, rates[meter], strict=True):
            if (
                r["productId"] != PRODUCT_ID
                or r["armRegionName"] != "Global"
                or r["retailPrice"] != amount
                or r["unitPrice"] != amount
                or r["unitOfMeasure"] != "1K"
                or r["meterId"] != records[0]["meterId"]
            ):
                raise ValueError("Recheck identity, unit and price for " + meter)
        ids.add(records[0]["meterId"])
    if len(ids) != 2 or any(r["meterName"] not in STEPS for r in page["Items"]):
        raise ValueError("Unexpected meter identity for shared and standalone charges.")
    # Five features each at 2.5M text records cross all four bands once.
    billed = _cents(
        sum(n * p for n, p in zip((500, 2000, 7500, 2500), rates[TEXT], strict=True))
    )
    summaries = _cents(Decimal("7.5") * rates[SUMMARY][0])
    actual = _node(
        CHECK, {"response": response, "units": UNITS, "text": TEXT, "summary": SUMMARY}
    )
    if actual != [billed, billed, summaries, billed + summaries, None]:
        raise ValueError(
            "Verify shared billing bands, combined input protection and summary pricing."
        )
    print(
        "Verified five itemized features, their pooled equivalent and separate summaries."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the Microsoft pricing page and one retail response in memory.",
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
        raise SystemExit("Check the AI Language pricing schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
