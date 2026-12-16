// Shared by the static site and offline Node tests. No DOM or storage access.
(() => {
  "use strict";

  const priceSources = new Set(["sample", "manual", "lookup", "missing"]);
  const maxRows = 10_000;
  const maxCents = BigInt(Number.MAX_SAFE_INTEGER);
  // Six usage places and nine price places stay integral through rounding.
  const perCent = 1_000_000n * 1_000_000_000n / 100n;

  function requireRecord(value, label) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const prototype = Object.getPrototypeOf(value);
      // Accept plain records from other JavaScript contexts as well.
      if (prototype === null ||
          (Object.getPrototypeOf(prototype) === null && prototype.constructor?.name === "Object")) return;
    }
    throw new TypeError(`${label} must be a plain object.`);
  }

  function label(value, field, max, optional = false) {
    if (optional && value === undefined) return "";
    if (typeof value !== "string") throw new TypeError(`${field} must be text.`);
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
      throw new TypeError(`${field} cannot contain control characters or invalid Unicode.`);
    }
    const text = value.trim();
    if (!optional && !text) throw new TypeError(`${field} is required.`);
    if (text.length > max) throw new RangeError(`${field} cannot exceed ${max} characters.`);
    if (/^[=+@-]/.test(text.normalize("NFKC").trimStart())) {
      throw new TypeError(`${field} cannot start with a spreadsheet formula marker.`);
    }
    return text;
  }

  // Read the supplied decimal digits directly. Multiplying a binary float by
  // 10^places first could introduce an error right at a rounding boundary.
  function fixed(value, field, max, places = 6) {
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new RangeError(`${field} must be a number between 0 and ${max}.`);
    }
    const decimal = decimalText(value);
    const [whole, fraction = ""] = decimal.split(".");
    if (decimal.includes("e") || fraction.length > places) {
      throw new RangeError(`${field} allows at most ${places} decimal places.`);
    }
    return BigInt(whole + fraction.padEnd(places, "0"));
  }

  function decimalText(value) {
    const str = String(value);
    // Rate fields can be below the threshold where JS writes 1e-7.
    const match = /^(\d)(?:\.(\d+))?e-(\d+)$/.exec(str);
    return match ? "0." + "0".repeat(Number(match[3])-1) + match[1] + (match[2] || "") : str;
  }

  function numericSyntax(field, text) {
    if (field === "quantity") return /^\d+$/.test(text);
    const pattern = field === "rate" ? /^(?:\d+|\d*\.\d{1,9})$/ : /^(?:\d+|\d*\.\d{1,6})$/;
    return pattern.test(text);
  }

  // Each threshold is the cumulative usage where the next marginal rate
  // starts. The ordinary rate is the price of the first band (possibly 0).
  function parseBands(value) {
    const parts = label(value, "Additional tiers", 512).split("|");
    if (parts.length > 16) throw Error("Use at most 16 additional tiers.");
    const bands = [];
    for (const part of parts) {
      const [start, price, ...extra] = part.split("=").map(token => token.trim());
      if (extra.length || !numericSyntax("usage", start) || !numericSyntax("rate", price)) {
        throw Error("Use start=price for each tier, for example 100=0.1 | 500=0.08.");
      }
      const threshold = Number(start), rate = Number(price);
      const units = fixed(threshold, "Tier start", 1_000_000_000);
      if (units <= (bands.at(-1)?.units ?? 0n)) throw Error("Tier starts must be positive and strictly increasing.");
      bands.push({ units, price: fixed(rate, "Tier price", 1_000_000, 9),
        text: decimalText(threshold) + "=" + decimalText(rate) });
    }
    return bands;
  }

  const tierText = value => parseBands(value).map(t => t.text).join(" | ");

  function unscaled(value, places) {
    const digits = String(value).padStart(places + 1, "0");
    const fraction = digits.slice(-places).replace(/0+$/, "");
    return digits.slice(0, -places) + (fraction ? "." + fraction : "");
  }

  // Allocate integer cents or millionths of a unit by usage. Stable ID
  // ties keep remainders on the same resources when a sheet is sorted.
  function allocate(entries, gross, total, field) {
    let remainder = total;
    for (const entry of entries) {
      const weight = total * entry.gross;
      entry[field] = gross ? weight / gross : 0n;
      entry.remainder = gross ? weight % gross : 0n;
      remainder -= entry[field];
    }
    if (!remainder) return;
    entries.sort((a,b) => a.remainder === b.remainder ? (a.row.id < b.row.id ? -1 : 1)
      : (a.remainder > b.remainder ? -1 : 1));
    for (let i=0; i<Number(remainder); i++) entries[i][field]++;
  }

  // These three entry points describe the same PAYG ingestion meter.
  // Group only the exact offer. Keep row.service intact for all reports.
  function meterService(row) {
    return !row.meterId && row.unit==="GB" && row.sku==="Analytics Logs PAYG (billing account)" &&
      ["Monitor","Application Insights","Log Analytics"].includes(row.service) ? "Analytics Logs" : row.service;
  }

  // A lookup can cover 30 GB-days, 31 user, job or server-days, 730 hours or 3,600 seconds. Carry
  // the exact integer divisor through to the one half-up cents rounding.
  function priceUnits(input,target,prior=false) {
    if (input.priceUnits===undefined) return;
    if (target.source!=="lookup" || ![30,31,730,3600].includes(input.priceUnits) || target.bands ||
        !(target.rate>0) || (!prior && (!target.matchedMeter || !target.checkedAt || target.meterId))) {
      throw Error("Units per price require a supported flat retail lookup.");
    }
    target.priceUnits=input.priceUnits;
  }
  function costInCents(amount,row) {
    const divisor=perCent*BigInt(row.priceUnits ?? 1);
    return (amount+divisor/2n)/divisor;
  }

  // Fixed-window prices require one complete period for every item.
  // A partial or changing population needs the daily/hourly offer or a quote.
  function fullMonth(row) {
    if (row.included) return false;
    if (row.usage==null || (row.usageBasis==="combined" && row.quantity==null)) return true;
    return row.usage===(row.usageBasis==="combined"?row.quantity:1);
  }

  // The usage is billed seconds after applying the one-minute minimum
  // to each custom graph query. Combined usage covers the given count.
  function shortGraphQuery(row) {
    return row.service==="Microsoft Sentinel" && row.unit==="billed graph query-second" &&
      row.usage>0 && row.usage<60*(row.usageBasis==="combined" ? row.quantity||1 : 1);
  }

  function netOnly(row) {
    if (row.service==="Microsoft Sentinel" &&
        ["graph build-second","billed graph query-second","GB-month analytics retention"].includes(row.unit)) return true;
    if (row.service==="VPN Gateway" && row.unit==="GB outbound inter-VNet") return true;
    if (row.service==="Confidential Ledger" && row.unit==="GB-month") return true;
    if (row.service==="DNS Security Policy" && row.unit==="1K listed domains-month") return true;
    if (row.service==="API Management" && ["gateway unit-hour","additional gateway unit-hour"].includes(row.unit)) return true;
    return row.service==="Load Balancer" && ["rule bundle-hour","rule-hour"].includes(row.unit) ||
      row.service==="Bandwidth" && row.unit==="GB inter-region outbound" ||
      row.service==="Blob Storage" && row.unit==="10K replication operations" ||
      row.service==="Azure Pipelines" && row.unit==="agent-minute" ||
      row.service==="Azure DevOps" && row.unit==="GitHub AI credit" ||
      row.service==="Container Registry" && row.unit==="GB-day" ||
      row.service==="PostgreSQL Flexible Server" && row.unit==="GB-month of backup";
  }
  function fixedPriceMismatch(row) {
    if (row.source!=="lookup" || row.meterId) return false;
    if (shortGraphQuery(row)) return true;
    if (row.service==="DNS Security Policy" && row.unit==="1K listed domains-month" &&
        row.usage!=null && !Number.isInteger(row.usage)) return true;
    if ((netOnly(row) || row.service==="Defender for Cloud" || row.service==="VPN Gateway" && ["S2S tunnel-hour","P2S connection-hour"].includes(row.unit)) && row.included) return true;
    if (row.priceUnits===31 && ["user-day","job-day"].includes(row.unit) && (row.included || row.usage!=null && (!Number.isInteger(row.usage) || row.usage<1))) return true;
    if (row.bands || fullMonth(row)) return false;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    return retail.options(row.service).some(r=>r.fullMonth && r.sku===row.sku && r.unit===row.unit);
  }

  function volumeOffer(row) {
    if (row.meterId || !["AI Language","Blob Storage","Logic Apps"].includes(row.service)) return;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    const rule=retail.pricingRule(row);
    return rule?.sharedVolume ? rule : undefined;
  }
  // Month is a forecast dimension, never the timestamp of a price lookup.
  // Leave both fields absent on legacy single-month plans.
  function billingFields(row) {
    const fields={};
    if (row.subscription!==undefined && row.subscription!=="") {
      fields.subscription=label(row.subscription,"Subscription",64);
    }
    if (row.month!==undefined && row.month!=="") {
      const month=label(row.month,"Billing month",7);
      if (!/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) {
        throw Error("Enter a billing month as YYYY-MM, for example 2027-01.");
      }
      fields.month=month;
    }
    return fields;
  }
  function billingKey(row) {
    return JSON.stringify([row.subscription?.trim().toLowerCase()||"",row.month||""]);
  }
  function scopeKey(row) {
    const name=row.scope?.trim().toLowerCase();
    if (!name) return "";
    // The separator cannot occur in a validated group name.
    return row.month || row.subscription ? billingKey(row)+"\u001f"+name : name;
  }
  function applyScope(entries) {
    const first = entries[0].row;
    const summary = {scope:first.scope, ...billingFields(first), count:entries.length, cost:null, tiers:[]};
    // Different features can use the exact same graduated API schedule.
    // Preserve the individual SKU and unit. Only verified retail lookups
    // with a matched ID may combine different feature readings.
    const shared=volumeOffer(first);
    const basis = r => {
      const rule=shared && r.source==="lookup" && r.matchedMeter && volumeOffer(r);
      return rule ? JSON.stringify([rule.apiService,r.region,rule.productId,rule.apiSku,rule.meter,rule.apiUnit,rule.sharedVolume]) :
        JSON.stringify([meterService(r), r.region, r.sku, r.unit, r.meterId]);
    };
    const quote = r => JSON.stringify([r.rate, r.priceUnits, r.bands, r.source, r.matchedMeter, r.primaryRegion, r.quoteRef, r.quoteUntil]);
    const meter = basis(first), schedule = quote(first);
    let problem;
    if (shared && entries.some(e=>!!volumeOffer(e.row)?.pooled!==!!shared.pooled)) {
      problem = "Use either an aggregate text reading or individual AI Language features in one billing group. Check overlapping records.";
    }
    else if (entries.some(e => basis(e.row) !== meter)) problem = "Separate different meters, regions, SKUs or units.";
    else if (entries.some(e => e.gross === null || e.row.rate === null)) problem = "Complete every row in this pricing group.";
    else if (entries.some(e => quote(e.row) !== schedule)) problem = "Use one rate schedule and source for this pricing group.";
    // Recheck the complete group's volume after every edit, including
    // returned usage against a previously verified retail schedule.
    const gross = problem ? null : entries.reduce((n,e) => n + e.gross, 0n);
    if (!problem && first.source==="lookup" && !first.meterId && first.bands) {
      const retail = globalThis.PlanRetail || require("./plan-retail.js");
      const rule = retail.options(first.service).find(r=>r.unit===first.unit && r.sku===first.sku);
      if (rule?.fullMonth && entries.some(e=>!fullMonth(e.row))) {
        problem = first.service==="Key Vault" ? "Use one complete period per active HSM key version. Check the key creation anniversary and exclude inactive versions." :
          first.service==="DNS" ? "Use one full month per DNS zone. For changing populations verify daily counts and use a quote." :
          first.service==="Automation" ? "Enter a constant number of non-Azure nodes registered all month. Use a quote for partial months." :
          "Use one complete period per protected IP. For variable populations use a verified quote.";
      }
      if (rule?.maxUsage && gross>BigInt(rule.maxUsage)*1_000_000n) {
        problem = "Above "+rule.maxUsage.toLocaleString("en-US")+" "+first.unit+
          " in this group. Use a verified quote for the full volume.";
      }
    }
    if (problem) {
      for (const entry of entries) {
        entry.cost = entry.billed = null;
        entry.row.scopeIssue = problem;
      }
      return {...summary, issue:problem};
    }
    let free = 0n, amount = 0n, start = 0n, price = fixed(first.rate, "Rate", 1_000_000, 9);
    function addBand(stop) {
      const units = stop - start, usd = units * price;
      amount += usd;
      if (price === 0n) free += units;
      summary.tiers.push({
        start: unscaled(start,6), usage: unscaled(units,6),
        rate: unscaled(price,9), usd: unscaled(usd,15)
      });
    }
    for (const tier of first.bands ? parseBands(first.bands) : []) {
      if (tier.units >= gross) break;
      addBand(tier.units);
      price = tier.price;
      start = tier.units;
    }
    addBand(gross);
    const total = costInCents(amount,first);
    if (first.priceUnits) {
      summary.priceUnits=first.priceUnits;
      summary.tiers[0].usd=unscaled(total,2);
    }
    const cost = cents(total, "Pricing group");
    allocate(entries, gross, total, "cost");
    if (free) allocate(entries, gross, gross-free, "billed");
    for (const entry of entries) {
      entry.row.scopeCost = cost;
      entry.row.scopeUnits = Number(`${gross}e-6`);
      entry.row.scopeCount = entries.length;
    }
    const mixed=entries.some(e=>e.row.service!==first.service);
    const blobs=shared?.product==="General Block Blob v2";
    const service=mixed?(blobs?"Blob Storage":meterService(first)):first.service;
    const unit=blobs && mixed?"GB-month":shared && !blobs?"1K text records":first.unit;
    return {...summary, cost, unit, service, source:first.source,
      units:unscaled(gross,6), free:unscaled(free,6), billed:unscaled(gross-free,6)};
  }

  function meterId(value) {
    if (typeof value !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) {
      throw Error("Retail meter ID must be a Microsoft meter GUID.");
    }
    return value.toLowerCase();
  }

  function cents(value, field) {
    if (value > maxCents || value < -maxCents) {
      throw new RangeError(`${field} exceeds the safe range for integer cents.`);
    }
    return Number(value);
  }

  function utc(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,19) !== value.slice(0,19)) {
      throw new Error("Use a valid UTC date and time for pricing evidence.");
    }
    return value;
  }

  // Optional manual terms travel with the price, never the resource.
  // A reference is local text. Only an explicit expiry limits a quote.
  function quoteTerms(input, target) {
    if (input.quoteRef !== undefined) target.quoteRef = label(input.quoteRef, "Quote reference", 128);
    if (input.quoteUntil !== undefined) target.quoteUntil = utc(input.quoteUntil);
    if ((target.quoteRef || target.quoteUntil) && target.source !== "manual") {
      throw Error("Quote details require a manual price.");
    }
  }

  function primaryRegion(input, price) {
    if (input.primaryRegion === undefined) return;
    if (!["Global","eastus"].includes(input.primaryRegion) || price.source !== "lookup" || !price.matchedMeter || !price.checkedAt) {
      throw Error("A primary region requires evidence of a dated meter lookup.");
    }
    price.primaryRegion = input.primaryRegion;
  }

  function holdPrice(row, reason) {
    if (row.rate === null) return row;
    const {rate, source, checkedAt, validUntil, matchedMeter, primaryRegion, priceUnits, bands, quoteRef, quoteUntil, ...rest} = row;
    const previousRate = {rate, source, reason};
    if (priceUnits !== undefined) previousRate.priceUnits=priceUnits;
    quoteTerms({quoteRef, quoteUntil}, previousRate);
    if (bands) previousRate.bands = bands;
    if (checkedAt) previousRate.checkedAt = checkedAt;
    if (matchedMeter) previousRate.matchedMeter = matchedMeter;
    if (primaryRegion) previousRate.primaryRegion = primaryRegion;
    if (validUntil) previousRate.validUntil = validUntil;
    return {...rest, rate:null, source:"missing", previousRate};
  }

  function expiry(row) {
    if (row.source === "manual" && row.quoteUntil) return Date.parse(row.quoteUntil);
    if (row.source !== "lookup") return Infinity;
    if (!row.checkedAt) return 0;
    const end = Date.parse(row.checkedAt) + 86400000;
    return row.validUntil ? Math.min(end, Date.parse(row.validUntil)) : end;
  }

  // The baseline is a historical snapshot. Recheck only the active plan.
  function reviewPrices(project, now = Date.now()) {
    let changed = false;
    const rows = project.rows.map(row => {
      const manual = row.source === "manual";
      if (!manual && row.source !== "lookup") return row;
      // Functions grants belong to the monthly schedule. An old lookup
      // with a per-row deduction must be rechecked, including after edits.
      if ((!manual && !row.meterId && row.service === "Functions" && row.included) || fixedPriceMismatch(row)) {
        changed = true;
        return holdPrice(row, "unverified");
      }
      const started = row.checkedAt ? Date.parse(row.checkedAt) <= now : manual;
      if (started && expiry(row) > now) return row;
      changed = true;
      return holdPrice(row, !started && manual ? "unverified" : manual || row.checkedAt ? "expired" : "undated");
    });
    return changed ? {...project, rows} : project;
  }

  function evaluateRow(input) {
    requireRecord(input, "Row");
    const { id, name, service, region, sku, unit, quantity, usage, included, rate, source } = input;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      throw new TypeError("Row ID must contain 1 to 64 letters, digits, underscores or hyphens.");
    }
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000)) {
      throw new RangeError("Quantity must be an integer between 1 and 1000000.");
    }
    if (!priceSources.has(source) || (rate === null) !== (source === "missing")) {
      throw new TypeError("Use sample, manual or lookup for a priced row and missing for a null rate.");
    }

    if (input.usageBasis !== undefined && !["each", "combined"].includes(input.usageBasis)) {
      throw new TypeError("Usage basis must be each or combined.");
    }
    const reading = usage === null ? null : fixed(usage, "Usage", 1_000_000_000);
    const allowance = fixed(included, "Included units", 1_000_000_000);
    const price = rate === null ? null : fixed(rate, "Rate", 1_000_000, 9);
    const row = {
      id,
      name: label(name, "Row name", 128),
      service: label(service, "Service", 64),
      region: label(region, "Region", 80, true),
      sku: label(sku, "SKU", 80, true),
      // A draft can be unclassified. Even a zero rate needs a confirmed unit.
      unit: unit === "" && rate === null ? "" : label(unit, "Unit", 48),
      quantity,
      usage: usage === 0 ? 0 : usage,
      included: included === 0 ? 0 : included,
      rate: rate === 0 ? 0 : rate,
      source
    };
    if (rate!==null && row.service.toLowerCase()==="confirm meter") {
      throw Error("Confirm the billable service and unit for this source before entering a price.");
    }
    if (/^focus-[0-9a-f-]{36}$/i.test(id) && !input.inventorySource) {
      throw Error("Keep the original FOCUS source details with their Planner row ID.");
    }
    if (input.inventorySource!==undefined) {
      const focus=globalThis.PlanFocus || require("./plan-focus.js");
      row.inventorySource=focus.validate(input.inventorySource);
      focus.check(row);
    }
    // Omitted on legacy rows, where every reading is per resource.
    if (input.usageBasis === "combined") row.usageBasis = "combined";
    Object.assign(row,billingFields(input));
    if (input.scope !== undefined && input.scope !== "") row.scope = label(input.scope, "Pricing group", 64);
    if (row.scope && included !== 0) throw Error("Leave included units at zero in a pricing group. Use a free first tier for a shared allowance.");
    if (input.bands !== undefined && input.bands !== "") {
      if (!row.scope || rate === null) throw Error("Additional tiers need a pricing group and first rate.");
      row.bands = tierText(input.bands);
    }
    if (input.parentService) row.parentService = label(input.parentService, "Parent service", 64);
    if (input.checks !== undefined) {
      row.checks = (globalThis.PlanReview || require("./plan-review.js")).validate(input.checks, id);
    }
    if (input.confirmQuantity === true && quantity === null) row.confirmQuantity = true;
    if (input.confirmUsage === true && usage === null) row.confirmUsage = true;
    if (input.confirmRate === true && rate === null && !input.previousRate) row.confirmRate = true;
    if (input.meterId !== undefined && input.meterId !== "") row.meterId = meterId(input.meterId);
    if (input.matchedMeter !== undefined) {
      if (source !== "lookup" || !input.checkedAt) throw Error("A matched meter requires a dated lookup.");
      row.matchedMeter = meterId(input.matchedMeter);
      if (row.meterId && row.meterId !== row.matchedMeter) throw Error("The lookup is for a different meter.");
    }
    if (input.checkedAt !== undefined) {
      if (rate === null) throw new Error("A price date requires a price.");
      row.checkedAt = utc(input.checkedAt);
    }
    if (input.validUntil !== undefined) {
      if (source !== "lookup" || !row.checkedAt) throw new Error("An offer expiry requires a dated lookup.");
      row.validUntil = utc(input.validUntil);
    }
    priceUnits(input,row);
    primaryRegion(input, row);
    quoteTerms(input, row);
    if (input.previousRate !== undefined) {
      const prior = input.previousRate;
      requireRecord(prior, "Previous price");
      if (rate !== null || !["meter", "undated", "expired", "imported", "unverified"].includes(prior.reason) ||
          !["manual", "lookup", "sample"].includes(prior.source)) throw new Error("Invalid previous price.");
      fixed(prior.rate, "Previous price", 1_000_000, 9);
      row.previousRate = { rate: prior.rate, source: prior.source, reason: prior.reason };
      quoteTerms(prior, row.previousRate);
      if (prior.bands !== undefined) row.previousRate.bands = tierText(prior.bands);
      if (prior.checkedAt !== undefined) row.previousRate.checkedAt = utc(prior.checkedAt);
      if (prior.validUntil !== undefined) row.previousRate.validUntil = utc(prior.validUntil);
      if (prior.matchedMeter !== undefined) row.previousRate.matchedMeter = meterId(prior.matchedMeter);
      priceUnits(prior,row.previousRate,true);
      primaryRegion(prior, row.previousRate);
    }
    // A changed reading can invalidate a previously verified fixed window,
    // including on detached calculation paths before the expiry timer runs.
    if (fixedPriceMismatch(row)) return {row:holdPrice(row,"unverified"),gross:null,billed:null,cost:null};
    // A draft has no calculable units, even if the price is zero.
    if (!row.unit || quantity === null || reading === null) {
      return { row, gross: null, billed: null, cost: null };
    }
    // Apply the allowance once, then round the complete line half up.
    // A combined measurement can be indivisible by the original count.
    // Never infer or round a per-resource average.
    const gross = row.usageBasis === "combined" ? reading : BigInt(quantity) * reading;
    const billed = gross > allowance ? gross - allowance : 0n;
    const cost = price === null || row.scope ? null : costInCents(billed * price,row);
    if (cost !== null) cents(cost, "Row cost");
    return { row, gross, billed, cost };
  }

  function validateRow(input) {
    return evaluateRow(input).row;
  }

  function calculate(project) {
    requireRecord(project, "Project");
    const name = label(project.name, "Project name", 80);
    const budget = project.budget === 0 ? 0 : project.budget;
    const limit = budget === null ? null : fixed(budget, "Budget", Number.MAX_SAFE_INTEGER, 2);
    if (limit !== null) cents(limit, "Budget");
    if (!Array.isArray(project.rows) || project.rows.length > maxRows) {
      throw new RangeError(`Project rows must be an array of up to ${maxRows} entries.`);
    }

    const rows = [];
    const ids = new Set(), sourceIds=new Set();
    let sourceView;
    const groups = new Map();
    const entries = [], scopes = new Map();
    let known = 0n;
    let missing = 0;
    let samples = 0;
    for (const input of project.rows) {
      let entry;
      try {
        entry = evaluateRow(input);
        const src=entry.row.inventorySource;
        if (src) {
          if (sourceView && sourceView!==src.view) throw Error("Keep separate FOCUS groupings in separate plans to avoid counting the same resources twice.");
          sourceView=src.view;
          const key=(globalThis.PlanFocus || require("./plan-focus.js")).key(src);
          if (sourceIds.has(key)) throw Error("This FOCUS source is already in the plan. Return the original row ID.");
          sourceIds.add(key);
        }
        if (ids.has(entry.row.id)) throw new TypeError(`Duplicate row ID "${entry.row.id}".`);
      } catch (cause) {
        const RowError = cause instanceof RangeError ? RangeError : TypeError;
        throw new RowError(`Row ${entries.length + 1}. ${cause.message}`, { cause });
      }
      entries.push(entry);
      ids.add(entry.row.id);
      if (entry.row.scope) {
        const key = scopeKey(entry.row);
        if (!scopes.has(key)) scopes.set(key, []);
        scopes.get(key).push(entry);
      }
    }
    const pricingGroups = Array.from(scopes.values(), applyScope);
    for (const {row, gross, billed, cost} of entries) {
      const { service } = row;
      if (!groups.has(service)) groups.set(service, { service, known: 0n, missing: 0 });
      const group = groups.get(service);
      if (cost === null) {
        missing++;
        group.missing++;
      } else {
        known += cost;
        group.known += cost;
      }
      if (row.source === "sample") samples++;
      // Convert units only for display. Billing above always uses exact integers.
      rows.push({
        ...row,
        gross: gross === null ? null : Number(`${gross}e-6`),
        billed: billed === null ? null : Number(`${billed}e-6`),
        cost: cost === null ? null : Number(cost)
      });
    }

    // The budget applies separately to every explicit forecast month.
    // Do not annualize a dated plan or fold unassigned costs into a month.
    const dated=rows.some(row=>row.month);
    const months=new Map();
    if (dated) for (const row of rows) {
      const month=row.month||"";
      if (!months.has(month)) months.set(month,{month,count:0,known:0,missing:0});
      const period=months.get(month);
      period.count++;
      if (row.cost===null) period.missing++;
      else period.known+=row.cost;
    }
    const periods=Array.from(months.values(),period=>{
      const total=period.month && !period.missing ? period.known : null;
      return {...period,total,budgetDelta:total===null || limit===null ? null : Number(limit)-total};
    }).sort((a,b)=>a.month.localeCompare(b.month));
    const complete = rows.length > 0 && missing === 0 && !months.has("");
    const subtotal = cents(known, "Monthly subtotal");
    const services = Array.from(groups.values(), group => ({
      ...group, known: cents(group.known, "Service subtotal")
    })).sort((a, b) => b.known - a.known);
    return {
      name, budget, rows, known: subtotal,
      total: complete ? subtotal : null,
      annual: complete && !dated ? cents(known * 12n, "Annual cost") : null,
      budgetDelta: complete && !dated && limit !== null ? cents(limit - known, "Budget difference") : null,
      ...(dated ? {periods} : {}),
      missing, samples, services, ...(pricingGroups.length ? {pricingGroups} : {})
    };
  }

  // Both operands are nonnegative safe integers, so their difference is safe.
  function difference(before, after) {
    return before === null || after === null ? null : after - before;
  }

  function compare(original, proposed) {
    const before = calculate(original);
    const after = calculate(proposed);
    const left = new Map(before.rows.map(row => [row.id, row]));
    const right = new Map(after.rows.map(row => [row.id, row]));
    const changes = [];
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const oldRow = left.get(id);
      const newRow = right.get(id);
      // Rows outside a scenario contribute zero. Unpriced rows remain unknown.
      const prior = oldRow ? oldRow.cost : 0;
      const next = newRow ? newRow.cost : 0;
      changes.push({
        id, name: (newRow || oldRow).name,
        before: prior, after: next, delta: difference(prior, next)
      });
    }
    return {
      before, after,
      delta: difference(before.total, after.total),
      annualDelta: difference(before.annual, after.annual),
      changes
    };
  }

  const api = Object.freeze({ calculate, compare, billingFields, billingKey, scopeKey, meterService, fullMonth, netOnly, shortGraphQuery, validateRow, holdPrice, reviewPrices, expiry, meterId, decimalText, numericSyntax, tierText, safeText:label });
  globalThis.PlanModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
