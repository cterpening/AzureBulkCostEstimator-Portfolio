"""Opt-in USD check for the site's fictional first-charge examples.

python check_guide_prices.py --live [--batch 1 | --candidates]
Only fixed catalog dimensions go to Microsoft. No plans or price files.
"""

import argparse
import json
import subprocess
import time
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, load


def planner(task, data=None):
    result = subprocess.run(
        [
            "node",
            "-e",
            (
                "const g=require('./check_guide_paths.js');"
                "const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));"
                f"console.log(JSON.stringify(g.{task}(input)))"
            ),
        ],
        cwd=Path(__file__).resolve().parent,
        input=json.dumps(data),
        capture_output=True,
        encoding="utf-8",
        timeout=45,
        check=False,
    )
    if result.returncode:
        raise ValueError("Could not validate the example paths in the local planner.")
    data = json.loads(result.stdout)
    if task == "cases":
        for case in data:
            validate_conversion(case)
    return data


# Independent planner-to-API pack sizes for the pinned example offers.
# All other examples use one retail unit per input unit.
CONVERSION = {
    "SQL Database": ("1 Hour", 2, 1),
    "Functions": ("10", 100000, 1),
    "Container Instances": ("1 Hour", 1, 3600),
    "Azure Local": ("1/Day", 30, 1),
    "Update Manager": ("1/Month", 1, 31),
    "PostgreSQL Flexible Server": ("1 Hour", 2, 1),
    "SQL Managed Instance": ("1 Hour", 4, 1),
    "SQL Elastic Pool": ("1 Hour", 2, 1),
    "Managed Redis": ("1 Hour", 2, 1),
    "DocumentDB": ("1 Hour", 2, 1),
    "Azure Files": ("1 GiB/Hour", 730, 1),
    "NetApp Files": ("1 GiB/Hour", 730, 1),
    "Microsoft Fabric": ("1 Hour", 2, 1),
    "DDoS Protection": ("1 Hour", 730, 1),
    "Firewall Manager": ("1 Hour", 730, 1),
    "Integration Accounts": ("1/Month", 1, 730),
    "Event Grid": ("100K", 10, 1),
    "Relay": ("1 Hour", 730, 1),
    "Digital Twins": ("1K", 1000, 1),
    "IoT Central": ("1/Hour", 730, 1),
}


def validate_conversion(case):
    name = case["row"]["service"]
    rule = case.get("rule", {})
    unit = rule.get("apiUnit")
    expected = CONVERSION.get(name, (unit, 1, 1))
    if (unit, rule.get("multiplier", 1), rule.get("priceUnits", 1)) != expected:
        raise ValueError("Unexpected unit conversion for " + name)
    grant = rule["thresholds"][0] if rule.get("publishedGrant") else 0
    if grant != (4000 if name == "Logic Apps" else 0):
        raise ValueError("Unexpected grant outside API tiers for " + name)


def groups(rules):
    # Combine only identical region/primary searches. Include all matching
    # units, products, tiers and IDs until the normal planner can check them.
    filters = defaultdict(dict)
    for o in rules:
        region = o["row"]["region"]
        if region == "Nonregional":
            region = ""
        if o["vm"]:
            clause = "armSkuName eq 'Standard_D2s_v5'"
        else:
            clause = "meterName eq '" + o["rule"]["meter"].replace("'", "''") + "'"
        key = "pair" if o.get("rule", {}).get("regionalPair") else region
        filters[key].setdefault(clause, []).append(o)
    for region, by_clause in filters.items():
        for i in range(0, len(by_clause), 15):
            clauses = list(by_clause)[i : i + 15]
            loc = (
                "(armRegionName eq 'Global' or armRegionName eq 'eastus')"
                if region == "pair"
                else "armRegionName eq '" + region + "'"
            )
            where = (
                loc
                + " and priceType eq 'Consumption' and ("
                + " or ".join(clauses)
                + ")"
            )
            params = {
                "api-version": "2023-01-01-preview",
                "currencyCode": "'USD'",
                "$filter": where,
            }
            if region != "pair":
                params["meterRegion"] = "'primary'"
            yield (
                [o for c in clauses for o in by_clause[c]],
                RETAIL + "?" + urlencode(params),
            )


def monthly(case, schedule):
    """Independently extend API prices at native tier boundaries, round once."""
    row = case["row"]
    rule = case.get("rule", {})
    units = Decimal(str(row["usage"])) * row["quantity"]
    if rule.get("publishedGrant"):
        units = max(0, units - Decimal(str(rule["thresholds"][0])))
    units = units * rule.get("multiplier", 1) / Decimal(rule.get("priceUnits", 1))
    cost = Decimal(0)
    for tier in reversed(schedule):
        start = Decimal(str(tier["tierMinimumUnits"]))
        if units > start:
            cost += (units - start) * Decimal(str(tier["retailPrice"]))
            units = start
    return int((cost * 100).to_integral_value(rounding=ROUND_HALF_UP))


def read_page(url):
    for attempt in range(2):
        try:
            page = json.loads(load(url, "application/json"))
            if (
                page["NextPageLink"] is not None
                or type(page["Count"]) is not int
                or not isinstance(page["Items"], list)
                or page["Count"] != len(page["Items"])
            ):
                raise ValueError("Incomplete response. Check page size or pagination.")
            return page
        except HTTPError as exc:
            if attempt or exc.code != 429:
                raise
            delay = max(90, int(exc.headers.get("Retry-After", "90")))
            print(f"Throttled. Waiting {delay}s before one retry.", flush=True)
            time.sleep(delay)


def quote_candidates():
    # A name search can surface a new offer to investigate. It cannot prove
    # absence or establish the user's specific subscription entitlements.
    names = (
        "Azure Migrate",
        "Azure Catalyst",
        "Microsoft Entra ID",
        "Microsoft Entra Workload ID",
        "Entra ID",
        "Entra Workload ID",
        "Power BI Pro",
        "Microsoft Power BI Pro",
        "Azure Active Directory",
        "Microsoft Entra",
    )
    products = (
        "Azure Migrate",
        "Azure Catalyst",
        "Microsoft Entra ID",
        "Microsoft Entra Workload ID",
        "Power BI Pro",
    )
    filters = [f"serviceName eq '{name}'" for name in names]
    filters.extend(f"productName eq '{name}'" for name in products)
    params = {
        "api-version": "2023-01-01-preview",
        "currencyCode": "'USD'",
        "$filter": "priceType eq 'Consumption' and (" + " or ".join(filters) + ")",
    }
    page = read_page(RETAIL + "?" + urlencode(params))
    offers = {
        (i["serviceName"], i["productName"], i["meterName"], i["unitOfMeasure"])
        for i in page["Items"]
    }
    print(
        f"{len(offers)} distinct results by service, product, meter and unit. Verify terms separately."
    )
    for fields in sorted(offers):
        print(" / ".join(fields))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--batch", type=int, help="Check just one numbered request.")
    mode.add_argument(
        "--candidates",
        action="store_true",
        help="List possible meter names for the four guides requiring quotes.",
    )
    args = parser.parse_args()
    if args.candidates:
        try:
            quote_candidates()
        except (URLError, ValueError, KeyError, TimeoutError) as exc:
            raise SystemExit(f"Candidate search incomplete. {exc}") from exc
        return
    batches = list(groups(planner("cases")))
    if args.batch is not None and not 1 <= args.batch <= len(batches):
        parser.error(f"Expected a batch from 1 to {len(batches)}.")
    passed = attempted = 0
    for index, (cases, url) in enumerate(batches, 1):
        if args.batch is not None and index != args.batch:
            continue
        if attempted:
            time.sleep(35)
        attempted += len(cases)
        print(
            f"Batch {index}/{len(batches)}. Examples to check · {len(cases)}",
            flush=True,
        )
        try:
            results = planner("check", {"page": read_page(url), "cases": cases})
            if len(results) != len(cases):
                raise ValueError("Unexpected number of results.")
            for case, result in zip(cases, results, strict=True):
                name = case["row"]["service"]
                if result.get("error"):
                    print(name, result["error"], flush=True)
                elif (
                    result["service"] != name
                    or monthly(case, result["schedule"]) != result["cents"]
                ):
                    print(name, "Cost or identity mismatch.", flush=True)
                else:
                    passed += 1
        except (URLError, ValueError, KeyError, TimeoutError) as exc:
            print(f"Batch {index} failed.", exc, flush=True)
        print(f"{passed}/{attempted} checked successfully so far.", flush=True)
    if not attempted or passed != attempted:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
