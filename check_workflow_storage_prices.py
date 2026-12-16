"""Reconcile Logic Apps Standard Azure Storage selectors against public Microsoft data.

Run python check_workflow_storage_prices.py --live. Public rates stay in memory.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_storage_prices import REGIONS, rows, tables
from check_time_meters import PRICING, _amount, _text


def _api():
    params = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and serviceName eq 'Storage' and "
            "(armRegionName eq 'Global' or armRegionName eq 'eastus' or armRegionName eq 'westeurope') and "
            "(productName eq 'Queues v2' or productName eq 'Tables' or "
            "((productName eq 'General Block Blob v2' or productName eq 'Blob Storage') and contains(skuName,'Hot')) or productName eq 'Files')",
        }
    )
    return load(RETAIL + "?" + params, "application/json")


CHECK = r"""
const {response,regions}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response),retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const results=[];
for (const rule of retail.options("Logic Apps").filter(r=>r.apiService==="Storage")) {
  for (const region of regions) {
    const {service,sku,unit,product,apiSku,meter,primaryProduct,sharedSku}=rule;
    const row={id:"bill",name:"Plan",service,sku,unit,region,quantity:1,included:0,
      usage:rule.thresholds?512100:3000,...(rule.thresholds?{scope:"Meter"}:{})};
    const Items=page.Items.filter(i=>i.serviceName==="Storage" &&
      (i.productName===product || i.productName===primaryProduct?.name) && i.meterName===meter &&
      (i.armRegionName===region || rule.regionalPair && i.armRegionName==="Global") &&
      (sharedSku ? i.skuName===apiSku && i.armRegionName===region || i.skuName===sharedSku && i.isPrimaryMeterRegion : i.skuName===apiSku));
    const result={sku,region,unit};
    try{
      const request=retail.request(row), url=new URL(retail.url(request));
      const f=url.searchParams.get("$filter");
      for(const [name,value] of Object.entries({priceType:"Consumption",armRegionName:region,
         serviceName:"Storage",productName:product,skuName:apiSku,meterName:meter})){
        if(!f.includes(name+" eq '"+value+"'")) throw Error("Check lookup filter for "+name);
      }
      if(primaryProduct && !f.includes("productName eq '"+primaryProduct.name+"'")) throw Error("Missing primary product");
      if(sharedSku && !f.includes("skuName eq '"+sharedSku+"'")) throw Error("Missing shared SKU");
      const data={...page,Items:Items.reverse(),Count:Items.length};
      const quote=retail.read(row,JSON.stringify(data));
      const selected=Items.filter(i=>i.isPrimaryMeterRegion && i.meterId===quote.matchedMeter).sort((a,b)=>a.tierMinimumUnits-b.tierMinimumUnits);
      const primary=selected[0];
      if(!primary || primary.unitOfMeasure!==(unit==="10K storage operations"?"10K":"1 GB/Month")) throw Error("Wrong API unit");
      result.levels=selected.map(i=>[i.tierMinimumUnits,i.retailPrice]);
      result.cents=model.calculate({name:"Test",budget:null,rows:[{...row,...quote}]}).total;
    }catch(e){result.error=e.message;}
    results.push(result);
  }
}
process.stdout.write(JSON.stringify(results));
"""


def blob_prices(html):
    """Hot flat-namespace GPv2 pricing. Return per-GB bands and 10K transaction rates."""
    cells_by_meter = {}
    headings = (
        "First 50 terabyte (TB)/month",
        "Next 450 TB/month",
        "Over 500 TB/month",
    )
    for copy, table in re.findall(
        r'<div class="storage-table ([\w-]+) flat">\s*<div[^>]*>\s*<table\b[^>]*>(.*?)</table>',
        html,
        re.DOTALL,
    ):
        copy = copy.upper().replace("_", "-")
        label = _text(table)
        if label.startswith(
            "Data storage prices pay-as-you-go Premium Turbo Hot Cool Cold Archive"
        ):
            index = 2
        elif label.startswith(
            "Operations and data transfer Premium Hot Cool Cold Archive"
        ):
            index = 1
        else:
            continue
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.DOTALL):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)
            if not cells:
                continue
            (name,) = re.findall(r"<th\b[^>]*>(.*?)</th>", tr, re.DOTALL)
            title = _text(name)
            if index == 2:
                if title not in headings or "per GB" not in _text(cells[index]):
                    raise ValueError("Check Hot GPv2 capacity bands.")
                op = headings.index(title)
            elif title.startswith("Read operations (per 10,000)"):
                op = "read"
            elif title.startswith("Write operations (per 10,000)"):
                op = "write"
            else:
                continue
            rates = _amount(cells[index])
            for region, place in REGIONS.items():
                rate = rates[place]
                if cells_by_meter.setdefault((copy, region, op), rate) != rate:
                    raise ValueError("Conflicting Hot GPv2 prices.")
    return cells_by_meter


def _published():
    amounts = {}

    def add(sku, rates):
        for region, place in REGIONS.items():
            if (sku, region) in amounts:
                raise ValueError("Duplicate rate for " + sku)
            amounts[sku, region] = [rates[place]]

    for (sku, region), cost in tables().items():
        if sku.startswith("Standard "):
            amounts["Workflow tables " + sku, region] = [cost / 3000]

    queue = load(PRICING + "storage/queues/", "text/html")
    copies = ["LRS", "ZRS", "GRS", "RA-GRS", "GZRS", "RA-GZRS"]
    if "General Purpose v2" not in _text(queue):
        raise ValueError("Check GPv2 queue pricing.")
    for t in re.findall(r"<table\b[^>]*>(.*?)</table>", queue, re.DOTALL):
        if not _text(t).startswith(" ".join(copies)):
            continue
        for label, cells in rows(t):
            if len(cells) == 6 and "per GB" in label:
                suffix = ""
            elif label.startswith("Queue Class ") and "(in 10,000)" in label:
                suffix = label[5:13]
                cells = cells[1:]
            else:
                continue
            for copy, cell in zip(copies, cells, strict=True):
                if _text(cell) != "N/A":
                    add("Workflow queues GPv2 " + copy + suffix, _amount(cell))

    file_html = load(PRICING + "storage/files/", "text/html")
    (hdd,) = [
        t
        for t in re.findall(r"<table\b[^>]*>(.*?)</table>", file_html, re.DOTALL)
        if _text(t).startswith("HDD Transaction optimized Hot Cool")
    ]
    for copy, tr in re.findall(
        r'<tr class="storage-table-row (lrs|grs)">(.*?)</tr>', hdd, re.DOTALL
    ):
        label = _text(tr)
        if label.startswith("Used storage "):
            suffix = ""
        elif re.match(r"(Read|Write|List) transactions \(per 10,000\)", label):
            suffix = " " + label.split()[0].lower()
        else:
            continue
        cell = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)[0]
        add(
            "Workflow files transaction optimized " + copy.upper() + suffix,
            _amount(cell),
        )

    blob = blob_prices(load(PRICING + "storage/blobs/", "text/html"))
    for copy in copies:
        sku = "Workflow blobs GPv2 Hot " + copy
        for region in REGIONS:
            amounts[sku, region] = [blob[copy, region, i] for i in range(3)]
            if copy in ("LRS", "ZRS"):
                amounts[sku + " read", region] = [blob[copy, region, "read"]]
            if not copy.startswith("RA-"):
                amounts[sku + " write", region] = [blob[copy, region, "write"]]
    return amounts


def verify(prices, response):
    page = json.loads(response, parse_float=Decimal)
    if page["NextPageLink"] or page["Count"] != len(page["Items"]):
        raise ValueError("Incomplete workflow storage page.")
    answers = _node(CHECK, {"response": response, "regions": list(REGIONS)})
    failures = []
    seen = set()
    for result in answers:
        sku = result["sku"]
        key = sku, result["region"]
        if key in seen or key not in prices:
            raise ValueError("Unexpected or duplicate offer for " + sku)
        seen.add(key)
        if "error" in result:
            failures.append((*key, result["error"]))
            continue
        levels = result["levels"]
        expected = prices[key]
        tiered = len(expected) > 1
        starts = [0, 51200, 512000] if tiered else [0]
        if [s for s, _ in levels] != starts:
            failures.append((*key, "Check thresholds."))
            continue
        actual = [Decimal(str(rate)) for _, rate in levels]
        if (
            sku.startswith("Workflow files ")
            and result["unit"] == "GB-month of workflow storage"
        ):
            # The Files table publishes the equivalent hourly rate at 28
            # places. Reproduce its 730-hour display from the native monthly
            # meter. Never multiply billed GB-months by a number of hours.
            hourly = expected[0]
            if (actual[0] / 730).quantize(hourly) != hourly:
                failures.append((*key, "Check Files capacity."))
                continue
        elif actual != expected:
            failures.append((*key, "Rate-card mismatch."))
            continue
        units = [51200, 460800, 100] if tiered else [3000]
        total = sum(q * price for q, price in zip(units, actual, strict=True))
        if (
            int((total * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
            != result["cents"]
        ):
            failures.append((*key, "Check total."))
    if seen != prices.keys() or not seen:
        raise ValueError("Missing offers " + str(prices.keys() - seen))
    if failures:
        raise ValueError("Check workflow storage: " + str(failures))
    print(
        f"Verified {len(seen)} Logic Apps Standard storage offers across {len(REGIONS)} regions. No rates saved."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Query Microsoft public prices.",
    )
    cli.parse_args()
    try:
        verify(_published(), _api())
    except HTTPError as error:
        raise SystemExit(
            f"HTTP {error.code}. Retry after {error.headers.get('Retry-After', 'a delay')}."
        ) from None
