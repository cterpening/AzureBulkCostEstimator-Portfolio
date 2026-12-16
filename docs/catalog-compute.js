// One starting meter per service. Usage examples are optional planning inputs.
(()=>{
  'use strict';
  const items=[];
  function add(category,name,aliases,path,unit,sku,quantity,usage,hint,check,examples) {
    items.push({name,category,aliases,unit,sku,quantity,usage,hint,check,examples,
      url:`https://azure.microsoft.com/en-us/pricing/details/${path}/`});
  }
  const compute='Compute', operations='Management', developer='Developer tools';
  const running=[['176 hours',176],['730 hours',730]];
  const seconds=[['1 vCPU × 1 hour',3600],['2 vCPUs × 100 hours',720000]];
  const data=[['10 GB',10],['100 GB',100]];
  const seats=[['One seat',1],['10 seats',10]];
  add(compute,'Virtual Machine Scale Sets',['VMSS','VM scale set','VM scale sets','Virtual Machine Scale Set','Microsoft.Compute/virtualMachineScaleSets'],
    'virtual-machine-scale-sets','instance-hour','VM compute','Instances','Hours per instance',
    'Use scale history to group matching instances by runtime. Give short-lived instances their own row.',
    'Use the underlying VM rate. Count each instance once and check attached disks and networking.');
  add(compute,'Container Apps',['Container App','ACA','Microsoft.App/containerApps'],
    'container-apps','vCPU-second','Consumption · active CPU','Apps','Active vCPU-seconds per app',
    'Sum active replica seconds multiplied by allocated vCPUs across revisions for one app.',
    'Check idle CPU, memory, requests and any shared monthly grants separately.',seconds);
  add(compute,'Container Instances',['Container Instance','ACI','Container groups','Microsoft.ContainerInstance/containerGroups'],
    'container-instances','vCPU-second','Standard','Container groups','vCPU-seconds per group',
    'Round requested vCPUs up to whole cores for each group. Multiply by running seconds including image pull and restarts.',
    'Include memory and check Windows software separately. Hourly lookup prices cover 3,600 seconds.',seconds);
  add(compute,'Batch',['Batch account','Microsoft.Batch/batchAccounts'],
    'batch','node-hour','Pool VM','Pool nodes','Hours per node',
    'Check the pool allocation history for each VM size. Include idle allocated hours.',
    'Use the VM rate for the node. Split spot nodes, disks and storage from regular compute.');
  add(compute,'Virtual Desktop',['AVD','Windows Virtual Desktop','WVD','Virtual desktop host pool','Microsoft.DesktopVirtualization/hostPools'],
    'virtual-desktop','VM-hour','Session host compute','Session hosts','Hours per host',
    'Use allocated hours per host. For Azure compute, enter the OS and ARM size together, e.g. Windows 11 Standard_D2s_v5. Separate host sizes and operating systems.',
    'Check access rights, external user fees and profile storage. Avoid counting the host VMs twice.');
  add(compute,'Dedicated Host',['Dedicated hosts','Microsoft.Compute/hostGroups/hosts'],
    'virtual-machines/dedicated-host','host-hour','Physical host','Hosts','Hours per host',
    'Count matching hosts and use the time each stays allocated, including idle periods.',
    'Check the host family and software licensing. Avoid duplicating compute for hosted VMs.');
  add(compute,'VMware Solution',['AVS','VMware private cloud','Microsoft.AVS/privateClouds'],
    'azure-vmware','node-hour','Private cloud node','Nodes','Hours per node',
    'Check each cluster’s node type and provisioned hours. Separate nodes added during the month.',
    'Confirm license coverage, node minimums and any dedicated connectivity.');
  add(compute,'Service Fabric',['Service Fabric cluster','Microsoft.ServiceFabric/clusters','Microsoft.ServiceFabric/managedClusters'],
    'service-fabric','node-hour','Cluster VM','Cluster nodes','Hours per node',
    'Use the VM scale set inventory to group nodes by type, size and allocated runtime.',
    'Use the backing VM price only once. Review disks, public IPs and load balancing.');
  add(compute,'Red Hat OpenShift',['ARO','OpenShift','Microsoft.RedHatOpenShift/openShiftClusters'],
    'openshift','4 vCPU-hour','Worker license','Worker pools','Blocks of four worker vCPU-hours per pool',
    'Sum worker vCPU-hours in each pool and divide by four for a quote per four worker vCPUs.',
    'Check the license unit. Price worker infrastructure, control plane and storage separately.',
    [['4 cores × 100 hours',100],['8 cores × 730 hours',1460]]);
  add(compute,'Azure Local',['Stack HCI','Azure Stack HCI','Microsoft.AzureStackHCI/clusters'],
    'azure-local','physical core-month','Service fee','Physical cores','Months per physical core',
    'For the 30-day offer count only physical cores eligible for all 30 billable days. Use core-days for other periods. Verify L1, L2, OEM and trial eligibility.',
    'Check hardware costs, license benefits and any included guest rights.');
  add(operations,'Monitor',['Azure Monitor Logs','Monitor Logs'],
    'monitor','GB','Analytics Logs ingestion','Workspaces','Billable GB per workspace',
    'Use daily ingestion reports for one log plan. Sum the GB for the month and separate different plans.',
    'Check retention and export. Exclude overlapping Log Analytics or Application Insights rows.',data);
  add(operations,'Application Insights',['App Insights','AppInsights','Microsoft.Insights/components'],
    'monitor','GB','Telemetry ingestion','Applications','GB ingested per application',
    'Check telemetry volume after sampling. Use the application share of its workspace’s billable ingestion.',
    'Check for duplicate workspace charges, data retention and availability tests.',data);
  add(operations,'Managed Prometheus',['Prometheus','Managed service for Prometheus','Azure Monitor managed service for Prometheus'],
    'monitor','10M samples','Metrics ingestion','Workspaces','Groups of 10 million samples per workspace',
    'Multiply samples per scrape by monthly scrapes, sum across targets and divide by 10 million.',
    'Check samples processed by queries and separate log ingestion.',
    [['10 million samples',1],['100 million samples',10]]);
  add(operations,'Managed Grafana',['Grafana','Microsoft.Dashboard/grafana'],
    'managed-grafana','unit-hour','Standard unit','Standard units','Hours per unit',
    'Read the number of standard units in the workspace settings and check how long each was provisioned.',
    'Check zone redundancy, user charges and data source costs separately.');
  add(operations,'Automation',['Automation Account','Automation Accounts','Microsoft.Automation/automationAccounts'],
    'automation','job minute','Process automation','Automation accounts','Job minutes per account',
    'Add the run durations from the job history for each account, including failed jobs when billable.',
    'Check any shared allowance and account for configuration management separately.',
    [['10 runs × 5 min',50],['30 runs × 20 min',600]]);
  add(operations,'Site Recovery',['ASR','Disaster recovery'],
    'site-recovery','instance-month','Protected instance','Replication groups','Average billable instances per group',
    'Add the daily counts of billable protected instances in each group and divide by days in the month.',
    'Confirm any initial exemption. Check replica storage, transfers and test failover compute.',
    [['One all month',1],['10 all month',10]]);
  add(operations,'Azure Arc',['Arc','Arc-enabled servers','Arc servers','Microsoft.HybridCompute/machines'],
    'azure-arc','server-month','Essential Machine Management','Managed servers','Months per server',
    'Count servers enrolled in the quoted management offering and check eligible months per server.',
    'Verify benefits and included management features before adding separate charges.');
  add(operations,'Update Manager',['Azure Update Management','Patch management'],
    'azure-update-management-center','server-day','Arc after benefits','Arc-enabled servers','Billable days per server',
    'Count each connected day with a patch, assessment or schedule association once per eligible Arc server. The monthly lookup covers 31 server-days.',
    'Exclude Azure VMs and verify ESU, licensing and Defender coverage. Plan 2 through a security connector can still incur charges.',
    [['7 days',7],['30 days',30]]);
  add(operations,'Azure Migrate',['Migrate','Azure Catalyst','Catalyst'],
    'azure-migrate','instance-month','Extended server replication','Replicating servers','Billable months per server',
    'Exclude the first 180 days of replication for each machine. Use billed instance-months from usage records for partial periods.',
    'Check appliance resources, storage, transactions and transfer from day one.');
  add(developer,'Azure DevOps',['DevOps','ADO','Visual Studio Team Services','VSTS'],
    'devops','user-month','Basic access','Organizations','Paid user-months per organization',
    'Check organization billing for paid Basic users after entitlements and shared user billing.',
    'Separate Test Plans access and additional pipeline capacity. Review any included seats.',seats);
  add(developer,'Azure Pipelines',['Pipelines','DevOps Pipelines'],
    'devops','job-month','Additional parallel job','Organizations','Paid parallel jobs per organization',
    'Read the paid concurrency settings for each organization. Use the number of additional slots for a full month.',
    'Split hosted and self-hosted jobs. Check whether you are on a metered build plan instead.',
    [['One additional job',1],['Four jobs',4]]);
  add(developer,'Test Plans',['Azure DevOps Test Plans','Basic + Test Plans'],
    'devops','user-month','Basic + Test Plans','Organizations','Paid user-months per organization',
    'Check assigned access levels and subtract seats already included with other subscriptions.',
    'Exclude the same users from the Basic-only row.',seats);
  add(developer,'DevTest Labs',['DevTest Lab','Microsoft.DevTestLab/labs'],
    'devtest-lab','VM-hour','Lab VM','Lab VMs','Hours per VM',
    'Use scheduled start and shutdown times and check for allocated machines that stay idle.',
    'Use the underlying VM price. Check disks and custom images separately.',running);
  add(developer,'Load Testing',['Azure Load Testing','Azure App Testing','App Testing','Microsoft.LoadTestService/loadTests'],
    'load-testing','virtual user-hour','Load test','Test suites','Virtual user-hours per suite',
    'Sum virtual users multiplied by run minutes for every test, then divide by 60.',
    'Check engine minimums and volume bands. Browser testing is a separate meter.',
    [['100 users × 30 min',50],['500 users × 1 hour',500]]);
  add(developer,'Chaos Studio',['Chaos experiments','Microsoft.Chaos/experiments'],
    'chaos-studio','action-minute','Experiment actions','Experiments','Action-minutes per experiment',
    'Sum the duration of each billable action across runs. Include overlapping actions individually.',
    'Check the target resources and any monitoring or traffic generated by the experiment.',
    [['2 actions × 5 min',10],['6 actions × 10 min',60]]);
  globalThis.ComputeCatalog=Object.freeze(items);
  if(typeof module!=='undefined' && module.exports) module.exports=globalThis.ComputeCatalog;
})();
