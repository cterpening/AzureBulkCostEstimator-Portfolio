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
  const cells = ["New name", "", " ", "Size", null, "", "0", "1", "0", "lookup", vm.id];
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

test("only unchanged pricing details preserve a lookup, and fictional prices stay marked", () => {
  const changed = ["Other", "Custom", "westus", "Other", 1, "GB", 1, 0, 0, "lookup", vm.id];
  const preview = review([vm], headers, [record(changed)]);
  assert.deepEqual(preview.unchanged, []);
  for (const [index, { field }] of preview.conflicts.entries()) {
    const [result] = apply(preview, new Set([index]));
    assert.equal(result.source, ["name", "quantity", "usage"].includes(field) ? "lookup" : "manual");
    assert.equal(result.rate, field === "rate" ? 0 : vm.rate);
  }
  assert.deepEqual(preview.rows, [vm]);
  const blank = { ...vm, region: "" };
  const filled = review([blank], headers, [record(inventory([vm]).records[0])]);
  assert.deepEqual(apply(filled), [{ ...vm, source: "manual" }]);
  assert.equal(apply(review([], headers, [record(original)]))[0].source, "manual");
  changed[9] = "sample";
  const sample = review([vm], headers, [record(changed)]);
  assert.equal(apply(sample, new Set([sample.conflicts.length - 1]))[0].source, "sample");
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
