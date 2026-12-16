"""Cross-check Key Vault regional billing dimensions and planner calculations.

Run python check_key_vault_prices.py --live with Node.js installed. Only
public Microsoft data is requested and both responses stay in memory.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

URL = "https://azure.microsoft.com/en-us/pricing/details/key-vault/"
VAULT = "Key Vault"
POOL = "Key Vault HSM Pool"
ORDINARY = "Operations"
ADVANCED = "Advanced Key Operations"
CERTIFICATE = "Certificate Renewal Request"
ROTATION = "Automated Key Rotation"
VERSION = "Premium HSM-protected RSA 2048-bit key"
COMPLEX = "Premium HSM-protected Advanced Key"
B1 = "Standard B1 Instance"
STEPS = (0, 250, 1500, 4000)


def _retail():
    # The preview managed storage account renewal is not an automated vault
    # key rotation. It has its own meter and is excluded from this audit.
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "serviceName eq 'Key Vault' and priceType eq 'Consumption' and "
            "productName ne 'Azure Dedicated HSM' and meterName ne 'Secret Renewal'",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _locations(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    names = {}
    for key, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if name in names or key in names.values():
            raise ValueError("Duplicate pricing region.")
        names[name] = key
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    return {x["code"]: names.get(x["name"]) for x in regions if x["cloud"] == "Public"}


def _published(html):
    rows = re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
    headings = [_text(row) for row in rows]
    if len(rows) != 18 or any(headings[i] != "Standard Premium" for i in (0, 4, 7, 14)):
        raise ValueError("Review the Standard and Premium column layout.")
    for index, text in {
        1: "Secrets operations",
        2: "Certificate operations",
        3: "Managed Azure Storage account key rotation (in preview) Free during preview",
        5: "RSA 2,048-bit keys",
        6: "Advanced key types",
        8: "RSA 2,048-bit keys N/A",
        9: "Advanced key types",
        10: "First 250 keys",
        11: "From 251 – 1,500 keys",
        12: "From 1,501 – 4,000 keys",
        13: "4,001+ keys",
        15: "Automated key rotation",
        16: "Hourly usage fee per HSM pool",
        17: "Standard B1",
    }.items():
        if not headings[index].startswith(text):
            raise ValueError("Check the published units for " + text)
    for index in (1, 2, 5, 6, 8):
        if "/10,000 transactions" not in headings[index]:
            raise ValueError("Check operation units.")
    if (
        "per scheduled rotation" not in headings[15]
        or "per renewal request" not in headings[2]
        or any("per key per month" not in headings[i] for i in (8, 10, 11, 12, 13))
    ):
        raise ValueError("Review certificate, rotation and HSM version units.")

    def prices(row):
        return [
            _amount(span) for span in re.findall(r"<span\b[^>]+data-amount=[^>]+>", row)
        ]

    table = {}
    rsa, rsa_ops = prices(rows[8])
    table["Premium", VERSION] = [rsa]
    table["Premium", COMPLEX] = [_amount(rows[i]) for i in (10, 11, 12, 13)]
    # The HSM advanced operation follows the nested key-version table.
    tail = html.split("4,001+ keys")[1].split("Only actively")[0]
    last_band, advanced_ops = prices(tail)
    if last_band != table["Premium", COMPLEX][
        -1
    ] or "/10,000 transactions" not in _text(tail):
        raise ValueError("Review Premium HSM operations.")
    for i, sku in enumerate(("Standard", "Premium")):
        ordinary = prices(rows[1])[i]
        certificates = prices(rows[2])
        advanced = prices(rows[6])[i]
        if ordinary != prices(rows[5])[i] or ordinary != certificates[2 * i + 1]:
            raise ValueError(
                "Secret, ordinary key and certificate operation rates differ."
            )
        if i and (ordinary != rsa_ops or advanced != advanced_ops):
            raise ValueError("Premium software and HSM operation rates differ.")
        table[sku, ORDINARY] = [ordinary]
        table[sku, ADVANCED] = [advanced]
        table[sku, CERTIFICATE] = [certificates[2 * i]]
        table[sku, ROTATION] = [prices(rows[15])[i]]
    table["Standard B1", B1] = [_amount(rows[17])]
    return table


def _planner(sku, meter):
    if meter == B1:
        return sku, "pool-hour", "1 Hour"
    if meter == ORDINARY:
        return (
            ("Standard" if sku == "Standard" else "Premium operations"),
            "10K operations",
            "10K",
        )
    if meter == ADVANCED:
        return sku + " advanced key operations", "10K advanced key operations", "10K"
    if meter == CERTIFICATE:
        return sku + " certificate renewals", "renewal request", "1"
    if meter == ROTATION:
        return sku + " automated rotations", "scheduled key rotation", "1 Rotation"
    if meter == VERSION:
        return "Premium HSM RSA 2048", "RSA 2048 key version-month", "1"
    if meter == COMPLEX:
        return "Premium HSM advanced", "advanced key version-month", "1"
    raise ValueError("Unexpected Key Vault meter.")


def _examples(meter, rates):
    if meter == COMPLEX:
        # At each named boundary, just above it, and beyond the final tier.
        return [
            (
                q,
                1,
                sum(
                    min(q - start, end - start) * price
                    for start, end, price in zip(
                        STEPS, (*STEPS[1:], q), rates, strict=True
                    )
                    if start < q
                ),
            )
            for q in (250, 251, 1500, 1501, 4000, 4001, 5000)
        ]
    usage = (
        Decimal("2.5")
        if meter in (ORDINARY, ADVANCED)
        else Decimal(1)
        if meter == VERSION
        else Decimal(17)
    )
    return [(3, float(usage), 3 * usage * rates[0])]


CHECK = r"""
const retail = require("./docs/plan-retail.js"), model = require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failures=[];
const payload=Items=>JSON.stringify({...page,Count:Items.length,Items});
const blocked=fn=>{try{fn();}catch{return true;}return false;};
for(const {service,region,sku,unit,filter,paired,indices,examples,rates,conflict} of checks) {
  const row={id:"sample",name:"Example",service,region,sku,unit,usage:1,quantity:1,included:0,
    ...(unit==="advanced key version-month"?{scope:"Advanced versions"}:{})};
  let stage="request";
  try {
    if(!filter) {
      if(!blocked(()=>retail.request(row))) throw Error();
      continue;
    }
    const params=new URL(retail.url(retail.request(row))).searchParams;
    if(params.get("$filter")!==filter || params.get("meterRegion")!==(paired?null:"'primary'") ||
      params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    stage="retail match";
    const own=indices.map(i=>page.Items[i]);
    if(conflict) {
      if(!blocked(()=>retail.read(row,payload(own)))) throw Error();
      continue;
    }
    const local=own.find(r=>r.armRegionName===region && r.tierMinimumUnits===0);
    const quote=retail.read(row,payload(own));
    const bands=rates.slice(1).map((rate,i)=>[250,1500,4000][i]+"="+model.decimalText(Number(rate))).join(" | ");
    if(quote.matchedMeter!==local.meterId || quote.rate!==Number(rates[0]) ||
       (quote.bands||"")!==bands) throw Error();
    stage="wrong offer";
    const wrong=own.map(r=>({...r,meterName:"Secret Renewal"}));
    if(!blocked(()=>retail.read(row,payload(wrong)))) throw Error();
    stage="cost";
    for(const [quantity,usage,cost] of examples) {
       const result=model.calculate({name:"Example",budget:null,rows:[{...row,quantity,usage,...quote}]});
       if(result.total!==cost || result.pricingGroups?.some(g=>g.issue)) throw Error();
    }
  } catch(err) {failures.push(region+" / "+sku+" / "+stage+" "+err.message);}
}
process.stdout.write(JSON.stringify(failures));
"""


SHARED = {
    ("Standard", ORDINARY): "Premium",
    ("Premium", ADVANCED): "Standard",
    ("Premium", CERTIFICATE): "Standard",
}


def _filter(region, tier, meter, direct):
    product = POOL if meter == B1 else VAULT
    area = f"armRegionName eq '{region}'"
    sku = f"skuName eq '{tier}'"
    paired = meter not in (ROTATION, B1)
    shared = SHARED.get((tier, meter))
    if shared:
        if direct:
            paired = False
        else:
            sku = f"(({sku} and armRegionName eq '{region}') or (skuName eq '{shared}' and isPrimaryMeterRegion eq true))"
    if paired:
        area = f"({area} or armRegionName eq 'Global')"
    return (
        f"{area} and priceType eq 'Consumption' and serviceName eq 'Key Vault' and "
        f"productName eq '{product}' and {sku} and meterName eq '{meter}'"
    ), paired


def verify(html, response):
    places = _locations(html)
    table = _published(html)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if not items or len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected a single, complete Key Vault price page.")
    records = {}
    for i, item in enumerate(items):
        product = item["productName"]
        if (
            item["serviceName"] != VAULT
            or item["productId"]
            != {VAULT: "DZH318Z0BQG0", POOL: "DZH318Z0DHT9"}[product]
        ):
            raise ValueError("Unexpected Key Vault product identity.")
        key = (
            item["skuName"],
            item["meterName"],
            item["armRegionName"],
            item["tierMinimumUnits"],
        )
        if key in records:
            raise ValueError("Ambiguous Key Vault tier.")
        records[key] = i
    checks = []
    incomplete = set()
    for (tier, meter), schedules in table.items():
        sku, unit, api_unit = _planner(tier, meter)
        steps = STEPS if meter == COMPLEX else (0,)
        for region, place in places.items():
            check = {
                "service": "Managed HSM" if meter == B1 else VAULT,
                "sku": sku,
                "unit": unit,
                "region": region,
            }
            checks.append(check)
            prices = [rates.get(place) for rates in schedules]
            if not any(p is not None for p in prices):
                continue
            if any(p is None or p <= 0 for p in prices):
                raise ValueError("Incomplete published schedule.")
            direct = items[records[tier, meter, region, 0]]["isPrimaryMeterRegion"]
            clause, paired = _filter(region, tier, meter, direct)
            indices = []
            conflict = False
            for step, price in zip(steps, prices, strict=True):
                local_i = records.get((tier, meter, region, step))
                if local_i is None:
                    incomplete.add(region + " / " + meter)
                    conflict = True
                    continue
                local = items[local_i]
                if local["retailPrice"] != price or local["unitOfMeasure"] != api_unit:
                    raise ValueError(
                        "Regional price or unit mismatch for " + region + " / " + meter
                    )
                indices.append(local_i)
                partner = SHARED.get((tier, meter), tier)
                if paired:
                    for location in (
                        ("Global", region) if partner != tier else ("Global",)
                    ):
                        candidate = records.get((partner, meter, location, step))
                        if (
                            candidate is not None
                            and items[candidate]["isPrimaryMeterRegion"]
                        ):
                            indices.append(candidate)
                if not local["isPrimaryMeterRegion"]:
                    (primary,) = [
                        items[j]
                        for j in indices
                        if items[j]["isPrimaryMeterRegion"]
                        and items[j]["meterId"] == local["meterId"]
                        and items[j]["tierMinimumUnits"] == step
                    ]
                    if (
                        primary["retailPrice"] != price
                        or primary["meterId"] != local["meterId"]
                    ):
                        raise ValueError(
                            "Conflicting primary record for " + region + " / " + meter
                        )
                    conflict |= (
                        primary["effectiveStartDate"] != local["effectiveStartDate"]
                    )
            examples = [
                (q, u, int((cost * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)))
                for q, u, cost in _examples(meter, prices)
            ]
            check.update(
                filter=clause,
                paired=paired,
                indices=indices,
                examples=examples,
                rates=list(map(str, prices)),
                conflict=conflict,
            )
    for issue in sorted(incomplete):
        print("Held incomplete tier schedule for " + issue)
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures[:10]))
    for service in (VAULT, "Managed HSM"):
        part = [x for x in checks if x["service"] == service]
        listed = sum("filter" in x for x in part)
        held = sum(bool(x.get("conflict")) for x in part)
        print(
            f"{service} matched {listed - held}/{listed} listed meter-region pairs. Held {held} conflicts. Rejected {len(part) - listed} unlisted combinations."
        )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--live", action="store_true", required=True)
    cli.parse_args()
    try:
        verify(load(URL, "text/html"), _retail())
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
