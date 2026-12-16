"""Offline network inventory and primary-meter checks at phone width."""

import json
from typing import NamedTuple

from check_foundry import _reversed_inventory
from check_retail import _page, _price, _response
from check_reviews import _rows

VPN = "VPN Gateway"
ROUTE = "Route Server"
MANAGER = "Virtual Network Manager"
PEER = "Virtual Network Peering"
PRODUCTS = {
    VPN: (VPN, VPN),
    ROUTE: ("Azure Route Server", "Azure Route Server"),
    MANAGER: ("Virtual Network", "Azure Virtual Network Manager"),
    PEER: ("Virtual Network", PEER),
}


class Charge(NamedTuple):
    service: str
    sku: str
    unit: str
    api_sku: str
    meter: str
    usage: int
    cents: int
    region: str = "Global"
    primary: str | None = None


# The connected gateways have 12 S2S tunnels and 131 P2S connections
# for 20 hours each. Only 2 and 3 respectively exceed the included counts.
# Only sizes 1–3 have AZ connection records that match shared primaries.
OFFERS = []
for tier in range(1, 6):
    sku = f"VpnGw{tier}AZ"
    region = "westus2" if tier >= 4 else "eastus"
    primary = "eastus" if tier >= 4 else "Global"
    OFFERS.append(Charge(VPN, sku, "gateway-hour", sku, sku, 20, tier, region, primary))
    if tier < 4:
        OFFERS.extend(
            [
                Charge(
                    VPN,
                    sku,
                    "S2S tunnel-hour",
                    "Basic",
                    "S2S Connection",
                    40,
                    6,
                    region,
                    "Global",
                ),
                Charge(
                    VPN,
                    sku,
                    "P2S connection-hour",
                    "Basic",
                    "P2S Connection",
                    60,
                    7,
                    region,
                    "Global",
                ),
            ]
        )
    if tier >= 4:
        # The identical primary can price a separate East US deployment
        # directly. It must not acquire any regional pairing evidence.
        OFFERS.append(Charge(VPN, sku, "gateway-hour", sku, sku, 12, tier, "eastus"))


# Independent deployments use different route-map and manager billing
# models. Each peering transfer has one source and one destination.
OFFERS.extend(
    [
        Charge(
            ROUTE,
            "Route Server deployment",
            "server-hour",
            "Basic",
            "Basic Gateway",
            30,
            8,
        ),
        Charge(
            ROUTE,
            "Deployment with route maps",
            "server-hour",
            "Basic Gateway with Route Maps",
            "Basic Gateway with Route Maps Unit",
            50,
            9,
        ),
        Charge(
            ROUTE,
            "Additional routing units",
            "routing unit-hour",
            "Routing Infrastructure Unit",
            "Routing Infrastructure Unit",
            100,
            10,
        ),
        Charge(
            ROUTE,
            "NVA route maps",
            "NVA route map connection-hour",
            "NVA Connection with Route Maps",
            "NVA Connection with Route Maps Unit",
            150,
            11,
        ),
        Charge(
            ROUTE,
            "VPN S2S connections",
            "S2S connection unit-hour",
            "VPN S2S Connection Unit",
            "VPN S2S Connection Unit",
            40,
            12,
        ),
        Charge(
            ROUTE,
            "ExpressRoute connections",
            "ExpressRoute connection unit-hour",
            "ExpressRoute Connection Unit",
            "ExpressRoute Connection Unit",
            20,
            13,
        ),
        Charge(
            MANAGER,
            "Virtual network billing",
            "network-hour",
            "Standard",
            "Standard Virtual Network",
            60,
            14,
        ),
        Charge(
            MANAGER,
            "Subscription billing",
            "subscription-hour",
            "Standard",
            "Standard Subscription",
            20,
            15,
        ),
        Charge(
            MANAGER,
            "Network verifier",
            "reachability analysis run",
            "Reachability Analysis",
            "Reachability Analysis Diagnostic Tool API",
            6,
            16,
        ),
        Charge(
            MANAGER,
            "IP address management",
            "active IP-hour",
            "Managed IP",
            "Managed IP Management",
            100,
            17,
        ),
        Charge(
            PEER,
            "Regional peering outbound",
            "GB",
            "Intra-Region",
            "Intra-Region Egress",
            80,
            18,
        ),
        Charge(
            PEER,
            "Regional peering inbound",
            "GB peering inbound",
            "Intra-Region",
            "Intra-Region Ingress",
            80,
            19,
        ),
    ]
)


def _offer_rows(charge):
    api, product = PRODUCTS[charge.service]
    base = dict(
        _price(1100 + charge.cents, charge.cents / 100),
        serviceName=api,
        productName=product,
        skuName=charge.api_sku,
        meterName=charge.meter,
        armRegionName=charge.primary or charge.region,
        unitOfMeasure="1 GB"
        if charge.service == PEER
        else "1"
        if charge.unit == "reachability analysis run"
        else "1 Hour",
    )
    if charge.service == VPN:
        base["productId"] = "DZH318Z0BNXL"
    if not charge.primary:
        return (base,)
    return base, dict(
        base,
        skuName=charge.sku,
        armRegionName=charge.region,
        isPrimaryMeterRegion=False,
    )


def _check_pairs(pg, group, charge):
    primary, local = _offer_rows(charge)
    if charge.unit == "S2S tunnel-hour":
        bad = [_response(primary), _response(primary, dict(local, skuName="VpnGw2AZ"))]
    elif charge.unit == "P2S connection-hour":
        bad = [
            _response(primary, dict(local, effectiveStartDate="2026-01-02T00:00:00Z")),
            _response(primary, dict(local, unitPrice=4, retailPrice=4)),
        ]
    else:
        bad = [
            _response(dict(primary, armRegionName="Global"), local),
            _response(primary, dict(local, productId="Other")),
        ]
    for reply in bad:
        group.locator("textarea").fill(reply)
        group.locator("[data-read]").click()
        assert pg.is_visible("#error") and pg.is_hidden("#submit")


def _vpn_zones(new, upload, download, submit):
    pg = _page(new, 390)
    sources = ["eastus", "japaneast", "brazilsouth"]
    pg.click("#paste")
    pg.fill(
        "#pasted",
        "\n".join(
            f"2 VPN Gateway | {code} | Cross-region VNet-to-VNet outbound | GB outbound inter-VNet"
            for code in sources
        ),
    )
    for i in range(3):
        pg.click(f'[data-usage-line="{i}"]')
        pg.fill("#list-usage-value", "25")
        pg.select_option("#list-usage-basis", "combined")
        pg.click("#list-usage-apply")
    assert pg.inner_text("#list-ready").startswith("3 of 3")
    submit(pg)
    pg.click("#retail")
    for i, source in enumerate(sources):
        group = pg.locator("#retail-list details").nth(i)
        group.locator("summary").click()
        zone = f"Zone {i + 1}"
        assert f"{source} uses {zone}" in group.inner_text()
        meter = dict(
            _price(2210 + i, (i + 1) / 10),
            serviceName=VPN,
            productName="VPN Gateway Bandwidth",
            productId="DZH318Z0CNCK",
            skuName="Standard",
            armRegionName=zone,
            meterName="Standard Inter-Virtual Network Data Transfer Out",
            unitOfMeasure="1 GB",
        )
        box = group.locator("textarea")
        box.fill(_response(dict(meter, armRegionName=source)))
        group.locator("[data-read]").click()
        assert pg.is_visible("#error")
        box.fill(_response(meter))
    pg.press("#retail-pasted", "Enter")
    pg.check("#retail-all")
    submit(pg)
    assert pg.inner_text("#monthly") == "$15.00"
    rows = _rows(pg, download)
    assert [r["region"] for r in rows] == sources
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"), count=len(sources))
    upload(pg, "transfers.xlsx", book, "#import")
    assert pg.inner_text('[data-group="unchanged"] strong') == "3"
    submit(pg)
    assert _rows(pg, download) == rows
    pg.close()


def run_network_charges(new, upload, download, submit):
    _vpn_zones(new, upload, download, submit)
    pg = _page(new, 390)
    inventory = [
        "Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Usage each,Included units,USD per unit,Rate source"
    ]
    expected = {}
    cents = 0
    # 400 complete sets, including direct and paired deployments.
    for i, charge in enumerate(OFFERS * 400):
        key = f"network-{i}"
        inventory.append(
            f"{key},Private row {i},{charge.service},{charge.region},{charge.sku},1,{charge.unit},{charge.usage},0,,"
        )
        expected[key] = (
            charge.service,
            charge.region,
            charge.sku,
            charge.unit,
            charge.usage,
            charge.cents / 100,
            _price(1100 + charge.cents)["meterId"],
            charge.primary,
        )
        cents += charge.usage * charge.cents
    assert len(expected) == 10_000 and cents == 4_945_600
    upload(pg, "network.csv", "\n".join(inventory).encode())
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="additions"] strong') == "10,000"
    submit(pg)
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert b"Private row" not in requests and b"network-0" not in requests
    assert json.loads(requests)["meters"] == [
        {"service": o.service, "region": o.region, "sku": o.sku, "unit": o.unit}
        for o in OFFERS
    ]
    for i, charge in enumerate(OFFERS):
        if i and not i % 6:
            pg.click("#retail-next")
        group = pg.locator("#retail-list details").nth(i % 6)
        summary = group.locator("summary")
        title = summary.inner_text()
        assert charge.sku in title and charge.unit in title and charge.region in title
        summary.click()
        if (charge.sku == "VpnGw1AZ" and charge.api_sku == "Basic") or (
            charge.sku == "VpnGw4AZ" and charge.primary == "eastus"
        ):
            _check_pairs(pg, group, charge)
        group.locator("textarea").fill(_response(*_offer_rows(charge)))
    assert pg.inner_text("#retail-pasted") == "Review 25 pasted prices"
    pg.press("#retail-pasted", "Enter")
    assert pg.is_disabled("#submit") and pg.evaluate(
        "modal.scrollWidth <= modal.clientWidth"
    )
    pg.check("#retail-all")
    assert "10,000 rows selected" in pg.inner_text("#retail-summary")
    submit(pg)
    total = f"${cents / 100:,.2f}"
    assert pg.inner_text("#monthly") == total
    rows = _rows(pg, download)
    assert len(rows) == 10000 and all(
        r["source"] == "lookup" and r["quantity"] == 1 and not r["included"]
        for r in rows
    )
    assert {
        r["id"]: (
            r["service"],
            r["region"],
            r["sku"],
            r["unit"],
            r["usage"],
            r["rate"],
            r["matchedMeter"],
            r.get("primaryRegion"),
        )
        for r in rows
    } == expected
    pg.click("#input-sheet")
    pg.check("#share-rates")
    book = _reversed_inventory(download(pg, "#submit"))
    upload(pg, "network-sorted.xlsx", book, "#import")
    pg.wait_for_selector("#return-list", timeout=45_000)
    assert pg.inner_text('[data-group="unchanged"] strong') == "10,000"
    submit(pg)
    assert _rows(pg, download) == rows
    saved = download(pg, "#save")
    pg.close()

    pg = _page(new, 390)
    upload(pg, "network.json", saved, "#open")
    pg.locator("#dialog-title", has_text="Open saved plan").wait_for()
    submit(pg)
    assert _rows(pg, download) == rows and pg.inner_text("#monthly") == total
    pg.clock.fast_forward(60_000)
    assert pg.inner_text("#monthly") == "—"
    expired = _rows(pg, download)
    assert len(expired) == len(rows) and all(
        r["rate"] is None
        and r["previousRate"]["reason"] == "expired"
        and r["previousRate"]["matchedMeter"] == expected[r["id"]][-2]
        and r["previousRate"]["rate"] == expected[r["id"]][-3]
        and r["previousRate"].get("primaryRegion") == expected[r["id"]][-1]
        for r in expired
    )
    pg.close()
    print(
        f"10,000 network charges shared 25 requests. Excel and saved plans preserved {total} until expiry."
    )
