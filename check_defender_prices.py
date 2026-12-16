"""Check Defender for Cloud USD meters against Microsoft's pricing page in memory.

Run python check_defender_prices.py --live. Reads one public pricing page
and one filtered Retail API response. No inventory or price file is used.
"""

import argparse
import json
import re
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text

SERVICE = "Microsoft Defender for Cloud"
URL = PRICING + "defender-for-cloud/"
PREFIX = "Microsoft Defender for "
# Public consumption dimensions. Never select trials or DWU reservations.
METERS = {
    "server1": ("Servers", "Standard P1", "Standard P1 Node", "1/Hour"),
    "server2": ("Servers", "Standard P2", "Standard P2 Node", "1/Hour"),
    "storage": ("Storage", "Standard", "Standard Node", "1/Hour"),
    "transactions": ("Storage", "Standard", "Standard Transactions", "1M"),
    "malware": (
        "Storage",
        "Malware Scanning",
        "Malware Scanning Data Ingested",
        "1 GB",
    ),
    "worker": ("Containers", "Standard vCore", "Standard vCore vCore Pack", "1/Hour"),
    "scan": ("Containers", "Standard Images", "Standard Images", "1"),
    "vault": ("Key Vault", "Per node Std", "Per node Std Node", "1/Hour"),
    "ai": ("AI Services", "Standard", "Standard Tokens", "1K"),
}


def _api():
    meters = defaultdict(list)
    for product, _, meter, _ in METERS.values():
        meters[product].append(f"meterName eq '{meter}'")
    plans = " or ".join(
        f"(productName eq '{PREFIX}{product}' and ({' or '.join(names)}))"
        for product, names in meters.items()
    )
    query = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": f"priceType eq 'Consumption' and serviceName eq '{SERVICE}' and ({plans})",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _published(page):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', page, re.DOTALL
    )
    places = {}
    for code, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        place = _text(name)
        if not place or place in places or code in places.values():
            raise ValueError("Unexpected region selector.")
        places[place] = code
    registry = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    regions = {
        r["code"]: places.get(r["name"]) for r in registry if r["cloud"] == "Public"
    }
    if regions.get("eastus") != "us-east":
        raise ValueError("Missing East US reference.")
    prices = {}

    def record(key, cell, unit):
        if key in prices or unit not in cell:
            raise ValueError("Unexpected or duplicate published unit for " + key)
        rates = _amount(cell)
        if "us-east" not in rates or any(
            not v.is_finite() or v <= 0 for v in rates.values()
        ):
            raise ValueError("Missing or invalid published rate for " + key)
        prices[key] = rates

    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.DOTALL):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.DOTALL)
        if len(cells) < 2:
            continue
        label = _text(cells[-2])
        charge = cells[-1]
        if label in (PREFIX + "Servers Plan 1", PREFIX + "Servers Plan 2"):
            record("server" + label[-1], charge, 'data-hour-format="{0}/server/hour"')
        elif label == PREFIX + "Containers":
            record("worker", charge, 'data-hour-format="{0}/vCore/hour"')
        elif label.startswith(PREFIX + "Storage ") and "classic" in _text(charge):
            record("storage", charge, 'data-hour-format="{0} per storage account/hour"')
        elif label.startswith("Malware Scanning ") and "Defender for Storage" in label:
            record("malware", charge, "/GB of data scanned")
        elif label == PREFIX + "AI Services":
            record("ai", charge, "/1K tokens/month")
        elif label == PREFIX + "Key Vault":
            record("vault", charge, "/Vault/month")
    for p in re.findall(r"<p\b[^>]*>(.*?)</p>", page, re.DOTALL):
        note = _text(p)
        if "Storage accounts that exceed 73 million monthly transactions" in note:
            record("transactions", p, "1 million transactions")
        elif (
            "20 free monthly vulnerability assessments" in note
            and "previous month" in note
        ):
            normal, no_cores = p.split("In case of no vCores")
            record("scan", normal, "per image digest")
            if _amount(no_cores) != prices["scan"]:
                raise ValueError("Check zero-core image scan terms.")
    if prices.keys() != METERS.keys():
        raise ValueError(
            "Missing published Defender offers: " + str(METERS.keys() - prices.keys())
        )
    return regions, prices


# Fictional readings exercise each billing unit after any exclusions.
# The same storage accounts and vaults are priced both ways, separately.
OFFERS = {
    "server1": ("Defender for Servers Plan 1", "server-hour", 2, 120),
    "server2": ("Defender for Servers Plan 2", "server-hour", 3, 150),
    "storage": ("Storage per account", "storage account-hour", 4, 730),
    "transactions": (
        "Storage excess above 73M per account",
        "million excess storage transactions",
        1,
        80 - 73,
    ),
    "malware": ("Blob malware scanning", "GB scanned", 1, 500),
    "worker": ("Containers worker protection", "worker vCore-hour", 16, 240),
    "scan": (
        "Containers excess image assessments",
        "image digest scan",
        1,
        400 - 16 * 20,
    ),
    "vault": ("Key Vault per vault", "protected vault-hour", 7, 730),
    "ai": ("AI Services after trial", "1K protected tokens", 1, 20000),
}

CHECK = r"""
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
const {checks,response}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response),failures=[];
for(const {service,sku,unit,region,quantity,usage,expected,cost,product,apiSku,meter,paired,partner} of checks) {
  const row={id:"sample",name:"Example",service,sku,unit,region,quantity,usage,included:0};
  let stage="request";
  try {
    const url=new URL(retail.url(retail.request(row))), p=url.searchParams;
    stage="query";
    const local="armRegionName eq '"+region+"'";
    const withPartner=paired && region!==partner;
    const location=withPartner?"("+local+" or armRegionName eq '"+partner+"')":local;
    const filter=location+" and priceType eq 'Consumption' and "+
      "serviceName eq 'Microsoft Defender for Cloud' and productName eq '"+product+
      "' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if(url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" || p.size!==(paired?3:4) ||
       p.get("$filter")!==filter || p.get("currencyCode")!=="'USD'" ||
       p.get("api-version")!=="2023-01-01-preview" || p.get("meterRegion")!==(paired?null:"'primary'")) throw Error();
    const Items=page.Items.filter(i=>(i.armRegionName===region || (withPartner && i.armRegionName===partner)) && i.productName===product &&
      i.skuName===apiSku && i.meterName===meter);
    stage="selection";
    const quote=retail.read(row,JSON.stringify({...page,Count:Items.length,Items}));
    stage="price";
    const item=Items.find(i=>i.armRegionName===region);
    if(expected===null || !item || quote.rate!==Number(expected) ||
       quote.matchedMeter!==item.meterId || quote.source!=="lookup" ||
       quote.primaryRegion!==(item.isPrimaryMeterRegion?undefined:partner)) throw Error();
    stage="cost";
    const result=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    if(result.total!==cost || result.missing || result.rows[0].billed!==quantity*usage) throw Error();
  } catch(error) {
    if(expected!==null || stage!=="request") {
      failures.push([sku,region,stage,error.message].filter(Boolean).join(" / "));
    }
  }
}
process.stdout.write(JSON.stringify(failures));
"""


def verify(regions, prices, response):
    page = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if page["NextPageLink"] or page["Count"] != len(page["Items"]):
        raise ValueError("Incomplete retail response.")
    checks = []
    for name, (plan, api_sku, meter, api_unit) in METERS.items():
        product = PREFIX + plan
        found = defaultdict(list)
        for item in page["Items"]:
            if (
                item["productName"] == product
                and item["meterName"] == meter
                and item["skuName"] == api_sku
            ):
                found[item["armRegionName"]].append(item)
        partner = "eastus" if name == "vault" else "Global"
        (primary,) = found[partner]
        if not primary["isPrimaryMeterRegion"]:
            raise ValueError("Check primary meter region for " + meter)
        table = prices[name]
        # Only allow Global when its primary agrees with all published
        # prices for this plan across the supported public regions.
        public = {table[k] for k in regions.values() if k in table}
        if len(public) != 1:
            raise ValueError("Recheck regional variation for " + plan)
        sku, unit, quantity, usage = OFFERS[name]
        profiles = [(sku, unit, 1, usage)]
        if name in ("storage", "vault"):
            profiles.append((sku + " (730 h)", unit.replace("-hour", "-month"), 730, 1))
        for region, column in {**regions, "Global": None}.items():
            if region == "Global":
                published = table["us-east"] if name != "vault" else None
            else:
                published = table.get(column) if name != "ai" else None
            rate = None
            if published is not None:
                if len(found[region]) != 1:
                    raise ValueError(
                        "Expected one regional meter for " + meter + " / " + region
                    )
                (record,) = found[region]
                rate = record["retailPrice"]
                # Only the vault reference is already monthly. Storage
                # explicitly publishes an hourly rate and an hourly unit.
                if (
                    record["unitOfMeasure"] != api_unit
                    or rate * (730 if name == "vault" else 1) != published
                ):
                    raise ValueError(
                        "Pricing table disagreement for " + meter + " / " + region
                    )
                if (
                    not record["isPrimaryMeterRegion"]
                    and record["effectiveStartDate"] != primary["effectiveStartDate"]
                ):
                    rate = None
            for label, measure, multiplier, reading in profiles:
                amount = cost = None
                if rate is not None:
                    amount = rate * multiplier
                    cost = int(
                        (amount * quantity * reading * 100).quantize(
                            Decimal(1), rounding=ROUND_HALF_UP
                        )
                    )
                    amount = str(amount)
                checks.append(
                    {
                        "service": "Defender for Cloud",
                        "sku": label,
                        "unit": measure,
                        "region": region,
                        "quantity": quantity,
                        "usage": reading,
                        "cost": cost,
                        "expected": amount,
                        "product": product,
                        "apiSku": api_sku,
                        "meter": meter,
                        "paired": name != "ai",
                        "partner": partner,
                    }
                )
    failures = _node(CHECK, {"checks": checks, "response": response})
    if failures:
        raise ValueError("Failed Defender checks - " + ", ".join(failures[:8]))
    matched = sum(c["expected"] is not None for c in checks)
    print(
        f"Verified {matched} Defender offer and billing-location combinations. "
        f"Held {len(checks) - matched} unverified combinations. No rates saved."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read Microsoft pricing and its Retail API.",
    )
    cli.parse_args()
    try:
        regions, prices = _published(load(URL, "text/html"))
        verify(regions, prices, _api())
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
