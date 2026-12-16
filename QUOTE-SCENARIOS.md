# Six estimates with your own quotes

Use these examples to check a license order, a migration budget or a usage report when a public meter alone cannot establish what you owe. **Every quantity, dollar rate, date and reference below is fictional.** The Microsoft links explain billing units and eligibility. Get the applicable USD rate, term, billing scope and deadline from your agreement or provider before using your own figures.

The first four guides require a verified quote or exact meter ID. DDoS Protection and Communication Services also have [retail offers with regional and usage restrictions](README.md#check-fixed-periods-and-shared-charges). The examples here keep their fictional manual rates so the results are reproducible.

## Try the inventory

1. Start an empty [planner](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet). Choose **Paste a list** and **Spreadsheet rows with a header**. Paste the CSV below, including the header. Review and apply the 16 additions. To try just one example, keep the header and the rows listed for that example.
2. Expect a **$517.00 priced subtotal** for all six examples before the illustrated deadline. The planner treats the imported rates as manual. Keep these rows separate from your own inventory. The examples represent independent workloads for one month.
3. Open **Review charges**. Link each related charge to the existing row IDs shown below. For **Potential duplicate licenses**, confirm distinct usage because the P1 staff and P2 reviewers in these examples belong to different tenants. Record a reason for each exclusion only after verifying it. A link documents coverage without adding a second cost. Open reviews can still hide additional expenses.
4. Use **Save plan** for the private project. To edit a copy in Excel or CSV, use **Download input sheet**. Prices and quote terms are omitted by default. Include them only for a trusted recipient. Sort entire rows, preserve **Planner row ID** and **Related decisions**, then import into the saved plan and approve only intended changes.

```csv
Planner row ID,Resource name,Service,Region,SKU,Quantity,Billing unit,Monthly usage,Usage basis,Included units,USD per unit,Rate source,Pricing group,Additional tiers,Quote reference,Quote expires UTC,Manual entry UTC
pro,Demo tenant,Power BI Pro,Global,"Pro, annual commitment",1,user-month,8.5,each,0,10,manual,,,Demo-Pro,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
p1,Demo staff,Entra ID,Global,P1,20,user-month,1,each,0,4,manual,,,Demo-P1,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
workload,Demo applications,Entra Workload ID,Global,Premium,5,identity-month,1,each,0,2,manual,,,Demo-Apps,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
reviewers,Demo reviewers,Entra ID,Global,P2,1,user-month,1,each,0,8,manual,,,Demo-P2,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
replication,Demo migration,Azure Migrate,eastus,Extended server replication,2,instance-month,1,combined,0,20,manual,,,Demo-Move,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
replica,Demo replica storage,Blob Storage,eastus,Hot LRS,1,GB-month,200,each,0,0.04,manual,,,Demo-Blob,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
writes,Demo replication writes,Azure Migrate,eastus,Replication transactions,1,10K replication operations,4,each,0,0.25,manual,,,Demo-Writes,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
transfer,Demo outbound,Bandwidth,eastus,Quoted outbound,1,GB,20,each,0,0.05,manual,,,Demo-Transfer,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
plan,Demo plan,DDoS Protection,Global,Network Protection,1,plan-month,1,each,0,200,manual,,,Demo-Plan,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
ip-a,Demo network A,DDoS Protection,Global,Additional protected IPs,1,protected IP-month,70,each,0,0,manual,Demo-Plan-IPs,100=5,Demo-IPs,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
ip-b,Demo network B,DDoS Protection,Global,Additional protected IPs,1,protected IP-month,50,each,0,0,manual,Demo-Plan-IPs,100=5,Demo-IPs,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
calls,Demo IP calls,Communication Services,eastus,Voice and video over IP,1,user-minute,40,each,0,0.03,manual,,,Demo-Calls,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
mixed,Demo call A,Communication Services,eastus,Mixed audio,1,mixed recording minute,10,each,0,0.04,manual,,,Demo-Mix,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
unmixed,Demo call B,Communication Services,eastus,Unmixed audio,1,recorded participant-minute,20,each,0,0.02,manual,,,Demo-Tracks,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
sends,Demo recipients,Communication Services,eastus,Email sends,1,email sent,100,each,0,0.01,manual,,,Demo-Sends,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
email-mb,Demo transferred mail,Communication Services,eastus,Email transfer,1,MB of email data,20,each,0,0.05,manual,,,Demo-Mail,2030-06-01T00:00:00Z,2026-03-02T11:00:00Z
```

**Quote expiry is separate from the billing period.** At `2030-06-01T00:00:00Z` the planner holds these example prices and withholds the total. When using a real quote, enter its own exclusive deadline in **Quote expires UTC** and a non-sensitive identifier in **Quote reference**. Leave unknown prices blank. Use zero only for a confirmed zero rate. Reconfirm expired terms with the issuer. A returned sheet with blank rates preserves the prices in the original plan.

## Power BI Pro · $85.00

Row `pro` covers one tenant. Of 25 users who need Pro, 8 already have qualifying E5 licenses. The order adds 17 seats at a fictional annual commitment of $120 per seat. Divide by 12 for $10 per user-month. This particular quote allows half a month for a shared renewal date. Enter 1 tenant and (25 − 8) × 0.5 = **8.5 user-months**. A full month would cost $170. Verify any partial period with the seller. Count each user once across reports and price capacity separately. See [Power BI plans and included licenses](https://www.microsoft.com/en-us/microsoft-fabric/features/power-bi/pricing).

## Entra ID · $80.00

Row `p1` covers a different organization. Of 45 users needing P1 features, 20 have Microsoft 365 E3 and a separate 5 have Microsoft 365 E5. These bundles cover the needed features. Enter 20 additional users × 1 month × $4. Check assigned products before subtracting rights and count each user once, regardless of sign-ins. Match your commitment term to the [Entra plan comparison](https://www.microsoft.com/en-us/security/microsoft-entra-pricing).

## Entra Workload ID · $18.00

Row `workload` covers five distinct service principals using Premium features. Three use Conditional Access and two others have privileged role access reviews. Five identity-months × $2 = $10. Of two human reviewers, one already has P2. Link **Access reviewers** to `reviewers`, an **Entra ID** row with SKU `P2` for one additional user-month at $8.

Use the eligible inventory in the Entra admin center. Microsoft apps and managed identities do not qualify for workload Conditional Access. This example has no managed identity reviews. If you conduct those reviews, confirm the separate licensing rule based on managed identities in the graph. See the [Workload ID licensing FAQ](https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-faqs).

## Azure Migrate (Azure Catalyst) · $30.00

For `replication`, one server is past its first 180 days for the entire estimated month. A second server is still within its own included period. Enter quantity 2 and **combined** usage 1 instance-month at $20. Check each replication start date and the quoted treatment of partial months. [Azure Catalyst pricing](https://azure.microsoft.com/en-us/pricing/details/azure-catalyst/) explains why separate costs can start on day one.

Link the three charges below to `replication`. Both machines contribute to these totals.

| Row ID | Related charge | Calculation | Cost |
| --- | --- | --- | ---: |
| `replica` | Replica storage | 200 average GB-months × $0.04 | $8 |
| `writes` | Replication transactions | 40,000 writes ÷ 10,000 × $0.25 | $1 |
| `transfer` | Replication data transfer | 20 separately billed outbound GB × $0.05 | $1 |

The example uses agentless analysis, no separately billed reads or retrieval and no inter-region transfer. On the storage row, link outbound bandwidth to `transfer` and record that `writes` already covers write operations. Exclude inbound traffic. Verify appliance resources, partner charges and any billed workspace ingestion separately. Change the combined instance-months to zero to model both machines inside the included period. The other rows still cost $10.

## DDoS Protection · $300.00

Row `plan` pays $200 once for Network Protection across two networks in one tenant. Under **Additional protected IPs**, link both `ip-a` and `ip-b`. Count distinct protected public IP resources active all month. The two sets do not overlap. [Network Protection billing](https://azure.microsoft.com/en-us/pricing/details/ddos-protection/) includes 100 per plan. Avoid charging the same resources again through IP Protection.

Both IP rows use **Pricing group** `Demo-Plan-IPs`, zero **Included units**, a starting rate of 0 and **Additional tiers** `100=5`. Keep their SKUs, billing regions, references and deadlines identical. Enter the full counts of 70 and 50. The planner charges (70 + 50 − 100) × $5 = $100 once. Keep the base fee outside this group. Each separate plan requires its own group.

## Communication Services · $4.00

Two IP calls each last ten minutes with two billable participants throughout. Call A has a mixed audio recording. Call B records separate participant tracks. Link the four related charges to `calls`. Exclude captions and chat because neither was used.

| Row ID | Billing basis | Calculation | Cost |
| --- | --- | --- | ---: |
| `calls` | Connected user-minutes | 2 calls × 2 people × 10 minutes × $0.03 | $1.20 |
| `mixed` | Mixed recording | 10 minutes × $0.04 | $0.40 |
| `unmixed` | Unmixed audio recording | 2 participants × 10 recorded minutes × $0.02 | $0.40 |
| `sends` | Email sends | 100 recipients × 1 billable send × $0.01 | $1.00 |
| `email-mb` | Email transfer | 100 recipients × 0.2 MB × $0.05 | $1.00 |

The 100 recipients each receive a separate 0.2 MB message, including headers, content and attachments. [Email billing](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email-pricing) counts both **100 sends** and **20 MB** of transfer. Enter those totals once.

Check [retirement and onboarding dates](https://learn.microsoft.com/en-us/azure/communication-services/acs-retirement-and-breaking-changes-guide) for your workload. Verify participant eligibility, actual connected and recorded time, and recording mode against [Communication Services pricing](https://azure.microsoft.com/en-us/pricing/details/communication-services/). Get separate rates for phone destinations, numbers, carrier messaging or streaming if used.

## Try an Excel edit

Download the editable input sheet with prices included. In **Inventory** find row ID `ip-b` and change monthly usage from 50 to 60. You can reorder whole rows. Return the workbook to the original plan and accept that usage change. The IP allowance stays at 100, so the ten extra IPs add $50 to the fictional subtotal. Reimporting the same workbook leaves it at **$567.00**. [The mobile test](check_quote_help.py) repeats this exercise.

## Reproduce the checks

Run `node --test quote-scenarios.test.js` from the repository root. The tests use the CSV above and a fixed clock, with no Azure account or network request.
