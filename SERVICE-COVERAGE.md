# Service coverage

The goal is to take **any Azure service** from a pasted list to an editable, verified estimate for one resource or up to 10,000 rows.

## Input coverage

[Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) accepts new names and explicit billing units. Search covers 2,082 distinct Azure resource types in the [pinned name index](docs/NOTICE.txt). The index supplies possible services. It cannot tell whether a resource incurs a bill or which offer applies.

There are **135 starting meters** with guidance, plus 93 optional charges across 38 guides. For 33 guides, resource counts need review before use as billing quantities. The original count stays in the workbook. Other products need a confirmed meter and quote. Full automatic pricing remains open.

## What the checks establish

- The [calculation and CSV tests](catalog-costs.test.js) cover all 135 starting meters with fictional rates, incomplete inputs, saved plans and reordered returns.
- The [browser workbook check](check_catalog.py) covers all 135 starting meters in one editable Excel file. [Additional browser tests](check_browser.py) exercise 10,000 rows.
- [List checks](plan-sheet.test.js) cover the full name index, unlisted products, every related charge, capacity checks and incomplete imports. The [mobile browser check](check_sheet.py) prices a mixed seven-row workbook and returns it twice to both a blank and an existing plan.
- **Quote** means a user supplies the unit price. **Retail lookup** means the estimator can select a matching Microsoft retail rate within the stated scope. These labels describe implemented paths. A quote entry does not establish that Microsoft has no public rate.
- The last column lists checks still left to the user. A priced row covers its own meter. It cannot establish that a deployment includes all required charges.

## When a service is ready

1. Confirm billing units, related charges and shared allowances for the supported scenario using current Microsoft guidance. Show limitations in the editor.
2. Verify a retail match when available or document why an authorized quote is needed. Preserve price context and flag stale, ambiguous or missing answers before presenting a final estimate.
3. Test a worked estimate with independent expected amounts. Repeat the import after editing and reordering. Check row identity, dates, units, sources, blanks and zeros.
4. Pass the browser workflow on the deployed site and record the supported scenario and remaining exceptions here.

## Guide inventory

Each service name links to its Microsoft reference. Regenerate this file with `node service-coverage.js` after changing a guide or pricing path.

### AI (13)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [AI Content Safety](https://azure.microsoft.com/en-us/pricing/details/content-safety/) | Standard text analysis | 1K text records | Quote | Enter separately | Use the image meter for image analysis. Check which safety checks your model deployment already includes. |
| [AI Content Understanding](https://azure.microsoft.com/en-us/pricing/details/content-understanding/) | Standard document extraction | 1K pages | Quote | Enter separately | Add context processing and generative model tokens separately. Audio and video use time-based meters. |
| [AI Document Intelligence](https://azure.microsoft.com/en-us/pricing/details/document-intelligence/) | S0 prebuilt invoice | 1K pages | Quote | Enter separately | Separate batch jobs, custom models and add-ons such as query fields. |
| [AI Language](https://azure.microsoft.com/en-us/pricing/details/language/) | Standard sentiment analysis | 1K text records | Quote | Enter separately | Count other features separately, even when the same request runs several analyses. |
| [AI Search](https://azure.microsoft.com/en-us/pricing/details/search/) | Standard S1 dedicated | search unit-hour | Quote | Enter separately | Check search units per service. Multiply the replica count by the partition count. Split periods with different capacity. Add semantic ranking, image extraction and model usage separately. |
| [AI Speech](https://azure.microsoft.com/en-us/pricing/details/speech/) | Standard real-time transcription | audio hour | Quote | Enter separately | Price batch transcription, speech synthesis and custom endpoint hosting separately. |
| [AI Translator](https://azure.microsoft.com/en-us/pricing/details/translator/) | S1 standard text translation | million characters | Quote | Enter separately | Separate document translation, custom model training and hosting. |
| [AI Video Indexer](https://azure.microsoft.com/en-us/pricing/details/video-indexer/) | Standard video indexing | input minute | Quote | Enter separately | Check audio analysis and storage costs separately. Match the rate to the selected analysis level. |
| [AI Vision](https://azure.microsoft.com/en-us/pricing/details/computer-vision/) | S1 image analysis | 1K transactions | Quote | Enter separately | Check the feature group and volume band. Separate image analysis from text recognition. |
| [Bot Service](https://azure.microsoft.com/en-us/pricing/details/bot-services/) | S1 premium channels | 1K messages | Quote | Enter separately | Exclude standard channels from this meter. Add app hosting and AI calls separately. |
| [Foundry Agent Service](https://azure.microsoft.com/en-us/pricing/details/foundry-agent-service/) | Hosted agent CPU | vCPU-hour | Quote | Enter separately | Add memory in GiB-hours, model tokens and any separately billed tools. |
| [Machine Learning](https://azure.microsoft.com/en-us/pricing/details/machine-learning/) | Training compute VM | node-hour | Quote | Enter separately | Count allocated compute nodes in each workspace. Group nodes by size and runtime. Use the underlying VM rate once. Add storage, registry and endpoint compute where applicable. |
| [OpenAI](https://azure.microsoft.com/en-us/pricing/details/azure-openai/) | Global Standard text input | million uncached input tokens | Quote | Output tokens (million output tokens), Cached input tokens (million cached input tokens) | Match the model, version and deployment type. Add separate rows for cached input and output tokens. |

### Analytics (14)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Data Explorer](https://azure.microsoft.com/en-us/pricing/details/data-explorer/) | Production engine markup | vCore-hour | Quote | Enter separately | This row covers the production markup only. Add engine and data management VMs, storage and network charges. |
| [Data Factory](https://azure.microsoft.com/en-us/pricing/details/data-factory/data-pipeline/) | Azure integration runtime | 1K orchestration runs | Quote | Copy activity data movement (DIU-hour), Mapping data flows (vCore-hour) | Add activity execution, data movement and mapping data flows separately. Match each runtime to its own price. |
| [Data Share](https://azure.microsoft.com/en-us/pricing/details/data-share/) | Snapshot sharing | dataset-snapshot | Quote | Enter separately | Exclude in-place shares. Add snapshot execution vCore-hours and check destination storage and transfer charges. |
| [Databricks](https://azure.microsoft.com/en-us/pricing/details/databricks/) | Premium, classic Jobs Compute | DBU | Quote | Enter separately | For classic clusters, include the driver and worker VMs, disks and networking. Check serverless rates separately. |
| [Event Hubs](https://azure.microsoft.com/en-us/pricing/details/event-hubs/) | Standard | throughput unit-hour | Quote | Ingress events (million ingress events), Capture (throughput unit-month) | All hubs share the namespace capacity. Add ingress events, Capture and destination storage when applicable. |
| [HDInsight](https://azure.microsoft.com/en-us/pricing/details/hdinsight/) | Spark worker node | node-hour | Quote | Enter separately | Count nodes in each cluster. Separate workers and other roles by VM size. Include head and coordination nodes on their own rows. Check attached disks, data storage and add-ons. |
| [Microsoft Fabric](https://azure.microsoft.com/en-us/pricing/details/microsoft-fabric/) | F2, pay as you go | capacity-hour | Quote | Enter separately | Match the price to the whole F size. Check OneLake storage, outstanding usage at pause and Power BI licenses. |
| [Microsoft Purview](https://learn.microsoft.com/en-us/purview/data-governance-billing) | Unified Catalog | governed asset-day | Quote | Enter separately | Use governed assets only. Check data quality processing and other data governance charges separately. |
| [Power BI Embedded](https://azure.microsoft.com/en-us/pricing/details/power-bi-embedded/) | A1 | node-hour | Quote | Enter separately | Shared reports use the same node. Check publishing licenses and any charges for the underlying data source. |
| [Power BI Pro](https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi/pricing) | Pro, annual commitment | user-month | Quote | Enter separately | Count tenants here. Enter paid user-months per tenant as usage. Exclude licenses included in existing subscriptions. Separate Premium Per User licenses and shared capacity. |
| [Stream Analytics](https://azure.microsoft.com/en-us/pricing/details/stream-analytics/) | Standard V2 | SU-hour | Quote | Enter separately | Check the V2 usage bands. Price the input stream and output destinations separately. |
| [Synapse Analytics](https://azure.microsoft.com/en-us/pricing/details/synapse-analytics/) | Serverless SQL pool | TB processed | Quote | Enter separately | Check minimum data processed per query. Add storage, pipelines, Spark and dedicated pool compute on separate rows. |
| [Synapse Dedicated SQL Pool](https://azure.microsoft.com/en-us/pricing/details/synapse-analytics/) | DW100c | pool-hour | Quote | Enter separately | Use the hourly price for the entire performance level. Include storage during pauses and check backup charges. |
| [Synapse Spark Pool](https://azure.microsoft.com/en-us/pricing/details/synapse-analytics/) | Memory optimized | vCore-hour | Quote | Enter separately | Include driver and worker cores. Add lake storage and any separate pipeline runs. |

### Compute (14)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Azure Local](https://azure.microsoft.com/en-us/pricing/details/azure-local/) | Service fee | physical core-month | Quote | Enter separately | Check the physical core inventory of the hosts in each cluster. Enter the core count. Check hardware costs, license benefits and any included guest rights. |
| [Batch](https://azure.microsoft.com/en-us/pricing/details/batch/) | Pool VM | node-hour | Quote | Enter separately | Count allocated nodes across the account’s pools. Separate VM sizes and runtimes. Use the VM rate for the node. Split spot nodes, disks and storage from regular compute. |
| [Container Apps](https://azure.microsoft.com/en-us/pricing/details/container-apps/) | Consumption · active CPU | vCPU-second | Quote | Memory (GiB-second), Requests (million requests), Log ingestion (GB) | Check idle CPU, memory, requests and any shared monthly grants separately. |
| [Container Instances](https://azure.microsoft.com/en-us/pricing/details/container-instances/) | CPU duration | vCPU-second | Quote | Container group memory (GB-second), Log ingestion (GB) | Separate memory and any OS surcharge. Check rounding for the requested cores. |
| [Container Registry](https://azure.microsoft.com/en-us/pricing/details/container-registry/) | Standard | day | Quote | Excess image storage (GB-day), Build tasks (CPU-second), Outbound bandwidth (GB) | Include extra storage and transfer separately. |
| [Dedicated Host](https://azure.microsoft.com/en-us/pricing/details/virtual-machines/dedicated-host/) | Physical host | host-hour | Quote | Enter separately | Check the host family and software licensing. Avoid duplicating compute for hosted VMs. |
| [Functions](https://azure.microsoft.com/en-us/pricing/details/functions/) | Consumption | million executions | Quote | Execution time (GB-second), Log ingestion (GB), Outbound bandwidth (GB) | Use millions of executions here. Enter GB-seconds as a second charge. |
| [Kubernetes Service](https://azure.microsoft.com/en-us/pricing/details/kubernetes-service/) | Standard | cluster-hour | Quote | Worker node VMs (hour), Managed disks (disk-month), Load balancing rules (rule-hour), Public IP addresses (address-hour), Log ingestion (GB), Outbound bandwidth (GB) | Use this row for the cluster tier. Add worker VMs, disks and load balancing separately. |
| [Red Hat OpenShift](https://azure.microsoft.com/en-us/pricing/details/openshift/) | Worker license | 4 vCPU-hour | Quote | Enter separately | Count worker pools in each cluster. Enter the usage for one pool at a time. Check the license unit. Price worker infrastructure, control plane and storage separately. |
| [Service Fabric](https://azure.microsoft.com/en-us/pricing/details/service-fabric/) | Cluster VM | node-hour | Quote | Enter separately | Count nodes inside each cluster. Group nodes by VM size and runtime. Use the backing VM price only once. Review disks, public IPs and load balancing. |
| [Virtual Desktop](https://azure.microsoft.com/en-us/pricing/details/virtual-desktop/) | Session host compute | VM-hour | Quote | Enter separately | Count session host VMs in each host pool. Check the scaling schedule. Check access rights, external user fees and profile storage. Avoid counting the host VMs twice. |
| [Virtual Machine Scale Sets](https://azure.microsoft.com/en-us/pricing/details/virtual-machine-scale-sets/) | VM compute | instance-hour | Quote | Managed disks (disk-month), Load balancing rules (rule-hour), Outbound bandwidth (GB), Log ingestion (GB) | Count VM instances inside each scale set. Group instances with similar runtimes. Use the underlying VM rate. Count each instance once and check attached disks and networking. |
| [Virtual Machines](https://azure.microsoft.com/en-us/pricing/details/virtual-machines/linux/) | Standard_D2s_v5 | hour | Hourly Linux retail lookup or quote | Managed disks (disk-month), Outbound bandwidth (GB), Backup protection (instance-month), Software licensing (licensed VM-hour), Log ingestion (GB) | Enter active hours per machine. Add disks, licensing and network charges separately. |
| [VMware Solution](https://azure.microsoft.com/en-us/pricing/details/azure-vmware/) | Private cloud node | node-hour | Quote | Enter separately | Count provisioned nodes in each private cloud. Separate different node types. Confirm license coverage, node minimums and any dedicated connectivity. |

### Databases (10)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Cache for Redis](https://azure.microsoft.com/en-us/pricing/details/cache/) | Standard C1 | cache-hour | Quote | Enter separately | Check the retirement schedule for your tier. Add a Managed Redis row for any overlap during migration. |
| [Cosmos DB](https://azure.microsoft.com/en-us/pricing/details/cosmos-db/) | Provisioned | 100 RU/s-hour | Quote | Transactional storage (GB-month of data), Analytical storage (GB-month of analytical data) | Check provisioned throughput for each account. Enter the number of 100 RU/s blocks. Match the throughput unit to the offer and account for each region. |
| [DocumentDB](https://azure.microsoft.com/en-us/pricing/details/documentdb/) | M30 | node-hour | Quote | Enter separately | Check each database cluster’s node count. Group nodes by tier and runtime. Use the node price for your availability configuration. Add provisioned storage per node and any regional replicas. |
| [Managed Instance for Apache Cassandra](https://azure.microsoft.com/en-us/pricing/details/managed-instance-apache-cassandra/) | D2s v4 | node-hour | Quote | Enter separately | Count Cassandra nodes across the cluster’s data centers. Separate VM sizes. Include all data centers. Add attached disks and inter-region traffic separately. |
| [Managed Redis](https://azure.microsoft.com/en-us/pricing/details/managed-redis/) | Balanced B3, high availability | cache-hour | Quote | Enter separately | Use a cache rate that includes the selected node count. Price each geo-replicated cache in its own region. |
| [MySQL Flexible Server](https://azure.microsoft.com/en-us/pricing/details/mysql/flexible-server/) | Burstable B1ms | server-hour | Quote | Provisioned storage (GB-month of data), Excess backup storage (GB-month of backup) | Include provisioned storage during stops. Check backup, I/O and replica charges separately. |
| [PostgreSQL Flexible Server](https://azure.microsoft.com/en-us/pricing/details/postgresql/flexible-server/) | Burstable B2ats v2 | server-hour | Quote | Provisioned storage (GiB-month of data), Excess backup storage (GiB-month of backup) | Use the rate for the whole server size. Add provisioned storage, excess backup storage and read replicas. |
| [SQL Database](https://azure.microsoft.com/en-us/pricing/details/azure-sql-database/single/) | General Purpose | database-hour | Quote | Data storage (GB-month of data), Excess backup storage (GB-month of backup) | Use the unit on your quote. Separate compute, backup and data storage. |
| [SQL Elastic Pool](https://azure.microsoft.com/en-us/pricing/details/azure-sql-database/elastic/) | Standard, 100 eDTUs | pool-hour | Quote | Pool data storage (GB-month of data), Excess backup storage (GB-month of backup) | Exclude pooled databases from standalone compute rows. Check storage beyond the pool allowance. |
| [SQL Managed Instance](https://azure.microsoft.com/en-us/pricing/details/azure-sql-managed-instance/single/) | General Purpose, 8 vCores | instance-hour | Quote | Data storage (GB-month of data), Excess backup storage (GB-month of backup) | Match the whole instance rate to your SQL license benefit. Check data storage, backup retention and failover instances. |

### Developer tools (6)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Azure DevOps](https://azure.microsoft.com/en-us/pricing/details/devops/) | Basic access | user-month | Quote | Enter separately | Separate Test Plans access and additional pipeline capacity. Review any included seats. |
| [Azure Pipelines](https://azure.microsoft.com/en-us/pricing/details/devops/) | Additional parallel job | job-month | Quote | Enter separately | Count organizations here. Enter paid parallel jobs per organization as usage. Split hosted and self-hosted jobs. Check whether you are on a metered build plan instead. |
| [Chaos Studio](https://azure.microsoft.com/en-us/pricing/details/chaos-studio/) | Experiment actions | action-minute | Quote | Enter separately | Check the target resources and any monitoring or traffic generated by the experiment. |
| [DevTest Labs](https://azure.microsoft.com/en-us/pricing/details/devtest-lab/) | Lab VM | VM-hour | Quote | Enter separately | Count the VMs in each lab. Group machines by size and runtime. Use the underlying VM price. Check disks and custom images separately. |
| [Load Testing](https://azure.microsoft.com/en-us/pricing/details/load-testing/) | Load test | virtual user-hour | Quote | Enter separately | Check engine minimums and volume bands. Browser testing is a separate meter. |
| [Test Plans](https://azure.microsoft.com/en-us/pricing/details/devops/) | Basic + Test Plans | user-month | Quote | Enter separately | Count organizations here. Enter paid user-months per organization as usage. Exclude the same users from the Basic-only row. |

### Identity (4)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Entra Domain Services](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-ds/) | Standard | domain-hour | Quote | Enter separately | Check additional replica sets and charges for the load balancer and IP address. |
| [Entra External ID](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/) | Basic | monthly active user | Quote | Enter separately | Apply the eligible allowance once at its billing scope. Check SMS and premium add-ons separately. |
| [Entra ID](https://www.microsoft.com/en-us/security/microsoft-entra-pricing) | P1 | user-month | Quote | Enter separately | Check Microsoft 365 entitlements before buying extra seats. Match the rate to the commitment term. |
| [Entra Workload ID](https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-faqs) | Premium | identity-month | Quote | Enter separately | Exclude managed identities and Microsoft apps. Check any separate user licenses for access reviewers. |

### IoT (8)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Device Registry](https://azure.microsoft.com/en-us/pricing/details/iot-operations/) | IoT Operations registered asset | asset-hour | Quote | Enter separately | Price registered devices and IoT Operations nodes on their own meters. |
| [Device Update for IoT Hub](https://azure.microsoft.com/en-us/pricing/details/iot-hub/) | Standard device charge | device-month | Quote | Enter separately | Check the managed device inventory for each account. Count each device once. Add the tenant charge for each Device Update instance and the associated IoT Hub capacity. |
| [Digital Twins](https://azure.microsoft.com/en-us/pricing/details/digital-twins/) | Twin operations | million operations | Quote | Enter separately | Record messages and query units separately. Check how payload size affects metered operations. |
| [IoT Central](https://azure.microsoft.com/en-us/pricing/details/iot-central/) | Standard tier 1 | device-month | Quote | Enter separately | Count active devices in each application. Check which devices were active for only part of the month. Check the app’s included devices and shared message allocation. Add excess messages separately. |
| [IoT Hub](https://azure.microsoft.com/en-us/pricing/details/iot-hub/) | Standard S1 | hub unit-month | Quote | Enter separately | Check provisioned hub units in each hub’s scale settings. Group units by tier. Check throughput limits as well as daily volume. Price provisioning and device updates separately. |
| [IoT Hub Device Provisioning Service](https://azure.microsoft.com/en-us/pricing/details/iot-hub/) | S1 provisioning | 1K operations | Quote | Enter separately | Include devices that reconnect through provisioning. Use the IoT Hub row for hub capacity. |
| [IoT Operations](https://azure.microsoft.com/en-us/pricing/details/iot-operations/) | Essentials | node-hour | Quote | Enter separately | Count nodes running IoT Operations for each instance. Group nodes by runtime. Separate Device Registry charges and underlying cluster infrastructure. |
| [Maps](https://azure.microsoft.com/en-us/pricing/details/azure-maps/) | Gen2 routing | 1K transactions | Quote | Enter separately | Check the routing allowance and volume band. Price map tiles, traffic and search separately. |

### Management (11)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Application Insights](https://azure.microsoft.com/en-us/pricing/details/monitor/) | Telemetry ingestion | GB | Quote | Additional log retention (GB-month retained) | Check for duplicate workspace charges, data retention and availability tests. |
| [Automation](https://azure.microsoft.com/en-us/pricing/details/automation/) | Process automation | job minute | Quote | Enter separately | Check any shared allowance and account for configuration management separately. |
| [Azure Arc](https://azure.microsoft.com/en-us/pricing/details/azure-arc/) | Essential Machine Management | server-month | Quote | Enter separately | Verify benefits and included management features before adding separate charges. |
| [Azure Migrate](https://azure.microsoft.com/en-us/pricing/details/azure-migrate/) | Extended server replication | instance-month | Quote | Enter separately | Count servers being replicated in each project. Check the dates for each group. Verify whether any replication fee applies. Check appliance resources and storage separately. |
| [Backup](https://azure.microsoft.com/en-us/pricing/details/backup/) | Protected instance | instance-month | Quote | Vault storage (GB-month of backup) | Check capacity bands. Add backup storage and replication as separate charges. |
| [Log Analytics](https://azure.microsoft.com/en-us/pricing/details/monitor/) | Ingestion | GB | Quote | Additional log retention (GB-month retained), Log data export (GB exported) | Use monthly ingested GB. Add retention beyond the included period separately. |
| [Managed Grafana](https://azure.microsoft.com/en-us/pricing/details/managed-grafana/) | Standard unit | unit-hour | Quote | Enter separately | Check the number of Standard units provisioned in each workspace. Check zone redundancy, user charges and data source costs separately. |
| [Managed Prometheus](https://azure.microsoft.com/en-us/pricing/details/monitor/) | Metrics ingestion | 10M samples | Quote | Enter separately | Check samples processed by queries and separate log ingestion. |
| [Monitor](https://azure.microsoft.com/en-us/pricing/details/monitor/) | Analytics Logs ingestion | GB | Quote | Additional log retention (GB-month retained), Log data export (GB exported) | Check retention and export. Exclude overlapping Log Analytics or Application Insights rows. |
| [Site Recovery](https://azure.microsoft.com/en-us/pricing/details/site-recovery/) | Protected instance | instance-month | Quote | Enter separately | Confirm any initial exemption. Check replica storage, transfers and test failover compute. |
| [Update Manager](https://azure.microsoft.com/en-us/pricing/details/azure-update-management-center/) | Arc-enabled server | server-day | Quote | Enter separately | Check which servers are covered by other licenses or management benefits. |

### Networking (20)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Application Gateway](https://azure.microsoft.com/en-us/pricing/details/application-gateway/) | Standard_v2 | gateway-hour | Quote | Gateway capacity (capacity unit-hour), Public IP addresses (address-hour), Log ingestion (GB) | Check for both fixed hourly and variable capacity charges. |
| [Application Gateway for Containers](https://azure.microsoft.com/en-us/pricing/details/application-gateway/) | Gateway without WAF | gateway-hour | Quote | Frontends (frontend-hour), Associations (association-hour), Gateway capacity (capacity unit-hour) | Add frontends, associations and capacity units. Use the WAF meters for protected deployments. |
| [Bandwidth](https://azure.microsoft.com/en-us/pricing/details/bandwidth/) | Internet outbound | GB | Quote | Enter separately | Enter gross outbound traffic. Assign an eligible shared allowance once across all rows. |
| [Bastion](https://azure.microsoft.com/en-us/pricing/details/azure-bastion/) | Standard base | host-hour | Quote | Additional instances (instance-hour), Outbound bandwidth (GB) | Check the instance count included in the base fee. Add extra instances and outbound transfer. |
| [DNS](https://azure.microsoft.com/en-us/pricing/details/dns/) | Hosted DNS zone | zone-month | Quote | DNS queries (million queries) | Add DNS queries using the subscription total. A zone can hold many records. |
| [DNS Private Resolver](https://azure.microsoft.com/en-us/pricing/details/dns/) | Inbound endpoint | endpoint-month | Quote | Forwarding rulesets (ruleset-month) | Price outbound endpoints and forwarding rulesets separately. Check any linked private DNS zones. |
| [ExpressRoute](https://azure.microsoft.com/en-us/pricing/details/expressroute/) | Standard 1 Gbps metered | circuit-month | Quote | Enter separately | Include provider fees, gateways and metered outbound data. Check the location’s pricing zone. |
| [ExpressRoute Gateway](https://azure.microsoft.com/en-us/pricing/details/expressroute/) | ErGw1AZ | gateway-hour | Quote | Enter separately | Add circuit fees separately. Check scale units if you use a scalable gateway. |
| [Front Door](https://azure.microsoft.com/en-us/pricing/details/frontdoor/) | Standard base fee | profile-month | Quote | Requests (10K requests), Edge to client transfer (GB to client), Edge to origin transfer (GB to origin) | Add requests and transfer from the edge to clients and origins by billing zone. |
| [Load Balancer](https://azure.microsoft.com/en-us/pricing/details/load-balancer/) | Standard | rule-hour | Quote | Data processing (GB processed), Public IP addresses (address-hour), Outbound bandwidth (GB) | Count billable rules across the load balancers. Check whether the quoted rate covers a bundle. Add billable data processing separately and check rule bundles. |
| [NAT Gateway](https://azure.microsoft.com/en-us/pricing/details/azure-nat-gateway/) | Standard | gateway-hour | Quote | Data processing (GB processed), Public IP addresses (address-hour), Outbound bandwidth (GB) | Add processed GB, public IP addresses and applicable outbound bandwidth. |
| [Network Watcher](https://azure.microsoft.com/en-us/pricing/details/network-watcher/) | Virtual network flow logs | GB | Quote | Enter separately | Count virtual networks with flow logs. Use the log volume per network. Apply the eligible allowance once. Add storage and any Traffic Analytics processing. |
| [Private Link](https://azure.microsoft.com/en-us/pricing/details/private-link/) | Private endpoint | endpoint-hour | Quote | Inbound processing (GB processed inbound), Outbound processing (GB processed outbound) | Add inbound and outbound processing by volume band. Check private DNS and transfer charges. |
| [Public IP](https://azure.microsoft.com/en-us/pricing/details/ip-addresses/) | Standard static IPv4 | address-hour | Quote | Enter separately | Match the address family and SKU. Check prefix billing before counting addresses from a reserved range. |
| [Route Server](https://azure.microsoft.com/en-us/pricing/details/route-server/) | Route Server deployment | server-hour | Quote | Enter separately | Check additional routing infrastructure units, route maps and connection charges. |
| [Traffic Manager](https://azure.microsoft.com/en-us/pricing/details/traffic-manager/) | DNS queries | million queries | Quote | Enter separately | Check volume bands and add monitored endpoints, HTTPS probes and fast health checks as applicable. |
| [Virtual Network Manager](https://azure.microsoft.com/en-us/pricing/details/virtual-network-manager/) | Virtual network billing | network-hour | Quote | Enter separately | Count networks managed by each manager. Check the scope of deployed configurations. Confirm whether your manager bills per network or subscription. Check IP address management separately. |
| [Virtual Network Peering](https://azure.microsoft.com/en-us/pricing/details/virtual-network/) | Regional peering outbound | GB | Quote | Enter separately | Count source networks. Combine each network’s outbound GB across its regional peers. Count inbound GB at the destination separately. Global peering rates depend on the zones at each end. |
| [Virtual WAN](https://azure.microsoft.com/en-us/pricing/details/virtual-wan/) | Standard virtual hub | hub-hour | Quote | Enter separately | Count the standard virtual hubs in each WAN. Separate hubs by region. Add hub processing, gateway scale units, branch connections and any firewall deployments. |
| [VPN Gateway](https://azure.microsoft.com/en-us/pricing/details/vpn-gateway/) | VpnGw1AZ | gateway-hour | Quote | Enter separately | Check extra site-to-site tunnels, point-to-site connections and outbound traffic. |

### Security (10)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Confidential Ledger](https://azure.microsoft.com/en-us/pricing/details/confidential-ledger/) | Ledger instance | instance-hour | Quote | Enter separately | Check the storage allowance and add GB-months above it. |
| [DDoS Protection](https://azure.microsoft.com/en-us/pricing/details/ddos-protection/) | Network Protection | plan-month | Quote | Enter separately | Add protected public IPs above the plan allowance. Per-IP protection uses a different meter. |
| [Defender for Cloud](https://azure.microsoft.com/en-us/pricing/details/defender-for-cloud/) | Defender for Servers Plan 1 | server-hour | Quote | Enter separately | Match the hourly rate to the server plan. Price database, storage and container protection separately. |
| [DNS Security Policy](https://azure.microsoft.com/en-us/pricing/details/dns/) | Queries with rules configured | million queries | Quote | Enter separately | Add domain list charges and any separate DNS hosting or resolver fees. |
| [Firewall](https://azure.microsoft.com/en-us/pricing/details/azure-firewall/) | Standard | deployment-hour | Quote | Data processing (GB processed), Log ingestion (GB) | Add processed GB, capacity units for prescaling and log ingestion. |
| [Firewall Manager](https://azure.microsoft.com/en-us/pricing/details/firewall-manager/) | Policy Analytics | policy-month | Quote | Enter separately | This covers analytics only. Check regional policy fees, firewall deployment and processing separately. |
| [Key Vault](https://azure.microsoft.com/en-us/pricing/details/key-vault/) | Standard | 10K operations | Quote | Enter separately | Enter groups of operations in the exact units billed. |
| [Managed HSM](https://azure.microsoft.com/en-us/pricing/details/key-vault/) | Standard B1 | pool-hour | Quote | Enter separately | Check additional regions and backup storage. Keep ordinary Key Vault operations on separate rows. |
| [Microsoft Sentinel](https://azure.microsoft.com/en-us/pricing/details/azure-sentinel/) | Analytics pay-as-you-go | GB | Quote | Enter separately | Simplified rates include Log Analytics ingestion for the same data. Check retention and data lake costs separately. |
| [Web Application Firewall](https://azure.microsoft.com/en-us/pricing/details/web-application-firewall/) | Application Gateway WAF_v2 | gateway-hour | Quote | Gateway capacity (capacity unit-hour), Log ingestion (GB) | Count the fixed gateway fee only once. Add capacity units and use Front Door pricing for edge WAF. |

### Storage (11)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [Azure Files](https://azure.microsoft.com/en-us/pricing/details/storage/files/) | Provisioned v2, SSD LRS | GiB-month | Quote | Enter separately | Use the provisioned v2 storage rate. Add provisioned IOPS, throughput and any excess snapshot storage. |
| [Blob Storage](https://azure.microsoft.com/en-us/pricing/details/storage/blobs/) | Hot LRS | GB-month | Quote | Read operations (10K read operations), Write operations (10K write operations), Data retrieval (GB retrieved), Outbound bandwidth (GB) | Use average stored GB. Model read, write and retrieval charges separately. |
| [Data Lake Storage](https://azure.microsoft.com/en-us/pricing/details/storage/data-lake/) | Gen2 Hot LRS | GB-month | Quote | Read operations (10K read operations), Write operations (10K write operations), Data retrieval (GB retrieved), Outbound bandwidth (GB) | Exclude these bytes from Blob Storage totals. Check read, write, directory and retrieval charges by tier. |
| [Disk Snapshots](https://azure.microsoft.com/en-us/pricing/details/managed-disks/) | Incremental snapshot, Standard LRS | GB-month | Quote | Enter separately | Count distinct source disks. Include the stored snapshots for each disk in its usage. Include the initial used blocks and subsequent changes. Keep the provisioned source disk on its own row. |
| [Elastic SAN](https://azure.microsoft.com/en-us/pricing/details/elastic-san/) | Premium base unit, LRS | GiB-month | Quote | Enter separately | Use a separate rate for capacity-only units. Count the SAN once across all volumes. |
| [File Sync](https://azure.microsoft.com/en-us/pricing/details/storage/files/) | Registered server | server-month | Quote | Enter separately | Apply the included server once per Storage Sync Service. Add Azure Files storage, file operations and outbound traffic. |
| [Managed Disks](https://azure.microsoft.com/en-us/pricing/details/managed-disks/) | P10 LRS | disk-month | Quote | Disk transactions (10K transactions), Snapshot storage (GB-month) | Use the provisioned disk tier and months per disk. Add operations separately. |
| [NetApp Files](https://azure.microsoft.com/en-us/pricing/details/netapp/) | Standard capacity pool | GiB-month | Quote | Enter separately | Count provisioned capacity once per pool across all volumes. Check backup, replication and cool access charges. |
| [OneLake](https://azure.microsoft.com/en-us/pricing/details/microsoft-fabric/) | Hot storage | GB-month | Quote | Enter separately | Check separate rates for other storage tiers and redundancy. Track Fabric compute capacity on another row. |
| [Queue Storage](https://azure.microsoft.com/en-us/pricing/details/storage/queues/) | General Purpose v2, Class 1 | 10K operations | Quote | Class 2 operations (10K Class 2 operations), Message storage (GB-month), Outbound bandwidth (GB) | Separate Class 2 reads, including polling requests. Add stored message data and outbound transfer. |
| [Table Storage](https://azure.microsoft.com/en-us/pricing/details/storage/tables/) | General Purpose v2, LRS | GB-month | Quote | Table transactions (10K transactions), Outbound bandwidth (GB) | Add transactions and transfer separately. Check that the tables use Azure Storage instead of the Cosmos DB Table API. |

### Web & integration (14)

| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |
| --- | --- | --- | --- | --- | --- |
| [API Management](https://azure.microsoft.com/en-us/pricing/details/api-management/) | Consumption | 10K API operations | Quote | Enter separately | Apply the subscription allowance once. Use the matching capacity meter for dedicated tiers. |
| [App Configuration](https://azure.microsoft.com/en-us/pricing/details/app-configuration/) | Standard | store-day | Quote | Enter separately | Check the daily request allowance and add excess requests and replicas separately. |
| [App Service](https://azure.microsoft.com/en-us/pricing/details/app-service/linux/) | P1v3 | instance-hour | Quote | Outbound bandwidth (GB), Log ingestion (GB) | Count running plan instances. Several apps can share one plan, and a plan can scale out. Charge each plan instance once, even if several apps share it. |
| [Communication Services](https://azure.microsoft.com/en-us/pricing/details/communication-services/) | Voice and video over IP | user-minute | Quote | Enter separately | Check Teams participant eligibility. Separate phone calls, recording, messages and email. |
| [Event Grid](https://azure.microsoft.com/en-us/pricing/details/event-grid/) | Basic | million operations | Quote | Enter separately | Include retries and delivery to multiple subscribers. Standard namespaces have separate throughput charges. |
| [Fluid Relay](https://azure.microsoft.com/en-us/pricing/details/fluid-relay/) | Operations in | million inbound operations | Quote | Enter separately | Add outbound operations, client connectivity minutes and stored data separately. |
| [Integration Accounts](https://azure.microsoft.com/en-us/pricing/details/logic-apps/) | Standard integration account | account-hour | Quote | Enter separately | Count each account once. Add Logic Apps executions and connector calls separately. |
| [Logic Apps](https://azure.microsoft.com/en-us/pricing/details/logic-apps/) | Consumption built-in actions | action execution | Quote | Enter separately | Include billable triggers. Price managed connector calls and data retention separately. |
| [Notification Hubs](https://azure.microsoft.com/en-us/pricing/details/notification-hubs/) | Standard base charge | namespace-month | Quote | Enter separately | Check the push allowance across the subscription for this tier. Price additional pushes by volume band. |
| [Relay](https://azure.microsoft.com/en-us/pricing/details/service-bus/) | Hybrid Connections | listener-month | Quote | Enter separately | Count connected listener instances across the namespace’s hybrid connections. Check partial connection time and data transfer above the included amount for each listener. |
| [Service Bus](https://azure.microsoft.com/en-us/pricing/details/service-bus/) | Standard | namespace-hour | Quote | Messaging operations (million operations) | Choose the billed unit for your tier. Account for any separately charged operations. |
| [SignalR Service](https://azure.microsoft.com/en-us/pricing/details/signalr-service/) | Standard | unit-day | Quote | Enter separately | Check provisioned SignalR units per resource. Split out periods with different capacity. Check outbound messages against the daily allowance per unit. A broadcast can reach many connections. |
| [Static Web Apps](https://azure.microsoft.com/en-us/pricing/details/app-service/static/) | Standard | app-month | Quote | Enter separately | Check shared bandwidth overage, enterprise edge and any linked backend charges. |
| [Web PubSub](https://azure.microsoft.com/en-us/pricing/details/web-pubsub/) | Standard | unit-day | Quote | Enter separately | Count provisioned units across resources. Check the scale history. Check billable message volume and daily allowances. Large payloads can count as multiple messages. |
