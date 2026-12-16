(()=>{
  'use strict';
  // Product and meter filters only. No rates or free allowances bundled.
  // https://azure.microsoft.com/en-us/pricing/details/container-apps/
  const rules=[];
  function add(service,sku,unit,apiService,product,apiSku,meter,apiUnit,global=false,options={}) {
    rules.push(Object.freeze({service,sku,unit,apiService,product,apiSku,meter,apiUnit,global,...options}));
  }
  const apps='Azure Container Apps';
  for(const state of ['Active','Idle']) {
    for(const [kind,unit,apiUnit] of [['vCPU','vCPU-second','1 Second'],['Memory','GiB-second','1 GiB Second']]) {
      const sku=`Consumption · ${state.toLowerCase()} ${kind==='vCPU'?'CPU':'memory'}`;
      add('Container Apps',sku,unit,apps,apps,'Standard',`Standard ${kind} ${state} Usage`,apiUnit);
    }
  }
  // Container Instances bills elapsed seconds but exposes hourly retail
  // prices. retail-allowances.js also accepts native elapsed seconds.
  // https://azure.microsoft.com/en-us/pricing/details/container-instances/
  const aci='Container Instances';
  for (const sku of ['Standard','Confidential containers ACI']) {
    add(aci,sku,'vCPU-hour',aci,aci,sku,sku+' vCPU Duration','1 Hour');
    add(aci,sku,'GB-hour',aci,aci,sku,sku+' Memory Duration','1 GB Hour',false,
      sku==='Standard'?{siblingUnit:'1 GB Second'}:{});
  }
  // Use the explicit Global billing region for these primary meters only.
  // https://azure.microsoft.com/en-us/pricing/details/container-registry/
  const registry='Container Registry';
  for(const sku of ['Basic','Standard','Premium']) {
    add(registry,sku,'day',registry,registry,sku,sku+' Registry Unit','1/Day',true);
  }
  // Microsoft publishes one daily excess-storage rate for all three
  // tiers. The API primary is Standard and its monthly amount buys 30
  // GB-days. Keep the divisor until the row's single rounding step.
  add(registry,'Excess registry storage','GB-day',registry,registry,'Standard','Data Stored','1 GB/Month',true,{
    priceUnits:30,usageNote:'For each registry and day subtract the included 10 GB Basic, 100 GB Standard or 500 GB Premium. Sum positive daily excess only. Leave Included at zero.'
  });
  add(registry,'Shared build tasks','CPU-second',registry,registry,'Standard','Task vCPU Duration','1 Second',true,{
    freeFirst:true,thresholds:Object.freeze([6000]),allowanceScope:'the confirmed shared task billing scope',
    usageNote:'Enter gross shared task duration times CPUs. Use the API 6,000-second band only after verifying eligibility and pooling scope. Exclude dedicated pool allocation.'
  });
  add(registry,'Premium geo-replication','replica-day',registry,registry,'Premium','Premium Registry Replication Unit','1/Day',true,{
    usageNote:'Count additional replica regions by day. Exclude the home region. Review extra storage and transfer charges in each region.'
  });
  // https://azure.microsoft.com/en-us/pricing/details/kubernetes-service/
  const aks='Azure Kubernetes Service';
  add('Kubernetes Service','Standard','cluster-hour',aks,aks,'Standard','Standard Uptime SLA','1 Hour',true);

  // Underlying Linux PAYG compute only. For Virtual Desktop, Microsoft's
  // pricing footnote applies this rate to Windows 10 and 11 session hosts.
  // Require the OS in the plan. Do not assume it from the ARM size alone.
  // https://azure.microsoft.com/en-us/pricing/details/virtual-desktop/
  const linux=Object.freeze({
    'Virtual Machines':'hour','Virtual Machine Scale Sets':'instance-hour',
    'Batch':'node-hour','Service Fabric':'node-hour','DevTest Labs':'VM-hour',
    'Machine Learning':'node-hour','Virtual Desktop':'VM-hour'
  });
  globalThis.RetailCompute=Object.freeze({rules:Object.freeze(rules),linux});
  if (typeof module!=='undefined' && module.exports) module.exports=globalThis.RetailCompute;
})();
