// Starting meters and their companion charges. URLs identify the billing
// model, never an embedded rate. Keep related resources on their own guide.
(() => {
  "use strict";

  function meter(label, unit, hint, service) {
    return Object.freeze(service ? { label, unit, hint, service } : { label, unit, hint });
  }

  function guide(path, scope, extras, count) {
    const source = path.startsWith("https://") ? path : "https://azure.microsoft.com/en-us/pricing/details/" + path + "/";
    const entry = { source, scope, extras: Object.freeze(extras) };
    if (count) entry.count = count;
    return Object.freeze(entry);
  }

  const disks = meter("Persistent disks", "disk-month",
    "Count separately billed disks by size and tier. Exclude temporary storage and disks already inventoried.", "Managed Disks");
  const blobs = meter("Blob storage", "GB-month",
    "Use average billable GB by tier and redundancy. Review read and write operations on the Blob Storage guide.", "Blob Storage");
  const lake = meter("Data lake storage", "GB-month",
    "Count shared lake data once by tier and redundancy. Check storage transactions on the Data Lake Storage guide.", "Data Lake Storage");
  const transfer = meter("Outbound data transfer", "GB",
    "Group billable GB by route and price band. Check allowances and existing network rows first.", "Bandwidth");
  const ip = meter("Public IP addresses", "address-hour",
    "Count billable allocated hours by IP address SKU. Check whether a shared network row already covers them.", "Public IP");
  const balancing = meter("Load balancer rules", "rule-hour",
    "Check the initial rule bundle and extra rules separately. Review processed data on the Load Balancer guide.", "Load Balancer");
  const endpoint = meter("Private endpoints", "endpoint-hour",
    "Include only provisioned private endpoints. Review processed GB separately on the Private Link guide.", "Private Link");
  const pro = meter("Power BI Pro licenses", "user-month",
    "Count unique paid users who need Pro. Exclude rights from existing plans and users already billed on another row.", "Power BI Pro");
  const orchestration = meter("Pipeline orchestration", "1K activity runs",
    "Divide billable activity runs by 1,000. Split by integration runtime and count shared pipelines only once.");
  const copy = meter("Pipeline copy activity", "DIU-hour",
    "Use billed data integration unit-hours for Azure runtime copies. Check minimum times and separate external execution.");

  const pipeline = meter("Pipeline activity execution", "pipeline runtime-hour",
    "Use billed integration runtime for pipeline activities after minute rounding. Count external and copy runtime separately.");
  const external = meter("External activity execution", "external runtime-hour",
    "Use the separately billed external pipeline runtime after minute rounding. Price the linked compute on its own row.");

  const catalog = {
    __proto__: null,

    // https://learn.microsoft.com/en-us/azure/batch/plan-to-manage-costs
    "Batch": guide("batch",
      "Use the pool VM price per allocated node-hour, including idle time. Separate Spot and regular allocations. Batch adds no scheduling fee. Check image and application licensing.", [
        disks, blobs, transfer,
        meter("Application licenses", "licensed node-hour",
          "Use only a separate hourly software quote per pool node. Skip rights already covered by the image or subscription.")
      ]),
    // https://learn.microsoft.com/en-us/azure/virtual-desktop/licensing
    "Virtual Desktop": guide("virtual-desktop",
      "Price each Azure session host once. Windows 10 and 11 use Linux compute rates. Quote Windows Server. For Azure Local choose active vCPU-hours and check host fees separately. Verify license eligibility.", [
        meter("External access", "external user-month",
          "For enrolled external commercial access, count distinct connected users once per billing month across the tenant. Charge the first subscription accessed. Any desktop use replaces apps-only access. Exclude internal deployments and Windows Server."),
        disks,
        meter("FSLogix profile shares", "GiB-month",
          "Count each SMB share once. For Azure Files provisioned v2 use provisioned GiB and check IOPS, throughput and snapshots. Quote separately billed local shares.", "Azure Files"),
        transfer
      ]),
    "Dedicated Host": guide("virtual-machines/dedicated-host",
      "Use the host SKU price per allocated host-hour even when empty. It covers guest compute. Check software charges and Hybrid Benefit for each VM.", [
        meter("Guest software", "licensed VM-hour",
          "Use a separate hourly license price by software and VM core band. Exclude covered guests and infrastructure charges."),
        disks, transfer
      ], "Count physical hosts. Guest VMs share the host compute charge."),
    // https://learn.microsoft.com/en-us/azure/azure-vmware/architecture-networking
    "VMware Solution": guide("azure-vmware",
      "Price at least three nodes for a new private cloud. A VCF BYOL node-hour includes infrastructure and management. Confirm the required portable Broadcom subscription separately.", [
        meter("Portable VCF subscription", "VCF subscription-month",
          "Use the monthly equivalent of a quote covering the required cores. Skip entitlements already budgeted elsewhere."),
        meter("On-premises ExpressRoute circuit", "circuit-month",
          "Only include an extra customer circuit for on-premises access. Review gateway, provider and Global Reach charges.", "ExpressRoute")
      ]),
    "Service Fabric": guide("service-fabric",
      "For a VM-based cluster use the backing VM price per node-hour. Service Fabric adds no cluster fee here. Exclude duplicate scale set and VM rows.", [
        disks, ip, balancing, transfer
      ]),
    "Red Hat OpenShift": guide("openshift",
      "Standard clusters only. Divide total worker vCPU-hours by four for the license. Control plane cores need no license. Hosted control planes use a different cluster fee and VM model.", [
        meter("Worker and control plane VMs", "hour",
          "Use Linux VM prices for both roles. Split by size and runtime. Exclude the OpenShift license from these rates.", "Virtual Machines"),
        disks, balancing, ip, transfer
      ]),
    // https://learn.microsoft.com/en-us/azure/azure-local/manage/vm-activate
    "Azure Local": guide("azure-local",
      "Price each host’s physical core-months at the applicable L1 or L2 fee. Check trial dates, OEM coverage and Hybrid Benefit first. Budget owned hardware separately.", [
        meter("Windows Server guest subscription", "physical core-month for Windows guests",
          "Use a quote per physical host core-month after the trial, OEM and Hybrid Benefit checks. Count each covered core once across all Windows Server guests. VM-size vCPU prices cannot verify this fee.")
      ]),

    // https://learn.microsoft.com/en-us/azure/redis/private-link
    // https://learn.microsoft.com/en-us/azure/redis/how-to-active-geo-replication
    "Managed Redis": guide("managed-redis",
      "Count each cache once. The high availability offer includes both billing units. Use non-HA only for a single-node deployment. Check preview availability and price each geo-replicated cache separately.", [
        endpoint
      ], "Count caches once. Check the availability mode and use the whole cache-hour price."),
    // https://learn.microsoft.com/en-us/azure/azure-cache-for-redis/cache-private-link
    "Cache for Redis": guide("cache",
      "Use the existing Standard C1 cache-hour quote through cutover. It includes primary and replica. Check retirement dates and price any concurrent Managed Redis deployment separately.", [
        endpoint, transfer
      ], "Count existing Standard caches once each, including the replica in the cache price."),
    "Managed Instance for Apache Cassandra": guide("managed-instance-apache-cassandra",
      "Use managed node-hours for each VM size. The price covers the entire node even when the meter says vCore. Exclude separate VM compute. Multiply disks per node by node count. Check disk type, extra backups and cross-region traffic.", [
        meter("Persistent disks", "disk-month",
          "Multiply nodes by provisioned disks per node. Confirm the disk tier before using P30. Count each disk once, including disks already listed under Managed Disks."),
        transfer,
        meter("Extra backup storage", "GB-month of backup",
          "Enter stored GB-months for backup copies after the first two included copies. Use only the excess, with no additional deduction.")
      ]),
    // https://learn.microsoft.com/en-us/azure/documentdb/pricing-explained
    "DocumentDB": guide("documentdb",
      "Use node-hours at one fixed PAYG tier. Count each billed standby once for high availability. Separate regional replicas and storage. Check dev/test limits, autoscaling and backup terms.", [
        meter("General purpose storage", "GiB-month of data",
          "Use provisioned GiB across charged nodes, including standby storage where billed. Exclude built-in redundancy copies. Three 512 GiB shards for a full month use 1,536 GiB-months before standbys.")
      ]),

    // https://learn.microsoft.com/en-us/azure/storage/files/understanding-billing
    "Azure Files": guide("storage/files",
      "Provisioned v2 bills hourly. For the 730-hour offers divide actual GiB-hours by 730. Use the same conversion for performance and retained storage. SSD performance grants do not apply to HDD. Exclude bundled operations.", [
        meter("Provisioned IOPS", "IOPS-month",
          "Sum provisioned IOPS-hours above the included baseline per share, then divide by 730. Check the SSD allowance of 3,000 IOPS."),
        meter("Provisioned throughput", "MiB/s-month",
          "Use provisioned MiB/s above the included baseline per share, weighted by hours divided by 730. Check the SSD allowance of 100 MiB/s."),
        meter("Snapshot overflow", "GiB-month of snapshot overflow",
          "Count only differential snapshot GiB that exceed the unused provisioned space, weighted over the retention hours."),
        meter("Soft-deleted shares", "GiB-month of soft-deleted data",
          "Use retained used GiB for deleted hours. End the active storage, IOPS and throughput charges for those hours."),
        transfer
      ], "Count provisioned shares. Apply included performance separately per share before combining quantities."),
    "File Sync": guide("storage/files",
      "Use the server-month fee after one free sync server per Storage Sync Service. This example uses provisioned v2 shares. Pay-as-you-go shares need their own storage and file operation rates.", [
        meter("Cloud endpoint shares", "GiB-month",
          "Count Azure Files provisioned v2 capacity once per share. Check performance, differential snapshots and retention.", "Azure Files"),
        transfer
      ], "Count registered servers in each Storage Sync Service. Apply its allowance once, regardless of endpoint count."),
    // https://learn.microsoft.com/en-us/azure/azure-netapp-files/cool-access-introduction
    "NetApp Files": guide("netapp",
      "Use GiB-months for 730-hour plans or GiB-hours for actual provisioned capacity including unused space. Subtract separately priced cool data. Check encryption, Flexible throughput and replication.", [
        meter("Cool capacity", "GiB-month of cool storage",
          "Use the pool’s cool capacity meter. Remove the same GiB-months from the Standard portion to avoid counting them twice."),
        meter("Cool tier transfers", "GiB moved between tiers",
          "Sum billable data moved in both directions between hot and cool storage. Use the cool access transfer rate."),
        meter("Backup storage", "GiB-month of backup",
          "Use the average consumed backup capacity. Keep local volume snapshots within pool capacity."),
        meter("Backup restores", "GiB restored",
          "Sum backup GiB restored across all restore requests, separate from ongoing backup storage."),
        // https://learn.microsoft.com/en-us/azure/azure-netapp-files/replication#cost-model-for-cross-region-replication
        meter("Cross-region replication", "GiB replicated",
          "Confirm a supported pair. Record the source, original destination and frequency (10 minutes, hourly or daily) in the SKU. Use the original destination’s per-GiB quote. Sum this month’s initial copy, changed blocks and reverse resync once. Exclude same-region copies. Price the target pool separately and avoid duplicate bandwidth."),
        meter("Flexible throughput", "MiB/s-hour above baseline",
          "Only for Flexible pools. Sum provisioned MiB/s above 128 for each pool each hour. Apply the baseline before combining pools.")
      ], "Count capacity pools. Several volumes can share the same pool."),
    // https://learn.microsoft.com/en-us/azure/virtual-machines/disks-copy-incremental-snapshot-across-regions
    "Disk Snapshots": guide("managed-disks",
      "Use retained Standard LRS incremental snapshot GB-months from initial occupied blocks and later deltas. Price source disks and destination copies separately. Instant access restores use different terms.", [
        meter("Managed cross-region copy reads", "source snapshot read transaction",
          "Use billed source reads for managed incremental copies only. Enter a verified per-read quote. Divide a quote for 10,000 such reads by 10,000 once. Transferred GB and ordinary disk operations cannot establish the read count or rate."),
        meter("Cross-region copy bandwidth", "GB inter-region outbound",
          "Count outbound GB once in the source snapshot region. Confirm a different region on the same continent for retail lookup. Quote other routes. Exclude Internet allowances and same-region retention.", "Bandwidth")
      ]),
    "Elastic SAN": guide("elastic-san",
      "Choose Premium LRS or ZRS and match the redundancy for base and capacity-only units. Each base TiB includes performance. Weight GiB by active hours divided by 730 for a 730-hour monthly quote.", [
        meter("Capacity-only expansion", "GiB-month of capacity-only storage",
          "Use only the separate capacity scale units. Multiply TiB by 1,024 and weight by active hours. Exclude base units.")
      ], "Count SAN resources once across all volume groups. Keep base and capacity-only GiB separate."),
    "OneLake": guide("microsoft-fabric",
      "Price billable hot GB-months including deleted workspace retention. Match redundancy, apply eligible mirroring benefits and exclude included Power BI data. Price shared compute separately.", [
        meter("Cool storage", "GB-month of cool data",
          "Use average cool GB by redundancy. Exclude the same data from hot and cold storage for those days."),
        meter("Cold storage", "GB-month of cold data",
          "Use average cold GB by redundancy. Split tier changes by time to count each stored copy once."),
        meter("OneLake cache", "GB-month of cache",
          "Use separately metered KQL cache or Data Activator retention. Tiering and disaster recovery choices do not apply here.")
      ], "Count workspaces once. Use quantity one if the storage report already aggregates all workspaces."),

    "Databricks": guide("databricks",
      "Price metered DBUs for Premium classic Jobs Compute, including any Photon usage uplift. Choose the DBU-only quote. Serverless and other workload prices differ.", [
        meter("Driver and worker VMs", "hour",
          "Sum allocated classic VM hours by size for driver and workers. Check idle pools and exclude VM costs already inventoried.", "Virtual Machines"),
        disks, blobs, ip, transfer
      ], "Count workspaces only if usage is per workspace. Enter aggregated DBUs once."),
    "Synapse Analytics": guide("synapse-analytics",
      "Use serverless SQL TB processed. For each billable query round up to whole MB with a 10 MB minimum. Exclude metadata-only queries. Price separate pools and shared pipelines once.", [
        lake, orchestration, copy, pipeline, external, transfer
      ], "Check whether processed TB already covers all workspaces. Repeat scans count each time."),
    // https://learn.microsoft.com/en-us/azure/synapse-analytics/sql-data-warehouse/pause-and-resume-compute-portal
    "Synapse Dedicated SQL Pool": guide("synapse-analytics",
      "Use a whole DW100c pool-hour price while running. Storage continues through pauses. Exclude any per-transaction storage fee. Check optional Defender protection separately.", [
        meter("Warehouse and incremental snapshots", "TB-month of warehouse data",
          "Use the combined warehouse and seven days of incremental snapshot storage, including paused periods. Count stored data once."),
        meter("Geo-redundant recovery storage", "GB-month of recovery data",
          "Use metered GB-months for the disaster recovery copy. Exclude ordinary warehouse storage and snapshot data billed there.")
      ], "Count pools at the same performance level. The pool price already covers its DWUs."),
    "Synapse Spark Pool": guide("synapse-analytics",
      "Use the memory optimized vCore-hour quote. Sum driver and worker cores over billed runtime rounded up to minutes, including idle time until pause. Share pipeline and lake charges across pools.", [
        lake, orchestration, copy, pipeline, external
      ], "Count pools only when usage is per pool. The vCore-hour total already includes each node and core."),
    // https://learn.microsoft.com/en-us/fabric/enterprise/pause-resume
    // https://learn.microsoft.com/en-us/fabric/enterprise/capacity-overage-overview
    // https://learn.microsoft.com/en-us/fabric/enterprise/azure-billing
    // https://learn.microsoft.com/en-us/fabric/enterprise/licenses
    "Microsoft Fabric": guide("microsoft-fabric",
      "Use active hours for each F size. The lookup multiplies the base Compute Pool rate by the capacity units once. Exclude workload breakdowns from the base charge. Check pause settlements, storage and Power BI licenses separately.", [
        meter("OneLake storage", "GB-month",
          "Count billable hot storage once across workspaces. Check mirroring allowances, other tiers and retained data on OneLake.", "OneLake"),
        meter("Capacity overage", "CU-hour of capacity overage",
          "Only when enabled, use excess CU-hours billed on the overage meter at its own rate. Exclude base capacity and pause settlements."),
        meter("Autoscale Spark compute", "CU-hour of autoscale Spark",
          "Include separately metered Spark autoscale CU-hours only when enabled. Exclude Spark already running on base capacity."),
        meter("Fabric SQL data", "GB-month of SQL storage",
          "Use the separate Fabric SQL storage meter if present. Exclude any duplicated OneLake storage."),
        meter("Fabric SQL backups", "GB-month of SQL backup",
          "Use separately billed Fabric SQL backup GB-months. Keep database data and backup storage distinct."),
        meter("Power BI Pro licenses","user-month",
          "Check publishers separately. Below F64, verify each viewer’s eligible Power BI license. On F64 and larger, free users with the workspace Viewer role can view content. Count only additional paid seats.", "Power BI Pro")
      ], "Count capacities of the same F size. Multiple workspaces and users can share a single capacity."),
    // https://learn.microsoft.com/en-us/azure/data-explorer/pricing-calculator
    "Data Explorer": guide("data-explorer",
      "Use production markup per engine vCore-hour only. Exclude data management cores from markup. Use VM-only rates for infrastructure to avoid repeating markup in a combined instance price.", [
        meter("Engine and data management VMs", "hour",
          "Sum Linux VM hours by role, size and billed minutes. Use each role’s own VM rate, excluding the engine markup.", "Virtual Machines"),
        meter("Persistent storage", "GB-month",
          "Use retained compressed GB at Standard LRS or ZRS rates. Exclude VM-local hot cache and review storage transactions.", "Blob Storage"),
        balancing, transfer
      ], "Count clusters only if each has the stated engine vCore-hours. Skip development clusters for markup."),
    "Stream Analytics": guide("stream-analytics",
      "For Standard V2 sum the maximum SUs selected each billed hour, including fractional units. Apply monthly tiers across the relevant billing group. Check input and output services separately.", [
        meter("Event Hubs input", "throughput unit-hour",
          "For a Standard namespace use billed throughput units across hours once. Check ingress events and shared capacity.", "Event Hubs"),
        blobs, transfer
      ], "Count jobs for Standard V2 or clusters for Dedicated V2. Apply monthly bands once per billing group."),
    "Microsoft Purview": guide("https://learn.microsoft.com/en-us/purview/data-governance-billing",
      "Price unique governed assets per day in Unified Catalog. Count each linked asset once regardless of governance concepts. Exclude ungoverned scans. Other Purview products need separate quotes.", [
        meter("Data quality and health management", "DGPU",
          "Sum data governance processing units per run at each Basic, Standard or Advanced performance level. Price levels separately.")
      ], "Count accounts only for per-account usage. Deduplicate governed assets within each billing day."),
    "Power BI Pro": guide("https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi/pricing",
      "Annual Pro subscription only. Use the monthly equivalent per paid user. Exclude bundled rights such as Microsoft 365 E5 or Office 365 E5. Shared reports add no seat charge for users already licensed. Price Fabric capacity separately.", []),
    "Power BI Embedded": guide("power-bi-embedded",
      "Use the A1 hourly node price with runtime measured in seconds. Count shared nodes once. Check publisher rights and any source system costs. External app viewers do not each need Pro.", [
        pro
      ], "Count provisioned nodes. Reports and viewers can share a node."),
    // https://learn.microsoft.com/en-us/azure/data-share/concepts-pricing
    "Data Share": guide("data-share",
      "Existing accounts only during retirement. Providers pay for each dataset copied plus execution. Exclude in-place shares. Include destination storage only for receiving accounts in this plan.", [
        meter("Snapshot execution", "vCore-hour",
          "For each dataset snapshot multiply its assigned vCores by elapsed time rounded up to minutes, then convert to hours."),
        lake, transfer
      ], "Count shares only when usage is per share. Include every dataset copied on each run."),
    "HDInsight": guide("hdinsight",
      "Use the full Spark worker node-hour price for billed minutes throughout deployment, including idle time. Exclude duplicate VM rows. Check separately licensed add-ons and persistent storage.", [
        meter("Spark head nodes", "head node-hour",
          "Use two head nodes per Spark cluster at the selected head size. Exclude any nodes already in the base row."),
        meter("Spark coordination nodes", "ZooKeeper node-hour",
          "Check all three ZooKeeper nodes per Spark cluster. Exclude free A1 nodes and use the actual billed size otherwise."),
        lake, disks, transfer
      ])
  };

  globalThis.ChargesData = Object.freeze(catalog);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.ChargesData;
})();
