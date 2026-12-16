"""Check linked Content Understanding model roles using Microsoft prices.

Run python check_content_understanding_prices.py --live. All price data stays in memory.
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

PRICING = "https://azure.microsoft.com/en-us/pricing/details/azure-openai/"
UNITS = [
    "million model input tokens",
    "million cached model input tokens",
    "million model output tokens",
]


def _models():
    for size in ("", " mini", " nano"):
        name = "gpt-4.1" + size.replace(" ", "-")
        yield (
            name + " 2025-04-14 Global Standard",
            name.upper() + "-2025-04-14 Global",
            [f"gpt 4.1{size} {part} glbl" for part in ("Inp", "cached Inp", "Outp")],
        )
    yield (
        "gpt-5.2 2025-12-11 Global Standard",
        "GPT-5.2 Global",
        [f"GPT 5.2 {part} Gl" for part in ("inp", "cd inp", "opt")],
    )


def _retail():
    predicate = " or ".join(
        f"skuName eq '{sku}'" for _, _, skus in _models() for sku in skus
    )
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "serviceName eq 'Foundry Models' and priceType eq 'Consumption' and ("
            + predicate
            + ")",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _published(html):
    places = {}
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    for key, label in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        places[_text(label)] = key
    titles = {title.lower(): sku for sku, title, _ in _models()}
    published = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if (
            len(cells) < 2
            or _text(cells[0]).lower() not in titles
            or _text(cells[1]) != "Input: $- Cached Input: $- Output: $-"
        ):
            continue
        model = titles[_text(cells[0]).lower()]
        rates = [
            json.loads(unescape(raw), parse_int=Decimal, parse_float=Decimal)[
                "regional"
            ]
            for raw in re.findall(r"""data-amount='([^']+)'""", cells[1])
        ]
        if model in published or len(rates) != 3:
            raise ValueError("Unexpected pricing columns for " + model)
        published[model] = rates
    if len(published) != len(titles):
        raise ValueError("Missing a Standard model from the pricing page.")
    return places, published


REGIONS = r"""
const places=require("./docs/plan-regions.js").entries.filter(r=>r.cloud==="Public");
const offers=require("./docs/plan-retail.js").options("AI Content Understanding").filter(r=>r.unit==="million model input tokens");
process.stdout.write(JSON.stringify(offers.map(r=>[r.sku,places.filter(p=>!r.blockedRegions.includes(p.code))])));
"""

CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const {Items,...page}=JSON.parse(response),failures=[];
for(const {sku,unit,region,apiSku,rate,cents,usage} of checks) {
  try {
    const row={id:"one",name:"Example",service:"AI Content Understanding",sku,unit,region,quantity:1,usage,included:0};
    const request=retail.request(row),query=new URL(retail.url(request)).searchParams;
    if(!query.get("$filter").includes("skuName eq '"+apiSku+"'") || query.get("meterRegion")!=="'primary'") throw Error();
    const items=Items.filter(r=>r.armRegionName===region && r.skuName===apiSku);
    const quote=retail.read(row,JSON.stringify({...page,Items:items,Count:items.length}));
    if(quote.rate!==Number(rate) || model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]}).total!==cents) throw Error();
  } catch {failures.push([sku,unit,region].join(" "));}
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(html, response):
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected a complete result for the selected linked models.")
    places, published = _published(html)
    options = dict(_node(REGIONS))
    failures = []
    checks = []
    for sku, _, skus in _models():
        newer = sku.startswith("gpt-5")
        product = "DZH318Z0T9WD" if newer else "DZH318Z0HHG7"
        factor = 1 if newer else 1000
        for region in options[sku]:
            code = region["code"]
            place = places.get(region["name"])
            for i, (api_sku, usage) in enumerate(zip(skus, [5, 2, 3], strict=True)):
                rows = [
                    r
                    for r in page["Items"]
                    if r["armRegionName"] == code
                    and r["skuName"] == api_sku
                    and r["isPrimaryMeterRegion"] is True
                ]
                rate = published[sku][i].get(place)
                if (
                    len(rows) != 1
                    or rows[0]["productId"] != product
                    or rows[0]["unitOfMeasure"] != ("1M" if newer else "1K")
                    or rows[0]["retailPrice"] * factor != rate
                ):
                    failures.append((sku, code, place, len(rows)))
                    continue
                checks.append(
                    {
                        "sku": sku,
                        "unit": UNITS[i],
                        "apiSku": api_sku,
                        "region": code,
                        "rate": str(rate),
                        "usage": usage,
                        "cents": int(
                            (rate * usage * 100).quantize(
                                Decimal(1), rounding=ROUND_HALF_UP
                            )
                        ),
                    }
                )
        print(f"{sku} - {len(options[sku])} model regions.")
    invalid = _node(CHECK, {"response": response, "checks": checks})
    if failures or invalid:
        raise ValueError(
            "Verify linked model dimensions "
            + str(sorted(set(failures)))
            + " and selections "
            + str(invalid[:8])
        )
    print(f"Verified {len(checks)} linked model prices and independent token costs.")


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
        raise SystemExit("Check the linked model pricing schema.") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(str(exc)) from exc
