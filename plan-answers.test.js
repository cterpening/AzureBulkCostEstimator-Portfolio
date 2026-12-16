"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const files = require("./docs/plan-files.js");
const importer = require("./docs/plan-import.js");
const { recognizes, review, apply } = require("./docs/plan-answers.js");

const vm = {
  id: "-A1", name: 'Web, "east"', service: "Virtual Machines", region: "eastus", sku: "Demo",
  unit: "hour", quantity: 4, usage: 0, included: 0, rate: 0.125, source: "lookup"
};
const inventory = (rows, rates = false) => files.inventory({ name: "Test", budget: null, rows }, rates);
const { headers, records: [original] } = inventory([vm], true);
const record = (cells, number = 6) => ({ number, cells });
const dated = { ...vm, sku: "Standard_D2s_v5", checkedAt: "2026-04-15T00:00:00.000Z", validUntil: "2026-04-16T00:00:00.000Z" };
function choose(preview, ...fields) {
  return new Set(fields.map(field => {
    const index = preview.conflicts.findIndex(c => c.field === field);
    assert.notEqual(index, -1, "Expected a conflict for " + field);
    return index;
  }));
}

test("reorder five exported CSV rows, fill one blank and import twice without duplicating either VM", () => {
  const { rows } = importer.roughList("4 VMs\n4 managed disks\nSQL\nBlob Storage\n1 VM");
  rows[2] = importer.resolveMatch(rows[2], "SQL Database");
  const { records } = inventory(rows);
  records[2][4] = 2;
  const [header, ...rest] = importer.csv(files.csvTable(headers, records.reverse()));
  assert.ok(recognizes(header.cells));
  const preview = review(rows, header.cells, rest);
  const updated = { ...rows[2], quantity: 2 };
  assert.deepEqual(preview.updates, [updated]);
  assert.equal(preview.unchanged.length, 4);
  assert.equal(rows[2].quantity, null);
  const merged = apply(preview);
  assert.deepEqual(merged, rows.map((row, i) => i === 2 ? updated : row));
  const again = review(merged, header.cells, rest);
  assert.equal(again.unchanged.length, 5);
  for (const key of ["updates", "additions", "absent", "conflicts"]) assert.deepEqual(again[key], []);
  assert.deepEqual(apply(again), merged);
});

test("keep escaped IDs, custom labels, omitted and included prices and sample markers intact", () => {
  const rows = [vm, { ...vm, id: "other", service: "VM", source: "manual", rate: 0.000001 },
    { ...vm, id: "sample", service: "Unknown plan", source: "sample" }];
  for (const rates of [false, true]) {
    const { records } = inventory(rows, rates);
    const [header, ...data] = importer.csv(files.csvTable(headers, records));
    assert.equal(data[0].cells.at(-1), "'-A1");
    const preview = review(rows, header.cells, data);
    assert.deepEqual(preview.unchanged, rows);
    assert.deepEqual(preview.sampleInputs, new Set(["sample"]));
    const added = review([], header.cells, data);
    assert.deepEqual(added.sampleInputs, new Set(["sample"]));
    assert.equal(added.additions.at(-1).rate, null);
    assert.deepEqual(apply(preview), rows);
  }
});

test("allow an Excel margin and reordered headings, retain absent rows and append explicit IDs", () => {
  const reorder = cells => ["", ...cells.slice().reverse()];
  const headings = reorder(headers);
  assert.ok(recognizes(headings));
  assert.equal(recognizes(["Resource name", "Charge ID", "ID"]), false);
  const absent = { ...vm, id: "absent" };
  const added = { ...vm, id: "001", service: "Custom label", quantity: null, usage: null, rate: null, source: "missing" };
  const { records } = inventory([added]);
  const returned = [record(reorder(records[0])), record(["", vm.id], 7)];
  const preview = review([vm, absent], headings, returned);
  assert.deepEqual(preview.absent, [absent]);
  assert.deepEqual(preview.locations, new Map([[added.id, 6], [vm.id, 7]]));
  assert.deepEqual(preview.additions, [added]);
  assert.deepEqual(preview.unchanged, [vm]);
  assert.deepEqual(apply(preview), [vm, absent, added]);
  assert.equal(review(apply(preview), headings, returned).additions.length, 0);
});

test("blank cells preserve answers, zero fills blanks and conflicts require field-level choices", () => {
  const draft = { ...vm, sku: "", usage: null, rate: null, source: "missing" };
  const cells = ["New name", "", " ", "Size", null, "", "0", "1", "0", "manual", vm.id];
  const preview = review([draft], headers, [record(cells)]);
  const filled = { ...draft, sku: "Size", usage: 0, rate: 0, source: "manual" };
  assert.deepEqual(preview.updates, [filled]);
  assert.deepEqual(preview.conflicts, [
    { id: vm.id, name: vm.name, field: "name", before: vm.name, after: "New name" },
    { id: vm.id, name: vm.name, field: "included", before: 0, after: 1 }
  ]);
  assert.deepEqual(apply(preview, new Set([1])), [{ ...filled, included: 1 }]);
  assert.deepEqual(apply(preview), [filled]);
  assert.equal(draft.usage, null);
});

test("name and usage edits preserve a dated lookup but replacement prices lose its provenance", () => {
  const [cells] = inventory([dated], true).records;
  cells[0] = "New label";
  cells[6] = 176;
  for (const source of ["lookup", ""]) {
    cells[9] = source;
    const preview = review([dated], headers, [record(cells)]);
    assert.deepEqual(preview.conflicts.map(c => c.field), ["name", "usage"]);
    assert.deepEqual(apply(preview, choose(preview, "usage", "name")), [{ ...dated, name: "New label", usage: 176 }]);
  }
  cells[8] = 0;
  // A copied lookup price has no manual replacement option. An actual
  // replacement must be identified as a new manual or sample rate.
  cells[9] = "lookup";
  const copied = review([dated], headers, [record(cells)]);
  assert.deepEqual(copied.heldLookups, new Set([dated.id]));
  assert.equal(apply(copied, copied.conflicts.keys())[0].rate, dated.rate);
  for (const source of ["manual", "sample"]) {
    cells[9] = source;
    const preview = review([dated], headers, [record(cells)]);
    assert.deepEqual(apply(preview, choose(preview, "rate")),
      [{ ...vm, sku: dated.sku, rate: 0, source: source === "sample" ? "sample" : "manual" }]);
    assert.deepEqual(preview.rows, [dated]);
  }
  const imported=apply(review([], headers, [record(original)]))[0];
  assert.equal(imported.source,"missing");
  assert.deepEqual(imported.previousRate,{rate:vm.rate,source:"lookup",reason:"imported"});
});

test("partial meter choices withhold the old lookup and block numbers from the other meter", () => {
  const cells = ["Other", "Custom", "westus", "Other", 1, "GB", 1, 2, 0, "manual", vm.id];
  const preview = review([dated], headers, [record(cells, 17)]);
  const meter = ["service", "region", "sku", "unit"];
  const held = { ...vm, sku: dated.sku, rate: null, source: "missing",
    previousRate: { rate: vm.rate, source: "lookup", reason: "meter", checkedAt: dated.checkedAt, validUntil: dated.validUntil } };
  for (const field of meter) {
    const { after } = preview.conflicts.find(c => c.field === field);
    const usage = field === "unit" || field === "service" ? null : vm.usage;
    const confirmation = usage === null ? { confirmUsage: true } : {};
    assert.deepEqual(apply(preview, choose(preview, field)), [{ ...held, [field]: after, usage, ...confirmation }]);
  }
  for (const field of ["quantity", "usage", "included", "rate"]) {
    assert.throws(() => apply(preview, choose(preview, field, "service", "region", "sku")),
      /Row 17.*Select.*Billing unit.*uncheck/);
    assert.throws(() => apply(preview, choose(preview, "unit", field)),
      /Row 17.*Service.*Region.*SKU/);
  }
  assert.deepEqual(apply(preview, choose(preview, "rate", ...meter)),
    [{ ...vm, service: "Custom", region: "westus", sku: "Other", unit: "GB", usage: null, confirmUsage: true,
      rate: 0, source: "manual" }]);
  assert.deepEqual(preview.rows, [dated]);
});

test("meter changes with a blank price hold zero and fictional rates without inventing price history", () => {
  for (const source of ["manual", "sample", "missing"]) {
    const row = { ...vm, region: "", source, rate: source === "missing" ? null : 0 };
    const preview = review([row], headers, [record(inventory([vm]).records[0])]);
    const expected = { ...vm, rate: null, source: "missing" };
    if (row.rate !== null) expected.previousRate = { rate: 0, source, reason: "meter" };
    assert.deepEqual(preview.updates, [expected]);
    assert.deepEqual(apply(preview), [expected]);
    const again = review([expected], headers, [record(inventory([vm]).records[0])]);
    assert.deepEqual(again.unchanged, [expected]);
  }
});

test("an explicitly manual price needs confirmation after a SKU edit, including on reimport", () => {
  const [cells] = inventory([dated], true).records;
  cells[3] = "Standard_D16s_v5";
  cells[9] = "manual";
  const preview = review([dated], headers, [record(cells)]);
  assert.throws(() => apply(preview, choose(preview, "rate")), /Select.*SKU.*uncheck USD per unit/);
  const held = apply(preview, choose(preview, "sku"));
  assert.equal(held[0].rate, null);
  assert.equal(held[0].previousRate.rate, dated.rate);
  const again = review(held, headers, [record(cells)]);
  assert.deepEqual(apply(again), held);
  const confirmed = [{ ...vm, sku: cells[3], source: "manual" }];
  assert.deepEqual(apply(again, choose(again, "rate")), confirmed);
  assert.deepEqual(apply(preview, choose(preview, "rate", "sku")), confirmed);
  assert.deepEqual(review(confirmed, headers, [record(cells)]).unchanged, confirmed);
});

test("filling a blank SKU preserves the earlier price for review even when the sheet repeats it", () => {
  const row = { ...vm, sku: "", rate: 0, source: "manual", checkedAt: dated.checkedAt };
  const file = inventory([{ ...row, sku: "New size" }], true);
  const [header, ...records] = importer.csv(files.csvTable(file.headers, file.records));
  const preview = review([row], header.cells, records);
  const held = { ...vm, sku: "New size", rate: null, source: "missing",
    previousRate: { rate: 0, source: "manual", reason: "meter", checkedAt: dated.checkedAt } };
  assert.deepEqual(preview.updates, [held]);
  assert.deepEqual(apply(preview), [held]);
  assert.deepEqual(apply(preview, preview.conflicts.keys()), [{ ...row, sku: "New size" }]);
});

test("declining a changed unit preserves a blank SKU and the original manual quote", () => {
  const before = {
    ...vm, service: "Azure Local", region: "Global", unit: "physical core-month", sku: "",
    usage: 1, rate: 12, source: "manual", checkedAt: dated.checkedAt, quoteRef: "Example monthly quote"
  };
  const daily = {
    ...before, unit: "physical core-day", sku: "L1 Standard after trial",
    usage: 30, rate: 0.4, quoteRef: "Example daily quote", checkedAt: "2026-04-16T00:00:00Z"
  };
  const input = inventory([daily], true);
  const [header, ...data] = importer.csv(files.csvTable(input.headers, input.records));
  const preview = review([before], header.cells, data);
  assert.deepEqual(preview.updates, []);
  assert.deepEqual(preview.conflicts.map(c => c.field), ["sku", "unit", "usage", "rate"]);
  assert.deepEqual(apply(preview), [before]);
  assert.throws(() => apply(preview, choose(preview, "sku")), /Select the matching Billing unit/);
  assert.throws(() => apply(preview, choose(preview, "unit")), /Select the matching SKU/);
  const [held] = apply(preview, choose(preview, "sku", "unit"));
  assert.equal(held.unit, daily.unit);
  assert.equal(held.sku, daily.sku);
  assert.equal(held.usage, null);
  assert.equal(held.rate, null);
  assert.equal(held.previousRate.quoteRef, before.quoteRef);
  assert.deepEqual(apply(preview, preview.conflicts.keys()), [daily]);
  assert.deepEqual(preview.rows, [before]);
});

test("blank billing details wait for the proposed meter without blocking unrelated returned rows", () => {
  const original = { ...dated, region: "" };
  const next = {
    ...vm, region: "westus", sku: "Standard_D16s_v5", scope: "Compute",
    meterId: "00000000-0000-4000-8000-123456789abc", rate: null, source: "missing"
  };
  const other = { ...vm, id: "another", rate: null, source: "missing", usage: null };
  const updated = { ...other, usage: 10 };
  const input = inventory([updated, next]);
  const preview = review([original, other], input.headers, input.records.map((r, i) => record(r, 6+i)));
  assert.deepEqual(preview.updates, [updated]);
  assert.deepEqual(apply(preview), [original, updated]);
  assert.deepEqual(preview.conflicts.map(c => c.field), ["region", "sku", "meterId", "scope"]);
  assert.throws(() => apply(preview, choose(preview, "scope", "meterId")), /Row 7.*Region, SKU/);
  const [changed] = apply(preview, preview.conflicts.keys());
  for (const field of ["region", "sku", "meterId", "scope"]) assert.equal(changed[field], next[field]);
  assert.equal(changed.rate, null);
  assert.equal(changed.previousRate.checkedAt, original.checkedAt);
});

test("10,000 reversed CSV rows keep declined amounts tied to their own IDs after a meter change", () => {
  const model = require("./docs/plan-model.js");
  const rows = Array.from({length:10000}, (_, i) => ({
    ...vm, id:"local-"+i, service:"Azure Local", region:"Global", sku:"", unit:"physical core-month",
    usage:null, quantity:null, rate:null, source:"missing"
  }));
  const daily = rows.map((row, i) => ({
    ...row, unit:"physical core-day", sku:"L1 Standard after trial",
    quantity:1+i%7, usage:30, rate:0.4, source:"manual"
  }));
  const sheet = inventory(daily, true);
  const [head, ...data] = importer.csv(files.csvTable(sheet.headers, sheet.records.reverse()));
  const first = review(rows, head.cells, data);
  assert.equal(first.conflicts.length, 50000);
  const meters = first.conflicts.flatMap((c, i) => c.linkedMeter ? [i] : []);
  const saved = files.save({name:"Core inventory", budget:null, rows:apply(first, meters)});
  const pending = files.open(saved).project;
  assert.equal(model.calculate(pending).total, null);
  const repeated = review(pending.rows, head.cells, data);
  assert.equal(repeated.conflicts.length, 30000);
  assert.equal(repeated.updates.length, 0);
  const approved = apply(repeated, repeated.conflicts.keys());
  assert.deepEqual(approved, daily);
  assert.equal(model.calculate({...pending, rows:approved}).total,
    daily.reduce((total, row) => total+row.quantity*1200, 0));
});

test("a name edit preserves an expired quote for review, and accepting a new price clears it", () => {
  const row = { ...vm, rate: null, source: "missing",
    previousRate: { rate: vm.rate, source: "lookup", reason: "expired", checkedAt: dated.checkedAt } };
  const cells = original.slice();
  cells[0] = "Renamed";
  cells[8] = 0.25;
  cells[9] = "manual";
  const preview = review([row], headers, [record(cells)]);
  assert.deepEqual(apply(preview, choose(preview, "name")), [{ ...row, name: "Renamed" }]);
  assert.deepEqual(apply(preview, choose(preview, "rate")), [{ ...vm, rate: 0.25, source: "manual" }]);
});

test("same-price source changes require review, and blank prices leave source untouched", () => {
  for (const [beforeSource, afterSource] of [["sample", "manual"], ["manual", "sample"], ["lookup", "manual"]]) {
    const row = { ...vm, source: beforeSource };
    const cells = original.slice();
    cells[9] = afterSource;
    const preview = review([row], headers, [record(cells)]);
    assert.equal(preview.conflicts.length, 1);
    assert.equal(preview.conflicts[0].beforeSource, beforeSource);
    assert.equal(preview.conflicts[0].afterSource, afterSource);
    assert.deepEqual(apply(preview), [row]);
    const approved = apply(preview, choose(preview, "rate"));
    assert.deepEqual(approved, [{ ...row, source: afterSource }]);
    assert.equal(inventory(approved, true).records[0][8], afterSource === "sample" ? null : vm.rate);
    cells[8] = "";
    assert.deepEqual(review([row], headers, [record(cells)]).unchanged, [row]);
  }
});

test("a conflicting SKU holds new prices and other numeric answers for explicit review", () => {
  const draft = { ...vm, quantity: null, usage: null, rate: null, source: "missing" };
  const returned = { ...vm, sku: "Other size", included: 10, source: "manual" };
  const preview = review([draft], headers, [record(inventory([returned], true).records[0])]);
  assert.deepEqual(preview.updates, []);
  assert.deepEqual(apply(preview), [draft]);
  assert.deepEqual(preview.conflicts.filter(c => c.billingConflict).map(c => c.field),
    ["quantity", "usage", "included", "rate"]);
  assert.deepEqual(apply(preview, new Set(preview.conflicts.keys())), [returned]);
});

test("reject duplicate and missing IDs or headings and malformed answers before applying", () => {
  const one = [record(original)];
  assert.ok(recognizes(headers.slice(0, -1).reverse()));
  assert.ok(recognizes(["Other", " Planner row ID "]));
  assert.equal(recognizes(headers.slice(0, -2)), false);
  assert.throws(() => review([], headers.slice(0, -1), one), /Missing column.*Planner row ID/);
  assert.throws(() => review([], [...headers, "sku"], one), /Duplicate column.*SKU/);
  assert.throws(() => review([vm], headers, [one[0], record(original, 12)]), /Row 12.*Duplicate.*ID.*row 6/);
  for (const [column, value, problem] of [
    [10, "", /Missing Planner row ID/], [10, "bad id", /ID/], [0, "=formula", /formula/],
    [1, "＋bad", /formula/], [2, "#ERROR", /spreadsheet error/], [3, "a\nb", /control/],
    [4, "0", /Quantity/], [4, "1.5", /Quantity/], [6, "1e3", /Usage/], [6, "0.0000001", /Usage/],
    [7, "-1", /Included/], [8, "=1", /USD per unit/], [8, "1000001", /Previous price/], [9, "other", /Rate source/]
  ]) {
    const cells = original.slice();
    cells[column] = value;
    assert.throws(() => review([vm], headers, [record(cells, 49)]),
      error => error.message.startsWith("Row 49.") && problem.test(error.message));
  }
});

test('shared rates return to their original plan and stay on hold in a detached spreadsheet',()=>{
  const original={...dated,rate:1e-9,matchedMeter:'00000000-0000-4000-8000-123456789abc'};
  const shared=inventory([original],true);
  const records=shared.records.map(cells=>record(cells));
  const detached=apply(review([],shared.headers,records));
  assert.equal(detached[0].rate,null);
  assert.deepEqual(detached[0].previousRate,{rate:1e-9,source:'lookup',reason:'imported',
    checkedAt:original.checkedAt,validUntil:original.validUntil,matchedMeter:original.matchedMeter});
  const same=review(detached,shared.headers,records);
  assert.equal(same.unchanged.length,1);
  assert.equal(same.conflicts.length,0);
  const held=apply(same);
  assert.deepEqual(held,detached);
  const active=review([original],shared.headers,records);
  assert.deepEqual(apply(active),[original]);
  const hidden=inventory([original],false);
  assert.ok(!hidden.headers.includes('Matched meter ID'));
  assert.ok(!JSON.stringify(hidden).includes(original.matchedMeter));
  assert.ok(!JSON.stringify(hidden).includes(original.checkedAt));
});

test("detached worksheet evidence cannot become a manual quote by changing or erasing Rate source", () => {
  const original = { ...dated, usage: 100, rate: 1, matchedMeter: "00000000-0000-4000-8000-123456789abc" };
  for (const supplied of ["", "manual", "lookup"]) {
    const file = inventory([original], true);
    file.records[0][9] = supplied;
    const [header, ...records] = importer.csv(files.csvTable(file.headers, file.records));
    const preview = review([], header.cells, records);
    assert.deepEqual(preview.heldLookups, new Set([original.id]));
    const detached = apply(preview, preview.conflicts.keys());
    assert.equal(detached[0].rate, null);
    assert.equal(detached[0].previousRate.matchedMeter, original.matchedMeter);
    assert.equal(detached[0].previousRate.checkedAt, original.checkedAt);
    assert.equal(detached[0].previousRate.validUntil, original.validUntil);
    assert.equal(detached[0].previousRate.rate, 1);
    const again = review(detached, header.cells, records);
    assert.deepEqual(apply(again, again.conflicts.keys()), detached);
    const active = review([original], header.cells, records);
    assert.equal(active.heldLookups.size, 0);
    assert.deepEqual(apply(active, active.conflicts.keys()), [original]);
  }
});

test("an expired or changed lookup never appears as an activatable replacement, even on repeat import", () => {
  const model = require("./docs/plan-model.js");
  const row = { ...dated, rate: 1, usage: 100, quantity: 1 };
  const expired = model.holdPrice(row, "expired");
  const file = inventory([row], true);
  const [cells] = file.records;
  let result = review([expired], file.headers, [record(cells)]);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(apply(result, result.conflicts.keys()), [expired]);
  cells[3] = "Standard_D8s_v5";
  result = review([row], file.headers, [record(cells)]);
  assert.deepEqual(result.conflicts.map(c => c.field), ["sku"]);
  const changed = apply(result, result.conflicts.keys());
  assert.equal(changed[0].rate, null);
  assert.equal(changed[0].previousRate.reason, "meter");
  assert.equal(model.calculate({ name: "Change", budget: null, rows: changed }).total, null);
  const again = review(changed, file.headers, [record(cells)]);
  assert.equal(again.conflicts.length, 0);
  assert.deepEqual(apply(again, again.conflicts.keys()), changed);
});

test("service and unit changes cannot reuse prior consumption or allowances without confirmation", () => {
  const row = { ...vm, service: "Custom", unit: "GB", usage: 1024, included: 100, rate: 1, source: "manual" };
  for (const [field, after] of [["service", "Different product"], ["unit", "TB"]]) {
    const updated = { ...row, [field]: after };
    const [cells] = inventory([updated], true).records;
    const preview = review([row], headers, [record(cells)]);
    assert.deepEqual(preview.conflicts.map(c => c.field), [field, "usage", "included", "rate"]);
    assert.deepEqual(apply(preview), [row]);
    for (const number of ["usage", "included", "rate"]) {
      assert.throws(() => apply(preview, choose(preview, number)), /Select the matching/);
    }
    const [cleared] = apply(preview, choose(preview, field));
    assert.equal(cleared.usage, null);
    assert.equal(cleared.included, 0);
    assert.equal(cleared.rate, null);
    assert.equal(cleared.confirmUsage, true);
    const [partial] = apply(preview, choose(preview, "rate", field));
    assert.equal(partial.rate, 1);
    assert.equal(partial.usage, null);
    assert.equal(partial.included, 0);
    assert.equal(partial.confirmUsage, true);
    assert.deepEqual(apply(preview, choose(preview, "rate", "included", "usage", field)), [updated]);
    cells[6] = "";
    cells[7] = "";
    cells[8] = "";
    const blank = review([row], headers, [record(cells)]);
    assert.deepEqual(apply(blank, choose(blank, field)), [cleared]);
    assert.deepEqual(preview.rows, [row]);
  }
});

test("a rejected usage remains pending through save, reopen and repeat imports until explicitly accepted", () => {
  const old = { ...vm, service: "Custom", unit: "GB", usage: 1024, included: 100, rate: 1, source: "manual" };
  const changed = { ...old, unit: "TB", rate: 2 };
  const file = inventory([changed], true);
  const [header, ...records] = importer.csv(files.csvTable(file.headers, file.records));
  const preview = review([old], header.cells, records);
  const partial = apply(preview, choose(preview, "unit", "rate"));
  const reopened = files.open(files.save({ name: "Pending usage", budget: null, rows: partial })).project;
  assert.equal(reopened.rows[0].confirmUsage, true);
  const repeat = review(reopened.rows, header.cells, records);
  assert.deepEqual(repeat.conflicts.map(c => c.field), ["usage", "included"]);
  assert.equal(repeat.conflicts[0].confirmUsage, true);
  assert.deepEqual(apply(repeat), partial);
  const accepted = apply(repeat, choose(repeat, "included", "usage"));
  assert.deepEqual(accepted, [changed]);
  assert.equal(Object.hasOwn(accepted[0], "confirmUsage"), false);
  assert.deepEqual(review(accepted, header.cells, records).unchanged, accepted);
});

test("missing units protect previous readings but a fresh empty draft accepts new usage immediately", () => {
  const draft = { ...vm, unit: "", usage: null, rate: null, source: "missing" };
  const priced = { ...draft, unit: "GB", usage: 1024, rate: 1, source: "manual" };
  const [cells] = inventory([priced], true).records;
  const fresh = review([draft], headers, [record(cells)]);
  assert.equal(fresh.conflicts.length, 0);
  assert.deepEqual(apply(fresh), [priced]);
  for (const readings of [{ usage: 1024 }, { usage: 0 }, { included: 12 }]) {
    const prior = { ...draft, ...readings };
    const preview = review([prior], headers, [record(cells)]);
    assert.deepEqual(apply(preview), [prior]);
    assert.throws(() => apply(preview, choose(preview, "rate")), /Billing unit/);
    const [cleared] = apply(preview, choose(preview, "unit"));
    assert.equal(cleared.usage, null);
    assert.equal(cleared.included, 0);
    assert.equal(cleared.rate, null);
    assert.deepEqual(apply(preview, preview.conflicts.keys()), [priced]);
  }
});

test("manual entry dates survive explicit quotes without assigning a new date to an unchanged plan", () => {
  const earlier = "2026-01-01T00:00:00Z";
  const previous = { ...vm, source: "manual", checkedAt: earlier };
  const newer = { ...previous, checkedAt: dated.checkedAt };
  const headings = [...headers, "Manual entry UTC"];
  const cells = [...original, dated.checkedAt];
  cells[9] = "manual";
  const view = rows => review(rows, headings, [record(cells)]);
  assert.deepEqual(apply(view([])), [newer]);
  assert.deepEqual(apply(view([previous])), [previous]);
  assert.deepEqual(apply(view([{ ...vm, rate: null, source: "missing" }])), [newer]);
  cells[8] = 0;
  const changed = view([previous]);
  assert.deepEqual(apply(changed, choose(changed, "rate")), [{ ...newer, rate: 0 }]);
  cells[9] = "";
  assert.deepEqual(apply(view([])), [{ ...newer, rate: 0 }]);
  cells[9] = "manual";
  cells[11] = "not a date";
  assert.throws(() => view([]), /UTC/);
  cells[8] = "";
  assert.equal(apply(view([]))[0].checkedAt, undefined);
  assert.deepEqual(apply(view([previous])), [previous]);
});

test("validate the cost of a mixed selection and enforce the combined plan limit", () => {
  const costly = { ...vm, quantity: 1, usage: 1, rate: 1_000_000, source: "manual" };
  const alternative = { ...costly, usage: 1_000_000_000, rate: 0 };
  const preview = review([costly], headers, [record(inventory([alternative], true).records[0])]);
  assert.throws(() => apply(preview, new Set([0])), /safe range/);
  assert.equal(apply(preview, new Set([0, 1]))[0].rate, 0);

  const rows = Array.from({ length: 10000 }, (_, i) => ({ ...vm, id: String(i) }));
  const records = inventory(rows).records.reverse().map((cells, i) => record(cells, i + 6));
  assert.equal(review(rows, headers, records).unchanged.length, 10000);
  assert.throws(() => review(rows, headers, [record(original)]), /10,000/);
});
