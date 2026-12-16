"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const rules = require("./docs/retail-specialty.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");

const cassandra = "Managed Instance for Apache Cassandra";
const pools = "NetApp Files", recovery = "Site Recovery";
const now = Date.parse("2026-04-01T00:00:00Z");
const total = rows => model.calculate({name:"Synthetic storage and recovery", budget:null, rows}).total;

test("specialty offers expose distinct retail requests without stored prices", () => {
  const browser = {};
  runInNewContext(readFileSync(require.resolve("./docs/retail-specialty.js"), "utf8"), browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.RetailSpecialty)), rules);
  assert.ok(Object.isFrozen(rules));
  const queries = new Set();
  for (const rule of rules) {
    assert.ok(Object.isFrozen(rule));
    assert.ok(retail.options(rule.service).includes(rule));
    const allowed = ["service", "sku", "unit", "apiService", "product", "apiSku", "meter", "apiUnit"];
    if (rule.global) allowed.push("global");
    assert.deepEqual(Object.keys(rule).sort(), allowed.sort());
    const region = rule.service === recovery ? "Global" : "eastus";
    queries.add(retail.url(retail.request({...rule, region})));
    assert.throws(() => retail.request({...rule, region:region === "Global" ? "eastus" : "Global"}));
  }
  assert.equal(queries.size, 15);
  assert.equal(queries.size, rules.length);
});

// Use independent expected public dimensions and fictional rates.
function price(service, sku, unit, usage, rate, [skuName, meterName, unitOfMeasure], quantity = 1) {
  const serviceName = "Azure " + service;
  const productName = service === cassandra ? serviceName + " - Compute" : serviceName;
  const region = service === recovery ? "Global" : "eastus";
  const id = rules.findIndex(rule => rule.service === service && rule.sku === sku && rule.unit === unit) + 1;
  assert.ok(id, sku);
  const row = {id:"row-" + id, name:sku, service, sku, unit, region, quantity, usage, included:0};
  const item = {serviceName, productName, skuName, meterName, unitOfMeasure, armRegionName:region,
    meterId:"00000000-0000-4000-b000-" + String(id).padStart(12,"0"), isPrimaryMeterRegion:true,
    currencyCode:"USD", type:"Consumption", effectiveStartDate:"2026-03-01T00:00:00Z",
    retailPrice:rate, unitPrice:rate, tierMinimumUnits:0};
  const read = (...Items) => retail.read(row, JSON.stringify({
    Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"
  }), now);
  assert.throws(() => read({...item, isPrimaryMeterRegion:false}), /primary/i);
  assert.throws(() => read({...item, unitOfMeasure:"other"}), /differs/);
  assert.throws(() => read({...item, meterName:skuName === "P30" ? "P30 Disk Mount" : "other"}), /differs/);
  assert.throws(() => read(item, {...item, tierMinimumUnits:1}));
  return {...row, ...read(item)};
}

test("Site Recovery prices the average after each VM's own exemption in Global", () => {
  // A previously paid VM and another with 15 exempt days remaining.
  const row = price(recovery, "VM replicated to Azure after its first 31 days", "instance-month",
    (30 + 15) / 30, 2.5, ["Azure", "VM Replicated to Azure", "1/Month"]);
  assert.equal(total([row]), 375);
  assert.throws(() => retail.request({...row, region:"eastus"}), /Global/);
});

test("managed Cassandra counts one P30 per node and only the extra backup copy", () => {
  const disks = price(cassandra, "P30 disk (count once across disk rows)", "disk-month",
    1, 0.25, ["P30", "P30 Disk", "1/Month"], 3);
  const backup = price(cassandra, "Backup beyond two included copies", "GB-month of backup",
    (3 - 2) * 500, 0.015, ["Backup", "Backup Data Stored", "1 GB/Month"]);
  assert.equal(total([disks, backup]), 825);
  assert.throws(() => retail.request({...backup, unit:"GiB-month of backup"}));
  assert.throws(() => retail.request({...disks, sku:"D2s v4", unit:"node-hour"}), /quote/);
});

test("NetApp bills hourly single and double encrypted pools without an assumed month length", () => {
  for (const tier of ["Standard", "Premium", "Ultra"]) {
    for (const name of [tier, tier + " Double Encrypted"]) {
      // A pool resized after 4 hours. Include unallocated capacity.
      const pool = price(pools, name + " capacity pool", "GiB-hour", 1024 * 4 + 2048 * 3,
        0.002, [name, name + " Capacity", "1 GiB/Hour"]);
      assert.equal(total([pool]), 2048);
      assert.throws(() => retail.request({...pool, unit:"GiB-month"}), /quote/);
    }
  }
  const flexible = "Flexible Service Level";
  const capacity = price(pools, "Flexible capacity pool", "GiB-hour", 1024 * 4, 0.002,
    [flexible, "Flexible Service Level Capacity", "1 GiB/Hour"], 2);
  const throughput = price(pools, "Flexible throughput above 128 MiB/s per pool", "MiB/s-hour above baseline",
    (160 - 128) * 4, 0.01, [flexible, "Flexible Service Level Throughput MiBps", "1/Hour"], 2);
  assert.equal(total([capacity, throughput]), 1894);
});

test("NetApp removes the cool share once and keeps movement, backup and restore units distinct", () => {
  const cool = "Standard Storage with Cool Access", coolHours = 512 * 4;
  const rows = [
    price(pools, "Standard capacity pool", "GiB-hour", 2048 * 8 - coolHours, 0.001,
      ["Standard", "Standard Capacity", "1 GiB/Hour"]),
    price(pools, "Cool capacity removed from hot pool", "GiB-hour of cool storage", coolHours, 0.00025,
      [cool, "Standard Storage with Cool Access Capacity", "1 GiB/Hour"]),
    price(pools, "Cool access transfers in both directions", "GiB moved between tiers", 10 + 6, 0.01,
      [cool, "Standard Storage with Cool Access Data Transfer", "1 GiB"]),
    price(pools, "Backup", "GiB-month of backup", 80, 0.25, ["Backup", "Backup Capacity", "1 GiB/Month"]),
    price(pools, "Volume restore", "GiB restored", 40, 0.5, ["Volume Restore", "Volume Restore Capacity", "1 GiB"])
  ];
  assert.equal(total(rows), 5501);
  assert.throws(() => retail.request({...rows[1], unit:"GiB-month of cool storage"}));
  assert.throws(() => retail.request({...rows[2], unit:"GiB replicated"}));
});
