"""Check NetApp Files primary prices against the public Azure pricing table.

Run python check_netapp_prices.py --live. Both Microsoft responses stay in
memory. The comparison uses fictional reading profiles and no input files.
"""

import argparse
import json
import re
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

PRICING = "https://azure.microsoft.com/en-us/pricing/details/netapp/"
SERVICE = "Azure NetApp Files"
COOL = "Standard Storage with Cool Access"
FLEXIBLE = "Flexible Service Level"
TIERS = ("Standard", "Premium", "Ultra")
POOLS = [tier + suffix for tier in TIERS for suffix in ("", " Double Encrypted")]
# Each key is the complete API meter name. The usage examples compare
# identical 365-hour intervals with half a 730-hour pricing month.
# Keep 256 GiB of cool data out of the 2 TiB hot capacity reading.
METERS = {
    **{
        sku + " Capacity": (sku, "1 GiB/Hour", "GiB-hour", 1792)
        for sku in POOLS + [FLEXIBLE]
    },
    FLEXIBLE + " Throughput MiBps": (
        FLEXIBLE,
        "1/Hour",
        "MiB/s-hour above baseline",
        192 - 128,
    ),
    COOL + " Capacity": (COOL, "1 GiB/Hour", "GiB-hour of cool storage", 256),
    COOL + " Data Transfer": (COOL, "1 GiB", "GiB moved between tiers", 128),
    "Backup Capacity": ("Backup", "1 GiB/Month", "GiB-month of backup", 192),
    "Volume Restore Capacity": ("Volume Restore", "1 GiB", "GiB restored", 64),
}


def _published(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for key, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if not name or name in places or key in places.values():
            raise ValueError("Ambiguous pricing region.")
        places[name] = key
    prices = {}

    def record(name, cell, period):
        if name in prices or not _text(cell).endswith(period):
            raise ValueError(f"Unexpected billing unit or duplicate offer for {name}.")
        rates = _amount(cell)
        if "us-east" not in rates or any(
            not v.is_finite() or v <= 0 for v in rates.values()
        ):
            raise ValueError(f"Missing East US or invalid rate for {name}.")
        prices[name] = rates

    def storage(sku, cells, doubled):
        record(sku + " Capacity", cells[1], "/GiB/month")
        if doubled:
            record(sku + " Double Encrypted Capacity", cells[2], "/GiB/month")
        # The API uses a separate cool access meter. Record the price
        # shown on every tier, without inferring service eligibility.
        record(sku + " Cool", cells[-2], "/GiB/month")
        record(sku + " Transfer", cells[-1], "/GiB")

    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.DOTALL):
        rows = [
            re.findall(r"<t[hd]\b[^>]*>(.*?)</t[hd]>", tr, re.DOTALL)
            for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.DOTALL)
        ]
        for cells in rows:
            if not cells:
                continue
            label = _text(cells[0])
            if label in {tier + " Storage" for tier in TIERS} | {"Capacity"}:
                doubled = label != "Capacity"
                expected = ["", "Price (Single Encryption)"]
                if doubled:
                    expected.append("Price (Double Encryption)")
                expected.extend(
                    [
                        "Data at-rest (in cool tier)",
                        "Data transfer (to and from cool tier)",
                    ]
                )
                if [_text(col) for col in rows[1]] != expected or len(cells) != len(
                    expected
                ):
                    raise ValueError("Check the capacity and encryption columns.")
                storage(label.split()[0] if doubled else FLEXIBLE, cells, doubled)
            elif label == "Throughput*":
                record(
                    FLEXIBLE + " Throughput MiBps",
                    cells[1],
                    "/MiBps/month (beyond 128 MiBps baseline)",
                )
            elif label == "Backup":
                record("Backup Capacity", cells[-1], "/GiB/month")
            elif label == "Restore":
                record("Volume Restore Capacity", cells[-1], "/GiB")
    for suffix, meter in ((" Cool", " Capacity"), (" Transfer", " Data Transfer")):
        maps = [prices.pop(tier + suffix) for tier in (*TIERS, FLEXIBLE)]
        if any(p != maps[0] for p in maps):
            raise ValueError("Cool access pricing differs across pool tiers.")
        prices[COOL + meter] = maps[0]
    if prices.keys() != METERS.keys():
        raise ValueError("Missing NetApp table entries.")
    return places, prices


def _retail():
    terms = " or ".join(f"meterName eq '{meter}'" for meter in METERS)
    # Discover additional cool-access meters without substituting them for
    # the explicit Standard meter just because published prices agree.
    terms += " or contains(skuName,'Cool') or contains(meterName,'Cool')"
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "meterRegion": "'primary'",
            "$filter": f"priceType eq 'Consumption' and serviceName eq '{SERVICE}' and productName eq '{SERVICE}' and ({terms})",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _public(places):
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {
        reg["code"]: places.get(reg["name"])
        for reg in regions
        if reg["cloud"] == "Public"
    }
    if public.get("eastus") != "us-east":
        raise ValueError("Check the East US selector.")
    return public


CHECK = r"""
const retail=require("./docs/plan-retail.js");
const model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Items,Count:Items.length});
for (const {region,offers} of checks) {
  const regional=page.Items.filter(item=>item.armRegionName===region);
  for(const {sku,unit,apiSku,meter,usage,amount,cost} of offers) {
    const row={id:"netapp",name:"Example",service:"NetApp Files",sku,unit,region,quantity:1,usage,included:0};
    let stage="request";
    try {
      const url=new URL(retail.url(retail.request(row))), params=url.searchParams;
      stage="query";
      const filter="armRegionName eq '"+region+"' and priceType eq 'Consumption' and "+
        "serviceName eq 'Azure NetApp Files' and productName eq 'Azure NetApp Files' and "+
        "skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
      if(url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" || params.size!==4 ||
          params.get("$filter")!==filter || params.get("meterRegion")!=="'primary'" ||
          params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
      const own=regional.filter(r=>r.skuName===apiSku && r.meterName===meter);
      const other=regional.find(r=>r.skuName!==apiSku && r.unitOfMeasure===own[0]?.unitOfMeasure) ||
                  regional.find(r=>r.meterName!==meter);
      if (other) {
        stage="different offer";
        let rejected=false;
        try {retail.read(row,payload([other]));} catch {rejected=true;}
        if(!rejected) throw Error();
      }
      stage="selection";
      const quote=retail.read(row,payload(own));
      stage="evidence";
      if(amount===null || own.length!==1 || quote.matchedMeter!==own[0].meterId ||
          quote.rate!==Number(amount) || quote.source!=="lookup") throw Error();
      stage="cost";
      const result=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
      if (result.missing || result.total!==cost || result.rows[0].billed!==usage) throw Error();
    } catch {
      if (amount!==null || !["request","selection"].includes(stage)) failures.push(region+" / "+sku+" / "+unit+" / "+stage);
    }
  }
}
process.stdout.write(JSON.stringify(failures));
"""


def _profile(rules):
    lookup = {(r["meter"], r["unit"]): r for r in rules}
    units = []
    for name, (sku, api_unit, unit, value) in METERS.items():
        per_hour = api_unit.endswith("/Hour")
        units.append((name, sku, api_unit, unit, value * 365 if per_hour else value, 1))
        if api_unit == "1 GiB/Hour":
            units.append(
                (name, sku, api_unit, unit.replace("hour", "month"), value // 2, 730)
            )
    if len(units) != len(rules):
        raise ValueError("Reconcile the NetApp offer count.")
    for name, sku, api_unit, unit, usage, multiplier in units:
        rule = lookup[(name, unit)]
        if (
            rule["apiSku"] != sku
            or rule["apiUnit"] != api_unit
            or rule.get("multiplier", 1) != multiplier
        ):
            raise ValueError(f"Check the mapping for {name} in {unit}.")
        if multiplier == 730 and "730" not in rule["sku"]:
            raise ValueError(f"Missing 730 hour notice for {name}.")
        yield {
            "sku": rule["sku"],
            "unit": unit,
            "meter": name,
            "apiSku": sku,
            "usage": usage,
            "multiplier": multiplier,
        }


def _audit(prices, public, response):
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if (
        not page["Items"]
        or page["Count"] != len(page["Items"])
        or page["NextPageLink"] is not None
    ):
        raise ValueError("Expected one complete retail price response.")
    by_meter = defaultdict(list)
    for row in page["Items"]:
        if (
            row["serviceName"] != SERVICE
            or row["productName"] != SERVICE
            or row["type"] != "Consumption"
        ):
            raise ValueError("Unexpected retail product or pricing type.")
        by_meter[row["meterName"], row["armRegionName"]].append(row)
    other = sorted({name for name, _ in by_meter if name not in METERS})
    if other:
        print(
            "Additional cool identifiers outside this comparison - " + ", ".join(other)
        )
    verified = {}
    missing = defaultdict(list)
    for name, (sku, unit, _, _) in METERS.items():
        divisor = 730 if unit.endswith("/Hour") else 1
        listed = matched = 0
        for region, key in public.items():
            published = prices[name].get(key)
            records = by_meter.get((name, region), [])
            if published is None:
                missing[name].append(region)
                continue
            listed += 1
            if len(records) != 1:
                print(f"{name} - {len(records)} records in {region}")
                continue
            (row,) = records
            if (
                row["skuName"] != sku
                or row["unitOfMeasure"] != unit
                or row["tierMinimumUnits"] != 0
                or not row["isPrimaryMeterRegion"]
            ):
                raise ValueError(f"Check offer or unit for {name} in {region}.")
            if (
                row["retailPrice"] != row["unitPrice"]
                or row["retailPrice"] * divisor != published
            ):
                print(f"{name} - price conflict in {region}")
                continue
            verified[name, region] = published / divisor
            matched += 1
        print(f"{name} - matched {matched}/{listed} listed regions.")
    by_regions = defaultdict(list)
    for name, codes in missing.items():
        by_regions[tuple(sorted(codes))].append(name)
    for area, affected in by_regions.items():
        print(f"Unlisted in {', '.join(area)} for {', '.join(affected)}.")
    return verified


def verify(html, response):
    places, prices = _published(html)
    public = _public(places)
    verified = _audit(prices, public, response)
    if any((name, "eastus") not in verified for name in METERS):
        raise ValueError("Missing East US reference pricing.")
    rules = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-retail.js').options('NetApp Files')))"
    )
    profile = list(_profile(rules))
    checks = []
    passed = monthly = 0
    for region in public:
        offers = []
        for spec in profile:
            rate = verified.get((spec["meter"], region))
            amount = cost = None
            if rate is not None:
                amount = rate * spec["multiplier"]
                cost = int(
                    (amount * spec["usage"] * 100).quantize(
                        Decimal(1), rounding=ROUND_HALF_UP
                    )
                )
                amount = str(amount)
                passed += 1
                monthly += int(spec["multiplier"] == 730)
            offers.append(dict(spec, amount=amount, cost=cost))
        checks.append({"region": region, "offers": offers})
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Failed offer checks - " + ", ".join(failures[:8]))
    print(
        f"Verified {passed} charges including {monthly} 730-hour equivalents. "
        f"Held {len(public) * len(profile) - passed} unverified combinations."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read one pricing page and one retail response.",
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
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Check the Microsoft pricing table and Retail API schema."
        ) from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
