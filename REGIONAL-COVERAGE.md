# Regional retail checks

**2026-12-16 UTC** · 81 starting offers × 60 public regions. 50 other starting offers use fixed billing locations. 4 require quotes or exact meter IDs.

A match means the planner accepted the example's public USD consumption schedule on that date and reproduced its cost. It cannot establish capacity, service availability, subscription eligibility or a current price. Check restrictions, previews, deployment options and all related charges separately. Government, DoD and China use separate price lists.

Run `python check_guide_regions.py --live` with Node.js to repeat the audit. Add `--write` to refresh this file and [the website metadata](docs/guide-regions.js). Use `--live --retry --write` to retry unchecked offers from the same UTC day. Only catalog dimensions are sent to the [Microsoft Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices). Prices and raw responses stay in memory. A fixed offer never inherits a different region's result.

- **Verified** means that the individual and bulk match agreed, the independent calculation agreed to the cent, and the CSV return, saved plan and expiry checks passed.
- **Missing** means the complete response contained no matching service, product, SKU and meter for the requested location.
- **Held** means the location is outside the planner's verified scope or the response failed validation. This includes incomplete, conflicting or expired evidence.
- **Unchecked** means no usable response was obtained. Retry before relying on the lookup. Never assume a missing price is zero.

## Public regions

| ARM code | Verified | Missing | Held | Unchecked |
| --- | ---: | ---: | ---: | ---: |
| **Total** | 3783 | 730 | 347 | 0 |
| australiacentral | 56 | 20 | 5 | 0 |
| australiacentral2 | 54 | 21 | 6 | 0 |
| australiaeast | 77 | 1 | 3 | 0 |
| australiasoutheast | 66 | 13 | 2 | 0 |
| austriaeast | 52 | 23 | 6 | 0 |
| belgiumcentral | 53 | 23 | 5 | 0 |
| brazilsouth | 72 | 5 | 4 | 0 |
| brazilsoutheast | 48 | 23 | 10 | 0 |
| canadacentral | 75 | 3 | 3 | 0 |
| canadaeast | 70 | 9 | 2 | 0 |
| centralindia | 70 | 7 | 4 | 0 |
| centralus | 74 | 3 | 4 | 0 |
| chilecentral | 52 | 24 | 5 | 0 |
| denmarkeast | 48 | 25 | 8 | 0 |
| eastasia | 71 | 5 | 5 | 0 |
| eastus | 80 | 1 | 0 | 0 |
| eastus2 | 77 | 0 | 4 | 0 |
| francecentral | 71 | 5 | 5 | 0 |
| francesouth | 57 | 19 | 5 | 0 |
| germanynorth | 55 | 20 | 6 | 0 |
| germanywestcentral | 71 | 5 | 5 | 0 |
| indiasouthcentral | 50 | 27 | 4 | 0 |
| indonesiacentral | 55 | 22 | 4 | 0 |
| israelcentral | 55 | 16 | 10 | 0 |
| italynorth | 61 | 10 | 10 | 0 |
| japaneast | 75 | 2 | 4 | 0 |
| japanwest | 68 | 9 | 4 | 0 |
| koreacentral | 69 | 7 | 5 | 0 |
| koreasouth | 59 | 18 | 4 | 0 |
| malaysiawest | 58 | 17 | 6 | 0 |
| mexicocentral | 55 | 14 | 12 | 0 |
| newzealandnorth | 55 | 22 | 4 | 0 |
| northcentralus | 70 | 9 | 2 | 0 |
| northeurope | 76 | 2 | 3 | 0 |
| norwayeast | 66 | 11 | 4 | 0 |
| norwaywest | 54 | 22 | 5 | 0 |
| polandcentral | 50 | 16 | 15 | 0 |
| qatarcentral | 54 | 14 | 13 | 0 |
| saudiarabiaeast | 41 | 27 | 13 | 0 |
| southafricanorth | 69 | 8 | 4 | 0 |
| southafricawest | 57 | 18 | 6 | 0 |
| southcentralus | 77 | 1 | 3 | 0 |
| southindia | 66 | 12 | 3 | 0 |
| southeastasia | 75 | 2 | 4 | 0 |
| southeastasia3 | 39 | 28 | 14 | 0 |
| spaincentral | 56 | 15 | 10 | 0 |
| swedencentral | 66 | 5 | 10 | 0 |
| switzerlandnorth | 70 | 5 | 6 | 0 |
| switzerlandwest | 62 | 13 | 6 | 0 |
| taiwannorth | 52 | 18 | 11 | 0 |
| uaecentral | 55 | 21 | 5 | 0 |
| uaenorth | 69 | 8 | 4 | 0 |
| uksouth | 76 | 1 | 4 | 0 |
| ukwest | 66 | 13 | 2 | 0 |
| westcentralus | 69 | 9 | 3 | 0 |
| westeurope | 78 | 0 | 3 | 0 |
| westindia | 57 | 20 | 4 | 0 |
| westus | 74 | 5 | 2 | 0 |
| westus2 | 75 | 2 | 4 | 0 |
| westus3 | 55 | 6 | 20 | 0 |

## Regional examples

Each count refers to the exact example SKU and billing unit in [the guide inventory](SERVICE-COVERAGE.md#guide-inventory). The status for each region is available from `PlanGuideRegions.status(row)` on the website.

| Guide | SKU | Unit | Verified | Missing | Held | Unchecked |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| AI Content Understanding | Standard document extraction | 1K pages | 16 | 44 | 0 | 0 |
| AI Document Intelligence | S0 prebuilt invoice | 1K pages | 1 | 36 | 23 | 0 |
| AI Search | Basic CC | search unit-hour | 32 | 28 | 0 | 0 |
| AI Video Indexer | Standard video indexing | input minute | 40 | 20 | 0 | 0 |
| API Management | Consumption | 10K API operations | 57 | 0 | 3 | 0 |
| App Configuration | Developer store (3,000 daily requests included) | store-day | 60 | 0 | 0 | 0 |
| App Service | Linux B1 | instance-hour | 60 | 0 | 0 | 0 |
| Application Gateway | Standard_v2 | gateway-hour | 60 | 0 | 0 | 0 |
| Application Gateway for Containers | Gateway without WAF | gateway-hour | 22 | 38 | 0 | 0 |
| Application Insights | Analytics Logs PAYG (billing account) | GB | 59 | 0 | 1 | 0 |
| Azure Files | Provisioned v2, SSD LRS (730 h) | GiB-month | 60 | 0 | 0 | 0 |
| Backup | Azure Files operational, over 250 through 500 GB per account | instance-month | 59 | 1 | 0 | 0 |
| Bandwidth | Internet outbound, Microsoft network | GB | 31 | 2 | 27 | 0 |
| Batch | Standard_D2s_v5 | node-hour | 60 | 0 | 0 | 0 |
| Blob Storage | GPv2 Cold LRS | GB-month | 60 | 0 | 0 | 0 |
| Cache for Redis | Standard C1 | cache-hour | 60 | 0 | 0 | 0 |
| Confidential Ledger | Ledger instance | instance-hour | 18 | 0 | 42 | 0 |
| Container Apps | Consumption · active CPU | vCPU-second | 57 | 3 | 0 | 0 |
| Container Instances | Standard | vCPU-second | 60 | 0 | 0 | 0 |
| Cosmos DB | Manual throughput, single write region | 100 RU/s-hour | 57 | 2 | 1 | 0 |
| DDoS Protection | Network Protection (730 h) | plan-month | 39 | 0 | 21 | 0 |
| Data Lake Storage | Gen2 Cold LRS | GB-month | 60 | 0 | 0 | 0 |
| Data Share | Snapshot sharing | dataset-snapshot | 21 | 39 | 0 | 0 |
| Dedicated Host | Dasv6 Type 1 | host-hour | 54 | 6 | 0 | 0 |
| Defender for Cloud | Defender for Servers Plan 1 | server-hour | 38 | 0 | 22 | 0 |
| DevTest Labs | Standard_D2s_v5 | VM-hour | 60 | 0 | 0 | 0 |
| Device Update for IoT Hub | Standard device charge | device-month | 11 | 49 | 0 | 0 |
| Digital Twins | Twin operations | million operations | 15 | 45 | 0 | 0 |
| Disk Snapshots | Standard HDD Managed Disks snapshots LRS | GB-month | 60 | 0 | 0 | 0 |
| DocumentDB | M30 | node-hour | 57 | 0 | 3 | 0 |
| Elastic SAN | Premium base unit, LRS | GiB-month | 46 | 14 | 0 | 0 |
| Entra Domain Services | Standard | domain-hour | 28 | 0 | 32 | 0 |
| ExpressRoute Gateway | ErGw1AZ | gateway-hour | 44 | 7 | 9 | 0 |
| File Sync | Additional registered server | server-month | 57 | 3 | 0 | 0 |
| Firewall | Standard | deployment-hour | 46 | 4 | 10 | 0 |
| Fluid Relay | Standard operations in | million inbound operations | 24 | 36 | 0 | 0 |
| Foundry Agent Service | Hosted agent CPU | vCPU-hour | 32 | 28 | 0 | 0 |
| HDInsight | E4ads v5 | node-hour | 50 | 10 | 0 | 0 |
| Integration Accounts | Standard integration account | account-hour | 51 | 0 | 9 | 0 |
| Key Vault | Standard | 10K operations | 54 | 0 | 6 | 0 |
| Load Testing | JMeter after per-run minimum | virtual user-hour | 5 | 37 | 18 | 0 |
| Log Analytics | Analytics Logs PAYG (billing account) | GB | 59 | 0 | 1 | 0 |
| Machine Learning | Standard_D2s_v5 | node-hour | 60 | 0 | 0 | 0 |
| Managed Disks | P10 LRS | disk-month | 60 | 0 | 0 | 0 |
| Managed Grafana | Standard unit | unit-hour | 33 | 27 | 0 | 0 |
| Managed HSM | Standard B1 | pool-hour | 58 | 0 | 2 | 0 |
| Managed Instance for Apache Cassandra | D2s v4 | node-hour | 47 | 0 | 13 | 0 |
| Managed Prometheus | Metrics ingestion | 10M samples | 60 | 0 | 0 | 0 |
| Managed Redis | Balanced B3, high availability | cache-hour | 59 | 1 | 0 | 0 |
| Microsoft Fabric | F2, pay as you go | capacity-hour | 54 | 6 | 0 | 0 |
| Microsoft Purview | Unified Catalog | governed asset-day | 23 | 37 | 0 | 0 |
| Microsoft Sentinel | Analytics pay-as-you-go | GB | 48 | 12 | 0 | 0 |
| Monitor | Analytics Logs PAYG (billing account) | GB | 59 | 0 | 1 | 0 |
| MySQL Flexible Server | Burstable B1ms | server-hour | 60 | 0 | 0 | 0 |
| NetApp Files | Standard capacity pool (730 h) | GiB-month | 48 | 0 | 12 | 0 |
| Notification Hubs | Standard base charge | namespace-month | 25 | 27 | 8 | 0 |
| OneLake | OneLake Storage Hot | GB-month | 56 | 4 | 0 | 0 |
| OpenAI | gpt-5.5 2026-04-24 Global Standard (short context) | million uncached input tokens | 32 | 28 | 0 | 0 |
| PostgreSQL Flexible Server | Burstable B2ats v2 | server-hour | 50 | 10 | 0 | 0 |
| Public IP | Standard static IPv4 | address-hour | 50 | 1 | 9 | 0 |
| Queue Storage | GPv2 LRS Class 1 | 10K operations | 60 | 0 | 0 | 0 |
| Relay | Hybrid Connections | listener-month | 55 | 4 | 1 | 0 |
| SQL Database | General Purpose Gen5, 2 vCores, compute only | database-hour | 60 | 0 | 0 | 0 |
| SQL Elastic Pool | General Purpose Gen5, 2 vCores, compute only | pool-hour | 60 | 0 | 0 | 0 |
| SQL Managed Instance | General Purpose Gen5, 4 vCores, compute only | instance-hour | 60 | 0 | 0 | 0 |
| Service Bus | Standard | subscription-hour | 59 | 0 | 1 | 0 |
| Service Fabric | Standard_D2s_v5 | node-hour | 60 | 0 | 0 | 0 |
| Static Web Apps | Standard | app-month | 20 | 40 | 0 | 0 |
| Stream Analytics | Standard V2 | SU-hour | 59 | 1 | 0 | 0 |
| Synapse Analytics | Serverless SQL pool | TB processed | 42 | 18 | 0 | 0 |
| Synapse Dedicated SQL Pool | DW100c | pool-hour | 50 | 10 | 0 | 0 |
| Synapse Spark Pool | Memory optimized | vCore-hour | 44 | 14 | 2 | 0 |
| Table Storage | Standard LRS | GB-month | 57 | 0 | 3 | 0 |
| VMware Solution | AV36 VCF BYOL | node-hour | 27 | 33 | 0 | 0 |
| VPN Gateway | VpnGw1AZ | gateway-hour | 56 | 0 | 4 | 0 |
| Virtual Desktop | Windows 11 Standard_D2s_v5 | VM-hour | 60 | 0 | 0 | 0 |
| Virtual Machine Scale Sets | Standard_D2s_v5 | instance-hour | 60 | 0 | 0 | 0 |
| Virtual Machines | Standard_D2s_v5 | hour | 60 | 0 | 0 | 0 |
| Virtual WAN | Standard virtual hub | hub-hour | 43 | 0 | 17 | 0 |
| Web Application Firewall | Application Gateway WAF_v2 | gateway-hour | 60 | 0 | 0 | 0 |
| Web PubSub | Standard | unit-day | 9 | 5 | 46 | 0 |

## Fixed billing locations

| Guide | SKU | Unit | Billing location | Status |
| --- | --- | --- | --- | --- |
| AI Content Safety | Standard text analysis | 1K text records | Global | Verified |
| AI Language | Standard sentiment analysis | 1K text records | Global | Verified |
| AI Speech | Standard real-time transcription | audio hour | Global | Verified |
| AI Translator | S1 standard text translation | million characters | Global | Verified |
| AI Vision | S1 Group 1 image analysis | 1K transactions | Global | Verified |
| Automation | Process automation | job minute | Global | Verified |
| Azure Arc | Standalone guest configuration after benefits | server-month | Global | Verified |
| Azure DevOps | Basic after entitlements and 5 free seats | user-month | Global | Verified |
| Azure Local | L1 Standard after trial (30 days) | physical core-month | Global | Verified |
| Azure Pipelines | Microsoft-hosted paid parallel job after grants | job-month | Global | Verified |
| Bastion | Standard base | host-hour | Global | Verified |
| Bot Service | S1 premium channels | 1K messages | Global | Verified |
| Chaos Studio | Experiment actions | action-minute | Global | Verified |
| Communication Services | Voice and video over IP | user-minute | eastus | Verified |
| Container Registry | Standard | day | Global | Verified |
| DNS | Public zones (full month) | zone-month | Nonregional | Verified |
| DNS Private Resolver | Inbound endpoint | endpoint-month | Nonregional | Verified |
| DNS Security Policy | Queries with rules configured | million queries | Zone 1 | Verified |
| Data Explorer | Production engine markup | vCore-hour | Global | Verified |
| Data Factory | Azure integration runtime | 1K orchestration runs | Global | Verified |
| Databricks | Premium, classic Jobs Compute | DBU | Global | Verified |
| Device Registry | IoT Operations registered asset | asset-hour | Global | Verified |
| Entra External ID | Basic | monthly active user | Global | Verified |
| Event Grid | Basic | million operations | Global | Verified |
| Event Hubs | Standard | throughput unit-hour | Global | Verified |
| ExpressRoute | Standard 1 Gbps metered | circuit-month | Zone 1 | Verified |
| Firewall Manager | Policy Analytics (730 h) | policy-month | Global | Verified |
| Front Door | Standard base fee | profile-month | Zone 1 | Verified |
| Functions | Consumption | million executions | Global | Verified |
| IoT Central | Standard Tier 0 after two free devices per app (730 h) | device-month | Global | Verified |
| IoT Hub | Standard S1 | hub unit-month | Global | Verified |
| IoT Hub Device Provisioning Service | S1 provisioning | 1K operations | Global | Verified |
| IoT Operations | Essentials after 30-day trial | node-hour | Global | Verified |
| Kubernetes Service | Standard | cluster-hour | Global | Verified |
| Load Balancer | Standard additional rules only | rule-hour | Global | Verified |
| Logic Apps | Consumption built-in actions | action execution | Global | Verified |
| Maps | Gen2 routing | 1K transactions | Global | Verified |
| NAT Gateway | Standard | gateway-hour | Global | Verified |
| Network Watcher | Virtual network flow logs | GB | Global | Verified |
| Power BI Embedded | A1 | node-hour | Global | Verified |
| Private Link | Private endpoint | endpoint-hour | Global | Verified |
| Red Hat OpenShift | General Purpose worker license per 4 vCPUs | 4 vCPU-hour | Nonregional | Verified |
| Route Server | Route Server deployment | server-hour | Global | Verified |
| SignalR Service | Standard | unit-day | Global | Verified |
| Site Recovery | VM replicated to Azure after its first 31 days | instance-month | Global | Verified |
| Test Plans | Basic + Test Plans after trial and entitlements | user-month | Global | Verified |
| Traffic Manager | Azure Endpoint queries | million queries | Global | Verified |
| Update Manager | Arc after benefits | server-day | Global | Verified |
| Virtual Network Manager | Virtual network billing | network-hour | Global | Verified |
| Virtual Network Peering | Regional peering outbound | GB | Global | Verified |

## Quote or exact meter ID

Azure Migrate, Entra ID, Entra Workload ID, Power BI Pro. See [worked quote scenarios](QUOTE-SCENARIOS.md).
