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
