"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { recognizes, review, apply } = require("./docs/plan-answers.js");
const files = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const { calculate } = require("./docs/plan-model.js");

const each = {
  id: "vm-1", name: "Hosts", service: "Virtual Machines", region: "eastus", sku: "Fictional",
  quantity: 4, unit: "hour", usage: 176, included: 0, rate: 0.25, source: "manual"
};
const combined = { ...each, usage: 704, usageBasis: "combined" };
const project = rows => ({ name: "Monthly usage", budget: null, rows });
const legacy = files.inventory(project([each]), true);
const monthly = files.inventory(project([combined]), true);
const record = cells => ({ number: 6, cells });

test("combined units stay exact for indivisible totals, allowances and mixed pricing groups", () => {
  const measured = {...combined, quantity:3, usage:1.000001, included:1, rate:5000};
  const item = calculate(project([measured])).rows[0];
  assert.equal(item.gross,1.000001);
  assert.equal(item.billed,0.000001);
  assert.equal(item.cost,1);
  assert.equal(calculate(project([{...measured,quantity:null}])).total,null);
  assert.throws(()=>calculate(project([{...measured,usageBasis:"total"}])),/each or combined/);
  const shared = {scope:"monthly", rate:0, bands:"5=0.1"};
  const rows = [{...combined,...shared,usage:4},{...each,...shared,id:"peer",usage:1}];
  const plan = calculate(project(rows));
  assert.equal(plan.total,30);
  assert.deepEqual(plan.rows.map(r=>[r.gross,r.billed,r.cost]),[[4,1.5,15],[4,1.5,15]]);
  assert.deepEqual(files.open(files.save(project(rows),project(rows))).baseline.rows,rows);
  const [head,...items] = csv(files.exportCSV(project(rows)));
  const index = name => head.cells.indexOf(name);
  assert.deepEqual(items.slice(0,2).map(r=>[r.cells[index("UsageBasis")],r.cells[index("GrossUnits")]]),
    [["combined","4"],["each","4"]]);
});

// Use the same field mapping for reordered CSV headings and numeric Excel cells.
function preview(prior, edits = {}, template = monthly) {
  const cells = template.headers.map((name, index) =>
    Object.hasOwn(edits, name) ? edits[name] : template.records[0][index]);
  return review(prior, template.headers, [record(cells)]);
}

test("four hosts with 176 hours each or 704 combined hours keep their counts and cost the same", () => {
  assert.ok(legacy.headers.includes("Usage each"));
  assert.ok(!legacy.headers.includes("Usage basis"));
  assert.ok(monthly.headers.includes("Monthly usage"));
  assert.ok(!monthly.headers.includes("Usage each"));
  for (const [sheet, expected] of [[legacy, each], [monthly, combined]]) {
    const rows = apply(preview([], {}, sheet));
    assert.deepEqual(rows, [expected]);
    const result = calculate(project(rows));
    assert.equal(result.rows[0].gross, 704);
    assert.equal(result.total, 17600);
    assert.equal(result.rows[0].quantity, 4);
    assert.deepEqual(files.open(files.save(project(rows))).project.rows, rows);
    assert.deepEqual(preview(rows, {}, sheet).unchanged, rows);
  }
});

test("a change to amount or basis is one indivisible choice in both directions", () => {
  for (const [before, next, sheet] of [[each, combined, monthly], [combined, each, legacy]]) {
    for (const amount of [before.usage, next.usage, 0]) {
      const result = preview([before], { [sheet === monthly ? "Monthly usage" : "Usage each"]: amount }, sheet);
      assert.deepEqual(result.conflicts, [{
        id: each.id, name: each.name, field: "usage", before: before.usage, after: amount,
        beforeBasis: before.usageBasis || "each", afterBasis: next.usageBasis || "each"
      }]);
      assert.deepEqual(result.updates, []);
      assert.deepEqual(apply(result), [before]);
      assert.deepEqual(apply(result, [0]), [{ ...next, usage: amount }]);
      assert.deepEqual(apply(result), [before]);
    }
  }
  const explicit = preview([combined], { "Usage basis": " EACH ", "Monthly usage": 176 });
  assert.deepEqual(apply(explicit, [0]), [each]);
  const changedTotal = preview([combined], { "Usage basis": "Combined", "Monthly usage": 500 });
  assert.equal(changedTotal.conflicts[0].beforeBasis, "combined");
  assert.equal(changedTotal.conflicts[0].afterBasis, "combined");
  assert.deepEqual(apply(changedTotal, [0]), [{ ...combined, usage: 500 }]);
});

test("changing only the basis keeps price evidence and applies an allowance once to the accepted amount", () => {
  const prior = { ...each, checkedAt: "2025-01-01T00:00:00.000Z", included: 10 };
  const result = preview([prior], { "Monthly usage": 176, "Included units": "", "USD per unit": "" });
  assert.equal(result.conflicts.length, 1);
  const accepted = apply(result, [0]);
  assert.deepEqual(accepted, [{ ...prior, usageBasis: "combined" }]);
  assert.equal(calculate(project(accepted)).total, 4150);
  assert.equal(calculate(project(apply(result))).total, 17350);
});

test("blank readings preserve both parts of a populated answer, even when a basis cell differs", () => {
  for (const prior of [each, combined, { ...combined, usage: 0 }]) {
    for (const basis of ["", "each", "combined"]) {
      const result = preview([prior], { "Monthly usage": "", "Usage basis": basis });
      assert.deepEqual(result.unchanged, [prior]);
      assert.deepEqual(result.conflicts, []);
      assert.deepEqual(apply(result), [prior]);
    }
    assert.deepEqual(apply(preview([prior], { "Usage each": null }, legacy)), [prior]);
  }
});

test("drafts can record a basis before a measurement arrives and fill both fields together", () => {
  const draft = { ...each, usage: null };
  const pending = { ...combined, usage: null };
  for (const existing of [[], [draft]]) {
    const result = preview(existing, { "Monthly usage": "" });
    assert.deepEqual(apply(result), [pending]);
    assert.equal(calculate(project(apply(result))).total, null);
    assert.equal(result.conflicts.length, 0);
  }
  assert.deepEqual(preview([pending], { "Monthly usage": "", "Usage basis": "" }).unchanged, [pending]);
  assert.deepEqual(apply(preview([pending], { "Monthly usage": "", "Usage basis": "each" })), [draft]);
  assert.deepEqual(apply(preview([draft])), [combined]);
  assert.deepEqual(apply(preview([pending], {}, legacy)), [each]);
  assert.deepEqual(apply(preview([pending], { "Monthly usage": 0 })), [{ ...combined, usage: 0 }]);
});

test("ambiguous, missing or repeated usage headings and malformed bases fail before changing a row", () => {
  const without = name => monthly.headers.filter(h => h !== name);
  assert.ok(recognizes(without("Planner row ID")));
  const records = [record(monthly.records[0])];
  assert.throws(() => review([], without("Planner row ID"), records), /Missing column.*Planner row ID/);
  for (const heading of ["Monthly usage", "Usage basis"]) {
    assert.throws(() => review([], without(heading), records), /Missing column/);
    assert.throws(() => review([], [...monthly.headers, heading.toUpperCase()], records), /Duplicate column/);
    assert.throws(() => review([], [...legacy.headers, heading], records), /Usage each.*Monthly usage/);
  }
  for (const basis of ["", "   ", "per host", "total", "#ERROR", "each\n", 1]) {
    assert.throws(() => preview([combined], { "Usage basis": basis }), /Row 6.*Usage basis/);
  }
  assert.throws(() => preview([], { "Monthly usage": 0, "Usage basis": null }), /Usage basis/);
  assert.throws(() => preview([], { "Monthly usage": "", "Usage basis": "invalid" }), /Usage basis/);
  assert.throws(() => preview([], { "Monthly usage": "0.0000001" }), /Monthly usage/);
});

test("a new unit and combined usage must be accepted together or usage remains unconfirmed", () => {
  const original = { ...each, rate: null, source: "missing" };
  const changes = { "Billing unit": "minute", "Monthly usage": 42240, "USD per unit": null };
  const result = preview([original], changes);
  assert.deepEqual(result.conflicts.map(c => c.field), ["unit", "usage"]);
  assert.throws(() => apply(result, [1]), /Select the matching.*Billing unit/);
  const [pending] = apply(result, [0]);
  assert.deepEqual(pending, { ...original, unit: "minute", usage: null, confirmUsage: true });
  const again = preview([pending], changes);
  assert.deepEqual(again.conflicts.map(c => c.field), ["usage"]);
  assert.equal(again.conflicts[0].confirmUsage, true);
  const accepted = [{ ...original, unit: "minute", usage: 42240, usageBasis: "combined" }];
  assert.deepEqual(apply(again, [0]), accepted);
  assert.deepEqual(apply(result, [1, 0]), accepted);
});

test("10,000 mixed rows survive reordered detached CSV and reimport without multiplying totals", () => {
  const rows = Array.from({ length: 10000 }, (_, i) => ({ ...(i % 2 ? each : combined), id: "hosts-" + i }));
  const { headers, records } = files.inventory(project(rows), true);
  const [head, ...body] = csv(files.csvTable(headers.reverse(), records.reverse().map(cells => cells.reverse())));
  assert.ok(recognizes(head.cells));
  const restored = apply(review([], head.cells, body));
  assert.deepEqual(restored, rows.slice().reverse());
  assert.equal(calculate(project(restored)).total, 17600 * 10000);
  const repeated = review(rows, head.cells, body);
  assert.equal(repeated.unchanged.length, 10000);
  assert.equal(repeated.conflicts.length, 0);
  assert.deepEqual(apply(repeated), rows);
});
