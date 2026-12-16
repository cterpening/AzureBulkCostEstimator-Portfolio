"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const rules = require("./docs/retail-operations.js");
const components = require("./docs/plan-components.js");
const {profiles} = require("./docs/plan-services.js");
const model = require("./docs/plan-model.js");

function offer(service, sku, unit) {
  const matches = rules.filter(r => r.service === service && r.sku === sku && r.unit === unit);
  assert.equal(matches.length, 1, [service, sku, unit].join(" / "));
  return matches[0];
}

test("operations selectors are frozen, offline and match an actual starting or optional unit", () => {
  const browser = {};
  runInNewContext(readFileSync(require.resolve("./docs/retail-operations.js"), "utf8"), browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.RetailOperations)), rules);
  assert.equal(rules, globalThis.RetailOperations);
  assert.ok(Object.isFrozen(rules));
  assert.equal(rules.length, 34);
  assert.equal(new Set(rules.map(r => r.service)).size, 7);
  const keys = new Set(), apiKeys = new Set();
  for (const rule of rules) {
    const {service, sku, unit, apiService, product, apiSku, meter, apiUnit} = rule;
    const fields = {service, sku, unit, apiService, product, apiSku, meter, apiUnit};
    for (const value of Object.values(fields)) {
      assert.equal(typeof value, "string");
      assert.ok(value && value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value));
    }
    assert.ok(Object.isFrozen(rule));
    assert.ok(sku.length <= 80 && unit.length <= 48);
    assert.ok(profiles[service].unit === unit || components[service]?.some(c => !c.service && c.unit === unit),
      `${service} / ${unit}`);
    if (service === "Bastion") fields.global = true;
    if (service === "Microsoft Sentinel") {
      const retention=unit==="GB-month analytics retention";
      fields.productId=retention?"DZH318Z0BQD2":"DZH318Z0CF6H";
      if (retention) fields.regionalPair=true;
      if (meter==="Graph") {
        fields.multiplier=unit==="graph build-second"?49:6;
        fields.priceUnits=3600;
      }
      assert.ok(rule.usageNote.length>40);
      fields.usageNote=rule.usageNote;
    }
    assert.deepEqual(rule, fields);
    keys.add(JSON.stringify([service, sku, unit]));
    // Different workspace guides can reference the same underlying meter.
    apiKeys.add(JSON.stringify([service, apiService, product, apiSku, meter]));
  }
  assert.equal(keys.size, rules.length);
  // Build and query seconds share the Graph meter at distinct core counts.
  assert.equal(apiKeys.size, rules.length-1);
});

test("Prometheus ingestion and query samples are separate 10-million packs", () => {
  const p = profiles["Managed Prometheus"];
  const ingestion = offer(p.name, p.sku, p.unit);
  const query = offer(p.name, "PromQL queries", "10M query samples");
  assert.equal(ingestion.meter, "Metrics ingestion Metric samples");
  assert.equal(query.meter, "Prometheus Metrics Queries Metric samples");
  for (const meter of [ingestion, query]) {
    assert.equal(meter.apiUnit, "10M");
    assert.equal(meter.apiService, "Azure Monitor");
    assert.equal(meter.product, "Azure Monitor");
  }
});

test("workspace logs use explicit plans, separate export and long-term storage without legacy Enterprise pricing", () => {
  for (const name of ["Monitor", "Log Analytics", "Application Insights"]) {
    const archive = offer(name, "Workspace long-term retention without Sentinel data lake", "GB-month retained");
    assert.equal(archive.apiService, "Azure Monitor");
    assert.equal(archive.apiUnit, "1 GB/Month");
    assert.equal(archive.meter, "Data Archive");
    if (name === "Application Insights") continue;
    for (const plan of ["Auxiliary Logs", "Basic Logs"]) {
      const ingestion = offer(name, plan + " ingestion without Sentinel", "GB");
      assert.equal(ingestion.apiUnit, "1 GB");
      assert.equal(ingestion.meter, plan + " Data Ingestion");
      assert.equal(ingestion.apiSku, plan);
    }
    const exported = offer(name, "Workspace data export", "GB exported");
    assert.equal(exported.apiUnit, "1 GB");
    assert.equal(exported.meter, "Log Analytics data export Data Exported");
  }
  assert.ok(!rules.some(r => r.apiSku === "Enterprise" && r.apiService === "Application Insights"));
  assert.ok(!rules.some(r => r.meter.includes("Capacity Reservation")));
});

test("Backup distinguishes one sized protection unit from independently billed vault storage", () => {
  assert.ok(!rules.some(r => r.service === "Backup" && r.sku === profiles.Backup.sku));
  const files = offer("Backup", "Azure Files operational, over 250 through 500 GB per account", "instance-month");
  assert.equal(files.apiUnit, "1/Month");
  assert.equal(files.meter, "Azure Files Protected Instance");
  for (const sku of ["Standard", "Azure Files Vaulted"]) {
    for (const copy of ["LRS", "ZRS", "GRS", "RA-GRS"]) {
      const storage = offer("Backup", sku + " " + copy + " vault storage", "GB-month of backup");
      assert.equal(storage.apiSku, sku);
      assert.equal(storage.apiUnit, "1 GB/Month");
      assert.equal(storage.meter, `${sku} ${copy} Data Stored`);
    }
  }
  assert.ok(!rules.some(r => r.service === "Backup" && r.apiSku === "Archive"));
});

test("simplified Sentinel and data lake storage, processing, scans and compute use independent meters", () => {
  const p = profiles["Microsoft Sentinel"];
  const analytics = offer(p.name, p.sku, p.unit);
  assert.equal(analytics.apiSku, "Pay-as-you-go");
  assert.equal(analytics.meter, "Pay-as-you-go Analysis");
  assert.equal(analytics.apiUnit, "1 GB");
  const meters = [
    ["Data lake ingestion", "GB lake-only ingestion", "Data lake ingestion Data Processed", "1 GB"],
    ["Data lake processing", "GB lake-only processing", "Data processing Data Processed", "1 GB"],
    ["Data lake storage", "compressed GB-month", "Data lake storage Data Stored", "1 GB/Month"],
    ["Data lake query", "GB scanned", "Data lake query Data Analyzed", "1 GB"],
    ["Advanced Data Insights", "compute-hour", "Advanced Data Insights", "1 Hour"],
    ["Custom graph build", "graph build-second", "Graph", "1 Hour"],
    ["Custom graph query", "billed graph query-second", "Graph", "1 Hour"]
  ];
  for (const [sku, unit, meter, apiUnit] of meters) {
    const rule = offer(p.name, sku, unit);
    assert.equal(rule.apiService, "Sentinel");
    assert.equal(rule.meter, meter);
    assert.equal(rule.apiUnit, apiUnit);
  }
  const retained=offer(p.name,"Analytics retention after 90 days","GB-month analytics retention");
  assert.equal(retained.apiService,"Log Analytics");
  assert.equal(retained.apiSku,"Analytics Logs");
  assert.equal(retained.meter,"Analytics Logs Data Retention");
  assert.equal(retained.apiUnit,"1 GB/Month");
});

test("Bastion prices the host and any units above the included pair independently", () => {
  const base = offer("Bastion", profiles.Bastion.sku, "host-hour");
  assert.equal(base.meter, "Standard Gateway");
  const bastion = rules.filter(r => r.service === "Bastion");
  assert.equal(bastion.length, 5);
  for (const r of bastion) {
    assert.equal(r.apiUnit, "1 Hour");
    assert.equal(r.global, true);
    assert.equal(r.apiService, "Azure Bastion");
    if (r.unit === "instance-hour") {
      assert.notEqual(r.apiSku, "Basic");
      assert.equal(r.meter, r.apiSku + " Additional Gateway");
    } else {
      assert.equal(r.unit, "host-hour");
      assert.equal(r.meter, r.apiSku + " Gateway");
    }
  }
});

// Exercise the same lookup validation and allowance handling as the live helper
// with deliberately fictional prices and dates, without making any requests.
test("operations quotes apply in billed units and preserve usage, counts and row allowances", () => {
  const retail = require("./docs/plan-retail.js");
  const checkedAt = "2026-01-01T12:00:00Z", now = Date.parse(checkedAt);
  // Net-only Sentinel retention and graph time have their own billing cases.
  const flat=rules.filter(r=>!r.priceUnits && r.unit!=="GB-month analytics retention");
  const inputs = flat.map(({service, sku, unit, global}, index) => ({
    id: "row-" + index, name: service, service, sku, unit,
    region: global ? "Global" : "eastus",
    quantity: 4, usage: 12, usageBasis: "combined", included: 3,
    source: "missing", rate: null
  }));
  const results = flat.map((rule, i) => {
    const request = retail.request(inputs[i]);
    const sample = {
      serviceName: rule.apiService, productName: rule.product, skuName: rule.apiSku,
      ...(rule.productId?{productId:rule.productId}:{}),
      meterName: rule.meter, unitOfMeasure: rule.apiUnit,
      armRegionName: request.region,
      type: "Consumption", currencyCode: "USD", isPrimaryMeterRegion: true,
      meterId: `00000000-0000-0000-0000-${String(i).padStart(12,"0")}`,
      tierMinimumUnits: 0, unitPrice: 0.25, retailPrice: 0.25, effectiveStartDate: checkedAt
    };
    const select = (...Items) => retail.select(request, {
      Count: Items.length, Items, NextPageLink: null, BillingCurrency: "USD",
      CustomerEntityType: "Retail", CustomerEntityId: "Default"
    }, checkedAt, now);
    assert.throws(() => select(sample, {...sample, tierMinimumUnits: 100}));
    assert.throws(() => select({...sample, unitOfMeasure: "different"}));
    assert.throws(() => select({...sample, isPrimaryMeterRegion: false}));
    assert.throws(() => select({...sample, armRegionName: "wrong"}));
    return select(sample);
  });
  const preview = retail.preview(inputs, {kind: retail.resultsKind, results}, now);
  assert.equal(preview.matched.length, flat.length);
  const rows = retail.apply(inputs, preview.matched, now);
  const estimate = model.calculate({name:"Fictional exercise", budget:null, rows});
  for (const [i, row] of estimate.rows.entries()) {
    assert.equal(row.matchedMeter, results[i].item.meterId);
    assert.equal(row.source, "lookup");
    assert.equal(row.quantity, 4);
    assert.equal(row.gross, 12);
    assert.equal(row.included, 3);
    assert.equal(row.billed, 9);
    assert.equal(row.cost, 225);
  }
});
