"""Check the public network charges in memory against Microsoft. Run with --live."""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text

# Link the wording and unit on the published table to a planner offer.
# Only the second cell of an AVNM billing row is the price. Its worked
# example has two other amounts, which must never be treated as rates.
LABELS = {
    "route-server": {
        "Azure Route Server": "Route Server deployment",
        "Routing Infrastructure Unit *": "Additional routing units",
        "Azure Route Server with Route-maps Deployed": "Deployment with route maps",
        "NVA Connection with Route-maps Applied": "NVA route maps",
        "VPN S2S Connection Unit 2": "VPN S2S connections",
        "ExpressRoute Connection Unit 3": "ExpressRoute connections",
    },
    "virtual-network-manager": {
        "Subscription-based billing": "Subscription billing",
        "Virtual network-based billing": "Virtual network billing",
        "network verifier": "Network verifier",
        "IP address management": "IP address management",
    },
    "virtual-network": {
        "Inbound data transfer": "Regional peering inbound",
        "Outbound data transfer": "Regional peering outbound",
    },
}
GATEWAYS = [f"VpnGw{i}AZ" for i in range(1, 6)]


def tables():
    rates = {}
    for path in (*LABELS, "vpn-gateway"):
        html = load(PRICING + path + "/", "text/html")
        if path == "vpn-gateway":
            (selector,) = re.findall(
                r'<select[^>]+id="region-selector".*?</select>', html, re.DOTALL
            )
            codes = {
                _text(label): value
                for value, label in re.findall(
                    r'<option[^>]+value="([^"]+)"[^>]*>(.*?)</option>',
                    selector,
                    re.DOTALL,
                )
            }
        for raw in re.findall(r"<tr\b[^>]*>(.*?)</tr>", html, re.DOTALL):
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", raw, re.DOTALL)
            if not cells:
                continue
            name = _text(cells[0])
            if path == "vpn-gateway":
                if name not in GATEWAYS:
                    continue
                limits = ("250", "500", "1,000", "5,000", "10,000")
                i = GATEWAYS.index(name)
                for col, start, end in [
                    (3, 10, "30" if i < 3 else "100"),
                    (4, 128, limits[i]),
                ]:
                    detail = _text(cells[col])
                    if (
                        f"1-{start}: Included" not in detail
                        or f"{start + 1}-{end}:" not in detail
                        or "/hour" not in detail
                    ):
                        raise ValueError("Check VPN overages and SKU limits.")
                for col, unit in [
                    (1, "gateway-hour"),
                    (3, "S2S tunnel-hour"),
                    (4, "P2S connection-hour"),
                ]:
                    if (name, unit) in rates:
                        raise ValueError("Ambiguous gateway table.")
                    rates[name, unit] = _amount(cells[col])
                continue
            if path == "virtual-network" and len(cells) != 2:
                continue  # Cross-region transfers use a separate zone table.
            if path == "virtual-network-manager":
                name = name.removeprefix("Azure Virtual Network Manager ").split(
                    " Default"
                )[0]
            sku = LABELS[path].get(name)
            if not sku:
                continue
            unit = (
                "per GB"
                if path == "virtual-network"
                else "per reachability analysis run"
                if sku == "Network verifier"
                else "hour"
            )
            if unit not in _text(cells[1]):
                raise ValueError("Check the unit for " + name)
            prices = _amount(cells[1])
            commercial = {v for k, v in prices.items() if not k.startswith("usgov-")}
            if len(commercial) != 1 or (sku, "") in rates or "us-east" not in prices:
                raise ValueError("Check Global pricing for " + name)
            rates[sku, ""] = prices["us-east"]
    if len(rates) != 27:
        raise ValueError("Confirm all 27 table entries. Found " + str(list(rates)))
    return rates, codes


def page(skus, include_global):
    filters = [f"skuName eq '{sku}'" for sku in skus]
    filters.append(
        "(skuName eq 'Basic' and (meterName eq 'P2S Connection' or meterName eq 'S2S Connection'))"
    )
    products = ["(productName eq 'VPN Gateway' and (" + " or ".join(filters) + "))"]
    if include_global:
        products.extend(
            f"productName eq '{name}'"
            for name in (
                "Azure Route Server",
                "Azure Virtual Network Manager",
                "Virtual Network Peering",
            )
        )
    params = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and (" + " or ".join(products) + ")",
        }
    )
    data = json.loads(load(RETAIL + "?" + params, "application/json"))
    if data["NextPageLink"] or data["Count"] != len(data["Items"]):
        raise ValueError("Expected one complete price response.")
    return data


CHECK = r"""
const {page,cases}=JSON.parse(require("fs").readFileSync(0));
const retail=require("./docs/plan-retail.js"), model=require("./docs/plan-model.js");
let ok=0, paired=0, held=0;
const failures=[];
for(const {row,expected} of cases) {
  const r=retail.options(row.service).find(r=>r.sku===row.sku && r.unit===row.unit);
  const partner=r.pairRegion||"Global";
  const Items=page.Items.filter(m=>m.productName===r.product && m.meterName===r.meter &&
    [row.region,partner].includes(m.armRegionName) && (r.sharedSku?
      (m.skuName===r.apiSku && m.armRegionName===row.region || m.skuName===r.sharedSku && m.isPrimaryMeterRegion):
      m.skuName===r.apiSku));
  let stage="request";
  try {
    const url=new URL(retail.url(retail.request(row)));
    const filter=url.searchParams.get("$filter");
    if(!filter.includes("skuName eq '"+r.apiSku+"'") || r.sharedSku && !filter.includes("skuName eq 'Basic'")) throw Error("URL");
    stage="pair";
    const result=retail.read(row,JSON.stringify({...page,Items,Count:Items.length}));
    stage="price";
    const priced={...row,...result};
    if (expected===null || model.calculate({name:"Network",budget:null,rows:[priced]}).total!==expected) throw Error("Unexpected amount");
    if(result.primaryRegion) paired++;
    ok++;
  } catch(e) {
    if (expected===null && stage==="request") {held++;continue;}
    const local=Items.find(m=>m.skuName===r.apiSku && m.armRegionName===row.region);
    const primary=Items.find(m=>m.meterId===local?.meterId && m.isPrimaryMeterRegion);
    if(stage==="pair" && local?.isPrimaryMeterRegion===false && primary &&
      (local.effectiveStartDate!==primary.effectiveStartDate || local.effectiveEndDate!==primary.effectiveEndDate)) {held++;continue;}
    failures.push([r.sku,r.unit,row.region,stage,e.message]);
  }
}
console.log(JSON.stringify({ok,paired,held,failures}));
"""


def verify():
    rates, codes = tables()
    offers, locations = _node("""console.log(JSON.stringify([
        require('./docs/retail-network.js').filter(r=>r.product!=="VPN Gateway Bandwidth" && ["VPN Gateway","Virtual Network Manager","Route Server","Virtual Network Peering"].includes(r.service)),
        require('./docs/plan-regions.js').entries.filter(r=>r.cloud==="Public")
    ]))""")
    if len(offers) != 23 or len(locations) != 60:
        raise ValueError("Review the current offer or region list.")
    for skus, first in [(GATEWAYS[:3], True), (GATEWAYS[3:], False)]:
        tests = []
        for rule in offers:
            sku, unit = rule["sku"], rule["unit"]
            vpn = rule["service"] == "VPN Gateway"
            if (vpn and sku not in skus) or (not first and not vpn):
                continue
            for loc in locations if vpn else [{"code": "Global"}]:
                rate = rates[sku, unit if vpn else ""]
                if vpn:
                    rate = rate.get(codes.get(loc["name"]))
                    if (
                        rate is None
                        and loc["status"] != "Preview"
                        and loc["code"] != "brazilsoutheast"
                    ):
                        raise ValueError("Check VPN pricing for " + loc["name"])
                expected = (
                    int(
                        (rate * 100 * 2000).quantize(Decimal(1), rounding=ROUND_HALF_UP)
                    )
                    if rate is not None
                    else None
                )
                row = {
                    "id": "net",
                    "name": "Example",
                    "service": rule["service"],
                    "sku": sku,
                    "unit": unit,
                    "region": loc["code"],
                    "quantity": 2,
                    "usage": 1000,
                    "included": 0,
                }
                tests.append({"row": row, "expected": expected})
        response = page(skus, first)
        if not first and any(
            m["skuName"] in skus
            and m["meterName"] in ("P2S Connection", "S2S Connection")
            for m in response["Items"]
        ):
            raise ValueError(
                "Review newly available VpnGw4AZ or VpnGw5AZ connection records."
            )
        result = _node(CHECK, {"page": response, "cases": tests})
        failures = result.pop("failures")
        print(skus, result, flush=True)
        if failures:
            print(len(failures), "unresolved locations. First examples:", failures[:3])
            raise ValueError(
                "Check primary regions, offer identities and billing amounts."
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        verify()
    except HTTPError as error:
        raise SystemExit(
            f"Microsoft HTTP {error.code}. Retry after {error.headers.get('Retry-After', 'a delay')}."
        ) from None
