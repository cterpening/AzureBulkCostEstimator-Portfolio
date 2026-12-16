"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("./docs/retail-connectivity.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const now = Date.parse("2026-06-15T00:00:00.000Z");
const plan = rows => ({name:"Fictional public meters", budget:null, rows});
const offer = meter => rules.find(r => r.meter === meter);
const row = (r, usage, id = "r1") => ({
  id, name:id, region:"Global", service:r.service, sku:r.sku, unit:r.unit,
  usage, quantity:1, included:0, source:"missing", rate:null,
  ...(r.thresholds ? {scope:"Local group " + r.sku} : {})
});
function response(r, bands) {
  const Items = bands.map(([tierMinimumUnits, unitPrice]) => ({
    serviceName:r.apiService, productName:r.product, skuName:r.apiSku, meterName:r.meter,
    unitOfMeasure:r.apiUnit, meterId:"12345678-1234-4234-8234-000000000001", type:"Consumption",
    currencyCode:"USD", isPrimaryMeterRegion:true, armRegionName:"Global",
    tierMinimumUnits, effectiveStartDate:"2026-06-01T00:00:00Z", retailPrice:unitPrice, unitPrice
  }));
  return {Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"};
}
const price = (draft, data) => ({...draft, ...retail.read(draft, JSON.stringify(data), now)});

test("connectivity filters require the verified Global meter and units", () => {
  const globalRules = rules.filter(r => r.service !== "DDoS Protection");
  assert.equal(globalRules.length, 26);
  assert.equal(new Set(rules.map(r => r.meter)).size, rules.length-2);
  assert.equal(new Set(rules.map(r => r.meter+" / "+r.unit)).size, rules.length);
  for (const r of globalRules) {
    const draft = row(r, 1);
    assert.equal(r.global, true);
    assert.ok(retail.options(r.service).includes(r));
    assert.throws(() => retail.request({...draft, region:"eastus"}), /Global/);
    const bands = [[0, r.freeFirst ? 0 : 1], ...(r.thresholds || []).map(q => [q, 1])];
    const data = response(r, bands);
    const priced = price(draft, data);
    assert.equal(priced.source, "lookup");
    assert.deepEqual(files.open(files.save(plan([priced])), now).project.rows, [priced]);
    for (const patch of [{isPrimaryMeterRegion:false}, {armRegionName:"eastus"}, {meterName:"Other"},
      {skuName:"Other"}, {unitOfMeasure:"Other"}]) {
      const changed = structuredClone(data);
      Object.assign(changed.Items.at(-1), patch);
      assert.throws(() => price(draft, changed), r.meter);
    }
  }
});

test("Gen2 Maps bills thousands of transactions and keeps tile and non-tile grants separate", () => {
  const rows = [];
  for (const [meter, free] of [
    ["Location Insights Routing", 1], ["Location Insights Traffic", 1], ["Location Insights Weather", 1],
    ["Location Insights Geolocation", 5], ["Location Insights Search", 5], ["Location Insights Timezone", 5],
    ["Maps Traffic Tiles", 5], ["Maps Base Map Tiles", 5], ["Maps Imagery Tiles", 1],
    ["Maps Weather Tiles", 1], ["Maps Static Map Images", 1]
  ]) {
    const rule = offer(meter);
    assert.equal(rule.apiUnit, "1K");
    const data = response(rule, [[free, 2], [0, 0]]);
    // Across two rows, 125 transactions above this meter's allowance.
    for (const usage of [free, 0.125]) {
      rows.push(price(row(rule, usage, "r" + rows.length), data));
    }
  }
  const totals = model.calculate(plan(rows.reverse()));
  assert.equal(totals.pricingGroups.length, 11);
  assert.equal(totals.total, 11 * 25);
  assert.ok(totals.pricingGroups.every(group => group.billed === "0.125"));
  assert.equal(offer("Location Insights Routing").sku, "Gen2 routing");
  assert.equal(offer("Maps Traffic Tiles").unit, "1K traffic tile transactions");
  assert.equal(offer("Location Insights Traffic").unit, "1K traffic transactions");
});

test("Connection Monitor needs all four paid tiers on the same meter", () => {
  const r = offer("Standard Connection Monitor Test");
  assert.equal(r.unit, "test-month");
  const data = response(r, [[750010, 0.02], [10, 0.04], [1000010, 0.01], [240010, 0.03], [0, 0]]);
  const a = row(r, 600010, "a"), b = row(r, 400003, "b");
  const rows = [price(a, data), price(b, data)];
  const expected = 240000 * 4 + 510000 * 3 + 250000 * 2 + 3;
  assert.equal(model.calculate(plan(rows)).total, expected);
  assert.equal(model.calculate(plan(rows.reverse())).total, expected);
  assert.throws(() => price({...b, scope:""}, data), /pricing group/);
  assert.throws(() => price(a, {...data, Items:data.Items.slice(1), Count:4}), /tier/);
  data.Items[1].meterId = "12345678-1234-4234-8234-000000000002";
  assert.throws(() => price(a, data), /meter IDs/);
});

test("flow log collection, diagnostic checks and traffic processing have different allowances", () => {
  const rows = [];
  for (const [meter, free] of [
    ["Standard VNet Flow Logs Collected", 5], ["Standard Network Logs Collected", 5],
    ["Standard Diagnostic Tool API", 1000]
  ]) {
    const r = offer(meter);
    const data = response(r, [[0, 0], [free, 0.25]]);
    for (const usage of [free - 1, 4]) rows.push(price(row(r, usage, "r" + rows.length), data));
  }
  for (const meter of ["Standard Traffic Analytics Processing", "Standard Traffic Analytics Processing at 10-Minute Interval"]) {
    const r = offer(meter);
    assert.equal(r.unit, "GB processed");
    rows.push(price(row(r, 2, "r" + rows.length), response(r, [[0, 0.50]])));
  }
  assert.equal(model.calculate(plan(rows)).total, 3 * 75 + 2 * 100);
});

test("separate daily SignalR capacity and excess, policy fees and gateway scaling retain their units", () => {
  const rows = [];
  for (const [meter, unit, usage] of [
    ["Standard Unit", "unit-day", 2.5], ["Premium Unit", "unit-day", 3.5],
    ["Standard Message", "million excess outbound messages", 0.25],
    ["Premium Message", "million excess outbound messages", 0.75],
    ["Policy analytics Deployment", "policy-hour", 17],
    ["Standard Policy per Region", "policy-region-month", 2],
    ["Secured Virtual Hub with 3rd Party Integration Deployment", "integrated hub-hour", 10],
    ["ErGwScale Unit", "scale unit-hour", 24]
  ]) {
    const r = offer(meter);
    assert.equal(r.unit, unit);
    rows.push(price(row(r, usage, "r" + rows.length), response(r, [[0, 2]])));
  }
  assert.equal(model.calculate(plan(rows)).total, 60 * 200);
  assert.throws(() => retail.request({...rows[4], unit:"policy-month"}), /quote/);
  const hourly=offer("Policy analytics Deployment");
  const month=rules.find(r=>r.unit==="policy-month");
  const data=response(hourly,[[0,0.012345]]);
  assert.equal(month.sku,"Policy Analytics (730 h)");
  assert.equal(month.multiplier,730);
  const run=r=>model.calculate(plan([price(r,data)])).total;
  assert.equal(run(row(hourly,730)),901);
  assert.equal(run(row(month,1)),901);
  assert.throws(() => retail.request({...rows[7], unit:"circuit-month"}), /supported SKU/);
});
