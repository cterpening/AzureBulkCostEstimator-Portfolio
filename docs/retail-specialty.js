// Primary USD consumption identifiers observed in East US and Global.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, location) {
    rules.push(Object.freeze({service, sku, unit, apiService, product, apiSku, meter, apiUnit, ...location}));
  }

  // https://azure.microsoft.com/en-us/pricing/details/site-recovery/
  // Regional copies are nonprimary. Count the monthly average of daily
  // billable instances. The initial 31 days apply individually to each VM.
  // The older System Center destination is deprecated.
  const recovery = "Azure Site Recovery";
  add("Site Recovery", "VM replicated to Azure after its first 31 days", "instance-month",
    recovery, recovery, "Azure", "VM Replicated to Azure", "1/Month", {global:true});

  // https://azure.microsoft.com/en-us/pricing/details/managed-instance-apache-cassandra/
  // Keep node-hour quotes separate from size-specific vCore meters. P30
  // Disk Mount and P30 Disk share an API SKU but cover different charges.
  const cassandra = "Managed Instance for Apache Cassandra";
  const api = "Azure " + cassandra, product = api + " - Compute";
  add(cassandra, "P30 disk (count once across disk rows)", "disk-month",
    api, product, "P30", "P30 Disk", "1/Month");
  add(cassandra, "Backup beyond two included copies", "GB-month of backup",
    api, product, "Backup", "Backup Data Stored", "1 GB/Month");

  // https://azure.microsoft.com/en-us/pricing/details/netapp/
  // https://learn.microsoft.com/en-us/azure/azure-netapp-files/azure-netapp-files-cost-model
  // Use each pool's actual hourly readings. A monthly rate has no fixed
  // conversion to an hourly one. Keep replication on a route-specific
  // quote because the published GiB and API GiB/hour units differ.
  function pool(sku, unit, apiSku, suffix, apiUnit) {
    add("NetApp Files", sku, unit, "Azure NetApp Files", "Azure NetApp Files",
      apiSku, apiSku + " " + suffix, apiUnit);
  }
  for (const tier of ["Standard", "Premium", "Ultra"]) {
    for (const sku of [tier, tier + " Double Encrypted"]) {
      pool(sku + " capacity pool", "GiB-hour", sku, "Capacity", "1 GiB/Hour");
    }
  }
  pool("Flexible capacity pool", "GiB-hour", "Flexible Service Level", "Capacity", "1 GiB/Hour");
  pool("Flexible throughput above 128 MiB/s per pool", "MiB/s-hour above baseline",
    "Flexible Service Level", "Throughput MiBps", "1/Hour");

  // https://learn.microsoft.com/en-us/azure/azure-netapp-files/cool-access-introduction
  // Deduct cool data from the hot hourly reading. Include unallocated
  // space at the hot rate. Tier movements bill in both directions.
  const cool = "Standard Storage with Cool Access";
  pool("Cool capacity removed from hot pool", "GiB-hour of cool storage", cool, "Capacity", "1 GiB/Hour");
  pool("Cool access transfers in both directions", "GiB moved between tiers", cool, "Data Transfer", "1 GiB");
  pool("Backup", "GiB-month of backup", "Backup", "Capacity", "1 GiB/Month");
  pool("Volume restore", "GiB restored", "Volume Restore", "Capacity", "1 GiB");

  globalThis.RetailSpecialty = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailSpecialty;
})();
