// The planner requires one named group per monthly allowance. "thresholds"
// are expressed in planner units. The API can use smaller packs.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  const global = {global:true};
  function offer(service, sku, unit, apiService, product, apiSku, meter, apiUnit, options) {
    rules.push(Object.freeze({service,sku,unit,apiService,product,apiSku,meter,apiUnit,...options}));
  }
  function grant(amount, scope, options = {}) {
    return {thresholds:Object.freeze([amount]), freeFirst:true, allowanceScope:scope, ...options};
  }

  // https://azure.microsoft.com/en-us/pricing/details/app-service/static/
  // Observed in eastus2. Standard App is already a monthly estimate.
  // Only the managed Front Door add-on needs a 730-hour conversion.
  // Legacy net overage quotes must never receive a second 100 GB grant.
  const swa = (sku, unit, meter, apiUnit, options) =>
    offer("Static Web Apps",sku,unit,"Azure App Service","Static Web Apps","Standard",meter,apiUnit,options);
  swa("Standard","app-month","Standard App","1/Month");
  swa("Enterprise-grade edge","edge app-month","Standard Azure Front Door Add-on","1 Hour",{multiplier:730});
  swa("Standard bandwidth","GB of total bandwidth","Standard Bandwidth Usage","1 GB",
    grant(100,"eligible Static Web Apps in one subscription"));

  // https://azure.microsoft.com/en-us/pricing/details/service-bus/
  // "Standard Base Unit" also has a 1/Month record under a different ID.
  // Select only the hourly meter after validating the sibling unit locally.
  const messaging = (service,sku,unit,apiSku,meter,apiUnit,options) =>
    offer(service,sku,unit,"Service Bus","Service Bus",apiSku,meter,apiUnit,{regionalPair:true,...options});
  const bus = (sku,unit,meter,apiUnit,options) =>
    messaging("Service Bus",sku,unit,"Standard",meter,apiUnit,options);
  bus("Standard","subscription-hour","Standard Base Unit","1/Hour",{
    siblingUnit:'1/Month',usageNote:"Count each hour with an active Standard namespace once per subscription. Check cross-region billing before grouping."
  });
  // These regional primaries have distinct published schedules. A
  // shorter response from a different region must never select one.
  const uaeOps=Object.freeze({regionalPair:false,thresholds:Object.freeze([87,2487]),freeFirst:false,
    usageNote:"UAE Standard operations are charged from the first operation. Group total millions by subscription. No 13 million deduction."});
  const localGrant=n=>Object.freeze({regionalPair:false,thresholds:Object.freeze([n])});
  const connections=localGrant(1000);
  function standardBands(starts,scope,regions,regionNote) {
    return {thresholds:Object.freeze(starts),freeFirst:true,allowanceScope:scope+" in one Standard subscription",
      regions:Object.freeze(regions),regionNote};
  }
  bus("Standard operations","million operations","Standard Messaging Operations","1M",
    standardBands([13,100,2500],"billable operations",
      {malaysiawest:localGrant(13),uaecentral:uaeOps,uaenorth:uaeOps},
      "Use gross millions in one monthly group per subscription. UAE Central and UAE North charge from the first operation. Other supported regions include 13 million. Malaysia West has one paid band."));
  bus("Standard brokered connections","connection-month","Standard Brokered Connection","1",
    standardBands([1000,100000,500000],"prorated hourly connection peaks",
      {malaysiawest:connections,southafricanorth:connections,southafricawest:connections},
      "Share 1,000 connections across a subscription. Malaysia West, South Africa North and South Africa West have one paid band."));

  // The monthly estimate is 730 billed listener hours. Transfer takes
  // gross GB. Keep older manually quoted net overages out of this lookup.
  messaging("Relay","Hybrid Connections","listener-month","Hybrid Connections",
    "Hybrid Connections Listener Unit","1 Hour",{multiplier:730});
  messaging("Relay","Hybrid transfer","GB of total hybrid transfer","Hybrid Connections",
    "Hybrid Connections Data Transfer","1 GB",grant(5,"all listener units sharing a Hybrid Connections allowance"));

  // https://azure.microsoft.com/en-us/pricing/details/automation/
  // A monthly credit or flat discount can exclude these grants.
  const accounts = "all eligible Automation accounts in one subscription";
  offer("Automation","Process automation","job minute","Automation","Process Automation",
    "Basic","Basic Runtime","1 Minute",grant(500,accounts,global));
  offer("Automation","Process automation watchers","watcher-hour","Automation","Process Automation",
    "Basic","Watcher","1 Hour",grant(744,accounts,global));
  // Non-Azure nodes are prorated hourly. A monthly average alone cannot
  // establish the eligible number of registered nodes.

  // https://azure.microsoft.com/en-us/pricing/details/api-management/
  // Do not reuse the subscription grant for gateways on a dedicated tier.
  offer("API Management","Consumption","10K API operations","API Management","API Management",
    "Consumption","Consumption Calls","10K",grant(100,"Consumption operations in one subscription"));
  for (const [tier, packs] of [["Basic v2",1000],["Standard v2",5000]]) {
    offer("API Management",tier+" calls (add gateway separately)","10K gateway operations",
      "API Management","API Management",tier,tier+" Calls","10K",grant(packs,"requests for one "+tier+" service"));
  }

  // https://azure.microsoft.com/en-us/pricing/details/event-grid/
  // The Global 100K meter has the Basic allowance. The regional Standard
  // namespace meters instead have a million operations in their free band.
  offer("Event Grid","Basic","million operations","Event Grid","Event Grid",
    "Standard","Standard Operations","100K",grant(0.1,"eligible Basic operations",{global:true,multiplier:10}));

  offer("Event Grid","Standard namespace","throughput unit-hour","Event Grid","Event Grid",
    "Standard","Standard Throughput Unit","1 Hour");
  for (const kind of ["Event","MQTT"]) {
    offer("Event Grid","Standard namespace "+kind+" operations","million "+(kind==="MQTT"?"MQTT":"event")+" operations",
      "Event Grid","Event Grid","Standard","Standard "+kind+" Operations","1M",
      grant(1,"eligible Standard "+kind+" operations"));
  }

  // https://learn.microsoft.com/en-us/azure/azure-monitor/app/data-retention-privacy
  // Global Analytics Logs only. Never infer this price from the location
  // of the workspace or add a second allowance under Application Insights.
  offer("Log Analytics","Analytics Logs PAYG (billing account)","GB","Log Analytics","Log Analytics",
    "Analytics Logs","Analytics Logs Data Ingestion","1 GB",grant(5,"eligible Analytics Logs across the billing account",global));

  // https://azure.microsoft.com/en-us/pricing/details/logic-apps/
  // https://learn.microsoft.com/en-us/answers/questions/466997/what-scope-does-azure-logic-apps-free-4000-built-i
  // The single positive Consumption action meter prices usage after the
  // documented grant. Do not extend that grant to connector requests.
  const logic = (sku, unit, meter, apiUnit, options = global) =>
    offer("Logic Apps",sku,unit,"Logic Apps","Logic Apps","Consumption","Consumption "+meter,apiUnit,options);
  logic("Consumption built-in actions","action execution","Built-in Actions","1",
    grant(4000,"Consumption built-in actions in one subscription",{global:true,publishedGrant:true}));
  logic("Consumption standard connectors","standard connector call","Standard Connector Actions","1");
  logic("Consumption enterprise connectors","enterprise connector call","Enterprise Connector Actions","1");
  logic("Consumption data retention","GB-month retained","Data Retention","1 GB/Month");

  // https://azure.microsoft.com/en-us/pricing/details/functions/
  // Execution counts are billed in API packs of ten. Gross resource
  // consumption has a separate grant, measured in GB-seconds.
  for (const [sku,product,apiSku,count,duration,location] of [
    ["Consumption","Functions","Standard",1,400000,global],
    ["Flex On Demand","Flex Consumption","On Demand",0.25,100000,{}]
  ]) {
    const scope = "eligible "+sku+" apps in one paid subscription";
    offer("Functions",sku,"million executions","Functions",product,apiSku,apiSku+" Total Executions","10",
      grant(count,scope,{...location,multiplier:100000}));
    offer("Functions",sku,"GB-second","Functions",product,apiSku,apiSku+" Execution Time","1 GB Second",
      grant(duration,scope,location));
  }

  // https://azure.microsoft.com/en-us/pricing/details/container-apps/
  // The published request grant is absent from this single flat API price.
  // Never apply it to jobs or repeat it in each region.
  offer("Container Apps","Consumption requests (exclude jobs)","million requests",
    "Azure Container Apps","Azure Container Apps","Standard","Standard Requests","1M",
    grant(2,"eligible requests across one subscription",{publishedGrant:true}));

  // https://azure.microsoft.com/en-us/pricing/details/container-instances/
  // Windows software is additional to the regional CPU and memory rates.
  offer("Container Instances","Standard Windows software","licensed vCPU-hour","Container Instances",
    "Container Instances","Standard","Standard Windows Software Duration","1 Second",{global:true,multiplier:3600});

  globalThis.RetailAllowances = Object.freeze(rules);
  if (typeof module!=="undefined" && module.exports) module.exports = globalThis.RetailAllowances;
})();
