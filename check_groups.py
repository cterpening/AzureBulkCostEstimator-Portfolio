"""Verify shared monthly prices and graduated retail offers with fictional data."""

import csv
import json
from io import BytesIO, StringIO

import openpyxl

from check_retail import _page, _price, _response


def run_groups(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    pg.fill("#pasted", "1 Bandwidth\n1 Bandwidth")
    submit(pg)
    pg.click("#bulk")
    pg.click("#b-group-options summary")
    pg.fill("#b-scope", "One shared allowance")
    pg.fill("#b-usage", "140")
    pg.fill("#b-rate", "0")
    pg.fill("#b-bands", "100=0.1 | 250=0.08")
    # 280 GB pooled. First 100 free, 150 at 0.10 and 30 at 0.08.
    assert "150 GB" in pg.inner_text("#b-tier-detail")
    assert "30 GB" in pg.inner_text("#b-tier-detail")
    assert "$17.40" in pg.inner_text("#b-preview"), pg.inner_text("#b-preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    submit(pg)
    assert pg.inner_text("#monthly") == "$17.40"
    assert pg.locator("#lines tr b").all_inner_texts() == ["$8.70", "$8.70"]
    ids = [r["id"] for r in json.loads(download(pg, "#save"))["project"]["rows"]]

    pg.click("#input-sheet")
    pg.select_option("#input-format", "csv")
    hidden = list(csv.DictReader(StringIO(download(pg, "#submit").decode("utf-8-sig"))))
    assert all(not r["Additional tiers"] and not r["USD per unit"] for r in hidden)
    pg.click("#input-sheet")
    pg.check("#share-rates")
    sheet = download(pg, "#submit")
    pg.click("#export")
    report = openpyxl.load_workbook(BytesIO(download(pg, "#submit")), read_only=True)
    charges = list(report["Charges"].iter_rows(min_row=5, min_col=2, values_only=True))
    assert charges[0][-2:] == ("Pricing group", "Additional tiers")
    assert charges[1][-2:] == ("One shared allowance", "100=0.1 | 250=0.08")
    assert charges[1][5] == charges[2][5] == 8.70
    breakdown = list(
        report["Pricing groups"].iter_rows(min_row=6, min_col=2, values_only=True)
    )
    assert [r[6:10] for r in breakdown[:3]] == [
        ("0", "100", "0", "0"),
        ("100", "150", "0.1", "15"),
        ("250", "30", "0.08", "2.4"),
    ]
    assert breakdown[-1][-3:] == ("100", "180", 17.40)
    report.close()
    pg.close()

    pg = new()
    upload(pg, "bands.xlsx", sheet)
    pg.wait_for_selector("#return-list")
    submit(pg)
    assert pg.inner_text("#monthly") == "$17.40"
    saved = json.loads(download(pg, "#save"))["project"]["rows"]
    assert [r["id"] for r in saved] == ids
    assert all(r["bands"] == "100=0.1 | 250=0.08" for r in saved)
    pg.locator('#lines button[data-do="edit"]').first.click()
    assert "280 GB" in pg.inner_text("#preview") and "$8.70" in pg.inner_text(
        "#preview"
    )
    pg.fill("#bands", "100=0.09")
    assert "Group pending" in pg.inner_text("#preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "—"
    assert "review" in pg.inner_text("#warning")
    pg.click("#questions")
    pg.select_option("#question-kind", "scope")
    assert "2 of 2" in pg.inner_text("#question-count")
    pg.locator(".question").first.click()
    assert pg.evaluate("document.activeElement.id") == "scope"
    pg.close()

    pg = _page(new, 390)
    pg.click("#first-add")
    pg.select_option("#service", "Traffic Manager")
    pg.fill("#region", "Global")
    pg.select_option(
        "#offer", label="Azure Endpoint queries · million queries · Global · graduated"
    )
    assert pg.is_disabled("#vm-url") and pg.is_visible("#scope")
    pg.fill("#scope", "Profile A")
    pg.fill("#usage", "1200")
    first = dict(
        _price(123, 0.25),
        serviceName="Traffic Manager",
        productName="Traffic Manager",
        productId="DZH318Z0BNXM",
        skuName="Azure Endpoint",
        meterName="DNS Queries",
        armRegionName="Global",
        unitOfMeasure="1M",
    )
    second = dict(first, tierMinimumUnits=1000, unitPrice=0.125, retailPrice=0.125)
    pg.fill("#json-rate", _response(first))
    pg.click("#apply-price")
    assert pg.is_visible("#error") and pg.input_value("#rate") == ""
    pg.fill("#json-rate", _response(second, first))
    pg.click("#apply-price")
    assert pg.input_value("#bands") == "1000=0.125"
    assert "$275.00" in pg.inner_text("#preview")
    submit(pg)
    assert pg.inner_text("#monthly") == "$275.00"
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Profile A" not in requests and b"scope" not in requests
    pg.click("#retail-list details:first-child summary")
    renewed = [
        {**offer, "effectiveEndDate": "2026-04-01T00:00:00Z"}
        for offer in (first, second)
    ]
    pg.fill("#retail-answer-0", _response(*renewed))
    pg.click('[data-read="0"]')
    assert "1000=0.125" in pg.inner_text("#retail-list")
    pg.check("#retail-all")
    assert "$275.00" in pg.inner_text("#retail-summary")
    submit(pg)
    assert pg.inner_text("#monthly") == "$275.00"
    pg.close()
    print(
        "Shared allowances, proportional group totals, mobile tier selection, expiry and lookup renewal passed."
    )
