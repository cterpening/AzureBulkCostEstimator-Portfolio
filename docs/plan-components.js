// Optional charges for the starting meters in PlanServices. Each guide links
// to its Microsoft pricing page. A cross-service charge uses the other guide's
// exact billing unit. Qualify similar units within a service so that bulk
// editing a storage rate, for example, cannot overwrite a backup rate.
(() => {
  "use strict";

  function meter(label, unit, hint, service) {
    const entry = { label, unit, hint };
    if (service) entry.service = service;
    return Object.freeze(entry);
  }

  const disks = meter("Managed disks", "disk-month",
    "Count persistent OS and data disks by size and tier. Skip ephemeral disks and any already in your list.", "Managed Disks");
  const egress = meter("Outbound bandwidth", "GB",
    "Total billable outbound GB by destination and price band. Check shared allowances and existing transfer rows.", "Bandwidth");
  const logs = meter("Log ingestion", "GB",
    "Use the workspace’s billable ingestion by table plan. Exclude data already priced under Monitor or Sentinel.", "Log Analytics");
  const address = meter("Public IP addresses", "address-hour",
    "Count allocated hours by address SKU. Check whether a prefix or another row already covers these addresses.", "Public IP");
  const balancing = meter("Load balancing rules", "rule-hour",
    "Sum rule hours by load balancer. Check the initial rule bundle before pricing individual additional rules.", "Load Balancer");
  const storage = meter("Data storage", "GB-month of data",
    "Use billable data capacity for the selected tier. Deduct bundled capacity only once and keep backups separate.");
  const license = meter("SQL Server license", "licensed vCore-hour",
    "Multiply licensed vCores by hours. Use Global for the SQL retail license. Exclude licenses in your quote or covered by Azure Hybrid Benefit.");
  const backups = meter("Excess backup storage", "GB-month of backup",
    "Use automated backup storage above the included amount. Split by redundancy and exclude long-term retention.");
  const retention = meter("Additional log retention", "GB-month retained",
    "Use long-term GB-months beyond interactive retention. Exclude data covered by another row or a Sentinel data lake.");
  const interactive = meter("Interactive log retention", "GB-month of interactive retention",
    "Use billed interactive GB-months beyond the included period. Analytics tables typically include 31 days and Application Insights data includes 90. Exclude long-term storage and avoid repeating workspace charges.");
  const exportLogs = meter("Log data export", "GB exported",
    "Use exported bytes from workspace export rules. Exclude direct diagnostic settings and duplicate workspace rows.");
  const capacity = meter("Gateway capacity", "capacity unit-hour",
    "Sum billed capacity units across hours. Check the minimum for configured instances and count each gateway once.");
  const read = meter("Read operations", "10K read operations",
    "Group billed reads by access tier. Use the service’s operation count for large reads and exclude separate list calls.");
  const write = meter("Write operations", "10K write operations",
    "Group billed writes by access tier. Check how large uploads are split into operations and exclude separate list calls.");
  const retrieval = meter("Data retrieval", "GB retrieved",
    "Total retrieved GB by tier and priority. Include only retrieval billed separately from requests and network transfer.");

  const components = {
    __proto__: null,
    "Virtual Machines": [
      disks,
      egress,
      meter("Backup protection", "instance-month",
        "Group protected VMs by backup size band. Check for an existing Backup row and price vault storage separately.", "Backup"),
      meter("Software licensing", "licensed VM-hour",
        "Use VM hours only for a separate per-VM hourly license. Check image pricing and license benefits before adding it."),
      logs
    ],
    "Virtual Machine Scale Sets": [disks, balancing, egress, logs],
    "Managed Disks": [
      meter("Disk transactions", "10K transactions",
        "Group separately billed transactions by disk type. Apply any hourly cap to each disk before summing."),
      meter("Snapshot storage", "GB-month",
        "Count stored snapshot blocks by redundancy. For incremental copies use the initial data and later changes once.", "Disk Snapshots")
    ],
    "Backup": [
      meter("Vault storage", "GB-month of backup",
        "Use the average backup data stored in the vault by tier and redundancy. Exclude source disks and separate snapshots.")
    ],
    "Kubernetes Service": [
      meter("Worker node VMs", "hour",
        "Sum node hours for each pool and VM size, including scale changes. Exclude nodes already listed as VMs or scale sets.", "Virtual Machines"),
      disks, balancing, address, logs, egress
    ],
    // https://azure.microsoft.com/en-us/pricing/details/container-apps/
    "Container Apps": [
      meter("Memory", "GiB-second",
        "Multiply GiB by billed seconds for each replica. Separate active and idle rows. Across both states, apply eligible monthly grants of 180,000 vCPU-seconds and 360,000 GiB-seconds only once per subscription."),
      meter("Requests", "million requests",
        "Exclude jobs. Count requests to Consumption apps in millions and apply the eligible 2 million monthly grant once per subscription."),
      logs
    ],
    "Container Instances": [
      meter("Container group memory", "GB-second",
        "Round each group’s requested GB up to the next tenth and multiply by its running seconds. Keep the same tier and region as CPU."),
      meter("Windows software by second", "licensed vCPU-second",
        "For Standard Windows groups only use the same billed vCPU-seconds as CPU. Use the deployment region. Exclude Linux, Spot and confidential groups."),
      logs
    ],
    "Container Registry": [
      meter("Excess image storage", "GB-day",
        "For each day subtract the included 10 GB Basic, 100 GB Standard or 500 GB Premium per registry. Sum positive excess only. Check replicas separately."),
      meter("Build tasks", "CPU-second",
        "Multiply shared task seconds by billed CPUs. Verify the 6,000-second API band and group all eligible usage once. Use a separate allocation quote for dedicated pools."),
      meter("Geo-replication", "replica-day",
        "For Premium count each additional registry region by day. Exclude the original region. Review replica storage, egress and connected registry fees separately."),
      egress
    ],
    "App Service": [egress, logs],
    "Functions": [
      meter("Execution time", "GB-second",
        "Sum billed memory times duration for each execution. Split plan types. Apply an eligible on-demand grant once. Flex Always Ready has no free grant."),
      logs, egress
    ],
    "OpenAI": [
      meter("Output tokens", "million output tokens",
        "Use billed output in millions by model and deployment. Avoid adding reasoning tokens already included in output."),
      meter("Cached input tokens", "million cached input tokens",
        "Use cache hits in millions for the same model. Subtract those tokens from total input before pricing uncached input.")
    ],
    "SQL Database": [storage, backups, license],
    "SQL Managed Instance": [storage, backups, license],
    "SQL Elastic Pool": [
      meter("Pool data storage", "GB-month of data",
        "Price data capacity beyond the pool allowance. Do not add storage again for databases sharing that pool."),
      backups, license
    ],
    "PostgreSQL Flexible Server": [
      meter("Provisioned storage", "GiB-month of data",
        "Use allocated GiB over the month. Include any separately billed replicas once, even if the primary rate covers compute."),
      meter("Excess backup storage", "GB-month of backup",
        "For LRS use the billed GB-months beyond provisioned storage. Quote other units or redundancy. Geo-redundant copies increase usage before the allowance. Avoid repeating a second copy already in a reported total.")
    ],
    "MySQL Flexible Server": [
      meter("Provisioned storage", "GB-month of data",
        "Average allocated GB across the month, including stopped periods. Count each separately billed replica once."),
      backups
    ],
    "Cosmos DB": [
      meter("Transactional storage", "GB-month of data",
        "Average stored data and index GB in each region. Check whether your usage total already includes replicas."),
      meter("Analytical storage", "GB-month of analytical data",
        "Use analytical store GB by region only for enabled containers. Keep transactional storage on its own row.")
    ],
    "Blob Storage": [read, write, retrieval, egress],
    "Data Lake Storage": [read, write, retrieval, egress],
    "Queue Storage": [
      meter("Class 2 operations", "10K Class 2 operations",
        "Group Class 2 calls including applicable polling requests. Exclude these from the Class 1 count."),
      meter("Message storage", "GB-month",
        "Average the GB of messages held in queues during the month. Avoid counting the same bytes in account-level storage."),
      egress
    ],
    "Table Storage": [
      meter("Table transactions", "10K transactions",
        "Split reads, scans, lists, writes, batch writes and deletes by encryption key scope and redundancy. Use separate rows per operation. Exclude Cosmos DB for Table."),
      egress
    ],
    "Data Factory": [
      meter("Copy activity data movement", "DIU-hour",
        "Use billed data integration units times copy duration on Azure integration runtime. Exclude self-hosted runtime hours."),
      meter("Mapping data flows", "vCore-hour",
        "Sum billed cluster cores times duration for each compute type. Check for debug sessions already in the total."),
      meter("Pipeline activities", "pipeline runtime-hour",
        "Sum billed pipeline activity time by runtime. Keep copy, data flow and externally dispatched activities separate."),
      meter("External activities", "external runtime-hour",
        "Use billed external activity runtime by integration runtime. Price the external service itself separately.")
    ],
    "Event Hubs": [
      meter("Ingress events", "million ingress events",
        "Use billable ingress in millions after message-size adjustments. Exclude consumer reads and tiers bundling ingress."),
      meter("Capture", "capture throughput unit-hour",
        "Count purchased throughput units for each hour Capture is enabled, once per namespace. Skip tiers that include Capture.")
    ],
    "Service Bus": [
      meter("Messaging operations", "million operations",
        "Enter total billable operations in millions, including sends, receives and settlements. Use one monthly group per subscription. UAE Central and UAE North charge from the first operation. Elsewhere confirm the 13 million allowance before grouping."),
      meter("Brokered connections", "connection-month",
        "Sum the hourly peak concurrent brokered connections for the subscription and divide by 730. Use the gross total before the 1,000 included connections. Give connections and operations separate monthly groups.")
    ],
    "Log Analytics": [retention, interactive, exportLogs],
    "Monitor": [retention, interactive, exportLogs],
    "Application Insights": [retention, interactive],
    "Application Gateway": [capacity, address, logs],
    "Application Gateway for Containers": [
      meter("Frontends", "frontend-hour",
        "Count provisioned frontend hours by gateway and protection tier. Exclude duplicate routes on a shared frontend."),
      meter("Associations", "association-hour",
        "Count provisioned association hours for each gateway. Several backends can share one association."),
      capacity
    ],
    "Web Application Firewall": [capacity, logs],
    "NAT Gateway": [
      meter("Data processing", "GB processed",
        "Sum outbound and return traffic processed by the gateway once. Check outbound transfer as a separate charge."),
      address, egress
    ],
    "Load Balancer": [
      meter("First five rules", "rule bundle-hour",
        "Count one bundle per balancer-hour with any load-balancing or outbound rules. Skip inbound NAT rules. Exclude bundles already covered by a quote."),
      meter("Data processing", "GB processed",
        "Count inbound and outbound GB processed by the regional tier. Global cross-region forwarding adds no second processing charge."),
      address, egress
    ],
    "Firewall": [
      meter("Data processing", "GB processed",
        "Use the firewall’s billed processed volume by tier. Avoid counting the same processing under a secured hub."),
      logs
    ],
    "Private Link": [
      meter("Inbound processing", "GB processed inbound",
        "Use inbound GB from the private endpoint meter. Check the direction and volume band before assigning a price."),
      meter("Outbound processing", "GB processed outbound",
        "Use outbound GB from the private endpoint meter. Exclude inbound bytes and separate bandwidth charges.")
    ],
    "Front Door": [
      meter("Requests", "10K requests",
        "Group billed requests by profile tier and edge zone. Avoid adding cache hits already in the total."),
      meter("Edge to client transfer", "GB to client",
        "Use response GB sent to clients by edge zone and price band. Check for overlap with existing transfer rows."),
      meter("Edge to origin transfer", "GB to origin",
        "Sum GB sent from the edge to origins by zone. Exclude responses sent back to clients.")
    ],
    "DNS": [
      meter("DNS queries", "million queries",
        "Aggregate received queries across the subscription in millions. Apply each volume band once across zones. Private queries need a quote because the API lacks the second published band.")
    ],
    "DNS Private Resolver": [
      meter("Forwarding rulesets", "ruleset-month",
        "Count provisioned rulesets over the month. A ruleset can serve many rules and network links.")
    ],
    "Bastion": [
      meter("Additional instances", "instance-hour",
        "Sum hours for instances beyond the count included with the host. Split periods when the instance count changes."),
      egress
    ]
  };

  const extras = globalThis.RetailExtras || require("./retail-extras.js");
  for (const [service,list] of Object.entries(extras)) {
    components[service] = [...(components[service] || []), ...list];
  }
  const reviewed = Object.create(null), countPrompts = Object.create(null);
  for (const group of [
    globalThis.ChargesApps || require("./charges-apps.js"),
    globalThis.ChargesData || require("./charges-data.js"),
    globalThis.ChargesNetwork || require("./charges-network.js")
  ]) {
    for (const [name, profile] of Object.entries(group)) {
      if (reviewed[name] || components[name]) throw Error("Repeated component guide " + name);
      reviewed[name] = profile;
      if (profile.extras.length) components[name] = profile.extras;
      if (profile.count) countPrompts[name] = profile.count;
    }
  }
  globalThis.PlanChargeGuides = Object.freeze(reviewed);
  for (const list of Object.values(components)) Object.freeze(list);
  globalThis.PlanComponents = Object.freeze(components);

  // A pasted resource count can describe a parent of several billable
  // resources. Check the guide's quantity before multiplying by usage.
  globalThis.PlanCountChecks = Object.freeze({
    __proto__: null,
    ...countPrompts,
    "App Service": "Count running plan instances. Several apps can share one plan, and a plan can scale out.",
    "Cosmos DB": "Use 100 RU/s blocks for provisioned throughput. For serverless use consumed RUs in millions instead.",
    "Service Bus": "Count each Azure subscription once for the Standard base fee. Namespaces share the charge.",
    "Load Balancer": "Count billable rules across the load balancers. Check whether the quoted rate covers a bundle.",
    "Virtual Machine Scale Sets": "Count VM instances inside each scale set. Group instances with similar runtimes.",
    "Batch": "Count allocated nodes across the account’s pools. Separate VM sizes and runtimes.",
    "Virtual Desktop": "Count session host VMs in each host pool. Check the scaling schedule.",
    "VMware Solution": "Count provisioned nodes in each private cloud. Separate different node types.",
    "Service Fabric": "Count nodes inside each cluster. Group nodes by VM size and runtime.",
    "Red Hat OpenShift": "Count worker pools in each cluster. Enter the usage for one pool at a time.",
    "Azure Local": "Check the physical core inventory of the hosts in each cluster. Enter the core count.",
    "Managed Grafana": "Check the number of Standard units provisioned in each workspace.",
    "Azure Migrate": "Count servers being replicated in each project. Check the dates for each group.",
    "Azure Pipelines": "Count organizations here. Enter paid parallel jobs per organization as usage.",
    "Test Plans": "Count organizations here. Enter paid user-months per organization as usage.",
    "DevTest Labs": "Count the VMs in each lab. Group machines by size and runtime.",
    "Managed Instance for Apache Cassandra": "Count Cassandra nodes across the cluster’s data centers. Separate VM sizes.",
    "DocumentDB": "Check each database cluster’s node count. Group nodes by tier and runtime.",
    "Disk Snapshots": "Count distinct source disks. Include the stored snapshots for each disk in its usage.",
    "Power BI Pro": "Count tenants here. Enter paid user-months per tenant as usage.",
    "HDInsight": "Count nodes in each cluster. Separate workers and other roles by VM size.",
    "Network Watcher": "Count virtual networks with flow logs. Use the log volume per network.",
    "Virtual Network Manager": "Count networks managed by each manager. Check the scope of deployed configurations.",
    "Virtual Network Peering": "Count source networks. Combine each network’s outbound GB across its regional peers.",
    "Virtual WAN": "Count the standard virtual hubs in each WAN. Separate hubs by region.",
    "AI Search": "Check search units per service. Multiply the replica count by the partition count.",
    "Machine Learning": "Count allocated compute nodes in each workspace. Group nodes by size and runtime.",
    "SignalR Service": "Check provisioned SignalR units per resource. Split out periods with different capacity.",
    "Web PubSub": "Count provisioned units across resources. Check the scale history.",
    "Relay": "Count connected listener instances across the namespace’s hybrid connections.",
    "IoT Hub": "Check provisioned hub units in each hub’s scale settings. Group units by tier.",
    "Device Update for IoT Hub": "Check the managed device inventory for each account. Count each device once.",
    "IoT Operations": "Count nodes running IoT Operations for each instance. Group nodes by runtime.",
    "IoT Central": "For hourly rates count apps and enter net device-hours. For fixed periods count paid devices after two free per app."
  });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanComponents;
})();
