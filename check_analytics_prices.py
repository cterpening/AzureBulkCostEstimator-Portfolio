"""Compare regional Analytics Logs PAYG and interactive retention to Microsoft.

Run python check_analytics_prices.py --live with Node.js available. The two
Microsoft responses and calculated amounts stay in memory. No inventory needed.
"""

import argparse
import json
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

PRICING = "https://azure.microsoft.com/en-us/pricing/details/monitor/"
RETAIL = "https://prices.azure.com/api/retail/prices"
INGEST = "Analytics Logs Data Ingestion"
RETAIN = "Analytics Logs Data Retention"
METERS = {
    INGEST: ("Analytics Logs PAYG (billing account)", "GB", "1 GB", [0, 5]),
    RETAIN: (
        "Analytics Logs interactive retention",
        "GB-month of interactive retention",
        "1 GB/Month",
        [0],
    ),
}


def load(url, content_type):
    with urlopen(url, timeout=30) as response:
        if response.headers.get_content_type() != content_type:
            raise ValueError("Unexpected Microsoft response type.")
        data = response.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Microsoft response exceeds 8 MiB.")
    return data.decode("utf-8")


def load_retail():
    query = urlencode(
        {
            "api-version": "2023-01-01-preview",
            "currencyCode": "'USD'",
            "$filter": "serviceName eq 'Log Analytics' and productName eq 'Log Analytics' "
            "and skuName eq 'Analytics Logs' and priceType eq 'Consumption' "
            f"and (meterName eq '{INGEST}' or meterName eq '{RETAIN}')",
        }
    )
    return load(RETAIL + "?" + query, "application/json")


class _Monitor(HTMLParser):
    """Use region display names to match prices, never guessed Azure slugs."""

    def __init__(self):
        super().__init__()
        self.locations = {}
        self.rates = {}
        self.region_select = self.allowance = False
        self.option = self.cell = self.paragraph = None
        self.cells = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "select":
            self.region_select = attrs.get("id") == "region-selector"
        elif tag == "option" and self.region_select:
            self.option = attrs.get("value")
            self.title = ""
        elif tag == "p":
            self.paragraph = ""
        elif tag == "tr":
            self.cells = []
            self.amount = None
        elif tag in ("td", "th"):
            self.cell = ""
        elif (
            tag == "span"
            and self.cell is not None
            and len(self.cells) == 3
            and self.cells[0] in {"Analytics Logs", "Interactive Retention"}
            and "data-amount" in attrs
        ):
            if self.amount is not None:
                raise ValueError("Multiple published prices in one cell.")
            self.amount = json.loads(
                attrs["data-amount"], parse_float=Decimal, parse_int=Decimal
            )["regional"]

    def handle_data(self, data):
        if self.option:
            self.title += data
        if self.cell is not None:
            self.cell += data
        if self.paragraph is not None:
            self.paragraph += data

    def handle_endtag(self, tag):
        if tag == "option" and self.option:
            name = " ".join(self.title.split())
            if (
                not name
                or name in self.locations
                or self.option in self.locations.values()
            ):
                raise ValueError("Ambiguous region name or selector.")
            self.locations[name] = self.option
            self.option = None
        elif tag == "select":
            self.region_select = False
        elif tag == "p" and self.paragraph is not None:
            text = " ".join(self.paragraph.split())
            if (
                text.startswith("3The first 5 GB/month per billing account")
                and "free" in text
            ):
                self.allowance = True
            self.paragraph = None
        elif tag in ("td", "th") and self.cell is not None:
            self.cells.append(" ".join(self.cell.split()))
            self.cell = None
        elif tag == "tr" and len(self.cells) >= 4:
            if self.cells[0] == "Analytics Logs" and self.cells[2] == "Pay-As-You-Go3":
                self._record(INGEST, "per GB")
            elif self.cells[:2] == ["Interactive Retention", "Analytics"]:
                self._record(RETAIN, "per GB per month")

    def _record(self, meter, unit):
        if not self.cells[3].endswith(unit) or not self.amount or meter in self.rates:
            raise ValueError("Check the published unit and table for " + meter)
        if any(
            not isinstance(v, Decimal) or not v.is_finite() or v <= 0
            for v in self.amount.values()
        ):
            raise ValueError("Invalid published rate for " + meter)
        self.rates[meter] = self.amount


# Recreate each exact planner query from a single broad API response.
# Per-service verification uses 25 gross GB or GB-months. The mixed
# ingestion group also totals 25 GB, sharing the same 5 GB allowance.
CHECK = r"""
const retail=require("./docs/plan-retail.js");
const model=require("./docs/plan-model.js");
const {response,checks}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
const page=JSON.parse(response);
const services=["Log Analytics","Monitor","Application Insights"];
const failed=[];
for (const {region,meter,unit,sku,paid,cents,blocked} of checks) {
  const ingestion=unit==="GB";
  const Items=page.Items.filter(r=>[region,"Global"].includes(r.armRegionName) &&
    r.serviceName==="Log Analytics" && r.productName==="Log Analytics" &&
    r.type==="Consumption" && r.skuName==="Analytics Logs" && r.meterName===meter);
  const result=JSON.stringify({...page,Items,Count:Items.length});
  const group=[];
  for (const [index,service] of services.entries()) {
    let stage="request";
    try {
      const row={id:"row"+index,name:"Example",quantity:1,usage:25,included:0,service,region,sku,unit,
        ...(ingestion?{scope:"One billing account"}:{})};
      const url=new URL(retail.url(retail.request(row)));
      const params=url.searchParams;
      const expected="(armRegionName eq '"+region+"' or armRegionName eq 'Global') and "+
        "priceType eq 'Consumption' and serviceName eq 'Log Analytics' and productName eq 'Log Analytics' "+
        "and skuName eq 'Analytics Logs' and meterName eq '"+meter+"'";
      if (url.origin+url.pathname!=="https://prices.azure.com/api/retail/prices" || params.size!==3 ||
          params.get("$filter")!==expected || params.get("api-version")!=="2023-01-01-preview" ||
          params.get("currencyCode")!=="'USD'") throw Error();
      stage="selection";
      let quote;
      try { quote=retail.read(row,result); }
      catch (error) { if (blocked) continue; throw error; }
      if (blocked) throw Error();
      stage="evidence";
      const local=Items.find(r=>r.armRegionName===region);
      if (quote.source!=="lookup" || quote.matchedMeter!==local.meterId ||
          quote.primaryRegion!==(local.isPrimaryMeterRegion?undefined:"Global") ||
          quote.rate!==(ingestion?0:Number(paid)) ||
          quote.bands!==(ingestion?"5="+model.decimalText(Number(paid)):undefined)) throw Error();
      stage="cost";
      const calc=model.calculate({name:"Example",budget:null,rows:[{...row,...quote}]});
      if (calc.missing || calc.total!==cents || calc.rows[0].billed!==(ingestion?20:25)) throw Error();
      if (ingestion) group.push({...row,...quote,usage:[4,8,13][index]});
    } catch { failed.push(region+" / "+meter+" / "+service+" / "+stage); }
  }
  if (group.length===services.length) {
    const calc=model.calculate({name:"Example",budget:null,rows:group});
    if (calc.missing || calc.total!==cents || calc.pricingGroups.length!==1 ||
        calc.pricingGroups[0].free!=="5" || retail.allowanceRisks(group).length) {
      failed.push(region+" / mixed ingestion group");
    }
  }
}
process.stdout.write(JSON.stringify(failed));
"""


def _node(code, data=None):
    result = subprocess.run(
        ["node", "-e", code],
        cwd=Path(__file__).resolve().parent,
        input=json.dumps(data),
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if result.returncode:
        raise ValueError("The local planner could not verify the retail response.")
    return json.loads(result.stdout)


def verify(html, response):
    page = _Monitor()
    page.feed(html)
    page.close()
    if not page.allowance or page.rates.keys() != METERS.keys():
        raise ValueError(
            "Missing published PAYG allowance, ingestion or retention table."
        )
    data = json.loads(response, parse_float=Decimal)
    items = data["Items"]
    if not items or data["Count"] != len(items) or data["NextPageLink"] is not None:
        raise ValueError("Expected one complete nonempty retail response.")
    planner = _node(
        "process.stdout.write(JSON.stringify(require('./docs/plan-regions.js').entries))"
    )
    public = {r["code"]: r["name"] for r in planner if r["cloud"] == "Public"}
    locations = {
        code: page.locations[name]
        for code, name in public.items()
        if name in page.locations
    }
    absent = public.keys() - locations.keys()
    if absent:
        print(
            "Public regions outside the pricing selector - " + ", ".join(sorted(absent))
        )
    if "eastus" not in locations:
        raise ValueError("Missing East US in the pricing selector.")
    checks = []
    for meter, (sku, unit, api_unit, starts) in METERS.items():
        records = {}
        for row in items:
            if row["meterName"] == meter and row["unitOfMeasure"] == api_unit:
                records.setdefault(row["armRegionName"], []).append(row)
        for rows in records.values():
            rows.sort(key=lambda r: r["tierMinimumUnits"])
        primary = records.get("Global", [])
        if [r["tierMinimumUnits"] for r in primary] != starts:
            raise ValueError("Missing complete Global schedule for " + meter)
        for region, selector in locations.items():
            local = records.get(region, [])
            paid = page.rates[meter].get(selector)
            if paid is None:
                raise ValueError("Missing published rate for " + region + " / " + meter)
            rates = [Decimal(0), paid] if meter == INGEST else [paid]
            blocked = None
            if not local:
                blocked = "no local meter"
            elif [r["tierMinimumUnits"] for r in local] != starts or [
                r["retailPrice"] for r in local
            ] != rates:
                raise ValueError(
                    "Unexpected thresholds or rate for " + region + " / " + meter
                )
            elif not local[0]["isPrimaryMeterRegion"] and any(
                a["effectiveStartDate"] != b["effectiveStartDate"]
                for a, b in zip(local, primary, strict=True)
            ):
                blocked = "different effective dates"
            if blocked:
                print("Expect rejection - " + region + " / " + meter + " / " + blocked)
            cents = int(
                ((25 - starts[-1]) * paid * 100).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
            )
            checks.append(
                {
                    "region": region,
                    "meter": meter,
                    "unit": unit,
                    "sku": sku,
                    "paid": str(paid),
                    "cents": cents,
                    "blocked": blocked,
                }
            )
    failures = _node(CHECK, {"response": response, "checks": checks})
    if failures:
        raise ValueError("Failed offer checks - " + ", ".join(failures[:8]))
    if any(r["blocked"] for r in checks if r["region"] == "eastus"):
        raise ValueError("Missing East US evidence.")
    passed = sum(not r["blocked"] for r in checks)
    print(
        f"Verified {passed} of {len(checks)} meter-region pairs across {len(locations)} pricing regions."
    )
    print(
        f"Passed {3 * passed} individual service selections and costs, plus "
        f"{sum(not r['blocked'] and r['meter'] == INGEST for r in checks)} mixed billing groups."
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--live",
        action="store_true",
        required=True,
        help="Read the Microsoft pricing page and one Retail Prices API response",
    )
    cli.parse_args()
    try:
        verify(load(PRICING, "text/html"), load_retail())
    except HTTPError as exc:
        wait = exc.headers.get("Retry-After")
        source = "Retail API" if exc.url.startswith(RETAIL) else "Pricing page"
        raise SystemExit(
            f"{source} HTTP {exc.code}. No retry attempted."
            + (f" Retry-After {wait}." if wait else "")
        ) from exc
    except (KeyError, IndexError, TypeError, ArithmeticError) as exc:
        raise SystemExit(
            "Unexpected Microsoft pricing data. Review the page or API schema."
        ) from exc
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(str(exc)) from exc
