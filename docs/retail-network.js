// Microsoft Azure Retail Prices API identifiers only, with no stored rates.
(()=>{
  "use strict";

  // Each line is an exact, 1:1 unit match. Region is always supplied by the
  // caller. "also" allows the literal Global as well as a regional primary.
  // https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
  const rules = [];
  function group(service, apiService, product, global) {
    return (sku, unit, apiSku, meter, apiUnit) => {
      const rule = { service, sku, unit, apiService, product, apiSku, meter, apiUnit };
      if (global) rule.global = global;
      rules.push(Object.freeze(rule));
    };
  }

  // Fixed deployment charges and consumption of capacity are separate.
  // https://azure.microsoft.com/en-us/pricing/details/application-gateway/
  // https://azure.microsoft.com/en-us/pricing/details/web-application-firewall/
  const ag = "Application Gateway";
  for (const [service, sku, product, apiSku] of [
    [ag, "Basic_v2", "Application Gateway Basic v2", "Basic"],
    [ag, "Standard_v2", "Application Gateway Standard v2", "Standard"],
    ["Web Application Firewall", "Application Gateway WAF_v2", "Application Gateway WAF v2", "Standard"]
  ]) {
    const gateway = group(service, ag, product);
    gateway(sku, "gateway-hour", apiSku, apiSku + " Fixed Cost", "1/Hour");
    gateway(sku, "capacity unit-hour", apiSku, apiSku + " Capacity Units", "1/Hour");
  }
  const containers = "Application Gateway for Containers";
  for (const [sku, product] of [
    ["Gateway without WAF", containers],
    ["Gateway with WAF", containers + " WAF"]
  ]) {
    const gateway = group(containers, ag, product);
    gateway(sku, "gateway-hour", "Standard", "Standard AGC", "1 Hour");
    gateway(sku, "association-hour", "Standard", "Standard Association", "1 Hour");
    gateway(sku, "frontend-hour", "Standard", "Standard Frontend", "1 Hour");
    gateway(sku, "capacity unit-hour", "Standard", "Standard Capacity Units", "1/Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/expressroute/
  // https://azure.microsoft.com/en-us/pricing/details/vpn-gateway/
  // Scale units, extra connections and circuits cannot use the gateway rate.
  const express = group("ExpressRoute Gateway", "ExpressRoute", "ExpressRoute Gateway", "also");
  for (const sku of ["ErGw1AZ", "ErGw2AZ", "ErGw3AZ"]) {
    express(sku, "gateway-hour", sku, sku + " Gateway", "1 Hour");
  }
  const vpn = group("VPN Gateway", "VPN Gateway", "VPN Gateway");
  for (const sku of ["VpnGw1AZ", "VpnGw2AZ", "VpnGw3AZ", "VpnGw4AZ", "VpnGw5AZ"]) {
    vpn(sku, "gateway-hour", sku, sku, "1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/azure-nat-gateway/
  const nat = group("NAT Gateway", "NAT Gateway", "NAT Gateway", true);
  nat("Standard", "gateway-hour", "Standard", "Standard Gateway", "1 Hour");
  nat("Standard", "GB processed", "Standard", "Standard Data Processed", "1 GB");

  // The included rule bundle is not an individual rule-hour. A Global ARM
  // price region and the cross-region Load Balancer SKU are distinct fields.
  // https://azure.microsoft.com/en-us/pricing/details/load-balancer/
  const lb = group("Load Balancer", "Load Balancer", "Load Balancer", true);
  for (const tier of ["Standard", "Global"]) {
    lb(tier + " additional rules only", "rule-hour", tier, tier + " Overage LB Rules and Outbound Rules", "1/Hour");
  }
  lb("Standard", "GB processed", "Standard", "Standard Data Processed", "1 GB");

  // https://azure.microsoft.com/en-us/pricing/details/private-link/
  // https://azure.microsoft.com/en-us/pricing/details/ip-addresses/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-network-manager/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-network/
  group("Private Link", "Virtual Network", "Virtual Network Private Link", true)(
    "Private endpoint", "endpoint-hour", "Standard", "Standard Private Endpoint", "1 Hour");
  group("Public IP", "Virtual Network", "IP Addresses", "also")(
    "Standard static IPv4", "address-hour", "Standard", "Standard IPv4 Static Public IP", "1 Hour");
  group("Virtual Network Manager", "Virtual Network", "Azure Virtual Network Manager", true)(
    "Virtual network billing", "network-hour", "Standard", "Standard Virtual Network", "1 Hour");
  group("Virtual Network Peering", "Virtual Network", "Virtual Network Peering", true)(
    "Regional peering outbound", "GB", "Intra-Region", "Intra-Region Egress", "1 GB");

  // https://azure.microsoft.com/en-us/pricing/details/route-server/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-wan/
  group("Route Server", "Azure Route Server", "Azure Route Server", true)(
    "Route Server deployment", "server-hour", "Basic", "Basic Gateway", "1 Hour");
  group("Virtual WAN", "Virtual WAN", "Virtual WAN", "also")(
    "Standard virtual hub", "hub-hour", "Standard Hub", "Standard Hub Unit", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/azure-firewall/
  // Standalone firewall only. Secured virtual hubs have distinct meters.
  const firewall = group("Firewall", "Azure Firewall", "Azure Firewall", "also");
  for (const sku of ["Basic", "Standard", "Premium"]) {
    firewall(sku, "deployment-hour", sku, sku + " Deployment", "1 Hour");
    firewall(sku, "GB processed", sku, sku + " Data Processed", "1 GB");
  }

  // https://azure.microsoft.com/en-us/pricing/details/confidential-ledger/
  group("Confidential Ledger", "Azure confidential ledger", "Azure confidential ledger")(
    "Ledger instance", "instance-hour", "Standard", "Standard Instance", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/key-vault/
  const vault = group("Key Vault", "Key Vault", "Key Vault", "also");
  vault("Premium operations", "10K operations", "Premium", "Operations", "10K");
  vault("Standard advanced key operations", "10K operations", "Standard", "Advanced Key Operations", "10K");
  group("Managed HSM", "Key Vault", "Key Vault HSM Pool")(
    "Standard B1", "pool-hour", "Standard B1", "Standard B1 Instance", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/defender-for-cloud/
  // Select the plan-based hourly node, excluding DWU and benefit meters.
  const servers = group("Defender for Cloud", "Microsoft Defender for Cloud", "Microsoft Defender for Servers", true);
  for (const plan of ["1", "2"]) {
    servers("Defender for Servers Plan " + plan, "server-hour", "Standard P" + plan, "Standard P" + plan + " Node", "1/Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-ds/
  const domain = group("Entra Domain Services", "Microsoft Entra Domain Services", "Microsoft Entra Domain Services", "also");
  domain("Standard", "domain-hour", "Standard", "Standard User Forest", "1/Hour");
  for (const sku of ["Enterprise", "Premium"]) {
    domain(sku + " user forest", "domain-hour", sku, sku + " User Forest", "1/Hour");
    domain(sku + " resource forest", "domain-hour", sku, sku + " Resource Forest", "1/Hour");
  }

  globalThis.RetailNetwork = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailNetwork;
})();
