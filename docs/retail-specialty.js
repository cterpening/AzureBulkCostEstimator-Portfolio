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
  // Each listed 1 Hour rate matches the entire managed node on the
  // Microsoft table despite the vCore suffix. Never multiply by vCPUs.
  // Similar-looking Standard_ and Standard SKUs can have different rates.
  // check_cassandra_prices.py compares the exact names against the table.
  const cassandra = "Managed Instance for Apache Cassandra";
  const api = "Azure " + cassandra, product = api + " - Compute";
  // Public regions absent from Microsoft's Cassandra pricing table.
  // Reconcile with check_cassandra_prices.py when the table changes.
  const blockedRegions = Object.freeze([
    "austriaeast", "belgiumcentral", "chilecentral", "denmarkeast", "indiasouthcentral",
    "indonesiacentral", "mexicocentral", "newzealandnorth", "polandcentral",
    "saudiarabiaeast", "southeastasia3", "spaincentral", "taiwannorth"
  ]);
  function node(size, sku, meter = sku) {
    add(cassandra, size, "node-hour", api, product, sku, meter + " vCore", "1 Hour", {blockedRegions});
  }
  for (const size of ["D2s v4", "D4s v4", "E2s v4", "E4s v4"]) {
    node(size, "Standard " + size);
  }
  // DS14 v2 and D32s v4 lack an unambiguous matching rate. Keep on quotes.
  for (const size of ["DS13 v2", "D8s v4", "D16s v4", "E8 v4", "E16 v4", "E20 v4", "E32 v4"]) {
    node(size, size.replace(" ", "_"));
  }
  for (const variant of ["s", "as"]) {
    for (const [family, generation, sizes] of [
      ["D", "v5", [2, 4, 8, 16, 32]],
      ["E", "v5", [2, 4, 8, 16, 20, 32]],
      ["L", "v3", [8, 16, 32]]
    ]) {
      for (const cores of sizes) {
        const size = family + cores + variant + " " + generation;
        const meter = "Standard_" + size.replace(" ", "_");
        node(size, "Apache_Cassandra_" + meter, meter);
      }
    }
  }
  // P30 Disk Mount and P30 Disk share an API SKU but cover different charges.
  add(cassandra, "P30 disk (count once across disk rows)", "disk-month",
    api, product, "P30", "P30 Disk", "1/Month", {blockedRegions});
  add(cassandra, "Backup beyond two included copies", "GB-month of backup",
    api, product, "Backup", "Backup Data Stored", "1 GB/Month", {blockedRegions});

  // https://azure.microsoft.com/en-us/pricing/details/netapp/
  // https://learn.microsoft.com/en-us/azure/azure-netapp-files/azure-netapp-files-cost-model
  // Keep the native hourly readings. The explicit 730-hour convention
  // is a planning option on capacity only, never a calendar conversion.
  // Replication needs a route-specific quote.
  const poolExclusions=Object.freeze(["austriaeast","belgiumcentral","chilecentral","denmarkeast",
    "francesouth","indiasouthcentral","indonesiacentral","polandcentral","saudiarabiaeast",
    "southafricawest","southeastasia3","westindia"]);
  function pool(sku, unit, apiSku, suffix, apiUnit) {
    const capacity=apiUnit==="1 GiB/Hour", isCool=unit==="GiB-hour of cool storage";
    const blockedRegions=apiSku==="Premium" || apiSku==="Flexible Service Level" ?
      Object.freeze([...poolExclusions,"mexicocentral"]):poolExclusions;
    const keys=["Azure NetApp Files","Azure NetApp Files",apiSku,apiSku+" "+suffix,apiUnit];
    add("NetApp Files",sku,unit,...keys,{blockedRegions});
    if (capacity) add("NetApp Files",sku+" (730 h)",unit.replace("GiB-hour","GiB-month"),...keys,{
      multiplier:730,blockedRegions,
      usageNote:"Price for exactly 730 hours. Prefer GiB-hour for actual monthly readings. "+
        (isCool?"Subtract these GiB-months once from hot capacity.":"Count unused provisioned space and deduct separately priced cool data.")
    });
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
