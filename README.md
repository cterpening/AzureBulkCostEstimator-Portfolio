# Azure Bulk Cost Estimator

[**Open the estimator**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/) · [VM fleet calculator](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/fleet.html) · [Find retail rates](#find-retail-rates) · [Local VM prices](#local-vm-prices) · [Website backlog](BACKLOG.md)

[**Paste a list and download Excel**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) for any Azure service. This prototype also supports estimating one resource or importing up to 10,000 rows. Enter only what you know. The planner keeps missing usage and prices visible and withholds the total until every row has a billing unit, quantity, monthly usage and a unit rate, and each pricing group has consistent terms.

[**Build a list from examples**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#examples) to try one charge or combine services across all 135 guides. Search by service or category, select the rows you want and choose **Preview**. Check the counts before applying fictional usage. Download the editable Excel sheet or add the rows to your plan. Replace example groups, counts and usage with your own. Editing the pasted text clears the example readings. A starting charge can leave out disks, traffic, licenses or other required costs.

For a large example, [try 10,000 rows across five regions](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet/fleet). Apply the fictional usage to link 5,000 VMs to their disks, then download Excel or add the inventory to the plan.

In **Paste a list**, choose an **Example inventory** to explore mixed services, DNS zones, policy and account hours, NetApp Files, Cassandra, DocumentDB, container jobs, monitoring, Notification Hubs or 10,000 Service Bus lines. Select **Try an example list**. Where offered, **Apply fictional usage** fills in example readings. Download Excel or review the rows before adding them to your plan. Examples start without prices.

## Calculate a bulk inventory

1. [Paste your list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) or import Excel or CSV. Pick a default region for blanks if appropriate. Leave unknown quantities or prices empty.
2. Use **Set regions** and **Bulk edit** across filtered rows. Check the usage basis. Use **Find retail rates** for eligible offers. For other meters, enter verified USD rates in the browser or on the editable sheet.
3. Use **Review charges** to connect shared costs, add missing meters or record exclusions. **View costs** under Regions opens subtotals for the plan. Choose a location to filter the inventory.
4. Download the input sheet for further edits. Save the plan for private use. Export a report for a snapshot of prices, usage, open checks and costs.

When transferring answers between sheets, keep **Planner row ID** with the row. If the returned service or billing unit changes, review the proposed quantity, usage and rate together. Declined values stay on hold on subsequent imports. A new SKU or region paired with a conflicting meter needs explicit approval. Unrelated rows can still update.

Use **Review charges** to check for repeated license counts across Power BI and Entra guides. A change to a linked license count, quote, term or coverage reopens the check. For Container Apps Consumption, split the eligible monthly CPU and memory grants across active and idle rows for the same subscription. Flat retail prices leave that allocation to you. The planner flags excess deductions across those schedules. Use **Billing month** for dated forecasts. Check deductions against the applicable monthly scope.

Try a [16-row example with fictional quotes](QUOTE-SCENARIOS.md) for Power BI Pro, Entra ID, Entra Workload ID, Azure Migrate, DDoS Protection and Communication Services. It includes the CSV, expected costs, row links and licensing checks.

## Edit many charges at once

1. Filter or sort the inventory. Choose **Edit as table** to work on that selection across pages. The first column shows resource names and units. Use **Go to column** to reach a particular field on a phone.
2. Select a starting cell and paste a rectangular block of values from Excel. Leave out column headings. The order is quantity, monthly usage, USD per unit, usage basis, included units, subscription, billing month, pricing group, region and SKU. Blank cells keep existing values. Enter `0` only when you mean zero.
3. For a repeated value, select the first cell, set **Through row**, and choose **Fill down**. **Only blanks** preserves populated cells. Use **Undo** to revert the last change. One invalid value rejects the pasted block.
4. Review the subtotal, affected rows and pricing warnings. Choose **Back to edits** for corrections, or confirm and apply the changes. Closing the dialog discards uncommitted edits.

Use the individual editor for protected quotes, tier schedules, held rates and lookup prices. Changing a region, SKU or pricing group puts a price on hold. A different subscription requires reconfirming a manual agreement. A change of forecast month keeps a valid current rate and recalculates usage and allowances in the new month.

## Forecast several months

[Try five network readings across two months](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet/months). Confirm fictional usage and add the rows. Prices start blank. Use **Find retail rates** to request the matching schedule. Under **Billing details** choose **Allowances and tiers** to inspect gross, included and billed usage.

| Subscription | Month | Gross GB | Free GB used | Billed GB |
| --- | --- | ---: | ---: | ---: |
| Prod | 2027-01 | 8 | 5 | 3 |
| Prod | 2027-02 | 8 | 5 | 3 |
| Test | 2027-02 | 4 | 4 | 0 |

The example assumes each subscription qualifies for the [Network Watcher flow logs allowance](https://azure.microsoft.com/en-us/pricing/details/network-watcher/). Check storage and analytics separately. A grant belonging to a billing account or shared plan may span subscriptions. **Review charges** flags possible repeats. Use a single billing scope for shared usage and avoid applying the same free tier twice. Equal allowances on distinct custom offers with quote references also prompt review. The planner leaves those price schedules separate.

Use a local subscription label, a pricing group for each shared meter and a month such as `2027-01`. Labels are case-insensitive. Choose a result under **Billing details** to filter the inventory for editing. Input sheets and cost reports still include the whole plan. The monthly budget covers all subscriptions together. Forecasts use current lookups or the applicable quotes you supply. The planner does not retrieve historical prices or prorate partial months. Each row still needs the correct usage for that month.

Without months, the recurring estimate keeps its annual projection. Once a month is assigned, every charge needs a month before the forecast total is available. The Excel report adds **Billing months** and CSV adds monthly subtotals. Return the editable sheet to update existing rows by ID. Importing a cost report creates new rows. Keep all files private.

## Find services

The [service coverage tracker](SERVICE-COVERAGE.md) lists the starting meter,
unit, price input and outstanding cost checks for every guide.

[Browse 135 service guides](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#services) across 12 categories. Search by product name, abbreviation such as `APIM`, or resource type such as `Microsoft.App/containerApps`. The list builder also searches 2,082 distinct Azure resource types. An ARM type describes a resource, which may have multiple charges or none. Check the match and use the unit on your offer.

- **Add one** opens the editor with a billing unit, usage examples and a Microsoft reference. Expand **Add related charges** to select optional charges. The planner flags matching meters already in your plan and creates only the drafts you choose.
- **Add several** keeps your selections across searches and categories. Review the selected list, then add one draft row per service. Quantity, usage, SKU and price start blank.
- **Excel template** creates a workbook for your selections. Use **Cost checks** to review what each offer covers, how to measure extra charges and where to verify them with Microsoft. The planner offers 384 additional charges for the standard scenarios in 126 guides. Event Grid capacity adds two checks. API Management adds two for Basic v2 and Standard v2, one for either Premium tier and none for classic Developer, Basic or Standard. Azure Local session hosts have a different checklist from Azure VM hosts. Container Instances, Logic Apps Standard and NetApp Files have separate hourly checklists. Paste mixed units together and select the related charges for each billing unit independently.

Each guide covers one starting meter. For example, the OpenAI guide starts with uncached input tokens. Add separate rows for output and cached input when applicable. Check each unit and price against your offer. The planner offers [retail matching](#find-retail-rates) for specific offers in 131 guides and a separate exact-ID option for other public meters. You can enter authorized quotes in every guide.

## Build an inventory with related charges

Use **Show lines** to find missing counts, regions, billing units, usage and pricing details. The progress bar counts pasted lines with readings and enough information to request a retail rate. It does not check live availability or related charges. Filters change only the preview. Excel, Add to plan and batch actions still use the full list. A line may need multiple corrections.

In [Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet), select an example and choose **Try an example list**. **Apply fictional usage** fills readings for the worked examples below. Prices stay blank until you verify them. You can edit the Excel sheet, sort it and bring it back using the planner row IDs.

| Example | How the example works |
| --- | --- |
| [5,000 VMs and disks across five regions](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet/fleet) | Each region has 1,000 VM and disk pairs. UK South and West Europe VMs run for 176 hours each, the others for 720 hours. The disks stay provisioned all month. The example links each disk to one VM and groups 10,000 rows into ten retail requests. Check backups, licensing, traffic and monitoring separately. |
| ML training and online replicas | Two training VMs run 80 hours each. Three separate replicas run 720 hours each. Use 160 training hours and 2,160 allocated [managed endpoint hours](https://learn.microsoft.com/en-us/azure/machine-learning/reference-managed-online-endpoints-vm-sku-list). Include idle replicas. Exclude unused upgrade quota and avoid counting the VMs twice. |
| API Management scale and requests | The first Standard v2 unit runs 720 hours. Two additional units run for 120 hours each. Enter all 5,400 packs of 10,000 operations in one group for the service. The [50 million allowance](https://azure.microsoft.com/en-us/pricing/details/api-management/) leaves 400 paid packs. |
| Sentinel retention and custom graphs | Simplified Analytics includes workspace ingestion. Enter 80 GB-months for older interactive data retained beyond 90 days. A ten-minute build uses 600 seconds. Queries lasting 20 and 90 seconds bill 150 seconds after applying the [per-query minimum](https://learn.microsoft.com/en-us/azure/sentinel/billing). The lookup applies 49 build cores and six query cores. |
| Ledger storage above the allowance | One three-node ledger uses 720 instance-hours. For a full month at 135 GB, record 35 excess GB-months after the [100 GB per ledger](https://azure.microsoft.com/en-us/pricing/details/confidential-ledger/). Keep unused allowances on their own ledgers. |
| DNS policy and domain lists | Use the [billing zone](https://azure.microsoft.com/en-us/pricing/details/dns/) from the offer. With 2.5 million evaluated queries and one 4,000-domain list held all month, enter 2.5 million queries and four groups. Quote partial groups or variable hours. |
| Automation across two accounts | Group seven registered non-Azure nodes across two accounts in one eligible subscription. The [five-node allowance](https://azure.microsoft.com/en-us/pricing/details/automation/) leaves two billed node-months. Use only for full months under [legacy State Configuration](https://learn.microsoft.com/en-us/azure/automation/automation-dsc-onboarding). Quote registrations that change during a month. |
| Virtual Desktop and external access | Four Windows 11 hosts use 720 VM-hours altogether. Count 60 distinct external desktop users once in the month across enrolled subscriptions. Review the [licensing rules](https://learn.microsoft.com/en-us/azure/virtual-desktop/licensing) and price any separately billed disks and profiles. |
| Recovery across two US regions | One group averages 2.5 paid instances over 30 days. The example links 300,000 cache reads and 1,500,000 writes as two parts of one check. It also links 625 GB of compressed East US to West US transfer. [Site Recovery billing](https://azure.microsoft.com/en-us/pricing/details/site-recovery/) |
| Workflow and shared blob storage | The 500 GB-month workflow reading and 51,000 GB-month standalone reading cover distinct data in one Hot LRS account. A single pricing group allocates 51,200 GB-months to the first band and 300 to the second. Check for overlap before accepting the group. [Workflow storage](https://learn.microsoft.com/en-us/azure/logic-apps/estimate-storage-costs) |
| Document extraction and model tokens | 1,000 pages use one million context tokens in this scenario. Four million input tokens include one million cache reads. The linked rows price three million uncached input, one million cached input and half a million output tokens. [Content Understanding billing](https://learn.microsoft.com/en-us/azure/ai-services/content-understanding/pricing-explainer) |
| Domain replica and load balancing | A replica set with two domain controllers uses 720 replica set hours in a 30-day month. Three billable rules on its load balancer use 720 bundle hours. The example also links 340 GB of data processing. Check the public IP separately. [Domain Services replicas](https://learn.microsoft.com/en-us/entra/identity/domain-services/concepts-replica-sets) |
| Language features sharing one price | The five Standard feature rows total 600,000 text records. One monthly group places the first 500,000 in the first band and 100,000 in the second. The 20,000 summary records have their own meter. Check the list of features before applying the shared [Language price](https://azure.microsoft.com/en-us/pricing/details/language/). |
| Key Vault operations and active keys | Enter 150,000 ordinary calls as 15 groups and 25,000 advanced calls as 2.5. Count two certificate renewals and three scheduled rotations individually. The 260 active advanced HSM key versions use the first two [Key Vault bands](https://azure.microsoft.com/en-us/pricing/details/key-vault/). Verify the use of each version in its billing period. |
| Registry storage and builds | A Standard registry exceeds its daily allowance by 15 GB for three days. Enter 45 GB-days and leave Included at zero. Enter 12,000 gross CPU-seconds for the shared builds. Verify eligibility and the billing scope for the 6,000-second API band. Quote dedicated pools separately. [Registry pricing](https://azure.microsoft.com/en-us/pricing/details/container-registry/) gives the daily limits and task units. |

For **Azure DevOps**, count paid user-days and parallel job-days after entitlements. [Microsoft uses 1/31 of the monthly price per day](https://learn.microsoft.com/en-us/azure/devops/organizations/billing/billing-faq). Use one billing group per organization for a constant 31-day Artifacts balance. Enter the full size, including the first 2 GiB. For changing balances use a quote based on daily usage. [Code Security and Secret Protection](https://learn.microsoft.com/en-us/azure/devops/repos/security/github-advanced-security-billing) need separate counts of active committers and confirmed billed periods. Keep Copilot code review credits separate from Autofix credits.

For **Table Storage**, choose the [key scope and redundancy](https://azure.microsoft.com/en-us/pricing/details/storage/tables/) before splitting transactions by operation. Account-key RA-GRS capacity needs a quote while the published and API prices disagree. RA-GZRS writes and batch writes also need confirmation. For **Elastic SAN**, match each capacity-only expansion to the redundancy of the base units. For **PostgreSQL Flexible Server**, verify the billed excess LRS backup quantity in GB-months. Existing GiB quotes keep their original readings. The estimator does not convert them to GB automatically.

For the four examples with a **link charges** action, the unchanged example carries the links into Excel and the plan. **Review charges** shows the linked rows and remaining decisions. If you edit a line or add extra charges, check the links again. The tool does not infer these relationships in your own list.

### Check shared infrastructure

- **Recovery and migration.** Exclude the first 31 days of protection per instance from the Site Recovery fee. [Azure Migrate](https://azure.microsoft.com/en-us/pricing/details/azure-migrate/) has a separate 180-day initial period per machine. Use its own verified price. Both scenarios may incur storage, transactions and data transfer during the initial period. Choose the actual cache account region, tier and redundancy. Divide separately billed reads and writes by 10,000. Link existing GPv2 charges or split the check across several rows. Quote other operations, disk transactions and any unverified configurations.
- **Inter-region traffic.** Choose **Different region within the same continent** only after confirming both endpoints. Use the source region. Keep **Included units** at zero. The [Bandwidth table](https://azure.microsoft.com/en-us/pricing/details/bandwidth/) distinguishes inter-region transfer from Internet egress. Quote intercontinental traffic and routes with missing or conflicting rates. Keep VPN and peering charges separate.
- **Workflow storage.** Use the Standard plan CPU and memory meters once per plan. Enter actual billable operations and capacity for each storage service. Workflow run counts cannot establish the number of storage requests. Link existing charges once. A shared flat-namespace Hot GPv2 schedule needs one pricing group for the same billing scope, region and redundancy. The planner checks all three bands. Where the primary appears under Blob Storage, both product records must agree on the meter, unit, region, price and validity.
- **Linked model usage.** Confirm the deployment location, version and token type. Global Standard uses the model deployment region. The four supported models are GPT-4.1, GPT-4.1 mini, GPT-4.1 nano and GPT-5.2. Link matching OpenAI rows that already cover the same usage. Check other deployments and separately billable cache writes against a quote.
- **Load balancing.** Count each [Standard load balancer](https://azure.microsoft.com/en-us/pricing/details/load-balancer/) once per hour with eligible rules. Add only rule-hours above five on that balancer. Exclude inbound NAT rules. The regional Standard SKU has Global billing. Keep the replica set's own region on the domain row.

## Try a network inventory

Open [Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) and select **VPN gateways and extra connections**. Choose **Try an example list** and **Apply fictional usage**. Each of three gateways runs 730 hours. For five hours each has 14 site tunnels. Four above the included ten means 20 extra tunnel-hours per gateway, 60 across the inventory. For three hours each has 138 user connections. Ten above 128 gives 30 extra connection-hours per gateway. Leave Included at zero. Export the sheet to check the three readings before pricing.

- [VPN Gateway](https://azure.microsoft.com/en-us/pricing/details/vpn-gateway/) needs a separate concurrency check for each gateway and hour. The helper can match VpnGw1AZ through VpnGw3AZ excess hours to a shared connection meter only with a matching regional record for the selected size. Quote VpnGw4AZ and VpnGw5AZ excess connections, advanced connectivity and inter-VNet transfer separately.
- **Virtual WAN and ExpressRoute scale** creates five rows. For eight scale units over ten hours, enter 50 in the first five units and 30 in additional units. Follow [Virtual WAN billing guidance](https://learn.microsoft.com/en-us/azure/virtual-wan/pricing-concepts) to exclude unbilled traffic. Price firewall deployment and processing at the same tier. Check extra capacity and paid add-ons separately.
- [Regional peering](https://azure.microsoft.com/en-us/pricing/details/virtual-network/) charges both ends. Enter outbound GB and link the matching inbound traffic in **Review charges**. Several senders can share one destination reading. A mismatch reopens the review. For cross-region peering, verify the two zones and use separate quotes.
- **Global** is a billing location for the reviewed Route Server, Virtual Network Manager and regional peering offers. Keep the deployment region on VPN Gateway, Virtual WAN and regional Defender rows. A regional copy requires the same meter, price and dates as its designated primary, which can be Global or East US. Do not switch a rejected location to Global to obtain a price.

## Start with a rough list

Choose [**Paste a list**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet). Only the service name or resource type is required. Write the count first if known. Use vertical bars between service, region, SKU, billing unit, optional meter ID, [pricing group](#shared-allowances-and-graduated-prices), subscription and billing month. Leave empty fields in place.

```text
4 VMs | eastus | Standard_D2s_v5 | hour
4 managed disks
2 Container Apps | westus | Consumption
Microsoft.Web/sites
2 Cosmos DB
Azure OpenAI
New service | | Example SKU | 1K requests
```

1. Use **Find a service** to append more lines. You can also paste unlisted names directly. For each line, the builder preserves the original text in Excel. Long labels up to 128 characters go in Resource name.
2. Supply a region or use the default for blank locations. Select **Choose SKU** on a matching line to search offers for the same unit. Select one line or explicitly apply to matching blank SKUs across all pages. The choice respects region and pricing group and skips explicit meter IDs. **Clear SKU** removes one choice. **Undo batch** clears remaining choices from that selection across pages. Pricing is a separate step.
3. Choose **Set usage** for a line with a confirmed count and billing unit. Select **Per resource** or **Combined for each line**. Check the gross total before applying it to matching blank readings. For example, 4 VMs running 176 hours each use 704 VM-hours. If 176 hours already covers the four VMs together, choose combined to keep 176. Across multiple lines, combined repeats the entered total once per line.
4. Open **Add related charges** to include, for example, memory and requests for Container Apps, or cached input and output tokens for OpenAI. Each choice adds a separate unpriced row per matching line. Skip existing charges. Use separate rows for different meters and a pricing group for shared monthly bands. The builder flags overlapping meters. The Parent service column keeps the connection to each suggested charge, even when you rename it.
5. Choose **Download Excel** even if names are unresolved. Check **Review** for the source line, suggested services and what to verify. For example, `Microsoft.Web/sites` can mean an app or a function. Two Cosmos DB accounts do not specify the number of 100 RU/s blocks. The billing quantity stays blank until you confirm it.
6. Fill in **Inventory**, checking the unit and scale on the quote. Leave unknowns blank. A returned sheet can still be incomplete. Even a zero price requires a unit. **Import file** matches rows by ID. The workbook covers only the pasted list and selected related charges.
7. To work in the browser, resolve unclear names and choose **Add to plan**. The same lines keep their workbook IDs while this dialog stays open. Reimport the original workbook to update those rows. Starting a new list creates new IDs.

On lists longer than 12 lines, use **Find lines** to search by service, region, SKU, unit, pricing group or the original line number, such as `#275`. The search filters the preview. Check the full count before applying a batch across pages. Usage batches match the same service, unit, region, SKU, meter ID and pricing group. They skip existing readings, including zero. **Clear usage** removes one reading. **Undo usage** removes the remaining readings from that batch. Download and Add to plan include the full list.

The name index uses [Microsoft FinOps toolkit v15](https://github.com/microsoft/finops-toolkit/releases/tag/v15) under its [MIT notice](docs/NOTICE.txt). It contains names and mappings only. To regenerate it, run `python build_azure_names.py`. The script verifies both release files by SHA-256. Search and workbook creation run locally.

### Confirm a source count

Some lists count resources whose billing quantity differs. A Cassandra cluster can have several nodes. The planner flags these lines and leaves their billing counts blank. After choosing the region, unit and SKU, select **Review count**. Confirm the source number only if it already counts the billed items. You can confirm matching lines across pages in one action. Three nodes on one line and six on another remain three and six. If all you know is the cluster count, finish the node count on **Inventory** later.

Use **Set usage** to enter hours per node or one combined reading for each line. Clearing a count also clears dependent usage. Changing the service, region or selected SKU requires a new confirmation. Extra disks, storage and backups always have independent quantities.

### Build a plan from the examples

Open **Example inventory** and select **Try an example list**. The prices are blank. When **Apply fictional usage** is available, it fills the sample readings. The button identifies examples that also link related charges. These examples demonstrate the quantities to review before looking up prices.

| Example | Input and independent check |
| --- | --- |
| DNS zones and queries | 20 + 8 public zones all month. One group prices 25 zones in the first band and 3 in the second. Link both rows to the single subscription query reading. |
| Policies and integration accounts | Three policies at 137 hours each give 411 policy-hours. Two accounts at 365 hours each use 730 account-hours. Price the accounts in the deployment region. |
| NetApp hot and cool capacity | A fixed 1 TiB Standard pool with 200 GiB cool for 730 hours leaves 824 GiB charged at the hot price. Enter 200 GiB-months at the cool price. Confirm eligibility and both directions of any tier transfers. |
| Cassandra nodes and backups | Three nodes × four P30 disks gives twelve disks. Confirm the disk SKU. If a third 500 GB backup copy is retained all month, enter only 500 GB-months of excess storage. |
| DocumentDB with high availability | Three M30 shards and three billed standbys use six nodes. At 512 GiB each, enter 3,072 GiB-months combined or 512 each. Use a separate row for each replica region. |

**Billing limits**

- [Hosted DNS zones](https://azure.microsoft.com/en-us/pricing/details/dns/) require the same count every day for the full-month offer. Enter 1 per zone or a combined reading equal to the count. Check that separate groups actually have independent volume bands. If counts change, use a verified quote based on the daily bands. Public query tiers require the subscription total. The private query API result lacked the second published band.
- [Policy Analytics](https://azure.microsoft.com/en-us/pricing/details/firewall-manager/) uses billed hours rounded up per policy. The **730 h** price covers exactly 730 hours. Use **policy-hour** for the actual enabled time. Review regional policy fees separately. [Integration accounts](https://azure.microsoft.com/en-us/pricing/details/logic-apps/) have separate Basic, Standard and Premium prices. The hourly lookup preserves the original monthly price per 730 account-hours. Verify Premium storage separately.
- [NetApp Files](https://learn.microsoft.com/en-us/azure/azure-netapp-files/azure-netapp-files-cost-model) measures provisioned capacity hourly. Use **GiB-hour** to sum actual capacity for changing pools or calendar periods. The **730 h** plan uses fixed GiB-months. Count unused capacity and deduct separately priced cool data exactly once. For Flexible pools, sum MiB/s above 128 per pool each hour. Review backup, restore, destination capacity and replication separately.
- [Cassandra](https://azure.microsoft.com/en-us/pricing/details/managed-instance-apache-cassandra/) uses the managed price once per node-hour even when the API meter ends in vCore. DS14 v2 and D32s v4 require quotes. Check any existing **Managed Disks** entry before adding a P30 disk. The P30 mount and P30 disk meters are distinct.
- [DocumentDB](https://azure.microsoft.com/en-us/pricing/details/documentdb/) estimates fixed PAYG node-hours. M10, M20 and M25 use verified burstable equivalents. Check single-shard, disk-size and HA restrictions. M30, M40, M50, M60, M80 and M200 use the verified coordinator price times the published cores per node. This is a price comparison. Confirm the actual deployment and billing role before relying on it. Use quotes for autoscaling, commitments or unlisted sizes.


### Try the mixed inventory example

Choose **Try an example list**.

```text
4 VMs
4 managed disks
SQL
Blob Storage
1 VM
```

Check the matched services and units. **Only unresolved** finds ambiguous lines anywhere in a large list. For this example choose **SQL Database** on line 3. Choose **Custom meter** when the service is unlisted, then edit the billing unit in the plan. Choose **Add to plan**. The two VM groups stay separate, and both SQL Database and Blob Storage have blank counts. You can also start with **Add first resource** for a single charge.

For long lists, you can keep unlisted lines as custom meters in one step and undo that choice before adding them. **SQL** and **Workspace** still need individual review. Long display labels up to 128 characters can become resource names. Custom meters need their actual billing units and stay separate in bulk edits.

For example, suppose four identical VMs run eight hours a day for 22 days. Choose **8 h × 22 days** for 176 hours per VM. At a fictional $0.25 per VM-hour, compute costs 4 × 176 × $0.25 = **$176 per month**. Disks and outbound traffic are separate charges. Use **Save plan** to keep your work and **Open** to continue later.

Service guides and the custom meter share a per-unit calculation. Service names and suggested units alone cannot establish which charges, tiers or offers apply. Verify the inputs against your actual deployment and terms.

## Set regions across an inventory

In [Examples](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#examples), choose a public location to see starting offers with a verified retail match there. Changing locations clears the selection. Select **All guides** for the original examples, including Global, fixed billing locations and quote-only services. Prices always start blank. The individual editor and **Set regions** show the dated check when the SKU and unit match.

The [regional report](REGIONAL-COVERAGE.md) lists exact matches, absent records, held responses and unchecked cases. A missing or held record never counts as a zero price. The report is a snapshot of specific public retail meters. It cannot establish current rates, deployment eligibility, quota, preview access or sovereign cloud availability.

The picker accepts region names and ARM codes. For example, `East US 2` becomes `eastus2`. Original pasted lines remain on **Review**. The Excel **Regions** tab lists 71 locations and flags preview, restricted and reserved entries. Choose a code from the dropdown in **Inventory** or enter a different location from your quote.

- The [public cloud list](https://learn.microsoft.com/en-us/azure/reliability/regions-list) contains 60 entries, including eight restricted and two preview locations in this snapshot.
- There are also three [US Government](https://learn.microsoft.com/en-us/azure/azure-government/documentation-government-welcome), two [US DoD](https://learn.microsoft.com/en-us/azure/azure-government/documentation-government-overview-dod) and six [China](https://learn.microsoft.com/en-us/azure/china/overview-regions) entries. The [Azure SDK](https://github.com/Azure/azure-sdk-for-net/blob/main/sdk/core/Azure.Core/src/AzureLocation.cs) supplies codes missing from those tables.
- The [Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices#api-property-details) covers Commercial Cloud only. For the 11 Government, DoD and China entries use an authorized USD quote. The planner keeps these rows in your inventory and excludes them from retail requests.
- For cross-region [VPN Gateway transfers](https://azure.microsoft.com/en-us/pricing/details/vpn-gateway/), use **Cross-region VNet-to-VNet outbound** and enter the source ARM region. The estimator maps the 16 sources in Microsoft's VPN FAQ to the three published transfer zones. Check the route, price each outbound direction once and omit inbound and same-region VNet-to-VNet traffic. P2S traffic uses a separate charge. Get a quote for any unlisted source.
- Listings do not establish subscription access, feature support or price availability. Verify the offer in the correct cloud. Keep a missing or mismatched rate open until you have a matching response or an authorized USD quote. Global, Zones 1–4 and Nonregional are six separate billing locations. Only use a zone when the offer specifies it.

The paste default fills blank regions on starting rows. Same-service add-ons inherit the parent region. Check other services separately. In an existing plan, **Set regions** starts with missing regions only. A change covers every page of the current inventory filter. Select a service or source region to narrow the selection. Confirm before overwriting assigned regions. The planner protects fixed billing locations and blocks changes that split a pricing group. It holds previous prices on affected rows until you confirm new ones.

**View costs** always starts with the whole plan. Search by display name or code. Choose a location to show only its rows, including unassigned rows. Costs reflect the billing location on the charge. They can differ from the resource's deployment location. Multi-region Excel reports include **Regional costs**.

## Review related charges

Use **Review charges** to resolve open checks. For example, four VMs and four managed disks can be two rows. Link the VM disk check to the existing disk row. Linking never adds its cost a second time. If one charge covers several rows, explicitly confirm that shared scope for the filtered matches. Check quantities and eligibility first.

- **Link an existing row** lists rows with a compatible service and unit. Check the region, SKU and usage. A link can point to an unpriced row, which still needs input.
- **Link multiple existing rows** when a charge spans several SKUs, such as OS and data disks. Search by name, region, SKU or row ID. Review the selected rows and confirm the full set. Linking keeps each cost on its original row. Removing or changing a linked meter reopens the check.
- **Add a linked draft** creates a separate unpriced charge. Add one per matching row only for genuinely separate usage. Link and draft batches cover pending matches in the same region with no prior decision. Existing charges stay in the plan when a decision changes.
- **Exclude with a reason** records why this meter does not apply. The optional batch action covers matching undecided checks across the review filters. Keep private details out of reasons.
- **Clear this decision** returns the check to pending. A deleted target, changed quantity, new pricing group or changed meter details can also reopen a review. Confirm links after filling a draft quantity. Renames, readings and rate edits preserve decisions.

The dashboard keeps priced subtotals separate from the review count. While checks remain open, the amounts and budget comparison cover only entered charges. Reports list unresolved and linked charges and reasons. Clearing the checklist cannot verify unlisted dependencies or contractual terms.

## Complete a sheet with a teammate

1. **Save plan** downloads the original JSON file with your budget and baseline. Keep it private and reopen it before importing answers if you close the tab.
2. Choose **Download input sheet**. Preview the whole plan, including rows hidden by a filter. Unit prices, quote references and deadlines stay blank unless you opt in. Sample prices are always omitted and those rows are labeled **sample**. Check names, SKUs and usage for sensitive data before sharing. **Related decisions** contains linked IDs and user-entered reasons even when rates are hidden. Leave this column unchanged. Use **Review charges** to change decisions.
3. In Excel, fill in the amber cells on **Inventory**. **Guidance** explains the fields and relevant services. The CSV has the same editable columns. Use values only. Leave unknowns blank. For the example, enter 2 for SQL Database quantity.
4. Keep **Planner row ID** unchanged, including when you sort. Give each new resource a unique ID of 1–64 letters, digits, underscores or hyphens. Keep the header. When working in a spreadsheet editor, use XLSX to preserve text such as a SKU with leading zeroes.
5. Choose **Import file** in the original plan. Review new answers, additions, absent rows and conflicting fields. Check only the replacements you accept. Blank cells preserve existing answers, and absent rows stay in the plan. Use the row editor to clear a value. Apply the answers. The example updates one row the first time and none the second time.

An input sheet opened in an empty planner creates a new plan without the old budget, baseline or withheld prices. Cost reports are separate snapshots. Use **Export** for those.

### Record a manual quote

To replace a lookup in a priced input sheet, clear **Matched meter ID**, **Lookup checked UTC**, **Primary meter region** if present, and **Offer ends UTC**. Set **Rate source** to **manual** and enter the verified USD rate.

In the editor or **Bulk edit**, enter a USD price and expand **Manual quote details**. Use a short, non-sensitive reference and an optional expiry. On the editable sheet, use **Quote reference** and **Quote expires UTC**. Enter the exact UTC instant as text, for example `2030-06-01T00:00:00Z`. Verify the time zone and the last valid instant with the issuer.

At that instant the current plan excludes the price. Use the **Expired prices** filter to find rows that need renewal. Recheck the terms and enter a current quote. A blank returned cell keeps the previous terms. Use the row editor to clear them. Check the reference and deadline when accepting even a same-price change. Rows sharing one pricing group must use matching terms and tiers. Saved plans preserve held evidence. A price-inclusive sheet contains only active prices. Historical baselines and downloaded reports remain snapshots.

## Track unanswered questions

Choose **Open questions** above the resource table. Search by resource, SKU or source location, then filter by unit, quantity, usage or price. Select a question to focus the field in the editor. **Download questions** creates a follow-up CSV with only the filtered questions, row IDs, source locations, units and collection guidance. Enter answers in the plan or the editable input sheet. A question list is for reference.

When the returned SKU, unit, region or service disagrees with an existing value, check the proposed numeric answers against the meter you retain. Changing the service, SKU, region, unit or meter ID puts the prior price on hold. Changing the service or billing unit also clears unconfirmed usage and resets the allowance. Confirm each value that still applies or enter a new one. Reimporting the same sheet cannot restore cleared usage without confirmation.

A returned price with lookup evidence stays on hold unless the original plan already has a valid matching price. To replace it with a new quote, set **Rate source** to **manual** and clear **Matched meter ID**, **Lookup checked UTC** and **Offer ends UTC**. Clear the prior **Manual entry UTC** if present. Keep **Retail meter ID** only when the quote is for that meter. Verify example inputs before accepting redacted sample rows.

## Bring an existing spreadsheet

1. Drop a UTF-8 CSV or a values-only Excel workbook on **Import an inventory**. For copied cells choose **Paste a list → Spreadsheet rows with a header**. For a new workbook, choose **Blank Excel template** and select the services you need. The second sheet explains each input.
2. Select a worksheet and header row. Match existing columns such as **Resource type**, **Location**, **Size**, **Count** or **Monthly hours**. You can leave fields unmapped. Use one resource per row if your inventory lists individual resources.
3. Check the preview. For usage columns such as Hours, confirm whether the reading is per resource or combined across the row. For a mix of both, use a **Monthly usage** column and a **Usage basis** column with `each` or `combined` on every populated row. Older **Usage each** sheets still work. Unreadable quantities, usage and rates become missing values, with a downloadable issue list. Invalid labels, unsafe spreadsheet text or malformed included amounts need correction before import.
4. Choose **Needs input** to see unfinished rows. Use **Bulk edit** to fill matching service, region, SKU and unit combinations across filtered pages. By default it fills blanks only. Check the affected row count and subtotal before applying.
5. Choose **Export** for Excel or CSV. The Excel report contains a summary, filterable charges and an optional comparison. It is a snapshot. To keep an editable plan including its baseline, choose **Save plan** for a private JSON file.

| Limit | Supported input |
| --- | --- |
| Plan | Up to 10,000 rows |
| CSV | UTF-8, up to 16 MiB, comma, semicolon or tab delimiters |
| Excel | Ordinary .xlsx up to 25 MiB, with limits on expanded size |
| Header | First 50 nonempty rows, up to 150 columns |
| Saved plan | Up to 32 MiB of JSON from Save plan |

### Start from a Microsoft FOCUS export

On the [planner](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/), choose **Import file** or drop a FOCUS 1.0 CSV or `.csv.gz` on **Choose a file**. For a quick local example, paste this into **Spreadsheet rows with a header**.

```csv
ProviderName,ResourceId,SkuPriceId,ResourceType,ServiceName,ChargeDescription,PricingUnit,RegionId,ResourceName
Microsoft,/example/disks/a,disk-01,Disk,Virtual Machines,Premium SSD P10 LRS,1/Month,eastus,Example disk A
Microsoft,/example/disks/b,disk-01,Disk,Virtual Machines,Premium SSD P10 LRS,1/Month,eastus,Example disk B
Microsoft,/example/disks/b,ops-02,Disk,Virtual Machines,Disk operations,Requests,eastus,Example disk B
```

1. Choose **Resource and price ID** to separate charges. The example has two resources and three meters to review. A service label can describe the parent resource. A source price ID belongs to the original bill. Never enter it as the retail meter ID.
2. Expand the first disk and choose **Confirm meter**. Select **Managed Disks** and verify **disk-month** against the capacity charge. Choose matching unconfirmed meters to map both capacity rows. The operations row stays open. Batches match source price ID, resource type, service, charge description, pricing unit and region. No historical amount or conversion is applied.
3. Download **Excel** or **CSV**, or add the same rows to a plan. Use **Bulk edit** or the sheet to enter the applicable SKU, counts, monthly usage and prices. Verify operations separately. Keep **Planner row ID** and all **Source** columns intact through sorting and returns. The IDs are stable within this import. To revise it later, import the editable sheet or reopen the saved plan.
4. Use **Resource** or **Resource type** to count inventory. These summaries can combine several billing meters. The planner keeps a subtotal until you review mixed charges. Use only one grouping in a plan. Leave conflicting regions open until you verify where the offer is billed.

The reader accepts up to 100,000 billing lines, 96 MiB of UTF-8 CSV or 16 MiB compressed, and 10,000 resulting forecast rows. It selects Microsoft lines only. Keep each file to one billing account and period. Supply the eight required columns shown above through `RegionId`. Resource name is optional. Separate charges missing IDs or billing dimensions before importing. Use Excel for long numeric IDs and leading zeros, or import the CSV ID columns as text.

**Privacy**  Processing stays in the browser. Saved plans and editable input files include source IDs and descriptions even when prices are hidden. Check them before sharing. Account identifiers, tags, historical usage and actual cost columns are excluded. A retail request uses the confirmed public billing dimensions. Unknown region labels stay in the source columns until you supply a billing region.

For other inventory formats use the column mapper. Keep a separate copy of the original export. The [FOCUS sample check](check_focus_sample.py) uses the FinOps Foundation’s [public sample](https://github.com/FinOps-Open-Cost-and-Usage-Spec/FOCUS-Sample-Data/blob/adbdd17a132984d6e8583c149c236d2199c3f5bc/FOCUS-1.0/README.md).

Use unencrypted workbooks without macros, external links or embedded content. Formulas are never executed. Paste their results as values before importing. Check inferred units, especially when your source uses a generic quantity or usage column. Use USD. The importer leaves conflicting currencies unpriced and flags hours mapped to non-hourly meters. For example, 730 monthly hours for a vault cannot establish the number of operations. An unfamiliar service needs an explicit billing unit. When a charge depends on capacity, check the actual number of billable units before applying a resource count.

The planner checks for overlapping charges in the list and in bulk edits. If a VM and a Kubernetes cluster both send logs to one workspace, split that volume between the two charges or enter it on one row. Bulk edit asks for confirmation before applying the same positive usage to repeated matching charges that include a generated extra. Check other possible overlaps yourself, especially across regions, different SKUs and separate billing scopes.

## Calculation and review

Each row represents one billable meter. Keep the actual quantity. Choose a **Usage basis** in the editor or spreadsheet. Enter the reading in **Monthly usage**.

| Four identical VMs | Quantity | Monthly usage | Gross hours | Cost at a fictional $0.25 per hour |
| --- | ---: | ---: | ---: | ---: |
| `each` | 4 | 176 | 4 × 176 = 704 | $176 |
| `combined` | 4 | 704 | 704 | $176 |

- Gross units equal quantity × monthly usage for `each`. For `combined`, the planner uses the reading once, even when you edit the quantity.
- Billed units = gross units minus the included units for that row, with a minimum of zero. A blank allowance defaults to zero. Allocate any shared allowance only once.
- At a flat rate, monthly cost = billed units × price in USD ÷ units per price. A manual rate covers one billing unit. Usage allows six decimal places and USD rates allow nine. Each independent line or pricing group rounds half up to the nearest cent before summing.
- For an undated plan, annual estimate = monthly cost × 12 and average daily cost = annual estimate ÷ 365. Dated plans total the months supplied.

A blank input is unknown. Zero usage or an explicit zero price represents a confirmed zero charge. The priced subtotal covers only complete rows. A fully priced inventory can still omit related costs such as licensing, backups, transfers, discounts and tax.

Use the plan name or **Set budget** to add a monthly limit. Choose **Set baseline** after pricing all rows, then edit the current estimate to see the cost of the changes. The baseline stays separate. Compare different designs by duplicating, editing or removing charges.

The [VM fleet calculator](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/fleet.html) also supports the original five-column format `Name,Servers,Hours,DiskGB,OutboundGB`. It applies one set of rates and one shared data allowance across up to 500 matching groups. The deployment planner accepts different rates per row.

## Shared allowances and graduated prices

Use **Shared usage and graduated prices** when a charge uses monthly marginal prices. This is available in the editor and **Bulk edit**, and the same fields appear in the editable spreadsheet.

1. Choose a unique **Pricing group** for each monthly meter and billing scope. Repeat its name on the rows that share the allowance. Names are case-insensitive. Match the service, region, SKU, meter ID, unit, rate source and price schedule. Pricing groups stay out of Microsoft requests.
2. Leave **Included units** at zero. Enter the price for the first units in **USD per unit**. For a free allowance, enter 0.
3. In **Additional tiers**, enter each later start and price. Use `start=price` with increasing thresholds separated by `|`. The last price applies to the remaining units. For a flat rate leave this field empty. A conflicting or incomplete group stays out of the priced subtotal.
4. Check the preview and the **Pricing groups** tab in the Excel cost report. Tier amounts are exact decimal text. The planner rounds the group cost once, allocates it to rows by usage and assigns leftover cents by largest remainder, breaking ties by row ID.

For example, paste these two fictional traffic sources and fill 140 GB of usage on each.

```text
1 Bandwidth | eastus | Example | GB | | Transfer A
1 Bandwidth | eastus | Example | GB | | Transfer A
```

With a first price of 0 and `100=0.1 | 250=0.08`, the first 100 GB are free, the next 150 cost $15 and the last 30 cost $2.40. Both rows receive $8.70 of the **$17.40** monthly total. The free 100 GB are counted once. These figures are fictional.

Each group restarts once per billing month and subscription label. Keep a single monthly scope for an allowance shared across subscriptions. Check actual daily or hourly minima, time bands, reservation terms and volume discounts that reprice earlier units separately. Do not combine a per-row allowance with a group. The planner cannot determine billing scope or eligibility from a resource name.

Return edited pricing groups to the **original saved plan**. If you only rename a group and leave the tier cells empty, the planner keeps its existing schedule. When you change the meter and return its old first rate without the paid tiers, the planner holds the price for review. A detached sheet cannot reveal which tiers went missing. Verify any flat zero before relying on it.

### Check a repeated free allowance

Under **Review charges**, look for **Duplicate free allowance** on named groups or **Repeated included units** on individual deductions. Checks cover positive usage on active manual quotes and retail schedules, including overlaps between them. Known allowances can span regions and, for internet egress, routes. For other quotes, checks require matching meter details, region and schedule. The Excel **Charges** and **Pricing groups** tabs and CSV report flag affected rows or groups. Baseline comparisons retain the earlier review status.

- **Share one allowance across these rows** converts compatible individual manual deductions into a named group. Give it a new name, preview the total and confirm only if the quote covers those rows together.

- **Combine two pricing groups** when they share an allowance. Preview the revised charge and confirm the change. Row IDs, quantities and usage stay intact. For example, two 80 GB groups that each used a 100 GB allowance showed zero cost. Combined, they have 60 billable GB. At a fictional $0.10 per GB, that is $6 for the group.
- **Confirm independent allowances** if every group qualifies separately. Give a non-sensitive reason. The check reopens when the group membership or billing details change. Keep the saved plan and row IDs when returning a priced sheet.
- Different routes, regions and price schedules cannot be merged. Obtain an applicable quote if they share an allowance. Review partial allowances, different schedules and mixed groups manually. A group name alone cannot prove entitlement.

### Check fixed periods and shared charges

Use the time period printed on the offer. For a fixed population, enter **1** per billed item or a combined reading equal to the quantity. Leave **Included units** at zero. Confirm the actual billing period, especially when a system starts partway through a month.

- [Azure Local](https://azure.microsoft.com/en-us/pricing/details/azure-local/) offers L1 and L2 Standard after trial. Select the 30-day offer only for cores billed for exactly 30 days. For 16 cores billed for 11 days choose physical core-day and enter 11 each or 176 combined. Verify OEM and benefit eligibility separately.
- [IoT Central](https://azure.microsoft.com/en-us/pricing/details/iot-central/) uses hourly peaks. For an existing app with five devices active every hour, count three paid devices after the two free devices. Count all five for the message pool. The verified fixed periods are 730 hours for tiers 0 and 1 and 744 hours for tier 2. For changing peaks, deduct two per app each hour down to zero and sum the paid device-hours.
- [DDoS Network Protection](https://azure.microsoft.com/en-us/pricing/details/ddos-protection/) has one plan fee across linked networks. Use **plan-hour** for actual active hours or **Network Protection (730 h)** for exactly 730 hours. For 120 IPs continuously covered over that window, use **All protected IPs (730 h)** with 120 gross IPs in one group. The plan includes 100 once, leaving 20 paid. Use the plan billing region. Verify changing IP populations and partial periods with a quote.
- [Communication Services](https://azure.microsoft.com/en-us/pricing/details/communication-services/) separates connected user-minutes, mixed recording duration, unmixed participant-minutes, captions, chat, email recipients and MB transferred. IP calling and chat lookups currently require East US billing. Recording and captions use Global meters. Keep email in its deployment region. A 0.2 MB email to 100 recipients means 100 sends and 20 MB. Confirm phone legs, SMS and Teams interoperability separately.

### Enter billed seconds or server-days

[Paste these rows](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) to try an example. Select **Add related charges** for memory and any eligible Windows software, then **Find retail rates**. Use an individual line or enter the monthly usage in the workbook.

```text
1500 Container Instances | eastus | Standard | vCPU-second
10 Update Manager | Global | Arc after benefits | server-day
```

- **Container Instances** bills each group from image pull through termination. For a group running 150 seconds with 1.3 requested vCPUs and 2.15 GB, round up to 2 vCPUs and 2.2 GB. Use 300 vCPU-seconds per group. Enter 1,500 on the memory row and 330 GB-seconds each. The totals are 450,000 vCPU-seconds and 495,000 GB-seconds. Choose the same CPU and memory tier and region. Check [Windows software and Spot eligibility](https://azure.microsoft.com/en-us/pricing/details/container-instances/) separately.
- **Update Manager** uses 31 server-days per monthly price. For ten eligible Arc servers connected and managed for 14 days apiece, enter 14 each or 140 combined. Count each eligible day once even with multiple updates. Check [Arc eligibility, schedules, assessments, licensing and Defender coverage](https://learn.microsoft.com/en-us/azure/update-manager/update-manager-faq) first.

For a converted lookup, **Lookup price USD** holds the original rate and **Units per price** holds the exact divisor, such as 3,600 seconds, 31 paid days or 30 GB-days. Leave **USD per unit** blank. The planner multiplies billed usage by the original rate, divides once and rounds to cents. Give small jobs on one meter a common pricing group to round their combined cost once. To replace the lookup, use the editor or clear its evidence columns and enter a manual price for **one** second or day in the specified unit.

### Share one monitoring allowance

```text
1 Application Insights | eastus | Analytics Logs PAYG (billing account) | GB | | April PAYG
1 Monitor | eastus | Analytics Logs PAYG (billing account) | GB | | April PAYG
1 Log Analytics | eastus | Analytics Logs PAYG (billing account) | GB | | April PAYG
```

Enter 4, 8 and 13 **distinct** billable decimal GB in the workspace region. One eligible billing account receives the [5 GB monthly PAYG allowance](https://azure.microsoft.com/en-us/pricing/details/monitor/) once, leaving 20 GB. If 13 GB already covers the other readings, remove the duplicates. **Review charges** asks about overlapping telemetry. Keep commitment tiers, Sentinel and other table plans separate. Check [interactive retention](https://learn.microsoft.com/en-us/azure/azure-monitor/logs/data-retention-configure) after the included days, and enter any long-term retention separately.

### Price Notification Hubs by subscription and tier

```text
2 Notification Hubs | eastus | Basic base charge | namespace-month
```

Select **Additional pushes** before adding the list to your plan. Confirm the billable count of 2 namespaces on both rows. Enter 1 month each on the base row. For pushes choose **combined** usage and enter 14 if those namespaces delivered 5 and 9 million pushes. Use one pricing group for that subscription and tier. A single 10 million allowance leaves 4 million billable. Standard has its own allowance and a second paid band after 100 million. Check [namespace fees and add-ons](https://azure.microsoft.com/en-us/pricing/details/notification-hubs/) including zone redundancy and Private Link. Exclude any net excess already covered by the gross push schedule. Confirm Free limits and cross-region allocations separately.

### Estimate Service Bus and Relay

Paste these lines into **Paste a list**. Use **Add related charges** to select the other meters you need.

```text
1 Service Bus | eastus | Standard | subscription-hour
1 Relay | eastus | Hybrid Connections | listener-month
```

- For Standard, count hours with at least one active namespace once per Azure subscription. Use separate monthly pricing groups for operations and connections. Enter gross billable operations **in millions**. UAE North and UAE Central charge from the first operation. Other supported regions include 13 million operations. Sum the hourly peaks of concurrent brokered connections and divide by 730. Enter this total before the 1,000 included connections.
- For Hybrid Connections, divide billed listener-hours by 730 per listener. Check partial hours against actual usage. In one monthly transfer group, enter **gross GB** across eligible listeners, including connection and keep-alive traffic. The first 5 GB apply once. Keep **Included units** at zero. Remove any separate net overage for that traffic.
- Check the [Microsoft pricing terms](https://azure.microsoft.com/en-us/pricing/details/service-bus/) for your subscription. Confirm the deployment region even for Basic, Premium and hourly Relay. If a shared allowance spans differently priced regions, reconcile it against your agreement. The planner cannot infer the correct allocation across rates.

If your list starts with Standard operations, brokered connections or Hybrid Connections transfer, look for **Standard subscription base** or **Hybrid Connections listeners** in **Review charges**. A named usage group gets one check for its base fee. Link the existing fee, add a draft if it is missing, or document where the fee is already covered. A link from the base fee to a row in that group also establishes coverage. Until you resolve the check, the result is a priced subtotal.

Run `python check_messaging_prices.py --live` to compare current Microsoft price tables and retail records in memory. [Service coverage](SERVICE-COVERAGE.md) records verified combinations and gaps.

## Find retail rates

[Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) or open a plan. For example, try these lines.

```text
2 Managed Disks | eastus | P10 LRS
1 Application Gateway | eastus | Standard_v2
4 VMs | eastus | Standard_D2s_v5
2 Container Apps | eastus | Consumption · active CPU
1 DNS | Nonregional | Public queries | million queries | | Public DNS A
```

Choose **Add to plan** and then **Find retail rates**. Each distinct unpriced offer is matched against the [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices). Check the billing details and obtain a fresh response using either workflow below. Complete usage and check any extra charges before relying on the subtotal. For example, a gateway also needs a capacity check and the separate VM and disk counts may differ.

### Check what the offer covers

Before requesting prices, check the [related charges that need a quote or exact ID](SERVICE-COVERAGE.md#related-charges-without-a-matching-retail-unit). The list groups missing billing units by guide, including alternate configurations.

The [coverage tracker](SERVICE-COVERAGE.md) lists 1,723 SKU and unit combinations across 126 guides. Seven guides support VM compute by ARM size, including Machine Learning and Virtual Desktop, which also have named offers. Of the 135 guides, 131 have a lookup for the starting unit. For Power BI Pro, Entra ID, Entra Workload ID and Azure Migrate, check an exact meter ID or enter a verified USD quote.

- **Missing details or quote** explains what to check when a starting unit needs a quote. Use the Microsoft reference, verify eligibility and check the date and unit. Enter the price as **manual**. The manual entry time records when you entered the rate. Check expiry against the original quote.
- **Guidance** in the workbook also explains those cases. The [six worked examples](QUOTE-SCENARIOS.md) cover the four quote guides, DDoS Protection and Communication Services.
- **Add related charges** keeps the selected Azure Files, Front Door, Managed Grafana and SignalR tiers on matching drafts. Enter quantities and usage separately. A generated line has no price until you verify it.

For an [Azure Files provisioned v2](https://azure.microsoft.com/en-us/pricing/details/storage/files/) example, paste `1 Azure Files | eastus | Provisioned v2, SSD LRS (730 h)`. Select the applicable performance, snapshot and soft deletion charges. Divide each actual hourly usage sum by 730 for these offers. For instance, 100 GiB provisioned for 365 hours is 50 GiB-months. The planner multiplies the hourly price by 730. Deduct eligible performance allowances per share before combining usage. Keep transfer charges separate.

### Estimate outbound bandwidth

For a shared allowance, paste these two sources. Enter gross outbound GB on each row. Leave **Included units** at zero.

```text
1 Bandwidth | eastus | Internet outbound, Microsoft network | GB | | March traffic
1 Bandwidth | eastus | Internet outbound, Microsoft network | GB | | March traffic
```

Choose the actual source region and [routing preference](https://learn.microsoft.com/en-us/azure/virtual-network/ip-services/routing-preference-overview). A lookup requires the complete schedule. A Global primary must match every regional tier. Keep inter-region, peering, ExpressRoute and service-specific charges separate.

| Offer | Maximum automatic monthly volume | Reason |
|---|---:|---|
| Internet outbound, Microsoft network | 10,100 GB | The API starts the next paid band at 10,335 GB. The pricing page uses 100 GB plus 10 decimal TB. |
| Internet outbound, routing preference Internet | 500,000 GB | Transit ISP routing must be enabled. Microsoft directs larger volumes to sales. |

Above these limits the entire group needs a quote, even after a spreadsheet edit. Check the [published bandwidth terms](https://azure.microsoft.com/en-us/pricing/details/bandwidth/) for eligibility. Never split a group to bypass a limit. Use a quote if multiple regions or routes draw on one allowance.

### Estimate Azure Virtual Desktop hosts

Enter a session host size such as `Standard_D2s_v5` and choose the Azure session host OS in the editor. For a bulk inventory keep the OS and size together in the SKU. For example, paste the following lines.

```text
Virtual Desktop | eastus | Windows 11 Standard_D2s_v5 | VM-hour
Virtual Desktop | eastus | Windows 10 Standard_D2s_v5 | VM-hour
```

Enter the number of session host VMs and their allocated hours using the scaling schedule for each pool. [Microsoft’s Virtual Desktop pricing](https://azure.microsoft.com/en-us/pricing/details/virtual-desktop/) specifies Linux compute rates for Windows 10 and 11 single-session and multi-session Azure hosts. The lookup checks the standard on-demand VM meter. The planner requires the OS on the row even when both versions share one query. Use a quote for Windows Server host compute. For [Azure Local](https://learn.microsoft.com/en-us/azure/virtual-desktop/azure-local-overview), enter the **Azure Local AVD service fee** in active vCPU-hours. Link the underlying Azure Local system once by physical host core. Windows Server guest subscriptions need a separate physical-core quote.

Check [licensing and external access](https://learn.microsoft.com/en-us/azure/virtual-desktop/licensing), persistent disks, profile storage and network charges separately. Exclude VM inventory rows already counted as session hosts.

### Estimate Static Web Apps

For a Standard app, paste `1 Static Web Apps | eastus2 | Standard | app-month`. Use **Set usage** to enter 1 for a 730-hour estimate. For partial use, divide active hours by 730. Under **Add related charges**, choose the items that apply.

- **Enterprise-grade edge** covers the managed Front Door add-on. Use enabled hours divided by 730 per app. Exclude a separate Front Door row for the same feature.
- **Bandwidth overage** takes total GB before the deduction. Use the same pricing group for eligible apps in one subscription and leave included units at zero. Two apps using 80 GB each share one 100 GB allowance and pay for 60 GB together. Verify the split with a quote if the allowance spans regions. Older entries in `GB of bandwidth overage` remain net usage and require manual review. Remove any duplicate usage before adding a gross row.
- Verify any separately billed Functions executions and memory. Check the actual region and offer on [Microsoft’s pricing page](https://azure.microsoft.com/en-us/pricing/details/app-service/static/).

### Estimate Managed Redis

Paste `3 Managed Redis | eastus | Balanced B3, high availability`. For 630 billed minutes per cache, enter 10.5 hours each. The row uses **31.5 cache-hours**. The high-availability lookup includes two billing units per cache. Enter the cache count once. Select **Balanced B3, non-HA** for a single-node deployment. Split rows when the size, region or availability mode changes.

[Managed Redis pricing](https://azure.microsoft.com/en-us/pricing/details/managed-redis/) lists separate PAYG columns. The planner supports both modes for 44 sizes. Verify preview and regional availability. Azure [bills by the minute](https://learn.microsoft.com/en-us/azure/redis/planning-faq) from creation to deletion. Review private endpoints and any geo-replicated caches separately. Reserved pricing requires a quote.

### Price Cosmos DB across regions

Paste these rows for one account with a single write region and a replica in a second region.

```text
Cosmos DB | eastus | Manual throughput, single write region
Cosmos DB | westus | Manual throughput, single write region
Cosmos DB | eastus | Transactional storage | GB-month of data
Cosmos DB | westus | Transactional storage | GB-month of data
```

- For 800 RU/s provisioned for 720 hours, confirm **Quantity** as 8 blocks and **Usage each** as 720 hours on each throughput row. That is 5,760 block-hours in each region. For changing capacity use the [highest provisioned throughput in each hour](https://learn.microsoft.com/en-us/azure/cosmos-db/understand-your-bill). Choose **Manual throughput, multiple write regions** only for accounts with that write mode.
- Enter the billed GB-months of data and indexes for each region once. Check free tier, backup, transfer and analytical storage separately. Use a verified quote for autoscale. Serverless uses consumed request units.
- Keep the deployment region on the row. When Microsoft returns a regional copy, the planner requires the matching **Global** primary in the same response, with the same meter ID, price, validity dates and billing dimensions. A Global record alone leaves the charge unpriced. Priced workbooks show **Primary meter region** where this applies.
- [Azure DocumentDB](https://learn.microsoft.com/en-us/azure/documentdb/pricing-explained) uses different meters. Enter General Purpose Storage in provisioned GiB-months for each billed shard, including any billed standbys. Check the M-tier price equivalent for each billed node. Price replica regions separately.

### Estimate Fabric capacity across workspaces

Paste `1 Microsoft Fabric | eastus | F8, pay as you go`. Confirm **Quantity** as 1 shared capacity and enter the hours it was active. For 40 active hours the lookup uses 8 × 40 = **320 CU-hours**. Enter **40** in the sheet. Count a shared capacity once and separate periods spent at other sizes. The helper reuses the same regional Compute Pool response across the supported [F2 to F2048 sizes](https://azure.microsoft.com/en-us/pricing/details/microsoft-fabric/).

[Fabric billing](https://learn.microsoft.com/en-us/fabric/enterprise/azure-billing) breaks consumption down by workload. Adding that usage to the base charge would count it twice. Check pause settlements, OneLake storage, overage, autoscale for Spark and [Power BI licensing](https://learn.microsoft.com/en-us/fabric/enterprise/licenses) separately. Use a verified quote for reserved capacity.

### Set one offer on a group of similar rows

Paste a short list or import up to 10,000 inventory rows. For example, paste these two lines to try the bulk picker.

```text
2 SQL Database | eastus | General Purpose
4 SQL Database | eastus | General Purpose
```

1. Select **Add to plan** and **Find retail rates**. Open **Missing details or quote** and choose **Choose offer** for the matching group.
2. Select the exact SKU. For longer lists, search by product, SKU, model, meter or unit. A search keeps selected rows and clears the confirmation. For example, choose **General Purpose Gen5, 4 vCores, compute only** if each database has four vCores. Review the selected rows across pages. Uncheck exceptions and confirm the change.
3. Select **Set SKU**. Both rows now share one price query. Enter hours per database or the combined hours for each row. The planner multiplies the per-core rate by four, so leave the quantity as the database count.
4. Check storage, excess backup and SQL licensing. For a separate license charge, use the **Global** billing location and enter licensed vCore-hours. Exclude licenses already covered by a quote or benefit. Review decisions again after a SKU change.

The picker offers compatible prices for the same service, billing unit and region. When the offer has tiers, give the selected rows one monthly pricing group. Exclude rows with existing allowances and review them separately. The picker skips existing prices, held prices, exact meter IDs and rows already in a pricing group. Use the individual editor to change units or billing location. A billing location such as Global can differ from where the workload runs.

### Include a shared allowance once

For example, paste these rows and add them to the plan.

```text
1 Automation | Global | Process automation | job minute | | March jobs A
1 Automation | Global | Process automation | job minute | | March jobs A
```

Enter 400 minutes on each row with zero included units. With [the eligible Automation grant](https://azure.microsoft.com/en-us/pricing/details/automation/), the group has 800 minutes and pays for 300. The free tier applies across accounts in one subscription. Keep one plan per month and name groups separately for each meter and billing scope. Separate groups restart the allowance. Confirm eligibility before using the lookup.

- [API Management](https://azure.microsoft.com/en-us/pricing/details/api-management/) counts operations in packs of 10,000. Consumption has a monthly subscription grant. Basic v2 and Standard v2 require the gateway charge plus a separate group for operations on each service.
- [Event Grid](https://azure.microsoft.com/en-us/pricing/details/event-grid/) Basic uses millions of operations. The first 0.1 million is included. For Standard, enter namespace throughput and group MQTT and event operations separately.
- [Logic Apps](https://azure.microsoft.com/en-us/pricing/details/logic-apps/) Consumption uses the published 4,000 built-in actions per subscription each month. The planner pairs that grant with one paid API meter. Connector calls and retention have separate prices.
- [Functions](https://azure.microsoft.com/en-us/pricing/details/functions/) uses two separate monthly groups for eligible apps in one paid subscription. On **Consumption** (Global), enter gross millions of executions and gross GB-seconds. The grants are 1 million executions and 400,000 GB-seconds. **Flex On Demand** uses regional meters and grants of 0.25 million executions and 100,000 GB-seconds. Flex Always Ready has no free grant. Account for baseline memory separately.
- [Container Apps](https://azure.microsoft.com/en-us/pricing/details/container-apps/) Consumption requests exclude jobs. Use one group for the first 2 million eligible requests per subscription per month. With multiple billing regions, verify how the allowance is allocated and use separately confirmed net usage and rates to avoid restarting the grant. Check active and idle CPU and memory separately.
- The [seconds and server-days example](#enter-billed-seconds-or-server-days) covers exact hourly and monthly prices. Use the deployment region for Container Instances Windows software.
- The [monitoring example](#share-one-monitoring-allowance) shares the PAYG grant across eligible telemetry. Use the workspace region for all three guides.

### Estimate OpenAI tokens

Choose the model version, deployment and billed context band. Even Global Standard deployments require an ARM region for the lookup. For 3 million prompt tokens with 1 million cache hits, enter 2 million uncached and 1 million cached. Enter output separately. The two related drafts inherit the model and region with blank usage and prices. Linking checks the curated model identifiers and region.

The 31 built-in combinations cover three roles each. For unlisted models, batch, provisioned capacity or separately billed [cache writes](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/prompt-caching), use a verified quote and add any separate meters. Keep different deployments and context bands on distinct rows.

### Price managed Foundry agent sessions

[Paste both charges](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) for one deployment.

```text
1 Foundry Agent Service | eastus | Hosted agent CPU | vCPU-hour
1 Foundry Agent Service | eastus | Hosted agent memory | GiB-hour
```

For 12 sessions running 30 minutes each at 0.5 vCPU and 1 GiB, enter **3 vCPU-hours** and **6 GiB-hours**. Include idle time until suspension and exclude time spent suspended. Use the allocated resources for each session. If you already included memory in the list, link the existing memory row in **Review charges**.

Both [managed hosting rates](https://azure.microsoft.com/en-us/pricing/details/foundry-agent-service/) use `1 Hour` in Microsoft’s API. Check **Hosted vCPU Usage** and **Hosted Memory Usage** separately. Verify model tokens, tools and monitoring in addition to runtime. [Managed session billing](https://learn.microsoft.com/en-us/azure/ai-foundry/agents/concepts/hosted-agents#pricing) differs from hosting on AKS.

### Review one or several prices in the browser

1. Expand a group, open the Microsoft query and paste the entire fresh JSON response. Choose **Review this price** for one query.
2. To check several prices together, paste a response in each group before reviewing. For example, paste the CPU and memory responses for 10,000 container rows, then choose **Review 2 pasted prices** below the list. The count includes responses on other pages and outside your current filter.
3. Check the product, meter, region, unit scale and price for each match. **Needs review** lists missing and rejected responses. **Back to requests** keeps the pasted text while the dialog stays open. Rechecking a response preserves its original entry time. To replace an expired response, clear the field and paste a fresh response from Microsoft.
4. Select the prices you verified. **Apply rates** updates the matching unpriced rows. Previously priced rows are skipped.

For individual edits, choose **Microsoft retail offer** in the charge editor or enter the exact SKU from the **Retail offers** worksheet. Check any unit change and re-enter usage and allowance in that unit. For example, the Container Instances hourly CPU offer needs billed vCPU-seconds divided by 3,600. Do not multiply seconds by an hourly price.

For a meter outside the built-in list, use its GUID in **Retail meter ID**. In a paste, this is the optional fifth field after service, region, SKU and unit. Match the service, API SKU name and API billing unit exactly. The lookup sends only the region and meter ID. Use the exact ARM region, or literal `Global` for a global billing meter. Check the actual deployment region separately.

For the approved [Private Link](https://azure.microsoft.com/en-us/pricing/details/private-link/), [Traffic Manager](https://azure.microsoft.com/en-us/pricing/details/traffic-manager/) and [Azure DNS](https://azure.microsoft.com/en-us/pricing/details/dns/) graduated meters, enter a pricing group before lookup. The planner requires all expected breakpoints on the same primary meter. Use **Nonregional** only where the Retail offers tab specifies a blank API billing region. **Global** and **Zone 1** through **Zone 4** are distinct literal API values. DNS Security Policy accepts all four zones. Confirm the scope and region of your offer. For DNS, include all eligible public queries from the same subscription and review hosted zones separately.

### Many queries on your computer

When the list spans multiple pages, **Filter price groups** searches by service, SKU, region, unit, resource name or ID. For example, search for `westus2 P10` to narrow a large disk inventory. Matching a single row includes **every row sharing that query**. Clear the search to see the whole list. Switching views resets the search.

Choose **Download requests** for all queries or download just the matching queries while filtered. Extract the [repository archive](https://github.com/cterpening/AzureBulkCostEstimator-Portfolio/archive/refs/heads/main.zip) and put `azure-requests.json` beside `lookup-prices.js`. Review the file. It contains public offer dimensions and region or an exact meter ID and region. It omits names of individual resources, row IDs, counts, usage and rates. With Node.js 22 or newer, run this from that directory.

```sh
node lookup-prices.js azure-requests.json
```

Use **Load results** in the same plan to open `.price-cache/azure-results.json`. The helper requests each distinct URL once per run, waits five seconds between calls and stops on HTTP 429. Partial results are usable. Apply only the successful offers you recognize. Select all matching groups across pages or check them individually. Selections survive a search change. Review the selected row count, including rows outside the filter, or use **Clear all selections** to start again. For throttling, wait the indicated time and download a new request for the rows still unpriced. Keep the generated files private. Starting another run replaces the prior results.

### Price checks and limits

- The planner checks for an active primary USD consumption meter, including exact product, SKU, region and billing unit. It rejects ambiguity, unrecognized or incomplete pricing bands, incomplete responses, incompatible offers and rates that cannot be represented exactly. If Microsoft also returns a nonprimary record for the same meter ID, dimensions and tier, only the matching primary can be used. Multiple primary records for the same flat price and region block the lookup. For supported packs it converts the quoted price to the planning unit. For example, a price per 1,000 operations is multiplied by 1,000 for a row measured in millions.
- A Linux compute match covers only a conventional on-demand VM, including eligible Windows 10 and 11 Azure Virtual Desktop session hosts. Use it for underlying VM costs only when that offer applies. Check OS, licenses, service premiums, storage and other dependencies. Use separate verified prices for Windows, Spot, reservations, negotiated discounts and tiered consumption.
- A retail lookup expires after 24 hours or earlier at the stated offer end. Local results carry their retrieval time. Pasted responses are dated when you check them. Use trusted files and fresh responses. Validation of their fields cannot establish who created or edited a file.
- Excel and CSV input sheets omit prices by default. With prices included, they also show the matched ID and available dates. In the saved plan, unchanged verified prices retain their original dates. Imported lookup prices without that original plan are held for review. Get a fresh lookup or enter a verified manual quote. Saved JSON retains the budget, baseline and pricing history. The planner compares saved lookups against their original meter details, rates and dates. Changed or missing details, including lookups saved before this check was added, require review. This check helps catch accidental edits. Use only trusted files.
- Manual entry times record when you typed a price. An imported manual price with no date stays undated. Only an explicit [quote expiry](#record-a-manual-quote) sets a deadline for a manual rate. Verify the quote period and update negotiated rates yourself.
- The [service tracker](SERVICE-COVERAGE.md#retail-matching) distinguishes starting units, additional meters and remaining coverage gaps. No live rates or response files are in the repository.

## Local VM prices

Examples use **fictional rates**. Enter verified rates manually or use **Get VM price** for a conventional Linux VM billed by the hour. Set a region such as `eastus` and size such as `Standard_D2s_v5`. Open the scoped query in a new tab, copy the complete JSON response from Microsoft, then check and apply it. The estimator checks for one active USD Consumption offer with matching dimensions. It rejects incomplete pages, ambiguous results, incompatible meters and mismatched regions.

Alternatively, download this repository and use Python 3.11 or newer to fetch a single VM price locally.

```sh
python setup_prices.py --region eastus --sku Standard_D2s_v5
```

Select `.price-cache/compute.json` in the VM price section. In the fleet calculator choose **Edit rates → Load VM price**. Files must match the SKU and region in the planner and be less than 24 hours old. Add `--refresh` to request a fresh lookup. The helper declines an offer that would expire during the 24-hour window. Refresh files created by older versions because those files omit the offer end. A failed request leaves the prior file intact. The planner excludes undated or expired VM lookups, including after reopening a saved plan. A dated lookup expires in 24 hours or at the offer end, whichever comes first. For pasted responses the lookup clock starts at entry. Fetch a fresh response before pasting. A historical baseline keeps its original amounts. Manual rates require your own freshness check.

The optional `setup_prices.py` script covers Linux VM compute only. Enter other authorized rates separately. Use pricing groups for shared monthly bands and distinct rows for storage, licensing and other meters. The estimator does not automatically discover a full bill.

## Privacy and use

Opening `docs/index.html` from a downloaded checkout also works locally in a modern browser. The planner reads files and calculates costs in your tab. No account, application telemetry or automatic browser storage is required. Closing or reloading clears unsaved work. Keep downloaded reports and saved plans private.

The price query links and the optional local helpers send pricing filters to Microsoft. The bulk helper writes selected offer details, retrieval dates and any errors to the ignored local folder. The Python script saves only one matching rate and its context. Delete `.price-cache` and unneeded files after use. Review your agreement and the [Microsoft API Terms](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use) before retaining or sharing pricing data. The website host and linked services may process connection metadata. Review [Microsoft](https://privacy.microsoft.com/en-us/privacystatement) and [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) privacy information.

Microsoft and Azure are trademarks of the Microsoft group of companies. This independent project has no Microsoft affiliation, sponsorship or endorsement. Report security issues privately through the repository's **Security** tab. Use fictional examples for bug reports.

## Run the checks

After installing the browser dependencies below, run `python check_focus_sample.py --live` to verify the pinned 100,000-line public FOCUS file in memory. The regular suite uses a separate fictional 10,000-row inventory offline.

The optional live checks below read public Microsoft pages and prices in memory. They use synthetic quantities. Run one check at a time and wait before retrying a rate-limited request.

```text
python check_guide_prices.py --live
python check_guide_prices.py --live --candidates
python check_guide_regions.py --live
python check_apim_prices.py --live
python check_endpoint_prices.py --live
python check_external_access_prices.py --live
python check_netapp_replication_prices.py --live
python check_operations_prices.py --live
python check_sentinel_prices.py --live
python check_vpn_transfer_prices.py --live
```

The [guide check](check_guide_prices.py) uses Node.js and the [Microsoft Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) for one pinned offer and billing location per retail example. It spaces requests and retries a throttled call once. Use `--batch 3` with `--live` to repeat only the third request. It checks individual and bulk pricing, calculates USD cents separately with decimal arithmetic and verifies CSV returns, saves and expiry. The separate `--candidates` search lists meter names and units for review without importing rates. It cannot establish that every possible offer was searched.

The regional check verifies eligible starting offers across 60 public locations and checks fixed offers at their designated billing locations. It records only availability of matching evidence and the date. Use `python check_guide_regions.py --live --write` to refresh the report and website metadata. Use `--live --retry --write` to retry unchecked requests on the same UTC date. Review the changes before publishing.

To compare the location list against Microsoft Learn and the Azure SDK, run `python check_regions.py --live`. This optional network check reads only public reference pages. It does not send inventory or fetch rates.

To compare managed Foundry sessions with Microsoft’s published CPU and memory rates, run `python check_foundry_prices.py --live` with Node.js available. The check calculates each charge and validates that a memory price cannot be used for CPU. It keeps pricing data in memory.

To verify Static Web Apps, run `python check_static_prices.py --live` with Node.js available. This checks the three Standard charges in regions shared by the Microsoft pricing selector and Retail Prices API. The script reports unmatched regions separately and keeps prices in memory.

To recheck the Managed Redis multipliers, run `python check_managed_redis.py --live` with Node.js available. It reads Microsoft’s PAYG table and one East US Retail Prices response. It checks the hourly rate and calculated cost of each choice in memory and saves no prices.

With Node.js 22 or newer and Python 3.11 or newer, run the offline tests from the repository root.

```sh
node --test
python -m unittest -q test_setup_prices test_guide_prices test_guide_regions
```

For a separate 10,000-row calculation and file check per guide, run `node check_inventories.js` for all 135 or `node check_inventories.js "Cosmos DB"` for one. These offline checks use fictional quotes and include expiry, saved plans and reordered CSV returns.

Two additional Chromium checks use generated inputs by default. Run `python check_vm_trace.py` and `python check_deployments.py`. Add `--live` to read a bounded prefix of the [Azure VM trace](https://github.com/Azure/AzurePublicDataset/blob/master/AzurePublicDatasetV2.md) or two pinned [Microsoft quickstarts](BACKLOG.md#large-public-examples-for-web-01-through-web-09). Only test inputs reach the offline planner. The deployment check tests selected declarations and keeps unresolved quantities blank. It does not deploy resources.

For the optional end-to-end check, use a test environment with Playwright and openpyxl. Run `python -m playwright install chromium` once, then `python check_browser.py`. It uses fictional data and covers guided entry, keyboard navigation, the five-line return example, conflict review, open questions and 10,000-row CSV and Excel imports.

Only the reviewed static files in `docs/` belong on the website. Check `git diff --cached` before pushing. Ignore patterns have no effect on tracked files.
