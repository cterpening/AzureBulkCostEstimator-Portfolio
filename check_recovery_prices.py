"""Cross-check recovery fees, source-region traffic and GPv2 against Microsoft.

Run python check_recovery_prices.py --live. No plan, credential or disk cache.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_storage_prices import REGIONS
from check_time_meters import PRICING, _amount, _text
from check_workflow_storage_prices import blob_prices

# Group by the source and confirmed route, never by the Internet billing zone.
# A new Azure region must be classified before it can receive a lookup.
CONTINENTS = {
    "North America": "canadacentral canadaeast centralus eastus eastus2 mexicocentral northcentralus southcentralus westcentralus westus westus2 westus3",
    "Europe": "austriaeast belgiumcentral denmarkeast francecentral francesouth germanynorth germanywestcentral italynorth northeurope norwayeast norwaywest polandcentral spaincentral swedencentral switzerlandnorth switzerlandwest uksouth ukwest westeurope",
    "Asia": "centralindia eastasia indiasouthcentral indonesiacentral japaneast japanwest koreacentral koreasouth malaysiawest southeastasia southeastasia3 southindia taiwannorth westindia",
    "Oceania": "australiacentral australiacentral2 australiaeast australiasoutheast newzealandnorth",
    "Middle East and Africa": "israelcentral qatarcentral saudiarabiaeast southafricanorth southafricawest uaecentral uaenorth",
    "South America": "brazilsouth brazilsoutheast chilecentral",
}


def rates():
    html = load(PRICING + "bandwidth/", "text/html")
    (table,) = [
        t
        for t in re.findall(r"<table\b.*?</table>", html, re.DOTALL)
        if _text(t).startswith("Intra-continental Data Transfer")
    ]
    regions = {}
    for tr in re.findall(r"<tr\b.*?</tr>", table, re.DOTALL):
        if "Between regions within" not in _text(tr):
            continue
        (raw,) = re.findall(r"data-amount='([0-9.]+)'", tr)
        if "per GB" not in _text(tr):
            raise ValueError("Check the inter-region billing basis.")
        for continent, codes in CONTINENTS.items():
            if "Between regions within " + continent in _text(tr):
                for code in codes.split():
                    if code in regions:
                        raise ValueError("Duplicate traffic region.")
                    regions[code] = Decimal(raw)
    html = load(PRICING + "site-recovery/", "text/html")
    (instance,) = [
        _amount(tr)["us-east"]
        for tr in re.findall(r"<tr\b.*?</tr>", html, re.DOTALL)
        if _text(tr).startswith("Azure Site Recovery to Azure Free")
        and "/month per instance" in _text(tr)
    ]
    html = load(PRICING + "storage/blobs/", "text/html")
    storage = blob_prices(html)
    for copy, body in re.findall(
        r'<div class="storage-table (lrs|zrs) flat">\s*<div[^>]*>\s*<table\b[^>]*>(.*?)</table>',
        html,
        re.DOTALL,
    ):
        if not _text(body).startswith(
            "Operations and data transfer Premium Hot Cool Cold Archive"
        ):
            continue
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", body, re.DOTALL):
            if not _text(tr).startswith(
                ("Read operations (per 10,000)", "Write operations (per 10,000)")
            ):
                continue
            cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.DOTALL)
            values = _amount(cells[2])
            for code, place in REGIONS.items():
                key = (copy.upper(), code, "Cool " + _text(tr).split()[0].lower())
                if storage.setdefault(key, values[place]) != values[place]:
                    raise ValueError("Ambiguous Cool operation price.")
    return instance, regions, storage


CHECK = r"""
const {page,regions}=JSON.parse(require("fs").readFileSync(0));
const r=require("./docs/plan-retail"), m=require("./docs/plan-model"), places=require("./docs/plan-regions");
const output=[];
for(const rule of r.rules) {
  const blob=rule.service==="Blob Storage" && rule.productId==="DZH318Z0BPH7";
  const transfer=rule.service==="Bandwidth" && rule.unit==="GB inter-region outbound";
  if(!blob && !transfer && rule.service!=="Site Recovery") continue;
  const regionList=blob? regions : transfer? places.entries.filter(p=>p.cloud==="Public").map(p=>p.code) : ["Global"];
  for(const region of regionList) {
    const row={id:"a",name:"Recovery",service:rule.service,sku:rule.sku,region,unit:rule.unit,
      quantity:1,usage:rule.thresholds?512123:blob?3.25:transfer?625:2.5,included:0,
      ...(rule.thresholds?{scope:"account"}:{})};
    const items=page.Items.filter(x=>x.armRegionName===region && x.skuName===rule.apiSku &&
      x.serviceName===rule.apiService && x.meterName===rule.meter &&
      (x.productName===rule.product || x.productName===rule.primaryProduct?.name));
    const out={region,sku:row.sku,unit:row.unit,service:row.service,apiSku:rule.apiSku,meter:rule.meter,
       count:items.length,observed:items[0]?.retailPrice,quantity:row.usage};
    try {
      const q=r.read(row,JSON.stringify({...page,Items:items,Count:items.length}));
      out.cents=m.calculate({name:"Recovery",budget:null,rows:[{...row,...q}]}).total;
    } catch(e){out.error=e.message;}
    output.push(out);
  }
}
console.log(JSON.stringify(output));"""


def verify():
    instance, regions, storage = rates()
    params = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "$filter": "priceType eq 'Consumption' and ("
            "(serviceName eq 'Bandwidth' and meterName eq 'Standard Inter-Region Data Transfer') or "
            "(serviceName eq 'Azure Site Recovery' and armRegionName eq 'Global') or "
            "((productName eq 'General Block Blob v2' or productName eq 'Blob Storage') and "
            "(armRegionName eq 'eastus' or armRegionName eq 'westeurope')))",
        }
    )
    page = json.loads(load(RETAIL + "?" + params, "application/json"))
    answers = _node(CHECK, {"page": page, "regions": list(REGIONS)})
    transfers = {r["region"] for r in answers if r["service"] == "Bandwidth"}
    if set(regions) != transfers:
        raise ValueError("Review the set of source regions.")
    mismatch, absent, accepted = [], [], []
    for row in answers:
        region = row["region"]
        quantity = Decimal(str(row["quantity"]))
        if row["service"] == "Bandwidth":
            if row["count"] != 1 or Decimal(str(row["observed"])) != regions[region]:
                if "No verified public price" not in row.get("error", ""):
                    raise ValueError(
                        "Hold the missing or conflicting route in " + region
                    )
                (mismatch if row["count"] else absent).append(region)
                continue
            expected = regions[region] * quantity
        elif row["service"] == "Site Recovery":
            expected = instance * quantity
        else:
            tier, copy = row["apiSku"].split()
            if row["unit"] == "GB-month":
                expected = sum(
                    storage[copy, region, i] * n
                    for i, n in enumerate((51200, 460800, 123))
                )
            else:
                op = ("Cool " if tier == "Cool" else "") + (
                    "read" if "Read" in row["meter"] else "write"
                )
                expected = storage[copy, region, op] * quantity
        if row.get("cents") != (expected * 100).quantize(Decimal(1), ROUND_HALF_UP):
            raise ValueError(
                f"Review {region} {row['sku']} {row['unit']} {row.get('error', 'price discrepancy')}"
            )
        accepted.append(row)
    if len(answers) != len(transfers) + 1 + 18 * len(REGIONS):
        raise ValueError("Check recovery scope.")
    print(
        f"Verified Site Recovery, {18 * len(REGIONS)} GPv2 combinations and {len(accepted) - 1 - 18 * len(REGIONS)} intra-continental source regions."
    )
    print("Conflicting routes held:", ", ".join(sorted(mismatch)))
    print("Missing routes held:", ", ".join(sorted(absent)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.parse_args()
    try:
        verify()
    except HTTPError as e:
        raise SystemExit(
            f"HTTP {e.code}. Retry after {e.headers.get('Retry-After', 'a delay')}."
        ) from None
