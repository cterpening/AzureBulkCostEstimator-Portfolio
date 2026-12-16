// Public meter identifiers only. These offers require the literal Global
// billing region and a fresh primary Consumption response.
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
