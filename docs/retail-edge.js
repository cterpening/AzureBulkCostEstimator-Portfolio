// Zone 1 is an explicit retail price location. It has a different
// geographical scope for each service. Never derive it from a resource.
(() => {
  "use strict";
  const rules = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, thresholds) {
    const rule = {service, sku, unit, apiService, product, apiSku, meter, apiUnit, zone:"Zone 1"};
    if (thresholds) rule.thresholds = Object.freeze(thresholds);
    rules.push(Object.freeze(rule));
  }

  // https://azure.microsoft.com/en-us/pricing/details/expressroute/
  // Confirm the peering location's billing zone. The provider circuit
  // charge covers both ports. Direct port pairs and Microsoft peering
  // offers use different meters. Enter a prorated month for partial use.
  const er = "ExpressRoute";
  const circuit = (sku, unit, apiSku, meter, apiUnit) =>
    add(er, sku, unit, er, er, apiSku, meter, apiUnit);
  const speeds = ["50 Mbps", "100 Mbps", "200 Mbps", "500 Mbps", "1 Gbps", "2 Gbps", "5 Gbps", "10 Gbps"];
  for (const speed of speeds) {
    for (const plan of ["Metered", "Unlimited"]) {
      const tiers = plan === "Unlimited" && speed.endsWith("Gbps")
        ? ["Standard", "Premium", "Local"] : ["Standard", "Premium"];
      for (const tier of tiers) {
        circuit(tier + " " + speed + " " + plan.toLowerCase(), "circuit-month",
          speed + " " + plan + " Data", tier + " " + plan + " Data " + speed + " Circuit", "1/Month");
      }
    }
  }
  circuit("1 Gbps metered outbound", "GB metered outbound",
    "1 Gbps Metered Data", "Metered Data - Data Transfer Out", "1 GB");

  // Global Reach is a separate add-on per enabled circuit. Both directions
  // are charged, even when the underlying circuit has unlimited data.
  const reach = (sku, unit, apiSku, meter, apiUnit) =>
    add(er, "Global Reach " + sku, unit, er, "ExpressRoute Global Reach", apiSku, meter, apiUnit);
  for (const speed of [...speeds, "40 Gbps", "100 Gbps"]) {
    reach(speed + " add-on", "Global Reach circuit-month", speed, speed + " Circuit", "1/Month");
  }
  reach("1 Gbps inbound", "GB Global Reach inbound", "1 Gbps", "Data Transfer In", "1 GB");
  reach("1 Gbps outbound", "GB Global Reach outbound", "1 Gbps", "Data Transfer Out", "1 GB");

  // https://learn.microsoft.com/en-us/azure/frontdoor/billing
  // https://azure.microsoft.com/en-us/pricing/details/frontdoor/
  // Front Door Standard/Premium uses the Azure Front Door product.
  // The serving edge determines the usage zone (North America for Zone 1).
  // Count each profile's base fee once across all zones, prorated hourly.
  // Use only complete public retail schedules. Check sales quotes for
  // volumes above 250 million requests or 150 TB sent to clients.
  for (const tier of ["Standard", "Premium"]) {
    const edge = (name, unit, meter, apiUnit, thresholds) =>
      add("Front Door", tier + " " + name, unit, "Azure Front Door Service", "Azure Front Door",
        tier, tier + " " + meter, apiUnit, thresholds);
    edge("base fee", "profile-month", "Base Fees", "1/Month");
    edge("requests", "10K requests", "Requests", "10K", [25000, 100000, 500000]);
    edge("edge to client", "GB to client", "Data Transfer Out", "1 GB",
      [10000, 50000, 150000, 500000, 1000000, 5000000]);
    edge("edge to origin", "GB to origin", "Data Transfer In", "1 GB");
    // Sum just the excess beyond 1 ms per invocation. Count each CAPTCHA
    // session once regardless of the number of challenges in that session.
    edge("Edge Actions invocations", "million invocations", "Invocations", "1M");
    edge("Edge Actions over 1 ms per invocation", "excess execution second", "Overage Execution Time", "1 Second");
    if (tier === "Premium") edge("WAF CAPTCHA", "1K CAPTCHA sessions", "Captcha Sessions", "1K");
  }

  globalThis.RetailEdge = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailEdge;
})();
