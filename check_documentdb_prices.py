"""Verify DocumentDB price equivalents for PAYG compute and storage.

Run python check_documentdb_prices.py --live. Reads one Microsoft pricing page
and one primary consumption page in memory. Never writes rates or user data.
A per-node price match does not establish the meter shown on a particular bill.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/documentdb/"
# https://learn.microsoft.com/en-us/azure/documentdb/compute-storage
# https://learn.microsoft.com/en-us/azure/documentdb/limitations
# M10, M20 and M25 are burstable, single-shard tiers. Never multiply a whole
# burstable node price by its vCore count. M300 exceeds the documented M200
# limit. Variable autoscale pricing needs independent evidence of consumption.
STANDARD = "Coordinator Node 1 vCore"
STORAGE = "General Purpose Storage"
ARM = {
    STANDARD: "Azure_Cosmos_DB_for_MongoDB_Coordinator_Node_1vCore",
    STORAGE: "Azure_Cosmos_DB_for_MongoDB_General_Purpose_Storage",
    "B1MS": "B1MS",
    "Burstable 2 vCore": "2 vCore - burstable",
    "B2MS": "B2MS",
}
# Tier -> (vCores, GiB RAM, API SKU). The published per-node price is the
# reference, independent of the API label and of the planner's own mappings.
TIERS = {
    "M10": (1, 2, "B1MS"),
    "M20": (2, 4, "Burstable 2 vCore"),
    "M25": (2, 8, "B2MS"),
    "M30": (2, 8, STANDARD),
    "M40": (4, 16, STANDARD),
    "M50": (8, 32, STANDARD),
    "M60": (16, 64, STANDARD),
    "M80": (32, 128, STANDARD),
    "M200": (64, 256, STANDARD),
}
SIZES = {32, 64, 128, 256, 512, 1024, 2048, 4095, 8192, 16384, 32767}
# Some alternatives agree in one region and conflict in another.
DECOYS = {
    "Burstable 1 vCore": "M10",
    "B2S": "M20",
    "Coordinator Node 2 vCore": "M30",
    "Worker Node 1 vCore": "M30",
}


def _retail():
    names = " or ".join(f"skuName eq '{name}'" for name in (*ARM, *DECOYS))
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": "priceType eq 'Consumption' and serviceName eq 'Azure Cosmos DB' "
            f"and productName eq 'Azure DocumentDB' and ({names})",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _published(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for code, label in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(label)
        if name in places or code in places.values():
            raise ValueError("Ambiguous pricing location.")
        places[name] = code
    tiers, sizes = {}, {}
    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.DOTALL):
        labels = [
            _text(c) for c in re.findall(r"<th\b[^>]*>(.*?)</th>", table, re.DOTALL)
        ]
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.DOTALL):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
            if not cells:
                continue
            label = _text(cells[0])
            if label in TIERS:
                cores, ram, _ = TIERS[label]
                if (
                    label in tiers
                    or labels[:4]
                    != [
                        "Cluster Tier",
                        "vCores per Node",
                        "Memory in GiBs per Node",
                        "Price per Node",
                    ]
                    or _text(cells[1]) not in (str(cores), f"{cores} (Burstable)")
                    or _text(cells[2]) != str(ram)
                    or 'data-hour-format="{0}/hour"' not in cells[3]
                ):
                    raise ValueError("Check the published tier and unit for " + label)
                tiers[label] = _amount(cells[3])
            elif re.fullmatch(r"[\d,]+ GiB", label) and len(cells) == 2:
                gib = int(label.split()[0].replace(",", ""))
                if gib in sizes or "/month" not in _text(cells[1]):
                    raise ValueError("Check the General purpose storage table.")
                sizes[gib] = _amount(cells[1])
    if set(tiers) != set(TIERS) or set(sizes) != SIZES:
        raise ValueError("Check the published M tiers and provisioned storage sizes.")
    return places, tiers, sizes


CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Items,Count:Items.length});
for (const {region,offers} of checks) {
  const records=page.Items.filter(item=>item.armRegionName===region);
  for (const {sku,apiSku,unit,meter,rate,costs,usage,quantity} of offers) {
    const row={id:"node",name:"Sample",region,service:"DocumentDB",sku,unit,
      quantity,usage:usage[0],included:0};
    const read=rows=>retail.read(row,payload(rows));
    const own=records.filter(item=>item.skuName===apiSku && item.meterName===meter);
    let stage="request";
    try {
      if (rate===null) {
        try {read(own);} catch {continue;}
        throw Error();
      }
      const params=new URL(retail.url(retail.request(row))).searchParams;
      const filter="armRegionName eq '"+region+"' and priceType eq 'Consumption' and "+
        "serviceName eq 'Azure Cosmos DB' and productName eq 'Azure DocumentDB' and "+
        "skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
      if (params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
          params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      stage="selection";
      const quote=read(own);
      if (own.length!==1 || quote.rate!==Number(rate) || quote.matchedMeter!==own[0].meterId) throw Error();
      stage="identity";
      const invalid=records.filter(item=>item.skuName!==apiSku);
      if (unit==="node-hour") {
        for (const field of ["productId","armSkuName"]) {
          invalid.push({...own[0],[field]:"Other"},{...own[0],[field]:undefined});
        }
      }
      for (const item of invalid) {
        try {read([item]);} catch {continue;}
        throw Error();
      }
      stage="cost";
      for (const [i,reading] of usage.entries()) {
        const priced={...row,...quote,usage:reading};
        if (model.calculate({name:"Example",rows:[priced],budget:null}).total!==costs[i]) throw Error();
      }
    } catch {failures.push(region+" / "+sku+" / "+stage);}
  }
}
process.stdout.write(JSON.stringify(failures));
"""


def _cents(amount):
    return int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def verify(html, response):
    places, tiers, sizes = _published(html)
    page = json.loads(response, parse_float=Decimal)
    if page["Count"] != len(page["Items"]) or page["NextPageLink"] is not None:
        raise ValueError("Expected one complete primary price response.")
    public = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    checks, missing, conflicts = [], [], []
    decoys = {name: [] for name in DECOYS}
    for place in public:
        if place["cloud"] != "Public":
            continue
        region = place["code"]
        key = places.get(place["name"])
        offers = []
        checks.append({"region": region, "offers": offers})
        entries = [r for r in page["Items"] if r["armRegionName"] == region]
        if len({key in rates for rates in (*tiers.values(), *sizes.values())}) != 1:
            raise ValueError("Conflicting published coverage in " + region)
        if key not in tiers["M30"]:
            missing.append(region)
        elif not entries:
            conflicts.append(region + " / no primary prices")
        for item in entries:
            sku = item["skuName"]
            if sku in DECOYS and key in tiers[DECOYS[sku]]:
                count = 2 if sku == "Worker Node 1 vCore" else 1
                decoys[sku].append(
                    item["retailPrice"] * count == tiers[DECOYS[sku]][key]
                )
        for label, (cores, _, sku) in {**TIERS, STORAGE: (1, 0, STORAGE)}.items():
            disk = label == STORAGE
            meter = "General Purpose Storage Data Stored" if disk else "vCore"
            matches = [
                r for r in entries if r["skuName"] == sku and r["meterName"] == meter
            ]
            reference = sizes[32] if disk else tiers[label]
            price = reference.get(key)
            billed = (
                6 if sku in (STANDARD, STORAGE) else 1
            )  # Three HA-enabled shards or one dev node.
            usage = sorted(SIZES) if disk else [721]
            rate = None
            costs = []
            if price is not None:
                rate = price / 32 if disk else price
                units = cores if sku == STANDARD else 1
                if (
                    len(matches) != 1
                    or matches[0]["productId"] != "DZH318Z0J95H"
                    or matches[0]["armSkuName"] != ARM[sku]
                    or matches[0]["unitOfMeasure"]
                    != ("1 GB/Month" if disk else "1 Hour")
                    or matches[0]["retailPrice"] * units != rate
                    or rate <= 0
                ):
                    conflicts.append(region + " / " + label)
                for amount in usage:
                    expected = sizes[amount][key] if disk else price * amount
                    if rate * amount != expected:
                        conflicts.append(f"{region} / {amount} GiB")
                    costs.append(_cents(expected * billed))
            offers.append(
                {
                    "sku": label,
                    "apiSku": sku,
                    "meter": meter,
                    "unit": "GiB-month of data" if disk else "node-hour",
                    "rate": str(rate) if rate is not None else None,
                    "quantity": billed,
                    "usage": usage,
                    "costs": costs,
                }
            )
    if "us-east" not in tiers["M30"] or len(missing) == len(checks):
        raise ValueError("No comparable published prices.")
    if missing:
        print("Unlisted public regions - " + ", ".join(missing))
    for name, values in decoys.items():
        print(
            f"Rejected alternative {name} agrees in {sum(values)} of {len(values)} comparable regions."
        )
    if conflicts:
        raise ValueError("Unverified Microsoft dimensions - " + ", ".join(conflicts))
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified planner matches - " + ", ".join(failures))
    total = len(checks) - len(missing)
    print(
        f"Verified {len(TIERS) * total} PAYG node price equivalents and {len(SIZES) * total} "
        f"storage sizes in {total} public regions. Confirm billing role and availability separately."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read Microsoft pricing and retail data.",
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
