"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const model = require("./docs/plan-model.js");
const { calculate, compare, validateRow } = model;

function item(fields = {}) {
  return {
    id: "A-1_x", name: "Background jobs", service: "Compute", region: "eastus",
    sku: "Small", unit: "hour", quantity: 3, usage: 4, included: 2, rate: 0.5,
    source: "manual", ...fields
  };
}

function project(rows, budget = null) {
  return { name: "Pilot", budget, rows };
}

function unpriced(fields = {}) {
  return item({ id: "unknown", rate: null, source: "missing", ...fields });
}

test("the same API runs as a CommonJS module and a standalone browser script", () => {
  assert.equal(globalThis.PlanModel, model);
  const browser = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("./docs/plan-model.js"), "utf8"), browser);
  assert.deepEqual(Object.keys(browser.PlanModel).sort(), ["billingFields", "billingKey", "calculate", "compare", "decimalText", "expiry", "fullMonth", "holdPrice", "meterId", "meterService", "netOnly", "numericSyntax", "reviewPrices", "safeText", "scopeKey", "shortGraphQuery", "tierText", "validateRow"]);
  const plan = project([item()], 2.3);
  assert.equal(JSON.stringify(browser.PlanModel.calculate(plan)), JSON.stringify(calculate(plan)));
  assert.equal(browser.PlanModel.compare(plan, plan).delta, 0);
});

test("the allowance applies once after multiplication and the budget is in dollars", () => {
  const input = Object.freeze(item());
  const plan = Object.freeze(project(Object.freeze([input]), 4.99));
  assert.deepEqual(calculate(plan), {
    name: "Pilot", budget: 4.99,
    rows: [{ ...input, gross: 12, billed: 10, cost: 500 }],
    known: 500, total: 500, annual: 6000, budgetDelta: -1,
    missing: 0, samples: 0, services: [{ service: "Compute", known: 500, missing: 0 }]
  });
  assert.equal(calculate(project([input], 5)).budgetDelta, 0);
  assert.equal(calculate(project([input], 5.01)).budgetDelta, 1);
  assert.equal(calculate(project([input], 0)).budgetDelta, -500);
  assert.equal(calculate(project([input])).budgetDelta, null);
});

test("decimal half cents round up once per row before summing and annualizing", () => {
  const rates = [0.004999, 0.005, 0.005001, 1.005, 2.675];
  const rows = rates.map((rate, index) => item({
    id: String(index), quantity: 1, usage: 1, included: 0, rate
  }));
  const result = calculate(project(rows));
  assert.deepEqual(result.rows.map(row => row.cost), [0, 1, 1, 101, 268]);
  assert.equal(result.total, 371);
  assert.equal(result.annual, 4452);
  const tiny = item({ quantity: 3, usage: 0.0017, included: 0, rate: 1 });
  assert.equal(calculate(project([tiny])).total, 1);
});

test("fixed point retains micro-units through multiplication and subtraction", () => {
  const result = calculate(project([
    item({ id: "a", usage: 0.333333, included: 0.000001, rate: 1_000_000 }),
    item({ id: "b", quantity: 1_000_000, usage: 900.000001, included: 900_000_000.999999, rate: 1_000_000 }),
    item({ id: "c", quantity: 1_000_000, usage: 1_000_000_000, included: 0, rate: 0.000001 })
  ]));
  assert.deepEqual(result.rows.map(({ gross, billed, cost }) => [gross, billed, cost]), [
    [0.999999, 0.999998, 99_999_800],
    [900_000_001, 0.000001, 100],
    [1_000_000_000_000_000, 1_000_000_000_000_000, 100_000_000_000]
  ]);
});

test("free rates, zero usage and excess allowances produce complete zero totals", () => {
  const result = calculate(project([
    item({ id: "free", rate: 0, source: "lookup" }),
    item({ id: "unused", usage: 0 }),
    item({ id: "covered", included: 1_000_000_000 })
  ], 0.29));
  assert.deepEqual(result.rows.map(row => row.billed), [10, 0, 0]);
  assert.equal(result.total, 0);
  assert.equal(result.annual, 0);
  assert.equal(result.budgetDelta, 29);
  assert.equal(result.missing, 0);
});

test("an empty project has no estimate even when a budget exists", () => {
  assert.deepEqual(calculate(project([], 20)), {
    name: "Pilot", budget: 20, rows: [], known: 0, total: null, annual: null,
    budgetDelta: null, missing: 0, samples: 0, services: []
  });
});

test("partial estimates preserve sorted service subtotals and source counts", () => {
  const result = calculate(project([
    item({ id: "first", service: "Storage", source: "sample" }),
    item({ id: "next", source: "lookup" }),
    unpriced({ id: "idle", usage: 0, service: "Storage" }),
    unpriced({ id: "future", service: "Network" }),
    item({ id: "last", source: "sample", rate: 0.2 })
  ], 50));
  assert.deepEqual(result.services, [
    { service: "Compute", known: 700, missing: 0 },
    { service: "Storage", known: 500, missing: 1 },
    { service: "Network", known: 0, missing: 1 }
  ]);
  assert.equal(result.rows[2].cost, null);
  assert.equal(result.rows[3].cost, null);
  assert.equal(result.known, 1200);
  assert.equal(result.samples, 2);
  assert.equal(result.missing, 2);
  assert.equal(result.total, null);
  assert.equal(result.annual, null);
  assert.equal(result.budgetDelta, null);
});

test("comparison matches stable IDs through reordering, renames, additions and removals", () => {
  const before = project([item({ id: "a" }), item({ id: "b" }), item({ id: "c" })]);
  const after = project([
    item({ id: "c" }), item({ id: "d", rate: 0.25 }),
    item({ id: "a", name: "Worker", rate: 0.4 })
  ]);
  assert.deepEqual(compare(before, after), {
    before: calculate(before), after: calculate(after), delta: -350, annualDelta: -4200,
    changes: [
      { id: "a", name: "Worker", before: 500, after: 400, delta: -100 },
      { id: "b", name: "Background jobs", before: 500, after: 0, delta: -500 },
      { id: "c", name: "Background jobs", before: 500, after: 500, delta: 0 },
      { id: "d", name: "Background jobs", before: 0, after: 250, delta: 250 }
    ]
  });
  assert.equal(compare(after, before).delta, 350);
});

test("a missing price never turns into a zero change, even if the row is removed", () => {
  const before = project([unpriced({ id: "a" }), unpriced({ id: "b" }), item()]);
  const after = project([item({ id: "a" }), unpriced({ id: "c" }), item({ rate: 0 })]);
  const result = compare(before, after);
  assert.equal(result.delta, null);
  assert.equal(result.annualDelta, null);
  assert.deepEqual(result.changes.map(row => [row.id, row.before, row.after, row.delta]), [
    ["a", null, 500, null], ["b", null, 0, null], ["A-1_x", 500, 0, -500], ["c", 0, null, null]
  ]);
  assert.equal(compare(project([]), project([item()])).delta, null);
  assert.deepEqual(compare(project([]), project([])).changes, []);
});

test("canonical rows trim labels, default optional strings, and discard untrusted totals", () => {
  const input = item({
    name: "  Jobs  ", region: undefined, sku: undefined, service: "  Compute ",
    unit: " hour  ", cost: 1, metadata: {}, rate: -0
  });
  const expected = item({ name: "Jobs", region: "", sku: "", rate: 0 });
  assert.deepEqual(validateRow(input), expected);
  assert.equal(calculate({ ...project([input]), name: "  Test  " }).name, "Test");
  assert.equal(calculate(project([input])).rows[0].cost, 0);
  assert.equal(input.cost, 1);
  assert.deepEqual(validateRow(Object.assign(Object.create(null), expected)), expected);
});

test("all label fields reject controls, formula markers, and invalid lengths", () => {
  for (const [field, max] of Object.entries({ name: 128, service: 64, region: 80, sku: 80, unit: 48 })) {
    assert.doesNotThrow(() => validateRow(item({ [field]: "x".repeat(max) })));
    for (const value of [null, 1, "x".repeat(max + 1), "x\r", "\tvalue", "a\u0000b",
      "\u200b=1", "\ud800", "\udfff", " =1", "+1", "-1", "@SUM", "＝1", "  ＋1"]) {
      assert.throws(() => validateRow(item({ [field]: value })), /text|characters|formula/);
    }
    if (!["region", "sku"].includes(field)) {
      assert.throws(() => validateRow(item({ [field]: " " })), /required/);
    }
  }
  for (const name of [null, " ", "x".repeat(81), " =1", "a\nb"]) {
    assert.throws(() => calculate({ name, budget: null, rows: [] }), /Project name/);
  }
});

test("IDs are unique URL-safe strings, labels may repeat, and map keys stay literal", () => {
  for (const id of [undefined, null, 1, "", " a", "a/b", "a\n", "x".repeat(65)]) {
    assert.throws(() => validateRow(item({ id })), /Row ID/);
  }
  assert.throws(() => calculate(project([item(), item()])), /Row 2\. Duplicate/);
  const ids = ["__proto__", "constructor", "x".repeat(64)];
  const plan = project(ids.map(id => item({ id, service: id })));
  assert.deepEqual(calculate(plan).services.map(group => group.service), ids);
  assert.deepEqual(compare(plan, plan).changes.map(row => row.id), ids);
});

test("draft quantity or usage stays null and each incomplete row counts once", () => {
  const drafts = [
    item({ id: "a", quantity: null, usage: 0 }),
    item({ id: "b", usage: null, rate: 0, source: "sample" }),
    item({ id: "c", quantity: null, usage: null }),
    unpriced({ id: "d", quantity: null, usage: null })
  ];
  const result = calculate(project([...drafts, unpriced(), item()], 100));
  drafts.forEach((draft, i) => {
    assert.deepEqual(validateRow(draft), draft);
    assert.deepEqual(result.rows[i], { ...draft, gross: null, billed: null, cost: null });
  });
  assert.deepEqual(result.rows[4], { ...unpriced(), gross: 12, billed: 10, cost: null });
  assert.equal(result.missing, 5);
  assert.equal(result.samples, 1);
  assert.equal(result.known, 500);
  assert.deepEqual(result.services, [{ service: "Compute", known: 500, missing: 5 }]);
  assert.equal(result.total, null);
  assert.equal(result.annual, null);
  assert.equal(result.budgetDelta, null);
  const comparison = compare(project([item({ usage: null })]), project([item()]));
  assert.equal(comparison.delta, null);
  assert.equal(comparison.annualDelta, null);
  assert.equal(comparison.changes[0].delta, null);
});

test('nine decimal rate precision is exact at both sides of the half-cent threshold',()=>{
  const price=1e-9;
  const amounts=[4999999.999999,5000000,5000000.000001];
  const rows=amounts.map((usage,i)=>item({id:String(i),rate:price,quantity:1,usage,included:0}));
  const result=calculate(project(rows));
  assert.deepEqual(result.rows.map(r=>r.cost),[0,1,1]);
  assert.equal(result.total,2);
  assert.equal(result.annual,24);
  assert.throws(()=>validateRow(item({usage:1e-7})),/6 decimal/);
  assert.throws(()=>validateRow(item({rate:1e-10})),/9 decimal/);
});

test("drafts still require explicit nulls and validation of other fields", () => {
  for (const fields of [
    { quantity: undefined, usage: null }, { quantity: null, usage: undefined },
    { quantity: "", usage: null }, { quantity: null, usage: "" },
    { quantity: null, usage: -1 }, { usage: null, quantity: 0 },
    { usage: null, included: null }, { quantity: null, rate: -1 }, { usage: null, rate: null }
  ]) assert.throws(() => validateRow(item(fields)));
});

test("price provenance and numeric fields are validated even for a row with no usage", () => {
  const invalid = [NaN, Infinity, -Infinity, -1, "1", true, undefined, 1e-10, 0.0000000011];
  for (const [field, max] of Object.entries({
    quantity: 1_000_000, usage: 1_000_000_000, included: 1_000_000_000, rate: 1_000_000
  })) {
    if (field !== 'rate') assert.throws(() => validateRow(item({[field]:1e-7})));
    for (const value of [...invalid, max + 1]) {
      assert.throws(() => validateRow(item({ usage: 0, [field]: value })));
    }
  }
  assert.throws(() => validateRow(item({ included: null })), /Included/);
  for (const quantity of [0, 1.5]) assert.throws(() => validateRow(item({ quantity })), /Quantity/);
  for (const source of [undefined, "Missing", "missing", "unknown", "constructor"]) {
    assert.throws(() => validateRow(item({ source })), /missing/);
  }
  for (const source of ["sample", "manual", "lookup"]) {
    assert.throws(() => validateRow(unpriced({ source })), /missing/);
  }
});

test("projects, row containers, budgets and the 10,000-row boundary are validated", () => {
  for (const value of [null, [], new Date(), Object.create(item()), Object.create(Object.create(null)), "row", 10]) {
    assert.throws(() => validateRow(value), /plain object/);
    assert.throws(() => calculate(value), /plain object/);
  }
  for (const rows of [null, {}, "rows", Array(1)]) assert.throws(() => calculate(project(rows)));
  for (const budget of ["5", -0.01, 0.001, NaN, Infinity, 1e14]) {
    assert.throws(() => calculate(project([], budget)), /Budget/);
  }
  const rows = Array.from({ length: 10_000 }, (_, i) => item({ id: String(i) }));
  assert.equal(calculate(project(rows)).total, 5_000_000);
  assert.throws(() => calculate(project([...rows, item()])), /10000/);
  rows[9999].usage = -1;
  assert.throws(() => calculate(project(rows)), { name: "RangeError", message: /Row 10000\. Usage/ });
});

test("unsafe integer cents fail at row, aggregate and annual boundaries", () => {
  const huge = item({ quantity: 1_000_000, usage: 1_000_000_000, included: 0, rate: 1_000_000 });
  assert.throws(() => validateRow(huge), /Row cost/);
  const large = item({ usage: 1_000_000_000, quantity: 1, included: 0, rate: 50_000 });
  assert.throws(() => calculate(project([large])), /Annual/);
  assert.throws(() => calculate(project([large, { ...large, id: "B" }, unpriced()])), /Monthly/);
  assert.equal(calculate(project([large, unpriced()])).known, 5_000_000_000_000_000);
});
