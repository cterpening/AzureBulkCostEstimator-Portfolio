"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("./docs/retail-edge.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");

const now = Date.parse("2026-09-01T00:00:00Z");
const plan = rows => ({name:"Zone 1 synthetic inventory", budget:null, rows});
const bySKU = name => rules.find(r => r.sku === name);
const draft = (r, id, usage) => ({
  id, name:id, service:r.service, region:"Zone 1", sku:r.sku, unit:r.unit, quantity:1,
  usage, included:0, rate:null, source:"missing", ...(r.thresholds ? {scope:"Group " + r.sku} : {})
});
function response(r, bands) {
  const Items = bands.map(([tierMinimumUnits, unitPrice]) => ({
    serviceName:r.apiService, productName:r.product, skuName:r.apiSku, meterName:r.meter,
    unitOfMeasure:r.apiUnit, meterId:"00000000-1234-4234-8234-" + String(rules.indexOf(r)).padStart(12, "0"),
    type:"Consumption", currencyCode:"USD", isPrimaryMeterRegion:true, armRegionName:"Zone 1",
    tierMinimumUnits, effectiveStartDate:"2026-08-01T00:00:00Z", retailPrice:unitPrice, unitPrice
  }));
  return {Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"};
}
const price = (input, data) => ({...input, ...retail.read(input, JSON.stringify(data), now)});
function flat(sku, id, usage, rate) {
  const rule = bySKU(sku);
  return price(draft(rule, id, usage), response(rule, [[0, rate]]));
}

test("each Zone 1 offer requires an explicit billing zone and the right product", () => {
  assert.equal(rules.length, 62);
  for (const r of rules) {
    const row = draft(r, "r", 2);
    assert.equal(r.zone, "Zone 1");
    assert.ok(retail.options(row.service).includes(r));
    const filter = new URL(retail.url(retail.request(row))).searchParams.get("$filter");
    assert.match(filter, /armRegionName eq 'Zone 1'/);
    for (const region of ["Global", "eastus", "Zone 2", ""]) {
      assert.throws(() => retail.request({...row, region}), /billing zone/);
    }
    const bands = [[0, 0.10], ...(r.thresholds || []).map(q => [q, 0.05])];
    const page = response(r, bands);
    const rated = price(row, page);
    assert.equal(model.calculate(plan([rated])).total, 20);
    const otherProduct = r.service === "Front Door" ? "Azure Front Door Service" : "ExpressRoute Direct";
    for (const patch of [{armRegionName:"Zone 2"}, {productName:otherProduct},
      {isPrimaryMeterRegion:false}, {unitOfMeasure:"1 Hour"}]) {
      const changed = structuredClone(page);
      Object.assign(changed.Items[0], patch);
      assert.throws(() => price(row, changed), r.meter);
    }
  }
});

test("provider circuits, metered outbound and Global Reach are independent charges", () => {
  const circuits = rules.filter(r => r.unit === "circuit-month");
  assert.equal(circuits.length, 36);
  assert.ok(circuits.every(r => r.product === "ExpressRoute" && r.apiUnit === "1/Month"));
  assert.equal(bySKU("Local 500 Mbps unlimited"), undefined);
  assert.equal(bySKU("Local 1 Gbps metered"), undefined);
  assert.equal(bySKU("Local 1 Gbps unlimited").meter, "Local Unlimited Data 1 Gbps Circuit");
  assert.equal(bySKU("Premium 10 Gbps metered").meter, "Premium Metered Data 10 Gbps Circuit");
  assert.equal(bySKU("Standard 1 Gbps metered").apiSku, "1 Gbps Metered Data");
  assert.equal(bySKU("1 Gbps metered outbound").unit, "GB metered outbound");
  const rows = [
    flat("Standard 1 Gbps metered", "circuit", 0.5, 100),
    flat("1 Gbps metered outbound", "out", 200, 0.4),
    flat("Global Reach 1 Gbps add-on", "reach", 0.5, 20),
    flat("Global Reach 1 Gbps inbound", "reach-in", 20, 0.1),
    flat("Global Reach 1 Gbps outbound", "reach-out", 50, 0.1)
  ];
  assert.equal(model.calculate(plan(rows)).total, 14700);
  assert.throws(() => retail.request({...rows[0], unit:rows[2].unit}));
  assert.throws(() => retail.request({...rows[1], unit:rows[4].unit}));
});

test("Front Door bills one base fee, request packs and each transfer direction separately", () => {
  for (const tier of ["Standard", "Premium"]) {
    const requests = bySKU(tier + " requests");
    const clients = bySKU(tier + " edge to client");
    assert.equal(requests.apiUnit, "10K");
    assert.equal(clients.meter, tier + " Data Transfer Out");
    assert.equal(bySKU(tier + " edge to origin").meter, tier + " Data Transfer In");
    const requestPage = response(requests, [[25000, 0.03], [0, 0.04], [500000, 0.01], [100000, 0.02]]);
    const clientPage = response(clients, [
      [10000, 0.06], [150000, 0.04], [50000, 0.05], [0, 0.07],
      [5000000, 0.01], [1000000, 0.02], [500000, 0.03]
    ]);
    const rows = [
      flat(tier + " base fee", "base", 0.25, 100),
      price(draft(requests, "req1", 25000), requestPage),
      price(draft(requests, "req2", 475001), requestPage),
      price(draft(clients, "gb1", 5000000), clientPage),
      price(draft(clients, "gb2", 3), clientPage),
      flat(tier + " edge to origin", "origin", 4, 0.1)
    ];
    const requestCents = 25000 * 4 + 75000 * 3 + 400000 * 2 + 1;
    const clientCents = 10000 * 7 + 40000 * 6 + 100000 * 5 + 350000 * 4 + 500000 * 3 + 4000000 * 2 + 3;
    const expected = 2500 + requestCents + clientCents + 40;
    assert.equal(model.calculate(plan(rows)).total, expected);
    const restored = files.open(files.save(plan([...rows].reverse())), now).project;
    assert.equal(model.calculate(restored).total, expected);
    assert.throws(() => price({...rows[1], scope:""}, requestPage), /pricing group/);
    requestPage.Items[0].tierMinimumUnits = 250000000;
    assert.throws(() => price(rows[1], requestPage), /tier/);
    clientPage.Items.pop();
    clientPage.Count--;
    assert.throws(() => price(rows[3], clientPage), /tier/);
  }
});

test("Front Door add-ons take invocation packs, excess seconds and CAPTCHA sessions", () => {
  const rows = [
    flat("Premium Edge Actions invocations", "calls", 1.5, 2),
    flat("Premium Edge Actions over 1 ms per invocation", "over", 10, 0.02),
    flat("Premium WAF CAPTCHA", "captcha", 0.75, 4)
  ];
  assert.equal(bySKU("Standard WAF CAPTCHA"), undefined);
  assert.deepEqual(rows.map(r => r.unit), ["million invocations", "excess execution second", "1K CAPTCHA sessions"]);
  assert.equal(model.calculate(plan(rows)).total, 620);
});
