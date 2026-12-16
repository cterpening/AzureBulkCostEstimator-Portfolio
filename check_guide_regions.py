"""Audit the examples against Microsoft retail prices without saving any prices.

python check_guide_regions.py --live [--write] [--retry | --batch 1]
Read-only by default. --write regenerates public status metadata and a table.
Fixed examples use only the named billing location. Four quote-only guides
never go to Microsoft. Each other example is checked in every public region.
"""

import argparse
import json
import subprocess
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode

from check_guide_prices import RETAIL, monthly, read_page, validate_conversion

ROOT = Path(__file__).resolve().parent
CODES = {"verified": "V", "missing": "M", "held": "H", "unchecked": "-"}
# Restrict widely reused meter names to their exact product. All cases with
# ambiguous units, IDs, tiers or duplicate dates go through normal selection.
COMMON = {
    "B1",
    "vCore",
    "1 vCore",
    "B1MS",
    "Operations",
    "Type 1",
    "Standard Unit",
    "Standard Capacity",
    "LRS Data Stored",
    "Standard Server",
    "Standard Instance",
    "Standard Node",
    "Standard Data Processed",
    "Standard Deployment",
    "LRS Snapshots",
    "Standard Data Transfer Out",
    "Standard Base Unit",
    "LRS Class 1 Operations",
    "Standard Fixed Cost",
    "Standard User",
    "Standard App",
    "100 DWUs",
    "Compute Pool Capacity Usage CU",
    "Cold LRS Data Stored",
    "SSD LRS Provisioned Storage",
    "C1 Cache Instance",
}


def node(task, data=None):
    script = (
        "const r=require('./check_guide_regions.js');"
        "const data=JSON.parse(require('node:fs').readFileSync(0,'utf8'));"
        f"console.log(JSON.stringify(r.{task}(data)))"
    )
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        input=json.dumps(data),
        capture_output=True,
        encoding="utf-8",
        timeout=90,
        check=False,
    )
    if result.returncode:
        raise ValueError("Could not check the regional evidence with the planner.")
    return json.loads(result.stdout)


def eq(key, value):
    return key + " eq '" + value.replace("'", "''") + "'"


def clause(case):
    if case["vm"]:
        return "(serviceName eq 'Virtual Machines' and armSkuName eq 'Standard_D2s_v5')"
    rule = case["rule"]
    meter = eq("meterName", rule["meter"])
    if (
        rule["meter"] in {"Compute Pool Capacity Usage CU", "100 DWUs", "vCore"}
        and not case["fixed"]
    ):
        return (
            "("
            + eq("productName", rule["product"])
            + " and "
            + eq("skuName", rule["apiSku"])
            + " and "
            + meter
            + ")"
        )
    if rule["meter"] in COMMON and not case["fixed"]:
        return "(" + eq("productName", rule["product"]) + " and " + meter + ")"
    return meter


def batches(cases, *, retry=False):
    # Avoid one request per region. Group only matching billing searches
    # and retain all dimensions, including all tiers for a regional pair.
    searches = {}
    for case in cases:
        validate_conversion(case)
        rule = case.get("rule", {})
        fixed = case["row"]["region"] if case["fixed"] else None
        pair = bool(rule.get("regionalPair"))
        searches.setdefault((fixed, pair), {}).setdefault(clause(case), []).append(case)
    for (fixed, _), groups in searches.items():
        batch = []
        limit = 5 if retry else (14 if fixed else 10)
        predicates = weight = 0
        for expr, entries in groups.items():
            count = expr.count(" eq ")
            first = entries[0]
            rule = first.get("rule", {})
            tiers = 1 + len(rule.get("thresholds", []))
            # Bound query complexity and reduce the chance of pagination.
            pages = 0 if fixed else (6 if first["vm"] else tiers)
            if batch and (predicates + count > limit or weight + pages > 8):
                yield batch
                batch = []
                predicates = weight = 0
            predicates += count
            weight += pages
            batch.extend(entries)
        if batch:
            yield batch


def url_for(cases):
    expressions = list(dict.fromkeys(clause(c) for c in cases))
    filters = ["priceType eq 'Consumption'"]
    first = cases[0]
    if first["fixed"]:
        region = first["row"]["region"]
        filters.append(eq("armRegionName", "" if region == "Nonregional" else region))
    filters.append("(" + " or ".join(expressions) + ")")
    params = {
        "api-version": "2023-01-01-preview",
        "currencyCode": "'USD'",
        "$filter": " and ".join(filters),
    }
    if not first.get("rule", {}).get("regionalPair"):
        params["meterRegion"] = "'primary'"
    return RETAIL + "?" + urlencode(params)


def evaluate(cases, page, codes):
    by_name = {c["row"]["service"]: c for c in cases}
    results = node("examine", {"cases": cases, "page": page})
    statuses = {}
    for result in results:
        service = result["service"]
        region = result["region"]
        case = by_name[service]
        key = service, region
        if key in statuses or result["status"] not in CODES:
            raise ValueError("Unexpected regional result.")
        status = result["status"]
        if (
            status == "verified"
            and monthly(case, result["schedule"]) != result["cents"]
        ):
            raise ValueError(
                "Independent cost mismatch for " + service + " in " + region
            )
        statuses[key] = status
    expected = {
        (c["row"]["service"], region)
        for c in cases
        for region in ([c["row"]["region"]] if c["fixed"] else codes)
    }
    if set(statuses) != expected:
        raise ValueError("Missing or extra regional results.")
    return statuses


def fetch(cases, codes, wait):
    # Never treat a truncated page as proof of a match or absence. Repeat
    # with smaller filters until each subquery fits in a single complete page.
    wait()
    try:
        page = read_page(url_for(cases))
    except (ValueError, URLError, TimeoutError) as exc:
        filters = list(dict.fromkeys(clause(c) for c in cases))
        if len(filters) > 1 and (
            getattr(exc, "code", None) == 400 or "pagination" in str(exc)
        ):
            # Repeated requests for one VM size or one shared service meter
            # stay together even if they participate in several guides.
            left = set(filters[: len(filters) // 2])
            first = [c for c in cases if clause(c) in left]
            second = [c for c in cases if clause(c) not in left]
            print(f"Splitting {len(cases)} cases into smaller queries.", flush=True)
            return fetch(first, codes, wait) | fetch(second, codes, wait)
        print(
            f"Could not obtain a complete response ({type(exc).__name__}).", flush=True
        )
        return unknown(cases, codes)
    return evaluate(cases, page, codes)


def unknown(cases, codes):
    return {
        (c["row"]["service"], region): "unchecked"
        for c in cases
        for region in ([c["row"]["region"]] if c["fixed"] else codes)
    }


def counts(statuses):
    totals = Counter(statuses.values())
    return ", ".join(f"{totals[k]} {k}" for k in CODES if totals[k])


def resume(catalog, date):
    prior = node("existing")
    if prior["date"] != date:
        raise ValueError("Only retry today's snapshot. Start a new audit instead.")
    statuses = {(service, region): status for service, region, status in prior["rows"]}
    pending = {name for (name, _), state in statuses.items() if state == "unchecked"}
    cases = [
        case for case in catalog["definitions"] if case["row"]["service"] in pending
    ]
    # Reduce the batch size after an incomplete request. Keep conventional
    # Linux instances together so one size query covers all compute guides.
    runs = [
        batch
        for vm in (True, False)
        for batch in batches([c for c in cases if bool(c["vm"]) == vm], retry=True)
    ]
    return statuses, runs


def audit(catalog, chosen=None, retry_date=None, checkpoint=None):
    if retry_date:
        statuses, runs = resume(catalog, retry_date)
    else:
        statuses, runs = {}, list(batches(catalog["definitions"]))
    codes = catalog["codes"]
    if checkpoint and not retry_date:
        statuses = unknown(catalog["definitions"], codes)
    if chosen is not None and not 1 <= chosen <= len(runs):
        raise ValueError(f"Use a batch from 1 to {len(runs)}.")
    started = False

    def wait():
        nonlocal started
        if started:
            time.sleep(65 if retry_date else 30)
        started = True

    for index, cases in enumerate(runs, 1):
        if chosen is not None and chosen != index:
            continue
        print(
            f"Batch {index}/{len(runs)} from {cases[0]['row']['service']}", flush=True
        )
        result = fetch(cases, codes, wait)
        if retry_date:
            result = {
                key: status
                for key, status in result.items()
                if statuses[key] == "unchecked"
            }
        statuses.update(result)
        if checkpoint:
            checkpoint(statuses)
        print(counts(result), flush=True)
    return statuses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", required=True, action="store_true")
    parser.add_argument(
        "--write",
        action="store_true",
        help="Refresh status metadata and regional report.",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--retry",
        action="store_true",
        help="Retry unchecked examples from today's snapshot.",
    )
    mode.add_argument("--batch", type=int, help="Run one numbered query group.")
    args = parser.parse_args()
    if args.batch is not None and args.write:
        parser.error("A single batch cannot replace the full report.")
    catalog = node("catalog")
    date = datetime.now(UTC).date().isoformat()
    checkpoint = None
    if args.write:
        from render_guide_regions import write

        def checkpoint(results):
            write(catalog, results, date)

    statuses = audit(catalog, args.batch, date if args.retry else None, checkpoint)
    print(counts(statuses), flush=True)
    if "unchecked" in statuses.values():
        raise SystemExit(1)


if __name__ == "__main__":
    main()
