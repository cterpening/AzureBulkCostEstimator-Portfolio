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

  // https://azure.microsoft.com/en-us/pricing/details/communication-services/
  // https://learn.microsoft.com/en-us/azure/communication-services/concepts/pricing
  // https://learn.microsoft.com/en-us/azure/communication-services/concepts/email-pricing
  // Standalone offers for eligible resources only. Names of billing services
  // differ from the family name. Distinguish InterOp, carrier and streaming
  // meters even if their rates happen to match standard IP or chat.
  const east = Object.freeze({zone:"eastus"});
  const worldwide = Object.freeze({global:true});
  const mail = Object.freeze({regionalPair:true,blockedRegions:Object.freeze([
    "austriaeast","belgiumcentral","chilecentral","denmarkeast","indiasouthcentral",
    "indonesiacentral","malaysiawest","newzealandnorth","qatarcentral","saudiarabiaeast",
    "southeastasia3","spaincentral","taiwannorth"
  ])});
  function communication(sku,unit,apiService,product,apiSku,meter,apiUnit,productId,location,usageNote) {
    const hint=location===east?"East US billing only. Keep other regions on verified quotes.":
      location===worldwide?"Global billing meter. Check availability and eligibility separately.":
      "Use the deployment region. Verify both send and transfer rates.";
    rules.push(Object.freeze({service:"Communication Services",sku,unit,apiService,product,
      apiSku,meter,apiUnit,productId,...location,usageNote:hint+" "+usageNote}));
  }
  communication("Voice and video over IP","user-minute","Voice","Voice and Video Calling",
    "A2AGroupCalling","A2AGroupCalling User Minute","1","DZH318Z0DJ0L",east,
    "Use connected user-minutes for billable app-to-app participants. Keep partial minutes. Verify eligibility. Teams interoperability and phone legs use different offers.");
  communication("Mixed audio","mixed recording minute","Voice","Call Recording",
    "Single Channel Mixed Audio","Single Channel Mixed Audio Recording","1 Minute","DZH318Z08NHH",worldwide,
    "Use the total minutes of single-channel mixed audio. Count one recording per call regardless of participant count.");
  communication("Mixed audio and video","mixed recording minute","Voice","Call Recording",
    "Mixed Audio and Video","Mixed Audio and Video Recording","1 Minute","DZH318Z08NHH",worldwide,
    "Count recording minutes once per mixed video recording. Do not also charge mixed audio for that same file.");
  communication("Unmixed audio","recorded participant-minute","Voice","Call Recording",
    "Unmixed Audio","Unmixed Audio Recording Participant","1 Minute","DZH318Z08NHH",worldwide,
    "Sum recorded audio minutes per participant. Keep separate tracks distinct from mixed recordings and call duration.");
  communication("Closed captions","caption minute","Voice","Closed Captions",
    "Standard","Standard Minute","1","DZH318Z0FW2C",worldwide,
    "Use billable caption minutes from usage records. Confirm whether your offer includes captions.");
  communication("Basic chat messages","chat message sent","Messaging","Chat",
    "Basic","Basic Sent Message","1","DZH318Z0D973",east,
    "Use eligible app chat messages sent. Exclude Teams interoperability, SMS and carrier charges.");
  communication("Email sends","email sent","Email","Email",
    "Basic","Basic Sent Email","1","DZH318Z09TM8",mail,
    "Count one send per recipient. Add the separate data transfer charge.");
  communication("Email transfer","MB of email data","Email","Email",
    "Basic","Basic Data Transferred","1 MB","DZH318Z09TM8",mail,
    "Sum MB across recipients, including headers, body and attachments. Add the separate send charge.");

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
