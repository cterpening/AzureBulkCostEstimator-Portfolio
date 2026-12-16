// Planning examples for the default units in plan-services.js.
(() => {
  "use strict";

  const hours = [["8 h × 22 days", 176], ["12 h × 30 days", 360], ["Always on (average month)", 730]];
  const months = [["Half month if prorated", 0.5], ["Full month", 1]];

  function guide(quantity, usage, hint, examples = hours) {
    const options = examples.map(([label, value]) => Object.freeze({ label, value }));
    return Object.freeze({ quantity, usage, hint, options: Object.freeze(options) });
  }

  // Imported service names can be arbitrary strings, including "constructor".
  const { profiles } = globalThis.PlanServices || require("./plan-services.js");
  const additional = Object.create(null);
  for (const { name, quantity, usage, hint, examples, unit } of Object.values(profiles)) {
    if (!hint) continue;
    if (!examples && !/hour|month/i.test(unit)) throw Error("Missing usage examples for " + name);
    const defaults = unit.includes("month") ? months : hours;
    additional[name] = guide(quantity, usage, hint, examples || defaults);
  }
  const guides = Object.freeze({
    __proto__: null,
    "Virtual Machines": guide("VMs", "Hours per VM",
      "Count matching VMs in your inventory. Use the start and stop schedule or last month’s runtime per VM."),
    "Managed Disks": guide("Disks", "Months per disk",
      "Count disks of the same tier in your disk inventory. Check your quote before prorating a partial month.",
      months),
    "App Service": guide("Plan instances", "Hours per instance",
      "Check the plan’s scaling history. If two instances run all month and a third runs 60 hours, give the third its own row."),
    "SQL Database": guide("Databases", "Hours per database",
      "Group databases by tier and size. Find the hours per database in your usage report or estimate them from the deployment schedule."),
    "Blob Storage": guide("Storage accounts", "Average GB per account",
      "Read the stored GB each day in your storage metrics. Add the readings and divide by the number of days.",
      [["50 GB all month", 50], ["500 GB all month", 500], ["1,000 GB all month", 1000]]),
    "Bandwidth": guide("Traffic sources", "Outbound GB per source",
      "Sum outbound data in your traffic logs or multiply downloads by average MB and divide by 1,000. Choose combined for a total across all sources.",
      [["10,000 × 2 MB", 20], ["100,000 × 5 MB", 500], ["1 million × 1 MB", 1000]]),
    "Log Analytics": guide("Workspaces", "GB ingested per workspace",
      "Check each workspace’s daily ingestion. Multiply a typical day by the days in the month, allowing for busier days.",
      [["1 GB × 30 days", 30], ["5 GB × 30 days", 150], ["50 GB × 30 days", 1500]]),
    "Functions": guide("Function apps", "Millions of runs per app",
      "Read the monthly execution count in each app’s metrics and divide by 1,000,000. Choose combined for a total across apps.",
      [["100,000 runs", 0.1], ["1 million runs", 1], ["5 million runs", 5]]),
    "Application Gateway": guide("Gateways", "Hours per gateway",
      "Count the gateways in your deployment. Use the start and end times in your deployment records to estimate hours per gateway."),
    "Kubernetes Service": guide("Clusters", "Hours per cluster",
      "Count clusters in the same management tier. Use each cluster’s deployment schedule to estimate hours and track worker nodes separately."),
    "Cosmos DB": guide("Blocks of 100 RU/s", "Hours per block",
      "Divide the highest manual RU/s in each hour by 100. For 800 RU/s, enter 8 blocks and the hours at that setting. Use one row per region. Check autoscale separately."),
    "Key Vault": guide("Vaults", "Groups of 10,000 operations per vault",
      "Find the monthly operation count in each vault’s metrics. Divide by 10,000 so 25,000 operations becomes 2.5.",
      [["10,000 operations", 1], ["25,000 operations", 2.5], ["1 million operations", 100]]),
    "Backup": guide("Protected instances", "Months per instance",
      "Count protected items in the same size band in your backup inventory. Check the protection dates and any proration terms.",
      months),
    "Service Bus": guide("Subscriptions", "Hours per subscription",
      "For Standard, count the hours with at least one active namespace. Overlapping namespaces share the base charge within each subscription."),
    "Container Registry": guide("Registries", "Days per registry",
      "Count registries of the same tier in your inventory. Check deployment dates to find how many days each registry is provisioned.",
      [["One week", 7], ["30 days", 30], ["31 days", 31]]),
    "Load Balancer": guide("Rules", "Hours per rule",
      "Match the rules in your configuration to the units in your quote. Group rules with the same active schedule."),
    ...additional,
    "Custom meter": guide("Items", "Units per item",
      "Match the unit in your quote to the usage counter or invoice. Choose combined if your reading covers all items.",
      [["One unit", 1], ["1 unit × 30 days", 30]])
  });

  function amount(value, label, max = Number.MAX_SAFE_INTEGER) {
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new RangeError(label + " must be a number from 0 to " + max + ".");
    }
    return value;
  }

  function count(value, label, min, max) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new RangeError(label + " must be a whole number from " + min + " to " + max + ".");
    }
    return value;
  }

  // Each calculation has one decimal measurement and whole-number factors.
  // Keep its decimal digits intact and round once to the nearest millionth.
  function project(measurement, multiplier, divisor = 1) {
    const [digits, exponent = "0"] = String(measurement).split("e");
    const [whole, fraction = ""] = digits.split(".");
    const numerator = BigInt(whole + fraction) * BigInt(multiplier);
    const denominator = 10n ** BigInt(fraction.length - Number(exponent)) * BigInt(divisor);
    if (numerator > 1_000_000_000n * denominator) {
      throw new RangeError("Projected usage exceeds 1,000,000,000 units. Split the estimate into smaller groups.");
    }
    return Number((numerator * 1_000_000n + denominator / 2n) / denominator) / 1e6;
  }

  function compute(kind, a, b) {
    switch (kind) {
      case "runtime":
        return project(amount(a, "Hours per day", 24), count(b, "Days per month", 0, 31));
      case "daily":
        return project(amount(a, "Daily usage"), count(b, "Days per month", 0, 31));
      case "sample":
        return project(amount(a, "Measured usage"), 30, count(b, "Days sampled", 1, Number.MAX_SAFE_INTEGER));
      case "transfer":
        return project(amount(b, "MB per response"), count(a, "Monthly requests", 0, Number.MAX_SAFE_INTEGER), 1000);
      default:
        throw new Error("Choose runtime, daily usage, a sample period or transfer volume.");
    }
  }

  function questions(rows, services) {
    const open = [];
    rows.forEach((row, index) => {
      const standard = Object.hasOwn(services, row.service) && services[row.service][0] === row.unit;
      const guide = standard ? guides[row.service] : guides["Custom meter"];
      const add = (field, question, hint) => {
        if (field !== "scope" && row[field] !== null && row[field] !== "") return;
        open.push({ id: row.id, name: row.name, origin: row.origin || "Plan row " + (index + 1),
          service: row.service, unit: row.unit, region: row.region, sku: row.sku, field, question, hint });
      };
      if (row.scopeIssue && row.quantity !== null && row.usage !== null && row.rate !== null && row.unit) {
        add("scope", "Check pricing group " + row.scope, row.scopeIssue);
      }
      add("unit", "Which billing unit appears on the offer?", "Confirm the service, tier and unit before pricing this row.");
      add("quantity", `How many ${guide.quantity==='VMs'?'VMs':guide.quantity[0].toLowerCase()+guide.quantity.slice(1)} are in this group?`,
        "Count matching resources in your inventory or deployment design. Separate different regions, SKUs and units.");
      add("usage", `What is the ${row.usageBasis === "combined" ? "combined monthly usage for the whole row" : "monthly usage per resource"} (${row.unit || 'confirm unit'})?`, row.usageBasis === "combined" ? "Use the total across all items in this row. The count will be kept separately." : guide.hint);
      add("rate", `What is the USD price per ${row.unit || 'billing unit'}?`,
        "Check the price sheet or pricing calculator for the same region, SKU, billing unit and tier. Enter zero only for a confirmed free rate.");
    });
    return open;
  }

  globalThis.PlanGuide = Object.freeze({ guides, compute, questions });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanGuide;
})();
