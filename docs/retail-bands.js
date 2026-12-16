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

  // https://azure.microsoft.com/en-us/pricing/details/private-link/
  for (const [flow, direction] of [["Ingress","inbound"], ["Egress","outbound"]]) {
    add("Private Link", "Private endpoint", "GB processed "+direction,
      "Virtual Network", "Virtual Network Private Link", "Standard",
      "Standard Data Processed - "+flow, "1 GB", [1000000,5000000]);
  }
  // https://azure.microsoft.com/en-us/pricing/details/traffic-manager/
  add("Traffic Manager", "Azure Endpoint queries", "million queries",
    "Traffic Manager", "Traffic Manager", "Azure Endpoint", "DNS Queries", "1M", [1000]);

  // https://azure.microsoft.com/en-us/pricing/details/dns/
  function dns(service, sku, unit, apiSku, meter, apiUnit, thresholds) {
    add(service, sku, unit, "Azure DNS", "Azure DNS", apiSku, meter, apiUnit, thresholds, service==="DNS Security Policy"?"Zone 1":"Nonregional");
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
  dns("DNS Security Policy", "Queries with rules configured", "million queries",
    "DNS Security Policy Queries", "DNS Security Policy Queries", "1M");
  for (const type of ["Inbound", "Outbound"]) {
    dns("DNS Private Resolver", type+" endpoint", "endpoint-month",
      "Private Resolver", "Private Resolver "+type+" Endpoint", "1");
  }
  dns("DNS Private Resolver", "DNS forwarding ruleset", "ruleset-month",
    "Private Resolver", "Private Resolver DNS Forwarding Ruleset", "1");
  globalThis.RetailBands = Object.freeze(offers);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailBands;
})();
