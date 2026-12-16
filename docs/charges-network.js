// Optional cost lines for the specific starting offers in PlanServices.
// The scope and hints describe what to measure. No usage or prices are preset.
(() => {
  "use strict";

  function guide(page, scope, extras = [], count) {
    const source = page.startsWith("https://") ? page : "https://azure.microsoft.com/en-us/pricing/details/" + page + "/";
    const entry = {source, scope, extras: Object.freeze(extras)};
    if (count) entry.count = count;
    return Object.freeze(entry);
  }

  function meter(label, unit, hint, service) {
    const entry = {label, unit, hint};
    if (service) entry.service = service;
    return Object.freeze(entry);
  }

  const ingestion = meter("Log ingestion", "GB",
    "Enter separately billed logs by workspace and table plan. Exclude any volume covered by this service or another row.", "Log Analytics");
  const publicIP = meter("Public IP addresses", "address-hour",
    "Count chargeable address hours by SKU. Exclude any address already covered by a prefix or another row.", "Public IP");
  const replica = meter("Replica storage", "GB-month",
    "Enter average billable storage by tier and redundancy. Exclude capacity already counted as disks.", "Blob Storage");
  const transactions = meter("Replication transactions", "10K replication operations",
    "Use the cache account region. Enter reads and writes in separate rows of 10,000 operations. Link existing Blob charges once. Quote other operations, storage types and post-failover transactions separately.", "Blob Storage");
  const disks = meter("Persistent disks", "disk-month",
    "Count OS and data disks by size and tier. Exclude disks already priced with the VM or on a separate row.", "Managed Disks");

  globalThis.ChargesNetwork = Object.freeze({
    __proto__: null,
    "Bandwidth": guide("bandwidth",
      "Use gross Internet egress by source and route. Apply the eligible first 100 GB once per monthly billing scope. Quote mixed routes or source regions sharing that allowance. Check service-specific pricing.", [
        meter("Inter-region transfer", "GB inter-region outbound",
          "Choose the source region and confirm the destination is in the same continent before using the regional SKU. Quote other routes. Exclude peering and traffic already on another row.")
      ]),
    "ExpressRoute": guide("expressroute",
      "Quote Standard 1 Gbps metered circuit-months by peering location. The fixed fee covers both ports and inbound data. Local and unlimited circuits have different transfer terms.", [
        meter("Metered data transfer", "GB metered outbound",
          "Total outbound GB for the metered circuit by ExpressRoute zone. Exclude traffic covered by an unlimited plan."),
        meter("Provider connectivity", "provider-month",
          "Add only a separately quoted monthly connectivity fee. Check the provider agreement for other charges."),
        meter("Virtual network gateway", "gateway-hour",
          "Count each deployed gateway once by SKU, including when several circuits share it.", "ExpressRoute Gateway")
      ]),
    "ExpressRoute Gateway": guide("expressroute",
      "Use ErGw1AZ provisioned gateway-hours at the primary billing location. For ErGwScale, enter scale unit-hours in place of fixed gateway-hours.", [
        meter("Connected circuit", "circuit-month",
          "Count each circuit once across all linked gateways. Check the circuit guide for metered outbound data.", "ExpressRoute")
      ]),
    "Network Watcher": guide("network-watcher",
      "Quote virtual network flow logs per GB collected. Apply the eligible 5 GB monthly allowance once across the relevant networks. Retained log volume and analytics have separate meters.", [
        meter("Flow log storage", "GB-month",
          "Average retained log GB by storage tier and redundancy. Check the storage account for write transactions.", "Blob Storage"),
        meter("Traffic Analytics", "GB processed",
          "Choose one processing interval for each flow. The Traffic Analytics price includes its Log Analytics cost."),
        meter("Network diagnostics", "diagnostic check",
          "Count checks per instance, including scale set packet capture. Apply the eligible 1,000 monthly checks once."),
        meter("Connection Monitor", "test-month",
          "Count tests per instance. Apply the first 10 eligible tests once and use the marginal rate for each later band."),
        meter("Other network analytics", "GB",
          "Enter only independent DNS or application gateway log ingestion. Exclude logs covered by Traffic Analytics.", "Log Analytics")
      ]),
    "Public IP": guide("ip-addresses",
      "Standard static IPv4 has one address-hour fee from the second hour until deletion, even on a deallocated VM. Quote prefixes separately per IP from creation and check the BYOIP exemption."),
    "Route Server": guide("route-server",
      "Choose one deployment rate per Route Server. With route maps deployed, replace the base rate. Confirm the software upgrade before adding site or circuit connections.", [
        meter("Additional routing infrastructure", "routing unit-hour",
          "Sum extra unit-hours above 4,000 VMs across the local and peered networks. Check each additional 1,000-VM block."),
        meter("NVA route maps", "NVA route map connection-hour",
          "Sum hours of network virtual appliance connections with route maps applied."),
        meter("Site-to-site connections", "S2S connection unit-hour",
          "Count branch site connection unit-hours only for the upgraded Route Server software that bills them."),
        meter("ExpressRoute connections", "ExpressRoute connection unit-hour",
          "Use billed connection units by hour only on eligible upgraded Route Servers. Check circuit fees separately.")
      ]),
    "Traffic Manager": guide("traffic-manager",
      "Enter DNS queries in millions per profile. Use a separate marginal rate above one billion monthly queries in the billing scope. Split Azure and external endpoints for each health check rate.", [
        meter("Basic endpoint monitoring", "monitored endpoint-month",
          "Count monitored Azure or external endpoints by type. Keep nested endpoints separate."),
        meter("Fast health checks", "fast check endpoint-month",
          "Add the interval surcharge only where fast probing is enabled. Match the endpoint type."),
        meter("HTTPS health checks", "HTTPS check endpoint-month",
          "Use the HTTPS add-on rate for each endpoint with HTTPS monitoring, split by endpoint type."),
        meter("Nested profiles", "nested endpoint-month",
          "Count nested endpoints separately. Exclude basic checks on the child profile itself. Count each DNS request once at the parent."),
        meter("Real User Measurements", "million measurements",
          "Count reported measurements in millions while enabled. A page view can generate several measurements."),
        meter("Traffic View", "million data points",
          "Count millions of data points processed while Traffic View is enabled, separately from DNS queries.")
      ]),
    "Virtual Network Manager": guide("virtual-network-manager",
      "Count only networks with deployed configurations. If an older manager bills by subscription, select Subscription billing instead. Check verifier and IP usage separately.", [
        meter("Network verifier", "reachability analysis run",
          "Count each reachability analysis run in the verifier workspace."),
        meter("IP address management", "active IP-hour",
          "Sum hours of active addresses associated with NICs in networks linked to a managed IP pool."),
        meter("Peering traffic", "GB",
          "Enter source outbound GB for created peerings. Review destination ingress in the peering guide and avoid duplicate transfer rows.", "Virtual Network Peering")
      ]),
    "Virtual Network Peering": guide("virtual-network",
      "Use outbound GB per source for a regional peer. For global peering, quote each end by zone. Record reverse traffic separately with source and destination swapped.", [
        meter("Destination ingress", "GB peering inbound",
          "Use the same one-way volume at the destination ingress rate. Check for an existing inbound row at that peer.")
      ]),
    "Virtual WAN": guide("virtual-wan",
      "Basic hubs have no fixed hub fee. Price each Standard hub-hour once. Check the hub offer for route maps or third-party integration. Quote hub gateways, network appliances and secured hub meters by region and tier.", [
        meter("Hub data processing", "GB hub processing",
          "Exclude traffic between a VNet and branch or two branches on the same hub. Basic hubs have no hub processing fee. Check peering and transfer separately."),
        meter("Site-to-site gateway scale", "S2S scale unit-hour",
          "Sum provisioned 500 Mbps scale units across hours for aggregate branch site bandwidth."),
        meter("Site-to-site connections", "S2S connection-hour",
          "Count branch site connection units for each hour deployed at the hub."),
        meter("Point-to-site gateway scale", "P2S scale unit-hour",
          "Sum provisioned 500 Mbps point-to-site units across deployment hours."),
        meter("Point-to-site connections", "P2S connection-hour",
          "Use billed point-to-site connection units for each deployment hour."),
        meter("ExpressRoute gateway scale", "ExpressRoute scale unit-hour",
          "Sum the first five 2 Gbps scale units per gateway for each hour. Enter units six to ten separately."),
        meter("ExpressRoute additional scale", "ExpressRoute additional scale unit-hour",
          "Sum only units six through ten per gateway each hour. For eight units over ten hours, enter 50 base and 30 additional unit-hours."),
        meter("ExpressRoute connections", "ExpressRoute connection-hour",
          "Sum connection units per deployment hour. Review any separately billed ExpressRoute circuits."),
        meter("Additional routing infrastructure", "routing unit-hour",
          "Count extra routing units by hour above 2,000 connected VMs across all attached networks in 1,000-VM blocks."),
        meter("Network virtual appliance", "NVA unit-hour",
          "Sum deployed 500 Mbps infrastructure units by hour. Check the vendor license separately."),
        meter("Firewall appliance traffic", "GB firewall NVA processing",
          "Use only load balancer processing for a firewall NVA. Check for duplicate appliance traffic rows."),
        meter("Secured hub firewall", "secured hub firewall-hour",
          "Quote the selected secured hub firewall tier per deployment hour. Exclude duplicate standalone firewall rows."),
        meter("Secured hub firewall traffic", "GB secured hub firewall processing",
          "Use GB processed by the secured hub firewall at its own tier rate. Exclude traffic already priced on a firewall row.")
      ]),
    "VPN Gateway": guide("vpn-gateway",
      "Price provisioned gateway-hours by SKU. For each gateway, count simultaneous overages each hour before adding them. Quote VpnGw4AZ and VpnGw5AZ excess connections and any advanced connectivity add-on separately.", [
        meter("Additional site-to-site tunnels", "S2S tunnel-hour",
          "Sum tunnels above 10 each hour per gateway. VpnGw1AZ to 3AZ support 30 total, 4AZ and 5AZ support 100. For 14 tunnels over 5 hours enter 20."),
        meter("Additional point-to-site connections", "P2S connection-hour",
          "Sum connections above 128 each hour per gateway. VpnGw1AZ through 5AZ limits are 250, 500, 1,000, 5,000 and 10,000 respectively."),
        meter("Inter-VNet transfer", "GB outbound inter-VNet",
          "Use the published source-zone rate or a route quote for outbound GB over cross-region VNet-to-VNet VPN connections. Count each direction separately. Exclude same-region and inbound traffic, peering and P2S."),
        meter("Point-to-site egress", "GB",
          "Price outbound P2S GB at the applicable bandwidth rate. Check for shared allowances and existing egress rows.", "Bandwidth"),
        publicIP
      ]),

    "Managed Prometheus": guide("monitor",
      "Quote ingestion in groups of 10 million samples per workspace. Ingestion includes 18 months of retention. Use the query processing meter for PromQL reads.", [
        meter("Query processing", "10M query samples",
          "Sum data points processed across PromQL queries in tens of millions. Include repeated reads by dashboards and rules.")
      ]),
    "Managed Grafana": guide("managed-grafana",
      "Count two Standard units for X1 or four for X2, then enter hours per unit. Check eligibility for the first 30 days on one new instance per subscription before pricing.", [
        meter("Zone redundancy", "zone redundancy unit-hour",
          "For enabled instances, count one redundancy unit for X1 or two for X2 per billable hour."),
        meter("Active users", "active user-month",
          "Count each active user, service account or API key once per calendar month across all instances in the subscription.")
      ]),
    "Automation": guide("automation",
      "Sum runbook minutes by account. Apply the eligible 500 monthly minutes once. Check all free units against the offer since flat discounts and fixed monthly credits can exclude them.", [
        meter("Watchers", "watcher-hour",
          "Sum watcher run hours. Apply the eligible 744-hour allowance once per monthly billing scope."),
        meter("Non-Azure configuration nodes", "registered node-month",
          "Count registered non-Azure nodes. Apply the first five only once per eligible subscription. Quote changing hourly counts. Exclude Azure nodes and check migration to Azure Machine Configuration."),
        ingestion
      ]),
    "Site Recovery": guide("site-recovery",
      "Use the monthly average of daily protected instance counts per group, excluding each instance’s first 31 days. Check replication storage, operations and transfer even during those days.", [
        disks, replica, transactions,
        meter("Recovery point storage", "GB-month",
          "Use consumed snapshot capacity by disk type and redundancy. Keep replica disks separate.", "Disk Snapshots"),
        meter("Replication egress", "GB inter-region outbound",
          "Count compressed GB leaving the source region for replication. Link existing inter-region transfer once. Quote cross-continent routes. Exclude inbound and same-region traffic.", "Bandwidth"),
        meter("Recovery compute", "hour",
          "Enter actual or planned VM run hours for drills and failover by target region, size and OS.", "Virtual Machines")
      ], "Count replication groups and enter average paid protected instances per group."),
    // https://azure.microsoft.com/en-us/pricing/details/azure-policy/
    "Azure Arc": guide("azure-arc",
      "Check Essential Machine Management preview terms, Windows benefits and Defender for Servers Plan 2 first. The bundle includes Update Manager and guest configuration. For standalone guest configuration count each eligible server once, prorated hourly.", [
        meter("Defender for Servers", "server-hour",
          "Count Plan 1 hours only if purchased separately. Recheck bundle eligibility if using Plan 2.", "Defender for Cloud"),
        ingestion
      ]),
    "Update Manager": guide("azure-update-management-center",
      "Count only days an Arc server is connected and managed. For a server-month offer divide those days by 31. Exclude Azure VMs and coverage from Azure Local, eligible ESUs, Defender for Servers Plan 2 or a management bundle."),
    "Azure Migrate": guide("azure-migrate",
      "Quote extended server replication per instance-month after each machine’s first 180 days. Check storage, transactions and transfer from day one. Confirm any separate partner licensing.", [
        replica, transactions,
        meter("Replication data transfer", "GB",
          "Enter only separately billed outbound GB by route. Exclude free inbound traffic and existing transfer rows.", "Bandwidth"),
        meter("Agent-based dependency analysis", "GB",
          "Use separately billed workspace ingestion for agent-based dependency visualization. Exclude agentless analysis.", "Log Analytics")
      ]),

    // https://learn.microsoft.com/en-us/azure/devops/organizations/billing/billing-faq
    "Azure DevOps": guide("devops",
      "Divide paid Basic user-days by 31. Exclude entitled and Test Plans seats in each organization. Apply five free seats per organization or once per linked subscription with multi-organization billing. Mixed access levels across organizations can incur both charges.", [
        meter("Basic with Test Plans", "user-month",
          "Divide paid Test Plans user-days by 31 after trials and entitlements. Exclude those seats from Basic in the same organization.", "Test Plans"),
        meter("Additional parallel jobs", "job-month",
          "Divide paid parallel job-days per organization by 31. Split Microsoft-hosted and self-hosted offers. Keep GitHub-hosted minutes separate.", "Azure Pipelines"),
        meter("Artifacts storage", "GiB-month",
          "Use gross GiB for a constant 31-day organization balance. Include the first 2 GiB in the reading. For changing balances verify the daily tiers and use a quote."),
        meter("Code Security", "Code Security committer-month",
          "Count active committers across Code Security repositories on the same Azure subscription once per day. Check the preceding 90 days of pushes."),
        meter("Secret Protection", "Secret Protection committer-month",
          "Deduplicate active committers for Secret Protection by Azure subscription and day. Use confirmed committer-months. Verify partial periods separately."),
        meter("Copilot code review and Autofix", "GitHub AI credit",
          "Use separate credit rows for Copilot code review and Autofix. Confirm the billed product and leave Included at zero.")
      ], "Count organizations and enter Basic user-months per organization. Separate different entitlements."),
    "Azure Pipelines": guide("devops",
      "Divide paid parallel job-days by 31 per organization and host type. Check grants and minute limits. For GitHub-hosted agents use billed minutes by OS and size instead. These minutes have no free allowance.", [
        meter("Self-hosted agent compute", "hour",
          "Only add Azure VM hours for independently provisioned self-hosted agents. Check disk costs separately.", "Virtual Machines")
      ]),
    "Test Plans": guide("devops",
      "Divide paid Test Plans user-days by 31 after trials and subscription entitlements. Basic access is included for that organization. Confirm charges for any Basic assignments in other organizations."),
    "DevTest Labs": guide("devtest-lab",
      "Lab management is free. Quote actual lab VM-hours by size, OS, license and region. Exclude duplicate Virtual Machines rows. Check separately billed networking.", [
        disks,
        meter("Custom template storage", "GB-month",
          "Use average stored capacity for custom image VHDs at the applicable storage rate. Exclude OS disks on other rows.", "Blob Storage"),
        meter("Lab secret operations", "10K operations",
          "Count separately billed vault calls for repository credentials in tens of thousands.", "Key Vault")
      ]),
    "Load Testing": guide("load-testing",
      "Per run, multiply 10 users per engine by runtime in minutes (minimum 10) and divide by 60. Use the larger of that minimum and actual virtual user-hours. Check the rate above 10,000 hours.", [
        meter("Playwright cloud browsers", "browser test minute",
          "Only for separate Playwright runs. Convert cloud browser seconds to minutes by OS and check trial eligibility.")
      ], "Count test suites and enter total billable virtual user-hours per suite after each run’s minimum."),
    "Chaos Studio": guide("chaos-studio",
      "Quote action-minutes per experiment. Sum billable durations for each action, including simultaneous actions. Check target resource changes and diagnostics for separate costs.", [
        meter("Additional VM runtime", "hour",
          "Only add extra VM hours incurred by the experiment, such as independently billed scale-out.", "Virtual Machines"),
        ingestion
      ]),

    "Key Vault": guide("key-vault",
      "Count ordinary operations in tens of thousands. Exclude advanced calls and certificate renewals. For Premium HSM keys count eligible key versions separately from their operations.", [
        meter("Advanced software key operations", "10K advanced key operations",
          "Group RSA 3072, RSA 4096 and ECC operations in tens of thousands. Match the vault tier. For Premium, check HSM key versions separately."),
        meter("Certificate renewals", "renewal request",
          "Count certificate renewal requests separately. Check the issuer agreement for certificate purchases."),
        meter("Automated rotations", "scheduled key rotation",
          "Count scheduled key rotations separately. Exclude managed storage account secret renewal and verify associated key operations."),
        meter("Premium HSM RSA 2048 versions", "RSA 2048 key version-month",
          "Count active HSM-protected RSA 2048 key versions per billing period. Check each creation anniversary and use during the preceding 30 days. Exclude software keys."),
        meter("Premium HSM advanced versions", "advanced key version-month",
          "Count each active HSM-protected RSA 3072, RSA 4096 or ECC key version once per period. Group eligible versions for volume pricing. Exclude software keys and Managed HSM pools.")
      ]),
    "Confidential Ledger": guide("confidential-ledger",
      "Use one ledger instance-hour for the three-node deployment. The first 100 GB of storage is included per ledger. Check availability and obtain the rate in the selected region.", [
        meter("Additional ledger storage", "GB-month",
          "Enter average capacity above 100 GB per ledger. Avoid deducting that allowance again from the excess volume.")
      ]),
    "DDoS Protection": guide("ddos-protection",
      "Count Network Protection once per plan across linked networks and subscriptions in a tenant. Verify the plan billing region. Skip IP Protection for the same resources. Check protected Application Gateway WAF benefits.", [
        meter("Additional protected IPs", "protected IP-month",
          "Enter all eligible IP-months for one Network Protection plan in one pricing group. For the 730-hour offer use constant counts, one full month each. The first 100 are included once. Quote variable IPs or partial periods. Exclude separate IP Protection coverage.")
      ]),
    "Defender for Cloud": guide("defender-for-cloud",
      "Enter billable hours under one server plan after trials. Check covered operating systems, Endpoint eligibility and prepaid commitments. Leave Included at zero for net usage.", [
        // https://learn.microsoft.com/en-us/azure/defender-for-cloud/defender-for-storage-introduction
        meter("Defender for Storage", "storage account-month",
          "Use one 730-hour period per protected account or select storage account-hours. Check classic transaction pricing separately."),
        meter("High-volume storage transactions", "million excess storage transactions",
          "Sum only the excess above 73 million monthly transactions for each protected account, in millions."),
        meter("Blob malware scanning", "GB scanned",
          "Use scanned blob GB for the optional add-on. Check scanning caps and include usage from day one of the trial."),
        meter("Defender for Containers", "worker vCore-hour",
          "Quote protected Kubernetes worker vCore-hours. Check the licensed plan and exclude control plane capacity."),
        meter("Excess image assessments", "image digest scan",
          "Count scans above the monthly allowance of 20 per charged vCore based on prior-month usage. Check zero-core environments."),
        meter("Defender for Key Vault", "protected vault-month",
          "Use one 730-hour period per protected vault or select protected vault-hours. Exclude hours covered by a trial."),
        meter("Defender for AI Services", "1K protected tokens",
          "Group protected tokens by the thousand under the selected plan. Verify trial limits and exclude model inference fees.")
      ]),
    "DNS Security Policy": guide("dns",
      "Quote millions of DNS queries evaluated while rules are configured. Check any underlying DNS zones and resolver endpoints separately from policy pricing.", [
        meter("Domain lists", "1K listed domains-month",
          "Count groups of 1,000 domains per list. Check shared lists. Quote partial groups or prorated hours for lists discontinued before month-end."),
        meter("Hosted zones", "zone-month",
          "Count only separately hosted DNS zones. Check whether the existing DNS inventory already includes them.", "DNS")
      ]),
    "Firewall Manager": guide("firewall-manager",
      "Policy Analytics is billed by enabled hour per policy regardless of firewall count. Divide enabled hours by 730 for a policy-month quote. Check separately deployed firewall and hub costs.", [
        meter("Shared firewall policy", "policy-region-month",
          "For each policy associated with multiple firewalls, count affected regions once. Review base and child policies separately."),
        meter("Firewall deployment", "deployment-hour",
          "Use standalone firewall deployment hours by SKU. Check processing charges in the firewall guide and exclude secured hub duplicates.", "Firewall"),
        meter("Third-party hub integration", "integrated hub-hour",
          "Only add separately billed secured hub integration hours. Check the hub offer and third-party agreement first.")
      ], "Count policies with analytics enabled. Enter the fraction of a quoted month per policy."),
    "Managed HSM": guide("key-vault",
      "Quote Standard B1 per provisioned pool-hour. Use the pool fee once per billable pool. Premium vault key-months and per-operation vault pricing are separate offers."),
    // https://learn.microsoft.com/en-us/azure/sentinel/billing
    "Microsoft Sentinel": guide("azure-sentinel",
      "Use simplified Analytics pay-as-you-go GB after benefits. This includes Log Analytics ingestion for those records. Check free sources, trial, classic and commitment offers separately.", [
        meter("Extended analytics retention", "GB-month analytics retention",
          "Enter the daily-prorated GB-months of interactive data older than 90 days, up to two years. At steady 2 GB per day, 180 days keeps 180 billable GB. Exclude lake-only days. Link matching workspace retention once."),
        meter("Lake-only ingestion", "GB lake-only ingestion",
          "Quote ingestion for lake-only tables. Exclude records mirrored from Analytics."),
        meter("Lake-only processing", "GB lake-only processing",
          "Use billable ingestion GB processed on lake-only tables. Exclude records sent to both tiers."),
        meter("Data lake retention", "compressed GB-month",
          "Use billable compressed GB-months after analytics retention or from direct lake ingestion. Divide raw storage by six once. With 180 analytics days and 365 total, only 185 days are lake-only. Check any preview benefits."),
        meter("Data lake queries", "GB scanned",
          "Use uncompressed GB scanned by lake queries and KQL jobs. Check repeated reads separately."),
        meter("Data lake compute", "compute-hour",
          "Multiply active notebook or Spark hours by allocated pool cores, including node and edge preparation. Keep graph operations separate."),
        meter("Custom graph build", "graph build-second",
          "Enter elapsed seconds building a custom graph. The lookup applies 49 vCores. Count notebook preparation separately and exclude free embedded visualizations."),
        meter("Custom graph query", "billed graph query-second",
          "Enter billed seconds per query, with a 60-second minimum for each. For combined usage apply the minimum before summing. The lookup applies 6 vCores. Exclude free visualizations.")
      ]),

    // https://azure.microsoft.com/en-us/pricing/details/load-balancer/
    "Entra Domain Services": guide("microsoft-entra-ds",
      "Count each replica set once by SKU, region and hour, including the initial set. Its two domain controllers share one fee. Check IP and Standard Load Balancer charges separately. Link existing network rows to avoid duplicate charges.", [
        publicIP,
        meter("Standard load balancer bundle", "rule bundle-hour",
          "Count one bundle for each balancer-hour with any load-balancing or outbound rules. It covers the first five. Skip inbound NAT rules.", "Load Balancer"),
        meter("Additional load balancing rules", "rule-hour",
          "Count billable rules above the first five on each balancer per hour. Exclude inbound NAT rules.", "Load Balancer"),
        meter("Load balancer traffic", "GB processed",
          "Sum inbound and outbound GB processed by the regional Standard balancer. Link existing processing charges. Check outbound bandwidth separately.", "Load Balancer")
      ]),
    // https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing
    "Entra External ID": guide("microsoft-entra-external-id",
      "Quote Basic monthly active users across all tenants linked to a subscription. Apply the 50,000 eligible users once per subscription. Premium add-ons have independent eligibility and usage.", [
        meter("SMS authentication", "SMS verification attempt",
          "Count phone verification attempts by destination country band, including unsuccessful attempts."),
        meter("Guest ID Governance", "governed guest MAU",
          "Count eligible active guests using governance features in workforce tenants. Exclude the Basic allowance."),
        meter("Global Secure Access for guests", "GSA guest MAU",
          "Use eligible active business guests covered by Private Access, subject to the product terms."),
        meter("Go-Local data residency", "Go-Local MAU",
          "Check the quote for active users in eligible external tenants with Go-Local enabled in Australia or Japan.")
      ], "Count subscriptions and enter monthly active users across all linked tenants per subscription."),
    "Entra ID": guide("https://www.microsoft.com/en-us/security/microsoft-entra-pricing",
      "Quote P1 or P2 separately per licensed user-month at the applicable term. Workload identity reviewers require P2. Exclude existing rights, including eligible Microsoft 365 subscriptions."),
    "Entra Workload ID": guide("https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-faqs",
      "Quote Premium identity-months for eligible apps and service principals using premium features. For managed identity access reviews count the managed identities in the graph. Check existing tenant licenses.", [
        meter("Access reviewers", "user-month",
          "Quote Entra ID P2 for reviewers who lack coverage. Confirm the SKU is P2 before pricing.", "Entra ID")
      ])
  });

  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.ChargesNetwork;
})();
