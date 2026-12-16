// One representative meter per service. Shared ARM types such as
// virtualNetworkGateways cannot distinguish VPN from ExpressRoute.
(() => {
  "use strict";
  const pricing = page => "https://azure.microsoft.com/en-us/pricing/details/" + page + "/";

  globalThis.NetworkCatalog = Object.freeze([
    {
      name: "Application Gateway for Containers", category: "Networking",
      unit: "gateway-hour", sku: "Gateway without WAF",
      quantity: "Container gateways", usage: "Hours per gateway",
      hint: "Count gateway resources serving your clusters. Use the deployment dates even if several applications share a gateway.",
      check: "Add frontends, associations and capacity units. Use the WAF meters for protected deployments.",
      aliases: ["AGC", "Microsoft.ServiceNetworking/trafficControllers"], url: pricing("application-gateway")
    },
    {
      name: "Bastion", category: "Networking", unit: "host-hour", sku: "Standard base",
      quantity: "Bastion hosts", usage: "Hours per host",
      hint: "Count each Bastion host once. Include all deployed hours, even when nobody connects.",
      check: "Check the instance count included in the base fee. Add extra instances and outbound transfer.",
      aliases: ["Bastion Host", "Microsoft.Network/bastionHosts"], url: pricing("azure-bastion")
    },
    {
      name: "DNS", category: "Networking", unit: "zone-month", sku: "Hosted DNS zone",
      quantity: "Hosted zones", usage: "Months per zone",
      hint: "Choose public or private zones in Nonregional. For a constant count use 1 full month per zone. When counts change, calculate each day’s bands separately and enter a verified quote.",
      check: "Verify whether the first 25 zones are shared across groups. Aggregate queries by subscription. Use a quote for private queries or changes during the month.",
      aliases: ["DNS Zone", "Public DNS", "Private DNS", "Microsoft.Network/dnsZones", "Microsoft.Network/privateDnsZones"],
      url: pricing("dns")
    },
    {
      name: "DNS Private Resolver", category: "Networking", unit: "endpoint-month", sku: "Inbound endpoint",
      quantity: "Inbound endpoints", usage: "Months per endpoint",
      hint: "Count inbound endpoints across resolvers. Check creation and deletion times for partial months.",
      check: "Price outbound endpoints and forwarding rulesets separately. Check any linked private DNS zones.",
      aliases: ["Private DNS Resolver", "Microsoft.Network/dnsResolvers/inboundEndpoints"], url: pricing("dns")
    },
    {
      name: "ExpressRoute", category: "Networking", unit: "circuit-month", sku: "Standard 1 Gbps metered",
      quantity: "Circuits", usage: "Months per circuit",
      hint: "Group circuits by bandwidth, peering location and data plan. Use the billed period on each circuit order.",
      check: "Include provider fees, gateways and metered outbound data. Check the location’s pricing zone.",
      aliases: ["ExpressRoute Circuit", "Microsoft.Network/expressRouteCircuits"], url: pricing("expressroute")
    },
    {
      name: "ExpressRoute Gateway", category: "Networking", unit: "gateway-hour", sku: "ErGw1AZ",
      quantity: "Gateways", usage: "Hours per gateway",
      hint: "Count ExpressRoute gateways in your virtual networks. Use each gateway’s provisioned hours, including idle time.",
      check: "Add circuit fees separately. Check scale units if you use a scalable gateway.",
      aliases: ["ExpressRoute Virtual Network Gateway", "ExpressRoute VNet Gateway"], url: pricing("expressroute")
    },
    {
      name: "Front Door", category: "Networking", unit: "profile-month", sku: "Standard base fee",
      quantity: "Profiles", usage: "Months per profile",
      hint: "Count Front Door profiles in each tier once across all their endpoints. Check the hourly proration of the monthly fee.",
      check: "Add requests and transfer from the edge to clients and origins by billing zone.",
      aliases: ["AFD", "Front Door Standard", "Front Door Premium"], url: pricing("frontdoor")
    },
    {
      name: "NAT Gateway", category: "Networking", unit: "gateway-hour", sku: "Standard",
      quantity: "Gateways", usage: "Hours per gateway",
      hint: "Count each gateway once across its attached subnets. Use hours from creation until deletion, including idle periods.",
      check: "Add processed GB, public IP addresses and applicable outbound bandwidth.",
      aliases: ["Microsoft.Network/natGateways"], url: pricing("azure-nat-gateway")
    },
    {
      name: "Network Watcher", category: "Networking", unit: "GB", sku: "Virtual network flow logs",
      quantity: "Virtual networks", usage: "Log GB per network",
      hint: "Read collected flow log GB for each virtual network in the usage report. Multiply a typical daily volume by days in the month.",
      check: "Apply the eligible allowance once. Add storage and any Traffic Analytics processing.",
      aliases: ["Virtual Network Flow Logs", "VNet Flow Logs"], url: pricing("network-watcher"),
      examples: [["0.5 GB × 30 days", 15], ["5 GB × 30 days", 150]]
    },
    {
      name: "Private Link", category: "Networking", unit: "endpoint-hour", sku: "Private endpoint",
      quantity: "Private endpoints", usage: "Hours per endpoint",
      hint: "Count private endpoint resources in each region. Include the full time each endpoint exists, even between connections.",
      check: "Add inbound and outbound processing by volume band. Check private DNS and transfer charges.",
      aliases: ["Private Endpoint", "Private Endpoints", "Microsoft.Network/privateEndpoints"], url: pricing("private-link")
    },
    {
      name: "Public IP", category: "Networking", unit: "address-hour", sku: "Standard static IPv4",
      quantity: "Addresses", usage: "Hours per address",
      hint: "Use allocation dates from the public IP inventory. Include time a static address stays reserved between deployments.",
      check: "Match the address family and SKU. Check prefix billing before counting addresses from a reserved range.",
      aliases: ["Public IP Address", "Public IP Addresses", "Public IPv4", "Microsoft.Network/publicIPAddresses"],
      url: pricing("ip-addresses")
    },
    {
      name: "Route Server", category: "Networking", unit: "server-hour", sku: "Route Server deployment",
      quantity: "Route servers", usage: "Hours per server",
      hint: "Use each route server’s deployment hours. Count a server once even if it exchanges routes with several appliances.",
      check: "Check additional routing infrastructure units, route maps and connection charges.",
      aliases: ["Route Servers"], url: pricing("route-server")
    },
    {
      name: "Traffic Manager", category: "Networking", unit: "million queries", sku: "Azure Endpoint queries",
      quantity: "Profiles", usage: "Million queries per profile",
      hint: "Read DNS queries received by each profile for the month and divide by 1,000,000. DNS caching affects this count.",
      check: "Check volume bands and add monitored endpoints, HTTPS probes and fast health checks as applicable.",
      aliases: ["Traffic Manager Profile", "Microsoft.Network/trafficManagerProfiles"], url: pricing("traffic-manager"),
      examples: [["250,000 queries", 0.25], ["3 million queries", 3]]
    },
    {
      name: "Virtual Network Manager", category: "Networking", unit: "network-hour", sku: "Virtual network billing",
      quantity: "Managed networks", usage: "Hours per network",
      hint: "Check which virtual networks have deployed configurations and count their hours under management.",
      check: "Confirm whether your manager bills per network or subscription. Check IP address management separately.",
      aliases: ["AVNM", "VNet Manager"], url: pricing("virtual-network-manager")
    },
    {
      name: "Virtual Network Peering", category: "Networking", unit: "GB", sku: "Regional peering outbound",
      quantity: "Source networks", usage: "Outbound GB per network",
      hint: "Sum outbound traffic to regional peers for each source network. Use one source when entering a combined total.",
      check: "Count inbound GB at the destination separately. Global peering rates depend on the zones at each end.",
      aliases: ["VNet Peering", "Microsoft.Network/virtualNetworks/virtualNetworkPeerings"], url: pricing("virtual-network"),
      examples: [["5 GB × 30 days", 150], ["40 GB × 30 days", 1200]]
    },
    {
      name: "Virtual WAN", category: "Networking", unit: "hub-hour", sku: "Standard virtual hub",
      quantity: "Hubs", usage: "Hours per hub",
      hint: "Count standard virtual hubs in each region. Use their deployment times even when branches send no traffic.",
      check: "Check hub processing and branch connections. Split the first five ExpressRoute units per gateway from additional units. Match firewall time and GB by tier.",
      aliases: ["vWAN", "Virtual WAN Hub"], url: pricing("virtual-wan")
    },
    {
      name: "VPN Gateway", category: "Networking", unit: "gateway-hour", sku: "VpnGw1AZ",
      quantity: "Gateways", usage: "Hours per gateway",
      hint: "Count VPN gateways of the same size. Use deployment hours even when no tunnel is active.",
      check: "For each gateway and hour count extra tunnels above 10 and point-to-site connections above 128. Check outbound traffic separately.",
      aliases: ["Virtual Network VPN Gateway", "VNet VPN Gateway"], url: pricing("vpn-gateway")
    },
    {
      name: "Confidential Ledger", category: "Security", unit: "instance-hour", sku: "Ledger instance",
      quantity: "Ledgers", usage: "Hours per ledger",
      hint: "Use each ledger’s deployment dates. Count one instance for the whole ledger, including its replicated nodes.",
      check: "Check the storage allowance and add GB-months above it.",
      aliases: ["Microsoft.ConfidentialLedger/ledgers"], url: pricing("confidential-ledger")
    },
    {
      name: "DDoS Protection", category: "Security", unit: "plan-month", sku: "Network Protection",
      quantity: "Protection plans", usage: "Months per plan",
      hint: "Count a Network Protection plan once across linked networks in its billing region. Use one month per plan for exactly 730 hours or enter actual plan-hours.",
      check: "Add protected public IPs above the plan allowance. Per-IP protection uses a different meter.",
      aliases: ["DDoS", "DDoS Network Protection", "Microsoft.Network/ddosProtectionPlans"], url: pricing("ddos-protection")
    },
    {
      name: "Defender for Cloud", category: "Security", unit: "server-hour", sku: "Defender for Servers Plan 1",
      quantity: "Protected servers", usage: "Billable hours per server",
      hint: "Use the Plan 1 usage report for eligible servers. Include stopped Azure VMs while allocated and exclude deallocated hours.",
      check: "Match the hourly rate to the server plan. Price database, storage and container protection separately.",
      aliases: ["Microsoft Defender for Cloud", "Defender for Servers", "Azure Security Center"], url: pricing("defender-for-cloud")
    },
    {
      name: "DNS Security Policy", category: "Security", unit: "million queries", sku: "Queries with rules configured",
      quantity: "Policies", usage: "Million queries per policy",
      hint: "Sum the month’s DNS queries subject to each configured policy. Divide the count by 1,000,000.",
      check: "Add domain list charges and any separate DNS hosting or resolver fees.",
      aliases: ["Microsoft.Network/dnsResolverPolicies"], url: pricing("dns"),
      examples: [["500,000 queries", 0.5], ["10 million queries", 10]]
    },
    {
      name: "Firewall", category: "Security", unit: "deployment-hour", sku: "Standard",
      quantity: "Firewalls", usage: "Hours per firewall",
      hint: "Count firewall deployments by tier and region. Include deployed hours between traffic peaks.",
      check: "Add processed GB, capacity units for prescaling and log ingestion.",
      aliases: ["Microsoft.Network/azureFirewalls"], url: pricing("azure-firewall")
    },
    {
      name: "Firewall Manager", category: "Security", unit: "policy-month", sku: "Policy Analytics",
      quantity: "Policies with analytics", usage: "Months per policy",
      hint: "Count each policy once across its firewalls. The 730 h option covers 730 enabled hours. For actual use, round partial hours up per policy and choose policy-hour.",
      check: "This covers analytics only. Check regional policy fees, firewall deployment and processing separately.",
      aliases: ["Firewall Policy Analytics"], url: pricing("firewall-manager")
    },
    {
      name: "Managed HSM", category: "Security", unit: "pool-hour", sku: "Standard B1",
      quantity: "HSM pools", usage: "Hours per pool",
      hint: "Count Managed HSM pools and use each pool’s provisioned hours, including periods without key operations.",
      check: "Check additional regions and backup storage. Keep ordinary Key Vault operations on separate rows.",
      aliases: ["Key Vault Managed HSM", "Microsoft.KeyVault/managedHSMs"], url: pricing("key-vault")
    },
    {
      name: "Microsoft Sentinel", category: "Security", unit: "GB", sku: "Analytics pay-as-you-go",
      quantity: "Workspaces", usage: "Analytics GB per workspace",
      hint: "Use daily Analytics ingestion from each Sentinel workspace. Sum a full month or scale a representative week.",
      check: "Simplified rates include Log Analytics ingestion for the same data. Check retention and data lake costs separately.",
      aliases: ["Sentinel", "Azure Sentinel"], url: pricing("azure-sentinel"),
      examples: [["2 GB × 30 days", 60], ["25 GB × 30 days", 750]]
    },
    {
      name: "Web Application Firewall", category: "Security", unit: "gateway-hour", sku: "Application Gateway WAF_v2",
      quantity: "WAF gateways", usage: "Hours per gateway",
      hint: "Find gateways using WAF_v2. Use the hours each gateway ran with that SKU, regardless of the number of policies.",
      check: "Count the fixed gateway fee only once. Add capacity units and use Front Door pricing for edge WAF.",
      aliases: ["WAF", "Application Gateway WAF"], url: pricing("web-application-firewall")
    },
    {
      name: "Entra Domain Services", category: "Identity", unit: "domain-hour", sku: "Standard",
      quantity: "Replica sets", usage: "Hours per replica set",
      hint: "Group replica sets by domain tier and region. Count each set once, including the first. Use provisioned hours even without sign-ins.",
      check: "Check each replica set for a Standard load balancer, processed data and public IP charges.",
      aliases: ["Microsoft Entra Domain Services", "Azure AD Domain Services", "AAD DS", "Microsoft.AAD/domainServices"],
      url: pricing("microsoft-entra-ds")
    },
    {
      name: "Entra External ID", category: "Identity", unit: "monthly active user", sku: "Basic",
      quantity: "Subscriptions", usage: "Active users per subscription",
      hint: "Sum monthly active external users across tenants linked to the subscription. Count repeat sign-ins once per user in each tenant.",
      check: "Apply the eligible allowance once at its billing scope. Check SMS and premium add-ons separately.",
      aliases: ["Microsoft Entra External ID"], url: pricing("microsoft-entra-external-id"),
      examples: [["5,000 active users", 5000], ["80,000 active users", 80000]]
    },
    {
      name: "Entra ID", category: "Identity", unit: "user-month", sku: "P1",
      quantity: "Licensed users", usage: "Months per user",
      hint: "Count paid seats from your license order by plan. Use one month per seat for a full month of coverage.",
      check: "Check Microsoft 365 entitlements before buying extra seats. Match the rate to the commitment term.",
      aliases: ["Microsoft Entra ID", "Azure Active Directory", "Azure AD", "AAD"],
      url: "https://www.microsoft.com/en-us/security/microsoft-entra-pricing"
    },
    {
      name: "Entra Workload ID", category: "Identity", unit: "identity-month", sku: "Premium",
      quantity: "Licensed identities", usage: "Months per identity",
      hint: "Use the eligible workload identity list in Entra. Check license coverage dates for the service principals you plan to protect.",
      check: "Exclude Microsoft apps. Managed identities need licenses for access reviews. Check P2 coverage for reviewers.",
      aliases: ["Microsoft Entra Workload ID", "Workload ID Premium"],
      url: "https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-faqs"
    }
  ]);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.NetworkCatalog;
})();
