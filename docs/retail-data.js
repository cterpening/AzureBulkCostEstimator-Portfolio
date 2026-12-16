// East US primary meter identifiers checked against the Azure Retail Prices API.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
// Regional availability must be checked again for each estimate. No prices here.
(() => {
  "use strict";
  const selectors = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, options={}) {
    selectors.push(Object.freeze({service, sku, unit, apiService, product, apiSku, meter, apiUnit,...options}));
  }
  function storage(service, sku, unit, product, apiSku, meter, apiUnit) {
    add(service, sku, unit, "Storage", product, apiSku, meter, apiUnit);
  }

  // https://azure.microsoft.com/en-us/pricing/details/managed-disks/
  // The disk-month is prorated by runtime. Shared mounts, burst and
  // transaction charges must never substitute for provisioned capacity.
  const solidState = [1, 2, 3, 4, 6, 10, 15, 20, 30, 40, 50, 60, 70, 80];
  for (const [product, prefix, sizes, redundancy] of [
    ["Premium SSD Managed Disks", "P", solidState, ["LRS", "ZRS"]],
    ["Standard SSD Managed Disks", "E", solidState, ["LRS", "ZRS"]],
    ["Standard HDD Managed Disks", "S", solidState.slice(3), ["LRS"]]
  ]) {
    for (const copy of redundancy) {
      for (const size of sizes) {
        const sku = `${prefix}${size} ${copy}`;
        storage("Managed Disks", sku, "disk-month", product, sku, `${sku} Disk`, "1/Month");
      }
      if (prefix !== "P") {
        const name = `Disk Transactions ${copy}`;
        storage("Managed Disks", `Standard ${prefix === "S" ? "HDD" : "SSD"} ${copy} transactions`,
          "10K transactions", product, name, `${name} Disk Operations`, "10K");
      }
    }
    // Require an explicit snapshot product. Incremental snapshots can
    // use standard storage even if the original disk was premium.
    for (const copy of ["LRS", "ZRS"]) {
      const meter = prefix === "E" ? `Snapshots ${copy} Snapshots` : `${copy} Snapshots`;
      storage("Disk Snapshots", `${product} snapshots ${copy}`, "GB-month",
        product, `Snapshots ${copy}`, meter, "1 GB/Month");
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/elastic-san/
  for (const copy of ["LRS", "ZRS"]) {
    const sku = `Premium ${copy}`;
    storage("Elastic SAN", `Premium capacity only, ${copy}`, "GiB-month of capacity-only storage",
      "Azure Elastic SAN", sku, `${sku} Provisioned Capacity Unit`, "1 GiB/Month");
    storage("Elastic SAN", `Premium base unit, ${copy}`, "GiB-month",
      "Azure Elastic SAN", sku, `${sku} Provisioned Base Unit`, "1 GiB/Month");
  }
  // https://azure.microsoft.com/en-us/pricing/details/storage/files/
  // Only charge servers beyond the included server per Storage Sync Service.
  storage("File Sync", "Additional registered server", "server-month",
    "File Sync", "Standard", "Standard Server", "1/Month");

  // https://azure.microsoft.com/en-us/pricing/details/storage/queues/
  // https://azure.microsoft.com/en-us/pricing/details/storage/tables/
  for (const copy of ["LRS", "GRS", "ZRS"]) {
    storage("Queue Storage", `GPv2 ${copy} Class 1`, "10K operations",
      "Queues v2", `Standard ${copy}`, `${copy} Class 1 Operations`, "10K");
    if (copy !== "GRS") {
      storage("Queue Storage", `GPv2 ${copy} Class 2`, "10K Class 2 operations",
        "Queues v2", `Standard ${copy}`, copy === "LRS" ? "Class 2 Operations" : "ZRS Class 2 Operations", "10K");
    }
  }
  for (const copy of ["ZRS", "GZRS", "RA-GZRS"]) {
    storage("Queue Storage", `GPv2 ${copy}`, "GB-month",
      "Queues v2", `Standard ${copy}`, `${copy} Data Stored`, "1 GB/Month");
  }

  // Service-scoped keys and account-scoped keys have different tables.
  // Never apply the flat transaction rate to an account-scoped key.
  // https://azure.microsoft.com/en-us/pricing/details/storage/tables/
  for (const encrypted of [false,true]) {
    for (const copy of ["LRS","GRS","RA-GRS","ZRS","GZRS","RA-GZRS"]) {
      const prefix=encrypted?"Account Encrypted ":"";
      const sku=(prefix||"Standard ")+copy;
      const data=(encrypted && copy.includes("GZRS")?prefix:"")+copy+" Data Stored";
      const info={productId:"DZH318Z0BNZ5"};
      const direct=encrypted || copy.includes("Z");
      // The account-key RA-GRS capacity price disagrees with Microsoft's
      // published table in both audited regions. Review that charge by quote.
      if (!(encrypted && copy==="RA-GRS")) add("Table Storage",sku,"GB-month","Storage","Tables",sku,data,"1 GB/Month",
        {...info,...(direct?{}:{regionalPair:true}),
          usageNote:"Check the encryption key scope. Use "+copy+" with a "+(encrypted?"storage account":"service")+" key. Exclude Cosmos DB for Table."});
      for (const op of ["Read","Scan","Write","Batch Write","List","Delete"]) {
        const write=op.endsWith("Write");
        // Neither redundancy table returns a named regional write
        // record for RA-GZRS. Avoid substituting a GZRS rate.
        if (write && copy==="RA-GZRS") continue;
        const regionSku=write && copy.includes("G")?copy.replace("RA-","")+" ":"";
        const meter=prefix+regionSku+op+" Operations";
        // Shared transactions require a secondary record for the chosen
        // redundancy, tied to the same dated primary by meter and price.
        const common=["Read","Scan","Delete"].includes(op) || (write && copy==="ZRS" && !encrypted);
        const shared=common && copy!=="LRS" || write && copy==="RA-GRS" && !encrypted;
        const paired=shared || !encrypted && op!=="List" && !regionSku.includes("GZRS");
        add("Table Storage",sku+" "+op.toLowerCase(),"10K transactions","Storage","Tables",sku,meter,"10K",{
          ...info,...(paired?{regionalPair:true}:{}),...(shared?{sharedSku:(prefix||"Standard ")+(write && copy==="RA-GRS"?"GRS":"LRS")}:{}),
          ...(encrypted && op==="Delete"?{freeMeter:true}:{}),
          usageNote:"Enter "+op.toLowerCase()+" transactions only in groups of 10,000. Match "+copy+" and the "+(encrypted?"storage account":"service")+" key scope. Split different operations and exclude duplicate totals."
        });
      }
    }
  }

  // https://learn.microsoft.com/en-us/azure/storage/common/storage-plan-manage-costs
  // https://azure.microsoft.com/en-us/pricing/details/storage/data-lake/
  // Keep flat-namespace GPv2 and Gen2 hierarchical accounts separate.
  // Omit tiered hot capacity. Do not conflate iterative and regular calls.
  const copies = ["LRS", "ZRS", "GRS", "GZRS", "RA-GRS", "RA-GZRS"];
  for (const lake of [false, true]) {
    const product = lake ? "Azure Data Lake Storage Gen2 Hierarchical Namespace" : "General Block Blob v2";
    const service = lake ? "Data Lake Storage" : "Blob Storage";
    for (const tier of ["Cold", "Cool", "Hot"]) {
      for (const copy of copies) {
        const apiSku = `${tier} ${copy}`;
        const sku = `${lake ? "Gen2" : "GPv2"} ${apiSku}`;
        const cold = tier === "Cold";
        const local = copy === (lake ? "LRS" : "ZRS");
        if (tier !== "Hot" && (lake || cold || ["ZRS", "GZRS", "RA-GZRS"].includes(copy))) {
          storage(service, sku, "GB-month", product, apiSku, `${apiSku} Data Stored`, "1 GB/Month");
        }
        const label = lake && local && !cold ? tier : apiSku;
        if (cold || local) {
          storage(service, sku, "10K read operations", product, apiSku, `${label} Read Operations`, "10K");
          if (tier !== "Hot") {
            storage(service, sku, "GB retrieved", product, apiSku, `${label} Data Retrieval`, "1 GB");
          }
        }
        if (cold || copy === "ZRS" || copy === "GZRS" || (lake && (local || copy === "GRS"))) {
          storage(service, sku, "10K write operations", product, apiSku, `${label} Write Operations`, "10K");
        }
      }
    }
  }

  globalThis.RetailData = Object.freeze(selectors);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailData;
})();
