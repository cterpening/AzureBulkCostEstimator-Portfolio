// Reconcile an editable inventory by stable ID. Preview and apply work on
// copies so cancelling either step cannot change the plan or its baseline.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const headings = {
    id: "Planner row ID", name: "Resource name", service: "Service", region: "Region", sku: "SKU",
    quantity: "Quantity", unit: "Billing unit", usage: "Usage each", included: "Included units",
    rate: "USD per unit", source: "Rate source"
  };
  const numbers = new Set(["quantity", "usage", "included", "rate"]);
  const billing = new Set(["service", "region", "sku", "unit"]);
  const normalize = cell => String(cell ?? "").trim().toLowerCase();

  function recognizes(headerCells) {
    const names = new Set(headerCells.map(normalize));
    // A removed ID column must not silently turn a return into an append.
    return names.has(normalize(headings.id)) ||
      Object.entries(headings).every(([field, heading]) => field === "id" || names.has(normalize(heading)));
  }

  function columns(headerCells) {
    const names = headerCells.map(normalize);
    return Object.entries(headings).map(([field, heading]) => {
      const name = normalize(heading);
      const index = names.indexOf(name);
      if (index < 0) throw new Error(`Missing column “${heading}”. Keep the headings from the downloaded inputs.`);
      if (names.lastIndexOf(name) !== index) throw new Error(`Duplicate column “${heading}”. Keep only one.`);
      return [field, index];
    });
  }

  // No service aliases or quantity defaults here. A returned blank supplies
  // no answer, even when the original value was omitted from the download.
  function answers(cells, mapping) {
    const values = {};
    for (const [field, index] of mapping) {
      const raw = String(cells[index] ?? "");
      if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw)) {
        throw new Error(`${headings[field]} contains a control character.`);
      }
      const text = raw.trim();
      if (!text) continue;
      if (text === "#ERROR") throw new Error(`${headings[field]} contains a spreadsheet error.`);
      if (numbers.has(field)) {
        const whole = field === "quantity";
        if (!(whole ? /^\d+$/ : /^(?:\d+|\d*\.\d{1,6})$/).test(text)) {
          throw new Error(`${headings[field]} needs ${whole ? "a whole number" : "a nonnegative number with up to six decimal places"}.`);
        }
        values[field] = Number(text);
      } else values[field] = text;
    }
    if (!values.id) throw new Error("Missing Planner row ID. Keep the original ID or give a new row a unique ID.");
    // csvTable guards leading hyphens against spreadsheet interpretation.
    values.id = values.id.replace(/^'(?=-)/, "");
    const source = values.source?.toLowerCase();
    if (source && !["sample", "lookup", "manual", "missing"].includes(source)) {
      throw new Error("Rate source must be manual, lookup, sample or missing.");
    }
    if (values.rate === undefined) delete values.source;
    else {
      if (source === "missing") throw new Error("Use manual for a new price or leave USD per unit blank.");
      values.source = source === "sample" ? "sample" : "manual";
    }
    return { values, sample: source === "sample" };
  }

  // Only the original, unedited quote can retain lookup provenance.
  function assign(row, field, value, source) {
    row[field] = value;
    if (field === "rate") row.source = source === "sample" ? "sample" : "manual";
    else if (row.source === "lookup" && billing.has(field)) row.source = "manual";
  }

  function review(currentRows, headerCells, records) {
    const mapping = columns(headerCells);
    if (!records.length || records.length > 10000) throw new Error("Return between 1 and 10,000 input rows.");
    const rows = currentRows.map(model.validateRow);
    const current = new Map(rows.map(row => [row.id, row]));
    if (rows.length !== current.size) throw new Error("Duplicate row ID in the current plan.");
    const locations = new Map(), sampleInputs = new Set();
    const updates = [], additions = [], unchanged = [], conflicts = [];
    const draft = { region: "", sku: "", quantity: null, usage: null, included: 0, rate: null, source: "missing" };

    for (const { number, cells } of records) {
      try {
        const { values, sample } = answers(cells, mapping);
        const { id } = values;
        if (locations.has(id)) throw new Error(`Duplicate Planner row ID “${id}”, also on row ${locations.get(id)}. Each ID must be unique.`);
        locations.set(id, number);
        if (sample) sampleInputs.add(id);
        const row = current.get(id);
        // Validate even values that would initially be held back as conflicts.
        const incoming = model.validateRow({ ...(row || draft), ...values });
        if (!row) {
          additions.push(incoming);
          continue;
        }
        let changed = false;
        const priorConflicts = conflicts.length;
        // A number supplied for a different SKU, unit, region or service
        // may be wrong for the retained meter, even if it fills a blank.
        const differentMeter = [...billing].some(field => row[field] && row[field] !== incoming[field]);
        for (const field of Object.keys(values)) {
          if (field === "source" || field === "id") continue;
          const before = row[field], after = incoming[field];
          if (before === after) continue;
          const billingConflict = differentMeter && numbers.has(field);
          if (!billingConflict && (before === null || before === "")) {
            assign(row, field, after, incoming.source);
            changed = true;
          } else {
            const conflict = { id, name: row.name, field, before, after };
            if (billingConflict) conflict.billingConflict = true;
            if (field === "rate" && incoming.source === "sample") conflict.source = "sample";
            conflicts.push(conflict);
          }
        }
        if (changed) updates.push(row);
        else if (conflicts.length === priorConflicts) unchanged.push(row);
      } catch (cause) {
        throw new Error(`Row ${number}. ${cause.message}`, { cause });
      }
    }
    const absent = rows.filter(row => !locations.has(row.id));
    if (rows.length + additions.length > 10000) throw new Error("The combined plan would exceed 10,000 rows.");
    rows.push(...additions);
    model.calculate({ name: "Preview", budget: null, rows });
    return { updates, additions, absent, conflicts, unchanged, rows, locations, sampleInputs };
  }

  function apply(preview, selected = new Set()) {
    const rows = preview.rows.map(row => ({ ...row }));
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const index of selected) {
      const { id, field, after, source } = preview.conflicts[index];
      assign(byId.get(id), field, after, source);
    }
    // A mix of old and new answers can exceed the safe cost limits even
    // when both complete versions were individually valid.
    model.calculate({ name: "Import", budget: null, rows });
    return rows;
  }

  globalThis.PlanAnswers = Object.freeze({ recognizes, review, apply });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanAnswers;
})();
