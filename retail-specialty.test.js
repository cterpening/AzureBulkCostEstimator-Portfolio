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
    if (rule.service==="Machine Learning") allowed.push("productId","armSkuName");
    if (rule.global) allowed.push("global");
    if (rule.blockedRegions) allowed.push("blockedRegions");
    if (rule.usageNote) allowed.push("usageNote");
    if (rule.regionalPair) {
      assert.equal(rule.service,"Defender for Cloud");
      if (rule.pairRegion) {
        assert.equal(rule.pairRegion,"eastus");
        allowed.push("pairRegion");
      } else assert.equal(rule.global,"also");
      allowed.push("regionalPair");
    }
    if (rule.fullMonth) {
      assert.equal(rule.service,"Defender for Cloud");
      assert.equal(rule.multiplier,730);
      allowed.push("fullMonth");
    }
    if (rule.multiplier) {
      assert.equal(rule.multiplier,730);
      assert.ok(rule.usageNote.includes("730"));
      allowed.push("multiplier");
    }
    assert.deepEqual(Object.keys(rule).sort(), allowed.sort());
    const region = rule.global === true ? "Global" : "eastus";
    queries.add(retail.url(retail.request({...rule, region})));
    if (rule.global==="also") {
      assert.equal(rule.service,"Defender for Cloud");
      assert.equal(retail.request({...rule,region:"Global"}).region,"Global");
    } else {
      assert.throws(() => retail.request({...rule, region:region === "Global" ? "eastus" : "Global"}));
    }
  }
  assert.equal(queries.size, 63 + 108);
  assert.equal(queries.size, rules.length-10);
});

test("managed replicas use precise Linux sizes and distinguish training from inference", () => {
  const row={id:"endpoint",name:"Image classifiers",service:"Machine Learning",sku:"Standard_NC4as_T4_v3",
    region:"eastus",unit:"endpoint node-hour",quantity:3,usage:19.75,included:0};
  const offer={serviceName:"Virtual Machines",serviceFamily:"Compute",productName:"Virtual Machines NCasT4 v3 Series",
    productId:"DZH318Z0DF49",armSkuName:row.sku,skuName:"NC4as T4 v3",meterName:"NC4as T4 v3",
    unitOfMeasure:"1 Hour",meterId:"00000000-0000-4000-b000-000000000001",isPrimaryMeterRegion:true,
    armRegionName:"eastus",currencyCode:"USD",type:"Consumption",effectiveStartDate:"2026-03-01T00:00:00Z",
    retailPrice:0.1,unitPrice:0.1,tierMinimumUnits:0};
  const read=(...Items)=>retail.read(row,JSON.stringify({Items,Count:Items.length,NextPageLink:null,
    BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"}),now);
  const priced={...row,...read(offer)};
  assert.equal(total([priced]),593); // 3 × 19.75 hours × $0.10, half-cent rounded once
  assert.equal(total([{...priced,usageBasis:"combined"}]),198);
  assert.match(new URL(retail.url(retail.request(row))).searchParams.get("$filter"),/armSkuName eq 'Standard_NC4as_T4_v3'/);
  for (const patch of [{meterName:"NC4asT4 v3"},{serviceFamily:"Other"},{armSkuName:"Standard_NC8as_T4_v3"},
      {productId:"another"},{productName:offer.productName+" Windows"},{skuName:"NC4as T4 v3 Spot"},
      {isPrimaryMeterRegion:false},{armRegionName:"eastus2"}]) assert.throws(()=>read({...offer,...patch}));
  assert.throws(()=>read(offer,offer));
  for (const sku of ["Standard_DS1_v2","Standard_D2as_v4","Standard_E2s_v3","Standard_NC6s_v3","Standard_D2s_v5"]) {
    assert.throws(()=>retail.request({...row,sku}),/quote/);
  }
  for (const region of ["saudiarabiaeast","southeastasia3","usgovvirginia","Global"]) {
    assert.throws(()=>retail.request({...row,region}));
  }
  assert.equal(retail.pricingRule({...row,sku:"Standard_NC16as_T4_v3"}).meter,"NC16asT4 v3");
  const review=require("./docs/plan-review.js");
  const training={...row,id:"training",unit:"node-hour",sku:"Standard_D2ds_v5"};
  const inference={...row,sku:training.sku};
  assert.ok(retail.linux(training) && !retail.linux(inference));
  const warn=other=>review.inspect([inference,other],now).items.filter(i=>i.overlap);
  assert.equal(warn(training).length,1);
  assert.equal(warn({...training,service:"Virtual Machines",unit:"hour"}).length,1);
  assert.equal(warn({...training,region:"westus"}).length,0);
  assert.equal(warn({...training,sku:"Standard_D4ds_v5"}).length,0);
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

test("Cassandra holds all three billing units in unlisted public regions", () => {
  const offers = rules.filter(r => r.service === cassandra);
  const blocked = offers[0].blockedRegions;
  assert.ok(Object.isFrozen(blocked));
  assert.equal(new Set(blocked).size, 13);
  assert.ok(blocked.includes("mexicocentral"));
  assert.ok(blocked.includes("saudiarabiaeast"));
  const empty = {service:cassandra, sku:"", unit:"node-hour", rate:null, source:"missing"};
  assert.equal(retail.alternatives({...empty,region:"eastus"}).length, 39);
  for (const region of blocked) {
    assert.equal(retail.alternatives({...empty,region}).length, 0);
    for (const rule of offers) {
      assert.equal(rule.blockedRegions, blocked);
      assert.throws(() => retail.request({...rule, region}), /quote/);
    }
  }
});

test("Cassandra uses the managed node-hour price once for each running node", () => {
  const nodes = rules.filter(r => r.service === cassandra && r.unit === "node-hour");
  assert.equal(nodes.length, 39);
  const rows = [
    ["D2s v4", "Standard D2s v4"],
    ["E4s v4", "Standard E4s v4"],
    ["DS13 v2", "DS13_v2"],
    ["D16s v4", "D16s_v4"],
    ["E20 v4", "E20_v4"],
    ["D4s v5", "Apache_Cassandra_Standard_D4s_v5"],
    ["E32as v5", "Apache_Cassandra_Standard_E32as_v5"],
    ["L16as v3", "Apache_Cassandra_Standard_L16as_v3"]
  ].map(([sku, apiSku]) => {
    const meter = apiSku.replace(/^Apache_Cassandra_/, "") + " vCore";
    return price(cassandra, sku, "node-hour", 12.5, 0.18, [apiSku, meter, "1 Hour"], 3);
  });
  // Three nodes per data center. CPU counts differ, the fictional rate is per whole node.
  assert.equal(total(rows), 8 * 675);
  for (const sku of ["D32s v4", "DS14 v2", "D2ads v5", "Standard_D2s_v4"]) {
    assert.throws(() => retail.request({...rows[0], sku}), /quote/);
  }
  // The underscore spelling identifies a different SKU with separate pricing.
  assert.throws(() => price(cassandra, "D2s v4", "node-hour", 1, 0.18,
    ["Standard_D2s_v4", "Standard_D2s_v4 vCore", "1 Hour"]), /differs/);
});

test("managed Cassandra counts every attached P30 and only the extra backup copy", () => {
  const disks = price(cassandra, "P30 disk (count once across disk rows)", "disk-month",
    1, 0.25, ["P30", "P30 Disk", "1/Month"], 3 * 4);
  const backup = price(cassandra, "Backup beyond two included copies", "GB-month of backup",
    (3 - 2) * 500, 0.015, ["Backup", "Backup Data Stored", "1 GB/Month"]);
  assert.equal(total([disks, backup]), 1050);
  assert.throws(() => retail.request({...backup, unit:"GiB-month of backup"}));
  assert.throws(() => retail.request({...disks, sku:"D2s v4", unit:"disk-month"}), /quote/);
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
