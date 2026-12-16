// Reconcile an editable inventory by stable ID. Preview and apply work on
// copies so cancelling either step cannot change the plan or its baseline.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const headings = {
    id: "Planner row ID", name: "Resource name", service: "Service", region: "Region", sku: "SKU",
    quantity: "Quantity", unit: "Billing unit", usage: "Usage each", included: "Included units",
    rate: "USD per unit", source: "Rate source", meterId: "Retail meter ID", scope: "Pricing group",
    subscription: "Subscription", month: "Billing month"
  };
  const focus=globalThis.PlanFocus || require("./plan-focus.js");
  const sourceKeys=Object.entries(focus.fields).map(([k,v])=>["focus_"+k,v]);
  const evidenceFields = {
    ...Object.fromEntries(sourceKeys),
    matchedMeter: "Matched meter ID", primaryRegion: "Primary meter region", checkedAt: "Lookup checked UTC",
    lookupPrice: "Lookup price USD", priceUnits: "Units per price",
    validUntil: "Offer ends UTC", manualAt: "Manual entry UTC", parentService: "Parent service", bands: "Additional tiers",
    quoteRef:"Quote reference", quoteUntil:"Quote expires UTC", checks: "Related decisions"
  };
  const numbers = new Set(["quantity", "usage", "included", "rate"]);
  const confirmations = {quantity:"confirmQuantity", usage:"confirmUsage", rate:"confirmRate"};
  const optional = new Set(["meterId", "scope", "month", "subscription"]);
  const billing = new Set(["service", "region", "sku", "unit", ...optional]);
  // Planning months and subscription labels are independent of a public
  // rate lookup. Manual agreements can be specific to a subscription.
  function affectsPrice(field,row) {
    if (field === "month") return false;
    if (field === "subscription") return row.source === "manual" || row.previousRate?.source === "manual";
    return true;
  }
  const normalize = cell => String(cell ?? "").trim().toLowerCase();
  const monthlyUsage = "Monthly usage", usageBasis = "Usage basis";
  const basisOf = row => row.usageBasis || "each";

  function setBasis(row, basis) {
    if (basis === "combined") row.usageBasis = basis;
    else delete row.usageBasis;
  }

  function replaceUsage(row, value, basis) {
    row.usage = value;
    setBasis(row, basis);
    delete row.confirmUsage;
  }

  function recognizes(headerCells) {
    const names = new Set(headerCells.map(normalize));
    // A removed ID column must not silently turn a return into an append.
    return names.has("source grouping") || names.has(normalize(headings.id)) || names.has(normalize(evidenceFields.checks)) ||
      names.has(normalize(evidenceFields.lookupPrice)) || names.has(normalize(evidenceFields.priceUnits)) ||
      Object.entries(headings).every(([field, heading]) => field === "id" || optional.has(field) || names.has(normalize(heading)) ||
        (field === "usage" && (names.has(normalize(monthlyUsage)) || names.has(normalize(usageBasis)))));
  }

  function columns(headerCells) {
    const importer = globalThis.PlanImport || require("./plan-import.js");
    const names = headerCells.map(cell=>{
      const field = importer.evidenceField(cell);
      return normalize(evidenceFields[field] || headings[field] || cell);
    });
    const monthly = names.includes(normalize(monthlyUsage)) || names.includes(normalize(usageBasis));
    if (monthly && names.includes(normalize(headings.usage))) {
      throw new Error("Use either “Usage each” alone or “Monthly usage” with “Usage basis”.");
    }
    const required = monthly ? { ...headings, usage: monthlyUsage, usageBasis } : headings;
    return Object.entries({...required,...evidenceFields}).map(([field, heading]) => {
      const name = normalize(heading);
      const index = names.indexOf(name);
      if (index < 0 && (optional.has(field) || Object.hasOwn(evidenceFields,field))) return [field, -1, heading];
      if (index < 0) throw new Error(`Missing column “${heading}”. Keep the headings from the downloaded inputs.`);
      if (names.lastIndexOf(name) !== index) throw new Error(`Duplicate column “${heading}”. Keep only one.`);
      return [field, index, heading];
    });
  }

  // No service aliases or quantity defaults here. A returned blank supplies
  // no answer, even when the original value was omitted from the download.
  function answers(cells, mapping, price) {
    const values = {}, evidence = {};
    let basis;
    for (const [field, index, heading] of mapping) {
      if (index < 0) continue;
      const raw = typeof cells[index]==="number" ? model.decimalText(cells[index]) : String(cells[index] ?? "");
      if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw)) {
        throw new Error(`${heading} contains a control character.`);
      }
      const text = raw.trim();
      if (!text) continue;
      if (text === "#ERROR") throw new Error(`${heading} contains a spreadsheet error.`);
      if (field === "usageBasis") {
        basis = normalize(text);
        if (basis !== "each" && basis !== "combined") throw new Error("Usage basis must be each or combined.");
      } else if (Object.hasOwn(evidenceFields,field)) {
        evidence[field]=text;
      } else if (numbers.has(field)) {
        const whole = field === "quantity";
        if (!model.numericSyntax(field,text)) {
          throw new Error(`${heading} needs ${whole ? "a whole number" : "a nonnegative number with up to " + (field === "rate" ? "nine" : "six") + " decimal places"}.`);
        }
        values[field] = Number(text);
        if (field === "usage" && heading === headings.usage) basis = "each";
      } else values[field] = text;
    }
    if (!values.id) throw new Error("Missing Planner row ID. Keep the original ID or give a new row a unique ID.");
    if (values.usage !== undefined && !basis) throw new Error("Enter each or combined in Usage basis for the Monthly usage amount.");
    // csvTable guards leading hyphens against spreadsheet interpretation.
    values.id = values.id.replace(/^'(?=-)/, "");
    const source = values.source?.toLowerCase();
    if (source && !["sample", "lookup", "manual", "missing"].includes(source)) {
      throw new Error("Rate source must be manual, lookup, sample or missing.");
    }
    // A pack amount is a copied lookup even when the source cell is
    // cleared. Never offer it as a replacement for a per-unit quote.
    const sourceInfo={};
    for (const [k] of sourceKeys) {
      if (evidence[k]!==undefined) sourceInfo[k.slice(6)]=evidence[k];
      delete evidence[k];
    }
    if (sourceInfo.price) sourceInfo.price=sourceInfo.price.replace(/^'(?=-\d{1,30}$)/,"");
    const inventorySource=Object.keys(sourceInfo).length?focus.validate(sourceInfo):undefined;
    const { lookupPrice, priceUnits, manualAt, parentService, bands, checks, quoteRef, quoteUntil, ...lookupEvidence } = evidence;
    if (lookupPrice !== undefined || priceUnits !== undefined) {
      if (values.rate !== undefined || bands || manualAt || (source && source !== "lookup")) {
        throw Error("For a manual USD per unit rate, clear Lookup price USD, Units per price and the other lookup details first.");
      }
      if (!lookupPrice || !priceUnits || !model.numericSyntax("rate", lookupPrice) || Number(lookupPrice) <= 0 ||
          !model.numericSyntax("quantity", priceUnits) || !Number.isSafeInteger(Number(priceUnits)) || Number(priceUnits) < 2) {
        throw Error("Keep the original positive Lookup price USD and whole Units per price together, or clear both.");
      }
      values.rate = Number(lookupPrice);
      lookupEvidence.priceUnits = Number(priceUnits);
    }
    if (values.rate === undefined) delete values.source;
    else {
      // Reject before comparing a copied lookup or recording its price
      // as previous USD evidence. Empty prices can still return usage.
      if (!price.usd(cells)) throw new Error("Confirm USD in every currency column or leave the price and additional tiers blank.");
      if (source === "missing") throw new Error("Use manual for a new price or leave USD per unit blank.");
      values.source = source === "sample" ? "sample" : "manual";
    }
    if ((quoteRef || quoteUntil) && (values.rate === undefined || values.source !== "manual" ||
        source === "lookup" || Object.keys(lookupEvidence).length)) {
      throw Error("Quote terms need a manual USD rate with no copied lookup details.");
    }
    if (bands && values.rate === undefined) throw Error("Include the first USD rate with additional tiers.");
    return { values, basis, source, inventorySource, parentService, checks, quoteRef, quoteUntil, bands: bands ? model.tierText(bands) : undefined, lookupEvidence, manualAt: values.source === "manual" ? manualAt : undefined };
  }

  function decisions(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Related decisions must be valid JSON. Keep the downloaded cell or leave it blank.");
    }
    if (!Array.isArray(parsed) || !parsed.length) {
      throw new Error("Related decisions need a nonempty array. Leave this cell blank to keep decisions or review related charges in the app.");
    }
    return parsed;
  }

  // Compare validated records by label. Sorting the sheet or reordering
  // decisions does not change the set of links and exclusions.
  function sameDecisions(current = [], returned = []) {
    if (current.length !== returned.length) return false;
    const byLabel = new Map(current.map(check => [check.label, check]));
    return returned.every(check => {
      const existing = byLabel.get(check.label);
      return existing && Object.keys(existing).length === Object.keys(check).length &&
        Object.keys(check).every(key => {
          if (key !== "links") return existing[key] === check[key];
          // Both records are validated and sorted by target ID. Compare
          // every stamp so a reordered sheet cannot replace a linked SKU.
          const links = existing.links;
          return links?.length === check.links.length && check.links.every(({link,target},i) =>
            links[i].link === link && links[i].target === target);
        });
    });
  }

  function replaceRate(row, rate, source, checkedAt, bands, quoteRef, quoteUntil) {
    row.rate = rate;
    row.source = source;
    if (rate !== null) delete row.confirmRate;
    delete row.previousRate;
    delete row.checkedAt;
    delete row.validUntil;
    delete row.matchedMeter;
    delete row.primaryRegion;
    delete row.priceUnits;
    delete row.bands;
    delete row.quoteRef;
    delete row.quoteUntil;
    if (quoteRef) row.quoteRef = quoteRef;
    if (quoteUntil) row.quoteUntil = quoteUntil;
    if (bands) row.bands = bands;
    if (checkedAt) row.checkedAt = checkedAt;
  }

  function holdForMeter(row, scopeOnly = false) {
    // A quote that was already expired can also change meters. Record
    // that change so a later renewal cannot inherit the old meter's tiers.
    if (!scopeOnly && row.previousRate?.source === "manual" && row.previousRate.bands) {
      return { ...row, previousRate: { ...row.previousRate, reason: "meter" } };
    }
    return model.holdPrice(row, "meter");
  }

  function review(currentRows, headerCells, records, now = Date.now()) {
    const mapping = columns(headerCells);
    const importer = globalThis.PlanImport || require("./plan-import.js");
    const price = importer.priceColumns(headerCells, mapping.find(([field]) => field === "rate")[1]);
    if (!records.length || records.length > 10000) throw new Error("Return between 1 and 10,000 input rows.");
    const current = new Map(currentRows.map(row => [row.id, model.validateRow(row)]));
    if (currentRows.length !== current.size) throw new Error("Duplicate row ID in the current plan.");
    const locations = new Map(), sampleInputs = new Set(), heldLookups = new Set(), heldQuotes = new Set();
    const heldSchedules = new Set();
    const updates = [], additions = [], unchanged = [], conflicts = [];
    const draft = { region: "", sku: "", unit: "", quantity: null, usage: null, included: 0, rate: null, source: "missing" };

    for (const { number, cells } of records) {
      try {
        const { values, basis, source, inventorySource, parentService, checks, bands, lookupEvidence, manualAt, quoteRef, quoteUntil } = answers(cells, mapping, price);
        const { id } = values;
        if (locations.has(id)) throw new Error(`Duplicate Planner row ID “${id}”, also on row ${locations.get(id)}. Each ID must be unique.`);
        locations.set(id, number);
        if (source === "sample") sampleInputs.add(id);
        const row = current.get(id);
        if (values.region && row?.region!==values.region) {
          values.region=(globalThis.PlanRegions || require("./plan-regions.js")).canonical(values.region);
        }
        if (row?.subscription && values.subscription?.toLowerCase() === row.subscription.toLowerCase()) {
          values.subscription = row.subscription;
        }
        // Validate proposed values together without pricing a different meter
        // at a withheld rate or attaching an old lookup date to a new price.
        let candidate = { ...(row || draft), ...values };
        if (row?.inventorySource && !inventorySource) throw Error("Keep the original FOCUS source columns with each Planner row ID.");
        if (inventorySource) {
          if (row && JSON.stringify(row.inventorySource)!==JSON.stringify(inventorySource)) {
            throw Error("Source details differ from the original row. Keep the source columns with their Planner row ID.");
          }
          candidate.inventorySource=inventorySource;
        }
        // A blank amount cannot reinterpret an existing answer. A new or
        // empty draft can still record how future usage will be measured.
        if (basis && (values.usage !== undefined || candidate.usage === null)) setBasis(candidate, basis);
        // Do not let a name edit or a blank cell remove overlap checks.
        if (!row && parentService) candidate.parentService = parentService;
        if (checks !== undefined) candidate.checks = decisions(checks);
        const meterChanges = row ? [...billing].filter(field => row[field] !== candidate[field]) : [];
        const priceChanges = meterChanges.filter(field => affectsPrice(field,row));
        // A copied lookup cannot become an active manual quote by clearing
        // its source cell, editing its meter or accepting all conflicts.
        const copiedLookup = values.rate !== undefined &&
          (source === "lookup" || Object.keys(lookupEvidence).length > 0 ||
            (!source && (row?.source === "lookup" || row?.previousRate?.source === "lookup")));
        if (copiedLookup) {
          if (quoteRef || quoteUntil) throw Error("Set Rate source to manual for a new quote.");
          if (row?.source !== "lookup" || row.rate !== values.rate || row.bands !== bands ||
              row.priceUnits !== lookupEvidence.priceUnits || priceChanges.length) heldLookups.add(id);
          replaceRate(candidate, null, "missing");
          candidate.previousRate = { rate: values.rate, source: "lookup", reason: "imported", ...(bands ? { bands } : {}), ...lookupEvidence };
          delete values.rate;
          delete values.source;
        } else if (values.rate !== undefined) {
          // A blank cell preserves terms, even if an older sheet comes
          // back after expiry. Clearing terms requires the row editor.
          const previous = row?.previousRate || row;
          const prior = values.source === "manual" && previous?.source === "manual" ? previous : undefined;
          // A pricing group is a local label. Moving a quote still needs
          // consent, but a blank tier cell keeps the complete schedule.
          const sameOffer = priceChanges.every(field => field === "scope") &&
            (!prior?.reason || prior.reason === "expired" || prior.reason === "unverified");
          const schedule = bands || (sameOffer ? prior?.bands : undefined);
          // An old starting price alone is not a flat rate for another
          // offer. Keep the original evidence on the row even if every
          // conflict is accepted or this sheet is returned a second time.
          if (!schedule && previous?.bands && (values.rate === 0 || values.rate === previous.rate)) {
            heldSchedules.add(id);
          }
          const reference = quoteRef || prior?.quoteRef, end = quoteUntil || prior?.quoteUntil;
          const changed = prior && (prior.rate !== values.rate || schedule !== prior.bands ||
            reference !== prior.quoteRef || end !== prior.quoteUntil);
          // Do not carry an old entry timestamp onto an edited quote.
          const stamp = changed && manualAt === prior.checkedAt ? undefined :
            manualAt || (!changed && sameOffer ? prior?.checkedAt : undefined);
          replaceRate(candidate, values.rate, values.source, stamp, schedule, reference, end);
        } else if (priceChanges.length) candidate = model.holdPrice(candidate, "meter");
        let incoming = model.validateRow(candidate);
        if (heldSchedules.has(id)) {
          delete values.rate;
          delete values.source;
        } else if (incoming.source === "manual" && values.rate !== undefined) {
          incoming = model.reviewPrices({rows:[incoming]},now).rows[0];
          if (incoming.previousRate) {
            heldQuotes.add(id);
            delete values.rate;
            delete values.source;
          }
        }
        if (row && checks !== undefined && !sameDecisions(row.checks, incoming.checks)) {
          throw new Error("Related decisions differ from the plan. Leave this cell blank to keep the current decisions and review related charges in the app.");
        }
        if (!row) {
          additions.push(incoming);
          continue;
        }
        let changed = false;
        const priorConflicts = conflicts.length;
        if (incoming.usage === null && basisOf(incoming) !== basisOf(row)) {
          setBasis(row, basisOf(incoming));
          changed = true;
        }
        // A number supplied for a different SKU, unit, region or service
        // may be wrong for the retained meter, even if it fills a blank.
        // A truly blank draft can receive a unit and new readings in one
        // pass. Existing readings in an unknown unit require confirmation.
        const confirmUnit = !row.unit && meterChanges.includes("unit") &&
          (row.usage !== null || row.included > 0);
        const confirmScope = meterChanges.includes("scope") && row.included > 0;
        // A FOCUS review label is a question, never a known billing service.
        const blank=field=>!row[field] || (field==="service" && row.inventorySource && row.service===focus.pending && !row.unit && row.usage===null && row.rate===null);
        const differentMeter = confirmScope || confirmUnit || priceChanges.includes("subscription") || meterChanges.some(field => !blank(field));
        // Blank billing fields can belong to a proposed change of meter.
        // Filling just the new SKU would attach it to the retained unit and
        // invalidate a good price even when every replacement was declined.
        const linkedMeter = differentMeter && (meterChanges.some(blank) ||
          meterChanges.length>1 && meterChanges.some(field=>field==="subscription" || field==="month"));
        const filledMeter = !differentMeter && priceChanges.length > 0;
        const resetUsage = meterChanges.includes("service") || meterChanges.includes("unit");
        const hadPrice = row.rate !== null;
        if ((copiedLookup || heldQuotes.has(id)) && !hadPrice && !row.previousRate && !differentMeter) {
          row.previousRate = incoming.previousRate;
          changed = true;
        }
        for (const field of Object.keys(values)) {
          if (field === "source" || field === "id") continue;
          const before = row[field], after = incoming[field];
          // A blank source or an unchanged lookup label is not a request
          // to relabel the same quote as manual. A new meter needs consent
          // even when the returned sheet repeats the original price.
          // Identical digits can imply a different bill when the basis changes.
          const reconfirm = (field === "usage" && (resetUsage || basisOf(row) !== basisOf(incoming))) ||
            (resetUsage && field === "included" && after > 0);
          if (before === after && !reconfirm) {
            const sameSource = !source || source === row.source || incoming.source === row.source;
            if (field !== "rate" || (!priceChanges.length && sameSource && incoming.bands === row.bands &&
                incoming.priceUnits === row.priceUnits && incoming.quoteRef === row.quoteRef && incoming.quoteUntil === row.quoteUntil)) continue;
          }
          const linkedField = linkedMeter && billing.has(field);
          const billingConflict = linkedField || (differentMeter && numbers.has(field));
          // Reimporting a sheet must not silently reinstate a held price.
          const pendingRate = field === "rate" && row.previousRate;
          const confirmation = confirmations[field];
          const pending = confirmation && row[confirmation];
          if (!billingConflict && !pendingRate && !pending &&
              (before == null || before === "" || (field==="service" && blank(field)))) {
            if (field === "rate") replaceRate(row, after, incoming.source, incoming.checkedAt, incoming.bands, incoming.quoteRef, incoming.quoteUntil);
            else if (field === "usage") replaceUsage(row, after, basisOf(incoming));
            else row[field] = after;
            changed = true;
          } else {
            const conflict = { id, name: row.name, field, before, after };
            if (billingConflict) conflict.billingConflict = true;
            if (linkedField) conflict.linkedMeter = true;
            if (pending) conflict[confirmation] = true;
            if (field === "usage") {
              conflict.beforeBasis = basisOf(row);
              conflict.afterBasis = basisOf(incoming);
            }
            if (field === "rate") {
              if (row.bands) conflict.beforeBands = row.bands;
              if (row.priceUnits) conflict.beforePriceUnits = row.priceUnits;
              if (incoming.bands) conflict.afterBands = incoming.bands;
              conflict.beforeSource = row.source;
              conflict.afterSource = incoming.source;
              if (incoming.checkedAt) conflict.checkedAt = incoming.checkedAt;
              const prior = row.previousRate || row;
              if (prior.quoteRef) conflict.beforeQuoteRef = prior.quoteRef;
              if (prior.quoteUntil) conflict.beforeQuoteUntil = prior.quoteUntil;
              if (incoming.quoteRef) conflict.quoteRef = incoming.quoteRef;
              if (incoming.quoteUntil) conflict.quoteUntil = incoming.quoteUntil;
              if (incoming.source === "sample") conflict.source = "sample";
            }
            conflicts.push(conflict);
          }
        }
        if (filledMeter && (hadPrice || row.previousRate?.bands)) current.set(id, holdForMeter(row));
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
    return { updates, additions, absent, conflicts, unchanged, rows, locations, sampleInputs, heldLookups, heldQuotes, heldSchedules };
  }

  function apply(preview, selected, now = Date.now()) {
    const byId = new Map(preview.rows.map(row => [row.id, { ...row }]));
    // Process meter choices first, independent of checkbox order.
    const choices = new Set(selected);
    const skipped = new Map(), changedMeters = new Set();
    for (const [index, { id, field, after }] of preview.conflicts.entries()) {
      if (!billing.has(field)) continue;
      if (choices.has(index)) {
        changedMeters.add(id);
        const original = byId.get(id);
        const row = affectsPrice(field,original) ? holdForMeter(original, field === "scope") : original;
        row[field] = after;
        if (field === "scope" && row.included) row.included = 0;
        if (field === "unit" || field === "service") {
          // Keep a declined reading from returning as an automatic fill on
          // the next import, including after saving and reopening the plan.
          if (row.usage !== null) row.confirmUsage = true;
          row.usage = null;
          row.included = 0;
        }
        byId.set(id, row);
      } else {
        if (!skipped.has(id)) skipped.set(id, []);
        skipped.get(id).push(headings[field]);
      }
    }
    // A blank field may have been deliberately left blank while accepting
    // a different meter. A repeat return now matches that meter, so retain
    // the need for consent only for the answers the user skipped.
    for (const [index, {id, field, billingConflict, linkedMeter}] of preview.conflicts.entries()) {
      if (!billingConflict || choices.has(index) || !changedMeters.has(id)) continue;
      if (linkedMeter) {
        throw new Error(`Row ${preview.locations.get(id)} (${id}). Select the matching ${skipped.get(id).join(", ")} or uncheck the other meter changes on this row.`);
      }
      const row = byId.get(id);
      if (confirmations[field] && row[field] === null && !(field === "rate" && row.previousRate)) {
        row[confirmations[field]] = true;
      }
    }
    for (const index of choices) {
      const { id, field, after, afterSource, checkedAt, afterBands, afterBasis, quoteRef, quoteUntil } = preview.conflicts[index];
      if (billing.has(field)) continue;
      if (numbers.has(field) && skipped.has(id)) {
        const label = field === "usage" ? "usage" : headings[field];
        throw new Error(`Row ${preview.locations.get(id)} (${id}). Select the matching ${skipped.get(id).join(", ")} or uncheck ${label}.`);
      }
      const row = byId.get(id);
      if (field === "rate") replaceRate(row, after, afterSource, checkedAt, afterBands, quoteRef, quoteUntil);
      else if (field === "usage") replaceUsage(row, after, afterBasis);
      else {
        row[field] = after;
        if (field === "quantity") delete row.confirmQuantity;
      }
    }
    // A mix of old and new answers can exceed the safe cost limits even
    // when both complete versions were individually valid.
    // A new deduction can invalidate a previously verified offer. Only
    // manual prices can enter directly from this sheet. The plan owner
    // checks the age of inherited retail lookups when committing the plan.
    const rows = [...byId.values()].map(row => {
      if (row.source === "manual") return model.reviewPrices({rows:[row]},now).rows[0];
      if (row.source === "lookup" && row.included) {
        const retail = globalThis.PlanRetail || require("./plan-retail.js");
        try { retail.checkScope(row); }
        catch { return model.holdPrice(row,"unverified"); }
      }
      return row;
    });
    model.calculate({ name: "Import", budget: null, rows });
    return rows;
  }

  globalThis.PlanAnswers = Object.freeze({ recognizes, review, apply });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanAnswers;
})();
