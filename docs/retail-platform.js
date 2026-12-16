// Exact primary Consumption selectors, with no stored prices or inferred grants.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, location) {
    rules.push(Object.freeze({service, sku, unit, apiService, product, apiSku, meter, apiUnit, ...location}));
  }
  const global = {global:true};

  // https://azure.microsoft.com/en-us/pricing/details/devops/
  // https://learn.microsoft.com/en-us/azure/devops/organizations/billing/billing-faq
  // The "Standard User" meter includes Basic. Count only paid seat-days
  // and parallel job-days divided by 31, after the correct billing scope's
  // entitlements. Test Plans includes Basic within the same organization.
  const devops = "Azure DevOps", pipelines = "Azure Pipelines";
  function monthly(service, sku, unit, product, apiSku, meter, usageNote) {
    add(service, sku, unit+"-month", devops, product, apiSku, meter, "1/Month", global);
    add(service, sku+" (daily)", unit+"-day", devops, product, apiSku, meter, "1/Month",
      {...global, priceUnits:31, usageNote});
  }
  monthly(devops, "Basic after entitlements and 5 free seats", "user",
    "Azure Repos and Boards (Basic)", "Basic", "Basic User",
    "Count paid Basic user-days after entitlements and free seats. Exclude Test Plans users in the same organization. Each day costs 1/31 of the monthly price.");
  monthly("Test Plans", "Basic + Test Plans after trial and entitlements", "user",
    "Azure Test Plans", "Standard", "Standard User",
    "Count paid Test Plans user-days after trials and entitlements. Basic is included in that organization. Each day costs 1/31 of the monthly price.");
  for (const host of ["Microsoft-hosted", "Self-hosted"]) {
    const sku = host + " CI/CD";
    monthly(pipelines, host + " paid parallel job after grants", "job",
      pipelines, sku, sku + " Concurrent Job",
      "Count paid "+host+" parallel job-days for one organization after grants. Each day costs 1/31 of the monthly price.");
  }
  // Microsoft lists gross GiB on the DevOps rate card. The API calls
  // this GB and starts at zero *paid* units after the organization grant.
  // Averages across days may cross different bands and cannot price this.
  add(devops, "Artifacts storage (constant 31 days)", "GiB-month", devops,
    "Azure Artifacts", "Standard", "Standard Data Stored", "1 GB/Month", {
      ...global, thresholds:Object.freeze([2,10,100,1000]), freeFirst:true,
      publishedGrant:true, allowanceScope:"one Azure DevOps organization",
      usageNote:"Use gross package GiB unchanged for 31 days. Group the whole organization for one 2 GiB allowance. Use a quote for changing storage or shorter periods."
    });
  // https://learn.microsoft.com/en-us/azure/devops/repos/security/github-advanced-security-billing
  // Count a committer once per product and Azure subscription.
  // The old bundled license and GHE lookalikes are separate offers.
  const security = "GitHub Advanced Security";
  for (const [name, apiSku] of [["Code Security", "Code Scanning for AzDO"],
    ["Secret Protection", "Secret Scanning for AzDO"]]) {
    add(devops, name+" (AzDO active committers)", name+" committer-month", "GitHub",
      security, apiSku, apiSku+" Committer", "1/Month", {...global,
        usageNote:"Use confirmed billable "+name+" committer-months. Deduplicate active committers (pushes in the last 90 days) daily across the subscription for this product. Check partial months or bundled licenses separately."
      });
  }
  // These two products share the meter name but have distinct primary IDs.
  // Require an explicit product and its own billed credit count.
  for (const [sku,product] of [["Copilot code review (AzDO)", "GitHub Copilot for AzDO"],
    ["Copilot Autofix (AzDO Code Security)", security]]) {
    add(devops, sku, "GitHub AI credit", "GitHub", product,
      "AI Credit for AzDO", "AI Credit for AzDO GAC", "1", {...global,
        usageNote:"Use billed Azure DevOps AI credits for "+product+" only. Verify the product on the invoice. Exclude committer fees. GitHub Copilot plan credits do not apply."
      });
  }

  // https://learn.microsoft.com/en-us/azure/devops/pipelines/agents/github-hosted
  // GitHub-hosted agents are separate from concurrency and have no free
  // minutes. Only select the publicly documented OS and size combinations.
  for (const size of ["Linux 8-core", "Linux 16-core", "Windows 8-core", "Windows 16-core",
    "macOS Standard", "macOS XL"]) {
    add(pipelines, "GitHub-hosted " + size, "agent-minute", devops,
      pipelines, size, size + " Job", "1/Minute", {...global,
        usageNote:"Use billed minutes for this GitHub-hosted size only. No free minutes or parallel job required."
      });
  }

  // https://azure.microsoft.com/en-us/pricing/details/chaos-studio/
  // The meter name supplies the unit missing from the bare API "1".
  add("Chaos Studio", "Experiment actions", "action-minute", "Azure Chaos Studio",
    "Azure Chaos Studio", "Essential", "Essential Action-Minute", "1", global);

  // https://azure.microsoft.com/en-us/pricing/details/azure-arc/
  // https://azure.microsoft.com/en-us/pricing/details/azure-policy/
  // One standalone fee per eligible server regardless of policy count.
  // Essential Machine Management has separate preview terms.
  add("Azure Arc", "Standalone guest configuration after benefits", "server-month", "Azure Arc",
    "Azure Arc", "Server", "Guest Configuration Policy/Server", "1/Month", global);
  // https://azure.microsoft.com/en-us/pricing/details/azure-update-management-center/
  // Keep a distinct unit. Enter billable connected and managed days / 31
  // for a monthly price. Never apply this rate directly to server-days.
  add("Update Manager", "Arc after benefits (billable days divided by 31)", "server-month",
    "Azure Update Manager", "Azure Update Manager", "Basic", "Basic Server", "1/Month", global);

  // https://azure.microsoft.com/en-us/pricing/details/iot-hub/
  // Pay for provisioned units by day on a 31-day basis. The message
  // allowance constrains capacity and is not a separate message charge.
  const hub = "IoT Hub";
  for (const level of [1, 2, 3]) {
    for (const family of ["Standard", "Basic"]) {
      const sku = family[0] + level;
      add(hub, family + " " + sku, "hub unit-month", hub, hub, sku, sku + " Unit", "1/Month", global);
    }
  }
  add("IoT Hub Device Provisioning Service", "S1 provisioning", "1K operations", hub,
    "IoT Hub Device Provisioning", "S1", "S1 Operations", "1K", global);

  // https://azure.microsoft.com/en-us/pricing/details/iot-operations/
  // The IoT Operations trial does not cover registry charges. The API's
  // "Basic" node cannot be assumed to be the published Standard plan.
  const operations = "Azure IoT Operations", registry = "Azure Device Registry";
  add("IoT Operations", "Essentials after 30-day trial", "node-hour", operations,
    operations, "Essentials Azure IoT Operations", "Essentials Azure IoT Operations Node", "1/Hour", global);
  add("Device Registry", "IoT Operations registered asset", "asset-hour", registry,
    registry, "Asset", "Asset", "1 Hour", global);
  add("Device Registry", "Registered device", "registered device-hour", registry,
    registry, "Device Device", "Device Device", "1 Hour", global);
  // https://azure.microsoft.com/en-us/pricing/details/iot-hub/
  add("Device Registry", "Certificate authority", "certificate authority-hour", registry,
    registry, "Certificate Authority Certificate Authority", "Certificate Authority Certificate Authority CA", "1 Hour", global);
  add("Device Registry", "Certificate issuance and renewal", "1K certificate operations", registry,
    registry, "Certificate Operation Certificate Operation", "Certificate Operation Operations", "1K", global);

  // https://azure.microsoft.com/en-us/pricing/details/iot-central/
  // The published device fees match different lengths of time by tier.
  // Check the exact product of hourly rate and hours in check_edge_months.py.
  // These windows never determine the earned message allocation.
  const central = "IoT Central";
  for (const [level, hours] of [[0,730],[1,730],[2,744]]) {
    const tier = "Standard Tier " + level;
    const sku = tier + " after two free devices per app";
    add(central, sku, "device-hour", central, central, "Standard", tier, "1/Hour", {
      ...global,
      usageNote:"Existing apps only. Sum hourly peak active devices above two per app. Include the free pair in the earned message pool."
    });
    add(central, sku + " (" + hours + " h)", "device-month", central, central, "Standard", tier, "1/Hour", {
      ...global, multiplier:hours, fullMonth:true,
      usageNote:"Existing apps with the same hourly peak for exactly " + hours + " hours. Count paid devices above two per app. "+
        "Enter 1 per paid device and leave Included at zero. Otherwise use device-hours. Check earned messages for all devices separately."
    });
  }
  // The other returned overage meter does not specify its applicable tier.
  add(central, "Tier 0 excess after pooled allowance", "1K excess messages", central,
    central, "Standard", "Standard Overage Messages ST0", "1K", global);

  globalThis.RetailPlatform = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailPlatform;
})();
