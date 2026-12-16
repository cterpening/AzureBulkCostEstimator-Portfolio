"""Fetch one Linux VM compute rate from the public Azure Retail Prices API."""

import argparse
import json
import re
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from urllib.parse import urlencode

CACHE = Path(__file__).resolve().parent / ".price-cache" / "compute.json"
CACHE_LIFETIME = timedelta(hours=24)
MAX_BYTES = 256 * 1024
SKU = re.compile(r"Standard_([A-Z]{1,3})[1-9][0-9]{0,3}([a-z]{0,6})(?:_(v[1-9][0-9]?))?")


def unique_keys(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate JSON key.")
    return data


def reject_constant(_value):
    raise ValueError("Invalid JSON number.")


def decode(data):
    try:
        return json.loads(data.decode("utf-8"), parse_float=Decimal,
                          parse_constant=reject_constant, object_pairs_hook=unique_keys)
    except (ValueError, InvalidOperation, RecursionError) as exc:
        raise ValueError("Expected valid UTF-8 JSON with unique keys.") from exc


def timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z", value
    ):
        raise ValueError("Expected a UTC timestamp ending in Z.")
    return datetime.fromisoformat(value)


def rate(value):
    if type(value) not in (int, Decimal) or not 0 < value <= 1000:
        raise ValueError("Expected a positive hourly rate up to 1000 USD.")
    if value != Decimal(value).quantize(Decimal("0.000001")):
        raise ValueError("The estimator supports at most six decimal places.")
    return float(value)


def validate_query(region, sku):
    # The armRegionName field only covers the commercial cloud.
    # https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
    if isinstance(region, str) and region.lower().startswith(("usgov", "usdod", "china")):
        raise ValueError("Azure Retail Prices supports Commercial Cloud only. "
                         "Use an authorized quote for this region in the planner.")
    size = SKU.fullmatch(sku) if isinstance(sku, str) else None
    if not isinstance(region, str) or not re.fullmatch(r"[a-z][a-z0-9]{1,31}", region) or not size:
        raise ValueError("Use a lowercase region code and a conventional Standard size, "
                         "e.g. eastus and Standard_D2s_v5.")
    return size


def fetch(region, sku):
    validate_query(region, sku)
    query = urlencode({
        "api-version": "2023-01-01-preview",
        "currencyCode": "'USD'",
        "meterRegion": "'primary'",
        "$filter": f"serviceName eq 'Virtual Machines' and armRegionName eq '{region}' "
                   f"and priceType eq 'Consumption' and armSkuName eq '{sku}'",
    })
    # A fixed HTTPS host and a single request. Never follow redirects or page links.
    connection = HTTPSConnection("prices.azure.com", timeout=20)
    try:
        connection.request("GET", "/api/retail/prices?" + query, headers={"Accept": "application/json"})
        with connection.getresponse() as response:
            if response.status != 200:
                raise ValueError(f"Azure Retail Prices returned HTTP {response.status}.")
            if response.headers.get_content_type() != "application/json":
                raise ValueError("Expected a JSON response from Azure Retail Prices.")
            data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES or response.length:
                raise ValueError("Unexpected response size or incomplete download.")
            return decode(data)
    finally:
        connection.close()


def retail_items(page):
    if (not isinstance(page, dict)
            or page.get("BillingCurrency") != "USD"
            or page.get("CustomerEntityType") != "Retail"
            or page.get("CustomerEntityId") != "Default"):
        raise ValueError("Expected public USD retail prices.")
    items = page.get("Items")
    if ("NextPageLink" not in page or page["NextPageLink"] is not None
            or not isinstance(items, list) or type(page.get("Count")) is not int
            or page["Count"] != len(items)):
        raise ValueError("Expected one complete page of public USD retail prices.")
    return items


def select_rate(page, region, sku, now):
    # For conventional Standard sizes, D2s_v5 maps to D2s v5 in the Dsv5 series.
    # Positive matching excludes Windows, Spot, low priority and specialized products.
    family, features, version = validate_query(region, sku).groups("")
    product = f"Virtual Machines {family}{features}{version} Series"
    label = sku.removeprefix("Standard_").replace("_", " ")
    matches = []
    expected = {
        "serviceName": "Virtual Machines", "serviceFamily": "Compute",
        "armSkuName": sku, "armRegionName": region, "type": "Consumption",
        "currencyCode": "USD", "unitOfMeasure": "1 Hour",
    }
    for item in retail_items(page):
        if (not isinstance(item, dict) or any(item.get(k) != v for k, v in expected.items())
                or item.get("isPrimaryMeterRegion") is not True
                or type(item.get("tierMinimumUnits")) not in (int, Decimal)
                or item["tierMinimumUnits"] != 0
                or item.get("reservationTerm") is not None
                or not all(isinstance(item.get(k), str) and item[k].strip()
                           for k in ("productName", "meterName", "skuName"))):
            raise ValueError("Unexpected or incomplete VM price dimensions.")
        if (item["meterName"] != label or item["skuName"] not in (sku, label)
                or item["productName"].lower() != product.lower()):
            continue
        end = timestamp(item["effectiveEndDate"]) if "effectiveEndDate" in item else None
        if timestamp(item.get("effectiveStartDate")) > now or (end is not None and end <= now):
            raise ValueError("The VM rate is outside its effective period.")
        # Schema 1 records fetchedAt to whole seconds and cannot store an earlier offer end.
        if end is not None and end - now.replace(microsecond=0) < CACHE_LIFETIME:
            raise ValueError("This VM offer expires before the 24-hour cache window ends. "
                             "Paste the direct price response into the planner or refresh later.")
        price = rate(item.get("retailPrice"))
        if price != rate(item.get("unitPrice")):
            raise ValueError("Retail and unit prices disagree.")
        matches.append(price)
    if len(matches) != 1:
        raise ValueError("Expected exactly one standard Linux VM rate. Check the region and SKU.")
    return matches[0]


def fresh(region, sku, now):
    try:
        validate_query(region, sku)
        with CACHE.open("rb") as source:
            data = source.read(4097)
        if len(data) > 4096:
            return False
        entry = decode(data)
        if (not isinstance(entry, dict)
                or entry.keys() != {"schema", "region", "sku", "compute", "currency", "fetchedAt"}
                or type(entry["schema"]) is not int or entry["schema"] != 1
                or entry["region"] != region or entry["sku"] != sku or entry["currency"] != "USD"):
            return False
        rate(entry["compute"])
        return timedelta(0) <= now - timestamp(entry["fetchedAt"]) < CACHE_LIFETIME
    except (FileNotFoundError, ValueError):
        return False


def save(entry):
    CACHE.parent.mkdir(mode=0o700, exist_ok=True)
    pending = None
    try:
        with tempfile.NamedTemporaryFile("w", dir=CACHE.parent, encoding="utf-8", delete=False) as temporary:
            pending = Path(temporary.name)
            json.dump(entry, temporary, indent=2, allow_nan=False)
            temporary.write("\n")
        pending.replace(CACHE)
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--region", default="eastus", help="Azure Commercial Cloud region code (default eastus)")
    parser.add_argument("--sku", default="Standard_D2s_v5", help="VM size (default Standard_D2s_v5)")
    parser.add_argument("--refresh", action="store_true", help="Bypass the 24-hour local cache")
    args = parser.parse_args(argv)
    try:
        validate_query(args.region, args.sku)
    except ValueError as exc:
        parser.error(str(exc))
    try:
        if CACHE.parent.is_symlink() or CACHE.is_symlink() or CACHE.resolve() != CACHE:
            raise ValueError("The cache must be a local file in the project directory.")
        if not args.refresh and fresh(args.region, args.sku, datetime.now(UTC)):
            print("Reusing .price-cache/compute.json (under 24 hours old).")
            return 0
        page = fetch(args.region, args.sku)
        now = datetime.now(UTC)
        price = select_rate(page, args.region, args.sku, now)
        save({"schema": 1, "region": args.region, "sku": args.sku, "compute": price,
              "currency": "USD", "fetchedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ")})
    except (HTTPException, OSError, ValueError) as exc:
        print(f"Price setup failed. {exc}", file=sys.stderr)
        return 1
    print("Saved one Linux VM compute rate in .price-cache/compute.json.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
