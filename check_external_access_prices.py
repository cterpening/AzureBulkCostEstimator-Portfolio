"""Reconcile external Virtual Desktop user and Azure Local guest access meters.

Run python check_external_access_prices.py --live. No inventories or cached rates.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text

AVD = "Virtual Desktop"
LOCAL = "Azure Local"


def _api():
    params = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and ((serviceName eq 'Windows Virtual Desktop' and productName eq 'Azure Virtual Desktop') or "
            "(serviceName eq 'Virtual Machines Licenses' and productName eq 'Windows Server for Azure Local'))",
        }
    )
    return load(RETAIL + "?" + params, "application/json")


OFFERS = {
    "App Hosting": (
        "External users, apps only",
        "external user-month",
        "App Hosting App Users",
        "1/Month",
    ),
    "Desktop & App Hosting": (
        "External users, desktops + apps",
        "external user-month",
        "Desktop & App Hosting Desktop and App Users",
        "1/Month",
    ),
    "AVD for Azure Stack HCI": (
        "Azure Local AVD service fee",
        "active vCPU-hour on Azure Local",
        "AVD for Azure Stack HCI Service Fee/vCPU",
        "1/Hour",
    ),
}

CHECK = r"""
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const page=JSON.parse(response), failures=[];
for (const c of checks) {
  const {service,sku,unit,region,quantity,usage,apiService,product,apiSku,meter,expected,cost,primary}=c;
  const row={id:"Example",name:"Example",service,sku,unit,region,quantity,usage,included:0};
  const local="armRegionName eq '"+region+"'";
  const paired=service==="Virtual Desktop";
  const location=paired && region!=="eastus"?"("+local+" or armRegionName eq 'eastus')":local;
  const filter=location+" and priceType eq 'Consumption' and serviceName eq '"+apiService+
    "' and productName eq '"+product+"' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
  let stage="request";
  try {
    const url=new URL(retail.url(retail.request(row))),p=url.searchParams;
    stage="filter";
    if(p.get("$filter")!==filter || p.get("currencyCode")!=="'USD'" ||
      p.get("api-version")!=="2023-01-01-preview" || p.get("meterRegion")!==(paired?null:"'primary'")) throw Error();
    const Items=page.Items.filter(i=>i.serviceName===apiService && i.productName===product && i.skuName===apiSku &&
      i.meterName===meter && (i.armRegionName===region || paired && i.armRegionName==="eastus"));
    stage="selection";
    const quote=retail.read(row,JSON.stringify({...page,Count:Items.length,Items}));
    stage="evidence";
    const item=Items.find(i=>i.armRegionName===region);
    if(expected===null || quote.rate!==Number(expected) || quote.matchedMeter!==item.meterId ||
       quote.primaryRegion!==(primary||undefined) || quote.source!=="lookup") throw Error();
    stage="cost";
    const result=model.calculate({name:"Sample",budget:null,rows:[{...row,...quote}]});
    if(result.total!==cost || result.missing) throw Error();
  }catch(e) {
    if(expected!==null || stage!=="request") failures.push([sku,region,stage,e.message].join(" / "));
  }
}
process.stdout.write(JSON.stringify(failures));
"""


def _published():
    html = load(PRICING + "virtual-desktop/", "text/html")
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {
        _text(name): code
        for code, name in re.findall(
            r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
        )
    }
    registry = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    regions = {
        r["code"]: places.get(r["name"]) for r in registry if r["cloud"] == "Public"
    }
    if (
        regions.get("eastus") != "us-east"
        or regions.get("chilecentral") != "chile-central"
    ):
        raise ValueError("Check the region selector.")
    prices = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        label = _text(tr)
        if label.startswith("Per user access pricing for external users"):
            if "monthly per user fee" not in label or not label.endswith(
                "Desktops + apps $- Apps $-"
            ):
                raise ValueError("Missing external user price tiers.")
            desktop, apps = re.findall(r"""data-amount='([^']+)'""", tr)
            prices["Desktop & App Hosting"] = json.loads(
                desktop, parse_float=Decimal, parse_int=Decimal
            )["regional"]
            prices["App Hosting"] = json.loads(
                apps, parse_float=Decimal, parse_int=Decimal
            )["regional"]
        if label.startswith("Azure Virtual Desktop Service Fee") and label.endswith(
            "/virtual core/hour"
        ):
            prices["AVD for Azure Stack HCI"] = _amount(tr)
    if not set(prices) == set(OFFERS):
        raise ValueError("Incomplete Virtual Desktop pricing table.")
    local = load(PRICING + "azure-local/", "text/html")
    (guest,) = [
        _text(t)
        for t in re.findall(r"<tr\b[^>]*>(.*?)</tr>", local, re.DOTALL)
        if _text(t).startswith("Windows Server subscription (for guests)")
    ]
    if "/physical core/month" not in guest:
        raise ValueError("Revisit the guest subscription's physical-core quote basis.")
    return regions, prices


def verify(published, response):
    regions, prices = published
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if page["NextPageLink"] or page["Count"] != len(page["Items"]):
        raise ValueError("Incomplete access pricing response.")
    # A VM-size SKU cannot establish the rate per physical host core.
    # Revisit the guide if Microsoft publishes a different paid basis.
    guests = [
        x
        for x in page["Items"]
        if x["productName"] == "Windows Server for Azure Local" and x["retailPrice"] > 0
    ]
    if not guests or not all(
        re.fullmatch(r"[1-9][0-9]* vCPU VM", x["skuName"])
        and x["unitOfMeasure"] == "1/Day"
        for x in guests
    ):
        raise ValueError(
            "Revisit the current Windows Server for Azure Local subscription meters."
        )
    checks = []
    for api_sku, (sku, unit, meter, api_unit) in OFFERS.items():
        records = [
            i
            for i in page["Items"]
            if i["productName"] == "Azure Virtual Desktop" and i["skuName"] == api_sku
        ]
        quantity, usage = (23, 1) if unit == "external user-month" else (16, 40)
        for region, place in regions.items():
            primary = None
            rate = None
            location = [i for i in records if i["armRegionName"] == region]
            target = [i for i in location if i["meterName"] == meter]
            if target and place:
                (item,) = target
                rate = prices[api_sku][place]
                if (
                    rate <= 0
                    or item["unitOfMeasure"] != api_unit
                    or item["unitPrice"] != rate
                    or item["retailPrice"] != rate
                ):
                    raise ValueError(
                        "Unexpected price or unit for " + sku + " in " + region
                    )
                # Some rows have an identically priced generic User meter
                # under the same SKU. Never combine it with the specific tier.
                if unit == "external user-month":
                    (alternate,) = [
                        i for i in location if i["meterName"] == api_sku + " User"
                    ]
                    if any(
                        alternate[k] != item[k]
                        for k in (
                            "skuId",
                            "unitPrice",
                            "retailPrice",
                            "tierMinimumUnits",
                            "unitOfMeasure",
                            "effectiveStartDate",
                            "isPrimaryMeterRegion",
                        )
                    ):
                        raise ValueError("Conflicting access meters in " + region)
                if not item["isPrimaryMeterRegion"]:
                    (base,) = [
                        i
                        for i in records
                        if i["meterName"] == meter and i["armRegionName"] == "eastus"
                    ]
                    primary = "eastus"
                    if base["effectiveStartDate"] != item["effectiveStartDate"]:
                        rate = None
            checks.append(
                {
                    "service": AVD,
                    "sku": sku,
                    "unit": unit,
                    "region": region,
                    "quantity": quantity,
                    "usage": usage,
                    "apiService": "Windows Virtual Desktop",
                    "product": "Azure Virtual Desktop",
                    "apiSku": api_sku,
                    "meter": meter,
                    "primary": primary,
                    "expected": str(rate) if rate else None,
                    "cost": int(
                        (rate * quantity * usage * 100).quantize(
                            Decimal(1), rounding=ROUND_HALF_UP
                        )
                    )
                    if rate
                    else None,
                }
            )
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Check billing scope: " + str(failures[:5]))
    active = sum(c["expected"] is not None for c in checks)
    print(
        f"Verified {active} access offers and held {len(checks) - active} unverified combinations. Windows guest subscription requires a physical-core quote. No rates saved."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Use Microsoft public prices.",
    )
    cli.parse_args()
    try:
        verify(_published(), _api())
    except HTTPError as e:
        raise SystemExit(
            f"HTTP {e.code}. Retry after {e.headers.get('Retry-After', 'a delay')}."
        ) from None
