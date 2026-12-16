"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const rules = require("./docs/retail-allowances.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const checked = "2026-03-02T04:05:06.000Z";
const now = Date.parse(checked);
const plan = rows => ({name:"Fictional billing scope", budget:null, rows});
const page = (...Items) => ({Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
  CustomerEntityType:"Retail", CustomerEntityId:"Default"});
const draft = (rule, id, usage, scope="March A") => ({
  service:rule.service, sku:rule.sku, unit:rule.unit, region:rule.global?"Global":"eastus",
  id, name:id, quantity:1, usage, included:0, source:"missing", rate:null, scope
});
function item(rule, minimum, rate) {
  return {serviceName:rule.apiService, productName:rule.product, skuName:rule.apiSku, meterName:rule.meter,
    unitOfMeasure:rule.apiUnit, meterId:"11111111-1111-4111-8111-000000000001", type:"Consumption",
    currencyCode:"USD", isPrimaryMeterRegion:true, armRegionName:rule.global?"Global":"eastus",
    tierMinimumUnits:minimum, effectiveStartDate:checked, retailPrice:rate, unitPrice:rate};
}

// API quantities and planner quantities are supplied independently. Each
// worked case uses a fictional $0.25 per API unit after the free band.
const cases = [
  ["Automation","Basic Runtime",500,500,250],
  ["Automation","Watcher",744,744,250],
  ["API Management","Consumption Calls",100,100,250],
  ["API Management","Basic v2 Calls",1000,1000,250],
  ["API Management","Standard v2 Calls",5000,5000,250],
  ["Event Grid","Standard Operations",1,0.1,2500],
  ["Event Grid","Standard Event Operations",1,1,250],
  ["Event Grid","Standard MQTT Operations",1,1,250],
  ["Log Analytics","Analytics Logs Data Ingestion",5,5,250],
  ["Logic Apps","Consumption Built-in Actions",null,4000,250]
];
for (const [service, meter, rawStart, free, cents] of cases) {
  test(service+" "+meter+" charges only the excess across one monthly group",()=>{
    const rule = rules.find(r=>r.service===service && r.meter===meter);
    assert.deepEqual(rule.thresholds,[free]);
    assert.equal(!!rule.publishedGrant,rawStart===null);
    const data = rawStart===null ? page(item(rule,0,0.25)) : page(item(rule,rawStart,0.25),item(rule,0,0));
    const rows = [draft(rule,"a",free/2),draft(rule,"b",free/2+10),draft(rule,"c",free,"March B")];
    const request = retail.request(rows[0]);
    assert.deepEqual(retail.makeRequests(rows).meters,[request]);
    assert.doesNotMatch(retail.url(request),/March/);
    const result = retail.select(request,data,checked,now);
    const review = retail.preview(rows,{kind:retail.resultsKind, results:[result]},now);
    const quote = retail.read(rows[0],JSON.stringify(data),now);
    assert.deepEqual(quote,review.matched[0].quote);
    assert.equal(quote.rate,0);
    const priced = retail.apply(rows,review.matched,now);
    const actual = model.calculate(plan(priced));
    assert.equal(actual.total,cents);
    assert.equal(actual.pricingGroups[0].billed,"10");
    assert.equal(actual.pricingGroups[0].free,String(free));
    assert.equal(actual.rows[2].cost,0);
    assert.equal(model.calculate(plan([...priced].reverse())).total,cents);
    const saved = files.save(plan(priced));
    assert.deepEqual(files.open(saved,now).project.rows,priced);
    const changed = JSON.parse(saved);
    changed.project.rows[0].bands = "1=0.99";
    const held = files.open(JSON.stringify(changed),now).project;
    assert.equal(held.rows[0].rate,null);
    assert.equal(model.calculate(held).total,null);
    const detached = files.open(saved,now+86400000).project;
    assert.equal(model.calculate(detached).total,null);
    for (const patch of [{scope:""},{included:free}]) {
      assert.throws(()=>retail.read({...rows[0],...patch},JSON.stringify(data),now),/pricing group/);
    }
    const bad = [
      page(item(rule,0,0)), page(item(rule,0,0),item(rule,rawStart,0)),
      page(item(rule,0,0.1),item(rule,rawStart,0.25)),
      page(item(rule,0,0),item(rule,free+1,0.25)),
      page(item(rule,0,0),{...item(rule,rawStart,0.25),meterId:"11111111-1111-4111-8111-000000000002"})
    ];
    if (rawStart!==null) bad.push(page(item(rule,0,0.25)));
    for (const response of bad) assert.throws(()=>retail.select(request,response,checked,now));
  });
}

test("one billing account gets the five GB grant once across 10,000 rows",()=>{
  const rule = rules.find(r=>r.service==="Log Analytics");
  const rows = Array.from({length:10000},(_,i)=>draft(rule,"r"+i,0.0008));
  const data = page(item(rule,0,0),item(rule,5,1));
  const result = retail.select(retail.request(rows[0]),data,checked,now);
  const preview = retail.preview(rows,{kind:retail.resultsKind,results:[result]},now);
  const priced = retail.apply(rows,preview.matched,now);
  const totals = model.calculate(plan(priced));
  assert.equal(totals.total,300);
  assert.deepEqual(totals.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["8","5","3"]]);
  assert.equal(totals.rows.reduce((sum,r)=>sum+r.cost,0),300);
  const broken = priced.slice();
  broken[100] = {...broken[100],bands:"5=0.75"};
  assert.equal(model.calculate(plan(broken)).total,null);
});

test("bulk tier assignment requires an explicit compatible pricing group and leaves grants untouched",()=>{
  const rule = rules.find(r=>r.meter==="Basic Runtime");
  const rows = Array.from({length:10000},(_,i)=>({...draft(rule,"line_"+i,0.08),scope:undefined}));
  rows[0].included = 0.01;
  const selected = rows.slice(1);
  assert.deepEqual(retail.alternatives(rows[1]),[rule]);
  assert.throws(()=>retail.assignOffer(rows,selected,rule.sku),/group/);
  assert.throws(()=>retail.assignOffer(rows,selected,rule.sku,"  "),/group/);
  assert.throws(()=>retail.assignOffer(rows,rows,rule.sku,"Plan A"),/included/);
  const changed = retail.assignOffer(rows,selected,rule.sku,"Plan A");
  assert.equal(changed[0],rows[0]);
  assert.equal(changed[0].included,0.01);
  assert.ok(changed.slice(1).every(row=>row.scope==="Plan A" && row.rate===null && row.usage===0.08));
  assert.equal(retail.groups(changed).ready[0].rows.length,9999);
  assert.equal(retail.groups(changed).unsupported.length,1);
  assert.ok(!JSON.stringify(retail.makeRequests(changed)).includes("Plan A"));
  const other = {...rows[0],id:"different",scope:"plan a",sku:"other",included:0};
  assert.throws(()=>retail.assignOffer([other,...selected],selected,rule.sku,"Plan A"),/different meter/);
});

test("a free API price is rejected outside explicit free tiers, including forged saved evidence",()=>{
  const rule = rules.find(r=>!r.freeFirst);
  const row = {...draft(rule,"x",4),scope:undefined};
  assert.throws(()=>retail.read(row,JSON.stringify(page(item(rule,0,0))),now),/positive/);
  const priced = {...row,...retail.read(row,JSON.stringify(page(item(rule,0,3))),now),rate:0};
  assert.equal(files.open(files.save(plan([priced])),now).project.rows[0].rate,null);
  const grant = rules.find(r=>r.meter==="Basic Runtime");
  const job = draft(grant,"x",1000);
  const quote = retail.read(job,JSON.stringify(page(item(grant,0,0),item(grant,500,1))),now);
  for (const patch of [{bands:undefined},{bands:"500=0"},{bands:"501=1"},{rate:2}]) {
    const reopened = files.open(files.save(plan([{...job,...quote,...patch}])),now).project;
    assert.equal(reopened.rows[0].rate,null);
    assert.equal(model.calculate(reopened).total,null);
  }
});
