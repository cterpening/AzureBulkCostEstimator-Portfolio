# Azure Bulk Cost Estimator

[**Open the estimator**](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/) · [How the calculation works](#how-the-calculation-works) · [Set up a local VM price](#set-up-a-local-vm-price)

Estimate the monthly and annual cost of a virtual machine fleet. Change the size or runtime of a group, see how much outbound traffic is billed and export the individual charges to CSV. The browser handles all calculations locally. No account, subscription, build step or server is required.

This independent planning tool works with one set of USD prices at a time. **The starting rates are fictional.** Use **Edit rates** to enter your actual terms. An optional local Python script can look up a standard Linux VM's compute price. Verify storage, transfer and allowance values separately.

## Try it

1. Open the [web app](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/) or download the repository and open `docs/index.html` locally with its sibling files.
2. Start with a preset, add groups manually or choose **Import CSV → Download a sample CSV**. Uploading a new CSV replaces the previous workload in your browser. Your current prices stay in place.
3. Select a group to change its quantities. Check **Edit rates**, then inspect costs by group. The verification box records your own review.
4. Choose **Export CSV** for the assumptions, prices, billable units, individual charges and totals. Keep the file private. Reloading the page clears the session.

## Import format

Use UTF-8 CSV up to 1 MiB, with exactly these five columns and one to 500 rows. Each group represents machines with the same size and runtime. Inputs are whole numbers. Group names must be unique, one to 80 characters, and free of spreadsheet formulas.

```csv
Name,Servers,Hours,DiskGB,OutboundGB
Storefront web,6,730,128,1200
Invoice workers,12,176,64,90
Reporting database,2,730,1024,240
```

| Input | Meaning | Range |
| --- | --- | --- |
| Servers | Number of VMs in the group | 1–10,000 |
| Hours | Monthly running hours per VM | 0–744 |
| DiskGB | Disk capacity per VM for the month | 0–100,000 |
| OutboundGB | Total monthly outbound GB across this group | 0–1,000,000,000 |

With the sample rates the three groups total **$2,113.64 per month**. The 20 machines consume 7,952 VM-hours, 3,584 GB-months of storage and 1,530 GB of outbound traffic. After the 500 GB allowance, 1,030 GB incur transfer charges.

## How the calculation works

| Charge | Calculation |
| --- | --- |
| Compute | Servers × runtime per VM × hourly price |
| Storage | Servers × disk GB per VM × price per GB-month |
| Data transfer | Outbound GB beyond the remaining fleet allowance × price per GB |
| Annual forecast | Sum of monthly charges × 12 |

Each group consumes the remaining shared allowance in file order. This can change the allocation between groups. Rates accept six decimal places. The engine converts unit prices to integer microdollars and rounds each group charge half up to whole cents before summing. Exports flag fictional or unchecked rates.

For different SKUs or rate agreements, run separate estimates. Account for shared allowances across those runs. Disks remain provisioned for the full month even when the VM runs fewer hours. This estimate assumes flat per-unit prices. It omits tier changes, fixed disk bands, taxes, software licensing, discounts, backup and other services. Verify the estimate against your agreement before budgeting.

## Set up a local VM price

With Python 3.11 or newer, run the following command in a downloaded copy of the project. The script uses the Python standard library.

```sh
python setup_prices.py --region eastus --sku Standard_D2s_v5
```

Choose **Edit rates → Load VM price**. Open `.price-cache/compute.json` from your project folder. If your file picker hides dot folders, enter the path directly. Check the SKU, region and timestamp. Only the hourly compute field changes. Edit the remaining fields before relying on the total.

The script queries the [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) for one regional VM size. It requires a single, current primary USD Consumption rate matching the ordinary Linux meter for a conventional Standard VM family. Windows, Spot, reservations and some specialized naming patterns are outside this lookup. Ambiguous or incomplete results fail. Use a verified manual price when your offer differs.

The local file contains one price and its context. Matching entries can be reused for less than 24 hours. Add `--refresh` for a fresh lookup. A failed request leaves the prior file intact. Check its timestamp and SKU before use. Deleting `.price-cache` clears the local price. Neither Git nor the website needs this file.

## Privacy and use

The browser reads your inputs locally. It uses no analytics, remote libraries, cookies set by the app or persistent browser storage. The host may process connection metadata when you open the page. The optional Python lookup sends the VM pricing filters to Microsoft. It never reads your inventory or contacts a billing account. Keep inputs, cache files and exports private. Remove them after use or when you stop using the tool. Check your applicable agreement and the [Microsoft API Terms](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use) before saving or sharing price data. Review the [Microsoft](https://privacy.microsoft.com/en-us/privacystatement) and [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) privacy statements.

Microsoft and Azure are trademarks of the Microsoft group of companies. This independent project has no Microsoft affiliation, sponsorship or endorsement. Report security issues privately through the repository's **Security** tab. Use fictional examples for bug reports.

## Run the checks

Use Node.js 22 or newer and Python 3.11 or newer. Tests use invented inputs and mock the price service.

```sh
node --test
python -m unittest -q test_setup_prices
```

Only the seven static files in `docs/` belong on the website. The repository checks reject tracked local data and unexpected site files. Review `git diff --cached` before pushing. Ignore patterns have no effect on files already tracked.
