// Primary consumption identifiers observed in East US. Recheck availability,
// dimensions and effective dates in the requested region on every lookup.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";

  const rules = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, multiplier = 1) {
    const rule = { service, sku, unit, apiService, product, apiSku, meter, apiUnit };
    if (multiplier !== 1) rule.multiplier = multiplier;
    rules.push(Object.freeze(rule));
  }

  const postgres = "PostgreSQL Flexible Server";
  const mysql = "MySQL Flexible Server";
  const pgApi = "Azure Database for PostgreSQL";
  const myApi = "Azure Database for MySQL";

  // The quote is per server-hour in the plan. Scale only explicit one-vCore
  // offers, using the listed size of the server. Do not use the same rule
  // for products returning several different size-specific vCore meters.
  function series(service, tier, shape, sizes, product, meter = "1 vCore") {
    const api = service === postgres ? pgApi : myApi;
    for (const cores of sizes) {
      const sku = tier + " " + shape.replace("*", cores);
      add(service, sku, "server-hour", api, api + " " + product, "1 vCore", meter, "1 Hour", cores);
    }
  }
  const to64 = [2, 4, 8, 16, 32, 48, 64];
  const to96 = [...to64, 96];
  const to128 = [...to96, 128];
  const general = "General Purpose", memory = "Memory Optimized", confidential = "Confidential Compute";

  // https://azure.microsoft.com/en-us/pricing/details/postgresql/flexible-server/
  // https://azure.microsoft.com/en-us/pricing/details/mysql/flexible-server/
  // B1ms is a single core and uses a size-specific meter in both products.
  for (const [service, api] of [[postgres, pgApi], [mysql, myApi]]) {
    add(service, "Burstable B1ms", "server-hour", api,
      api + " Flexible Server Burstable BS Series Compute", "B1MS", "B1MS", "1 Hour");
    series(service, general, "D*ds v6", to96, "Flexible Server General Purpose Ddsv6 Series Compute");
    series(service, memory, "E*ds v6", to96, "Flexible Server Memory Optimized Edsv6 Series Compute");
    series(service, memory, "E*ads v6", to96, "Flexible Server Memory Optimized Eadsv6 Series Compute");
  }

  // https://learn.microsoft.com/en-us/azure/postgresql/compute-storage/concepts-storage-premium-ssd-v2
  // Only the native GB-month backup reading can use this retail offer.
  add(postgres, "Excess backup storage (LRS)", "GB-month of backup", pgApi,
    pgApi+" Flexible Server Backup Storage", "Backup Storage LRS", "Backup Storage LRS Data Stored", "1 GB/Month");
  // The other storage meters use GB. Never apply their prices to data
  // capacity or historical backup quantities recorded in GiB.
  series(postgres, "Burstable", "B*ats v2", [2], "Flexible Server Burstable Batsv2");
  series(postgres, "Burstable", "B*afs v2", [2], "Flexible Server Burstable Bafsv2");
  series(postgres, "Burstable", "B*als v2", [2], "Flexible Server Burstable Balsv2");
  series(postgres, "Burstable", "B*as v2", [2, 4, 8], "Flexible Server Burstable Basv2");
  series(postgres, general, "D*s v3", to64, "Flexible Server General Purpose Dsv3 Series Compute", "vCore");
  series(postgres, general, "D*ds v4", to64, "Flexible Server General Purpose Ddsv4 Series Compute", "vCore");
  series(postgres, general, "D*as v5", to96, "Flex Serv General Purpose Dasv5 Ser Comp");
  series(postgres, general, "D*s v5", to96, "Flex Serv General Purpose Dsv5 Ser Comp");
  series(postgres, general, "D*s v6", to128, "Flexible Server General Purpose Dsv6 Series Compute");
  series(postgres, general, "D*ds v6", [128], "Flexible Server General Purpose Ddsv6 Series Compute");
  series(postgres, general, "D*ads v6", to96, "Flexible Server General Purpose Dadsv6 Series Compute");
  series(postgres, memory, "E*as v5", [...to96, 20], "Flex Serv Memory Opt Easv5 Ser Comp");
  series(postgres, memory, "E*s v6", to128, "Flexible Server Memory Optimized Esv6 Series Compute");
  series(postgres, memory, "E*ds v6", [20, 128], "Flexible Server Memory Optimized Edsv6 Series Compute");
  series(postgres, confidential, "DC*ads v6", to96, "Flexible Server Confidential Compute DCadsv6 Series Compute");
  series(postgres, confidential, "DC*es v6", to96, "Flexible Server Confidential Compute DCesv6 Series Compute");
  series(postgres, confidential, "EC*ads v6", to96, "Flexible Server Confidential Compute ECadsv6 Series Compute");
  series(postgres, confidential, "EC*es v6", to64, "Flexible Server Confidential Compute ECesv6 Series Compute");
  add(postgres, "Premium SSD v2 storage", "GiB-month of data", pgApi,
    pgApi + " Flex Server Storage", "Premium SSD v2 Storage", "Premium SSD v2 Storage Data Stored", "1 GiB/Month");

  // Exclude the MySQL Dadsv6 product with overlapping "vCore" and
  // "1 vCore" identifiers, and the size-specific Edsv5 compute family.
  series(mysql, general, "D*ads v5", to96, "Flexible Server General Purpose Dadsv5 Series Compute");
  series(mysql, general, "D*ds v5", to96, "Flexible Server General Purpose Ddsv5 Series Compute");
  series(mysql, memory, "E*ads v5", to96, "Flexible Server Memory Optimized Eadsv5 Series Compute");
  for (const sku of ["Storage", "Storage ZRS", "PMD LRS"]) {
    add(mysql, sku, "GB-month of data", myApi, myApi + " Flexible Server Storage", sku, sku + " Data Stored", "1 GB/Month");
  }
  for (const sku of ["Backup Storage LRS", "Backup Storage ZRS"]) {
    add(mysql, sku, "GB-month of backup", myApi, myApi + " Flexible Server Backup Storage", sku, sku + " Data Stored", "1 GB/Month");
  }

  // https://azure.microsoft.com/en-us/pricing/details/documentdb/
  // https://learn.microsoft.com/en-us/azure/documentdb/pricing-explained
  // The fixed node-hour equivalents below match the PAYG table for each
  // listed public region. See check_documentdb_prices.py. Other vCore
  // roles can have similar names and rates. Restrict the API product and
  // ARM SKU as well as the plan's tier. No M300, autoscale or reservations.
  const dbRegions=Object.freeze(["austriaeast","saudiarabiaeast","southeastasia3"]);
  const dbProduct="DZH318Z0J95H";
  for (const [sku,apiSku,armSkuName,cores] of [
    ["M10","B1MS","B1MS"],["M20","Burstable 2 vCore","2 vCore - burstable"],["M25","B2MS","B2MS"],
    ...[["M30",2],["M40",4],["M50",8],["M60",16],["M80",32],["M200",64]].map(
      ([tier,n])=>[tier,"Coordinator Node 1 vCore","Azure_Cosmos_DB_for_MongoDB_Coordinator_Node_1vCore",n])
  ]) {
    rules.push(Object.freeze({
      service:"DocumentDB",sku,unit:"node-hour",apiService:"Azure Cosmos DB",product:"Azure DocumentDB",
      apiSku,armSkuName,productId:dbProduct,meter:"vCore",apiUnit:"1 Hour",blockedRegions:dbRegions,
      ...(cores?{multiplier:cores}:{}),
      usageNote:(cores?"PAYG node price equivalent from "+cores+" vCores. Count each billed shard and its HA standby once.":
        "PAYG burstable dev/test node. One shard per cluster without high availability.")+
        " Verify the published "+sku+" node price. Enter node-hours, not core-hours. Add storage separately."
    }));
  }
  // General Purpose Storage is provisioned GiB. Match its exact API
  // label, including the GB spelling, only for this product.
  rules.push(Object.freeze({
    service:"DocumentDB", sku:"General Purpose Storage", unit:"GiB-month of data",
    apiService:"Azure Cosmos DB", product:"Azure DocumentDB", apiSku:"General Purpose Storage",
    meter:"General Purpose Storage Data Stored", apiUnit:"1 GB/Month",blockedRegions:dbRegions,
    usageNote:"Enter provisioned GiB-months per billed shard. Include charged standbys and count each replica in its own region."
  }));

  // https://azure.microsoft.com/en-us/pricing/details/cosmos-db/
  // https://learn.microsoft.com/en-us/azure/cosmos-db/understand-your-bill
  // Serverless uses a different unit and replaces provisioned throughput.
  // Free tier and autoscale entry prices cannot price provisioned RU/s.
  // A Global primary is usable only with its exact regional copy.
  for (const [sku,apiSku,meter,storage] of [
    ["Manual throughput, single write region","RUs","100 RU/s"],
    ["Manual throughput, multiple write regions","mRUs","100 Multi-master RU/s"],
    ["Transactional storage","RUs","Data Stored",true]
  ]) rules.push(Object.freeze({
    service:"Cosmos DB", sku, unit:storage?"GB-month of data":"100 RU/s-hour",
    apiService:"Azure Cosmos DB", product:"Azure Cosmos DB", apiSku, meter,
    apiUnit:storage?"1 GB/Month":"1/Hour", regionalPair:true,
    usageNote:storage?
      "Use billed GB-months for transactional data and indexes in this region. Check analytical storage and backup separately.":
      "Count the highest provisioned RU/s each hour in blocks of 100. Price each region once using the account’s write mode. Exclude autoscale. Check free tier separately."
  }));
  add("Cosmos DB", "Serverless", "million RUs", "Azure Cosmos DB",
    "Azure Cosmos DB serverless", "RUs", "1M RUs", "1M");
  add("Cosmos DB", "Analytical store", "GB-month of analytical data", "Azure Cosmos DB",
    "Azure Cosmos DB Analytics Storage", "Standard", "Standard Data Stored", "1 GB/Month");

  // https://azure.microsoft.com/en-us/pricing/details/azure-sql-database/single/
  // https://azure.microsoft.com/en-us/pricing/details/azure-sql-database/elastic/
  // https://azure.microsoft.com/en-us/pricing/details/azure-sql-managed-instance/single/
  // https://learn.microsoft.com/en-us/azure/azure-sql/managed-instance/resource-limits
  // https://learn.microsoft.com/en-us/azure/azure-sql/database/cost-management
  // Provisioned Gen5 compute excludes SQL Server licenses. These choices
  // require separate license coverage, storage and excess backup checks.
  // The General Purpose entries below use standard local redundancy.
  const databaseSizes = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 32, 40, 80, 128];
  const instanceSizes = [4, 8, 16, 24, 32, 40, 64, 80];
  for (const [service, unit] of [
    ["SQL Database", "database-hour"], ["SQL Elastic Pool", "pool-hour"], ["SQL Managed Instance", "instance-hour"]
  ]) {
    const managed = service === "SQL Managed Instance";
    const api = managed ? service : "SQL Database";
    const prefix = managed ? api : api + " Single/Elastic Pool";
    for (const tier of [general, "Business Critical"]) {
      const product = prefix + " " + tier;
      for (const cores of managed ? instanceSizes : databaseSizes) {
        // The elastic pool pricing table begins at four BC vCores.
        if (service === "SQL Elastic Pool" && tier === "Business Critical" && cores === 2) continue;
        add(service, `${tier} Gen5, ${cores} vCores, compute only`, unit,
          api, product + " - Compute Gen5", "1 vCore", "vCore", "1 Hour", cores);
      }
      add(service, tier + " billable storage", "GB-month of data", api,
        product + " - Storage", tier, tier + " Data Stored", "1 GB/Month");
      // https://learn.microsoft.com/en-us/answers/questions/1304200/azure-retail-prices-api-azure-sql-database
      // Licenses use the Global billing location and one licensed core.
      // Count billable core-hours after confirming existing entitlements.
      rules.push(Object.freeze({
        service, sku: tier + " SQL Server license", unit: "licensed vCore-hour", apiService: api,
        product: product + " - SQL License", apiSku: "vCore", meter: "vCore", apiUnit: "1 Hour", global: true
      }));
    }
    // Only excess point-in-time restore storage belongs on this guide.
    // Long-term retention and Hyperscale use different products.
    for (const copy of ["LRS", "ZRS", "RA-GRS", "RA-GZRS"]) {
      add(service, "PITR backup " + copy, "GB-month of backup", api,
        prefix + " PITR Backup Storage", "Backup " + copy, copy + " Data Stored", "1 GB/Month");
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/cache/
  // https://azure.microsoft.com/en-us/pricing/details/managed-redis/
  // Standard prices cover its primary and secondary together. Premium
  // multi-replica/shard pricing needs a different scope and quote.
  for (const sku of ["C0", "C1", "C2", "C3", "C4", "C5", "C6"]) {
    add("Cache for Redis", "Standard " + sku, "cache-hour", "Redis Cache",
      "Azure Redis Cache Standard", sku, sku + " Cache Instance", "1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/managed-redis/
  // https://learn.microsoft.com/en-us/azure/redis/planning-faq
  // Both PAYG choices use the single Cache Instance meter. Check the
  // complete two-node price against the published HA column independently
  // with check_managed_redis.py --live. Omit API-only sizes such as X1.
  for (const [tier,letter,sizes] of [
    ["Balanced","B",[0,1,3,5,10,20,50,100,150,250,350,500,700,1000]],
    ["Memory Optimized","M",[10,20,50,100,150,250,350,500,700,1000,1500,2000]],
    ["Compute Optimized","X",[3,5,10,20,50,100,150,250,350,500,700]],
    ["Flash Optimized","A",[250,500,700,1000,1500,2000,4500]]
  ]) {
    for (const size of sizes) for (const ha of [true,false]) {
      const apiSku=letter+size;
      const availability=ha?"high availability":"non-HA";
      const preview=letter==="A" || size>=350;
      rules.push(Object.freeze({
        service:"Managed Redis",sku:tier+" "+apiSku+", "+availability,unit:"cache-hour",
        apiService:"Redis Cache",product:"Azure Managed Redis - "+tier,apiSku,
        meter:apiSku+" Cache Instance",apiUnit:"1 Hour",...(ha?{multiplier:2}:{}),
        usageNote:(ha?"Two-node PAYG price per cache. ":"One-node PAYG price for development or testing. ")+
          "Count each cache once. Divide billed minutes by 60. Separate regions and changes of size or availability."+
          (preview?" Check preview eligibility and regional access.":"")
      }));
    }
  }

  globalThis.RetailDatabases = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailDatabases;
})();
