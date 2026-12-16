// Identifiers from primary East US and Global consumption meters.
// Regions, effective dates, currency and uniqueness are checked at lookup.
(() => {
  "use strict";
  const rules = [];
  function product(service, apiService, productName = apiService) {
    return (sku, unit, apiSku, meter, apiUnit, global = false) => {
      const rule = {service, sku, unit, apiService, product: productName, apiSku, meter, apiUnit};
      if (global) rule.global = true;
      rules.push(Object.freeze(rule));
    };
  }

  // https://azure.microsoft.com/en-us/pricing/details/data-factory/data-pipeline/
  // Hosted data movement is measured in DIU-hours. A self-hosted hour
  // cannot stand in for a DIU-hour. Wrangling and SSIS are separate.
  const factory = "Azure Data Factory v2";
  const run = product("Data Factory", factory);
  for (const [sku, apiSku, global] of [
    ["Azure integration runtime", "Cloud", true],
    ["Azure managed VNet", "Azure Managed VNET", false],
    ["Self-hosted integration runtime", "Self Hosted", true]
  ]) {
    run(sku, "1K orchestration runs", apiSku, apiSku + " Orchestration Activity Run", "1K", global);
    if (apiSku !== "Self Hosted") {
      run(sku + " copy", "DIU-hour", apiSku, apiSku + " Data Movement", "1 Hour", global);
    }
    for (const external of [false, true]) {
      const activity = external ? "External Pipeline Activity" : "Pipeline Activity";
      run(sku + " " + activity, external ? "external runtime-hour" : "pipeline runtime-hour",
        apiSku, apiSku + " " + activity, "1 Hour", global);
    }
  }
  for (const type of ["General Purpose", "Compute Optimized", "Memory Optimized"]) {
    product("Data Factory", factory, factory + " Data Flow - " + type)(
      type + " mapping data flow", "vCore-hour", "vCore", "vCore", "1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/synapse-analytics/
  // Avoid substituting legacy SQL Provisioned DWU or SQL Provisioned Storage.
  const synapse = "Azure Synapse Analytics";
  const sql = suffix => product("Synapse Dedicated SQL Pool", synapse, synapse + " " + suffix);
  sql("Dedicated SQL Pool")("DW100c", "pool-hour", "DW100c", "100 DWUs", "1/Hour");
  sql("SQL Storage")("Standard LRS warehouse", "TB-month of warehouse data",
    "Standard LRS", "Standard LRS Data Stored", "1 TB/Month");
  sql("SQL Disaster Recovery Storage")("Standard RA-GRS recovery", "GB-month of recovery data",
    "Standard RA-GRS", "Standard RA-GRS Data Stored", "1 GB/Month");
  product("Synapse Analytics", synapse, synapse + " Serverless SQL Pool")(
    "Serverless SQL pool", "TB processed", "Standard", "Standard Data Processed", "1 TB");
  product("Synapse Spark Pool", synapse, synapse + " Serverless Apache Spark Pool - Memory Optimized")(
    "Memory optimized", "vCore-hour", "vCore", "vCore", "1 Hour");
  for (const service of ["Synapse Analytics", "Synapse Spark Pool"]) {
    const pipeline = product(service, synapse, synapse + " Pipelines");
    for (const runtime of ["Azure Hosted IR", "Azure Hosted Managed VNET IR", "Self Hosted IR"]) {
      for (const [activity, unit, apiUnit] of [
        ["Orchestration Activity Run", "1K activity runs", "1K"],
        ["Data Movement", "DIU-hour", "1 Hour"],
        ["Pipeline Activity", "pipeline runtime-hour", "1 Hour"],
        ["External Pipeline Activity", "external runtime-hour", "1 Hour"]
      ]) {
        if (runtime === "Self Hosted IR" && activity === "Data Movement") continue;
        const meter = runtime + " " + activity;
        const regional = runtime === "Azure Hosted Managed VNET IR" && activity === "Data Movement";
        pipeline(meter, unit, runtime, meter, apiUnit, !regional);
      }
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/microsoft-fabric/
  // https://learn.microsoft.com/en-us/fabric/enterprise/azure-billing
  // Compute Pool is the base provisioned capacity. Only its regional
  // PAYG CU-hour price can be scaled to a whole F-size capacity-hour.
  // Exclude workload breakdowns, overage and reserved capacity.
  const fabric = "Microsoft Fabric";
  for (const multiplier of [2,4,8,16,32,64,128,256,512,1024,2048]) {
    rules.push(Object.freeze({
      service:fabric, sku:"F"+multiplier+", pay as you go", unit:"capacity-hour",
      apiService:fabric, product:"Fabric Capacity", apiSku:"Compute Pool Capacity Usage",
      meter:"Compute Pool Capacity Usage CU", apiUnit:"1 Hour", multiplier,
      usageNote:"Each capacity-hour covers "+multiplier+" CUs. Enter active hours once per capacity. Exclude workload usage already covered."
    }));
  }
  for (const [service, sku, unit] of [
    ["OneLake", "OneLake Storage Hot", "GB-month"],
    ["OneLake", "OneLake Storage Cool", "GB-month of cool data"],
    ["OneLake", "OneLake Storage Cold", "GB-month of cold data"],
    ["OneLake", "OneLake Cache", "GB-month of cache"],
    [fabric, "SQL Storage", "GB-month of SQL storage"],
    [fabric, "SQL Backup Storage", "GB-month of SQL backup"]
  ]) {
    product(service, fabric, "OneLake")(sku, unit, sku, sku + " Data Stored", "1 GB/Month");
  }
  for (const [sku, unit] of [["Capacity Overage", "CU-hour of capacity overage"],
    ["autoscale for Spark", "CU-hour of autoscale Spark"]]) {
    const apiSku = sku + " Capacity Usage";
    product(fabric, fabric, "Fabric Capacity")(sku, unit, apiSku, apiSku + " CU", "1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/databricks/
  // Classic DBU consumption only. Compute infrastructure is billed separately.
  const dbu = product("Databricks", "Azure Databricks");
  for (const type of ["Jobs Compute", "All-purpose Compute", "Jobs Light Compute"]) {
    const sku = "Premium " + type;
    dbu("Premium, classic " + type, "DBU", sku, sku + " DBU", "1 Hour", true);
  }

  // https://azure.microsoft.com/en-us/pricing/details/power-bi-embedded/
  const embedded = product("Power BI Embedded", "Power BI Embedded");
  for (const sku of ["A1","A2","A3","A4","A5","A6","A7","A8"]) {
    embedded(sku, "node-hour", sku, sku + " Node", "1 Hour", true);
  }
  // https://azure.microsoft.com/en-us/pricing/details/data-share/
  const share = product("Data Share", "Azure Data Share");
  share("Snapshot sharing", "dataset-snapshot", "Dataset Snapshots", "Dataset Snapshots", "1");
  share("Snapshot execution", "vCore-hour", "Snapshot Execution", "Snapshot Execution vCore", "1 Hour");
  // https://learn.microsoft.com/en-us/purview/data-governance-billing
  const governance = product("Microsoft Purview", "Microsoft Purview", "Microsoft Purview Data Governance");
  governance("Unified Catalog", "governed asset-day", "Data Catalog Standard", "Data Catalog Standard Asset", "1/Day");
  for (const sku of ["Data Management Basic", "Data Management Advanced"]) {
    governance(sku, "DGPU", sku, sku + " Data Governance Processing Unit", "1");
  }
  // https://azure.microsoft.com/en-us/pricing/details/bot-services/
  product("Bot Service", "Azure Bot Service")("S1 premium channels", "1K messages",
    "S1", "S1 Premium Channel Messages", "1K", true);

  globalThis.RetailAnalytics = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailAnalytics;
})();
