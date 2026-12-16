"""Check time-based consumption prices against Microsoft in memory.

Run python check_time_meters.py --live. One Retail API request covers
Container Instances and Update Manager. No inventory or local cache is read.
"""

import argparse
import json
import re
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from html import unescape
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load

PRICING = "https://azure.microsoft.com/en-us/pricing/details/"
ACI = "Container Instances"
ARC = "Azure Update Manager"
WINDOWS = "Standard Windows Software Duration"
SERVER = "Basic Server"
SKUS = ("Standard", "Confidential containers ACI", "Standard Spot")


def _api():
    query = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and ("
            "(serviceName eq 'Container Instances' and productName eq 'Container Instances' "
            "and (skuName eq 'Standard' or skuName eq 'Confidential containers ACI' or skuName eq 'Standard Spot')) "
            "or (serviceName eq 'Azure Update Manager' and productName eq 'Azure Update Manager' and skuName eq 'Basic'))",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _text(html):
    return " ".join(unescape(re.sub("<[^>]*>", " ", html)).split())


def _amount(html):
    (raw,) = re.findall(r"""data-amount='([^']+)'""", html)
    return json.loads(unescape(raw), parse_float=Decimal, parse_int=Decimal)["regional"]


def _prices(aci, arc):
    # Read the labels, headings and units on the pricing pages rather
    # than relying on field positions among unrelated resource tables.
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', aci, re.DOTALL
    )
    places = {}
    for code, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if name in places or code in places.values():
            raise ValueError("Ambiguous pricing region.")
        places[name] = code
    rates = {}
    for part in re.split(r"<h3\b[^>]*>", aci)[1:]:
        heading, _, section = part.partition("</h3>")
        title = _text(heading)
        if title not in (
            "Container group duration",
            "Confidential Container group duration",
            "Additional charges",
        ):
            continue
        rows = re.findall(
            "<tr[^>]*>(.*?)</tr>", section.split("</table>")[0], re.DOTALL
        )
        if not rows:
            continue
        labels = [
            _text(c) for c in re.findall("<th[^>]*>(.*?)</th>", rows[0], re.DOTALL)
        ]
        for r in rows[1:]:
            cells = re.findall("<td[^>]*>(.*?)</td>", r, re.DOTALL)
            if not cells:
                continue
            kind = _text(cells[0])
            if kind == "Windows software duration":
                rates[WINDOWS] = _amount(cells[labels.index("Pay as you go")])
            elif kind in ("Memory", "vCPU"):
                offers = (
                    [("Confidential containers ACI", "Pay as you go")]
                    if title.startswith("Confidential")
                    else [("Standard", "Pay as you go"), ("Standard Spot", "Spot")]
                )
                for sku, column in offers:
                    name = f"{sku} {kind} Duration"
                    prices = _amount(cells[labels.index(column)])
                    if name in rates and prices != rates[name]:
                        raise ValueError("Ambiguous pricing tables for " + name)
                    rates[name] = prices
    if len(rates) != 7 or "vCPU second" not in _text(aci):
        raise ValueError("Missing container duration prices.")
    (paragraph,) = [
        p
        for p in re.findall(r"<p\b[^>]*>(.*?)</p>", arc, re.DOTALL)
        if "/server/day" in _text(p) and "31 days" in _text(p)
    ]
    daily, monthly = [
        _amount(m)
        for m in re.findall(r"<span[^>]*data-amount='[^']+'[^>]*>", paragraph)
    ]
    if set(monthly) != set(daily) or any(
        abs(daily[k] * 31 - v) > Decimal("1e-18") for k, v in monthly.items()
    ):
        raise ValueError("Check the published daily and monthly Arc prices.")
    rates[SERVER] = monthly
    return places, rates


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failed=[];
for (const check of checks) {
  const {region,meter,product,apiSku,unit,sku,usage,rate,priceUnits,cents,paired,matchedMeter}=check;
  const row={id:"one",name:"Example",quantity:1,usage,included:0,region,sku,unit,
    service:product==="Azure Update Manager"?"Update Manager":product};
  let stage="request";
  try {
    const params=new URL(retail.url(retail.request(row))).searchParams;
    const where="armRegionName eq '"+region+"'";
    const filter=(paired?"("+where+" or armRegionName eq 'Global')":where)+
      " and priceType eq 'Consumption' and serviceName eq '"+product+"' and productName eq '"+product+
      "' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if (params.get("$filter")!==filter || params.get("meterRegion")!==(paired?null:"'primary'") ||
      params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    const Items=page.Items.filter(r=>r.meterName===meter && r.skuName===apiSku &&
      r.serviceName===product && r.productName===product && r.type==="Consumption" &&
      (r.armRegionName===region || paired && r.armRegionName==="Global"));
    stage="selection";
    const quote=retail.read(row,JSON.stringify({...page,Items,Count:Items.length}));
    stage="pricing";
    if (check.blocked) throw Error();
    const result=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    if (quote.rate!==Number(rate) || quote.matchedMeter!==matchedMeter || (quote.priceUnits??1)!==priceUnits ||
        result.missing || result.total!==cents) throw Error();
  } catch {
    if (!check.blocked || stage!=="selection") failed.push(region+" / "+meter+" / "+unit+" / "+stage);
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def _specs():
    for sku in SKUS:
        for kind, unit, api_unit, seconds in (
            ("vCPU", "vCPU", "1 Hour", 450000),
            ("Memory", "GB", "1 GB Hour", 495000),
        ):
            yield (
                f"{sku} {kind} Duration",
                sku,
                api_unit,
                (
                    (sku, unit + "-second", seconds, 3600, 1),
                    (sku, unit + "-hour", seconds / 3600, 1, 1),
                ),
            )
    yield (
        WINDOWS,
        "Standard",
        "1 Second",
        (
            ("Standard Windows software", "licensed vCPU-second", 450000, 1, 1),
            ("Standard Windows software", "licensed vCPU-hour", 125, 1, 3600),
        ),
    )
    yield (
        SERVER,
        "Basic",
        "1/Month",
        (
            ("Arc after benefits", "server-day", 17, 31, 1),
            (
                "Arc after benefits (billable days divided by 31)",
                "server-month",
                1,
                1,
                1,
            ),
        ),
    )


def verify(places, prices, response):
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if page["Count"] != len(items) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete price response.")
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {
        r["code"]: places.get(r["name"]) for r in regions if r["cloud"] == "Public"
    }
    if public.get("eastus") != "us-east":
        raise ValueError("Missing East US price selector.")
    checks = []
    failures = []
    for meter, api_sku, api_unit, offers in _specs():
        product = ARC if meter == SERVER else ACI
        records = defaultdict(list)
        for item in items:
            if (
                item["meterName"] == meter
                and item["skuName"] == api_sku
                and item["serviceName"] == product
            ):
                records[item["armRegionName"]].append(item)
        published = prices[meter]
        if meter == SERVER and len(set(published.values())) != 1:
            raise ValueError("Update Manager prices vary by region.")
        verified = set()
        excluded = defaultdict(list)
        locations = public if product == ACI else {"Global": "us-east"}
        for region, key in locations.items():
            if key not in published:
                excluded["no table price"].append(region)
                continue
            # Standard Memory can also have a separate 1 GB Second ID.
            # The planner must select the matching hourly meter from the
            # complete response, not reinterpret a sibling price.
            local = [
                item for item in records[region] if item["unitOfMeasure"] == api_unit
            ]
            item = local[0] if len(local) == 1 else None
            blocked = None
            if not item:
                blocked = "ambiguous or missing regional record"
            elif not item["isPrimaryMeterRegion"]:
                if meter != WINDOWS:
                    blocked = "no primary"
                else:
                    (primary,) = records["Global"]
                    if primary["effectiveStartDate"] != item["effectiveStartDate"]:
                        blocked = "conflicting dates"
            if blocked:
                excluded[blocked].append(region)
            else:
                verified.add(region)
            # The website presents second prices as decimal approximations.
            # Restore the published hourly amount before comparing; never
            # round a per-second value for a bill.
            amount = published[key] * (3600 if "Hour" in api_unit else 1)
            if not blocked and abs(item["retailPrice"] - amount) > Decimal("1e-12"):
                failures.append(f"{region} / {meter} / price mismatch")
                continue
            for sku, unit, usage, price_units, multiplier in offers:
                rate = 0 if blocked else item["retailPrice"] * multiplier
                cents = (Decimal(str(usage)) * rate * 100 / price_units).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
                checks.append(
                    {
                        "region": region,
                        "product": product,
                        "meter": meter,
                        "apiSku": api_sku,
                        "sku": sku,
                        "unit": unit,
                        "usage": usage,
                        "priceUnits": price_units,
                        "rate": str(rate),
                        "cents": int(cents),
                        "paired": meter == WINDOWS,
                        "matchedMeter": item["meterId"] if item else None,
                        "blocked": blocked,
                    }
                )
        print(f"{meter} - {len(verified)} of {len(locations)} locations compared")
        for reason, skipped in excluded.items():
            print(
                f"  {reason} - {len(skipped)}"
                + (" / " + ", ".join(sorted(skipped)) if len(skipped) < 12 else "")
            )
        if ("eastus" if product == ACI else "Global") not in verified:
            failures.append(meter + " / missing required comparison")
    failures.extend(_node(CHECK, {"response": response, "checks": checks}))
    if failures:
        raise ValueError(
            "Mismatched offers - "
            + ", ".join(failures[:15])
            + f" ({len(failures)} failures)"
        )
    held = sum(bool(case["blocked"]) for case in checks)
    print(
        f"Verified {len(checks) - held} of {len(checks)} planner time offers and costs, "
        f"including all East US meters and Global Arc. {held} rejected."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read two published pricing pages and a single Microsoft Retail Prices response.",
    )
    cli.parse_args()
    try:
        locations, rates = _prices(
            load(PRICING + "container-instances/", "text/html"),
            load(PRICING + "azure-update-management-center/", "text/html"),
        )
        response = _api()
        verify(locations, rates, response)
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, TypeError, IndexError) as exc:
        raise SystemExit(
            "Unexpected pricing data. Check the page or API schema."
        ) from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
