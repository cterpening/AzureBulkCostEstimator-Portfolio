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
  for (const source of ["lookup", "manual", "sample"]) {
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
  const cells = ["Other", "Custom", "westus", "Other", 1, "GB", 1, 2, 0, "lookup", vm.id];
  const preview = review([dated], headers, [record(cells, 17)]);
  const meter = ["service", "region", "sku", "unit"];
  const held = { ...vm, sku: dated.sku, rate: null, source: "missing",
    previousRate: { rate: vm.rate, source: "lookup", reason: "meter", checkedAt: dated.checkedAt, validUntil: dated.validUntil } };
  for (const field of meter) {
    const { after } = preview.conflicts.find(c => c.field === field);
    assert.deepEqual(apply(preview, choose(preview, field)), [{ ...held, [field]: after }]);
  }
  for (const field of ["quantity", "usage", "included", "rate"]) {
    assert.throws(() => apply(preview, choose(preview, field, "service", "region", "sku")),
      /Row 17.*Select.*Billing unit.*uncheck/);
    assert.throws(() => apply(preview, choose(preview, "unit", field)),
      /Row 17.*Service.*Region.*SKU/);
  }
  assert.deepEqual(apply(preview, choose(preview, "rate", ...meter)),
    [{ ...vm, service: "Custom", region: "westus", sku: "Other", unit: "GB", rate: 0, source: "manual" }]);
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

test("an identical returned price needs confirmation after a SKU edit, including on reimport", () => {
  const [cells] = inventory([dated], true).records;
  cells[3] = "Standard_D16s_v5";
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
  assert.deepEqual(apply(preview, preview.conflicts.keys()), [{ ...vm, sku: "New size", rate: 0, source: "manual" }]);
});

test("a name edit preserves an expired quote for review, and accepting a new price clears it", () => {
  const row = { ...vm, rate: null, source: "missing",
    previousRate: { rate: vm.rate, source: "lookup", reason: "expired", checkedAt: dated.checkedAt } };
  const cells = original.slice();
  cells[0] = "Renamed";
  cells[8] = 0.25;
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
    [7, "-1", /Included/], [8, "=1", /USD per unit/], [8, "1000001", /Rate/], [9, "other", /Rate source/]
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

test("validate the cost of a mixed selection and enforce the combined plan limit", () => {
  const costly = { ...vm, quantity: 1, usage: 1, rate: 1_000_000 };
  const alternative = { ...costly, usage: 1_000_000_000, rate: 0 };
  const preview = review([costly], headers, [record(inventory([alternative], true).records[0])]);
  assert.throws(() => apply(preview, new Set([0])), /safe range/);
  assert.equal(apply(preview, new Set([0, 1]))[0].rate, 0);

  const rows = Array.from({ length: 10000 }, (_, i) => ({ ...vm, id: String(i) }));
  const records = inventory(rows).records.reverse().map((cells, i) => record(cells, i + 6));
  assert.equal(review(rows, headers, records).unchanged.length, 10000);
  assert.throws(() => review(rows, headers, [record(original)]), /10,000/);
});
