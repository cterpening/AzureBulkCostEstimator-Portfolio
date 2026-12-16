# Website backlog

## Active goal · All Azure services from pasted list to verified estimate

Support every service and resource type, including those added since the
latest Microsoft name index. Treat the 135 guides as a starting point.
Follow the [service coverage tracker](SERVICE-COVERAGE.md). For each guide,
verify one-resource and bulk calculations, editable returns, price matching
or a documented quote route, rate validity and any required related charges.
Track unresolved billing decisions separately from calculation tests. Keep
private inventories, credentials and price data outside the repository.

## v0.4 · Bulk editing and monthly forecasts

- [x] Add [Edit as table](docs/plan-grid.js) with filtered, sorted multi-cell paste,
  fill down, undo and a whole-plan preview. [Browser tests](check_grid.py)
  cover 30,000 pasted cells on 10,000 rows, protected quotes, changes on
  other pages and cancellation. Blank pasted cells keep existing inputs.
- [x] Complete WEB-08 for explicit subscriptions and forecast months.
  [Try the five-row example](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet/months)
  and open Billing details. [Tests](billing-months.test.js) verify independent
  groups across 250 subscriptions and ten months. [Mobile checks](check_billing_exchange.py)
  preserve IDs and terms for 10,000 rows, 1,250 subscriptions and 2,500 grants
  across Excel, CSV and saved plans. Current rates apply to forecast months.
- [x] [Check regional matches](REGIONAL-COVERAGE.md) for 81 starting offers
  across the 60 public locations. Track 50 fixed billing locations separately
  and keep four quote paths explicit. [Catalog tests](check_regional_examples.py)
  verify every region filter. Bulk moves show the check for the destination,
  without importing a price from the snapshot.
- [ ] Expand the regional checks to additional SKUs and investigate held
  schedules. Keep region-specific quotes available where public rates are
  incomplete. Keep deployment access and capacity separate from rate checks.

## Paste, pricing and accuracy

- [x] [Preview starting charges](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#examples)
  for a single service or a custom mix of the 135 guides. Keep prices blank.
  [Mobile checks](check_guide_examples.py) cover all 135 individually and a
  sorted Excel return. [Bulk checks](guide-examples.test.js) price 10,000
  synthetic rows, hold missing quotes and expire the whole batch.
- [x] Keep declined meter changes on hold across [reordered returns](plan-answers.test.js).
  Verify pricing timestamps, alternate billing quantities and linked license
  reviews through [Excel and CSV](check_return_consent.py).
- [x] Match ten East US ExpressRoute Gateway, Public IP and Firewall meters
  to Global primary records. Verify both records agree on the named offer,
  price, unit, dates and meter ID in [network tests](retail-network.test.js).

- [x] Search and preserve all 2,082 distinct resource types in Microsoft FinOps
  v15. Accept unlisted names, region, SKU and unit. Allow a direct Excel
  download with unresolved items. [Tests](plan-sheet.test.js) cover 6,280
  service, type and display entries and a separate 10,000-row return.
- [x] Offer 384 extra charges for 126 guides, with 59 quantity checks. The
  [mixed mobile example](check_sheet.py) keeps seven IDs and returns the
  same fictional $43 monthly total twice, from both a blank and a saved list.
- [x] Hold expired lookups and changed-meter prices. Test delayed timers,
  editing, export and baselines in [Chromium](check_expiry.py).
- [x] Exercise all 135 starting meters and 384 optional charges in a
  [10,000-row browser test](check_catalog.py). Synthetic inputs produced
  the same $15,149.32 monthly total in CSV and Excel with every ID intact.
- [x] Check mismatched currencies, usage units and billing quantities on
  [file import](plan-import.test.js). Hold changed lookups on reopen or
  [spreadsheet return](check_evidence.py). Preserve manual entry times.
  Confirm usage on a unit change, including repeated imports.
- [x] Warn when selected charges overlap existing meters. Preserve parent
  services through renamed rows and require review before repeating usage
  on matching generated charges in [bulk edits](check_overlap.py).
- [x] Review the starting offer and optional meters for all 135 guides.
  The nine single-meter cases have explicit scope notes. Verify the editor
  and Cost checks worksheet in [Chromium](check_companions.py).
- [x] Publish [six quote scenarios](QUOTE-SCENARIOS.md) and [check their CSV](quote-scenarios.test.js).
  Cover P2 reviewers, paid seats, replication, one plan allowance, recording
  modes and per-recipient email charges. Keep actual contract terms manual.
- [x] Add [network](check_network_prices.py), [Virtual WAN](check_virtual_wan_prices.py),
  [Traffic Manager](check_traffic_manager_prices.py) and [Defender](check_defender_prices.py)
  pricing checks. Test primary regions, shared connection meters, duplicate
  firewall and time charges, both peering ends and net excess usage. Offer
  two [guided inventories](check_starter_lists.py) for VPN and Virtual WAN.
- [ ] Recheck VpnGw4AZ and VpnGw5AZ excess connection records. Check
  inter-VNet traffic, firewall capacity and Azure Firewall paid add-ons.
  Require a verified quote when rates or deployment terms cannot be established.
- [x] Verify [Key Vault and Managed HSM](check_key_vault_prices.py),
  [AI Language](check_ai_language_prices.py), [DevOps](check_devops_prices.py)
  and [storage](check_storage_prices.py) against Microsoft. Test a shared
  language meter, paid user-days, a storage allowance before further tiers,
  key versions, registry builds and both Table encryption scopes.
- [x] Offer [three more worked examples](check_starter_lists.py) for a
  shared text schedule, Premium vault and Standard registry. Show the
  features that share one query on the price selection screen.
- [ ] Recheck Table account-key RA-GRS capacity against the API and rate
  card, RA-GZRS writes against regional primary records and Austria East
  against every Key Vault HSM advanced band. Keep mismatches on hold.
- [x] Verify [Entra Domain Services](check_domain_services_prices.py),
  [Logic Apps storage](check_workflow_storage_prices.py), [recovery and
  migration](check_recovery_prices.py) and [Content Understanding](check_content_understanding_prices.py).
  Keep GPv2 product pairs, shared storage tiers, compressed egress and cached
  token roles distinct. Link charges in four [worked inventories](check_starter_lists.py).
- [ ] Recheck 39 domain price date conflicts and 12 source regions with
  missing or conflicting bandwidth. Verify cross-continent routes,
  cache transaction classes beyond reads and writes and other deployment
  types for linked models. Require evidence before pricing these cases.
- [x] Filter pasted lines by missing inputs, pricing details and readiness.
  [Phone tests](check_list_usage.py) keep all source lines in the Excel file.
  Add eight linked examples with quantities and billing guidance.
- [x] Check [API Management](check_apim_prices.py), [managed online replicas](check_endpoint_prices.py),
  [Sentinel](check_sentinel_prices.py), [Virtual Desktop](check_external_access_prices.py),
  [Automation, Confidential Ledger and DNS Security Policy](check_operations_prices.py).
  Keep registration periods, graph minima, scale-out units and zone selections explicit.
  Record exceptions in [service coverage](SERVICE-COVERAGE.md#what-the-checks-establish).
- [x] Verify [VPN transfer pricing](check_vpn_transfer_prices.py) from 16 named
  source locations across three zones. Preserve source regions and hold
  unlisted routes. Keep [snapshot bandwidth](disk-snapshots.test.js) separate
  from Internet traffic. [NetApp replication](check_netapp_replication_prices.py)
  remains on a volume quote while the API returns an hourly unit.
- [ ] Verify the [11 remaining related units](SERVICE-COVERAGE.md#related-charges-without-a-matching-retail-unit).
  Recheck snapshot copy reads and per-GiB NetApp replication evidence.
  Keep physical-core, software license and provider charges on quotes unless
  the exact product, unit, region and applicable terms can be verified.
  Repeat the regional, quantity, expiry and return checks for new meters.
- [ ] Verify additional scenarios for each guide, including regional
  restrictions, commitments and licenses. Distinguish user confirmation
  from automatic checks before describing the whole estimate as complete.
- [x] Run [separate inventories](check_inventories.js) for each guide,
  covering 1,350,000 synthetic rows with quote expiry, reordered CSV
  returns, saved plans and independent cost checks.
- [x] Confirm billing counts in all 59 flagged guides. [Mobile bulk review](check_list_counts.py)
  keeps each original count, skips mismatches and clears dependent usage
  on undo. Add five [worked examples](check_starter_lists.py) for DNS,
  policies and integration accounts, NetApp Files, Cassandra and DocumentDB.
- [x] Compare six more starting units with Microsoft pricing. Reproduce
  [pooled zones](check_dns_zones.py), [managed nodes](check_managed_nodes.py)
  and [hourly charges](check_account_hours.py). Record pricing exceptions
  and regional gaps in [service coverage](SERVICE-COVERAGE.md#what-the-checks-establish).
- [x] Match 1,723 SKU and unit combinations across 126 guides and VM
  compute on seven guides. Support exact retail IDs, private requests, bulk
  selection, nine-decimal prices and evidence in Excel and CSV. See
  [coverage and verification limits](SERVICE-COVERAGE.md#retail-matching).
- [x] [Select SKUs before downloading Excel](check_list_offers.py). Test
  all 1,723 [unit and SKU choices](plan-sheet.test.js), apply one to
  10,000 matching lines and preserve original text, IDs and exceptions.
- [x] [Keep noncommercial clouds out of retail requests](check_bulk_regions.py).
  Price a 71-region plan with 60 synthetic public rates and 11 manual
  quotes in a reordered input sheet. Block incompatible VM price files.
- [x] Choose one offer for matching rows across pages. The
  [10,000-row browser test](check_bulk_offers.py) prepares one query for
  9,940 SQL database rows. It preserves the other 60, including free and
  manually priced rows, and checks the saved plan and editable CSV return.
- [x] Add 420 mappings for database, analytics, integration and operations
  meters. Verify that one per-core response can safely price distinct sizes.
  A matching nonprimary copy cannot override a primary billing record.
- [x] Expand retail matching to 124 guides with 219 additional offers.
  Confirm all 219 sets of meter dimensions, units and bands against primary
  metadata. Check fresh responses through cost calculation for Azure Files,
  Stream Analytics, Entra External ID, Site Recovery, ExpressRoute and OpenShift.
  [Infrastructure tests](retail-infrastructure.test.js) check the 730-hour
  storage conversion and linked tier choices. [Cluster tests](retail-clusters.test.js)
  group 10,000 jobs by monthly scope and keep dedicated capacity separate.
- [x] [Search long offer lists](check_offer_search.py) without dropping row
  exclusions. Paste 2,000 Azure Files shares on mobile. Verify that 8,000
  linked charge rows bring the total to 10,000 IDs and only five retail
  requests. [Check quoting instructions](check_quote_help.py) for the four
  starting units without a built-in match. Verify 1,723 offers and one
  exact meter ID over repeated Excel and CSV returns in [Chromium](check_evidence.py).
- [x] [Review several pasted prices together](check_retail.py). Keep each
  response with its query and entry time across pages, searches and retries.
  Retain partial matches, require explicit selection and leave expired or
  ambiguous charges unpriced. Test two prices entered 30 seconds apart.
- [x] [Filter price groups on mobile](check_price_search.py) by region,
  service, SKU or individual row. Download only matching queries and
  apply 5,000 selected prices out of a 10,000-row synthetic inventory.
  Show selections outside the search and filter held or expired prices.
- [x] Check separate counts and execution time for Functions Consumption
  and Flex On Demand. Verify all four offers, Container Apps requests and
  Container Instances Windows software with live primary responses through
  cost calculation. [Test grant boundaries and conversion](retail-allowances.test.js).
- [x] Keep hourly Container Instances, Logic Apps Standard and NetApp Files
  charges separate from the default checks. [Test mixed-unit selection](check_alternate_units.py)
  on mobile and repeated Excel returns. [Reconcile 5,000 container groups](alternate-components.test.js)
  with separate hourly memory across 10,000 priced rows.
- [x] Preserve manual quote references and UTC expiries, require review for
  changed terms and hold expired rates. Check [individual and bulk edits](check_quote_editor.py),
  [10,000 quoted rows](check_quote_inventory.py) and [mixed currencies](currency-returns.test.js).
- [x] Price 11 Fabric PAYG capacity sizes from the regional Compute Pool
  meter. [Check the conversions](fabric-capacity.test.js) and [mobile workflow](check_fabric.py).
  Verify F2 through F2048 cost calculation and saved rates from one
  East US response. Keep overage and storage separate.
- [x] Add [manual Cosmos DB throughput and storage](cosmos-provisioned.test.js)
  and [DocumentDB General Purpose Storage](retail-databases.test.js).
  Keep usage and deployment region separate from primary meter region.
  Test matched pairs, mismatches and manual replacement [on mobile](check_cosmos.py).
  Verify fresh API pricing and calculations for all four additions.
- [x] Check [Managed Redis](check_managed_redis.py) against both hourly
  PAYG columns and one East US response. Verify 44 sizes in both modes,
  Excel and CSV evidence and [10,000 cache rows](check_redis.py). Keep
  X1 out of the selector until both pricing columns can be verified.
- [x] Verify complete [bandwidth tiers](bandwidth-tier.test.js) for two
  East US source routes. Require regional evidence for every Global tier.
  Block gross volumes over 10,100 GB for the Microsoft network and
  500,000 GB for transit ISP until supported by a quote.
- [x] [Search the pasted list and enter usage before Excel](check_list_usage.py).
  Check 10,000 rows, mixed counts, combined readings, precise totals,
  batch undo, untouched controls and sorted price returns. [Unit tests](list-usage.test.js)
  enforce matching dimensions and preserve existing readings.
- [x] Check [Static Web Apps](check_static_prices.py) Standard, managed
  edge and bandwidth against the Microsoft pricing page in 18 regions.
  Test [subscription-wide allowances](static-web.test.js) and a
  [mobile workbook with a manual quote](check_static_web.py).
- [x] Price [Azure Virtual Desktop session hosts](avd-hosts.test.js)
  for explicit Windows 10 and 11 SKUs at Linux compute rates.
  Verify a shared query, [mobile OS selection](check_avd.py), held prices
  and 10,000 rows. Keep Windows Server and Azure Local on quotes.
- [x] Price [Standard Service Bus and Relay](messaging-pricing.test.js)
  from regional evidence. Test separate operation, connection and transfer
  groups, local tier exceptions and 10,000 operation rows. Compare the
  [published prices](check_messaging_prices.py) and verify [mobile returns](check_messaging.py).
  Require regional evidence on Basic, Premium and hourly Relay. The live
  check matched 442 of 464 combinations. Track the [22 exceptions](SERVICE-COVERAGE.md#what-the-checks-establish)
  and revisit them when Microsoft publishes consistent regional evidence.
- [x] [Check standalone usage groups for missing base fees](check_messaging_base.py).
  Show one open review for 10,000 pooled Standard operations and require
  listener coverage for Relay transfer. Retain saved reasons across row
  reordering and check again when the covered inventory changes.
- [x] Let users [try examples in the sheet builder](check_starter_lists.py)
  before uploading a workbook. Keep usage optional and prices blank. Check
  that replacing the example removes its preset readings and extra charges.
  Match all 10,000 downloaded IDs to the plan and prepare one retail request.
- [x] [Calculate elapsed seconds and eligible Arc days](native-usage.test.js)
  from the exact published price. Check the [regional records](check_time_meters.py),
  [10,000 rows on mobile](check_time_prices.py), quote replacement, held rates,
  [Excel, CSV and historical reports](pack-roundtrip.test.js).
- [x] Price [Analytics Logs](check_analytics_prices.py) in the workspace
  region. Use the same PAYG grant across three guides, confirm distinct
  [telemetry](check_analytics_usage.py) and separate interactive retention.
- [x] [Price Notification Hubs](check_notification_prices.py) per namespace
  and group gross pushes once per subscription and tier. Check add-ons,
  missing bases and overlapping net charges in [cost tests](native-usage.test.js).
- [ ] Recheck the date conflicts and unavailable offers listed in the
  [coverage report](SERVICE-COVERAGE.md#what-the-checks-establish) as
  Microsoft updates its pricing records. Verify partial-month billing
  and shared allowances spanning differently priced regions separately.
- [x] Price [hosted Foundry sessions](README.md#price-managed-foundry-agent-sessions)
  by allocated CPU and memory. Reject switched hourly meters and preserve
  10,000 priced rows through a [reversed workbook](check_foundry.py).
  [Check regional rates](check_foundry_prices.py) against Microsoft's table.
  Model tokens, tools and monitoring are separate.
- [x] Check [fixed periods](check_edge_months.py) for Azure Local and IoT Central.
  Price [Network Protection](check_protection_prices.py) and [Communication
  Services](check_communication_prices.py) with verified billing regions.
  All 131 guides with built-in offers now have a starting-unit lookup.
- [x] Check current service and product names for Azure Migrate, Entra ID,
  Entra Workload ID and Power BI Pro. The [candidate search](check_guide_prices.py)
  on 16 December returned only unrelated Entra External ID and provisioning
  meters. Keep these starting charges on quotes or exact IDs.
- [ ] Revisit subscription and migration offers if Microsoft publishes matching
  consumption meters. Prioritize grant and tier calculations,
  deployment-specific AI prices and explicit capacity sizing. Keep quotes
  available for negotiated, restricted and unverified prices.
- [x] Add 187 mappings for AI, IoT, platform services and shared allowances.
  Verify the paired input, cached input and output roles for 31 OpenAI
  combinations. Separate API Management and Event Grid capacity checks
  from the default consumption scenarios.
- [x] Confirm new live API meter examples for Automation, API Management,
  Event Grid, Logic Apps, Log Analytics and OpenAI. Validate all 187 new
  identifiers and unit schedules against primary consumption metadata.
- [x] Verify all 131 [retail starting examples](check_guide_prices.py)
  against the API on 16 December 2026. Test single and bulk price selection,
  native tiers, monthly conversions, CSV returns, saved plans and expiry.
  See the exact examples in the [guide inventory](SERVICE-COVERAGE.md#guide-inventory).
- [ ] Verify more live combinations by service and region, including
  databases and AI deployments. Collect explicit pricing evidence for each
  profile. Keep ambiguous, throttled and unsupported requests unpriced.
- [x] Support shared monthly marginal rates for an explicitly named scope.
  Check compatible meters, scope changes, exact billing boundaries, repeat
  imports and stable allocation in [tier tests](tier-pricing.test.js) and
  a [worked browser example](check_groups.py). Verify Private Link in
  both directions, Traffic Manager Azure Endpoint and DNS public queries.
- [ ] Verify variable daily DNS zone populations and private queries when both
  price bands are published. Reject offers missing expected bands.
- [x] Check 71 location names and codes against [Microsoft sources](check_regions.py).
  [Region tests](plan-regions.test.js) cover the 10,000-row move, tier groups,
  a separate request per region and rejection of wrong-region responses.
  [Mobile browser tests](check_bulk_regions.py) check Excel selection, costs,
  assignment, filters, overwrite confirmation and prices on hold.
  A 10,000-row inventory with fictional prices reconciles all 71 Excel
  subtotals to $703,725.44, with 50,000 open checks still shown separately.
- [ ] Verify service and SKU availability, billing locations and pricing evidence
  by region and cloud. A region in the picker makes no claim of availability.
- [x] [Review a charge split across existing rows](check_split_links.py)
  and reopen the decision if a linked target is removed or changed.
- [ ] Reconcile the name index with new Microsoft releases. Keep unlisted
  services and source text editable when mappings change.

The v0.2 prototype supports the workflow below.
Work on one item at a time and record the tests that passed beside each
completed item. Later version numbers are suggestions.

## v0.2 · Turn a rough list into a usable input file

**Release check** — Someone who only knows the service names and counts can
paste the following list, download a partially filled workbook, ask a teammate
to complete it and bring the answers back into the same plan.

```text
4 VMs
4 managed disks
SQL
Blob Storage
1 VM
```

- [x] **WEB-01 · Preview the matches before adding rows.**
  Extend [Paste a list](docs/plan-loader.js) and [service matching](docs/plan-import.js).
  Show the original line, matched service, count and unit. Make unresolved
  names easy to filter even after the first five lines. Ask the user to
  clarify SQL or explicitly keep a custom meter. Preserve both VM rows and
  leave both missing counts blank. Cancel must leave the plan unchanged.

  Passed in `plan-import.test.js` and `check_browser.py` with a keyboard,
  a narrow viewport, repeated labels and a list reaching the 10,000-row limit.

- [x] **WEB-02 · Download editable inputs from the current plan.**
  Extend the [Excel template](docs/plan-workbook.js) and [CSV writer](docs/plan-files.js).
  Offer an input file alongside the existing report. Carry over confirmed
  names, counts, regions, SKUs, units and usage. Offer a preview before
  including rates. Keep sample data visibly separate. After resolving SQL
  above, both formats must contain five editable rows with no invented rates,
  totals or example usage. Include field instructions in Excel.

  Passed in `plan-files.test.js`, `plan-workbook.test.js` and `check_browser.py`.
  CSV and Excel agreed on all five IDs and both unknown counts. Tests covered
  opt-in prices, sample redaction, zero and six-decimal rates.

- [x] **WEB-03 · Reimport answers without duplicating resources.**
  Give exported input rows stable IDs. Preview updates, additions, conflicts
  and absent rows before applying. Reorder the five rows, fill one unknown,
  and reimport the file twice. Expect one change the first time and none the
  second. Reject duplicate IDs. Keep existing answers when a returning cell
  is blank unless the user explicitly clears it. Preserve the baseline.

  Passed in `plan-answers.test.js` and `check_browser.py`. The reordered
  workbook updated one row on first import and zero on the second. Tests
  covered conflicting billing details, missing IDs and baseline preservation.

- [x] **WEB-04 · Show exactly what is still missing.**
  Extend [Needs input and Review next](docs/planner.js) with a field-level
  checklist. Each entry opens the right row and focuses the field. Show the
  unit and where to find the value. Let users download just the open questions
  with IDs and source locations. Fixing one issue must preserve unrelated
  answers. Confirm that zero usage clears its question and a blank rate
  still withholds the total.

  Passed in `plan-guide.test.js`, `plan-files.test.js` and `check_browser.py`.
  Filtered questions retained the source row and ID after reimport. Entering
  zero usage cleared only that question. The missing price kept the total open.

## Catalog expansion

- [x] **WEB-15 · Find services across the planner and input sheets.**
  Expand the 16 original entries to 135 guided meters across 12 categories.
  Support service names, abbreviations and unambiguous resource types. Add a
  single charge, create several drafts or generate a selected Excel template.
  Each guide includes an official reference, usage prompts and related checks.

  Passed in `plan-services.test.js`, `plan-guide.test.js` and `check_browser.py`.
  Tested every registered name and alias through paste and import, keyboard
  search, multi-category selection, template creation and prices left blank.

- [x] **WEB-16 · Expand related meters within each service.**
  Offer optional companion rows with their own units. Start with container
  memory and requests, OpenAI cached and output tokens, and database storage.
  Check for existing rows before adding charges and keep rates unfilled.

## v0.3 · Prevent common estimate errors

- [x] **WEB-05 · Distinguish combined usage from usage per resource.**
  In [entry](docs/plan-entry.js) and import preview, ask which basis applies
  when a quantity exceeds one and the usage column is ambiguous. Show the
  arithmetic before applying it. Four VMs at 176 hours each and four VMs
  with 704 combined hours must both cost $176 at a fictional $0.25 per hour.
  Preserve the count and selected basis when saving and reopening.

  Passed in [Chromium](check_usage.py) and [10,000 reordered rows](usage-answers.test.js).
  A missing or unconfirmed count also requires a choice for ambiguous readings.
  The [mixed inventory](check_catalog.py) exercises both bases for all 519 meters.

- [x] **WEB-06 · Review related charges once.**
  Start with VM disks, licenses, backups and outbound traffic. Allow each
  related cost to link to an existing row, be added as a draft, or be marked
  inapplicable with a reason. Keep unresolved items visible in exports.
  Linking the four existing disks above must add no charge rows. Show the
  priced subtotal separately from the status of the dependency review.

  Verified all 384 decisions in [model tests](plan-review.test.js), including
  changed or missing targets. [Browser tests](check_reviews.py) cover shared
  links, bulk exclusions, per-row drafts, reports and repeated imports.
  The [10,000-row review workbook](review-workbook.test.js) includes 50,000
  related checks. [Link split costs](split-links.test.js) across existing
  rows, search and confirm the exact IDs [on mobile](check_split_links.py)
  and reopen the check if any part changes or goes missing.

- [x] **WEB-07 · Recheck a price when its billing details change.**
  Keep the source and date of a rate with the saved plan. Mark a manual or
  imported rate for confirmation after a change of region, SKU or billing
  unit. Preserve a price when only a display label changes. Cover a confirmed
  free rate, a stale VM lookup, a fictional rate and reopening an older plan.

- [x] **WEB-08 · Detect a shared allowance entered twice.**
  Add explicit grouping by service, billing scope, month and compatible
  meter. Show the gross quantity, allowance used and billed balance.
  Use a fictional allowance of 5 GB and two 4 GB rows. Exactly 3 GB must
  remain billable regardless of row order. Separate months must reset the
  allowance. Flag inconsistent groups before producing a full estimate.

  One-month grouping and the 5 GB example pass in `tier-pricing.test.js`.
  [Monthly retail tests](retail-allowances.test.js) verify the grant on
  10,000 logs rows, expiry, changed evidence and missing paid tiers.
  [Browser checks](check_allowances.py) cover selection and edited returns.
  [Duplicate grant checks](allowance-risks.test.js) flag separate groups
  drawing on the same retail grant. [Mobile review](check_grant_review.py)
  searches 10,000 groups and verifies an explicit merge, cancellation and
  separate billing profiles. Each decision covers all current group members.
  [Bandwidth checks](check_bandwidth.py) cover the 100 GB allowance and
  volume limits across repeated Excel and CSV returns.

  [Quote checks](manual-grants.test.js) now cover matching named and
  per-row grants, including mixed manual and retail prices. [Pool compatible
  rows](check_row_grants.py) only after preview and confirmation. [Hold
  incomplete schedules](check_schedule_return.py) on a changed meter when
  the original plan is available. [Cross-schedule checks](container-apps-grants.test.js)
  cover Container Apps active and idle seconds and partial deductions against
  known caps. [License checks](check_license_overlap.py) flag overlapping
  user or identity charges and reopen when the terms change.
  [Billing details](check_billing_months.py) shows gross, free and billed
  units. Months reset groups and keep merges, companion links and exclusions
  within their billing scope. Distinct referenced custom quotes with equal
  allowances in the same unit prompt a review, without automatically pooling
  their prices. Confirm eligibility and cross-route or cross-subscription
  allowances against the applicable offer.

## Later · Local scripts and optional chat

- [ ] **WEB-09 · Exchange drafts with a local estimator.**
  Document a versioned, user-initiated export and result import. Keep draft
  files distinct from pricing requests. Test two VMs with different SKUs,
  one unsupported meter and one unknown count. Preserve resource IDs, units,
  source and missing values. For a destination expecting raw operations,
  export 2.5 groups of 10,000 Key Vault operations as 25,000 operations.
  At a fictional $2 per group, both results must be $5. Reject an unknown
  unit or a returned quote if the relevant input changed. Keep the existing
  offline workflow usable without a server.

- [ ] **WEB-10 · Prototype a guided conversation using the same questions.**
  Start with a scripted offline conversation for the five-line example.
  Ask only unresolved questions, accept “I don't know” and show proposed
  edits for confirmation. A changed SKU must trigger the same rate review
  as manual entry. Use the existing calculation path. Never invent a price.

## Large public examples for WEB-01 through WEB-09

Use these as offline test cases. Keep downloads outside the published site.
Start with the first two cases when testing the input sheets. No Azure
deployment is needed. Keep imported usage separate from a monthly forecast.

- [x] **WEB-11 · Keep the original inventory when resolving service names.**
  Filter the [FOCUS 1.0 sample](https://github.com/FinOps-Open-Cost-and-Usage-Spec/FOCUS-Sample-Data/blob/adbdd17a132984d6e8583c149c236d2199c3f5bc/FOCUS-1.0/README.md)
  (`focus_sample_100000.csv.gz`) to Microsoft. Test the 45 resource-type
  counts, then 546 distinct resource IDs. Reimport a corrected sheet twice
  and preserve all 546. Keep three conflicting regions open. In a separate
  meter review, 207 of 330 lines labeled Virtual Machines describe disks
  and 48 of 62 Key Vault lines describe Defender. Require meter confirmation
  before assigning rates. Preserve all 1,770 resource and price ID pairs.

  The [public sample check](check_focus_sample.py) passed in Chromium. It
  verified all three views through Excel, CSV and saved plans. Correcting
  46 single-charge disks twice retained 546 IDs and three region conflicts.
  Historical usage and prices are excluded. Confirm a service and billing
  unit before assigning a price. [Bulk tests](check_focus_inventory.py)
  keep 10,000 original pairs through mapping, undo and repeated returns.
  Mixed summaries require a coverage decision. Imports are limited to one
  account and period and require resource and price IDs.

- [x] **WEB-12 · Test real names that break the paste preview.**
  Use [Microsoft FinOps v15](https://github.com/microsoft/finops-toolkit/releases/tag/v15)
  `Services.csv` and `ResourceTypes.csv`. Check all 160 distinct service
  strings and 2,013 singular display labels. On d655d9a, 126 labels exceed
  64 characters and three begin with 1ES. Preserve the original text for
  correction, including adjacent valid rows. Never turn 1ES into a count.
  Ask which of three resource types “Workspace” means.

  Passed a local Chromium run using the two v15 lists. All 160 service names
  and 2,013 resource labels survived the editable CSV round trip without
  invented counts or prices. Unlisted labels were explicitly kept as custom
  meters. The three Workspace rows were resolved individually. Fictional
  regression cases are in `plan-import.test.js` and `check_browser.py`.

- [x] **WEB-13 · Test a multi-service deployment with autoscaling.**
  In the [AKS quickstart](https://github.com/Azure/azure-quickstart-templates/blob/13af6b46004dfca37140cea25fd12fb4677f176e/quickstarts/microsoft.network/aks-application-gateway-ingress-controller/azuredeploy.json)
  keep two initial three-node pools separate. Ask for runtime per pool,
  preserve the test VM and check gateway capacity separately. Repeat with
  [FinOps hub](https://github.com/Azure/azure-quickstart-templates/blob/13af6b46004dfca37140cea25fd12fb4677f176e/quickstarts/microsoft.costmanagement/finops-hub/azuredeploy.json).
  Its 586 declarations include 105 deployment wrappers. Resolve conditions
  and loops before proposing quantities. Never bill the wrappers.

  [Deployment checks](check_deployments.py) passed on the pinned templates.
  The two AKS pools retained 2,201 and 2,707 fictional combined hours after a
  reordered return. The FinOps hub test excluded 105 wrappers and 128 existing
  references. For the selected five resource classes, three factories and two
  storage accounts were resolved. Two quantities depending on generated
  options remain blank. Of 90 loops, 60 were disabled, 6 resolved to role
  assignments and 24 stayed unresolved. No loop charge was inferred.
  This is a scoped regression test. General ARM evaluation remains outside it.

- [x] **WEB-14 · Verify a complete and an incomplete large estimate.**
  Take the first 10,000 [Azure VM trace](https://github.com/Azure/AzurePublicDataset/blob/master/AzurePublicDatasetV2.md)
  records in file order. Leave real billing inputs unknown. For an explicit
  fictional test, use positive elapsed seconds divided by 3,600, rounded
  half up to six decimals, and $0.25 per hour. Round each row to cents.
  Expect a $149,339.50 subtotal and no final total while 578 equal-timestamp
  rows are unanswered. A separate 9,422-row subset must give that same total.
  Verify a 10,001st row is rejected without replacing the current plan.

  [Trace checks](check_vm_trace.py) passed for the generated fixture and
  a 2 MiB range of the public V2 trace. The 578 equal timestamps stayed
  unanswered. The 9,422 remaining rows reproduced $149,339.50 with fictional
  rates. A 10,001-row replacement left the saved plan unchanged.

## Checks for every change

Use fictional data. Run `node --test` and `python -m unittest -q test_setup_prices`.
For browser changes extend [check_browser.py](check_browser.py) and run it
with the [documented dependencies](README.md#run-the-checks). Exercise keyboard
navigation, a narrow screen and the 10,000-row case. Keep ordinary file
creation offline. No customer files, keys or cached prices belong in the site.
