// Each entry describes one meter. Companion charges need their own rows and rates.
(() => {
  "use strict";

  const pricing = path => "https://azure.microsoft.com/en-us/pricing/details/" + path + "/";
  const gb = [["100 GB all month", 100], ["500 GB all month", 500], ["2,000 GB all month", 2000]];
  const gib = [["1 TiB all month", 1024], ["4 TiB all month", 4096]];
  const synapse = pricing("synapse-analytics");
  const fabric = pricing("microsoft-fabric");

  globalThis.DataCatalog = Object.freeze([
    {
      name: "PostgreSQL Flexible Server", category: "Databases", unit: "server-hour", sku: "Burstable B2ats v2",
      quantity: "Servers", usage: "Hours per server",
      hint: "Group servers by compute size. Subtract stopped intervals from the monthly deployment hours for each server.",
      check: "Use the rate for the whole server size. Add provisioned storage, excess backup storage and read replicas.",
      aliases: ["PostgreSQL", "Postgres", "Azure Database for PostgreSQL", "Azure Database for PostgreSQL Flexible Server", "Microsoft.DBforPostgreSQL/flexibleServers"],
      url: pricing("postgresql/flexible-server")
    },
    {
      name: "MySQL Flexible Server", category: "Databases", unit: "server-hour", sku: "Burstable B1ms",
      quantity: "Servers", usage: "Hours per server",
      hint: "Check server start and stop events. Add up the time each server ran at the selected size, including idle hours.",
      check: "Include provisioned storage during stops. Check backup, I/O and replica charges separately.",
      aliases: ["MySQL", "Azure Database for MySQL", "Azure Database for MySQL Flexible Server", "Microsoft.DBforMySQL/flexibleServers"],
      url: pricing("mysql/flexible-server")
    },
    {
      name: "SQL Managed Instance", category: "Databases", unit: "instance-hour", sku: "General Purpose, 8 vCores",
      quantity: "Managed instances", usage: "Hours per instance",
      hint: "Count instances of the same hardware series and vCore size. Use the billable compute hours for each instance.",
      check: "Match the whole instance rate to your SQL license benefit. Check data storage, backup retention and failover instances.",
      aliases: ["SQL MI", "Managed Instance for SQL", "Microsoft.Sql/managedInstances"],
      url: pricing("azure-sql-managed-instance/single")
    },
    {
      name: "SQL Elastic Pool", category: "Databases", unit: "pool-hour", sku: "Standard, 100 eDTUs",
      quantity: "Elastic pools", usage: "Hours per pool",
      hint: "Use the pool configuration history to count hours at each eDTU level. Count a shared pool once across its databases.",
      check: "Exclude pooled databases from standalone compute rows. Check storage beyond the pool allowance.",
      aliases: ["SQL Database Elastic Pool", "Azure SQL Database Elastic Pool", "SQL Elastic Pools", "Microsoft.Sql/servers/elasticPools"],
      url: pricing("azure-sql-database/elastic")
    },
    {
      name: "Managed Redis", category: "Databases", unit: "cache-hour", sku: "Balanced B3, high availability",
      quantity: "Caches", usage: "Hours per cache",
      hint: "Divide billed minutes from creation to deletion by 60. Split time by cache size, availability mode and region.",
      check: "Use a cache rate that includes the selected node count. Price each geo-replicated cache in its own region.",
      aliases: ["Azure Managed Redis", "AMR"],
      url: pricing("managed-redis")
    },
    {
      name: "Cache for Redis", category: "Databases", unit: "cache-hour", sku: "Standard C1",
      quantity: "Caches", usage: "Hours per cache",
      hint: "For existing caches, use the provisioning and retirement dates to count hours at the current tier through cutover.",
      check: "Check the retirement schedule for your tier. Add a Managed Redis row for any overlap during migration.",
      aliases: ["Azure Cache for Redis", "Azure Redis Cache", "Microsoft.Cache/redis"],
      url: pricing("cache")
    },
    {
      name: "Managed Instance for Apache Cassandra", category: "Databases", unit: "node-hour", sku: "D2s v4",
      quantity: "Cassandra nodes", usage: "Hours per node",
      hint: "Read each data center’s node count and VM size. Give nodes added during the month a separate row for their shorter runtime.",
      check: "Include all data centers. Add attached disks and inter-region traffic separately.",
      aliases: ["Managed Cassandra", "Apache Cassandra", "Microsoft.DocumentDB/cassandraClusters"],
      url: pricing("managed-instance-apache-cassandra")
    },
    {
      name: "DocumentDB", category: "Databases", unit: "node-hour", sku: "M30",
      quantity: "Database nodes", usage: "Hours per node",
      hint: "Use the hours each node ran at its tier. Count one node per shard and add one standby for each shard with HA. Separate regional replicas.",
      check: "Match the fixed PAYG tier. Check development tier limits and charge provisioned storage per billed node. Quote autoscaling separately.",
      aliases: ["Azure DocumentDB", "Cosmos DB for MongoDB vCore", "Microsoft.DocumentDB/mongoClusters"],
      url: pricing("documentdb")
    },

    {
      name: "Azure Files", category: "Storage", unit: "GiB-month", sku: "Provisioned v2, SSD LRS",
      quantity: "File shares", usage: "Average provisioned GiB per share",
      hint: "Sum provisioned GiB-hours per share. For a quote based on a 730-hour month, divide by 730 to get GiB-months.",
      check: "Use the provisioned v2 storage rate. Add provisioned IOPS, throughput and any excess snapshot storage.",
      aliases: ["Azure File Storage", "File Share", "Azure File Shares", "Microsoft.Storage/storageAccounts/fileServices/shares"],
      url: pricing("storage/files"), examples: gib
    },
    {
      name: "File Sync", category: "Storage", unit: "server-month", sku: "Registered server",
      quantity: "Registered servers", usage: "Months per server",
      hint: "Count distinct registered servers in each Storage Sync Service. Check registration dates for partial months.",
      check: "Apply the included server once per Storage Sync Service. Add Azure Files storage, file operations and outbound traffic.",
      aliases: ["Azure File Sync", "Microsoft.StorageSync/storageSyncServices/registeredServers"],
      url: pricing("storage/files")
    },
    {
      name: "Queue Storage", category: "Storage", unit: "10K operations", sku: "General Purpose v2, Class 1",
      quantity: "Queue services", usage: "Groups of 10,000 operations per service",
      hint: "Filter transaction metrics by API. Add Class 1 calls such as PutMessage and DeleteMessage, then divide by 10,000.",
      check: "Separate Class 2 reads, including polling requests. Add stored message data and outbound transfer.",
      aliases: ["Storage Queues", "Azure Queues", "Microsoft.Storage/storageAccounts/queueServices"],
      url: pricing("storage/queues"), examples: [["50,000 calls", 5], ["2 million calls", 200]]
    },
    {
      name: "Table Storage", category: "Storage", unit: "GB-month", sku: "General Purpose v2, LRS",
      quantity: "Storage accounts", usage: "Average table GB per account",
      hint: "Average the daily table capacity readings for each account. Convert bytes to GB using the units in your price sheet.",
      check: "Add transactions and transfer separately. Check that the tables use Azure Storage instead of the Cosmos DB Table API.",
      aliases: ["Azure Tables", "Storage Tables", "Microsoft.Storage/storageAccounts/tableServices"],
      url: pricing("storage/tables"), examples: gb
    },
    {
      name: "NetApp Files", category: "Storage", unit: "GiB-month", sku: "Standard capacity pool",
      quantity: "Capacity pools", usage: "Average provisioned GiB per pool",
      hint: "Multiply provisioned TiB by 1,024. The 730 h option uses exactly 730 hours. For changing capacity or actual hours choose GiB-hour. Deduct separately billed cool capacity.",
      check: "Count provisioned capacity once per pool across all volumes. Check backup, replication and cool access charges.",
      aliases: ["ANF", "Azure NetApp Files", "Microsoft.NetApp/netAppAccounts/capacityPools"],
      url: pricing("netapp"), examples: gib
    },
    {
      name: "Disk Snapshots", category: "Storage", unit: "GB-month", sku: "Incremental snapshot, Standard LRS",
      quantity: "Source disks", usage: "Average snapshot GB per source disk",
      hint: "Sum the billed snapshot sizes retained each day for one disk. Average those daily totals over the whole month.",
      check: "Include the initial used blocks and subsequent changes. Keep the provisioned source disk on its own row.",
      aliases: ["Disk Snapshot", "Managed Disk Snapshots", "Incremental Snapshots", "Microsoft.Compute/snapshots"],
      url: pricing("managed-disks"), examples: gb
    },
    {
      name: "Data Lake Storage", category: "Storage", unit: "GB-month", sku: "Gen2 Hot LRS",
      quantity: "Lake accounts", usage: "Average GB per account",
      hint: "Average daily capacity by tier in each hierarchical namespace account. Divide bytes by 1,073,741,824 for the billed GB.",
      check: "Exclude these bytes from Blob Storage totals. Check read, write, directory and retrieval charges by tier.",
      aliases: ["ADLS", "ADLS Gen2", "Data Lake Storage Gen2", "Azure Data Lake Storage Gen2"],
      url: pricing("storage/data-lake"), examples: gb
    },
    {
      name: "Elastic SAN", category: "Storage", unit: "GiB-month", sku: "Premium base unit, LRS",
      quantity: "Storage area networks", usage: "Average base GiB per SAN",
      hint: "Read the provisioned base TiB for each SAN. Multiply by 1,024 and adjust for the portion of the month provisioned.",
      check: "Use a separate rate for capacity-only units. Count the SAN once across all volumes.",
      aliases: ["Azure Elastic SAN", "Microsoft.ElasticSan/elasticSans"],
      url: pricing("elastic-san"), examples: gib
    },
    {
      name: "OneLake", category: "Storage", unit: "GB-month", sku: "Hot storage",
      quantity: "Fabric workspaces", usage: "Average stored GB per workspace",
      hint: "Use the storage report to average daily hot storage for each workspace. Use one row with quantity one for a tenant total.",
      check: "Check separate rates for other storage tiers and redundancy. Track Fabric compute capacity on another row.",
      aliases: ["Fabric OneLake", "Microsoft Fabric OneLake", "OneLake Storage"],
      url: fabric, examples: gb
    },

    {
      name: "Data Factory", category: "Analytics", unit: "1K orchestration runs", sku: "Azure integration runtime",
      quantity: "Factories", usage: "Thousands of runs per factory",
      hint: "Count activity runs, trigger executions and debug runs in monitoring history. Divide the month’s total by 1,000.",
      check: "Add activity execution, data movement and mapping data flows separately. Match each runtime to its own price.",
      aliases: ["ADF", "Data Factory v2", "Microsoft.DataFactory/factories"],
      url: pricing("data-factory/data-pipeline"), examples: [["500 runs", 0.5], ["400 runs × 30 days", 12]]
    },
    {
      name: "Databricks", category: "Analytics", unit: "DBU", sku: "Premium, classic Jobs Compute",
      quantity: "Databricks workspaces", usage: "DBUs per workspace",
      hint: "Filter the billing usage table to the chosen workload and workspace. Sum the monthly Databricks units (DBUs).",
      check: "For classic clusters, include the driver and worker VMs, disks and networking. Check serverless rates separately.",
      aliases: ["Azure Databricks", "Databricks Workspace", "Microsoft.Databricks/workspaces"],
      url: pricing("databricks"), examples: [["10 DBUs × 22 days", 220], ["50 DBUs × 30 days", 1500]]
    },
    {
      name: "Synapse Analytics", category: "Analytics", unit: "TB processed", sku: "Serverless SQL pool",
      quantity: "Synapse workspaces", usage: "TB processed per workspace",
      hint: "Read the monthly data processed metric for serverless SQL queries. Repeated scans of the same files each count.",
      check: "Check minimum data processed per query. Add storage, pipelines, Spark and dedicated pool compute on separate rows.",
      aliases: ["Synapse", "Synapse Serverless SQL", "Serverless SQL Pool", "Microsoft.Synapse/workspaces"],
      url: synapse, examples: [["0.5 TB × 20 days", 10], ["2 TB × 30 days", 60]]
    },
    {
      name: "Synapse Dedicated SQL Pool", category: "Analytics", unit: "pool-hour", sku: "DW100c",
      quantity: "Dedicated pools", usage: "Hours per pool",
      hint: "Use pause, resume and scale events to total the hours each pool spent online at this performance level.",
      check: "Use the hourly price for the entire performance level. Include storage during pauses and check backup charges.",
      aliases: ["Dedicated SQL Pool", "SQL Data Warehouse", "Microsoft.Synapse/workspaces/sqlPools"],
      url: synapse
    },
    {
      name: "Synapse Spark Pool", category: "Analytics", unit: "vCore-hour", sku: "Memory optimized",
      quantity: "Spark pools", usage: "vCore-hours per pool",
      hint: "Multiply active vCores by hours at each scaling level. Sum those intervals for the pool, including idle time before auto-pause.",
      check: "Include driver and worker cores. Add lake storage and any separate pipeline runs.",
      aliases: ["Synapse Apache Spark", "Microsoft.Synapse/workspaces/bigDataPools"],
      url: synapse, examples: [["12 vCores × 20 hours", 240], ["24 vCores × 100 hours", 2400]]
    },
    {
      name: "Microsoft Fabric", category: "Analytics", unit: "capacity-hour", sku: "F2, pay as you go",
      quantity: "Fabric capacities", usage: "Hours per capacity",
      hint: "Count active hours from pause, resume and resize history. Split F sizes. Count a shared capacity once, even across multiple workspaces.",
      check: "Enter active hours per capacity. Each F-size rate already covers its capacity units. Check pause settlements, OneLake storage and Power BI licenses separately.",
      aliases: ["Fabric", "Fabric Capacity", "Microsoft.Fabric/capacities"],
      url: fabric
    },
    {
      name: "Data Explorer", category: "Analytics", unit: "vCore-hour", sku: "Production engine markup",
      quantity: "Data Explorer clusters", usage: "Engine vCore-hours per cluster",
      hint: "Multiply engine node count by vCores per node and running hours. Sum each interval between scaling changes.",
      check: "This row covers the production markup only. Add engine and data management VMs, storage and network charges.",
      aliases: ["ADX", "Kusto", "Microsoft.Kusto/clusters"],
      url: pricing("data-explorer"), examples: [["8 cores × 100 hours", 800], ["16 cores × 730 hours", 11680]]
    },
    {
      name: "Stream Analytics", category: "Analytics", unit: "SU-hour", sku: "Standard V2",
      quantity: "Streaming jobs", usage: "Streaming unit-hours per job",
      hint: "Use the highest number of streaming units assigned to the job in each billed hour. Add those hourly amounts across the month.",
      check: "Check the V2 usage bands. Price the input stream and output destinations separately.",
      aliases: ["Stream Analytics Job", "Microsoft.StreamAnalytics/streamingjobs"],
      url: pricing("stream-analytics"), examples: [["⅓ SU × 90 hours", 30], ["2 SUs × 730 hours", 1460]]
    },
    {
      name: "Microsoft Purview", category: "Analytics", unit: "governed asset-day", sku: "Unified Catalog",
      quantity: "Purview accounts", usage: "Governed asset-days per account",
      hint: "Count unique governed assets each day in Unified Catalog. Add the daily counts for the month, deduplicating within each day.",
      check: "Use governed assets only. Check data quality processing and other data governance charges separately.",
      aliases: ["Purview", "Azure Purview", "Purview Unified Catalog", "Microsoft.Purview/accounts"],
      url: "https://learn.microsoft.com/en-us/purview/data-governance-billing",
      examples: [["100 assets × 30 days", 3000], ["500 assets × 30 days", 15000]]
    },
    {
      name: "Event Hubs", category: "Analytics", unit: "throughput unit-hour", sku: "Standard",
      quantity: "Event Hubs namespaces", usage: "Throughput unit-hours per namespace",
      hint: "Find the peak allocated throughput units in each hour, including auto-inflate changes. Sum those hourly values across the month.",
      check: "All hubs share the namespace capacity. Add ingress events, Capture and destination storage when applicable.",
      aliases: ["Event Hub", "Event Hubs Namespace", "Microsoft.EventHub/namespaces"],
      url: pricing("event-hubs"), examples: [["1 unit × 730 hours", 730], ["4 units × 730 hours", 2920]]
    },
    {
      name: "Power BI Pro", category: "Analytics", unit: "user-month", sku: "Pro, annual commitment",
      quantity: "Tenants", usage: "Paid user-months per tenant",
      hint: "Count paid Pro seats in each tenant’s license inventory. Use the monthly equivalent of the annual commitment for each seat.",
      check: "Exclude licenses included in existing subscriptions. Separate Premium Per User licenses and shared capacity.",
      aliases: ["Power BI", "Microsoft Power BI Pro"],
      url: "https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi/pricing",
      examples: [["One paid seat", 1], ["Ten paid seats", 10]]
    },
    {
      name: "Power BI Embedded", category: "Analytics", unit: "node-hour", sku: "A1",
      quantity: "Embedded nodes", usage: "Hours per node",
      hint: "Use the capacity activity log to total hours between resume and pause events. Split node size changes into separate rows.",
      check: "Shared reports use the same node. Check publishing licenses and any charges for the underlying data source.",
      aliases: ["Power BI Embedded Capacity", "Microsoft.PowerBIDedicated/capacities"],
      url: pricing("power-bi-embedded")
    },
    {
      name: "Data Share", category: "Analytics", unit: "dataset-snapshot", sku: "Snapshot sharing",
      quantity: "Snapshot shares", usage: "Dataset snapshots per share",
      hint: "Count datasets copied in each scheduled and manual snapshot run. Add those counts for the month per share.",
      check: "Exclude in-place shares. Add snapshot execution vCore-hours and check destination storage and transfer charges.",
      aliases: ["Azure Data Share", "Microsoft.DataShare/accounts/shares"],
      url: pricing("data-share"), examples: [["2 datasets × 30 runs", 60], ["10 datasets × 4 runs", 40]]
    },
    {
      name: "HDInsight", category: "Analytics", unit: "node-hour", sku: "Spark worker node",
      quantity: "Cluster nodes", usage: "Hours per node",
      hint: "Read node counts by role and size in the cluster configuration. Use the deployed hours of each node, including idle time.",
      check: "Include head and coordination nodes on their own rows. Check attached disks, data storage and add-ons.",
      aliases: ["HDInsight Cluster", "Microsoft.HDInsight/clusters"],
      url: pricing("hdinsight")
    }
  ]);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.DataCatalog;
})();
