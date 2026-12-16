"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const { readFileSync } = require("node:fs");
const data = require("./docs/charges-data.js");
const { profiles } = require("./docs/plan-services.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const { apply, review } = require("./docs/plan-answers.js");

const expected = [
  "Batch", "Virtual Desktop", "Dedicated Host", "VMware Solution", "Service Fabric", "Red Hat OpenShift",
  "Azure Local", "Managed Redis", "Cache for Redis", "Managed Instance for Apache Cassandra", "DocumentDB",
  "Azure Files", "File Sync", "NetApp Files", "Disk Snapshots", "Elastic SAN", "OneLake", "Databricks",
  "Synapse Analytics", "Synapse Dedicated SQL Pool", "Synapse Spark Pool", "Microsoft Fabric", "Data Explorer",
  "Stream Analytics", "Microsoft Purview", "Power BI Pro", "Power BI Embedded", "Data Share", "HDInsight"
];

test("all 29 reviewed guides load independently in the browser and Node with the same verified pricing sources", () => {
  const context = {};
  runInNewContext(readFileSync(require.resolve("./docs/charges-data.js"), "utf8"), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.ChargesData)), JSON.parse(JSON.stringify(data)));
  assert.equal(globalThis.ChargesData, data);
  assert.ok(Object.isFrozen(data));
  assert.equal(data.constructor, undefined);
  assert.deepEqual(Object.keys(data).sort(), expected.slice().sort());
  for (const [name, entry] of Object.entries(data)) {
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.extras), name);
    assert.equal(entry.source, profiles[name].url, name);
    assert.match(entry.source, /^https:\/\/(learn|azure|www)\.microsoft\.com\//);
    assert.ok(entry.scope.length >= 60, name);
    assert.doesNotMatch(entry.scope, /[\p{Cc}\p{Cf}]|\$|\bUSD\b/u);
    if (entry.count) assert.ok(entry.count.length > 20 && entry.count.length <= 120, name);
    assert.equal(entry.extras.length === 0, name === "Power BI Pro", name);
    const meters = new Set([name + "/" + profiles[name].unit]);
    const labels = new Set();
    for (const option of entry.extras) {
      const { label, service, unit, hint } = option;
      const key = (service || name) + "/" + unit;
      assert.ok(Object.isFrozen(option), key);
      assert.ok(!meters.has(key) && !labels.has(label.toLowerCase()), key);
      assert.ok(label.length <= 42 && unit.length <= 48 && hint.length >= 30, key);
      if (service) assert.ok(unit===profiles[service].unit ||
        require("./docs/plan-retail.js").options(service).some(r=>r.unit===unit), key);
      meters.add(key);
      labels.add(label.toLowerCase());
    }
  }
});

// All numbers here are synthetic. Keep each guide's starting and related
// meters separate, including multiple VM sizes under a single related guide.
function example(parent, charges, expectedCents) {
  const rows = charges.map(([unit, quantity, usage, rate, included = 0], index) => {
    const meter = unit === profiles[parent].unit ? profiles[parent] : data[parent].extras.find(m => m.unit === unit);
    assert.ok(meter, parent + " / " + unit);
    return {
      id: "charge-" + index, name: meter.label || parent, service: meter.service || parent, unit,
      sku: "Fictional " + index, region: "eastus", quantity, usage, rate, included, source: "sample"
    };
  });
  const plan = { name: parent, rows, budget: null };
  const result = model.calculate(plan);
  assert.equal(result.total, expectedCents, parent);
  assert.equal(result.samples, rows.length);
  rows.at(-1).source = "missing";
  rows.at(-1).rate = null;
  assert.equal(model.calculate(plan).total, null, parent);
}

test("standard OpenShift bills worker licenses and both roles of Linux compute", () => {
  example("Red Hat OpenShift", [
    ["4 vCPU-hour", 1, 3 * 8 * 100 / 4, 0.1],
    ["hour", 3, 100, 0.5],
    ["hour", 3, 100, 0.2],
    ["disk-month", 6, 1, 5]
  ], 30000);
  assert.match(data["Red Hat OpenShift"].scope, /Control plane cores need no license/);
});

test("availability and core entitlements do not multiply included compute or licenses", () => {
  example("Managed Redis", [["cache-hour", 1, 100, 0.4]], 4000);
  assert.ok(!data["Managed Redis"].extras.some(m => m.service === "Bandwidth"));
  example("Dedicated Host", [["host-hour", 1, 10, 2], ["licensed VM-hour", 4, 8, 0.5]], 3600);
  example("Azure Local", [
    ["physical core-month", 16, 1, 1], ["physical core-month for Windows guests", 16, 1, 0.5]
  ], 2400);
  example("DocumentDB", [["node-hour", 2, 100, 0.5], ["GiB-month of data", 2, 32, 0.25]], 11600);
});

test("infrastructure rows use the deployed unit and only separately billed resources", () => {
  example("Batch", [
    ["node-hour", 4, 10, 0.3], ["licensed node-hour", 4, 10, 0.1], ["GB-month", 1, 100, 0.05]
  ], 2100);
  example("Virtual Desktop", [
    ["VM-hour", 2, 50, 0.5], ["external user-month", 10, 1, 3], ["GiB-month", 1, 100, 0.1]
  ], 9000);
  example("VMware Solution", [
    ["node-hour", 3, 100, 5], ["VCF subscription-month", 1, 1, 250]
  ], 175000);
  example("Service Fabric", [
    ["node-hour", 5, 100, 0.1], ["disk-month", 5, 1, 4], ["address-hour", 1, 100, 0.01]
  ], 7100);
  example("Cache for Redis", [["cache-hour", 1, 100, 0.3], ["endpoint-hour", 1, 100, 0.05]], 3500);
  example("Managed Instance for Apache Cassandra", [
    ["node-hour", 3, 100, 0.4], ["disk-month", 12, 1, 4], ["GB", 1, 100, 0.02],
    ["GB-month of backup", 1, 500, 0.01]
  ], 17500);
  assert.ok(!data["VMware Solution"].extras.some(m => m.service === "Virtual Machines"));
  assert.ok(!data["Service Fabric"].extras.some(m => m.service === "Virtual Machines"));
});

test("provisioned storage, performance baselines and differential snapshots are distinct", () => {
  example("Azure Files", [
    ["GiB-month", 1, 500, 0.1],
    ["IOPS-month", 1, 3500, 0.02, 3000],
    ["MiB/s-month", 1, 150, 0.1, 100],
    ["GiB-month of snapshot overflow", 1, 480 + 60 - 500, 0.05]
  ], 6700);
  example("File Sync", [["server-month", 4, 1, 5, 1], ["GiB-month", 1, 500, 0.1]], 6500);
  example("Elastic SAN", [["GiB-month", 1, 1024, 0.1], ["GiB-month of capacity-only storage", 1, 2048, 0.05]], 20480);
  example("Disk Snapshots", [
    ["GB-month", 1, 80 + 10, 0.05], ["source snapshot read transaction", 1, 10000, 0.0001], ["GB inter-region outbound", 1, 10, 0.1]
  ], 650);
  example("OneLake", [
    ["GB-month", 1, 200 - 50, 0.1], ["GB-month of cool data", 1, 50, 0.02], ["GB-month of cache", 1, 10, 0.2]
  ], 1800);
  example("NetApp Files", [
    ["GiB-month", 1, 1024 - 200, 0.25], ["GiB-month of cool storage", 1, 200, 0.1],
    ["GiB moved between tiers", 1, 100, 0.02], ["GiB-month of backup", 1, 100, 0.03], ["GiB restored", 1, 5, 0.2]
  ], 23200);
});

test("analytics compute, storage and execution follow their own lifetimes and units", () => {
  example("Synapse Dedicated SQL Pool", [
    ["pool-hour", 1, 20, 3], ["TB-month of warehouse data", 1, 2, 10], ["GB-month of recovery data", 1, 400, 0.01]
  ], 8400);
  example("Data Explorer", [
    ["vCore-hour", 1, 2 * 4 * 10, 0.5], ["hour", 2, 10, 1.5], ["hour", 2, 10, 0.5], ["GB-month", 1, 100, 0.05]
  ], 8500);
  example("Microsoft Fabric", [
    ["capacity-hour", 1, 100, 0.5], ["CU-hour of capacity overage", 1, 7, 1],
    ["GB-month", 1, 80, 0.1], ["user-month", 1, 2, 10]
  ], 8500);
  const snapshots = 4 * 3;
  example("Data Share", [
    ["dataset-snapshot", 1, snapshots, 0.5], ["vCore-hour", 1, snapshots * 2 * 15 / 60, 1]
  ], 1200);
  example("Microsoft Purview", [["governed asset-day", 1, 10 * 30, 0.01], ["DGPU", 1, 2.5, 2]], 800);
});

test("shared compute, pipelines, input streams and publisher seats are priced in their own units", () => {
  example("Databricks", [
    ["DBU", 1, 200, 0.2], ["hour", 1, 10, 0.4], ["hour", 4, 10, 0.5]
  ], 6400);
  example("Synapse Analytics", [
    ["TB processed", 1, 5.5, 2], ["1K activity runs", 1, 500 / 1000, 4], ["DIU-hour", 1, 16, 0.5]
  ], 2100);
  example("Synapse Spark Pool", [
    ["vCore-hour", 1, (1 + 3) * 4 * 0.5, 0.5], ["GB-month", 1, 500, 0.02]
  ], 1400);
  example("Stream Analytics", [
    ["SU-hour", 1, Math.max(1, 2) + Math.max(2, 3), 2], ["throughput unit-hour", 1, 2, 0.5]
  ], 1100);
  example("Power BI Pro", [["user-month", 1, 8 - 3, 10]], 5000);
  example("Power BI Embedded", [["node-hour", 1, 12.25, 4], ["user-month", 1, 2, 10]], 6900);
  example("HDInsight", [
    ["node-hour", 4, 10, 1], ["head node-hour", 2, 10, 0.5], ["ZooKeeper node-hour", 3, 10, 0.2]
  ], 5600);
});

test("all guide and companion rows retain parent, units, identity and fictional manual evidence in saved plans and CSV", () => {
  const rows = [];
  for (const [parent, entry] of Object.entries(data)) {
    for (const meter of [profiles[parent], ...entry.extras]) {
      rows.push({
        id: "meter-" + rows.length, name: meter.label || parent, service: meter.service || parent,
        ...(meter.label ? { parentService: parent } : {}), unit: meter.unit, sku: "Fictional", region: "eastus",
        quantity: 2, usage: 5.5, included: 1, source: "manual", rate: 0.2, checkedAt: "2025-01-01T00:00:00.000Z"
      });
    }
  }
  const project = { name: "Fictional inventory", budget: null, rows };
  assert.deepEqual(files.open(files.save(project)).project, project);
  const { headers, records } = files.inventory(project, true);
  const [head, ...body] = csv(files.csvTable(headers, records.reverse()));
  const returned = apply(review([], head.cells, body));
  assert.deepEqual(returned, rows.slice().reverse());
  assert.equal(model.calculate({ ...project, rows: returned }).total, rows.length * 200);
  assert.deepEqual(apply(review(rows, head.cells, body)), rows);
});
