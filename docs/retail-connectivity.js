// Public meter identifiers only. Most connectivity meters use Global.
// DDoS and Virtual WAN use the billing region of each plan or hub.
(() => {
  "use strict";
  const rules = [];
  function serviceOffers(service, apiService, product = apiService) {
    return (sku, unit, apiSku, meter, apiUnit, allowance) => {
      rules.push(Object.freeze({service, sku, unit, apiService, product, apiSku, meter, apiUnit,
        global:true, ...allowance}));
    };
  }
  function grant(allowanceScope, ...thresholds) {
    return {allowanceScope, freeFirst:true, thresholds:Object.freeze(thresholds)};
  }

  // https://azure.microsoft.com/en-us/pricing/details/ddos-protection/
  // https://learn.microsoft.com/en-us/azure/ddos-protection/ddos-pricing-guide
  // 730 times the exact hourly price matches the published monthly plan
  // and resource rates. The API's flat resource meter omits the 100 IPs
  // included in each plan. Do not apply it directly to the full IP count.
  const blockedRegions = Object.freeze([
    "australiacentral2", "brazilsoutheast", "denmarkeast", "francesouth",
    "germanynorth", "norwayeast", "norwaywest", "qatarcentral", "saudiarabiaeast",
    "southeastasia3", "switzerlandnorth", "switzerlandwest"
  ]);
  const plan = "Network Protection", api = "Azure DDOS Protection";
  function protection(sku, unit, suffix, options) {
    rules.push(Object.freeze({
      service:"DDoS Protection", sku, unit, apiService:api, product:api,
      apiSku:plan, meter:plan + " " + suffix, apiUnit:"1 Hour", regionalPair:true, blockedRegions,
      ...options
    }));
  }
  protection("Network Protection (730 h)", "plan-month", "Plan", {
    fullMonth:true, multiplier:730,
    usageNote:"Count the plan once across all linked networks and subscriptions. Use one full month per plan. For partial months use actual billed plan-hours."
  });
  protection(plan, "plan-hour", "Plan", {
    usageNote:"For a partial month enter the hours the plan was active. Verify any excess IP charges separately for the same period."
  });
  protection("All protected IPs (730 h)", "protected IP-month", "Resource", {
    fullMonth:true, multiplier:730, publishedGrant:true,
    ...grant("one Network Protection plan across subscriptions", 100),
    usageNote:"Group all distinct IPs covered for the full month under one plan in its billing region. Include the first 100. For changing counts or partial months use a quote."
  });

  // https://azure.microsoft.com/en-us/pricing/details/virtual-wan/
  // https://learn.microsoft.com/en-us/azure/virtual-wan/pricing-concepts
  // Each request uses the hub region. Some offers have a direct regional
  // primary. Others require a matching Global or East US record.
  // check_virtual_wan_prices.py verifies the region exclusions.
  const preview = ["saudiarabiaeast", "southeastasia3"];
  const route = Object.freeze([...preview,"brazilsoutheast","denmarkeast","polandcentral","qatarcentral"]);
  const enhanced = Object.freeze([...route,"swedencentral"]);
  const standard = Object.freeze([...enhanced,"germanynorth","norwaywest","uaecentral"]);
  const wan = "Virtual WAN", regularHub = "Standard virtual hub";
  const integrated = "Hub with route maps or third-party policy";
  const policy = "Standard Hub with Firewall policies for Third party security provider(s)";
  function virtualWan(sku, unit, apiSku, meter, blockedRegions, usageNote, apiService=wan, pairRegion) {
    rules.push(Object.freeze({
      service:wan, sku, unit, apiService, product:apiService, apiSku, meter,
      apiUnit:unit.startsWith("GB ") ? "1 GB" : "1 Hour", regionalPair:true, ...(pairRegion ? {pairRegion} : {}),
      blockedRegions, usageNote
    }));
  }
  virtualWan(regularHub, "hub-hour", "Standard Hub", "Standard Hub Unit", standard,
    "Count each Standard hub once. Use the separate route map or third-party policy offer if applicable. Basic WAN hubs have no base or router processing fee.");
  virtualWan(integrated, "hub-hour", policy, policy + " Unit", enhanced,
    "Use instead of the Standard hub rate when the hub has route maps or the applicable third-party integration policy. Check overlapping Firewall Manager fees.", wan, "eastus");
  virtualWan(regularHub, "GB hub processing", "Standard Hub", "Standard Hub Data Processed", standard,
    "Use billable Standard hub router GB. Exclude same-hub VNet-to-branch and branch-to-branch traffic. Check peering and inter-region transfer separately.");
  virtualWan(integrated, "GB hub processing", policy, policy + " Data Processed", standard,
    "Use billable router GB on the integrated hub. Exclude same-hub VNet-to-branch and branch-to-branch traffic and overlapping Standard hub traffic.");
  for (const kind of ["S2S","P2S","ExpressRoute"]) {
    const name = kind === "ExpressRoute" ? kind : "VPN " + kind;
    const scale = name + " Scale Unit", connection = name + " Connection Unit";
    virtualWan(scale, kind + " scale unit-hour", scale, scale, standard,
      kind === "ExpressRoute" ? "Sum only units 1–5 of 2 Gbps per gateway in each deployment hour. Price units 6–10 separately." :
        "Count provisioned 500 Mbps units across deployment hours. Exclude duplicate standby gateway instances.");
    virtualWan(connection, kind + " connection-hour", connection, connection, standard,
      "Sum billed " + kind + " connection units across deployment hours for this hub. Check any separate circuit or transfer charges.");
  }
  const extra = "ExpressRoute Additional Scale Unit";
  virtualWan(extra, "ExpressRoute additional scale unit-hour", extra, extra, standard,
    "Count units 6–10 only. Eight units for two hours use ten first-band unit-hours and six additional unit-hours.");
  const nva = "NVA Infrastructure Unit", routing = "Routing Infrastructure Unit";
  virtualWan(nva, "NVA unit-hour", nva, nva, enhanced,
    "Count 500 Mbps infrastructure units by hour. Verify the marketplace license separately.");
  virtualWan(routing, "routing unit-hour", routing, routing, route,
    "Enter billed additional routing unit-hours. Exclude included capacity. Check the count of connected VMs and any manually reserved capacity.", wan, "eastus");
  const lb = "Firewall NVA Data Processing";
  virtualWan(lb, "GB firewall NVA processing", lb, lb + " Data Processed", route,
    "Enter only the load balancer processing for a firewall appliance. Exclude any duplicate load balancer charges.");
  // https://learn.microsoft.com/en-us/azure/firewall/firewall-faq
  // https://learn.microsoft.com/en-us/azure/firewall/prescaling
  // A Qatar price appears in the table but Microsoft rules out deployment.
  const firewall = Object.freeze([...preview,"denmarkeast","indiasouthcentral","qatarcentral"]);
  for (const [tier, other] of [
    ["Basic", ["brazilsoutheast","germanynorth","switzerlandwest"]],
    ["Standard", []], ["Premium", ["germanynorth","norwaywest"]]
  ]) {
    const sku = tier + " Secured Virtual Hub", excluded = Object.freeze([...firewall,...other]);
    // Microsoft calls only the Standard SKU "Secure" in the API.
    const apiSku = tier === "Standard" ? "Standard Secure Virtual Hub" : sku;
    const capacity = tier === "Basic" ? "" :
      " For prescaling, quote capacity unit-hours above two per firewall separately. Prescaling excludes hubs with customer-provided public IPs.";
    virtualWan(sku, "secured hub firewall-hour", apiSku, apiSku + " Deployment", excluded,
      "Count " + tier + " firewall hours once in this secured hub. Avoid duplicate standalone charges. Quote paid add-ons separately." + capacity, "Azure Firewall");
    virtualWan(sku, "GB secured hub firewall processing", apiSku, apiSku + " Data Processed", excluded,
      "Use the volume billed by the " + tier + " secured hub firewall. Verify the tier matches the deployment.", "Azure Firewall");
  }

  // https://azure.microsoft.com/en-us/pricing/details/azure-maps/
  // https://learn.microsoft.com/en-us/azure/azure-maps/understanding-azure-maps-transactions
  // Use billed transaction counts in thousands. A tile request, batch or
  // matrix is not necessarily one transaction. Keep each meter separate.
  const maps = serviceOffers("Maps", "Azure Maps");
  for (const [apiSku, name, unit, free] of [
    ["Location Insights", "Routing", "1K transactions", 1],
    ["Location Insights", "Search", "1K search transactions", 5],
    ["Location Insights", "Traffic", "1K traffic transactions", 1],
    ["Location Insights", "Weather", "1K weather transactions", 1],
    ["Location Insights", "Geolocation", "1K geolocation transactions", 5],
    ["Location Insights", "Timezone", "1K time zone transactions", 5],
    ["Maps", "Base Map Tiles", "1K base map tile transactions", 5],
    ["Maps", "Traffic Tiles", "1K traffic tile transactions", 5],
    ["Maps", "Imagery Tiles", "1K imagery tile transactions", 1],
    ["Maps", "Weather Tiles", "1K weather tile transactions", 1],
    ["Maps", "Static Map Images", "1K static map images", 1]
  ]) {
    maps("Gen2 " + name.toLowerCase(), unit, apiSku, apiSku + " " + name, "1K",
      grant("one Gen2 " + name + " billing scope. Check volume discounts separately", free));
  }

  // https://azure.microsoft.com/en-us/pricing/details/network-watcher/
  // https://learn.microsoft.com/en-us/azure/network-watcher/vnet-flow-logs-overview
  // https://learn.microsoft.com/en-us/azure/network-watcher/network-watcher-nsg-flow-logging-overview
  const watcher = serviceOffers("Network Watcher", "Network Watcher");
  watcher("Virtual network flow logs", "GB", "Standard", "Standard VNet Flow Logs Collected", "1 GB",
    grant("virtual network flow logs in one subscription", 5));
  watcher("Existing NSG flow logs", "GB", "Standard", "Standard Network Logs Collected", "1 GB",
    grant("NSG flow logs in one subscription", 5));
  watcher("Network diagnostic tools", "diagnostic check", "Standard", "Standard Diagnostic Tool API", "1",
    grant("eligible diagnostic checks", 1000));
  watcher("Connection Monitor", "test-month", "Standard", "Standard Connection Monitor Test", "1",
    grant("eligible Connection Monitor tests", 10, 240010, 750010, 1000010));
  // Processing includes its own Log Analytics cost. Select one interval.
  watcher("Traffic Analytics 60-minute", "GB processed", "Standard", "Standard Traffic Analytics Processing", "1 GB");
  watcher("Traffic Analytics 10-minute", "GB processed", "Standard",
    "Standard Traffic Analytics Processing at 10-Minute Interval", "1 GB");

  // https://azure.microsoft.com/en-us/pricing/details/signalr-service/
  // Enter daily excess after the million messages per unit grant, then
  // sum over the billing month. Unused messages cannot move to other days.
  const signal = serviceOffers("SignalR Service", "SignalR");
  for (const tier of ["Standard", "Premium"]) {
    signal(tier, "unit-day", tier, tier + " Unit", "1/Day");
    signal(tier + " after daily grants", "million excess outbound messages", tier, tier + " Message", "1M");
  }

  // https://azure.microsoft.com/en-us/pricing/details/firewall-manager/
  // Enter billable policy-region months separately from the actual hours
  // of analytics enablement and third-party integration deployments.
  const manager = serviceOffers("Firewall Manager", "Azure Firewall Manager");
  manager("Policy Analytics", "policy-hour", "Policy analytics", "Policy analytics Deployment", "1 Hour");
  // Microsoft's pricing month for this deployment meter is 730 hours.
  manager("Policy Analytics (730 h)", "policy-month", "Policy analytics", "Policy analytics Deployment", "1 Hour",
    {multiplier:730,usageNote:"A pricing month covers exactly 730 enabled hours. Use policy-hour for actual whole hours. Count each policy once."});
  manager("Billable policies by region", "policy-region-month", "Standard", "Standard Policy per Region", "1/Month");
  const hub = "Secured Virtual Hub with 3rd Party Integration";
  manager(hub, "integrated hub-hour", hub, hub + " Deployment", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/expressroute/
  // Sum scale units for each provisioned hour. A circuit fee is separate.
  serviceOffers("ExpressRoute Gateway", "ExpressRoute", "ExpressRoute Gateway")(
    "ErGwScale", "scale unit-hour", "ErGwScale", "ErGwScale Unit", "1 Hour");

  globalThis.RetailConnectivity = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailConnectivity;
})();
