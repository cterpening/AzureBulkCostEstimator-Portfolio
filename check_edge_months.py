"""Check Azure Local and IoT Central fixed periods against live Microsoft data.

Run python check_edge_months.py --live with Node installed. Two pricing
pages and one Retail API response stay in memory. No plan or cache is read.
"""

import argparse
import json
import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.error import HTTPError
from urllib.parse import urlencode

from check_analytics_prices import RETAIL, _node, load
from check_time_meters import PRICING, _amount, _text

LOCAL = "Azure Local"
CENTRAL = "IoT Central"
LOCAL_METERS = ("Standard Monthly Service Fee", "L2 - Standard Monthly Service Fee")
TIERS = ("Standard Tier 0", "Standard Tier 1", "Standard Tier 2")
OVERAGE = "Standard Overage Messages ST0"


def _retail():
    query = urlencode(
        {
            "currencyCode": "'USD'",
            "api-version": "2023-01-01-preview",
            "meterRegion": "'primary'",
            "$filter": "armRegionName eq 'Global' and priceType eq 'Consumption' and "
            "(serviceName eq 'Azure Local' or serviceName eq 'IoT Central')",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


def _table(html, header):
    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.DOTALL):
        rows = [
            re.findall(r"<t[hd]\b[^>]*>(.*?)</t[hd]>", row, re.DOTALL)
            for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.DOTALL)
        ]
        if rows and [_text(cell) for cell in rows[0]] == header:
            yield from rows[1:]


def _price(cell, period):
    values = _amount(cell)
    if not _text(cell).endswith(period) or "us-east" not in values:
        raise ValueError("Check the pricing period and region coverage.")
    rate = values["us-east"]
    if not rate.is_finite() or rate <= 0 or any(v != rate for v in values.values()):
        raise ValueError("Expected a single positive rate across listed regions.")
    return rate, len(values)


def _published(local, central):
    prices = {}
    for label, timing, charge in _table(local, ["Instance", "Timing", "Price"]):
        if _text(timing) != "Monthly service fee":
            continue
        for level, meter in enumerate(LOCAL_METERS, 1):
            host = _text(label)
            if host.startswith("Azure Local ") and f"(L{level})" in host:
                if meter in prices:
                    raise ValueError("Ambiguous host fee.")
                prices[meter] = _price(charge, "/physical core/month")
    if "on a daily basis" not in _text(local):
        raise ValueError("Check the billing period for registered cores.")

    def row(title):
        (cells,) = [
            values
            for name, *values in _table(central, ["Pricing Tier", *TIERS])
            if _text(name).startswith(title)
        ]
        return cells

    for tier, cell in zip(TIERS, row("Price per device per month"), strict=True):
        prices[tier] = _price(cell, "per month")
    prices[OVERAGE] = _price(
        row("Overage pricing per 1K messages")[0], "per 1K messages"
    )
    free = row("Included free quantities per application")
    if len(free) != 3 or not all(_text(c).startswith("2 free devices ") for c in free):
        raise ValueError("Check the device allowance per application.")
    if "highest number of active devices" not in _text(central):
        raise ValueError("Check the hourly device count.")
    if set(prices) != {*LOCAL_METERS, *TIERS, OVERAGE}:
        raise ValueError("Missing a published pricing row.")
    return prices


# Two identical intervals priced with the same daily or hourly meter.
# The fixed window must be named explicitly in the user-facing SKU.
def _offers():
    for level, (meter, sku) in enumerate(
        zip(LOCAL_METERS, ("Standard", "L2 - Standard"), strict=True), 1
    ):
        label = f"L{level} Standard after trial"
        yield LOCAL, meter, sku, label, "physical core-day", "1/Day", 1, 16, 30
        yield (
            LOCAL,
            meter,
            sku,
            label + " (30 days)",
            "physical core-month",
            "1/Day",
            30,
            16,
            1,
        )
    for tier, hours in zip(TIERS, (730, 730, 744), strict=True):
        # Nine active devices per hour in one app, including the free pair.
        label = tier + " after two free devices per app"
        yield (
            CENTRAL,
            tier,
            "Standard",
            label,
            "device-hour",
            "1/Hour",
            1,
            1,
            (9 - 2) * hours,
        )
        yield (
            CENTRAL,
            tier,
            "Standard",
            label + f" ({hours} h)",
            "device-month",
            "1/Hour",
            hours,
            9 - 2,
            1,
        )
    yield (
        CENTRAL,
        OVERAGE,
        "Standard",
        "Tier 0 excess after pooled allowance",
        "1K excess messages",
        "1K",
        1,
        1,
        3,
    )


CHECK = r"""
const retail=require("./docs/plan-retail.js"),model=require("./docs/plan-model.js");
const {checks,response}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response), failed=[];
for (const {service,sku,unit,meter,apiSku,quantity,usage,rate,total} of checks) {
  try {
    const row={id:"sample",name:"Example",service,sku,unit,region:"Global",quantity,usage,included:0};
    const url=new URL(retail.url(retail.request(row))), p=url.searchParams;
    const filter="armRegionName eq 'Global' and priceType eq 'Consumption' and serviceName eq '"+service+
      "' and productName eq '"+service+"' and skuName eq '"+apiSku+"' and meterName eq '"+meter+"'";
    if (url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" || p.size!==4 ||
        p.get("api-version")!=="2023-01-01-preview" || p.get("currencyCode")!=="'USD'" ||
        p.get("meterRegion")!=="'primary'" || p.get("$filter")!==filter) throw Error();
    const Items=page.Items.filter(i=>i.meterName===meter && i.serviceName===service && i.skuName===apiSku);
    const quote=retail.read(row,JSON.stringify({...page,Items,Count:Items.length}));
    if (Items.length!==1 || quote.rate!==Number(rate) || quote.matchedMeter!==Items[0].meterId ||
        quote.source!=="lookup") throw Error();
    const calc=model.calculate({rows:[{...row,...quote}],name:"Example",budget:null});
    if(calc.total!==total || calc.missing || calc.rows[0].billed!==quantity*usage) throw Error();
  } catch {failed.push(sku+" / "+unit);}
}
process.stdout.write(JSON.stringify(failed));
"""


def verify(prices, response):
    data = json.loads(response, parse_float=Decimal, parse_int=Decimal)
    if data["NextPageLink"] or data["Count"] != len(data["Items"]):
        raise ValueError("Incomplete Retail API response.")
    checks = []
    for (
        service,
        meter,
        api_sku,
        label,
        unit,
        api_unit,
        factor,
        count,
        usage,
    ) in _offers():
        (item,) = [
            i
            for i in data["Items"]
            if i["serviceName"] == i["productName"] == service
            and i["meterName"] == meter
            and i["skuName"] == api_sku
        ]
        if item["unitOfMeasure"] != api_unit or item["armRegionName"] != "Global":
            raise ValueError("Unexpected unit or region for " + meter)
        amount = item["retailPrice"] * factor
        if (factor > 1 or meter == OVERAGE) and amount != prices[meter][0]:
            raise ValueError(
                "Published price differs from the selected period for " + meter
            )
        cents = (amount * count * usage * 100).quantize(
            Decimal(1), rounding=ROUND_HALF_UP
        )
        checks.append(
            {
                "service": service,
                "sku": label,
                "unit": unit,
                "meter": meter,
                "apiSku": api_sku,
                "quantity": count,
                "usage": usage,
                "rate": str(amount),
                "total": int(cents),
            }
        )
    failures = _node(CHECK, {"checks": checks, "response": response})
    if failures:
        raise ValueError("Planner validation failed for " + ", ".join(failures))
    print(
        f"Verified {len(checks)} offers against {sum(n for _, n in prices.values())} "
        "regional table entries. L1 and L2 use 30 days. IoT tiers 0, 1 and 2 use "
        "730, 730 and 744 hours. Tier 0 message excess is separate."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read public Microsoft prices.",
    )
    cli.parse_args()
    try:
        terms = _published(
            load(PRICING + "azure-local/", "text/html"),
            load(PRICING + "iot-central/", "text/html"),
        )
        verify(terms, _retail())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        raise SystemExit(
            f"Microsoft HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit("Check the Microsoft pricing page and API schema.") from exc
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
