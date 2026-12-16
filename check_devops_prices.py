"""Verify Global Azure DevOps consumption offers against Microsoft in memory.

Use python check_devops_prices.py --live with Node installed. No inventory
or local price files are needed.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from html import unescape
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _text

URL = PRICING + "devops/"
SERVICE = "Azure DevOps"
PIPELINES = "Azure Pipelines"


def _api():
    query = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "meterRegion": "'primary'",
            "$filter": "priceType eq 'Consumption' and (serviceName eq 'Azure DevOps' or (serviceName eq 'GitHub' and (productName eq 'GitHub Advanced Security' or productName eq 'GitHub Copilot for AzDO')))",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


RUNNERS = (
    "Linux 8-core",
    "Linux 16-core",
    "Windows 8-core",
    "Windows 16-core",
    "macOS Standard",
    "macOS XL",
)
BANDS = ("2 - 10", "10 - 100", "100 - 1,000", "1,000+")


def _published(page):
    prices = {}

    def add(key, data):
        if isinstance(data, dict):
            regional = data["regional"]
            if "us-east" not in regional or len(set(regional.values())) != 1:
                raise ValueError("Check the Global rate for " + key)
            data = regional["us-east"]
        if not data.is_finite() or data <= 0 or prices.setdefault(key, data) != data:
            raise ValueError("Check duplicate or invalid published prices for " + key)

    for m in re.finditer(
        r"""<span\b[^>]*data-amount='([^']+)'[^>]*>""", page, re.DOTALL
    ):
        before = page[m.start() - 200 : m.start()]
        label = _text(before)
        unit = _text(page[m.end() : m.end() + 110])
        data = json.loads(unescape(m[1]), parse_float=Decimal, parse_int=Decimal)
        if "per user per month" in unit:
            if label.endswith("First 5 users free, then"):
                add("basic", data)
            elif "test-plan.svg" in before:
                add("tests", data)
        if "per extra Microsoft-hosted CI/CD parallel job" in unit:
            add("Microsoft-hosted", data)
        if "per extra self-hosted CI/CD parallel job" in unit:
            add("Self-hosted", data)
        if "/min" in unit:
            for size in RUNNERS:
                if label.rstrip(" -–").endswith("-" + size.replace("macOS", "Mac OS")):
                    add(size, data)
        if "per GiB" in unit:
            for band in BANDS:
                if label.endswith(band + " GiB ="):
                    if band == BANDS[0] and "0 - 2 GiB = Free" not in label:
                        raise ValueError("Check Artifacts grant.")
                    add(band, data)
        if "per committer per month" in unit:
            for product in ("Code Security", "Secret Protection"):
                if label.endswith(product + ":"):
                    add(product, data)
        if label.endswith("GitHub AI Credits for Azure DevOps (") and "/credit" in unit:
            if "GitHub Copilot code review" in label:
                add("review", data)
            elif "Copilot Autofix" in label:
                add("autofix", data)
    expected = {
        "basic",
        "tests",
        "Microsoft-hosted",
        "Self-hosted",
        "review",
        "autofix",
        "Code Security",
        "Secret Protection",
        *BANDS,
        *RUNNERS,
    }
    if prices.keys() != expected:
        raise ValueError(
            "Unexpected DevOps pricing page: " + str(expected ^ prices.keys())
        )
    return prices


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {checks,response}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response),failures=[];
for(const {service,sku,unit,usage,apiService,product,apiSku,meter,expected,priceUnits,cost,bands} of checks){
  const row={id:"sample",name:"Example",service,sku,unit,region:"Global",quantity:1,usage,included:0};
  if(bands) row.scope="One organization";
  try {
    const url=new URL(retail.url(retail.request(row))), p=url.searchParams;
    const filter="armRegionName eq 'Global' and priceType eq 'Consumption' and serviceName eq '"+apiService+
      "' and productName eq '"+product+"' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if(url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" || p.size!==4 ||
       p.get("$filter")!==filter || p.get("currencyCode")!=="'USD'" ||
       p.get("api-version")!=="2023-01-01-preview" || p.get("meterRegion")!=="'primary'") throw Error("Unexpected request");
    const Items=page.Items.filter(i=>i.serviceName===apiService && i.armRegionName==="Global" &&
      i.productName===product && i.skuName===apiSku && i.meterName===meter).reverse();
    const quote=retail.read(row,JSON.stringify({...page,Count:Items.length,Items}));
    if(quote.rate!==Number(expected) || quote.priceUnits!==priceUnits || quote.source!=="lookup" ||
       quote.matchedMeter!==Items[0].meterId || quote.bands!==bands) throw Error("Unexpected price or units");
    const result=model.calculate({name:"Sample",budget:null,rows:[{...row,...quote}]});
    if(result.total!==cost || result.missing) throw Error("Unexpected cost");
  } catch(e) { failures.push(sku+" / "+e.message); }
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(prices, response):
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if page["NextPageLink"] or page["Count"] != len(page["Items"]):
        raise ValueError("Incomplete retail response.")
    credit_meters = {
        i["meterId"]
        for i in page["Items"]
        if i["meterName"] == "AI Credit for AzDO GAC"
    }
    if len(credit_meters) != 2:
        raise ValueError("Verify the two Azure DevOps AI credit product identities.")
    checks = []

    def offer(
        service,
        sku,
        unit,
        product,
        api_sku,
        meter,
        api_unit,
        key,
        usage,
        *,
        daily=False,
        api_service=SERVICE,
    ):
        records = sorted(
            (
                i
                for i in page["Items"]
                if i["serviceName"] == api_service
                and i["productName"] == product
                and i["skuName"] == api_sku
                and i["meterName"] == meter
            ),
            key=lambda i: i["tierMinimumUnits"],
        )
        tiers = key == "artifacts"
        starts = [0, 8, 98, 998] if tiers else [0]
        rates = [prices[b] for b in BANDS] if tiers else [prices[key]]
        if len(records) != len(starts):
            raise ValueError("Unexpected meter count for " + sku)
        for i, start, rate in zip(records, starts, rates, strict=True):
            if (
                i["armRegionName"] != "Global"
                or not i["isPrimaryMeterRegion"]
                or i["unitOfMeasure"] != api_unit
                or i["tierMinimumUnits"] != start
                or i["retailPrice"] != rate
                or i["unitPrice"] != rate
            ):
                raise ValueError("Unexpected units or price for " + sku)
        check = {
            "service": service,
            "sku": sku,
            "unit": unit,
            "apiService": api_service,
            "product": product,
            "apiSku": api_sku,
            "meter": meter,
            "usage": usage,
            "expected": str(rates[0]),
        }
        cost = rates[0] * usage
        if tiers:
            check.update(
                expected="0",
                bands=" | ".join(
                    f"{start + 2}={rate.normalize():f}"
                    for start, rate in zip(starts, rates, strict=True)
                ),
            )
            cost = sum(
                count * price
                for count, price in zip((8, 90, 900, 7), rates, strict=True)
            )
        if daily:
            check.update(priceUnits=31)
            cost /= 31
        check.update(
            cost=int((cost * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        )
        checks.append(check)

    for daily in (False, True):
        suffix = " (daily)" if daily else ""
        period = "-day" if daily else "-month"
        usage = 17 if daily else 5
        offer(
            SERVICE,
            "Basic after entitlements and 5 free seats" + suffix,
            "user" + period,
            "Azure Repos and Boards (Basic)",
            "Basic",
            "Basic User",
            "1/Month",
            "basic",
            usage,
            daily=daily,
        )
        offer(
            "Test Plans",
            "Basic + Test Plans after trial and entitlements" + suffix,
            "user" + period,
            "Azure Test Plans",
            "Standard",
            "Standard User",
            "1/Month",
            "tests",
            usage,
            daily=daily,
        )
        for host in ("Microsoft-hosted", "Self-hosted"):
            offer(
                PIPELINES,
                host + " paid parallel job after grants" + suffix,
                "job" + period,
                PIPELINES,
                host + " CI/CD",
                host + " CI/CD Concurrent Job",
                "1/Month",
                host,
                usage,
                daily=daily,
            )
    for size in RUNNERS:
        offer(
            PIPELINES,
            "GitHub-hosted " + size,
            "agent-minute",
            PIPELINES,
            size,
            size + " Job",
            "1/Minute",
            size,
            513,
        )
    offer(
        SERVICE,
        "Artifacts storage (constant 31 days)",
        "GiB-month",
        "Azure Artifacts",
        "Standard",
        "Standard Data Stored",
        "1 GB/Month",
        "artifacts",
        1007,
    )
    offer(
        SERVICE,
        "Copilot code review (AzDO)",
        "GitHub AI credit",
        "GitHub Copilot for AzDO",
        "AI Credit for AzDO",
        "AI Credit for AzDO GAC",
        "1",
        "review",
        523,
        api_service="GitHub",
    )
    offer(
        SERVICE,
        "Copilot Autofix (AzDO Code Security)",
        "GitHub AI credit",
        "GitHub Advanced Security",
        "AI Credit for AzDO",
        "AI Credit for AzDO GAC",
        "1",
        "autofix",
        127,
        api_service="GitHub",
    )

    for name, api_sku in [
        ("Code Security", "Code Scanning for AzDO"),
        ("Secret Protection", "Secret Scanning for AzDO"),
    ]:
        offer(
            SERVICE,
            name + " (AzDO active committers)",
            name + " committer-month",
            "GitHub Advanced Security",
            api_sku,
            api_sku + " Committer",
            "1/Month",
            name,
            11,
            api_service="GitHub",
        )
    failures = _node(CHECK, {"checks": checks, "response": response})
    if failures:
        raise ValueError("DevOps lookup or calculation failed: " + str(failures))
    print(
        f"Verified {len(checks)} Global DevOps offers against the Microsoft rate card."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", required=True, help="Use public Microsoft prices"
    )
    parser.parse_args()
    try:
        verify(_published(load(URL, "text/html")), _api())
    except HTTPError as e:
        retry = e.headers.get("Retry-After")
        raise SystemExit(
            f"HTTP {e.code}. Retry after {retry}." if retry else f"HTTP {e.code}."
        ) from e
