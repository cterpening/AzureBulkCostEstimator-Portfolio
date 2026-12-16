"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { profiles } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");
const { calculate } = require("./docs/plan-model.js");
const { csv, roughList } = require("./docs/plan-import.js");
const { save, open, inventory, csvTable } = require("./docs/plan-files.js");
const { recognizes, review, apply } = require("./docs/plan-answers.js");

// Synthetic manual rates exercise the shared per-unit formula. Each guide
// contributes its starting unit and first usage example.
const names = Object.keys(profiles);
const { rows: drafts } = roughList(names.map(name => `3 ${name}`).join("\n"));
const cases = names.map((service, i) => {
  const base = guides[service].options[0].value * 1000;
  assert.ok(Number.isSafeInteger(base), service);
  const rateCents = 25 + i;
  const row = {
    ...drafts[i], sku: profiles[service].sku, region: "eastus",
    usage: (base + 125) / 1000, included: 0.125, rate: rateCents / 100, source: "manual"
  };
  // Count thousandths independently. Three extra eighths less one included
  // eighth leave a quarter unit. Round the whole charge once to integer cents.
  const gross = (3 * base + 375) / 1000;
  const billed = (3 * base + 250) / 1000;
  const cost = Math.round((3 * base + 250) * rateCents / 1000);
  return { service, row, rateCents, gross, billed, cost };
});
const project = { name: "Synthetic catalog", budget: null, rows: cases.map(c => c.row) };
const monthly = cases.reduce((sum, c) => sum + c.cost, 0);

test("each named guide withholds draft totals and prices a fractional charge in its own unit", () => {
  assert.ok(names.length >= 135);
  assert.equal(drafts.length, names.length);
  for (const [i, { service, row, gross, billed, cost }] of cases.entries()) {
    const draft = calculate({ ...project, rows: [drafts[i]] });
    assert.equal(row.service, service);
    assert.equal(row.unit, profiles[service].unit, service);
    assert.equal(draft.missing, 1, service);
    assert.equal(draft.rows[0].cost, null, service);
    assert.equal(draft.total, null, service);
    assert.equal(draft.annual, null, service);

    const priced = calculate({ ...project, rows: [row] });
    assert.deepEqual(priced.rows[0], { ...row, gross, billed, cost }, service);
    assert.equal(priced.total, cost, service);
    assert.equal(priced.annual, cost * 12, service);
  }
});

function checkCatalog(rows) {
  const result = calculate({ ...project, rows });
  const byId = new Map(result.rows.map(row => [row.id, row]));
  assert.equal(byId.size, cases.length);
  for (const { service, row, gross, billed, cost } of cases) {
    assert.deepEqual(byId.get(row.id), { ...row, gross, billed, cost }, service);
  }
  assert.equal(result.known, monthly);
  assert.equal(result.total, monthly);
  assert.equal(result.annual, monthly * 12);
}

test("save and reopen all priced guides with the original draft as a baseline", () => {
  const baseline = { ...project, rows: drafts };
  const restored = open(save(project, baseline));
  assert.deepEqual(restored.baseline, baseline);
  assert.deepEqual(restored.project, project);
  checkCatalog(restored.project.rows);
});

function returnedSheet(edit = () => {}) {
  const { headers, records } = inventory(project, true);
  records.reverse();
  edit(headers, records);
  const [header, ...data] = csv(csvTable(headers, records));
  assert.ok(recognizes(header.cells));
  return [header.cells, data];
}

function repeatImport(rows, headers, records) {
  const again = review(rows, headers, records);
  assert.equal(again.unchanged.length, cases.length);
  for (const key of ["updates", "additions", "absent", "conflicts"]) assert.deepEqual(again[key], []);
  const repeated = apply(again);
  assert.deepEqual(repeated, rows);
  return repeated;
}

test("reordered editable CSV restores rates, IDs and costs into an empty plan and imports twice", () => {
  const [headers, records] = returnedSheet();
  const first = review([], headers, records);
  assert.equal(first.additions.length, cases.length);
  assert.deepEqual(first.conflicts, []);
  const restored = apply(first);
  checkCatalog(restored);

  checkCatalog(repeatImport(restored, headers, records));
});

test("a blank usage withholds the catalog total until a confirmed zero arrives", () => {
  const { row, cost } = cases.at(-1);
  const [headers, records] = returnedSheet((columns, rows) => {
    rows[0][columns.indexOf("Usage each")] = "";
  });
  const partial = apply(review([], headers, records));
  const draft = calculate({ ...project, rows: partial });
  assert.equal(draft.missing, 1);
  assert.equal(draft.known, monthly - cost);
  assert.equal(draft.total, null);
  assert.equal(draft.annual, null);

  records[0].cells[headers.indexOf("Usage each")] = "0";
  const answer = review(partial, headers, records);
  assert.deepEqual(answer.updates, [{ ...row, usage: 0 }]);
  const completed = calculate({ ...project, rows: apply(answer) });
  assert.equal(completed.total, monthly - cost);
  assert.equal(completed.annual, (monthly - cost) * 12);
});

test("accepting one returned usage change reprices only the matching guide after sorting", () => {
  const { row, rateCents, cost } = cases.find(c => c.service === "OpenAI");
  const [headers, records] = returnedSheet((columns, rows) => {
    const cells = rows.find(c => c[columns.indexOf("Planner row ID")] === row.id);
    cells[columns.indexOf("Usage each")] = row.usage + 2;
  });
  const preview = review(project.rows, headers, records);
  assert.deepEqual(preview.conflicts, [
    { id: row.id, name: row.name, field: "usage", before: row.usage, after: row.usage + 2,
      beforeBasis: "each", afterBasis: "each" }
  ]);
  checkCatalog(apply(preview));
  const updated = apply(preview, new Set([0]));
  const accepted = calculate({ ...project, rows: repeatImport(updated, headers, records) });
  const increase = 3 * 2 * rateCents;
  assert.equal(accepted.rows.find(r => r.id === row.id).cost, cost + increase);
  assert.deepEqual(accepted.rows.filter(r => r.id !== row.id).map(r => [r.id, r.cost]),
    cases.filter(c => c.row.id !== row.id).map(c => [c.row.id, c.cost]));
  assert.equal(accepted.total, monthly + increase);
  assert.equal(accepted.annual, (monthly + increase) * 12);
});
