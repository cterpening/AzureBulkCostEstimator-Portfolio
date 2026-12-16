// Exact primary Consumption meter identifiers observed in East US or Global.
// No price data. Verify eligibility, billable quantities and shared allowances
// before selecting a rate. Only a single flat offer per billing region is accepted.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function productRules(service, apiService = service, global = false) {
    return (sku, unit, apiSku, meter, apiUnit, multiplier) => {
      const item = {service, sku, unit, apiService, product:apiService, apiSku, meter, apiUnit};
      if (apiService === "Service Bus") item.regionalPair = true;
      else if (global) item.global = true;
      if (multiplier) item.multiplier = multiplier;
      rules.push(Object.freeze(item));
    };
  }
  const globalRules = (service, apiService = service) => productRules(service, apiService, true);

  // https://azure.microsoft.com/en-us/pricing/details/api-management/
  // Dedicated v2 only. The included requests and any excess are independent
  // of these first-unit hours. Never attach this price to Consumption calls.
  const gateway = productRules("API Management");
  for (const [tier, limit] of [["Basic v2", "10M"], ["Standard v2", "50M"], ["Premium v2", ""]]) {
    const excess = limit ? " (quote requests above " + limit + "/month separately)" : "";
    gateway(tier + " first unit only" + excess, "gateway unit-hour", tier, tier + " Unit", "1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/app-configuration/
  // https://learn.microsoft.com/en-us/azure/azure-app-configuration/faq
  // Compute daily overages separately for each store and each replica.
  // The Developer meter bills 1K requests, one tenth of the guide unit.
  const config = productRules("App Configuration");
  config("Developer store (3,000 daily requests included)", "store-day",
    "Developer", "Developer Instance", "1/Day");
  config("Developer store (excess above 3,000/day)", "10K excess store requests",
    "Developer", "Developer Overage Operations", "1K", 10);
  config("Premium store (one replica included)", "store-day",
    "Premium", "Premium Instance", "1/Day");
  config("Premium store (excess above 800,000/day)", "10K excess store requests",
    "Premium", "Premium Overage Operations", "10K");
  config("Premium additional replica", "replica-day",
    "Premium", "Premium Replica Instance", "1/Day");
  config("Premium replica (excess above 800,000/day per replica)", "10K excess replica requests",
    "Premium", "Premium Replica Overage Operations", "10K");
  const replicas = globalRules("App Configuration");
  replicas("Standard replica", "replica-day", "Standard", "Standard Replica Instance", "1/Day");
  replicas("Standard replica (excess above 200,000/day per replica)", "10K excess replica requests",
    "Standard", "Standard Replica Overage Operations", "10K");

  // https://azure.microsoft.com/en-us/pricing/details/event-hubs/
  // Count billable 64 KB ingress events. Capture accrues by the hour on
  // Standard throughput units, with destination storage billed separately.
  const throughput = globalRules("Event Hubs");
  for (const tier of ["Standard", "Basic"]) {
    throughput(tier, "throughput unit-hour", tier, tier + " Throughput Unit", "1 Hour");
    throughput(tier + " ingress (64 KB events)", "million ingress events", tier, tier + " Ingress Events", "1M");
  }
  throughput("Standard Capture", "capture throughput unit-hour", "Standard", "Standard Capture", "1 Hour");
  // These are alternatives to Standard throughput units. Both tiers bundle
  // ingress events and Capture. Neither price represents namespace storage.
  const hubs = productRules("Event Hubs");
  hubs("Premium", "processing unit-hour", "Premium", "Premium Processing Unit", "1 Hour");
  hubs("Dedicated (four-hour minimum)", "capacity unit-hour", "Dedicated", "Dedicated Capacity Unit", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/service-bus/
  // Basic operations and Premium capacity are alternate tiers. Standard has
  // a shared subscription fee, two base meter units and volume bands.
  const bus = productRules("Service Bus");
  bus("Basic messaging operations", "million operations", "Basic", "Basic Messaging Operations", "1M");
  bus("Premium (confirm billed units across partitions and daily peak)", "messaging unit-hour",
    "Premium", "Premium Messaging Unit", "1/Hour");
  // Hybrid Connections are metered by Service Bus. Never apply this rate
  // to listener-months or to data transfer above the shared allowance.
  const relay = productRules("Relay", "Service Bus");
  relay("Hybrid Connections (whole hours)", "listener-hour", "Hybrid Connections",
    "Hybrid Connections Listener Unit", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/web-pubsub/
  // https://learn.microsoft.com/en-us/azure/azure-web-pubsub/concept-billing-model
  // The additional meter accepts daily net excess only. For each unit-day
  // remove one million 2 KB outbound equivalents before totaling overages.
  const pubsub = productRules("Web PubSub");
  for (const tier of ["Standard", "Premium"]) {
    pubsub(tier, "unit-day", tier, tier + " Unit", "1/Day");
    pubsub(tier + " excess after daily allowance", "million excess equivalent messages",
      tier, tier + " Message", "1M");
  }

  // https://azure.microsoft.com/en-us/pricing/details/notification-hubs/
  // Dedicated add-on charge only. Exclude direct-send and push volume bands.
  const notification = productRules("Notification Hubs");
  notification("Private Link add-on", "Private Link add-on month", "Private Link", "Private Link Unit", "1/Month");

  // https://azure.microsoft.com/en-us/pricing/details/fluid-relay/
  // The starting example does not distinguish Basic from Standard.
  const fluid = productRules("Fluid Relay", "Azure Fluid Relay");
  fluid("Standard operations in", "million inbound operations", "Standard", "Standard Operations In", "1M");
  fluid("Standard operations out", "million outbound operations", "Standard", "Standard Operations Out", "1M");
  fluid("Standard connectivity", "million client connectivity minutes",
    "Standard", "Standard Client Connectivity Minutes", "1M");
  fluid("Standard storage", "GB-month of session data", "Standard", "Standard Storage", "1 GB/Month");

  globalThis.RetailIntegration = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailIntegration;
})();
