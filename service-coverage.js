'use strict';

const fs=require('node:fs');
const path=require('node:path');

const render=()=>{
  const {profiles, categories, search}=require('./docs/plan-services.js');
  const {typeCount}=require('./docs/plan-sheet.js');
  const components=require('./docs/plan-components.js');
  const countChecks=globalThis.PlanCountChecks;
  const review=require('./docs/plan-review.js');
  const extraCount=Object.values(components).flat().length;
  const alternateCount=Object.values(review.allComponents).flat().length-extraCount;
  const retail=require('./docs/plan-retail.js');
  const byService=name=>retail.options(name);
  const staticServices=new Set(retail.rules.map(r=>r.service));
  const linuxNames=Object.keys(retail.linuxUnits);
  const retailNames=new Set([...staticServices,...linuxNames]);
  const primaryNames=[...retailNames].filter(name=>Object.hasOwn(retail.linuxUnits,name) ||
    byService(name).some(r=>r.unit===profiles[name].unit));
  function pricing(name) {
    if(name==='Virtual Desktop') return 'Azure session hosts · Windows 10 or Windows 11 followed by the ARM size · Linux compute rate';
    if(Object.hasOwn(retail.linuxUnits,name)) return 'Linux VM compute by ARM size or quote';
    const offers=byService(name);
    if (!offers.length) return 'Meter ID or quote';
    const example=offers.find(r=>r.sku===profiles[name].sku && r.unit===profiles[name].unit)||
      offers.find(r=>r.unit===profiles[name].unit)||offers[0];
    const kind=example.unit===profiles[name].unit?'Retail':'Other unit only';
    const region=example.zone?example.zone:example.global===true?'Global':example.global?'regional or Global':'regional';
    return `${kind} (${offers.length}) · ${md(example.sku)} / ${md(example.unit)} · ${region}${example.thresholds?' · pricing group required':''}`;
  }
  const md=value=>value.replaceAll('|','\\|').replaceAll('\n',' ');
  const total=Object.keys(profiles).length;
  // Resolve cross-service charges against the billable service, not the
  // checklist owner. A matching unit is only a candidate pricing route.
  function gaps(catalog) {
    const items=[];
    for (const [guide,checks] of Object.entries(catalog)) {
      for (const check of checks) {
        const service=check.service||guide, unit=check.unit;
        if (retail.linux({service,unit}) || byService(service).some(r=>r.unit===unit)) continue;
        items.push({guide,service,unit,label:check.label});
      }
    }
    return items;
  }
  const startingGaps=gaps(components), allGaps=gaps(review.allComponents);
  const affected=[...new Set(allGaps.map(gap=>gap.guide))].sort();
  const gapTable=affected.map(guide=>{
    const missing=allGaps.filter(g=>g.guide===guide);
    const cells=missing.map(g=>{
      const normal=startingGaps.some(item=>item.guide===guide && item.label===g.label &&
        item.service===g.service && item.unit===g.unit);
      const target=g.service===guide?"":md(g.service)+" · ";
      return (normal?"":"**Alternate** · ")+target+md(g.label)+" ("+md(g.unit)+")";
    });
    return `| [${md(guide)}](${profiles[guide].url}) | ${missing.length} | ${cells.join("<br>")} |`;
  });
  const lines=[
    '# Service coverage',
    '',
    'The goal is to take **any Azure service** from a pasted list to an editable, verified estimate for one resource or up to 10,000 rows.',
    '',
    '## Input coverage',
    '',
    `[Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) accepts new names and explicit billing units. Search covers ${typeCount.toLocaleString('en-US')} distinct Azure resource types in the [pinned name index](docs/NOTICE.txt). The index supplies possible services. It cannot tell whether a resource incurs a bill or which offer applies.`,
    '',
    `There are **${total} starting meters** with guidance, plus ${extraCount} optional charges across ${Object.keys(components).length} guides. Five alternative billing scenarios add ${alternateCount} distinct checks. The table separates those checklists from the starting units. For ${Object.keys(countChecks).length} guides, resource counts need review before use as billing quantities. The original count stays in the workbook. Other products need a confirmed meter and quote. Full automatic pricing remains open.`,
    '',
    '## Retail matching',
    '',
    `**${retailNames.size} guides** have a built-in lookup for at least one offer. This covers the starting unit in ${primaryNames.length} guides. ${retailNames.size>primaryNames.length?`The remaining ${retailNames.size-primaryNames.length} require another unit or a separate charge. `:''}There are ${retail.rules.length.toLocaleString('en-US')} specific SKU and unit combinations across ${staticServices.size} guides plus hourly VM compute by size for ${linuxNames.length} guides. A lookup covers only the matched charge. The other ${total-retailNames.size} guides need an exact meter ID or an authorized quote.`,
    '',
    'Use [Find retail rates](README.md#find-retail-rates) or the individual editor. The price input column shows an example and a count of the available combinations per guide. The Excel Retail offers tab lists the choices. Use the exact billing region. For manual Cosmos DB throughput, transactional storage, internet egress, Service Bus, Relay, Analytics Logs, Notification Hubs, Integration Accounts, Network Protection, Communication Services email and Container Instances Windows software, a Global primary requires matching regional evidence for every tier on the same page. Direct regional prices take precedence when the applicable regional schedule is complete. For all guides, an exact retail meter ID with matching service, SKU and API unit can also be checked.',
    '',
    'Primary USD consumption meters only. A Nonregional lookup requires a blank API billing region. The distinct Global and Zone 1 filters require literal matches. Pricing groups support monthly graduated schedules and shared allowances. Verified schedules include Private Link, Traffic Manager, DNS, selected AI meters and monthly grants. Grants for Logic Apps built-in actions and Container Apps requests use published allowances with flat paid API meters. Other automatic grants require the API to return both the zero and paid tiers. Each group restarts its bands, so avoid splitting one allowance over multiple groups. Eligibility, daily proration, other tiers, commitments and license benefits still need review. A missing mapping or a rate-limited request is a gap in verification.',
    '',
    '## Related charges without a matching retail unit',
    '',
    `Of ${extraCount} standard checklist entries, ${extraCount-startingGaps.length} have a built-in offer for the billable service and unit. **${startingGaps.length} need an exact meter ID or a quote.** Including the distinct alternate checks brings the gap to ${allGaps.length} entries across ${affected.length} guides. A service can appear on several checklists. These counts track charge definitions, not resource quantities.`,
    '',
    'Check the table before pricing a starter SKU. Each guide links to its Microsoft reference. An offer for the right unit can still be for a different tier, region, term or service configuration. Verify these separately. The list does not establish whether a public price exists.',
    '',
    '| Guide | Missing entries | Charge and billing unit |',
    '| --- | ---: | --- |',
    ...gapTable,
    '',
    '## What the checks establish',
    '',
    `- The [calculation and CSV tests](catalog-costs.test.js) cover all ${total} starting meters with fictional rates, incomplete inputs, saved plans and reordered returns.`,
    `- The [per-guide inventory check](check_inventories.js) runs 10,000 quoted rows separately for each of the ${total} guides. It exercises ${extraCount+alternateCount} charge definitions, per-resource and combined usage, saved plans, repeated CSV returns and expiry. The amounts are fictional. Run \`node check_inventories.js\` or supply a guide name.`,
    `- The [browser workbook check](check_catalog.py) covers all ${total} starting meters in one editable Excel file. It checks each charge and quote reference by ID through two reordered returns and verifies all prices go on hold at expiry. A second 10,000-row CSV and Excel test combines every guide and optional charge. It verifies row IDs, units, SKUs, quantities, per-resource and combined usage, allowances, parent services and manual rates against a separately calculated fictional total.`,
    "- [Key Vault and Managed HSM](check_key_vault_prices.py) matched 551 of 600 Key Vault offer and region pairs plus 58 of 60 pool prices on 16 December 2026. Key Vault had 24 date conflicts, 24 unlisted pairs and an incomplete advanced version schedule in Austria East. The [mobile check](check_key_vault.py) keeps ordinary and advanced calls, certificate renewals, rotations and two active key version types distinct.",
    "- [Azure DevOps](check_devops_prices.py) verified 19 Global offers on 16 December 2026. [Browser checks](check_devops.py) cover paid user-days and job-days, separate agent minutes, active committers, AI credit products, a bundle quote and constant-balance Artifacts storage. Use a daily quote for changing balances. Verify entitlements and the active-committer period.",
    "- [AI Language](check_ai_language_prices.py) matched four Standard text bands at 26 commercial rate-card locations and summaries at 27 on 16 December 2026. The [mobile test](check_ai_language.py) combines 8,000 detailed rows on one meter and 2,000 summaries on another. A pooled reading and its detailed rows cannot share a schedule.",
    "- [Storage](check_storage_prices.py) matched 174 offer and location pairs on 16 December 2026 across East US, West Europe and Global. This includes 58 regional copies paired to primaries. Account-key RA-GRS capacity had different published and API prices in both regions. RA-GZRS writes and batch writes lacked exact records. [Mobile checks](check_storage_meters.py) cover registry GB-days, build tiers, replicas, Tables, Elastic SAN and PostgreSQL excess LRS backup in API GB-months. [Unit checks](storage-meters.test.js) preserve older GiB quotes. Other locations require a fresh match and an independent availability check.",
    "- [Network checks](check_network_prices.py) compared 27 table entries on 16 December 2026. Of 672 lookups across 23 offers, 580 matched and 92 were held. This includes Route Server, both Virtual Network Manager billing models, verifier, IP management, intra-region peering and VPN. The four missing VpnGw4AZ and VpnGw5AZ connection offers need quotes. [Mobile tests](check_network_charges.py) cover 10,000 rows and 25 requests. [Review tests](network-charges.test.js) reconcile shared and split one-way volumes.",
    "- [Virtual WAN](check_virtual_wan_prices.py) matched 861 of 1,200 offer and location combinations across 20 offers on 16 December 2026. There were 173 conflicting validity dates and 166 blocked combinations. [Mobile tests](check_virtual_wan.py) retain both ExpressRoute scale bands, hub variants, appliances and secured firewall tiers across a reversed 10,000-row workbook. Review prescaling, licensing, transfers and additional security features separately.",
    "- [Defender for Cloud](check_defender_prices.py) matched 366 of 671 offer and location combinations on 16 December 2026. The remaining 305 require review. [Mobile checks](check_defender_cloud.py) cover 11 offers, including native account and vault hours and explicit 730-hour periods. Check trials, plan eligibility, prepaid coverage, storage activity and image scan allowances before entering billable quantities.",
    "- [Traffic Manager](check_traffic_manager_prices.py) verified ten Global offers on 16 December 2026. The Azure-region measurement offer requires an explicit zero on the matching Microsoft product and meter. Fixed endpoint counts require a full month. Verify changing quantities by quote. [Mobile checks](check_traffic_manager.py) exercise all ten offers on 10,000 rows through an Excel sort and price expiry.",
    "- [FOCUS imports](README.md#start-from-a-microsoft-focus-export) use Microsoft dimensions only. On 16 December 2026 the [pinned public sample](check_focus_sample.py) matched 4,964 Microsoft lines, 45 resource types, 546 distinct resources and 1,770 resource and price pairs through browser downloads and returns. Three resources had conflicting regions. Unknown regions remain open too. Among Virtual Machines lines 207 of 330 described disks. Among Key Vault lines 48 of 62 described Defender. A matching resource type alone cannot verify the billing meter.",
    "- [Source tests](plan-focus.test.js) check source ID changes, resource case conflicts, repeated groups, privacy, baselines, expiry and mixed-charge reviews. In the [mobile test](check_focus_inventory.py), 9,994 of 10,000 price pairs had matching billing dimensions. Six controls stayed separate. Two sorted returns, a manual edit and a saved plan retained every source record.",
    "- The [Azure Local and IoT comparison](check_edge_months.py) checked 11 offers against 178 published price cells on 16 December 2026. Fixed periods require constant paid quantities and an explicit SKU. The two Azure Local host fees matched 30 billable days. IoT Central tiers 0 and 1 matched 730 hours, tier 2 matched 744. These are specific planning periods. For variable usage use actual core-days or net device-hours per application. [Browser tests](check_edge_windows.py) hold a fractional return and [inventory tests](edge-months.test.js) verify both usage bases.",
    "- [Network Protection](check_protection_prices.py) matched 78 of 96 listed meter and region pairs on 16 December 2026. Plan and resource rates agreed in 39 regions. Effective dates conflicted in Germany West Central, Israel Central, Italy North, Mexico Central, Poland Central, Spain Central, Sweden Central, Taiwan North and West US 3. [Mobile test](check_ddos_plans.py) covers one plan and 9,999 IPs sharing 100 included IPs. Quotes are required for varying IP populations. The same audit checks a manual migration example after 180 days. No dedicated Azure Migrate retail match was established.",
    "- [Communication Services](check_communication_prices.py) verified 94 prices and calculations on 16 December 2026. App-to-app IP calls and Basic chat matched directly in East US. Recording and captions have four Global offers. Send and transfer prices matched in 44 email regions. Israel Central, Italy North and Mexico Central had conflicting dates. The audit rejected 92 nonprimary-only records, 52 unlisted combinations and six price date conflicts. [Mobile tests](check_communication_calls.py) cover all eight meters across 10,000 rows. Verify availability and use quotes for other call types and carrier costs.",
    '- [Six quote scenarios](QUOTE-SCENARIOS.md) exercise all four guides without a built-in lookup and two more with limited regional coverage. [Reproducible calculations](quote-scenarios.test.js) check the same fictional CSV, its $517 subtotal, P2 reviewer links, shared IP allowance, recording modes, edits, reopening and expiry. The customer must establish eligibility and contract rates.',
    '- [Allowance tests](manual-grants.test.js) check individual deductions against active manual and retail groups. [Mobile review](check_row_grants.py) verifies the cost before pooling compatible quotes. Matching terms can indicate overlap. They do not establish actual subscription boundaries.',
    '- [Schedule tests](returned-schedules.test.js) and [mobile returns](check_schedule_return.py) protect the paid tiers of a quote against an incomplete return to its original plan. A detached first rate without its tiers still needs independent verification.',
    '- [Messaging prices](messaging-pricing.test.js) and [mobile checks](check_messaging.py) cover the Standard base, operations and brokered connections plus Hybrid Connections listener-months and total traffic. Use one group per shared meter. Check cross-region billing scopes, partial hours and any commitment terms independently.',
    '- [Standalone usage checks](check_messaging_base.py) keep the total provisional when Standard operations, brokered connections or Relay transfer lack a base fee decision. One named usage group needs one check, even across 10,000 rows. Saved reasons follow the group through sorting. A linked fee still needs its own price.',
    '- On 16 December 2026 the [live messaging comparison](check_messaging_prices.py) matched 442 of 464 offer and region pairs against the [Microsoft table](https://azure.microsoft.com/en-us/pricing/details/service-bus/). All eight passed in 53 of the 58 common regions. Standard base, operations and brokered connections each passed in 57 regions. Premium passed in 57 and Basic in 55. Relay listener-hours, listener-months and transfer each passed in 53. West US 3 had conflicting effective dates on all eight. Basic had no local record in Germany North or Switzerland West. Relay also lacked those two regions plus Norway West and UAE Central. Saudi Arabia East and Southeast Asia 3 were absent from the pricing selector and are outside this comparison.',
    '- The local Standard operations schedules in UAE Central and UAE North have no 13 million grant. Malaysia West has one paid operations band. For brokered connections, Malaysia West, South Africa North and South Africa West have one paid band after the first 1,000. The [selector tests](retail-integration.test.js) also hold older Global-only Basic, Premium and hourly Relay lookups when reopened. A historical baseline keeps its original values.',
    "- [Count confirmation](list-counts.test.js) covers all 59 flagged guides. In the [mobile test](check_list_counts.py), 9,994 matching lines retained 44,973 nodes and six other lines stayed blank. The test also checks undo, Excel and reversed CSV edits by row ID, including the original paste line.",
    "- The following six comparisons ran on 16 December 2026. Recheck any linked live script with `python <script> --live`. The scripts request public prices in memory. A table match verifies a planning rate on that date. It cannot establish eligibility, actual hours, deployment configuration or invoiced amounts.",
    "- [DNS](check_dns_prices.py) matched three schedules and 12 calculations, including 10,000 rows. [Zone checks](check_dns_zones.py) require a constant count for a full month and one pricing group for a shared band. Use a daily calculation for varying populations. The private query response omitted a band. Use a quote for those queries.",
    "- [Firewall Manager](check_policy_prices.py) verified four Policy Analytics calculations in enabled hours and 730-hour planning months. [Integration Accounts](check_integration_accounts.py) matched 154 of 170 listed tier and region pairs. Both billing units passed for all 154. Basic matched 50 of 56, Standard 51 of 57 and Premium 53 of 57. Premium pricing conflicted in Brazil Southeast and lacked regional records in Brazil South, Spain Central and Taiwan North. Basic and Standard had conflicting dates in Australia Central, Australia Central 2, Poland Central, Qatar Central, Sweden Central and West US 3. [Workbook returns](check_account_hours.py) preserve the original price per 730 account-hours.",
    "- [NetApp Files](check_netapp_prices.py) matched 573 listed meter and region pairs. All 955 calculations passed, including 382 explicit 730-hour equivalents. Another 245 checks remained unpriced. Mexico Central lacked three offers. Use actual GiB-hours when provisioned capacity changes. Only Standard cool capacity was verified. Account for [Flexible throughput](regional-pricing.test.js) above 128 MiB/s per pool per hour separately.",
    "- [Managed Cassandra](check_cassandra_prices.py) matched 1,927 listed prices in 47 regions across 39 node sizes, P30 disks and excess backups. The check rejected 533 unlisted combinations. Use the whole managed node price once per node-hour. DS14 v2 and D32s v4 need quotes. Review existing disk entries before adding managed P30 disks.",
    "- [DocumentDB](check_documentdb_prices.py) matched 513 node equivalents and 627 General Purpose Storage prices in 57 regions. Austria East, Saudi Arabia East and Southeast Asia 3 lacked listed rates. Nine fixed PAYG tiers matched specific burstable or coordinator meter calculations. These are price equivalents. The public table does not establish the actual billing role. Confirm shard count, HA, replica regions and disk eligibility. Use quotes for other tiers and autoscaling. [Managed database tests](check_managed_nodes.py) cover a sorted 10,000-row workbook with both services.",
    '- On 16 December 2026 the [time meter comparison](check_time_meters.py) verified 614 of 620 listed offer and region combinations. This counts both supported time units. Standard and Confidential Container Instances CPU and memory matched in 58 regions, Spot in 12. For France South Standard memory only the separate hourly meter agrees with the published rate. Windows software matched in 50 of 53 listed regions. Norway East, Poland Central and Sweden Central had conflicting start dates in both time units. Update Manager passed for both Arc server-days and server-months using the Global meter.',
    '- [Native unit tests](native-usage.test.js) verify per-second and daily costs using the exact price per 3,600 or 31 units. [Mobile checks](check_time_prices.py) apply a single hourly price to 10,000 rows of elapsed seconds. [Round trips](pack-roundtrip.test.js) test price redaction, missing divisors, held lookups, monthly comparisons, editable CSV and Excel. A group rounds once. Many tiny ungrouped rows can round differently.',
    '- The [workspace comparison](check_analytics_prices.py) verified 114 of 116 listed meter and region pairs on 16 December 2026. Analytics Logs PAYG ingestion and interactive retention passed in 57 regions across Application Insights, Log Analytics and Monitor. West US 3 had conflicting effective dates on both meters. [Shared telemetry](check_analytics_usage.py) uses one 5 GB PAYG allowance. Mixed guides require confirmation that GB readings are distinct. No automated check can establish which events a workspace total includes.',
    '- The [Notification Hubs comparison](check_notification_prices.py) verified 183 of 218 listed offer and region pairs on 16 December 2026. Basic and Standard namespace fees and pushes each passed in 25 of 33 regions. Israel Central, Italy North, Mexico Central, Poland Central, Qatar Central, Switzerland North, Switzerland West and West US 3 had conflicting dates. Availability Zones matched 40 of 43, with date conflicts in Mexico Central, Poland Central and Switzerland North. Private Link matched 43 of 43. The planner rejected 130 further combinations lacking regional offers. Verify feature eligibility, tier changes and partial months separately.',
    '- [Pasteable examples](README.md#enter-billed-seconds-or-server-days) cover these guides. For current checks run each of the three Python comparisons above with `--live` and Node.js available. They query Microsoft directly and keep response data in memory. The two preview regions, Saudi Arabia East and Southeast Asia 3, had no pricing selectors in these comparisons.',
    '- [Built-in examples](check_starter_lists.py) cover a mixed inventory, time conversions, three workspace guides, Notification Hubs, DNS, policy and account hours, NetApp Files, Cassandra, DocumentDB and 10,000 Service Bus rows in the mobile sheet builder. Applying fictional readings is optional. Price cells stay blank and row names identify example data.',
    '- [Usage checks](check_usage.py) exercise individual entry and mixed bulk edits. [Return tests](usage-answers.test.js) check that the reading and its basis stay together after a change of unit or a reordered spreadsheet.',
    '- [List checks](plan-sheet.test.js) cover the full name index, unlisted products, every related charge, capacity checks and incomplete imports. The [mobile browser check](check_sheet.py) prices a mixed seven-row workbook and returns it twice to both a blank and an existing plan.',
    '- [Selector tests](plan-retail.test.js) use fictional responses for every mapping and check identity, meter dimensions, scale, currency, date, uniqueness and the 10,000-row path. [Browser tests](check_retail.py) exercise selection. [Excel and CSV checks](check_evidence.py) return every offer twice and hold detached lookups for review.',
    '- [Paste a list](check_list_offers.py) tests one selection across 10,000 blank SKUs. [Unit checks](plan-sheet.test.js) exercise every curated combination, mixed billing locations and linked regional storage. Original text and IDs survive selection and Excel return.',
    '- [Bulk SKU selection](check_bulk_offers.py) groups 9,940 matching SQL database rows into a single query in a mixed 10,000-row plan. Confirming an offer changes only the selected SKUs and any explicitly entered pricing group. Existing prices, held prices and other regions stay separate.',
    '- [Price search](check_price_search.py) exercises mobile filtering by name, row ID, SKU and region. In a 10,000-row inventory, it verifies request privacy and applies 5,000 prices by ID after a reordered result file and selection changes across pages.',
    `- [Coverage decisions](plan-review.test.js) exercise all ${extraCount} related charges. [Browser tests](check_reviews.py) verify links, exclusions, drafts and editable returns. Pending checks keep the displayed amount scoped to entered rows. [Split charges](split-links.test.js) link one check to multiple rows and reopen it if any target changes or disappears. [Mobile tests](check_split_links.py) select across pages and confirm a 10,000-row subtotal.`,
    '- The [location audit](check_regions.py) matched all 71 names, codes and statuses on 16 December 2026. The 60 public locations included eight restricted and two preview regions. [Region tests](plan-regions.test.js) exercise synthetic price matching by region, filtered moves and price holds. [Browser tests](check_bulk_regions.py) reconcile all 71 Excel subtotals against a 10,000-row fictional inventory. [Commercial Cloud](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices#api-property-details) is the only supported cloud for retail queries. All 11 Government, DoD and China entries require quotes. Access and live SKU availability require separate verification.',
    '- [Repricing checks](check_evidence.py) cover mismatched currencies, units and manual dates. [Bulk checks](check_overlap.py) flag overlapping charges, including after a rename. Billing scope and shared allowance allocation still need user confirmation.',
    '- [Individual entry](check_companions.py) checks every starting service and related charge, including renamed or reordered workbook rows. [Group tests](tier-pricing.test.js) and [browser coverage](check_groups.py) check tier boundaries, allocation, mixed or missing rates, privacy, review and expiry.',
    '- [Database](retail-databases.test.js), [analytics](retail-analytics.test.js), [integration](retail-integration.test.js) and [operations](retail-operations.test.js) tests cover 420 additional mappings. Their product, SKU, meter and unit identifiers were checked against East US or Global primary consumption records. Several sizes can share one per-core meter. Check licenses separately.',
    '- Live retail lookup and calculation checks passed for East US SQL Database General Purpose Gen5 (2 vCores, compute only), PostgreSQL Flexible Server General Purpose D2ds v6, Synapse serverless SQL and App Configuration Developer excess requests, plus Global Bastion Basic and Event Hubs Standard throughput. Unverified combinations still require a fresh match or quote.',
    '- [Cosmos DB](cosmos-provisioned.test.js) checks three regional meters across 10,000 rows. [Mobile tests](check_cosmos.py) verify that the Global primary and the deployment region remain distinct through returns. Validate manual throughput by write mode and region, storage separately and autoscale with a quote. [DocumentDB](retail-databases.test.js) pairs provisioned GiB-months with a verified node equivalent or a quote. A vCore price alone cannot identify an M-series node.',
    '- Live API and calculation checks passed for East US DocumentDB General Purpose Storage, East US Cosmos DB single-write manual throughput and transactional storage, and West US Cosmos DB multi-write manual throughput. The East US Cosmos DB pairs required matching regional records and Global primaries. These checks apply only to the individual meters at the time of testing.',
    '- [Bandwidth tests](bandwidth-tier.test.js) and [browser checks](check_bandwidth.py) cover both internet routes, missing and mismatched regional tiers, pooled usage and repeated spreadsheet edits. East US API calculations passed for both routes. Limit Microsoft network lookup to 10,100 GB where the API and public table still agree, and transit ISP to 500,000 GB. Confirm eligibility and source routing. Use a quote above these limits.',
    '- [Duplicate allowance checks](allowance-risks.test.js) cover the built-in monthly grants. [Mobile review](check_grant_review.py) checks 10,000 groups, explicit merging, preserved row identities and independent entitlements. A quote is needed when one allowance spans incompatible meters. Review manually entered allowances separately and use one plan per month.',
    '- [Virtual Desktop](avd-hosts.test.js) checks Azure session host compute for Windows 10 and 11. Both labels passed a live East US Standard_D2s_v5 lookup and calculation. [Mobile tests](check_avd.py) verify OS changes, manual exceptions and sorted Excel returns. Confirm license eligibility and external user fees separately.',
    '- [Static Web Apps](check_static_prices.py) compares three Standard components against the Microsoft price table and retail response. All 54 checks passed across 18 regions with matching labels. East US 3, Saudi Arabia East and Southeast Asia 3 lacked a selectable price for comparison. [Bulk tests](static-web.test.js) pool 100 GB once and [mobile tests](check_static_web.py) keep existing quotes.',
    '- [Usage entry](check_list_usage.py) finds line 10,000, previews per-resource and combined readings and checks sorted price returns. [Batch tests](list-usage.test.js) cover exact units, scope, meter IDs, zero usage and counts that require review.',
    '- [Managed Redis](check_managed_redis.py) compares all 88 East US PAYG combinations against the one-node and two-node price columns and an active retail response. [Browser tests](check_redis.py) use one meter for both modes and check a mixed 10,000-row inventory. Confirm preview eligibility and regional availability. X1 and reserved terms require a quote.',
    '- [Managed Foundry sessions](README.md#price-managed-foundry-agent-sessions) use allocated vCPU-hours and GiB-hours summed across running sessions. [Mobile checks](check_foundry.py) reject switched hourly offers, verify 10,000 rows with fictional rates and preserve the original IDs through a reversed workbook. On 16 December 2026, [regional checks](check_foundry_prices.py) verified all 64 listed prices and costs against the Microsoft table. CPU and memory matched in 32 of 60 public regions. The other 56 combinations had no listed price and stayed unpriced. Review models, tools and monitoring separately. Hosted on AKS needs different rates.',
    '- [Monthly grants](retail-allowances.test.js) cover Automation, API Management, Event Grid, Analytics Logs, Logic Apps, Functions and Container Apps. [Browser checks](check_allowances.py) exercise a zero first tier and [capacity checks](check_capacity_offers.py) separate dedicated gateways and namespaces from the starting meters.',
    '- Fresh API price and calculation checks passed for Functions Consumption (Global) and Flex On Demand (East US), each with separate execution count and GB-second meters. East US Container Apps Consumption requests also passed. Check grant eligibility, subscription scope and software coverage before using these offers.',
    '- [Alternative units](alternate-components.test.js) and [sorted workbook returns](check_alternate_units.py) exercise separate hourly checklists for Container Instances, Logic Apps Standard and NetApp Files alongside their starting units. Linked rows are priced only once.',
    '- [Manual quotes](manual-quotes.test.js) and [browser tests](check_quote_editor.py) exercise references, expiry, replacement and privacy. A [10,000-row check](check_quote_inventory.py) repeats an Excel return with dated quotes and removes all expired prices from the current subtotal. Users establish the validity of manual prices and supply the deadlines.',
    '- [AI pricing](retail-intelligence.test.js) includes 31 sets of OpenAI input, cache read and output identifiers. [Linked model tests](model-links.test.js) reject mismatched model and region combinations. Check model retirement, context class and any separately billed cache writes. [Platform pricing](retail-platform.test.js) checks IoT, DevOps and management offers.',
    '- [Offer search](check_offer_search.py) filters long SKU lists on mobile and keeps excluded rows out of updates. In a second mobile test, 2,000 Azure Files rows and 8,000 linked charges need five distinct price queries. [Quote help](check_quote_help.py) verifies editor and workbook guidance for every starting unit without a curated match. Manual entry dates cannot establish quote validity.',
    '- [Fabric capacity](fabric-capacity.test.js) checks F2 through F2048 using one regional Compute Pool price per CU-hour. A fresh East US response passed size conversion, cost and saved plan checks for all 11 sizes. [Browser checks](check_fabric.py) cover mixed capacities. Exclude workload breakdowns already covered by the base price. Confirm reservations, pause settlements and viewer licensing separately.',
    '- [Infrastructure](retail-infrastructure.test.js) checks Azure Files on a 730-hour basis, host and license meters, Grafana, Entra External ID and Load Testing. Confirm each load test minimum first. [Specialty services](retail-specialty.test.js) check Site Recovery, Cassandra disks and backups, and hourly NetApp capacity. Price each deployed node, its disks, extra backups and any outbound traffic separately.',
    '- [Clusters](retail-clusters.test.js) check HDInsight node roles, Stream Analytics monthly tiers and Data Explorer markup. [Connectivity](retail-connectivity.test.js) checks Network Watcher, Maps, SignalR, Firewall Manager and scalable gateways. Sum SignalR overage after the daily grants. Confirm separate negotiated volume discounts.',
    '- [Zone 1 pricing](retail-edge.test.js) uses the peering location for ExpressRoute and the serving edge for Front Door. Confirm the billing zone for each service. Excludes ExpressRoute Direct and classic Front Door. Confirm high-volume offers and profile fee proration separately.',
    '- Checked 219 additional offers against primary consumption metadata. Live response and cost checks passed for East US Azure Files SSD LRS provisioned v2 storage and Stream Analytics Standard V2, Global Entra External ID Basic and Site Recovery, a Zone 1 Standard metered 1 Gbps ExpressRoute circuit and Nonregional Red Hat OpenShift General Purpose four-vCPU worker licensing.',
    '- [VM trace](check_vm_trace.py) and [deployment tests](check_deployments.py) preserve missing usage, two autoscaling node pools and conditional resources in scoped public examples. Elapsed hours and fictional rates are test inputs.',
    `- Further live API checks passed for Global Automation job minutes, Event Grid Basic and Logic Apps Consumption actions, plus East US API Management Consumption and an East US OpenAI GPT-5.5 Global Standard short-context input offer. All ${retail.rules.length.toLocaleString('en-US')} combinations are covered by synthetic checks. Each real lookup still requires a fresh primary response.`,
    '- Live metadata checks used selected regional and Global queries. The lookup path was checked with primary East US P10 LRS disk and Standard_v2 gateway offers, both Global Private Link processing directions, Global Traffic Manager Azure Endpoint queries, DNS public queries and Zone 1 DNS Security Policy queries. Inbound and outbound resolver endpoints and forwarding rulesets matched separately filtered primary records from one blank-region DNS response. The automated tests do not check every live price.',
    '- [Compute, databases, storage and analytics](charges-data.test.js), [networking, security, identity, management and developer tools](charges-network.test.js) and [AI, integration and IoT](charges-apps.test.js) include worked fictional costs. Cost checks in Excel list the scope and Microsoft reference for each selected guide.',
    '- **Quote** means a user supplies the unit price. **Retail lookup** means the estimator can select a matching Microsoft retail rate within the stated scope. These labels describe implemented paths. A quote entry does not establish that Microsoft has no public rate.',
    '- The last column lists checks still left to the user. A priced row covers its own meter. It cannot establish that a deployment includes all required charges.',
    '',
    '## When a service is ready',
    '',
    '1. Confirm billing units, related charges and shared allowances for the supported scenario using current Microsoft guidance. Show limitations in the editor.',
    '2. Verify a retail match when available or document why an authorized quote is needed. Preserve price context and flag stale, ambiguous or missing answers before presenting a final estimate.',
    '3. Test a worked estimate with independent expected amounts. Repeat the import after editing and reordering. Check row identity, dates, units, sources, blanks and zeros.',
    '4. Pass the browser workflow on the deployed site and record the supported scenario and remaining exceptions here.',
    '',
    '## Guide inventory',
    '',
    'Each service name links to its Microsoft reference. Regenerate this file with `node service-coverage.js` after changing a guide or pricing path.',
    ''
  ];
  for(const category of categories) {
    const names=search('',category);
    lines.push(`### ${category} (${names.length})`,'',
      '| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |',
      '| --- | --- | --- | --- | --- | --- |');
    for(const name of names) {
      const {url,sku,unit,check}=profiles[name];
      const alt=review.capacityGuides[name]||review.unitGuides[name];
      const list=items=>items.map(m=>md(m.label)+' ('+md(m.unit)+')').join(', ');
      const extras=[
        components[name]?.length && ((alt?'**Starting unit** · ':'')+list(components[name])),
        alt && ('**For '+md(alt.unit)+'** · '+list(alt.extras))
      ].filter(Boolean).join('<br>')||'Single starting offer. Confirm exclusions.';
      const quote=retail.quoteAdvice({service:name,unit});
      const notes=[countChecks[name],globalThis.PlanChargeGuides[name]?.scope||check,alt?.hint,alt?.caution,quote].filter(Boolean).join(' ');
      lines.push(`| [${md(name)}](${url}) | ${md(sku)} | ${md(unit)} | ${pricing(name)} | ${extras} | ${md(notes)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
};

if(require.main===module) fs.writeFileSync(path.join(__dirname,'SERVICE-COVERAGE.md'),render());
module.exports=render;
