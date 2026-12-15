// Shared by the static site and offline Node tests. No DOM or storage access.
(() => {
  "use strict";

  const priceSources = new Set(["sample", "manual", "lookup", "missing"]);
  const maxRows = 10_000;
  const maxCents = BigInt(Number.MAX_SAFE_INTEGER);
  // Millionths of a unit times millionths of a dollar, expressed per cent.
  const perCent = 1_000_000n * 1_000_000n / 100n;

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
    const decimal = String(value);
    const [whole, fraction = ""] = decimal.split(".");
    // Nonzero numbers below 0.000001 stringify in exponential notation.
    if (decimal.includes("e") || fraction.length > places) {
      throw new RangeError(`${field} allows at most ${places} decimal places.`);
    }
    return BigInt(whole + fraction.padEnd(places, "0"));
  }

  function cents(value, field) {
    if (value > maxCents || value < -maxCents) {
      throw new RangeError(`${field} exceeds the safe range for integer cents.`);
    }
    return Number(value);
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

    const perInstance = usage === null ? null : fixed(usage, "Usage", 1_000_000_000);
    const allowance = fixed(included, "Included units", 1_000_000_000);
    const price = rate === null ? null : fixed(rate, "Rate", 1_000_000);
    const row = {
      id,
      name: label(name, "Row name", 128),
      service: label(service, "Service", 64),
      region: label(region, "Region", 80, true),
      sku: label(sku, "SKU", 80, true),
      unit: label(unit, "Unit", 48),
      quantity,
      usage: usage === 0 ? 0 : usage,
      included: included === 0 ? 0 : included,
      rate: rate === 0 ? 0 : rate,
      source
    };
    // A draft has no calculable units, even if the price is zero.
    if (quantity === null || perInstance === null) {
      return { row, gross: null, billed: null, cost: null };
    }
    // Apply the allowance once, then round the complete line half up.
    const gross = BigInt(quantity) * perInstance;
    const billed = gross > allowance ? gross - allowance : 0n;
    const cost = price === null ? null : (billed * price + perCent / 2n) / perCent;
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
    const ids = new Set();
    const groups = new Map();
    let known = 0n;
    let missing = 0;
    let samples = 0;
    for (const input of project.rows) {
      let entry;
      try {
        entry = evaluateRow(input);
        if (ids.has(entry.row.id)) throw new TypeError(`Duplicate row ID "${entry.row.id}".`);
      } catch (cause) {
        const RowError = cause instanceof RangeError ? RangeError : TypeError;
        throw new RowError(`Row ${rows.length + 1}. ${cause.message}`, { cause });
      }
      const { row, gross, billed, cost } = entry;
      ids.add(row.id);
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

    const complete = rows.length > 0 && missing === 0;
    const subtotal = cents(known, "Monthly subtotal");
    const services = Array.from(groups.values(), group => ({
      ...group, known: cents(group.known, "Service subtotal")
    })).sort((a, b) => b.known - a.known);
    return {
      name, budget, rows, known: subtotal,
      total: complete ? subtotal : null,
      annual: complete ? cents(known * 12n, "Annual cost") : null,
      budgetDelta: complete && limit !== null ? cents(limit - known, "Budget difference") : null,
      missing, samples, services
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

  const api = Object.freeze({ calculate, compare, validateRow });
  globalThis.PlanModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
