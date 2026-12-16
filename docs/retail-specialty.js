// Primary USD consumption identifiers observed in East US and Global.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, location) {
    rules.push(Object.freeze({service, sku, unit, apiService, product, apiSku, meter, apiUnit, ...location}));
  }

  // https://learn.microsoft.com/azure/machine-learning/reference-managed-online-endpoints-vm-sku-list
  // https://azure.microsoft.com/pricing/details/machine-learning/
  // Only managed online endpoint sizes reconciled with Linux PAYG offers.
  // ARM sizes, API SKU labels and meter names are not interchangeable.
  // Legacy NCv2/v3 and NDv2 hardware is excluded despite appearing on lists.
  const unverifiedEndpointRegions=Object.freeze(["saudiarabiaeast","southeastasia3"]);
  const endpointNote="Use actual allocated managed endpoint replica-hours, including idle time. Confirm capacity and SKU availability. Exclude unused upgrade quota, training and serverless calls. Count each underlying VM once.";
  function endpoint(family, productId, sizes, template, style="label", label=s=>s.replaceAll("_"," ")) {
    const product=family.endsWith("Linux") ? family : "Virtual Machines "+family+" Series";
    for (const n of sizes) {
      const size=template.replace("#",n), armSkuName="Standard_"+size;
      const apiSku=style==="arm"?armSkuName:label(size);
      const meter=style==="shared"?apiSku+"/"+apiSku.replace("a ","as "):label(size);
      add("Machine Learning",armSkuName,"endpoint node-hour","Virtual Machines",product,apiSku,meter,"1 Hour",
        {productId,armSkuName,blockedRegions:unverifiedEndpointRegions,usageNote:endpointNote});
    }
  }
  const sizes=[2,4,8,16,32,48,64], large=[...sizes,96], memory=[2,4,8,16,20,32,48,64,96], local=[8,16,32,48,64,80];
  endpoint("Dadsv5","DZH318Z08W2R",large,"D#ads_v5","arm");
  // Dasv4, DSv2 and ESv3 returned only secondary records. Do not
  // substitute a similar unsuffixed VM, even if it shares the price.
  endpoint("Dav4","DZH318Z0CM2B",large,"D#a_v4","shared");
  endpoint("Ddsv5","DZH318Z08MC6",large,"D#ds_v5","arm");
  endpoint("Ddv4","DZH318Z0D1L2",[64],"D#d_v4");
  endpoint("Ddv5","DZH318Z08MC2",large,"D#d_v5","arm");
  endpoint("Ebdsv5","DZH318Z09LQP",sizes,"E#bds_v5","arm");
  endpoint("Edsv5","DZH318Z096SN",memory,"E#ds_v5");
  endpoint("Edv5","DZH318Z08M9R",memory,"E#d_v5","arm");
  endpoint("FSv2","DZH318Z0BQ4X",[...sizes,72],"F#s_v2");
  endpoint("FX","DZH318Z08Q75",[4,12,24,36,48],"FX#mds","arm");
  endpoint("Lasv3 Series Linux","DZH318Z08NR9",local,"L#as_v3","arm");
  endpoint("LSv2","DZH318Z0BQM3",local,"L#s_v2");
  endpoint("Lsv3","DZH318Z08NR7",local,"L#s_v3","arm");
  endpoint("MSv2","DZH318Z0BX5L",["208ms","208s","416ms","416s"],"M#_v2");
  endpoint("NCads A100 v4 Series Linux","DZH318Z09TGJ",[24,48,96],"NC#ads_A100_v4","arm",s=>s);
  endpoint("NCadsH100v5","DZH318Z0F8W2",["40ads","80adis"],"NC#_H100_v5","label",s=>s.replaceAll("_",""));
  // The two smaller T4 sizes have a space before T4 in both API labels.
  endpoint("NCasT4 v3","DZH318Z0DF49",[4,8],"NC#as_T4_v3");
  endpoint("NCasT4 v3","DZH318Z0DF49",[16,64],"NC#as_T4_v3","label",s=>s.replace("_T4_v","T4 v"));
  endpoint("NVadsA10v5","DZH318Z09JCN",["6ads","12ads","18ads","36ads","36adms","72ads"],"NV#_A10_v5","arm");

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

  // https://azure.microsoft.com/en-us/pricing/details/defender-for-cloud/
  // https://learn.microsoft.com/en-us/azure/defender-for-cloud/faq-defender-for-servers
  // These are pay-as-you-go meters. No coverage, trial or reservation
  // is inferred from a protected resource or its historical charges.
  // No published match, or a different effective date on the regional
  // copy. Keep in sync with check_defender_prices.py --live.
  const defenderExclusions=["austriaeast","belgiumcentral","chilecentral","denmarkeast",
    "indiasouthcentral","saudiarabiaeast","southeastasia3","germanynorth","indonesiacentral",
    "israelcentral","italynorth","malaysiawest","mexicocentral","newzealandnorth",
    "polandcentral","qatarcentral","southafricawest","spaincentral","taiwannorth","westus3"];
  const serverConflicts=["brazilsoutheast","germanywestcentral"];
  const norway=["norwayeast","norwaywest"];
  function defender(sku, unit, plan, apiSku, meter, apiUnit, usageNote, options={}) {
    const conflicts=plan==="Containers" ? norway :
      apiSku==="Standard P1" ? serverConflicts :
      apiSku==="Standard P2" ? [...serverConflicts,...norway,"swedencentral","uaecentral","uaenorth"] :
      [...serverConflicts,...norway,"southafricanorth"];
    const location=options.global ? {} : {
      regionalPair:true,blockedRegions:Object.freeze([...defenderExclusions,...conflicts])
    };
    if (plan==="Key Vault") location.pairRegion="eastus";
    if (!options.global && plan!=="Key Vault") {
      location.global="also";
      usageNote+=" Use Global only for Global billing, never as a regional fallback.";
    }
    add("Defender for Cloud", sku, unit, "Microsoft Defender for Cloud",
      "Microsoft Defender for " + plan, apiSku, meter, apiUnit, {...location,usageNote,...options});
  }
  for (const plan of ["1","2"]) {
    const apiSku = "Standard P" + plan;
    defender("Defender for Servers Plan " + plan,"server-hour","Servers",apiSku,apiSku+" Node","1/Hour",
      "Use the exact billing region. Use eligible server-hours after trial and other coverage. Count stopped, allocated Azure VMs. Exclude deallocated hours. "+
      (plan==="1"?"Check OS and Endpoint agent eligibility.":"Check bundled benefits before pricing Arc or updates separately."));
  }

  // Only the current per-account and per-vault plans. The monthly
  // choices are explicitly 730 billable hours, never a calendar month.
  for (const [label, unit, plan, apiSku, note] of [
    ["Storage per account","storage account","Storage","Standard",
      "Current per-account plan only. Exclude classic transactions. Check excess and malware scanning separately."],
    ["Key Vault per vault","protected vault","Key Vault","Per node Std",
      "Check the per-vault plan. Exclude legacy transaction pricing and price key operations separately."]
  ]) {
    const meter=apiSku+" Node";
    defender(label,unit+"-hour",plan,apiSku,meter,"1/Hour","Enter billable hours after trial. "+note);
    defender(label+" (730 h)",unit+"-month",plan,apiSku,meter,"1/Hour",
      "Exactly 730 billable hours per item after trial. Use 1 per item and zero Included. Use hours for other periods. "+note,
      {multiplier:730,fullMonth:true});
  }
  defender("Storage excess above 73M per account","million excess storage transactions","Storage",
    "Standard","Standard Transactions","1M",
    "Subtract 73 million transactions per protected account per month before summing excess in millions. Leave Included at zero.");
  // https://learn.microsoft.com/en-us/azure/defender-for-cloud/faq-defender-for-storage
  defender("Blob malware scanning","GB scanned","Storage","Malware Scanning","Malware Scanning Data Ingested","1 GB",
    "Optional add-on to current Storage. Count blob GB scanned from day one, including the trial. Check the monthly cap.");
  defender("Containers worker protection","worker vCore-hour","Containers","Standard vCore","Standard vCore vCore Pack","1/Hour",
    "Count supported Kubernetes worker vCore-hours after trial. Exclude the control plane and legacy plans.");
  defender("Containers excess image assessments","image digest scan","Containers","Standard Images","Standard Images","1",
    "Use only excess image digest scans after the monthly 20 per charged vCore based on prior-month usage. With no worker vCores count every scan. Leave Included at zero.");
  // https://learn.microsoft.com/en-us/azure/defender-for-cloud/ai-threat-protection
  defender("AI Services after trial","1K protected tokens","AI Services","Standard","Standard Tokens","1K",
    "Enter protected tokens in thousands after the earlier of 30 trial days or 75 billion scanned tokens. Leave Included at zero. Price inference separately.",
    {global:true});

  globalThis.RetailSpecialty = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailSpecialty;
})();
