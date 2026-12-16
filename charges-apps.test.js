"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const charges = require("./docs/charges-apps.js");
const {profiles} = require("./docs/plan-services.js");
const {calculate} = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const {review, apply} = require("./docs/plan-answers.js");

test("the standalone catalog covers each remaining AI, IoT and integration guide exactly once", () => {
  const browser = {};
  runInNewContext(readFileSync(require.resolve("./docs/charges-apps.js"), "utf8"), browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.ChargesApps)), JSON.parse(JSON.stringify(charges)));
  const categories = ["AI", "IoT", "Web & integration"];
  const existing = ["App Service", "Service Bus", "OpenAI", "AI Search", "Foundry Agent Service",
    "Logic Apps", "Device Update for IoT Hub", "Digital Twins"];
  const expected = Object.values(profiles).filter(p => categories.includes(p.category) && !existing.includes(p.name));
  assert.deepEqual(Object.keys(charges).sort(), expected.map(p => p.name).sort());
  assert.equal(charges.constructor, undefined);
  assert.ok(Object.isFrozen(charges));
  const single = Object.keys(charges).filter(name => !charges[name].extras.length);
  assert.deepEqual(single, ["API Management", "Event Grid", "IoT Hub Device Provisioning Service"]);
  for (const {name, url, unit} of expected) {
    const item = charges[name];
    assert.equal(item.source, url, name);
    assert.ok(Object.isFrozen(item) && Object.isFrozen(item.extras), name);
    assert.ok(item.scope.length >= 60, name);
    if (item.count) assert.ok(item.count.length > 20 && item.count.length <= 120, name);
    const labels = new Set(), meters = new Set([name + "|" + unit]);
    for (const extra of item.extras) {
      const {service, label, unit, hint} = extra;
      assert.ok(Object.isFrozen(extra), name);
      assert.ok(label.length <= 42 && unit.length <= 48 && hint.length >= 30, name);
      if (service) {
        assert.notEqual(service, name);
        assert.equal(profiles[service].unit, unit, label);
      }
      const key = (service || name) + "|" + unit;
      assert.ok(!meters.has(key) && !labels.has(label.toLowerCase()), key);
      meters.add(key);
      labels.add(label.toLowerCase());
    }
  }
});

// All numeric prices below are fictional. Look up the selected unit by name
// to catch a lost or accidentally relabeled companion in a worked example.
function row(parent, id, unit, usage, rate, quantity = 1, included = 0) {
  const primary = profiles[parent].unit === unit;
  const extra = charges[parent].extras.find(item => item.unit === unit);
  assert.ok(primary || extra, parent + " / " + unit);
  return {
    id: "app-" + id, name: extra?.label || parent, service: extra?.service || parent,
    ...(primary ? {} : {parentService: parent}),
    sku: primary ? profiles[parent].sku : "Fictional quote", region: "eastus",
    unit, usage, rate, quantity, included, source: rate === null ? "missing" : "manual"
  };
}

test("every starting and optional unit preserves its quote, row identity and parent through CSV and saved plans", () => {
  const rows = [];
  for (const [parent, {extras}] of Object.entries(charges)) {
    for (const {unit} of [profiles[parent], ...extras]) {
      rows.push(row(parent, rows.length, unit, 2.5, 0.25, 2, 1));
    }
  }
  const project = {name: "Synthetic inventory", budget: null, rows};
  const {headers, records} = files.inventory(project, true);
  const [header, ...data] = csv(files.csvTable(headers, records));
  const returned = apply(review([], header.cells, data));
  assert.deepEqual(returned, rows);
  assert.deepEqual(apply(review(returned, header.cells, data.reverse())), rows);
  const restored = files.open(files.save({...project, rows: returned})).project;
  assert.deepEqual(restored, project);
  assert.equal(calculate(restored).total, rows.length * 100);
});

function worked(parent, cases, cents) {
  const rows = cases.map((entry, index) => row(parent, index, ...entry));
  const project = {name: "Synthetic estimate", budget: null, rows};
  const result = calculate(project);
  assert.deepEqual(result.rows.map(r => r.cost), cents);
  assert.equal(result.total, cents.reduce((sum, cost) => sum + cost, 0));
  const last = rows.at(-1);
  rows[rows.length - 1] = {...last, rate: null, source: "missing"};
  assert.equal(calculate(project).total, null);
}

test("document extraction separates context from model input, output and labeled examples", () => {
  const pages = 2400;
  worked("AI Content Understanding", [
    ["1K pages", pages / 1000, 2.5],
    ["million context tokens", pages * 1000 / 1e6, 1.5],
    ["million model input tokens", 0.5, 4],
    ["million model output tokens", 0.125, 8],
    ["million embedding tokens", 0.25, 0.2]
  ], [600, 360, 200, 100, 5]);
});

test("App Configuration computes excess per store or replica each day before adding it", () => {
  const excess = days => days.reduce((sum, requests) => sum + Math.max(requests - 200000, 0), 0) / 10000;
  worked("App Configuration", [
    ["store-day", 2, 4],
    ["10K excess store requests", excess([250000, 50000]), 0.6],
    ["replica-day", 2, 2],
    ["10K excess replica requests", excess([100000, 220000]), 0.5]
  ], [800, 300, 400, 100]);
});

test("Fluid Relay costs incoming blocks, outbound copies, concurrent minutes and storage separately", () => {
  worked("Fluid Relay", [
    ["million inbound operations", 1e6 * Math.ceil(5 / 2) / 1e6, 1.5],
    ["million outbound operations", 9, 0.75],
    ["million client connectivity minutes", 1000 * 1200 / 1e6, 3],
    ["GB-month of session data", 8, 0.25]
  ], [450, 675, 360, 200]);
});

test("IoT Central grants two devices once while counting the earned message pool for all five", () => {
  const devices = 5;
  worked("IoT Central", [
    ["device-month", 1, 2, devices, 2],
    ["1K excess messages", devices * (6000 - 5000) / 1000, 0.3]
  ], [600, 150]);
});

test("single-meter offers use allowances in the quote unit, leaving capacity tiers out", () => {
  worked("API Management", [["10K API operations", 55, 0.75, 2, 100]], [750]);
  worked("Event Grid", [["million operations", 0.225, 4, 1, 0.1]], [50]);
  worked("IoT Hub Device Provisioning Service", [["1K operations", 1.5, 2]], [300]);
});
