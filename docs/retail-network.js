// Microsoft Azure Retail Prices API identifiers only, with no stored rates.
(()=>{
  "use strict";

  // Each line is an exact, 1:1 unit match. Region is always supplied by the
  // caller. "also" allows the literal Global as well as a regional primary.
  // https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
  const rules = [];
  function group(service, apiService, product, global) {
    return (sku, unit, apiSku, meter, apiUnit, options={}) => {
      const rule = { service, sku, unit, apiService, product, apiSku, meter, apiUnit, ...options };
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
  // A regional copy may identify a Global primary with a different
  // SKU ID. Verify the product, named SKU, meter, rates and dates before
  // applying the price. An explicit Global request still uses one record.
  const express = group("ExpressRoute Gateway", "ExpressRoute", "ExpressRoute Gateway", "also");
  for (const sku of ["ErGw1AZ", "ErGw2AZ", "ErGw3AZ"]) {
    express(sku, "gateway-hour", sku, sku + " Gateway", "1 Hour",
      {regionalPair:true,productId:"DZH318Z0BXM7"});
  }
  // The VPN FAQ maps only these named sources to transfer zones.
  // Do not infer a zone from geography or use the Internet egress grant.
  const transferRegions={}, transferNote="Count outbound GB only on cross-region VNet-to-VNet VPN connections. Price each direction at its source. Exclude inbound, same-region, P2S, Internet and peering traffic.";
  for (const [billingZone,codes] of [
    ["Zone 1","westus eastus northcentralus southcentralus westeurope northeurope francecentral francesouth"],
    ["Zone 2","eastasia southeastasia japaneast japanwest southindia westindia centralindia"],
    ["Zone 3","brazilsouth"]
  ]) {
    for (const code of codes.split(" ")) transferRegions[code]=Object.freeze({billingZone,
      usageNote:code+" uses "+billingZone+". "+transferNote});
  }
  group("VPN Gateway","VPN Gateway","VPN Gateway Bandwidth")(
    "Cross-region VNet-to-VNet outbound","GB outbound inter-VNet","Standard",
    "Standard Inter-Virtual Network Data Transfer Out","1 GB",{
      productId:"DZH318Z0CNCK",regions:Object.freeze(transferRegions),
      allowedRegions:Object.freeze(Object.keys(transferRegions)),usageNote:transferNote,
      regionNote:"Use the source ARM region in the VPN pricing FAQ. "+transferNote
    });

  const vpn = group("VPN Gateway", "VPN Gateway", "VPN Gateway");
  // https://azure.microsoft.com/en-us/pricing/details/vpn-gateway/
  // A shared connection rate is usable only with a matching record for
  // the selected gateway SKU, including the same meter ID and dates.
  const gateway = {regionalPair:true, productId:"DZH318Z0BNXL",
    blockedRegions:Object.freeze(["brazilsoutheast","saudiarabiaeast","southeastasia3"])};
  for (const [i,max] of [250,500,1000,5000,10000].entries()) {
    const sku = "VpnGw"+(i+1)+"AZ";
    vpn(sku, "gateway-hour", sku, sku, "1 Hour", i<3 ? gateway : {...gateway, pairRegion:"eastus"});
    // The API lists non-AZ 4 and 5 connection rows only. Do not
    // substitute those names or reuse a lower tier's connection rate.
    if (i>=3) continue;
    for (const [meter,unit,first,limit] of [
      ["S2S Connection","S2S tunnel-hour",10,30],
      ["P2S Connection","P2S connection-hour",128,max]
    ]) {
      vpn(sku, unit, sku, meter, "1 Hour", {...gateway, sharedSku:"Basic",
        usageNote:"For each "+sku+" gateway and hour count connections above "+first+" only. Maximum "+limit+" total per gateway. Add those excess hours and leave Included at zero."});
    }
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
    lb(tier + " first 5 rules", "rule bundle-hour", tier, tier + " Included LB Rules and Outbound Rules", "1 Hour", {
      productId:"DZH318Z0BNXH",
      usageNote:"Count one bundle per balancer for each hour with any load-balancing or outbound rules. Ignore inbound NAT rules. Add only rules above five separately."
    });
    lb(tier + " additional rules only", "rule-hour", tier, tier + " Overage LB Rules and Outbound Rules", "1/Hour", {
      productId:"DZH318Z0BNXH",
      usageNote:"Count only rules beyond the first five per balancer in each hour. Exclude inbound NAT rules. Do not deduct the first five again."
    });
  }
  lb("Standard", "GB processed", "Standard", "Standard Data Processed", "1 GB", {
    productId:"DZH318Z0BNXH",
    usageNote:"Sum inbound and outbound GB processed by the regional Standard balancer. Review separate outbound bandwidth charges."
  });

  // https://azure.microsoft.com/en-us/pricing/details/private-link/
  // https://azure.microsoft.com/en-us/pricing/details/ip-addresses/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-network-manager/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-network/
  group("Private Link", "Virtual Network", "Virtual Network Private Link", true)(
    "Private endpoint", "endpoint-hour", "Standard", "Standard Private Endpoint", "1 Hour");
  group("Public IP", "Virtual Network", "IP Addresses", "also")(
    "Standard static IPv4", "address-hour", "Standard", "Standard IPv4 Static Public IP", "1 Hour",
    {regionalPair:true,productId:"DZH318Z0BNXN"});
  // These public intra-region meters bill under Global, even though the
  // two endpoints must be in the same deployment region.
  const manager = group("Virtual Network Manager", "Virtual Network", "Azure Virtual Network Manager", true);
  manager("Virtual network billing", "network-hour", "Standard", "Standard Virtual Network", "1 Hour");
  manager("Subscription billing", "subscription-hour", "Standard", "Standard Subscription", "1 Hour");
  manager("Network verifier", "reachability analysis run", "Reachability Analysis", "Reachability Analysis Diagnostic Tool API", "1");
  manager("IP address management", "active IP-hour", "Managed IP", "Managed IP Management", "1 Hour");
  const peer = group("Virtual Network Peering", "Virtual Network", "Virtual Network Peering", true);
  peer("Regional peering outbound", "GB", "Intra-Region", "Intra-Region Egress", "1 GB");
  peer("Regional peering inbound", "GB peering inbound", "Intra-Region", "Intra-Region Ingress", "1 GB");

  // https://azure.microsoft.com/en-us/pricing/details/route-server/
  // https://azure.microsoft.com/en-us/pricing/details/virtual-wan/
  // https://azure.microsoft.com/en-us/pricing/details/route-server/
  const route = group("Route Server", "Azure Route Server", "Azure Route Server", true);
  route("Route Server deployment", "server-hour", "Basic", "Basic Gateway", "1 Hour");
  route("Deployment with route maps", "server-hour", "Basic Gateway with Route Maps", "Basic Gateway with Route Maps Unit", "1 Hour");
  route("Additional routing units", "routing unit-hour", "Routing Infrastructure Unit", "Routing Infrastructure Unit", "1 Hour");
  route("NVA route maps", "NVA route map connection-hour", "NVA Connection with Route Maps", "NVA Connection with Route Maps Unit", "1 Hour");
  route("VPN S2S connections", "S2S connection unit-hour", "VPN S2S Connection Unit", "VPN S2S Connection Unit", "1 Hour");
  route("ExpressRoute connections", "ExpressRoute connection unit-hour", "ExpressRoute Connection Unit", "ExpressRoute Connection Unit", "1 Hour");

  // https://azure.microsoft.com/en-us/pricing/details/azure-firewall/
  // Standalone firewall only. Secured virtual hubs have distinct meters.
  const firewall = group("Firewall", "Azure Firewall", "Azure Firewall", "also");
  const standalone = {regionalPair:true,productId:"DZH318Z0BZ06"};
  for (const sku of ["Basic", "Standard", "Premium"]) {
    firewall(sku, "deployment-hour", sku, sku + " Deployment", "1 Hour", standalone);
    firewall(sku, "GB processed", sku, sku + " Data Processed", "1 GB", standalone);
  }

  // https://azure.microsoft.com/en-us/pricing/details/confidential-ledger/
  const ledger=group("Confidential Ledger", "Azure confidential ledger", "Azure confidential ledger");
  const ledgerLocations=Object.freeze([
    "australiaeast","australiasoutheast","canadacentral","centralindia","eastus","germanywestcentral",
    "italynorth","japaneast","northcentralus","northeurope","southcentralus","southeastasia",
    "swedencentral","uaenorth","uksouth","ukwest","westeurope","westus"
  ]);
  const ledgerOffer={productId:"DZH318Z0HC1C",allowedRegions:ledgerLocations};
  ledger("Ledger instance","instance-hour","Standard","Standard Instance","1 Hour",{
    ...ledgerOffer,usageNote:"Use one instance per ledger, including all three nodes. Keep excess storage in its own row."
  });
  ledger("Storage above 100 GB per ledger","GB-month","Additional Storage","Additional Storage Data Stored","1 GB/Month",{
    ...ledgerOffer,usageNote:"Subtract the included 100 GB on each ledger separately before averaging excess GB over the month. Leave included units at zero. Never pool unused capacity across ledgers."
  });

  // https://azure.microsoft.com/en-us/pricing/details/key-vault/
  // check_key_vault_prices.py compares separately identified Standard,
  // Premium and Managed HSM charges with the published regional schedules.
  const vault = group("Key Vault", "Key Vault", "Key Vault");
  const unlisted = Object.freeze(["saudiarabiaeast","southeastasia3"]);
  const noBrazilSE = Object.freeze([...unlisted,"brazilsoutheast"]);
  const vaultRate = {productId:"DZH318Z0BQG0",blockedRegions:unlisted};
  // A shared meter sometimes names the other tier as primary. Keep
  // the original regional SKU and verify the ID, price and period. The
  // specified regions have direct primaries under the requested tier.
  function sharedVault(sharedSku, direct) {
    const own = Object.freeze({sharedSku:null,regionalPair:false});
    return {sharedSku,regions:Object.freeze(Object.fromEntries(direct.map(region=>[region,own])))};
  }
  const directVault = ["israelcentral","italynorth","qatarcentral"];
  const directRenewal = [...directVault,"uaecentral","uaenorth"];
  for (const tier of ["Standard","Premium"]) {
    const premium = tier === "Premium";
    const normal = premium ? unlisted : noBrazilSE;
    const advanced = premium ? noBrazilSE : unlisted;
    vault(premium ? "Premium operations" : tier, "10K operations", tier, "Operations", "10K", {
      ...vaultRate,blockedRegions:normal,regionalPair:true,
      ...(premium ? {} : sharedVault("Premium",directRenewal)),
      usageNote:"Divide ordinary authenticated calls by 10,000. Include secrets, non-renewal certificate calls and RSA 2048 operations. Separate advanced keys and renewals."
    });
    vault(tier + " advanced key operations", "10K advanced key operations", tier, "Advanced Key Operations", "10K", {
      ...vaultRate,blockedRegions:advanced,regionalPair:true,
      ...(premium ? sharedVault("Standard",directVault) : {}),
      usageNote:"Divide RSA 3072, RSA 4096 and ECC operations by 10,000. Exclude them from ordinary operations." +
        (premium ? " Count active HSM key versions separately." : "")
    });
    vault(tier + " certificate renewals", "renewal request", tier, "Certificate Renewal Request", "1", {
      ...vaultRate,blockedRegions:advanced,regionalPair:true,
      ...(premium ? sharedVault("Standard",directRenewal) : {}),
      usageNote:"Count individual certificate renewal requests. Exclude these from ordinary calls. Check separate issuer charges."
    });
    vault(tier + " automated rotations", "scheduled key rotation", tier, "Automated Key Rotation", "1 Rotation", {
      ...vaultRate,
      usageNote:"Count scheduled key rotations individually. Exclude managed storage account key renewals. Review separate operation and version charges."
    });
  }
  const versionNote = "Count active Premium HSM key versions used in the prior 30 days at each creation anniversary. Use one full month per version. Add operations separately.";
  vault("Premium HSM RSA 2048", "RSA 2048 key version-month", "Premium", "Premium HSM-protected RSA 2048-bit key", "1", {
    ...vaultRate,regionalPair:true,fullMonth:true,usageNote:versionNote
  });
  vault("Premium HSM advanced", "advanced key version-month", "Premium", "Premium HSM-protected Advanced Key", "1", {
    ...vaultRate,blockedRegions:Object.freeze([...unlisted,"spaincentral"]),regionalPair:true,fullMonth:true,
    thresholds:Object.freeze([250,1500,4000]),
    usageNote:versionNote + " Group RSA 3072, RSA 4096 and ECC versions sharing one confirmed monthly tier schedule."
  });
  group("Managed HSM", "Key Vault", "Key Vault HSM Pool")(
    "Standard B1", "pool-hour", "Standard B1", "Standard B1 Instance", "1 Hour",
    {productId:"DZH318Z0DHT9",blockedRegions:unlisted});

  // https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-ds/
  // https://learn.microsoft.com/en-us/entra/identity/domain-services/concepts-replica-sets
  // check_domain_services_prices.py verifies each location against both
  // the pricing page and the exact retail meter for this type of forest.
  const domain = group("Entra Domain Services", "Microsoft Entra Domain Services", "Microsoft Entra Domain Services");
  const unavailable = Object.freeze([
    "australiacentral","australiacentral2","brazilsoutheast","denmarkeast","francesouth",
    "germanynorth","koreasouth","newzealandnorth","norwayeast","norwaywest","polandcentral",
    "qatarcentral","saudiarabiaeast","southafricawest","southeastasia3","swedencentral",
    "switzerlandwest","uaecentral","ukwest"
  ]);
  const resourceUnavailable = Object.freeze([...unavailable,
    "austriaeast","belgiumcentral","chilecentral","indiasouthcentral","malaysiawest","taiwannorth"
  ]);
  const managed = {productId:"DZH318Z0BQFM",regionalPair:true,blockedRegions:unavailable,
    usageNote:"Count hourly deployment of each replica set in its own region. Include the original set once. Do not count the two domain controllers as separate sets."};
  domain("Standard", "domain-hour", "Standard", "Standard User Forest", "1/Hour", managed);
  for (const sku of ["Enterprise", "Premium"]) {
    domain(sku + " user forest", "domain-hour", sku, sku + " User Forest", "1/Hour", managed);
    domain(sku + " resource forest", "domain-hour", sku, sku + " Resource Forest", "1/Hour",
      {...managed,blockedRegions:resourceUnavailable});
  }

  globalThis.RetailNetwork = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailNetwork;
})();
