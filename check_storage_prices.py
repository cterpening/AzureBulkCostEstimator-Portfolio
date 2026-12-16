"""Check consumption prices in memory against Microsoft tables. Run with --live.

Two deployment regions and Global exercise the exact primary selection,
unit conversions and free bands used in the planner. Prices are never saved.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text


def retail():
    params = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and ((serviceName eq 'Container Registry' and armRegionName eq 'Global') or "
            "((armRegionName eq 'Global' or armRegionName eq 'eastus' or armRegionName eq 'westeurope') and "
            "(productName eq 'Azure Database for PostgreSQL Flexible Server Backup Storage' or productName eq 'Tables' or productName eq 'Azure Elastic SAN')))",
        }
    )
    try:
        return json.loads(load(RETAIL + "?" + params, "application/json"))
    except HTTPError as error:
        raise SystemExit(
            f"HTTP {error.code}. Retry after {error.headers.get('Retry-After', 'a delay')}."
        ) from None


REGIONS = {"eastus": "us-east", "westeurope": "europe-west"}
CHECK = r"""const {page,regions}=JSON.parse(require("fs").readFileSync(0));
const r=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const data=[];
for(const rule of r.rules.filter(t=>["Container Registry","Table Storage","Elastic SAN"].includes(t.service)||t.service==="PostgreSQL Flexible Server"&&t.unit==="GB-month of backup")) {
 for(const region of rule.global===true?["Global"]:regions) {
 const row={id:"row",name:"Example",service:rule.service,unit:rule.unit,region,sku:rule.sku,quantity:1,usage:rule.thresholds?20000:3000,included:0,...(rule.thresholds?{scope:"Tasks"}:{})};
 const m=page.Items.filter(x=>x.productName===rule.product && x.meterName===rule.meter &&
   (x.armRegionName===region||rule.regionalPair && x.armRegionName==="Global") &&
   (rule.sharedSku? x.armRegionName===region && x.skuName===rule.apiSku || x.skuName===rule.sharedSku && x.isPrimaryMeterRegion :x.skuName===rule.apiSku));
 const out={region,sku:row.sku,unit:row.unit};
 try {
    const q=r.read(row,JSON.stringify({...page,Items:m,Count:m.length}));
    out.primary=q.primaryRegion||"direct";
    out.cents=model.calculate({name:"Example",budget:null,rows:[{...row,...q}]}).total;
 }catch(e){out.error=e.message;out.primary=m.map(x=>[x.armRegionName,x.skuName,x.meterId.slice(0,5),x.effectiveStartDate.slice(0,10)]);}
 data.push(out);
 }
}
console.log(JSON.stringify(data));"""


def rows(html):
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)
        if cells:
            yield _text(cells[0]), cells


def registry():
    html = load(PRICING + "container-registry/", "text/html")
    amounts = {}
    for name, cells in rows(html):
        if name == "Price per day":
            for tier, cell in zip(
                ("Basic", "Standard", "Premium"), cells[1:], strict=True
            ):
                amounts[tier] = _amount(cell)["us-east"] * 3000
        elif name == "Geo Replication":
            amounts["Premium geo-replication"] = _amount(cells[-1])["us-east"] * 3000
        elif name == "Basic, Standard, Premium":
            label = _text(cells[1])
            if "/day" in label:
                amounts["Excess registry storage"] = _amount(cells[1])["us-east"] * 3000
            elif "second of task running" in label:
                # Microsoft publishes the CPU-second rate, while the API
                # reports the zero band. Eligibility needs confirmation.
                amounts["Shared build tasks"] = _amount(cells[1])["us-east"] * (
                    20000 - 6000
                )
    if len(amounts) != 6 or not re.search(
        r"Included storage \(GB\) 10 100 500", _text(html)
    ):
        raise ValueError("Check registry units and storage allowances.")
    return {(sku, "Global"): v for sku, v in amounts.items()}


def tables():
    html = load(PRICING + "storage/tables/", "text/html")
    copies = ["LRS", "GRS", "RA-GRS", "ZRS", "GZRS", "RA-GZRS"]
    if _text(html).count(
        "Storage Capacity " + " ".join(copies)
    ) != 2 or "Operations " + " ".join(copies) not in _text(html):
        raise ValueError("Check redundancy headings.")
    (paragraph,) = [
        p
        for p in re.findall(r"<p\b[^>]*>(.*?)</p>", html, re.DOTALL)
        if "per 10,000 transactions for tables" in _text(p)
    ]
    flat = _amount(paragraph)
    capacities = []
    ops = {}
    for name, cells in rows(html):
        if name == "Storage in GB/month":
            capacities.append([_amount(c) for c in cells[1:]])
        elif name.startswith("10K "):
            op = name.removeprefix("10K ").removesuffix(" Operations").lower()
            ops[op] = [_amount(c) for c in cells[1:]]
    if len(capacities) != 2 or set(ops) != {
        "list",
        "read",
        "scan",
        "write",
        "batch write",
        "delete",
    }:
        raise ValueError("Check Table Storage operations.")
    result = {}
    for i, copy in enumerate(copies):
        for n, label in enumerate(["Standard ", "Account Encrypted "]):
            for region, place in REGIONS.items():
                result[label + copy, region] = capacities[n][i][place] * 3000
                for op, rates in ops.items():
                    if copy == "RA-GZRS" and op.endswith("write"):
                        continue
                    result[label + copy + " " + op, region] = (rates[i] if n else flat)[
                        place
                    ] * 3000
    return result


def provisioning():
    html = load(PRICING + "elastic-san/", "text/html")
    san = {}
    for name, cells in rows(html):
        if name not in {"Premium Base Unit", "Premium Capacity Scale Unit"}:
            continue
        sku = (
            "Premium base unit, "
            if name == "Premium Base Unit"
            else "Premium capacity only, "
        ) + _text(cells[1])
        prices = [_amount(c) for c in cells if "data-amount" in c]
        for region, place in REGIONS.items():
            if prices[1][place] * 1024 != prices[0][place]:
                raise ValueError("Check Elastic SAN TiB and GiB prices.")
            san[sku, region] = prices[1][place] * 3000
    if len(san) != 8:
        raise ValueError("Check Elastic SAN regions.")
    html = load(PRICING + "postgresql/flexible-server/", "text/html")
    (backup,) = [
        _amount(cells[1])
        for name, cells in rows(html)
        if name == "GiB/month" and "GRS requires twice" in _text(cells[-1])
    ]
    for region, place in REGIONS.items():
        # Compare the numeric price only. Do not convert a customer's
        # GiB reading to the API's native GB usage without their evidence.
        san["Excess backup storage (LRS)", region] = backup[place] * 3000
    return san


def verify():
    expected = registry() | tables() | provisioning()
    page = retail()
    # Keep conflicting capacity offers off the list even though other
    # operations under this SKU are independently verifiable.
    for region in REGIONS:
        key = ("Account Encrypted RA-GRS", region)
        published = expected.pop(key)
        (item,) = [
            i
            for i in page["Items"]
            if i["armRegionName"] == region
            and i["productName"] == "Tables"
            and i["skuName"] == key[0]
            and i["meterName"] == "RA-GRS Data Stored"
            and i["isPrimaryMeterRegion"]
        ]
        if Decimal(str(item["retailPrice"])) * 3000 == published:
            raise ValueError(
                "Reassess RA-GRS account-key capacity. Prices have converged."
            )
    if page["NextPageLink"] or page["Count"] != len(page["Items"]):
        raise ValueError("Unexpected pagination.")
    actual = _node(CHECK, {"page": page, "regions": list(REGIONS)})
    failures = []
    for row in actual:
        key = row["sku"], row["region"]
        cost = int(
            (expected.pop(key) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        )
        if cost != row.get("cents"):
            failures.append(key)
    if expected or failures:
        raise ValueError("Check regional prices for " + str(list(expected) + failures))
    print(
        "Verified",
        len(actual),
        "offer/location pairs with independent rounding and",
        sum(r["primary"] != "direct" for r in actual),
        "regional pairs.",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    verify()
