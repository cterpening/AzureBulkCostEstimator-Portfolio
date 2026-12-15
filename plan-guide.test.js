"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { services } = require("./docs/plan-services.js");
const { validateRow } = require("./docs/plan-model.js");
const guide = require("./docs/plan-guide.js");
const { guides, compute } = guide;

test("open questions point to missing fields and never treat zero as unanswered", () => {
  const vm = { id: "vm", name: "Blue", origin: "Excel Inventory row 7", service: "Virtual Machines",
    region: "", sku: "", unit: "hour", quantity: 4, usage: null, rate: null };
  const item = { ...vm, id: "other", origin: undefined, service: "constructor", unit: "GB", quantity: null, usage: 0, rate: 0 };
  const list = guide.questions([vm, item], services);
  assert.deepEqual(list.map(q => [q.id, q.field, q.origin]), [
    ["vm", "usage", vm.origin], ["vm", "rate", vm.origin], ["other", "quantity", "Plan row 2"]
  ]);
  assert.match(list[0].hint, /runtime/);
  assert.match(list[1].question, /USD price per hour/);
  assert.match(list[2].question, /items/);
  assert.deepEqual(guide.questions([{ ...vm, usage: 0, rate: 0 }], services), []);
});

test("a plan with 10,000 completely unknown charges has 30,000 open questions", () => {
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i), quantity: null, usage: null, rate: null, unit: "GB", service: "Bandwidth"
  }));
  const list = guide.questions(rows, services);
  assert.equal(list.length, 30000);
  assert.equal(list.at(-1).origin, "Plan row 10000");
});

test("the usage helper works offline in Node and a plain browser script", () => {
  assert.equal(globalThis.PlanGuide, guide);
  const browser = { PlanServices: require("./docs/plan-services.js") };
  vm.runInNewContext(readFileSync(require.resolve("./docs/plan-guide.js"), "utf8"), browser);
  assert.equal(browser.PlanGuide.compute("runtime", 8, 22), 176);
  assert.equal(browser.PlanGuide.guides.Bandwidth.usage, guides.Bandwidth.usage);
  assert.equal(guides.constructor, undefined);
  assert.equal(guides.__proto__, undefined);
});

test("all service guides have instructions and distinct options valid for that meter", () => {
  assert.deepEqual(Object.keys(guides).sort(), Object.keys(services).sort());
  for (const [service, { quantity, usage, hint, options }] of Object.entries(guides)) {
    assert.ok(quantity.trim() && usage.trim() && hint.trim(), service);
    assert.ok(options.length >= 2 && options.length <= 3, service);
    assert.equal(new Set(options.map(option => option.value)).size, options.length);
    const [unit] = services[service];
    for (const { label, value } of options) {
      assert.ok(label.trim() && value > 0, service);
      validateRow({ id: "item", name: label, quantity: 1, usage: value, service, unit,
        included: 0, rate: null, source: "missing" });
    }
  }
  assert.equal(guides.Functions.options[0].value, 0.1);
  assert.equal(guides["Key Vault"].options[1].value, 2.5);
});

test("runtime, daily, sample and decimal GB projections agree with worked examples", () => {
  assert.equal(compute("runtime", 7.5, 22), 165);
  assert.equal(compute("runtime", 24, 31), 744);
  assert.equal(compute("daily", 0.1, 30), 3);
  assert.equal(compute("daily", 0, 30), 0);
  assert.equal(compute("runtime", 24, 0), 0);
  assert.equal(compute("sample", 14, 7), 60);
  assert.equal(compute("sample", 365, 365), 30);
  assert.equal(compute("transfer", 100000, 5), 500);
  assert.equal(compute("transfer", 0, 1.5), 0);
});

test("round once to six places and enforce the limit before rounding", () => {
  assert.equal(compute("sample", 41, 31), 39.677419);
  assert.equal(compute("sample", 1e-7, 2), 0.000002);
  assert.equal(compute("transfer", 499, 0.000001), 0);
  assert.equal(compute("transfer", 500, 0.000001), 0.000001);
  assert.equal(compute("transfer", 1e12, 1), 1e9);
  assert.throws(() => compute("transfer", 1e12 + 1, 1), /exceeds/);
  assert.throws(() => compute("daily", 1e9 + 1e-7, 1), /exceeds/);
  assert.throws(() => compute("sample", 1e9, 1), /exceeds/);
});

test("reject invalid measurements, calendar limits, counts and unknown operations", () => {
  for (const kind of ["runtime", "daily", "sample", "transfer"]) {
    for (const invalid of ["", "10", null, undefined, false, NaN, Infinity, -1]) {
      assert.throws(() => compute(kind, invalid, 1), RangeError);
      assert.throws(() => compute(kind, 1, invalid), RangeError);
    }
  }
  assert.throws(() => compute("runtime", 24.01, 1), /Hours/);
  assert.throws(() => compute("runtime", 1, 32), /Days/);
  assert.throws(() => compute("daily", 1, 32), /Days/);
  assert.throws(() => compute("daily", 1, 1.2), /whole/);
  assert.throws(() => compute("sample", 1, 0), /Days/);
  assert.throws(() => compute("transfer", 4.5, 1), /requests/);
  assert.throws(() => compute("transfer", Number.MAX_SAFE_INTEGER + 1, 0), /requests/);
  assert.throws(() => compute("constructor", 1, 1), /Choose/);
});
