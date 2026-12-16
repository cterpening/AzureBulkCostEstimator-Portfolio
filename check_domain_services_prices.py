"""Compare Entra Domain Services and its Standard Load Balancer charges in memory.

Run python check_domain_services_prices.py --live with Node.js available.
Only Microsoft pricing tables and the public consumption catalog are requested.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import _amount, _text

ROOT = "https://azure.microsoft.com/en-us/pricing/details/"
DOMAIN = "Microsoft Entra Domain Services"
BALANCER = "Load Balancer"
TIERS = ("Standard", "Enterprise", "Premium")
BUNDLE = " Included LB Rules and Outbound Rules"
OVER = " Overage LB Rules and Outbound Rules"
TRAFFIC = "Standard Data Processed"


def _retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "priceType eq 'Consumption' and (serviceName eq 'Microsoft Entra Domain Services' or serviceName eq 'Load Balancer')",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _regions(html):
    (selector,) = re.findall(
        r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
    )
    places = {}
    for key, name in re.findall(
        r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>', selector, re.DOTALL
    ):
        name = _text(name)
        if name in places or key in places.values():
            raise ValueError("Ambiguous pricing region.")
        places[name] = key
    regions = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    return {x["code"]: places.get(x["name"]) for x in regions if x["cloud"] == "Public"}


def _tables(html):
    return [
        re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.DOTALL)
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL)
    ]


def _prices(domain, balancer):
    locations = _regions(domain)
    if locations != _regions(balancer):
        raise ValueError("Check the two pricing region lists.")
    rows = _tables(domain)
    if tuple(map(_text, rows[0][1:])) != TIERS or "charged per hour" not in _text(
        domain
    ):
        raise ValueError("Check the managed domain billing tiers and units.")
    (instance,) = [r for r in rows if r and _text(r[0]) == "Managed domain 4"]
    domains = {
        tier: _amount(cell) for tier, cell in zip(TIERS, instance[1:], strict=True)
    }
    rows = _tables(balancer)
    labels = [[_text(c) for c in row] for row in rows[:5]]
    if labels != [
        ["Standard Load Balancer", "Regional Tier Price", "Global Tier Price"],
        ["First 5 rules", "$- /hour", "$- /hour"],
        ["Additional rules", "$- /rule/hour", "$- /rule/hour"],
        ["Inbound NAT rules", "Free", "Free"],
        ["Data processed (GB)", "$- per GB", "No additional charge*"],
    ]:
        raise ValueError("Review Standard Load Balancer rules and traffic.")
    prices = {}
    for column, tier in enumerate(("Standard", "Global"), 1):
        prices[tier + BUNDLE] = _amount(rows[1][column])
        prices[tier + OVER] = _amount(rows[2][column])
    prices[TRAFFIC] = _amount(rows[4][1])
    # The common Global primary must equal the regional selling price
    # in every listed public region before it can price the shared meter.
    for meter, rates in prices.items():
        values = {rates[code] for code in locations.values() if code in rates}
        if len(values) != 1 or next(iter(values)) <= 0:
            raise ValueError("Review regional prices for " + meter)
        prices[meter] = values.pop()
    return locations, domains, prices


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {checks,response}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response),failures=[];
const payload=Items=>JSON.stringify({...page,Count:Items.length,Items});
const rejected=fn=>{try{fn();}catch{return true;}return false;};
for(const {service,region,sku,unit,quantity,usage,filter,indices,conflict,rate,cost} of checks) {
  const row={id:"sample",name:"Example",service,region,sku,unit,quantity,usage,included:0};
  const domain=service==="Entra Domain Services";
  let stage="request";
  try {
    if (!filter) {
      if(!rejected(()=>retail.request(row))) throw Error();
      continue;
    }
    const params=new URL(retail.url(retail.request(row))).searchParams;
    if(params.get("$filter")!==filter || params.get("meterRegion")!==(domain?null:"'primary'") ||
      params.get("api-version")!=="2023-01-01-preview" || params.get("currencyCode")!=="'USD'") throw Error();
    const own=indices.map(i=>page.Items[i]);
    stage="retail match";
    if (conflict) {
      if(!rejected(()=>retail.read(row,payload(own)))) throw Error();
      continue;
    }
    const quote=retail.read(row,payload(own));
    if(quote.matchedMeter!==own[0].meterId || quote.rate!==Number(rate) ||
       (quote.primaryRegion==="Global")!==!own[0].isPrimaryMeterRegion) throw Error();
    stage="wrong offer";
    const wrong=page.Items.filter(x=>x.armRegionName===region && x.isPrimaryMeterRegion &&
      x.serviceName===own[0].serviceName && x.meterName!==own[0].meterName);
    for(const other of wrong) {
      if(!rejected(()=>retail.read(row,payload([other])))) throw Error();
    }
    stage="cost";
    const subtotal=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
    if(subtotal.total!==cost) throw Error();
  }catch(err){failures.push(region+" / "+sku+" / "+stage+" "+err.message);}
}
process.stdout.write(JSON.stringify(failures));
"""


def _check(records, items, region, tier, meter, sku, unit, apiunit, rate):
    domain = unit == "domain-hour"
    check = {
        "service": "Entra Domain Services" if domain else BALANCER,
        "region": region,
        "sku": sku,
        "unit": unit,
    }
    if rate is None:
        return check
    indices = [records[meter, region]]
    local = items[indices[0]]
    if (
        local["skuName"] != tier
        or local["unitOfMeasure"] != apiunit
        or local["retailPrice"] != rate
    ):
        raise ValueError("Price or unit mismatch for " + meter + " / " + region)
    area = f"armRegionName eq '{region}'"
    conflict = False
    if domain:
        area = f"({area} or armRegionName eq 'Global')"
        indices.append(records[meter, "Global"])
        primary = items[indices[-1]]
        if not local["isPrimaryMeterRegion"]:
            if primary["meterId"] != local["meterId"] or primary["retailPrice"] != rate:
                raise ValueError("Conflicting domain primary.")
            conflict = primary["effectiveStartDate"] != local["effectiveStartDate"]
    service = DOMAIN if domain else BALANCER
    query = (
        f"{area} and priceType eq 'Consumption' and serviceName eq '{service}' and "
        f"productName eq '{service}' and skuName eq '{tier}' and meterName eq '{meter}'"
    )
    quantity, usage = {
        "domain-hour": (3, 117),
        "rule bundle-hour": (1, 5),
        "rule-hour": (3, 2),
        "GB processed": (1, 25.5),
    }[unit]
    cents = int(
        (Decimal(str(usage)) * quantity * rate * 100).quantize(
            Decimal(1), rounding=ROUND_HALF_UP
        )
    )
    check.update(
        filter=query,
        indices=indices,
        conflict=conflict,
        rate=str(rate),
        quantity=quantity,
        usage=usage,
        cost=cents,
    )
    return check


def verify(domain, balancer, response):
    locations, domains, prices = _prices(domain, balancer)
    page = json.loads(response, parse_float=Decimal)
    items = page["Items"]
    if not items or len(items) != page["Count"] or page["NextPageLink"] is not None:
        raise ValueError("Expected a complete price page.")
    records = {}
    for i, item in enumerate(items):
        service = item["serviceName"]
        if (
            item["productName"] != service
            or item["productId"]
            != {DOMAIN: "DZH318Z0BQFM", BALANCER: "DZH318Z0BNXH"}[service]
        ):
            raise ValueError("Unexpected product identity.")
        key = item["meterName"], item["armRegionName"]
        if key in records:
            raise ValueError("Ambiguous retail record.")
        records[key] = i
    checks = []
    for tier, rates in domains.items():
        for name in ("User Forest", "Resource Forest"):
            if tier == "Standard" and name == "Resource Forest":
                continue
            meter = tier + " " + name
            sku = tier if tier == "Standard" else tier + " " + name.lower()
            for region, code in locations.items():
                price = rates.get(code) if (meter, region) in records else None
                checks.append(
                    _check(
                        records,
                        items,
                        region,
                        tier,
                        meter,
                        sku,
                        "domain-hour",
                        "1/Hour",
                        price,
                    )
                )
    eligible = sum("filter" in c for c in checks)
    conflicts = sum(bool(c.get("conflict")) for c in checks)
    omitted = len(checks) - eligible
    if eligible <= conflicts:
        raise ValueError("No valid domain comparisons.")
    for tier in ("Standard", "Global"):
        for suffix, label, unit, apiunit in [
            (BUNDLE, " first 5 rules", "rule bundle-hour", "1 Hour"),
            (OVER, " additional rules only", "rule-hour", "1/Hour"),
        ]:
            checks.append(
                _check(
                    records,
                    items,
                    "Global",
                    tier,
                    tier + suffix,
                    tier + label,
                    unit,
                    apiunit,
                    prices[tier + suffix],
                )
            )
    checks.append(
        _check(
            records,
            items,
            "Global",
            "Standard",
            TRAFFIC,
            "Standard",
            "GB processed",
            "1 GB",
            prices[TRAFFIC],
        )
    )
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Unverified comparisons - " + ", ".join(failures[:10]))
    print(
        f"Entra Domain Services matched {eligible - conflicts}/{eligible} eligible forest-region pairs. "
        f"Held {conflicts} conflicting dates, rejected {omitted} missing combinations. "
        "Verified five Load Balancer meters against the public regional tables."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--live", action="store_true", required=True)
    cli.parse_args()
    try:
        verify(
            load(ROOT + "microsoft-entra-ds/", "text/html"),
            load(ROOT + "load-balancer/", "text/html"),
            _retail(),
        )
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
