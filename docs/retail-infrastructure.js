// Exact consumption identifiers. The caller supplies the billing location
// and a fresh price response. Never infer entitlements from the resource name.
(() => {
  "use strict";
  const rules = [];
  const global = {global:true};
  function add(service, sku, unit, apiService, product, apiSku, meter, apiUnit, options) {
    rules.push(Object.freeze({service,sku,unit,apiService,product,apiSku,meter,apiUnit,...options}));
  }

  // https://azure.microsoft.com/en-us/pricing/details/virtual-machines/dedicated-host/
  // The product identifies the host family even when the API SKU is just
  // "Type 1". Exclude Spot, low-priority and separate guest software.
  for (const family of ["Dasv6","Dsv6","Easv6","DCadsv6","DCasv6","ECadsv6","ECasv6"]) {
    add("Dedicated Host",family+" Type 1","host-hour","Virtual Machines",
      family+" Series Dedicated Host","Type 1","Type 1","1 Hour");
  }
  for (const [family,sku] of [
    ["Dadsv5","Dadsv5 Type1"],["Dasv5","Dasv5 Type1"],["Ebdsv5","Ebdsv5-Type1"],["Ebsv5","Ebsv5-Type1"],
    ["Lsv3","Lsv3 Type1"],["FSv2","Fsv2 Type4"],["DSv3","Dsv3 Type4"],["ESv3","Esv3 Type4"],
    ["DSv4","Dsv4 Type2"],["ESv4","Esv4 Type2"],["Ddsv4","Ddsv4 Type 2"],["Edsv4","Edsv4 Type 2"]
  ]) {
    add("Dedicated Host",sku,"host-hour","Virtual Machines",family+" Series Dedicated Host",sku,sku,"1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/azure-vmware/
  // VCF is supplied separately. Do not use for a license-included node.
  for (const type of ["AV36","AV36P","AV48","AV64"]) {
    const sku = type+" VCF BYOL";
    add("VMware Solution",sku,"node-hour","Specialized Compute","Specialized Compute Azure VMware Solution",
      sku,sku+" Node","1 Hour");
  }

  // https://azure.microsoft.com/en-us/pricing/details/openshift/
  // Standard cluster workers only. Match the four-core meter for the
  // selected worker family. HCP and underlying VM charges are separate.
  for (const family of ["General Purpose","Compute Optimized","Memory Optimized"]) {
    add("Red Hat OpenShift",family+" worker license per 4 vCPUs","4 vCPU-hour","Virtual Machines Licenses",
      "Azure Red Hat OpenShift "+family,"4 vCPU","4 vCPU","1 Hour",{zone:"Nonregional"});
  }

  // https://azure.microsoft.com/en-us/pricing/details/azure-local/
  // Microsoft bills registered cores daily. Both published Standard
  // host fees equal exactly 30 daily rates (see check_edge_months.py).
  // This is a planning window, never a calendar or trial month.
  for (const [sku,apiSku] of [["L1 Standard after trial","Standard"],["L2 Standard after trial","L2 - Standard"]]) {
    const meter=apiSku+" Monthly Service Fee";
    const eligibility=apiSku==="Standard" ?
      "L1 hyperconverged hosts without external storage. Exclude trial, OEM and Hybrid Benefit coverage." :
      "L2 multi-rack, disaggregated or external storage after applicable trials. No Hybrid Benefit. Check OEM step-up separately.";
    add("Azure Local",sku,"physical core-day","Azure Local","Azure Local",apiSku,meter,"1/Day",{
      ...global,usageNote:eligibility+" Enter actual billable days per physical core."
    });
    add("Azure Local",sku+" (30 days)","physical core-month","Azure Local","Azure Local",apiSku,meter,"1/Day",{
      ...global,multiplier:30,fullMonth:true,
      usageNote:"Exactly 30 billable days per physical core. Enter 1 per core and leave Included at zero. Use core-days for other periods. "+eligibility
    });
  }

  // https://azure.microsoft.com/en-us/pricing/details/managed-grafana/
  // Use actual billable standard units (X1 = 2, X2 = 4). User access is
  // measured across the subscription. Zone units have a different count.
  for (const [sku,unit,meter,apiUnit] of [
    ["Standard unit","unit-hour","Standard Node","1/Hour"],
    ["Standard zone redundancy","zone redundancy unit-hour","Standard Zone Redundancy","1/Hour"],
    ["Standard active users","active user-month","Standard User","1/Month"]
  ]) {
    add("Managed Grafana",sku,unit,"Azure Grafana Service","Azure Managed Grafana","Standard",meter,apiUnit);
  }

  // https://azure.microsoft.com/en-us/pricing/details/logic-apps/
  for (const tier of ["Basic","Standard","Premium"]) {
    // Microsoft's hourly table is the monthly API numerator divided by
    // 730. Never use a Global price without its matching regional record.
    // See check_integration_accounts.py for price and coverage differences.
    const blockedRegions=Object.freeze(["saudiarabiaeast","southeastasia3","mexicocentral",
      ...(tier==="Premium"?["brazilsoutheast","brazilsouth","spaincentral","taiwannorth"]:
        tier==="Basic"?["taiwannorth"]:[])]);
    for (const unit of ["account-hour","account-month"]) {
      add("Integration Accounts",tier+" integration account",unit,"Logic Apps",
        "Logic Apps Integration Account",tier,tier+" Unit","1/Month",{
          regionalPair:true,blockedRegions,...(unit==="account-hour"?{priceUnits:730}:{}),
          usageNote:"Use the account's deployment region. A pricing month represents 730 provisioned hours. Count a shared account once."+
            (tier==="Premium"?" Add customer-managed storage separately.":"")
        });
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/app-testing/
  // Calculate each run's usage floor before grouping the billable hours.
  add("Load Testing","JMeter after per-run minimum","virtual user-hour","Azure App Testing","Azure App Testing",
    "JMeter","JMeter Virtual User Additional Usage","1 Hour",{thresholds:Object.freeze([10000])});
  for (const os of ["Linux","Windows"]) {
    const sku = "Playwright "+os+" Test Minutes";
    add("Load Testing",sku+" after trial","browser test minute","Azure App Testing","Azure App Testing",
      sku,sku,"1 Minute");
  }

  // https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/
  function external(sku,unit,apiSku,suffix,apiUnit="1/Month",options={}) {
    add("Entra External ID",sku,unit,"Microsoft Entra","Microsoft Entra External ID",apiSku,
      apiSku+" "+suffix,apiUnit,{...global,...options});
  }
  external("Basic","monthly active user","Basic","Monthly Active Users","1/Month",{
    thresholds:Object.freeze([50000]),freeFirst:true,allowanceScope:"all eligible tenants linked to one subscription"
  });
  external("Guest ID Governance","governed guest MAU","ID Gov for Guests","Monthly Active Users");
  external("Global Secure Access for guests","GSA guest MAU","GSA for Guests","Monthly Active Users");
  external("Go-Local add-on","Go-Local MAU","Go-Local Add-on","Monthly Active Users");
  for (const band of ["Low","Mid Low","Mid High","High"]) {
    external("SMS "+band+" Cost","SMS verification attempt","Phone Authentication "+band+" Cost","Transaction","1");
  }

  // https://azure.microsoft.com/en-us/pricing/details/storage/files/
  // https://learn.microsoft.com/en-us/azure/storage/files/understanding-billing
  // All five workbook units are usage-hours / 730. Multiply the hourly
  // price by the same divisor, including for partial months. Use net
  // provisioned performance after the per-share SSD allowance.
  for (const type of ["SSD LRS","SSD ZRS","HDD LRS","HDD ZRS","HDD GRS","HDD GZRS"]) {
    for (const [unit,metric,apiUnit] of [
      ["GiB-month","Provisioned Storage","1 GiB/Hour"],
      ["IOPS-month","Provisioned IOPS","1/Hour"],
      ["MiB/s-month","Provisioned Throughput MiBPS","1/Hour"],
      ["GiB-month of snapshot overflow","Overflow Snapshot Usage","1 GiB/Hour"],
      ["GiB-month of soft-deleted data","Soft-Deleted Usage","1 GiB/Hour"]
    ]) {
      add("Azure Files","Provisioned v2, "+type+" (730 h)",unit,"Storage","Azure Files Provisioned v2",
        type,type+" "+metric,apiUnit,{multiplier:730});
    }
  }
  globalThis.RetailInfrastructure = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailInfrastructure;
})();
