"""WEB-13. Run python check_deployments.py, or add --live for the two pinned quickstarts.

Only the explicit live mode reads the public Microsoft ARM templates. The browser
is offline in both modes. This creates a scoped test CSV in memory, not an ARM
importer or a full deployment estimate. No templates or scripts are executed.
"""

import argparse
import csv
import json
import re
from collections import Counter
from hashlib import sha256
from io import StringIO
from pathlib import Path
from typing import NamedTuple
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

REVISION = "13af6b46004dfca37140cea25fd12fb4677f176e"
AKS = "microsoft.network/aks-application-gateway-ingress-controller"
HUB = "microsoft.costmanagement/finops-hub"
DIGESTS = {
    AKS: "68b00bd77d4d7f208cbf1a24451f30ed68428d7be8c1079cd455612e77e51b7c",
    HUB: "4b326aad607a3510501bb60b54183c3ffa1a8def89d170557fe2b88774374aaa",
}
WRAPPER = "Microsoft.Resources/deployments"
CLUSTER = "Microsoft.ContainerService/managedClusters"
VM = "Microsoft.Compute/virtualMachines"
GATEWAY = "Microsoft.Network/applicationGateways"
FACTORY = "Microsoft.DataFactory/factories"
ACCOUNT = "Microsoft.Storage/storageAccounts"
# A storage account alone does not identify Blob Storage or any billing unit.
HUB_INPUTS = {
    FACTORY: ("Data Factory", "1K orchestration runs"),
    ACCOUNT: (ACCOUNT, ""),
    "Microsoft.KeyVault/vaults": ("Key Vault", "10K operations"),
    "Microsoft.Network/natGateways": ("NAT Gateway", "gateway-hour"),
    "Microsoft.Kusto/clusters": ("Data Explorer", "vCore-hour"),
}


def fetch(name):
    url = (
        f"https://raw.githubusercontent.com/Azure/azure-quickstart-templates/{REVISION}/"
        f"quickstarts/{name}/azuredeploy.json"
    )
    limit = 4 * 1024 * 1024
    with urlopen(url, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit or sha256(data).hexdigest() != DIGESTS[name]:
        raise ValueError("Unexpected size or content for pinned quickstart")
    return json.loads(data)


def resolve(value, params, variables):
    """Only the few literal/default patterns used by the tests. None means unresolved."""
    if not isinstance(value, str) or not value.startswith("["):
        return value
    match = re.fullmatch(r"\[(parameters|variables)\('(\w+)'\)\]", value)
    if match:
        kind, key = match.groups()
        return (
            params.get(key)
            if kind == "parameters"
            else resolve(variables.get(key), params, {})
        )
    match = re.fullmatch(r"\[toLower\(parameters\('(\w+)'\)\)\]", value)
    if match:
        name = params.get(match[1])
        return name.lower() if isinstance(name, str) else None
    match = re.fullmatch(r"\[contains\(parameters\('features'\), '(\w+)'\)\]", value)
    if match:
        features = params.get("features")
        if isinstance(features, list) and all(
            isinstance(x, str) and not x.startswith("[") for x in features
        ):
            return match[1] in features
    match = re.fullmatch(r"\[length\(((?:parameters|variables)\('\w+'\))\)\]", value)
    if match:
        items = resolve(f"[{match[1]}]", params, variables)
        return len(items) if isinstance(items, list) else None
    match = re.fullmatch(r"\[not\(empty\(parameters\('(\w+)'\)\)\)\]", value)
    if match:
        text = params.get(match[1])
        return bool(text) if isinstance(text, str) else None
    # The pinned hub enables analytics if either fabricQueryUri or dataExplorerName
    # is supplied. Check the actual variable definitions before using this shortcut.
    if (
        value == "[or(variables('useFabric'), variables('useAzureDataExplorer'))]"
        and variables.get("useFabric") == "[not(empty(parameters('fabricQueryUri')))]"
        and variables.get("useAzureDataExplorer")
        == "[and(not(variables('useFabric')), not(empty(parameters('dataExplorerName'))))]"
    ):
        values = [params.get(k) for k in ("fabricQueryUri", "dataExplorerName")]
        if all(isinstance(v, str) for v in values):
            return any(values)
    return None


def declarations(template, supplied=None, prefix="", parent=1):
    params = {
        k: resolve(v.get("defaultValue"), {}, {})
        for k, v in template.get("parameters", {}).items()
    }
    params.update(supplied or {})
    variables = template.get("variables", {})
    resources = template.get("resources", [])
    for key, item in (
        resources.items() if isinstance(resources, dict) else enumerate(resources)
    ):
        path = prefix + str(key)
        assert (
            "resources" not in item
        )  # These two snapshots nest templates only in deployment wrappers.
        active = resolve(item.get("condition", True), params, variables)
        copies = (
            resolve(item["copy"]["count"], params, variables) if "copy" in item else 1
        )
        count = None
        if parent == 0 or active is False or copies == 0:
            count = 0
        elif parent and active is True and type(copies) is int and copies > 0:
            count = parent * copies
        yield path, item, count, params
        props = item.get("properties")
        if (
            item["type"] == WRAPPER
            and isinstance(props, dict)
            and isinstance(props.get("template"), dict)
        ):
            passed = {
                k: resolve(v.get("value"), params, variables)
                for k, v in props.get("parameters", {}).items()
            }
            yield from declarations(props["template"], passed, path + "/", count)


class Row(NamedTuple):
    name: str
    service: str
    count: int | None
    unit: str
    sku: str = ""
    basis: str = "each"


def hub_rows(resources):
    for path, item, count, _ in resources:
        if item["type"] in HUB_INPUTS and not item.get("existing") and count != 0:
            service, unit = HUB_INPUTS[item["type"]]
            yield Row(path, service, count, unit)


def aks_rows(resources):
    # Only the tested charges. Generated Azure names and deployment regions
    # cannot be inferred, so use labels for the cluster and gateway meters.
    for _, item, count, params in resources:
        if item["type"] not in (CLUSTER, VM, GATEWAY) or item.get("existing"):
            continue
        assert count == 1
        props = item["properties"]
        if item["type"] == CLUSTER:
            tier = resolve(item["sku"]["tier"], params, {})
            yield Row(
                "AKS control plane", "Kubernetes Service", 1, "cluster-hour", tier
            )
            for pool in props["agentPoolProfiles"]:
                values = {k: resolve(v, params, {}) for k, v in pool.items()}
                assert values["enableAutoScaling"] is True
                assert (values["minCount"], values["count"], values["maxCount"]) == (
                    3,
                    3,
                    5,
                )
                # Separate combined runtime readings, never max nodes times 730.
                yield Row(
                    "AKS " + values["name"],
                    "Virtual Machines",
                    values["count"],
                    "hour",
                    values["vmSize"],
                    "combined",
                )
        elif item["type"] == VM:
            name = resolve(item["name"], params, {})
            size = resolve(props["hardwareProfile"]["vmSize"], params, {})
            yield Row(name, "Virtual Machines", 1, "hour", size)
        else:
            assert props["autoscaleConfiguration"] == {
                "minCapacity": 0,
                "maxCapacity": 10,
            }
            tier = props["sku"]["tier"]
            yield Row("Gateway fixed", "Application Gateway", 1, "gateway-hour", tier)
            yield Row(
                "Gateway capacity", "Application Gateway", 1, "capacity unit-hour", tier
            )


def snapshots():
    aks = list(declarations(fetch(AKS)))
    hub = list(declarations(fetch(HUB)))
    assert (
        len(hub),
        sum(i["type"] == WRAPPER for _, i, _, _ in hub),
        sum(bool(i.get("existing")) for _, i, _, _ in hub),
        sum("condition" in i for _, i, _, _ in hub),
        sum("copy" in i for _, i, _, _ in hub),
    ) == (586, 105, 128, 375, 90)
    rows = list(aks_rows(aks))
    assert {(r.name, r.sku) for r in rows if r.basis == "combined"} == {
        ("AKS system", "Standard_D16s_v3"),
        ("AKS user", "Standard_D16s_v3"),
    }
    assert Row("TestVm", "Virtual Machines", 1, "hour", "Standard_D4s_v3") in rows
    assert (
        Row(
            "Gateway capacity", "Application Gateway", 1, "capacity unit-hour", "WAF_v2"
        )
        in rows
    )
    assert len(rows) == 6
    # No loop in the pinned hub declares one of the target services. Verify
    # every loop, including disabled and unresolved parent deployments.
    loops = [(item, count) for _, item, count, _ in hub if "copy" in item]
    assert all(item["type"] not in HUB_INPUTS for item, _ in loops)
    assert Counter(count for _, count in loops) == {0: 60, 1: 6, None: 24}
    candidates = list(hub_rows(hub))
    assert {r.name: r.count for r in candidates} == {
        "hub/core/appRegistration/dataFactory": 1,
        "hub/core/appRegistration/storageAccount": 1,
        "hub/cmExports/appRegistration/dataFactory": 1,
        "hub/cmExports/appRegistration/storageAccount": 1,
        "hub/cmManagedExports/appRegistration/dataFactory": 1,
        # Generated private routing and NAT options are outside our resolver.
        "hub/core/infrastructure/natGateway": None,
        "hub/core/infrastructure/scriptStorageAccount": None,
    }
    print(
        "FinOps hub: 586 declarations, 105 wrappers and 128 existing references excluded."
    )
    print("90 copy loops: 60 disabled, 6 resolved, 24 unresolved. No loop billed.")
    return rows + candidates


def fixture():
    pool = {
        "vmSize": "Example_Size",
        "minCount": 3,
        "count": 3,
        "maxCount": 5,
        "enableAutoScaling": True,
    }
    aks = {
        "resources": [
            {
                "type": CLUSTER,
                "sku": {"tier": "Example"},
                "properties": {
                    "agentPoolProfiles": [
                        dict(pool, name="blue"),
                        dict(pool, name="green"),
                    ]
                },
            },
            {
                "type": VM,
                "name": "Example VM",
                "properties": {"hardwareProfile": {"vmSize": "Example_Size"}},
            },
            {
                "type": GATEWAY,
                "properties": {
                    "sku": {"tier": "Example"},
                    "autoscaleConfiguration": {"minCapacity": 0, "maxCapacity": 10},
                },
            },
        ]
    }
    factories = {"template": {"resources": {"factory": {"type": FACTORY}}}}
    hub = {
        "parameters": {"zones": {"defaultValue": ["north", "south"]}},
        "resources": {
            "disabled": {"type": WRAPPER, "condition": False, "properties": factories},
            "empty": {"type": ACCOUNT, "copy": {"count": 0}},
            "existing": {"type": ACCOUNT, "existing": True},
            "enabled": {
                "type": WRAPPER,
                "condition": True,
                "properties": factories,
                "copy": {"count": "[length(parameters('zones'))]"},
            },
            "pending": {
                "type": WRAPPER,
                "condition": "[parameters('maybe')]",
                "properties": factories,
            },
            "dynamic": {
                "type": ACCOUNT,
                "copy": {"count": "[length(reference('pending').items)]"},
            },
        },
    }
    candidates = list(hub_rows(declarations(hub)))
    assert [(r.name, r.count) for r in candidates] == [
        ("enabled/factory", 2),
        ("pending/factory", None),
        ("dynamic", None),
    ]
    return list(aks_rows(declarations(aks))) + candidates


def upload(page, data, first=False):
    with page.expect_file_chooser() as chooser:
        page.click("#drop" if first else "#import")
    chooser.value.set_files(
        {"name": "inventory.csv", "mimeType": "text/csv", "buffer": data}
    )
    page.wait_for_selector("#submit:enabled")
    page.click("#submit")
    page.wait_for_selector("#modal", state="hidden")


def verify(page, rows):
    text = StringIO()
    writer = csv.writer(text)
    writer.writerow(
        [
            "Name",
            "Service",
            "Quantity",
            "Unit",
            "SKU",
            "Usage basis",
            "Monthly usage",
            "Price",
        ]
    )
    writer.writerows((*row, "", "") for row in rows)
    upload(page, text.getvalue().encode(), first=True)
    before = page.evaluate("PlannerUI.current().rows")
    assert len({r["id"] for r in before}) == len(rows)
    for index, (actual, expected) in enumerate(zip(before, rows, strict=True), start=2):
        assert actual["origin"] == f"CSV row {index}"
        assert (
            Row(
                actual["name"],
                actual["service"],
                actual["quantity"],
                actual["unit"],
                actual["sku"],
                actual.get("usageBasis", "each"),
            )
            == expected
        ), actual
        assert (
            actual["usage"] is None
            and actual["rate"] is None
            and actual["region"] == ""
        )

    # The editor needs combined pool totals, plus independent VM runtime,
    # gateway runtime and capacity. Autoscale configuration answers none of these.
    page.click("#questions")
    page.select_option("#question-kind", "usage")
    for row in rows:
        if row.service in {"Virtual Machines", "Application Gateway"}:
            page.fill("#question-search", row.name)
            question = page.locator("#question-items .question")
            assert question.count() == 1 and f"({row.unit})" in question.inner_text(), (
                row
            )
            if row.basis == "combined":
                assert "combined" in question.inner_text()
    page.click("#cancel")

    # Return the editable CSV in reverse order with two fictional answers.
    # The per-pool total must not be multiplied by the starting node count.
    pools = [row for row in rows if row.basis == "combined"]
    answers = dict(zip((r.name for r in pools), [2201, 2707], strict=True))
    data = page.evaluate(
        """answers => {
        const {headers, records} = PlanFiles.inventory(PlannerUI.current());
        for (const r of records) {
            if (Object.hasOwn(answers, r[0])) r[headers.indexOf('Monthly usage')] = answers[r[0]];
        }
        return PlanFiles.csvTable(headers, records.reverse());
    }""",
        answers,
    )
    upload(page, data.encode())
    result = page.evaluate("PlanModel.calculate(PlannerUI.current())")
    assert result["missing"] == len(rows) and result["total"] is None
    assert result["known"] == 0 and page.inner_text("#daily") == "Final totals pending"
    after = page.evaluate("PlannerUI.current().rows")
    for old, new, model in zip(before, after, result["rows"], strict=True):
        usage = answers.get(old["name"])
        assert new == {**old, "usage": usage}, new
        assert model["gross"] == usage and model["cost"] is None
    print(
        f"{len(rows)} inventory rows retained identity, quantity and units after reordered CSV return."
    )
    print(
        "Separate pool hours preserved. VM and gateway usage, capacity and all rates remain unanswered."
    )


def run(live):
    rows = snapshots() if live else fixture()
    errors, requests = [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(offline=True)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "request",
            lambda r: requests.append(r.url) if not r.url.startswith("file:") else None,
        )
        page.set_default_timeout(15_000)
        page.goto((Path(__file__).resolve().parent / "docs/index.html").as_uri())
        verify(page, rows)
        browser.close()
    assert not errors and not requests, (errors, requests)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", help="Read the pinned public Microsoft templates"
    )
    run(parser.parse_args().live)
