// Scope and volume bands checked against Microsoft pricing and primary
// retail meters. These are breakpoints in the published billing units.
// No regional inference. The user must specify the offer's billing zone.
(() => {
  "use strict";
  const offers = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, thresholds, zone) {
    const offer = {service,sku,unit,apiService,product,apiSku,meter,apiUnit};
    if (zone) offer.zone = zone;
    else offer.global = true;
    if (thresholds) offer.thresholds = Object.freeze(thresholds);
    offers.push(Object.freeze(offer));
  }
  // https://azure.microsoft.com/en-us/pricing/details/bandwidth/
  // https://learn.microsoft.com/en-us/azure/virtual-network/ip-services/routing-preference-overview
  // The API's later MGN thresholds differ from the public decimal TB
  // table. Validate every tier but stop costing before they diverge.
  for (const [route,product,thresholds,maxUsage] of [
    ["Microsoft network","Rtn Preference: MGN",[100,10335,51295,153695,512095],10100],
    ["routing preference Internet","Bandwidth - Routing Preference: Internet",[100,10100,50100,150100],500000]
  ]) {
    const limit=maxUsage.toLocaleString("en-US");
    offers.push(Object.freeze({
      service:"Bandwidth",sku:"Internet outbound, "+route,unit:"GB",apiService:"Bandwidth",
      product,apiSku:"Standard",meter:"Standard Data Transfer Out",apiUnit:"1 GB",
      freeFirst:true,regionalPair:true,thresholds:Object.freeze(thresholds),maxUsage,
      allowanceScope:"the entire eligible monthly billing scope",
      usageNote:"Use gross outbound GB in the source region. Share the first 100 GB once per month. "+
        (maxUsage===10100?"Use the Microsoft network route. Later API tiers disagree with the pricing table. ":
          "Confirm transit ISP routing is enabled. ")+
        "Use a quote above "+limit+" GB or if the same allowance spans regions or routes."
    }));
  }

  // The primary API meter identifies only the source. The explicit SKU
  // confirms a different region on the same continent. Only include source
  // regions reconciled with Microsoft's intra-continental price table.
  offers.push(Object.freeze({
    service:"Bandwidth",sku:"Different region within the same continent",unit:"GB inter-region outbound",
    apiService:"Bandwidth",product:"Rtn Preference: MGN",productId:"DZH318Z0BNVX",
    apiSku:"Standard",meter:"Standard Inter-Region Data Transfer",apiUnit:"1 GB",
    allowedRegions:Object.freeze([
      "canadacentral","canadaeast","centralus","eastus","eastus2","mexicocentral","northcentralus",
      "southcentralus","westcentralus","westus","westus2","westus3",
      "austriaeast","belgiumcentral","denmarkeast","francecentral","francesouth","germanynorth",
      "germanywestcentral","italynorth","northeurope","norwayeast","norwaywest","spaincentral",
      "swedencentral","switzerlandnorth","switzerlandwest","uksouth","ukwest","westeurope",
      "centralindia","eastasia","indiasouthcentral","japaneast","japanwest","koreacentral","koreasouth",
      "southeastasia","southindia","taiwannorth","westindia","australiacentral","australiacentral2",
      "australiaeast","australiasoutheast","newzealandnorth","qatarcentral","brazilsouth"
    ]),
    usageNote:"Confirm both endpoints are on the same continent, in different Azure regions. Enter outbound GB in the source region, compressed for Site Recovery. No Internet allowance. Exclude peering, VPN and same-region traffic. Quote other routes."
  }));

  // https://azure.microsoft.com/en-us/pricing/details/private-link/
  for (const [flow, direction] of [["Ingress","inbound"], ["Egress","outbound"]]) {
    add("Private Link", "Private endpoint", "GB processed "+direction,
      "Virtual Network", "Virtual Network Private Link", "Standard",
      "Standard Data Processed - "+flow, "1 GB", [1000000,5000000]);
  }
  // https://azure.microsoft.com/en-us/pricing/details/traffic-manager/
  // https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring
  // https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-faqs
  // The table gives endpoint-months for API unit "1". Only count an
  // unchanged population for a full month. Fast and HTTPS are add-ons.
  function traffic(sku,unit,apiSku,meter,usageNote,extra={}) {
    offers.push(Object.freeze({
      service:"Traffic Manager",sku,unit,apiService:"Traffic Manager",product:"Traffic Manager",
      productId:"DZH318Z0BNXM",apiSku,meter,apiUnit:extra.fullMonth?"1":"1M",global:true,
      usageNote,...extra
    }));
  }
  traffic("Azure Endpoint queries", "million queries", "Azure Endpoint", "DNS Queries",
    "Count each DNS query once in the monthly billing group. A parent query answered through a child counts only against the parent.",
    {thresholds:Object.freeze([1000])});
  for (const [label,apiSku] of [["Azure","Azure Endpoint"],["External","Non-Azure Endpoint"]]) {
    const month=" Use one month per "+(label==="Azure"?label:"external")+" endpoint. For changing counts use a verified quote.";
    traffic(label+" basic checks", "monitored endpoint-month", apiSku, apiSku+" Health Checks",
      "Count monitored endpoints once. Exclude nested profiles. Fast and HTTPS checks are separate add-ons."+month,
      {fullMonth:true});
    traffic(label+" fast checks", "fast check endpoint-month", apiSku, apiSku+" Fast Interval Health Check Add-ons",
      "Add to basic checks for endpoints with 10-second probing. Exclude standard 30-second checks."+month,
      {fullMonth:true});
    traffic(label+" HTTPS checks", "HTTPS check endpoint-month", apiSku, apiSku+" HTTPS Health Check Add-On",
      "Add to basic checks only for HTTPS monitoring. Count fast probing separately if enabled."+month,
      {fullMonth:true});
  }
  traffic("Nested profiles", "nested endpoint-month", "Nested Endpoint", "Nested Endpoint Nested Endpoint",
    "Use one month per nested endpoint. Charge monitoring on the child profile’s endpoints only. Do not repeat the parent DNS query. Use a quote for changing counts.",
    {fullMonth:true,armSkuName:"Nested Endpoint"});
  // The equally priced Non-Azure Region record is not an eligible offer.
  traffic("Azure region measurements", "million measurements", "Azure Region", "Azure Region Real User Measurements",
    "Use millions of reported measurements of Azure regions while enabled. Page views can produce several measurements. Confirm the current zero rate.",
    {freeMeter:true});
  traffic("Traffic View", "million data points", "Traffic View", "Traffic View Data Points Processed",
    "Count millions of query data points processed while Traffic View is enabled, separately from DNS queries.");

  // https://azure.microsoft.com/en-us/pricing/details/dns/
  function dns(service, sku, unit, apiSku, meter, apiUnit, thresholds) {
    add(service, sku, unit, "Azure DNS", "Azure DNS", apiSku, meter, apiUnit, thresholds, "Nonregional");
  }
  dns("DNS", "Public queries", "million queries", "Public", "Public Queries", "1M", [1000]);
  // Microsoft prorates hosted zones daily. The monthly schedule below
  // applies only to a constant population for the entire billing month.
  // The private query response lacks the second published band.
  for (const kind of ["Public","Private"]) {
    offers.push(Object.freeze({
      service:"DNS",sku:kind+" zones (full month)",unit:"zone-month",zone:"Nonregional",
      apiService:"Azure DNS",product:"Azure DNS",apiSku:kind,meter:kind+" Zone",apiUnit:"1",
      fullMonth:true,thresholds:Object.freeze([25]),
      usageNote:"Enter 1 month per zone or a combined reading equal to the zone count. "+
        "Use one group per billing scope and zone type. For changes during the month check daily counts and use a quote."
    }));
  }
  // Billing zones must be entered explicitly. Never guess from a region.
  // The domains API unit "1" is one published 1,000-domain monthly unit.
  const zones=Object.freeze(["Zone 1","Zone 2","Zone 3","Zone 4"]);
  const policy=Object.freeze({service:"DNS Security Policy",apiService:"Azure DNS",product:"Azure DNS",
    productId:"DZH318Z0BNX0",zone:zones[0],zones});
  offers.push(Object.freeze({...policy,sku:"Queries with rules configured",unit:"million queries",
    apiSku:"DNS Security Policy Queries",meter:"DNS Security Policy Queries",apiUnit:"1M",
    usageNote:"Enter millions of evaluated queries while rules are configured. Confirm the policy billing zone. Check ordinary DNS hosting separately."
  }));
  offers.push(Object.freeze({...policy,sku:"Full 1K domain groups (full month)",unit:"1K listed domains-month",
    apiSku:"DNS Security Policy Domains",meter:"DNS Security Policy Domains Managed Domain",apiUnit:"1",
    usageNote:"Enter whole groups of 1,000 domains per list held for the full month. Confirm the billing zone and count shared lists once. Obtain a quote for partial groups or hourly changes."
  }));
  for (const type of ["Inbound", "Outbound"]) {
    dns("DNS Private Resolver", type+" endpoint", "endpoint-month",
      "Private Resolver", "Private Resolver "+type+" Endpoint", "1");
  }
  dns("DNS Private Resolver", "DNS forwarding ruleset", "ruleset-month",
    "Private Resolver", "Private Resolver DNS Forwarding Ruleset", "1");
  globalThis.RetailBands = Object.freeze(offers);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailBands;
})();
