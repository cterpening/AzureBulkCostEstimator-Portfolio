// Reconcile an editable inventory by stable ID. Preview and apply work on
// copies so cancelling either step cannot change the plan or its baseline.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const headings = {
    id: "Planner row ID", name: "Resource name", service: "Service", region: "Region", sku: "SKU",
    quantity: "Quantity", unit: "Billing unit", usage: "Usage each", included: "Included units",
    rate: "USD per unit", source: "Rate source", meterId: "Retail meter ID"
  };
  const evidenceFields = { matchedMeter:"Matched meter ID",checkedAt:"Lookup checked UTC",validUntil:"Offer ends UTC" };
  const numbers = new Set(["quantity", "usage", "included", "rate"]);
  const billing = new Set(["service", "region", "sku", "unit", "meterId"]);
  const normalize = cell => String(cell ?? "").trim().toLowerCase();

  function recognizes(headerCells) {
    const names = new Set(headerCells.map(normalize));
    // A removed ID column must not silently turn a return into an append.
    return names.has(normalize(headings.id)) ||
      Object.entries(headings).every(([field, heading]) => field === "id" || field === "meterId" || names.has(normalize(heading)));
  }

  function columns(headerCells) {
    const names = headerCells.map(normalize);
    return Object.entries({...headings,...evidenceFields}).map(([field, heading]) => {
      const name = normalize(heading);
      const index = names.indexOf(name);
      if (index < 0 && (field === "meterId" || Object.hasOwn(evidenceFields,field))) return [field, -1];
      if (index < 0) throw new Error(`Missing column “${heading}”. Keep the headings from the downloaded inputs.`);
      if (names.lastIndexOf(name) !== index) throw new Error(`Duplicate column “${heading}”. Keep only one.`);
      return [field, index];
    });
  }

  // No service aliases or quantity defaults here. A returned blank supplies
  // no answer, even when the original value was omitted from the download.
  function answers(cells, mapping) {
    const values = {}, evidence = {};
    for (const [field, index] of mapping) {
      const raw = typeof cells[index]==="number" ? model.decimalText(cells[index]) : String(cells[index] ?? "");
      if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw)) {
        throw new Error(`${headings[field]||evidenceFields[field]} contains a control character.`);
      }
      const text = raw.trim();
      if (!text) continue;
      if (text === "#ERROR") throw new Error(`${headings[field]} contains a spreadsheet error.`);
      if (Object.hasOwn(evidenceFields,field)) {
        evidence[field]=text;
      } else if (numbers.has(field)) {
        const whole = field === "quantity";
        if (!model.numericSyntax(field,text)) {
          throw new Error(`${headings[field]} needs ${whole ? "a whole number" : "a nonnegative number with up to " + (field === "rate" ? "nine" : "six") + " decimal places"}.`);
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
    return { values, source, evidence };
  }

  function replaceRate(row, rate, source) {
    row.rate = rate;
    row.source = source;
    delete row.previousRate;
    delete row.checkedAt;
    delete row.validUntil;
    delete row.matchedMeter;
  }

  function review(currentRows, headerCells, records) {
    const mapping = columns(headerCells);
    if (!records.length || records.length > 10000) throw new Error("Return between 1 and 10,000 input rows.");
    const current = new Map(currentRows.map(row => [row.id, model.validateRow(row)]));
    if (currentRows.length !== current.size) throw new Error("Duplicate row ID in the current plan.");
    const locations = new Map(), sampleInputs = new Set();
    const updates = [], additions = [], unchanged = [], conflicts = [];
    const draft = { region: "", sku: "", unit: "", quantity: null, usage: null, included: 0, rate: null, source: "missing" };

    for (const { number, cells } of records) {
      try {
        const { values, source, evidence } = answers(cells, mapping);
        const { id } = values;
        if (locations.has(id)) throw new Error(`Duplicate Planner row ID “${id}”, also on row ${locations.get(id)}. Each ID must be unique.`);
        locations.set(id, number);
        if (source === "sample") sampleInputs.add(id);
        const row = current.get(id);
        // Validate proposed values together without pricing a different meter
        // at a withheld rate or attaching an old lookup date to a new price.
        let candidate = { ...(row || draft), ...values };
        const meterChanges = row ? [...billing].filter(field => row[field] !== candidate[field]) : [];
        if (values.rate !== undefined) replaceRate(candidate, values.rate, values.source);
        else if (meterChanges.length) candidate = model.holdPrice(candidate, "meter");
        const incoming = model.validateRow(candidate);
        // Workbook evidence is editable. Only the original plan can
        // retain a verified rate. A detached copy stays visible for review.
        let changed = false;
        const detached=source==="lookup" && values.rate!==undefined &&
          (!row || (row.rate===null && !row.previousRate));
        if (source==="lookup" && row?.previousRate?.reason==="imported" &&
            row.previousRate.rate===values.rate && !meterChanges.length) {
          delete values.rate;
          delete values.source;
        }
        if (detached) {
          const prior={rate:values.rate,source:"lookup",reason:"imported",...evidence};
          if (!row) {
            additions.push(model.validateRow({...incoming,rate:null,source:"missing",previousRate:prior}));
            continue;
          }
          delete values.rate;
          delete values.source;
          if (!meterChanges.some(field=>row[field])) {
            row.previousRate=model.validateRow({...row,previousRate:prior}).previousRate;
            changed = true;
          }
        }
        if (!row) {
          additions.push(incoming);
          continue;
        }
        const priorConflicts = conflicts.length;
        // A number supplied for a different SKU, unit, region or service
        // may be wrong for the retained meter, even if it fills a blank.
        const differentMeter = meterChanges.some(field => !!row[field]);
        const filledMeter = meterChanges.some(field => !row[field]);
        const hadPrice = row.rate !== null;
        for (const field of Object.keys(values)) {
          if (field === "source" || field === "id") continue;
          const before = row[field], after = incoming[field];
          // A blank source or an unchanged lookup label is not a request
          // to relabel the same quote as manual. A new meter needs consent
          // even when the returned sheet repeats the original price.
          if (before === after) {
            const sameSource = !source || source === row.source || incoming.source === row.source;
            if (field !== "rate" || (!meterChanges.length && sameSource)) continue;
          }
          const billingConflict = differentMeter && numbers.has(field);
          // Reimporting a sheet must not silently reinstate a held price.
          const pendingRate = field === "rate" && row.previousRate;
          if (!billingConflict && !pendingRate && (before == null || before === "")) {
            if (field === "rate") replaceRate(row, after, incoming.source);
            else row[field] = after;
            changed = true;
          } else {
            const conflict = { id, name: row.name, field, before, after };
            if (billingConflict) conflict.billingConflict = true;
            if (field === "rate") {
              conflict.beforeSource = row.source;
              conflict.afterSource = incoming.source;
              if (incoming.source === "sample") conflict.source = "sample";
            }
            conflicts.push(conflict);
          }
        }
        if (filledMeter && hadPrice) current.set(id, model.holdPrice(row, "meter"));
        if (changed) updates.push(current.get(id));
        else if (conflicts.length === priorConflicts) unchanged.push(row);
      } catch (cause) {
        throw new Error(`Row ${number}. ${cause.message}`, { cause });
      }
    }
    if (current.size + additions.length > 10000) throw new Error("The combined plan would exceed 10,000 rows.");
    const rows = [...current.values()];
    const absent = rows.filter(row => !locations.has(row.id));
    rows.push(...additions);
    model.calculate({ name: "Preview", budget: null, rows });
    return { updates, additions, absent, conflicts, unchanged, rows, locations, sampleInputs };
  }

  function apply(preview, selected) {
    const byId = new Map(preview.rows.map(row => [row.id, { ...row }]));
    // Process meter choices first, independent of checkbox order.
    const choices = new Set(selected);
    const skipped = new Map();
    for (const [index, { id, field, after }] of preview.conflicts.entries()) {
      if (!billing.has(field)) continue;
      if (choices.has(index)) {
        const row = model.holdPrice(byId.get(id), "meter");
        row[field] = after;
        byId.set(id, row);
      } else {
        if (!skipped.has(id)) skipped.set(id, []);
        skipped.get(id).push(headings[field]);
      }
    }
    for (const index of choices) {
      const { id, field, after, afterSource } = preview.conflicts[index];
      if (billing.has(field)) continue;
      if (numbers.has(field) && skipped.has(id)) {
        throw new Error(`Row ${preview.locations.get(id)} (${id}). Select the matching ${skipped.get(id).join(", ")} or uncheck ${headings[field]}.`);
      }
      const row = byId.get(id);
      if (field === "rate") replaceRate(row, after, afterSource);
      else row[field] = after;
    }
    // A mix of old and new answers can exceed the safe cost limits even
    // when both complete versions were individually valid.
    const rows = [...byId.values()];
    model.calculate({ name: "Import", budget: null, rows });
    return rows;
  }

  globalThis.PlanAnswers = Object.freeze({ recognizes, review, apply });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanAnswers;
})();
