"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {profiles} = require("./docs/plan-services.js");
const components = require("./docs/plan-components.js");
const model = require("./docs/plan-model.js");
const rules = require("./docs/retail-integration.js");
const retail = require("./docs/plan-retail.js");

test("integration selectors are read-only, price-free and tied to distinct guide units", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync("docs/retail-integration.js", "utf8"), browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.RetailIntegration)), rules);
  assert.ok(Object.isFrozen(rules));
  const alternatives = new Set([
    "API Management|additional gateway unit-hour", "API Management|gateway unit-hour", "Event Hubs|processing unit-hour", "Event Hubs|capacity unit-hour",
    "Service Bus|messaging unit-hour", "Relay|listener-hour"
  ]);
  const meters = new Set(), inputs = new Set();
  for (const r of rules) {
    const fields = ["service", "sku", "unit", "apiService", "product", "apiSku", "meter", "apiUnit"];
    for (const field of fields) assert.ok(r[field] && r[field] === r[field].trim(), field);
    if (r.multiplier) fields.push("multiplier");
    if (r.global) fields.push("global");
    if (r.regionalPair) fields.push("regionalPair");
    if (r.zone) fields.push("zone");
    if (r.productId) fields.push("productId");
    if (r.usageNote) fields.push("usageNote");
    if (r.siblingUnit) fields.push("siblingUnit");
    if (r.blockedRegions) fields.push("blockedRegions");
    assert.deepEqual(Object.keys(r).sort(), fields.sort());
    assert.ok(Object.isFrozen(r));
    assert.ok(r.sku.length <= 80);
    assert.ok(retail.options(r.service).includes(r), r.service);
    const extras = components[r.service] || [];
    assert.ok(alternatives.has(r.service + "|" + r.unit) || r.unit === profiles[r.service].unit ||
      extras.some(c => !c.service && c.unit === r.unit), r.unit);
    inputs.add(JSON.stringify([r.service, r.sku, r.unit]));
    meters.add(JSON.stringify([r.apiService, r.product, r.apiSku, r.meter, r.apiUnit]));
  }
  assert.equal(inputs.size, rules.length);
  assert.equal(meters.size, rules.length);
});

// Generate fictional offers in memory. Never query the network from a test.
const at = Date.parse("2026-05-01T00:00:00Z");
const id = "00000000-0000-4000-8000-000000000007";
const region = rule => rule.zone || (rule.global ? "Global" : "eastus");
function offer(rule) {
  return {
    serviceName:rule.apiService, productName:rule.product, skuName:rule.apiSku,
    meterName:rule.meter, unitOfMeasure:rule.apiUnit, armRegionName:region(rule),
    ...(rule.productId ? {productId:rule.productId} : {}),
    isPrimaryMeterRegion:true, type:"Consumption", currencyCode:"USD",
    effectiveStartDate:"2026-01-01T00:00:00Z", meterId:id, tierMinimumUnits:0,
    retailPrice:0.125, unitPrice:0.125
  };
}

function read(rule, ...Items) {
  const row = {service:rule.service, sku:rule.sku, unit:rule.unit, region:region(rule)};
  const response = {BillingCurrency:"USD", CustomerEntityType:"Retail", CustomerEntityId:"Default",
    Count:Items.length, NextPageLink:null, Items};
  return retail.read(row, JSON.stringify(response), at);
}

test("each selector requires exactly one matching primary Consumption meter and unit", () => {
  for (const rule of rules) {
    const item = offer(rule);
    const quote = read(rule,item);
    assert.equal(quote.source,"lookup");
    assert.equal(quote.matchedMeter,id);
    assert.equal(quote.rate,0.125 * (rule.multiplier || 1));
    assert.throws(() => retail.request({...rule,region:rule.global ? "eastus" : "Global"}));
    assert.throws(() => read(rule,item,item));
    assert.throws(() => read(rule,item,{...item,tierMinimumUnits:1}));
    for (const mismatch of [{isPrimaryMeterRegion:false},{currencyCode:"EUR"},{type:"Reservation"},
      {tierMinimumUnits:1},{armRegionName:"westus2"},{meterName:rule.meter+" Other"},
      {skuName:rule.apiSku+" Other"},{productName:rule.product+" Other"},{unitOfMeasure:"unexpected"}]) {
      assert.throws(() => read(rule,{...item,...mismatch}), rule.meter);
    }
  }
});

const forService = service => rules.filter(r=>r.service === service);

test("Global Event Hubs prices namespace capacity, billable ingress and optional Standard Capture", () => {
  const options = forService("Event Hubs").filter(r=>r.global);
  const standard = options.filter(r=>r.apiSku==="Standard");
  assert.equal(standard.find(r=>r.sku===profiles["Event Hubs"].sku).unit,"throughput unit-hour");
  assert.deepEqual(options.filter(r=>r.apiSku==="Basic").map(r=>r.meter),
    ["Basic Throughput Unit","Basic Ingress Events"]);
  // Two throughput units for ten hours with Capture on for three. Two
  // million 96 KB sends produce four million billable 64 KB events.
  const inputs = {
    "Standard Throughput Unit":[2,10,"throughput unit-hour","1 Hour"],
    "Standard Ingress Events":[1,4,"million ingress events","1M"],
    "Standard Capture":[2,3,"capture throughput unit-hour","1 Hour"]
  };
  const rows = standard.map((r,index)=>{
    const [quantity,usage,unit,apiUnit] = inputs[r.meter];
    assert.deepEqual([r.unit,r.apiUnit],[unit,apiUnit]);
    return {id:"hub-"+index,name:r.sku,service:r.service,sku:r.sku,unit,quantity,usage,
      included:0,region:"Global",...read(r,offer(r))};
  });
  assert.equal(model.calculate({name:"Synthetic",budget:null,rows}).total,375);
});

test("Service Bus alternatives and Relay hours never supply a Standard fee or transfer price", () => {
  const bus = forService("Service Bus");
  assert.deepEqual(bus.map(r=>[r.apiSku,r.unit,r.apiUnit,r.regionalPair]),[
    ["Basic","million operations","1M",true],["Premium","messaging unit-hour","1/Hour",true]
  ]);
  const [relay] = forService("Relay");
  assert.deepEqual([relay.apiService,relay.unit,relay.apiUnit,relay.regionalPair],
    ["Service Bus","listener-hour","1 Hour",true]);
  for (const rule of [...bus,relay]) {
    const local = offer(rule), global = {...local,armRegionName:"Global"};
    assert.throws(()=>retail.request({...rule,region:"Global"}), /exact ARM region/);
    assert.throws(()=>read(rule,global));
    const files=require("./docs/plan-files.js");
    const old={name:"Legacy quote",id:"one",service:rule.service,sku:rule.sku,region:"Global",unit:rule.unit,
      rate:0.125,source:"lookup",checkedAt:new Date(at).toISOString(),matchedMeter:id,usage:10,quantity:1,included:0};
    const plan={name:"Legacy",rows:[old],budget:null};
    const restored=files.open(files.save(plan,plan),at);
    assert.equal(restored.project.rows[0].rate,null);
    assert.equal(restored.project.rows[0].previousRate.reason,"unverified");
    assert.equal(restored.baseline.rows[0].rate,old.rate);
    const matched=read(rule,global,{...local,isPrimaryMeterRegion:false});
    assert.equal(matched.primaryRegion,"Global");
    assert.equal(matched.rate,local.unitPrice);
    const regional={...local, meterId:id.slice(0,-1)+"9", retailPrice:0.85,unitPrice:0.85};
    assert.equal(read(rule,global,regional).rate,0.85);
  }
  assert.throws(()=>read(relay,{...offer(relay),unitOfMeasure:"1/Month"}));
  assert.throws(()=>read(relay,{...offer(relay),meterName:"Hybrid Connections Data Transfer"}));
  for (const service of ["Service Bus","Relay"]) {
    const {sku,unit} = profiles[service];
    assert.throws(()=>retail.request({service,sku,unit,region:"Global"}));
  }
});

test("v2 first gateway and Event Hubs capacity cannot stand in for the guide defaults", () => {
  const gateway = forService("API Management").filter(r=>r.apiSku.endsWith(" v2") && r.unit==="gateway unit-hour");
  assert.equal(gateway.length,3);
  assert.deepEqual(gateway.map(r=>r.meter),["Basic v2 Unit","Standard v2 Unit","Premium v2 Unit"]);
  for (const rule of gateway) {
    assert.equal(rule.sku,rule.apiSku+" first unit only");
    assert.equal(rule.unit,"gateway unit-hour");
    assert.equal(rule.apiUnit,"1 Hour");
    assert.throws(() => read(rule,{...offer(rule),meterName:rule.apiSku+" Secondary Unit"}));
  }
  assert.match(gateway[0].usageNote,/Basic v2 calls/);
  assert.match(gateway[1].usageNote,/Standard v2 calls/);
  const hubs = forService("Event Hubs");
  assert.equal(hubs.find(r=>r.unit==="processing unit-hour").meter,"Premium Processing Unit");
  assert.equal(hubs.find(r=>r.unit==="capacity unit-hour").meter,"Dedicated Capacity Unit");
  for (const rule of hubs.filter(r=>r.apiSku==="Premium" || r.apiSku==="Dedicated")) {
    assert.notEqual(rule.unit,"throughput unit-hour");
    assert.notEqual(rule.unit,"million ingress events");
  }
});

test("App Configuration prices only net excess and scales 1K Developer charges to 10K", () => {
  const options = forService("App Configuration");
  const dev = options.find(r=>r.meter==="Developer Overage Operations");
  assert.deepEqual([dev.unit,dev.apiUnit,dev.multiplier],["10K excess store requests","1K",10]);
  const premium = options.find(r=>r.meter==="Premium Replica Overage Operations");
  assert.deepEqual([premium.unit,premium.apiUnit],["10K excess replica requests","10K"]);
  assert.equal(premium.multiplier,undefined);
  const replica = options.find(r=>r.meter==="Standard Replica Overage Operations");
  assert.deepEqual([replica.unit,replica.apiUnit,replica.global],["10K excess replica requests","10K",true]);
  assert.match(replica.sku,/200,000\/day per replica/);
  assert.match(options.find(r=>r.meter==="Premium Instance").sku,/replica included/);
  assert.match(options.find(r=>r.meter==="Premium Replica Instance").sku,/additional replica/);
  const quantity = 1;
  const usage = Math.max(23000 - 3000,0) / 10000;
  const row = {id:"dev",name:"Excess",quantity,usage,included:0,service:dev.service,sku:dev.sku,
    unit:dev.unit,region:region(dev),...read(dev,offer(dev))};
  assert.equal(model.calculate({name:"Example",budget:null,rows:[row]}).total,250);
});

test("Web PubSub keeps free unit labels and excess outbound equivalents out of paid capacity", () => {
  const pubsub = forService("Web PubSub");
  const primary = pubsub.find(r=>r.sku===profiles["Web PubSub"].sku);
  assert.deepEqual([primary.meter,primary.apiUnit],["Standard Unit","1/Day"]);
  assert.throws(() => read(primary,{...offer(primary),meterName:"Standard Unit - Free"}));
  for (const tier of ["Standard","Premium"]) {
    const extra = pubsub.find(r=>r.unit==="million excess equivalent messages" && r.apiSku===tier);
    assert.match(extra.sku,/excess/);
    assert.equal(extra.apiUnit,"1M");
    assert.equal(extra.meter,tier+" Message");
  }
});

test("Standard Fluid Relay distinguishes the two traffic directions, time and session storage", () => {
  const standard = forService("Fluid Relay").filter(r=>r.apiSku==="Standard");
  assert.deepEqual(Object.fromEntries(standard.map(r=>[r.unit, [r.meter,r.apiUnit]])),{
    "million inbound operations":["Standard Operations In","1M"],
    "million outbound operations":["Standard Operations Out","1M"],
    "million client connectivity minutes":["Standard Client Connectivity Minutes","1M"],
    "GB-month of session data":["Standard Storage","1 GB/Month"]
  });
  const units = {"million inbound operations":3,"million outbound operations":9,
    "million client connectivity minutes":1.2,"GB-month of session data":8};
  const rows = standard.map((r,index)=>({
    id:"fluid-" + index,name:r.sku,quantity:1,usage:units[r.unit],included:0,region:region(r),
    service:r.service,sku:r.sku,unit:r.unit,...read(r,offer(r))
  }));
  // The total sums four independently rounded fictional charges.
  assert.equal(model.calculate({name:"Synthetic",budget:null,rows}).total,266);
});
