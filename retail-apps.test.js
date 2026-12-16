"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {profiles} = require("./docs/plan-services.js");
const components = require("./docs/plan-review.js").allComponents;
const extras = require("./docs/retail-extras.js");
const model = require("./docs/plan-model.js");
const rules = require("./docs/retail-apps.js");
const retail = require("./docs/plan-retail.js");

const forService = name => rules.filter(r => r.service === name);

test("app retail metadata loads offline with unique guide and API identifiers", () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync("docs/retail-apps.js","utf8"), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.RetailApps)), rules);
  assert.ok(Object.isFrozen(rules));
  const inputs = new Set(), meters = new Set();
  for (const r of rules) {
    assert.ok(Object.isFrozen(r));
    assert.ok(Object.hasOwn(profiles,r.service));
    const units = [profiles[r.service].unit,...(components[r.service] || []).filter(c => !c.service).map(c => c.unit)];
    assert.ok(units.includes(r.unit),r.unit);
    assert.ok(r.sku.length <= 80);
    const fields = ["service","sku","unit","apiService","product","apiSku","meter","apiUnit"];
    for (const key of fields) assert.ok(typeof r[key] === "string" && r[key].trim() === r[key] && r[key]);
    if (r.multiplier) fields.push("multiplier");
    if (r.service==="Logic Apps" && r.apiService==="Storage") {
      fields.push("productId","usageNote");
      assert.match(r.productId,/^DZH318Z0[A-Z0-9]{4}$/);
      assert.ok(r.usageNote);
      for (const key of ["regionalPair","sharedSku","thresholds","primaryProduct","freeMeter","sharedVolume"]) {
        if (r[key]) fields.push(key);
      }
      if (r.primaryProduct) assert.deepEqual(r.primaryProduct,{name:"Blob Storage",id:"DZH318Z0BNZJ"});
      if (r.thresholds) assert.deepEqual(r.thresholds,[51200,512000]);
    }
    assert.deepEqual(Object.keys(r).sort(), fields.sort());
    inputs.add(JSON.stringify([r.service,r.sku,r.unit]));
    meters.add(JSON.stringify([r.apiService,r.product,r.apiSku,r.meter,r.apiUnit]));
  }
  assert.equal(inputs.size,rules.length);
  assert.equal(meters.size,rules.length);
});

test("App Service needs an OS choice and retains each Linux generation's meter spelling", () => {
  const app = forService("App Service");
  assert.equal(app.length,27);
  assert.ok(app.every(r => r.sku.startsWith("Linux ") && r.product.endsWith(" - Linux") && r.apiUnit === "1 Hour"));
  for (const [sku,apiSku,meter] of [
    ["B1","B1","B1"], ["S2","S2","S2 App"], ["P2v2","P2 v2","P2 v2 App"],
    ["P1v3","P1 v3","P1 v3 App"], ["P2mv3","P2mv3","P2mv3 App"], ["P1v4","P1v4","P1v4"]
  ]) {
    const rule = app.find(r => r.sku === "Linux " + sku);
    assert.deepEqual([rule.apiSku,rule.meter],[apiSku,meter]);
  }
});

test("unrelated AI meters cannot use similar SKU labels as substitutes", () => {
  const dedicated = forService("AI Search").filter(r => r.unit === "search unit-hour");
  assert.equal(dedicated.length,6);
  assert.ok(dedicated.every(r => r.apiSku.endsWith(" CC") && r.meter.endsWith(" CC Unit")));
  assert.ok(forService("AI Video Indexer").every(r => r.unit==="audio indexing input minute" && r.sku.includes("Audio") && r.meter.endsWith("Input Content Minutes")));
  for (const [name,product,meter] of [
    ["AI Document Intelligence","Form Recognizer","S0 Pre-built Pages"],
    ["AI Content Understanding","Azure Content Understanding","Doc Content Extraction Standard Pages"]
  ]) {
    const r = forService(name).find(r => r.sku === profiles[name].sku);
    assert.deepEqual([r.apiService,r.product,r.meter,r.apiUnit],["Foundry Tools",product,meter,"1K"]);
  }
  assert.equal(forService("Device Update for IoT Hub")[0].meter,"Standard 1 Device Unit");
});

test("related charges have matching selectors and cannot share the parent's bulk pricing group", () => {
  for (const [service,list] of Object.entries(extras)) {
    const seen = new Set([profiles[service].unit]);
    for (const {label,unit} of list) {
      assert.ok(!seen.has(unit), service + " " + label);
      assert.ok(components[service].some(c => c.unit === unit && c.label === label), label);
      assert.equal(forService(service).filter(r => r.unit === unit).length,1,label);
      seen.add(unit);
    }
  }
  assert.equal(forService("Foundry Agent Service").find(r=>r.unit==="GiB-hour").meter,"Hosted Memory Usage");
  assert.equal(forService("Device Update for IoT Hub").find(r => r.unit === "instance-month").meter,"Standard 1 DU instance");
});

test("managed sessions require distinct CPU and memory prices even when both quote 1 Hour", () => {
  const service="Foundry Agent Service";
  const profile=profiles[service];
  assert.equal(profile.sku,"Hosted agent CPU");
  assert.equal(profile.unit,"vCPU-hour");
  assert.equal(retail.quoteAdvice({service,unit:profile.unit}),"");
  const samples=[
    ["Hosted agent CPU","vCPU-hour","Hosted vCPU Usage",0.25,3],
    ["Hosted agent memory","GiB-hour","Hosted Memory Usage",0.05,6]
  ];
  // Two deployments each run 12 sessions for 30 minutes including idle time.
  // Each session is allocated 0.5 vCPU and 1 GiB. Exclude suspended time.
  const rows=samples.map(([sku,unit,meterName,price,usage],i)=>{
    const row={id:"session-"+i,name:sku,service,region:"eastus",sku,unit,quantity:2,
      usage,included:0,rate:null,source:"missing"};
    const query=new URL(retail.url(retail.request(row))).searchParams.get("$filter");
    assert.ok(query.includes("meterName eq '"+meterName+"'"));
    const item={serviceName:"Foundry Tools",productName:"Foundry Agents",skuName:"Hosted",
      meterName,unitOfMeasure:"1 Hour",armRegionName:"eastus",type:"Consumption",
      currencyCode:"USD",isPrimaryMeterRegion:true,retailPrice:price,unitPrice:price,
      tierMinimumUnits:0,effectiveStartDate:"2026-02-01T00:00:00Z",
      meterId:"00000000-0000-4000-8000-00000000001"+i};
    const read=other=>retail.read(row,JSON.stringify({
      BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
      Count:1,NextPageLink:null,Items:[{...item,...other}]
    }),Date.UTC(2026,2,1));
    for(const invalid of [{meterName:samples[1-i][2]},{skuName:"Hosted on AKS GP"},
      {unitOfMeasure:"1 Second"},{armRegionName:"westus"}]) assert.throws(()=>read(invalid));
    return {...row,...read({})};
  });
  const costs=model.calculate({name:"Fictional runtime only",budget:null,rows});
  assert.deepEqual(costs.rows.map(r=>r.cost),[150,60]);
  assert.equal(costs.total,210);
});

test("fictional scale checks separate function counts, duration and baseline from Twin operations", () => {
  const scaled = rules.filter(r => r.multiplier);
  assert.equal(scaled.length,2);
  const rows = [];
  for (const [meter,apiUnit,usage,perBatch,perGuide] of [
    ["Always Ready Total Executions","10",3,0.000002,0.2],
    ["Always Ready Execution Time","1 GB Second",100,0.001,0.001],
    ["Always Ready Baseline","1 GB Second",500,0.002,0.002],
    ["Standard Operations","1K",2.5,0.003,3]
  ]) {
    const r = rules.find(item => item.meter === meter);
    assert.equal(r.apiUnit,apiUnit);
    const row = {id:"example-"+rows.length,name:meter,service:r.service,unit:r.unit,sku:r.sku,
      region:"eastus",usage,quantity:1,included:0,rate:null,source:"missing"};
    const item = {
      serviceName:r.apiService,productName:r.product,skuName:r.apiSku,meterName:meter,unitOfMeasure:apiUnit,
      armRegionName:"eastus",type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,
      tierMinimumUnits:0,retailPrice:perBatch,unitPrice:perBatch,effectiveStartDate:"2026-01-01T00:00:00Z",
      meterId:"00000000-0000-4000-8000-00000000000"+rows.length
    };
    const read = candidate => retail.read(row,JSON.stringify({
      BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
      Count:1,NextPageLink:null,Items:[candidate]
    }),Date.UTC(2026,1,1));
    const quote = read(item);
    assert.equal(quote.rate,perGuide);
    assert.throws(()=>read({...item,unitOfMeasure:"1M"}));
    assert.throws(()=>read({...item,meterName:"Another meter"}));
    rows.push({...row,...quote});
  }
  const result = model.calculate({name:"Fictional example",budget:null,rows});
  assert.deepEqual(result.rows.map(r=>r.cost),[60,10,100,750]);
  assert.equal(result.total,920);
});
