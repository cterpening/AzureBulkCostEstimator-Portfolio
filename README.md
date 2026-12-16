# Azure Bulk Cost Estimator

[**Open the estimator**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/) · [VM fleet calculator](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/fleet.html) · [Local VM prices](#local-vm-prices) · [Website backlog](BACKLOG.md)

[**Paste a list and download Excel**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) for any Azure service. This prototype also supports estimating one resource or importing up to 10,000 rows. Enter only what you know. The planner keeps missing usage and prices visible and withholds the final total until every row has a billing unit, quantity, monthly usage and a unit rate.

## Find services

The [service coverage tracker](SERVICE-COVERAGE.md) lists the starting meter,
unit, price input and outstanding cost checks for every guide.

[Browse 135 service guides](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#services) across 12 categories. Search by product name, abbreviation such as `APIM`, or resource type such as `Microsoft.App/containerApps`. The list builder also searches 2,082 distinct Azure resource types. An ARM type describes a resource, which may have multiple charges or none. Check the match and use the unit on your offer.

- **Add one** opens the editor with a billing unit, usage examples, a Microsoft reference and related charges to check.
- **Add several** keeps your selections across searches and categories. Review the selected list, then add one draft row per service. Quantity, usage, SKU and price start blank.
- **Excel template** creates a workbook for your selections with a Guidance sheet.

Each guide covers one starting meter. For example, the OpenAI guide starts with uncached input tokens. Add separate rows for output and cached input when applicable. Check each unit and price against your offer. Only the Linux VM workflow supports a Microsoft retail price lookup. Other rates are supplied by the user or imported. The catalog includes no price cache.

## Start with a rough list

Choose [**Paste a list**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet). Only the service name or resource type is required. Write the count first if known. Separate region, SKU and billing unit with vertical bars. Leave empty fields in place.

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
2. Open **Add related charges** to include, for example, memory and requests for Container Apps, or cached input and output tokens for OpenAI. Each choice adds a separate unpriced row per matching line. Skip existing charges. Split different rates or bands across multiple rows, and assign shared allowances only once.
3. Choose **Download Excel** even if names are unresolved. Check **Review** for the source line, suggested services and what to verify. For example, `Microsoft.Web/sites` can mean an app or a function. Two Cosmos DB accounts do not specify the number of 100 RU/s blocks. The count stays visible but the billing quantity is blank.
4. Fill in **Inventory**, checking the unit and scale on the quote. Leave unknowns blank. A returned sheet can still be incomplete. Even a zero price requires a unit. **Import file** matches rows by ID. The workbook covers only the pasted list and selected related charges.
5. To work in the browser, resolve unclear names and choose **Add to plan**. The same lines keep their workbook IDs while this dialog stays open. Reimport the original workbook to update those rows. Starting a new list creates new IDs.

The name index uses [Microsoft FinOps toolkit v15](https://github.com/microsoft/finops-toolkit/releases/tag/v15) under its [MIT notice](docs/NOTICE.txt). It contains names and mappings only. To regenerate it, run `python build_azure_names.py`. The script verifies both release files by SHA-256. Search and workbook creation run locally.

### Try the built-in example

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

## Complete a sheet with a teammate

1. **Save plan** downloads the original JSON file with your budget and baseline. Keep it private and reopen it before importing answers if you close the tab.
2. Choose **Download input sheet**. Preview the whole plan, including rows hidden by a filter. Unit prices stay blank unless you opt in. Sample prices are always omitted and those rows are labeled **sample**. Check names, SKUs and usage for sensitive data before sharing.
3. In Excel, fill in the amber cells on **Inventory**. **Guidance** explains the fields and relevant services. The CSV has the same editable columns. Use values only. Leave unknowns blank. For the example, enter 2 for SQL Database quantity.
4. Keep **Planner row ID** unchanged, including when you sort. Give each new resource a unique ID of 1–64 letters, digits, underscores or hyphens. Keep the header. When working in a spreadsheet editor, use XLSX to preserve text such as a SKU with leading zeroes.
5. Choose **Import file** in the original plan. Review new answers, additions, absent rows and conflicting fields. Check only the replacements you accept. Blank cells preserve existing answers, and absent rows stay in the plan. Use the row editor to clear a value. Apply the answers. The example updates one row the first time and none the second time.

An input sheet opened in an empty planner creates a new plan without the old budget, baseline or withheld prices. Cost reports are separate snapshots. Use **Export** for those.

## Track unanswered questions

Choose **Open questions** above the resource table. Search by resource, SKU or source location, then filter by unit, quantity, usage or price. Select a question to focus the field in the editor. **Download questions** creates a follow-up CSV with only the filtered questions, row IDs, source locations, units and collection guidance. Enter answers in the plan or the editable input sheet. A question list is for reference.

When the returned SKU, unit, region or service disagrees with an existing value, check the proposed numeric answers against the meter you retain. Changing the service, SKU, region or unit puts the prior price on hold. Confirm a price for the updated meter. New imported prices are manual unless marked sample. Verify example inputs before accepting redacted sample rows.

## Bring an existing spreadsheet

1. Drop a UTF-8 CSV or a values-only Excel workbook on **Import an inventory**. For copied cells choose **Start with a list → Spreadsheet rows with a header**. For a new workbook, choose **Blank Excel template** and select the services you need. The second sheet explains each input.
2. Select a worksheet and header row. Match existing columns such as **Resource type**, **Location**, **Size**, **Count** or **Monthly hours**. You can leave fields unmapped. Use one resource per row if your inventory lists individual resources.
3. Check the preview. Unreadable quantities, usage and rates become missing values, with a downloadable issue list. Invalid labels, unsafe spreadsheet text or malformed included amounts need correction before import.
4. Choose **Needs input** to see unfinished rows. Use **Bulk edit** to fill matching service, region, SKU and unit combinations across filtered pages. By default it fills blanks only. Check the affected row count and subtotal before applying.
5. Choose **Export** for Excel or CSV. The Excel report contains a summary, filterable charges and an optional comparison. It is a snapshot. To keep an editable plan including its baseline, choose **Save plan** for a private JSON file.

| Limit | Supported input |
| --- | --- |
| Plan | Up to 10,000 rows |
| CSV | UTF-8, up to 16 MiB, comma, semicolon or tab delimiters |
| Excel | Ordinary .xlsx up to 25 MiB, with limits on expanded size |
| Header | First 50 nonempty rows, up to 150 columns |
| Saved plan | Up to 32 MiB of JSON from Save plan |

Planner IDs identify rows in a particular plan. Full Azure resource IDs and historical billing exports need separate preparation. Use a short, unique resource label for each group and keep the original inventory. Check the meter behind each service label before pricing it.

Use unencrypted workbooks without macros, external links or embedded content. Formulas are never executed. Paste their results as values before importing. Check inferred units, especially when your source uses a generic quantity or usage column.

## Calculation and review

Each row represents one billable meter. Enter **usage per resource per month**. If your file already contains combined usage, set quantity to 1.

- Gross units = quantity × monthly usage per resource.
- Billed units = gross units minus the included units for that row, with a minimum of zero. A blank allowance defaults to zero. Allocate any shared allowance only once.
- Monthly cost = billed units × USD per unit. Usage and rates allow six decimal places. Each line rounds half up to the nearest cent before summing.
- Annual estimate = monthly cost × 12. Average daily cost = annual estimate ÷ 365.

A blank input is unknown. Zero usage or an explicit zero price represents a confirmed zero charge. The priced subtotal covers only complete rows. A fully priced inventory can still omit related costs such as licensing, backups, transfers, discounts and tax.

Use the plan name or **Set budget** to add a monthly limit. Choose **Set baseline** after pricing all rows, then edit the current estimate to see the cost of the changes. The baseline stays separate. Compare different designs by duplicating, editing or removing charges.

The [VM fleet calculator](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/fleet.html) also supports the original five-column format `Name,Servers,Hours,DiskGB,OutboundGB`. It applies one set of rates and one shared data allowance across up to 500 matching groups. The deployment planner accepts different rates per row.

## Local VM prices

Examples use **fictional rates**. Enter verified rates manually or use **Get VM price** for a conventional Linux VM billed by the hour. Set a region such as `eastus` and size such as `Standard_D2s_v5`. Open the scoped query in a new tab, copy the complete JSON response from Microsoft, then check and apply it. The estimator checks for one active USD Consumption offer with matching dimensions. It rejects incomplete pages, ambiguous results, incompatible meters and mismatched regions.

Alternatively, download this repository and use Python 3.11 or newer to fetch a single VM price locally.

```sh
python setup_prices.py --region eastus --sku Standard_D2s_v5
```

Select `.price-cache/compute.json` in the VM price section. In the fleet calculator choose **Edit rates → Load VM price**. Files must match the SKU and region in the planner and be less than 24 hours old. Add `--refresh` to request a fresh lookup. The helper declines an offer that would expire during the 24-hour window. Refresh files created by older versions because those files omit the offer end. A failed request leaves the prior file intact. The planner excludes undated or expired VM lookups, including after reopening a saved plan. A dated lookup expires in 24 hours or at the offer end, whichever comes first. For pasted responses the lookup clock starts at entry. Fetch a fresh response before pasting. A historical baseline keeps its original amounts. Manual rates require your own freshness check.

The [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) lookup covers compute only. Enter other authorized rates separately. Use distinct rows for tier bands, storage, licensing and similar charges. The estimator does not automatically discover a full bill.

## Privacy and use

Opening `docs/index.html` from a downloaded checkout also works locally in a modern browser. The planner reads files and calculates costs in your tab. No account, application telemetry or automatic browser storage is required. Closing or reloading clears unsaved work. Keep downloaded reports and saved plans private.

The optional VM lookup sends pricing filters, including region and SKU, to Microsoft. The Python script saves only one matching rate and its context. Delete `.price-cache` and unneeded files after use. Review your agreement and the [Microsoft API Terms](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use) before retaining or sharing pricing data. The website host and linked services may process connection metadata. Review [Microsoft](https://privacy.microsoft.com/en-us/privacystatement) and [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) privacy information.

Microsoft and Azure are trademarks of the Microsoft group of companies. This independent project has no Microsoft affiliation, sponsorship or endorsement. Report security issues privately through the repository's **Security** tab. Use fictional examples for bug reports.

## Run the checks

With Node.js 22 or newer and Python 3.11 or newer, run the offline tests from the repository root.

```sh
node --test
python -m unittest -q test_setup_prices
```

For the optional end-to-end check, use a test environment with Playwright and openpyxl. Run `python -m playwright install chromium` once, then `python check_browser.py`. It uses fictional data and covers guided entry, keyboard navigation, the five-line return example, conflict review, open questions and 10,000-row CSV and Excel imports.

Only the reviewed static files in `docs/` belong on the website. Check `git diff --cached` before pushing. Ignore patterns have no effect on tracked files.
