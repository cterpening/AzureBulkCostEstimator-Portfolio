// Public retail identifiers only. A lookup still needs the correct billing
// region and one current primary Consumption offer in the exact API unit.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function group(service, apiService, global = false) {
    return (sku, unit, apiSku, meter, apiUnit) => {
      const rule = {service, sku, unit, apiService, product: apiService, apiSku, meter, apiUnit};
      if (global) rule.global = true;
      rules.push(Object.freeze(rule));
    };
  }

  // Regional primary meters observed in eastus. These names distinguish
  // Prometheus from platform metric ingestion and native API calls.
  // https://azure.microsoft.com/en-us/pricing/details/monitor/
  // https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/cost-meters
  const metrics = group("Managed Prometheus", "Azure Monitor");
  metrics("Metrics ingestion", "10M samples", "Metrics ingestion", "Metrics ingestion Metric samples", "10M");
  metrics("PromQL queries", "10M query samples", "Prometheus Metrics Queries",
    "Prometheus Metrics Queries Metric samples", "10M");

  // These guides can describe the same underlying workspace. Price only its
  // billable share once, after included retention and any separate benefits.
  // https://learn.microsoft.com/en-us/azure/azure-monitor/logs/data-retention-configure
  for (const service of ["Monitor", "Log Analytics", "Application Insights"]) {
    const monitor = group(service, "Azure Monitor");
    monitor("Workspace long-term retention without Sentinel data lake", "GB-month retained",
      "Data Archive", "Data Archive", "1 GB/Month");
    if (service !== "Application Insights") {
      for (const plan of ["Basic Logs", "Auxiliary Logs"]) {
        monitor(plan + " ingestion without Sentinel", "GB", plan, plan + " Data Ingestion", "1 GB");
      }
      monitor("Workspace data export", "GB exported", "Log Analytics data export",
        "Log Analytics data export Data Exported", "1 GB");
    }
  }

  // Vault storage is independent of protected instance sizing. Archive
  // storage had ambiguous matches. Never use a generic VM instance count.
  // https://azure.microsoft.com/en-us/pricing/details/backup/
  const backup = group("Backup", "Backup");
  backup("Azure Files operational, over 250 through 500 GB per account", "instance-month",
    "Azure Files", "Azure Files Protected Instance", "1/Month");
  for (const tier of ["Standard", "Azure Files Vaulted"]) {
    for (const copy of ["LRS", "ZRS", "GRS", "RA-GRS"]) {
      backup(tier + " " + copy + " vault storage", "GB-month of backup", tier,
        tier + " " + copy + " Data Stored", "1 GB/Month");
    }
  }

  // Simplified Analytics includes ingestion. Lake ingestion and processing
  // apply only to lake-only tables. Stored GB are compressed and query scans
  // count uncompressed GB. Use compute-hours for notebooks and custom graphs.
  // https://learn.microsoft.com/en-us/azure/sentinel/billing
  const sentinel = group("Microsoft Sentinel", "Sentinel");
  sentinel("Analytics pay-as-you-go", "GB", "Pay-as-you-go", "Pay-as-you-go Analysis", "1 GB");
  sentinel("Data lake ingestion", "GB lake-only ingestion", "Data lake ingestion",
    "Data lake ingestion Data Processed", "1 GB");
  sentinel("Data lake processing", "GB lake-only processing", "Data processing",
    "Data processing Data Processed", "1 GB");
  sentinel("Data lake storage", "compressed GB-month", "Data lake storage",
    "Data lake storage Data Stored", "1 GB/Month");
  sentinel("Data lake query", "GB scanned", "Data lake query", "Data lake query Data Analyzed", "1 GB");
  sentinel("Advanced Data Insights", "compute-hour", "Advanced Data Insights", "Advanced Data Insights", "1 Hour");

  // Explicit Global primary offers. The Standard and Premium base fee
  // includes two instances. Extra instance-hours use a separate meter.
  // https://azure.microsoft.com/en-us/pricing/details/azure-bastion/
  const bastion = group("Bastion", "Azure Bastion", true);
  for (const tier of ["Basic", "Standard", "Premium"]) {
    bastion(tier + " base", "host-hour", tier, tier + " Gateway", "1 Hour");
    if (tier !== "Basic") {
      bastion(tier + " additional instances beyond two", "instance-hour", tier, tier + " Additional Gateway", "1 Hour");
    }
  }

  globalThis.RetailOperations = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailOperations;
})();
