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
