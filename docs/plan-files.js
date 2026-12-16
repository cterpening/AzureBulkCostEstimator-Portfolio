// Local project files and CSV interchange. All totals come from the planning model.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const MAX_BYTES = 32 * 1024 * 1024;
  const MAX_ROWS = 10000;
  const VERSION = 1;
  const INPUTS = {
    Name: "name", Service: "service", Region: "region", SKU: "sku", Unit: "unit",
    Quantity: "quantity", Usage: "usage", Included: "included", RateUSD: "rate", Source: "source"
  };
  const COLUMNS = Object.keys(INPUTS);
  const FORECAST = { Subscription:"subscription", "Billing month":"month" };
  const CSV_INPUTS = {...INPUTS,...FORECAST};
  const CSV_COLUMNS = Object.keys(CSV_INPUTS);
  const KEYS = ["id", ...Object.values(INPUTS)];

  function readText(text, kind) {
    if (typeof text !== "string") throw new TypeError("Expected " + kind + " text.");
    if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
      throw new RangeError(kind + " files must be at most 32 MiB.");
    }
    return text.replace(/^\uFEFF/, "");
  }

  // Recalculate on both save and load. Persist only the canonical inputs,
  // even if the caller passes a calculated result or a file contains extra keys.
  function inputs(project) {
    const { name, budget, rows } = model.calculate(project);
    return {
      name, budget,
      rows: rows.map((row, index) => {
        const saved = Object.fromEntries(KEYS.map(key => [key, row[key]]));
        for (const key of ["checkedAt", "validUntil", "quoteRef", "quoteUntil", "previousRate", "meterId", "matchedMeter", "primaryRegion", "priceUnits", "confirmQuantity", "confirmUsage", "confirmRate", "parentService", "scope", "bands", "usageBasis", "checks", "inventorySource", "subscription", "month"]) {
          if (row[key] !== undefined) saved[key] = row[key];
        }
        const origin = project.rows[index].origin;
        // Optional in version 1. File paths and raw pasted text never belong here.
        if (typeof origin === "string" && /^(?:(?:List line|CSV row|Clipboard row|Returned row) [1-9]\d{0,7}|Excel .{1,40} row [1-9]\d{0,7})$/u.test(origin)
            && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(origin)) saved.origin = origin;
        return saved;
      })
    };
  }

  // Detect edits to a saved lookup independently of row order, names and
  // usage. This is a consistency check on a local file, not authentication.
  function basis(row) {
    return [row.service, row.region, row.sku, row.unit, row.meterId ?? null,
      row.matchedMeter ?? null, row.rate, row.checkedAt ?? null, row.validUntil ?? null,
      ...(row.scope ? [row.scope, row.bands ?? null] : []), ...(row.primaryRegion ? [row.primaryRegion] : []),
      ...(row.priceUnits ? [row.priceUnits] : [])];
  }

  function consistentLookup(row, saved) {
    if (!Array.isArray(saved) || row.rate === null || !row.checkedAt) return false;
    const values = basis(row);
    if (values.length !== saved.length || values.some((v, i) => v !== saved[i])) return false;
    const retail = globalThis.PlanRetail || require("./plan-retail.js");
    try {
      retail.request(row);
      retail.checkScope(row);
      const rule = !row.meterId && retail.pricingRule(row);
      if (row.primaryRegion && (!rule?.regionalPair || row.primaryRegion!==(rule.pairRegion||"Global") ||
          row.primaryRegion===row.region)) return false;
      if (row.priceUnits !== rule?.priceUnits) return false;
      if ((row.rate === 0) !== !!(rule?.freeFirst || rule?.freeMeter)) return false;
      if (rule?.thresholds || row.bands) {
        if (!row.matchedMeter || !rule?.thresholds || !row.bands) return false;
        const bands = row.bands.split(" | ").map(pair => pair.split("=").map(Number));
        if (bands.length !== rule.thresholds.length || bands.some(([a,b],i) => a !== rule.thresholds[i] || b <= 0)) return false;
      }
      // Local compute.json files provide a size and region without a GUID.
      if (row.matchedMeter) return true;
      return !row.meterId && retail.linux(row) && row.rate <= 1000 && Math.round(row.rate * 1e6) / 1e6 === row.rate;
    } catch { return false; }
  }

  function save(project, baseline = null) {
    const data = { version: VERSION, project: inputs(project), baseline: baseline === null ? null : inputs(baseline) };
    const lookups = data.project.rows.filter(row => row.source === "lookup");
    if (lookups.length) data.lookupBasis = Object.fromEntries(lookups.map(row => [row.id, basis(row)]));
    return readText(JSON.stringify(data), "Plan");
  }

  function open(text, now = Date.now()) {
    const json = readText(text, "Plan");
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      throw new Error("Invalid JSON. Open a plan saved by the planner.");
    }
    if (data?.version !== VERSION) throw new Error("Unsupported plan version. Expected version " + VERSION + ".");
    // Check lookup dimensions before computing any amounts. A missing
    // denominator can inflate a large charge beyond the plan limits. A
    // temporary blank quantity lets us validate the evidence without
    // multiplying by usage. The full row is validated by inputs below.
    if (Array.isArray(data.project?.rows) && data.project.rows.length <= MAX_ROWS) {
      data.project.rows = data.project.rows.map(row => {
        if (row?.source !== "lookup") return row;
        const evidence = model.validateRow({...row, quantity: null});
        const saved = data.lookupBasis && Object.hasOwn(data.lookupBasis, row.id) ? data.lookupBasis[row.id] : null;
        if (consistentLookup(evidence, saved)) return row;
        const checked = model.reviewPrices({rows: [evidence]}, now).rows[0];
        return model.holdPrice(row, checked.previousRate?.reason || "unverified");
      });
    }
    const project = model.reviewPrices(inputs(data.project), now);
    if (data.baseline === null) return { project, baseline: null };
    try {
      return { project, baseline: inputs(data.baseline) };
    } catch (error) {
      throw new Error("Invalid baseline. " + error.message);
    }
  }

  // A CSV record occupies one physical line. Scan quoted cells without
  // backtracking, allowing commas and doubled quotes inside them.
  function fields(line, number) {
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(line)) {
      throw new Error("Line " + number + " contains a control character.");
    }
    const invalid = () => new Error("Line " + number + " has invalid CSV quoting. Keep each item on one line.");
    const values = [];
    let pos = 0;
    while (true) {
      const start = pos;
      if (line[pos] === '"') {
        do {
          pos = line.indexOf('"', pos + 1);
          if (pos < 0) throw invalid();
          pos++;
        } while (line[pos] === '"');
        values.push(line.slice(start + 1, pos - 1).replace(/""/g, '"').trim());
      } else {
        while (pos < line.length && line[pos] !== ",") {
          if (line[pos] === '"') throw invalid();
          pos++;
        }
        values.push(line.slice(start, pos).trim());
      }
      if (pos === line.length) return values;
      if (line[pos] !== ",") throw invalid();
      if (values.length === CSV_COLUMNS.length) throw new Error("Line " + number + " has too many columns.");
      pos++;
    }
  }

  function parseCSV(text) {
    const lines = readText(text, "CSV").split(/\r\n|\n|\r/, MAX_ROWS + 3);
    if (lines.at(-1) === "") lines.pop();
    if (!lines.length) throw new Error("The CSV file is empty.");
    if (lines.length > MAX_ROWS + 1) throw new RangeError("Import at most " + MAX_ROWS + " rows.");
    const header = fields(lines[0], 1).map(name => name.toLowerCase().replace(/^usage each$/, "usage"));
    if (new Set(header).size !== header.length) throw new Error("Duplicate CSV column names.");
    const positions = CSV_COLUMNS.map(name => {
      const index = header.indexOf(name.toLowerCase());
      if (index < 0 && name !== "Source" && !Object.hasOwn(FORECAST,name)) throw new Error("Missing CSV column " + name + ".");
      return index;
    });
    if (header.length !== positions.filter(index => index >= 0).length) {
      throw new Error("Unexpected CSV column. Use the columns in the sample CSV.");
    }
    if (lines.length === 1) throw new Error("Add at least one item below the CSV header.");

    const rows = lines.slice(1).map((line, i) => {
      const label = "Line " + (i + 2);
      const cells = fields(line, i + 2);
      if (cells.length !== header.length) throw new Error(label + " needs " + header.length + " columns.");
      const row = { id: "csv-" + (i + 1) };
      CSV_COLUMNS.forEach((column, index) => {
        row[CSV_INPUTS[column]] = cells[positions[index]] ?? "";
      });
      if (row.quantity && !/^\d+$/.test(row.quantity)) throw new Error(label + " needs a whole number for Quantity.");
      row.quantity = row.quantity === "" ? null : Number(row.quantity);
      for (const column of ["Usage", "Included", "RateUSD"]) {
        const field = INPUTS[column];
        if (field !== "included" && row[field] === "") {
          row[field] = null;
        } else {
          if (!model.numericSyntax(field,row[field])) {
            throw new Error(label + " needs a nonnegative number with up to " + (field === "rate" ? "nine" : "six") + " decimal places for " + column + ".");
          }
          row[field] = Number(row[field]);
        }
      }
      row.source = row.source.toLowerCase() || "manual";
      if (!["sample", "manual", "lookup", "missing"].includes(row.source)) {
        throw new Error(label + " needs sample, manual, lookup or missing for Source.");
      }
      if (row.rate === null) row.source = "missing";
      else if (row.source === "lookup") return model.holdPrice(row,"imported");
      return row;
    });
    return inputs({ name: "CSV import", budget: null, rows }).rows;
  }

  function template() {
    return [
      CSV_COLUMNS.map(h => h === "Usage" ? "Usage each" : h).join(","),
      "Web servers,Virtual Machines,eastus,Example VM,hour,3,730,0,0.24,sample,,",
      "Daily exports,Blob Storage,eastus,Example Hot,GB-month,1,850,0,0.025,sample,,",
      "Public traffic,Bandwidth,eastus,Example outbound,GB,1,500,100,0.06,sample,,",
      ""
    ].join("\r\n");
  }

  function cell(value) {
    if (value == null) return "";
    const text = (typeof value === "number" ? model.decimalText(value) : String(value)).replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " ");
    const safe = /^[=+@-]/.test(text.normalize("NFKC").trimStart()) ? "'" + text : text;
    return /[",]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  }

  // Format only model-generated integer cents here. Signed deltas must remain
  // numbers in spreadsheets, and large values must retain their last cent.
  function usd(cents) {
    if (cents == null) return "";
    const digits = String(cents).replace(/^-/, "").padStart(3, "0");
    return (cents < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
  }

  function budgetCents(dollars) {
    if (dollars === null) return null;
    const [whole, fraction = ""] = String(dollars).split(".");
    return BigInt(whole + fraction.padEnd(2, "0"));
  }

  // Incomplete plans have no annual total, but a priced line can still be
  // projected individually, including beyond Number.MAX_SAFE_INTEGER.
  function annual(cents) {
    return cents === null ? null : BigInt(cents) * 12n;
  }

  // Inspect current and baseline links independently. A target removed in
  // the current inventory can still satisfy a check in the original plan.
  function coverage(rows, now=Date.now()) {
    const review = globalThis.PlanReview || require("./plan-review.js");
    const { items, ...summary } = review.inspect(rows, now);
    const byId = new Map();
    for (const item of items) {
      const id = item.row.id;
      if (!byId.has(id)) byId.set(id, { open: 0, linked: 0, excluded: 0, details: [] });
      const entry = byId.get(id);
      entry[item.state]++;
      const targets = review.linkIds(item).join(", ");
      const explanation = item.state === "linked" ? "linked to " + targets
        : item.state === "excluded" ? "excluded because " + item.reason
        : "open" + (item.detail ? " (" + item.detail + ")" : "") +
          (targets ? " · prior link " + targets : "") + (item.reason ? " · prior reason " + item.reason : "");
      entry.details.push(item.label + " — " + explanation);
    }
    return { summary, byId, grants:review.grantReview(items) };
  }

  function relatedFields(record, counts, prefix = "") {
    record[prefix + "OpenRelated"] = counts?.open ?? 0;
    record[prefix + "LinkedRelated"] = counts?.linked ?? 0;
    record[prefix + "ExcludedRelated"] = counts?.excluded ?? 0;
    record[prefix + "RelatedDetails"] = counts?.details?.join(" | ");
  }

  function exportCSV(project, baseline = null, now = Date.now()) {
    project = model.reviewPrices(project, now);
    const comparison = baseline === null ? null : model.compare(baseline, project);
    const current = comparison ? comparison.after : model.calculate(project);
    const active = coverage(current.rows, now);
    const previous = comparison && coverage(comparison.before.rows, null);
    const columns = [
      "Project", "Record", "ID", ...COLUMNS, "GrossUnits", "BilledUnits", "Status",
      "IncompleteRows", "MissingRates", "SampleRates"
    ];
    const dated = !!(current.periods || comparison?.before.periods);
    const forecast = dated || current.rows.some(r=>r.subscription) || comparison?.before.rows.some(r=>r.subscription);
    if (forecast) columns.push("Subscription", "BillingMonth");
    const priorRows = forecast && comparison ? new Map(comparison.before.rows.map(row => [row.id,row])) : null;
    if (priorRows) columns.push("BaselineSubscription", "BaselineBillingMonth");
    const packed = row => row.priceUnits !== undefined;
    const priorPacks = new Map(comparison?.before.rows.filter(packed).map(row => [row.id, row]));
    if (current.rows.some(packed) || priorPacks.size) columns.push("LookupPriceUSD", "UnitsPerPrice");
    if (priorPacks.size) columns.push("BaselineLookupPriceUSD", "BaselineUnitsPerPrice", "BaselineUnit");
    if (current.rows.some(r=>r.meterId || r.matchedMeter || r.checkedAt) || priorPacks.size) {
      columns.push("RetailMeterID","MatchedMeterID","PriceCheckedUTC","OfferEndsUTC");
      if (current.rows.some(r=>r.primaryRegion)) columns.push("PrimaryMeterRegion");
    }
    const quoted = r => r.quoteRef || r.quoteUntil;
    if (current.rows.some(quoted) || comparison?.before.rows.some(quoted)) columns.push("QuoteReference","QuoteExpiresUTC");
    if (current.rows.some(r=>r.parentService) || comparison?.before.rows.some(r=>r.parentService)) columns.push("ParentService");
    if (current.rows.some(r=>r.scope) || comparison?.before.rows.some(r=>r.scope)) columns.push("PricingGroup","AdditionalTiers");
    if (current.rows.some(r=>r.usageBasis) || comparison?.before.rows.some(r=>r.usageBasis)) columns.push("UsageBasis");
    if (active.grants.byId.size || previous?.grants.byId.size) {
      columns.push("AllowanceReview");
      if (previous) columns.push("BaselineAllowanceReview");
    }
    if (active.summary.total || previous?.summary.total) {
      const related = ["OpenRelated", "LinkedRelated", "ExcludedRelated", "RelatedDetails"];
      columns.push(...related);
      if (comparison) columns.push(...related.map(column => "Baseline" + column));
    }
    // A dated forecast is the sum of the listed months. A twelve-fold
    // projection would treat all of those months as one recurring charge.
    const cost = dated ? "PlanUSD" : "MonthlyUSD";
    const known = dated ? "KnownPlanUSD" : "KnownMonthlyUSD";
    const baselineCost = dated ? "BaselinePlanUSD" : "BaselineMonthlyUSD";
    const delta = dated ? "PlanDeltaUSD" : "MonthlyDeltaUSD";
    const amounts = [cost, ...(dated ? [] : ["AnnualUSD"]), known, "BudgetUSD", "BudgetRemainingUSD"];
    if (comparison) {
      columns.push("CostChange");
      amounts.push(baselineCost, delta, ...(dated ? [] : ["AnnualDeltaUSD"]));
    }
    const lines = [[...columns, ...amounts].join(",")];

    function append(record) {
      const fields = columns.map(column => cell(record[column]));
      const prices = amounts.map(column => usd(record[column]));
      lines.push([...fields, ...prices].join(","));
    }

    function item(plan, row, change, kind) {
      const monthly = change ? change.after : row.cost;
      const missing = ["unit", "quantity", "usage", "rate"].filter(field => row[field] === null || row[field] === "");
      const record = {
        Project: plan.name, Record: kind === "Removed" ? "Removed" : "Item", ID: row.id,
        UsageBasis: row.usageBasis || "each", GrossUnits: row.gross, BilledUnits: row.billed,
        PricingGroup: row.scope, AdditionalTiers: row.bands, Subscription: row.subscription, BillingMonth: row.month,
        BaselineSubscription: priorRows?.get(row.id)?.subscription, BaselineBillingMonth: priorRows?.get(row.id)?.month,
        ParentService: row.parentService, RetailMeterID: row.meterId, MatchedMeterID: row.matchedMeter, PrimaryMeterRegion: row.primaryRegion,
        PriceCheckedUTC: row.checkedAt, OfferEndsUTC: row.validUntil, QuoteReference:row.quoteRef, QuoteExpiresUTC:row.quoteUntil,
        Status: row.previousRate ? "Price held ("+row.previousRate.reason+")" : row.scopeIssue || (missing.length ? "Missing " + missing.join(" and ") : row.scope ? "Group share" : "Priced"),
        AllowanceReview: active.grants.byId.get(row.id), BaselineAllowanceReview: previous?.grants.byId.get(row.id),
        [cost]: monthly, AnnualUSD: dated ? null : annual(monthly)
      };
      for (const column of COLUMNS) record[column] = row[INPUTS[column]];
      // An hourly amount must never appear as a per-second rate, even
      // for a removed row whose inputs come from the prior plan.
      if (packed(row)) {
        record.RateUSD = null;
        record.LookupPriceUSD = row.rate;
        record.UnitsPerPrice = row.priceUnits;
      }
      const prior = priorPacks.get(row.id);
      if (prior) {
        record.BaselineLookupPriceUSD = prior.rate;
        record.BaselineUnitsPerPrice = prior.priceUnits;
        record.BaselineUnit = prior.unit;
      }
      if (kind !== "Removed") relatedFields(record, active.byId.get(row.id));
      if (change) {
        if (kind !== "Added") relatedFields(record, previous.byId.get(row.id), "Baseline");
        record.CostChange = kind;
        record[baselineCost] = change.before;
        record[delta] = change.delta;
        if (!dated) record.AnnualDeltaUSD = annual(change.delta);
      }
      append(record);
    }

    function total(plan, record, checks, deltas) {
      if (plan.periods) {
        for (const period of plan.periods) {
          append({
            Project:plan.name, Record:plan===current?"Month subtotal":"Baseline month subtotal",
            BillingMonth:period.month, IncompleteRows:period.missing,
            Status:!period.month?"Assign month":period.missing?"Incomplete":"Priced subtotal",
            [cost]:period.total, [known]:period.missing===period.count?null:period.known,
            BudgetUSD:period.month?budgetCents(plan.budget):null, BudgetRemainingUSD:period.budgetDelta
          });
        }
      }
      const summary = {
        Project: plan.name, Record: record, Status: !plan.rows.length ? "Empty" : plan.total===null ? "Incomplete"
          : checks.open ? "Priced subtotal" : "Complete",
        IncompleteRows: plan.missing, MissingRates: plan.rows.filter(row => row.rate === null).length,
        SampleRates: plan.samples,
        [cost]: plan.total, AnnualUSD: plan.annual, [known]: plan.missing===plan.rows.length ? null : plan.known,
        BudgetUSD: plan.periods ? null : budgetCents(plan.budget),
        BudgetRemainingUSD: plan.budgetDelta, [baselineCost]: deltas?.before.total,
        [delta]: deltas?.delta, AnnualDeltaUSD: deltas?.annualDelta
      };
      const grants=plan===current ? active.grants : previous.grants;
      if (grants.pending) summary.AllowanceReview="Check for duplicate allowance";
      if (deltas && previous.grants.pending) summary.BaselineAllowanceReview="Check for duplicate allowance";
      relatedFields(summary, checks);
      if (deltas) relatedFields(summary, previous.summary, "Baseline");
      append(summary);
    }

    if (comparison) {
      const prior = new Map(comparison.before.rows.map(row => [row.id, row]));
      const changes = new Map(comparison.changes.map(change => [change.id, change]));
      for (const row of current.rows) {
        const change = changes.get(row.id);
        const kind = !prior.has(row.id) ? "Added" : change.delta === null ? "Unknown"
          : change.delta > 0 ? "Increased" : change.delta < 0 ? "Decreased" : "Same cost";
        item(current, row, change, kind);
        prior.delete(row.id);
      }
      // A removed item's inputs are from the baseline. Its current cost is zero.
      for (const row of prior.values()) item(comparison.before, row, changes.get(row.id), "Removed");
      total(comparison.before, "Baseline total", previous.summary);
    } else {
      for (const row of current.rows) item(current, row);
    }
    total(current, "Total", active.summary, comparison);
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  // Input sheets have no calculated columns, project metadata or baseline.
  // The preview, CSV and workbook all use the same redacted records.
  function inventory(project, includeRates = false, offerColumn = false) {
    const headers = ["Resource name", "Service", "Region", "SKU", "Quantity", "Billing unit",
      "Usage each", "Included units", "USD per unit", "Rate source", "Planner row ID"];
    const rows = inputs(project).rows;
    const evidence=includeRates === true && rows.some(row=>row.source==="lookup" && row.checkedAt);
    const paired=evidence && rows.some(row=>row.primaryRegion);
    const packed=evidence && rows.some(row=>row.priceUnits);
    const manualDate=includeRates === true && rows.some(row=>row.source==="manual" && row.checkedAt);
    const quoteColumns=offerColumn || includeRates===true && rows.some(row=>row.quoteRef || row.quoteUntil);
    const related=rows.some(row=>row.parentService);
    const scoped=offerColumn || rows.some(row=>row.scope);
    const includeMeter = offerColumn || evidence || rows.some(row => row.meterId);
    if (includeMeter) headers.push("Retail meter ID");
    if (evidence) headers.push("Matched meter ID","Lookup checked UTC","Offer ends UTC");
    if (paired) headers.push("Primary meter region");
    if (packed) headers.push("Lookup price USD","Units per price");
    if (manualDate) headers.push("Manual entry UTC");
    if (related) headers.push("Parent service");
    if (scoped) headers.push("Pricing group","Additional tiers");
    if (quoteColumns) headers.push("Quote reference","Quote expires UTC");
    const withBasis = offerColumn || rows.some(row => row.usageBasis);
    if (withBasis) {
      headers[6] = "Monthly usage";
      headers.push("Usage basis");
    }
    const forecast=offerColumn || rows.some(row=>row.month || row.subscription);
    if (forecast) headers.push(...Object.keys(FORECAST));
    const withDecisions = rows.some(row => row.checks?.length);
    if (withDecisions) headers.push("Related decisions");
    const sourceFields=rows.some(row=>row.inventorySource)?
      (globalThis.PlanFocus || require("./plan-focus.js")).fields:null;
    if (sourceFields) headers.push(...Object.values(sourceFields));
    const records = rows.map(row => {
      const sample = row.source === "sample";
      const rate = includeRates === true && !sample ? row.rate : null;
      const record=[row.name, row.service, row.region, row.sku, row.quantity, row.unit, row.usage,
        row.included, row.priceUnits ? null : rate, sample ? "sample" : rate === null ? null : row.source, row.id];
      if (includeMeter) record.push(row.meterId || "");
      if (evidence) record.push(...(row.source==="lookup" ?
        [row.matchedMeter || "",row.checkedAt || "",row.validUntil || ""] : ["","",""]));
      if (paired) record.push(row.primaryRegion || "");
      if (packed) record.push(row.priceUnits ? rate : null, row.priceUnits ?? null);
      if (manualDate) record.push(row.source==="manual" ? row.checkedAt || "" : "");
      if (related) record.push(row.parentService || "");
      if (scoped) record.push(row.scope || "",rate !== null ? row.bands || "" : "");
      if (quoteColumns) record.push(...(rate!==null && row.source==="manual" ?
        [row.quoteRef || "",row.quoteUntil || ""] : ["",""]));
      if (withBasis) record.push(row.usageBasis || "each");
      if (forecast) record.push(row.subscription || "",row.month || "");
      if (withDecisions) record.push(row.checks?.length ? JSON.stringify(row.checks) : "");
      if (sourceFields) for (const key of Object.keys(sourceFields)) record.push(row.inventorySource?.[key]??"");
      return record;
    });
    return { headers, records };
  }

  function csvTable(headers, records) {
    return "\uFEFF" + [headers, ...records].map(line => line.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  globalThis.PlanFiles = Object.freeze({ parseCSV, template, exportCSV, save, open, inventory, csvTable });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanFiles;
})();
