// Starter quantities and rates illustrate the math only. They are not quotes.
(() => {
  'use strict';
  const services = {
    'Virtual Machines': ['hour', 730, 'Standard_D2s_v5', 'Enter active hours per machine. Add disks, licensing and network charges separately.'],
    'Managed Disks': ['disk-month', 1, 'P10 LRS', 'Use the provisioned disk tier and months per disk. Add operations separately.'],
    'App Service': ['instance-hour', 730, 'P1v3', 'Charge each plan instance once, even if several apps share it.'],
    'SQL Database': ['database-hour', 730, 'General Purpose', 'Use the unit on your quote. Separate compute, backup and data storage.'],
    'Blob Storage': ['GB-month', 500, 'Hot LRS', 'Use average stored GB. Model read, write and retrieval charges separately.'],
    'Bandwidth': ['GB', 1000, 'Internet outbound', 'Enter gross outbound traffic. Assign an eligible shared allowance once across all rows.'],
    'Log Analytics': ['GB', 100, 'Ingestion', 'Use monthly ingested GB. Add retention beyond the included period separately.'],
    'Functions': ['million executions', 5, 'Consumption', 'Use millions of executions here. Enter GB-seconds as a second charge.'],
    'Application Gateway': ['gateway-hour', 730, 'Standard_v2', 'Check for both fixed hourly and variable capacity charges.'],
    'Kubernetes Service': ['cluster-hour', 730, 'Standard', 'Use this row for the cluster tier. Add worker VMs, disks and load balancing separately.'],
    'Cosmos DB': ['100 RU/s-hour', 730, 'Provisioned', 'Match the throughput unit to the offer and account for each region.'],
    'Key Vault': ['10K operations', 1, 'Standard', 'Enter groups of operations in the exact units billed.'],
    'Backup': ['instance-month', 1, 'Protected instance', 'Check capacity bands. Add backup storage and replication as separate charges.'],
    'Service Bus': ['namespace-hour', 730, 'Standard', 'Choose the billed unit for your tier. Account for any separately charged operations.'],
    'Container Registry': ['day', 30, 'Standard', 'Include extra storage and transfer separately.'],
    'Load Balancer': ['rule-hour', 730, 'Standard', 'Add billable data processing separately and check rule bundles.'],
    'Custom meter': ['unit', 1, '', 'Copy the unit, usage and rate from your offer. Use one row per billable band.']
  };
  function line(service, name, quantity, usage, rate, opts = {}) {
    const [unit,,sku] = services[service];
    return {service,name,quantity,usage,rate,source:'sample',sku,unit,region:'eastus',included:0,...opts};
  }
  const templates = [
    {name:'Online storefront',budget:1800,rows:[
      line('App Service','Web front end',3,730,0.16),
      line('Virtual Machines','Order workers',4,440,0.22),
      line('Managed Disks','Worker disks',4,1,18),
      line('SQL Database','Orders database',1,730,0.58),
      line('Blob Storage','Product images',1,2400,0.035),
      line('Bandwidth','Customer downloads',1,3800,0.055,{included:500}),
      line('Log Analytics','Application logs',1,48,1.8)
    ]},
    {name:'Regional failover',budget:2500,rows:[
      line('Virtual Machines','Primary web tier',6,730,0.19),
      line('Virtual Machines','Standby web tier',2,730,0.21,{region:'westus2'}),
      line('Managed Disks','Primary OS disks',6,1,22),
      line('Managed Disks','Standby OS disks',2,1,24,{region:'westus2'}),
      line('SQL Database','Primary database',1,730,0.41),
      line('SQL Database','Read replica',1,730,0.44,{region:'westus2'}),
      line('Bandwidth','Replication traffic',1,850,0.035,{sku:'Inter-region'}),
      line('Backup','Protected servers',8,1,9)
    ]},
    {name:'Event processing',budget:500,rows:[
      line('Functions','Event handlers',1,18,0.31,{included:1}),
      line('Functions','Execution time',1,900000,0.00003,{unit:'GB-second',included:100000}),
      line('Service Bus','Work queue',1,730,0.025),
      line('Cosmos DB','Event index',8,730,0.015),
      line('Blob Storage','Archive',1,8000,0.012,{sku:'Cool LRS'}),
      line('Log Analytics','Traces',1,76,2.4)
    ]},
    {name:'Container platform',budget:3200,rows:[
      line('Kubernetes Service','Cluster management',1,730,0.14),
      line('Virtual Machines','Node pool',8,730,0.42,{sku:'Standard_D4s_v5'}),
      line('Managed Disks','Worker disks',8,1,21),
      line('Container Registry','Container images',1,30,1.12),
      line('Application Gateway','Ingress',1,730,0.33),
      line('Log Analytics','Container logs',1,150,2.8)
    ]}
  ];
  const standard = /^Standard_([A-Z]{1,3})[1-9][0-9]{0,3}([a-z]{0,6})(?:_(v[1-9][0-9]?))?$/;
  function query(region, sku) {
    if (!/^[a-z][a-z0-9]{1,31}$/.test(region) || !standard.test(sku)) {
      throw Error('Use an ARM region and a conventional VM size, for example eastus and Standard_D2s_v5.');
    }
    const url = new URL('https://prices.azure.com/api/retail/prices');
    url.searchParams.set('api-version','2023-01-01-preview');
    url.searchParams.set('currencyCode',"'USD'");
    url.searchParams.set('meterRegion',"'primary'");
    url.searchParams.set('$filter',"serviceName eq 'Virtual Machines' and armRegionName eq '" + region +
      "' and priceType eq 'Consumption' and armSkuName eq '" + sku + "'");
    return url.href;
  }
  function timestamp(text) {
    if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(text) ||
        !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0,19) !== text.slice(0,19)) {
      throw Error('Invalid UTC timestamp on VM price.');
    }
    return Date.parse(text);
  }
  function hourly(n) {
    if (!Number.isFinite(n) || n <= 0 || n > 1000 || Math.round(n * 1e6) / 1e6 !== n) {
      throw Error('Expected a positive hourly VM rate with up to six decimal places.');
    }
    return n;
  }
  function readVM(text,region,sku,now=Date.now()) {
    query(region,sku);
    if (!text || text.length > 262144) throw Error('Paste a single price response or choose a local compute.json.');
    let doc;
    try { doc = JSON.parse(text); } catch { throw Error('Expected valid JSON from the regional VM query.'); }
    if (doc?.schema === 1) {
      if (Object.keys(doc).length !== 6 || doc.currency !== 'USD' || doc.sku !== sku || doc.region !== region)
        throw Error('Choose a USD price file for the selected region and VM size.');
      const age = now - timestamp(doc.fetchedAt);
      if (age < 0 || age >= 86400000) throw Error('Price file outside the 24-hour window. Refresh your lookup.');
      return hourly(doc.compute);
    }
    if (doc?.BillingCurrency !== 'USD' || doc.CustomerEntityType !== 'Retail' || doc.CustomerEntityId !== 'Default' ||
        !Array.isArray(doc.Items) || doc.Count !== doc.Items.length || doc.NextPageLink !== null)
      throw Error('Expected one complete page of public USD prices.');
    const [,family,features,version=''] = standard.exec(sku);
    const product = ('Virtual Machines ' + family + features + version + ' Series').toLowerCase();
    const label = sku.slice(9).replaceAll('_',' ');
    const matches = [];
    for (const i of doc.Items) {
      if (i?.armSkuName !== sku || i.armRegionName !== region || i.serviceName !== 'Virtual Machines' ||
          i.type !== 'Consumption' || i.currencyCode !== 'USD' || i.unitOfMeasure !== '1 Hour' ||
          i.serviceFamily !== 'Compute' || i.isPrimaryMeterRegion !== true || i.reservationTerm != null ||
          i.tierMinimumUnits !== 0 || typeof i.productName !== 'string' || !i.meterName || !i.skuName)
        throw Error('The query returned unexpected VM dimensions. Verify the selected region and size.');
      if (i.productName.toLowerCase() !== product || i.meterName !== label || ![label,sku].includes(i.skuName)) continue;
      if (i.retailPrice !== i.unitPrice || timestamp(i.effectiveStartDate) > now ||
          (i.effectiveEndDate !== undefined && timestamp(i.effectiveEndDate) <= now)) {
        throw Error('Inconsistent or inactive VM price.');
      }
      matches.push(hourly(i.retailPrice));
    }
    if (matches.length !== 1) throw Error('Expected one matching Linux on-demand rate. Check the offer or enter a manual price.');
    return matches[0];
  }
  globalThis.PlanServices = Object.freeze({services, templates, query, readVM});
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PlanServices;
})();
