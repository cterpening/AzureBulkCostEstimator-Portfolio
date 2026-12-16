"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const rules = require("./docs/retail-allowances.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");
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
  return {serviceName:rule.apiService, productName:rule.product, ...(rule.productId?{productId:rule.productId}:{}), skuName:rule.apiSku, meterName:rule.meter,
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
  ["Logic Apps","Consumption Built-in Actions",null,4000,250],
  ["Functions","Standard Total Executions",100000,1,25000000],
  ["Functions","Standard Execution Time",400000,400000,250],
  ["Functions","On Demand Total Executions",25000,0.25,25000000],
  ["Functions","On Demand Execution Time",100000,100000,250],
  ["Container Apps","Standard Requests",null,2,250]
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

function returned(rows, column, value) {
  const {headers,records}=files.inventory(plan(rows),true,true);
  const index=headers.indexOf(column);
  assert.ok(index>=0);
  records[0][index]=value;
  const [header,...body]=csv(files.csvTable(headers,records));
  const preview=answers.review(rows,header.cells,body,now);
  assert.equal(preview.conflicts.length,1);
  assert.deepEqual(answers.apply(preview,[],now),rows);
  return answers.apply(preview,[0],now);
}

test("Container Instances Windows software converts regional seconds to licensed vCPU-hours once",()=>{
  const rule=rules.find(r=>r.service==="Container Instances" && r.unit==="licensed vCPU-hour");
  const row={...draft(rule,"windows",2.5,""),quantity:2};
  // 2 groups x 2.5 vCPU-hours x 3,600 seconds x a fictional $0.00001.
  const meter={...item(rule,0,0.00001),armRegionName:"eastus",skuName:"Standard",
    meterName:"Standard Windows Software Duration",unitOfMeasure:"1 Second"};
  const request=retail.request(row);
  assert.equal(request.region,"eastus");
  assert.throws(()=>retail.request({...row,region:"Global"}),/region/);
  const quote=retail.read(row,JSON.stringify(page(meter)),now);
  assert.equal(quote.rate,0.036);
  for (const patch of [{unitOfMeasure:"1 Hour"},{armRegionName:"Global"},{meterName:"Standard vCPU Duration"}]) {
    assert.throws(()=>retail.select(request,page({...meter,...patch}),checked,now));
  }
  const result=retail.select(request,page(meter),checked,now);
  const preview=retail.preview([row],{kind:retail.resultsKind,results:[result]},now);
  assert.deepEqual(preview.matched[0].quote,quote);
  const priced=retail.apply([row],preview.matched,now);
  assert.equal(model.calculate(plan(priced)).total,18);
  const reopened=files.open(files.save(plan(priced)),now).project;
  assert.deepEqual(reopened.rows,priced);
  const revised=returned(reopened.rows,"Monthly usage",5);
  assert.deepEqual(revised,[{...priced[0],usage:5}]);
  assert.equal(model.calculate(plan(revised)).total,36);
});

test("Flex Always Ready rejects row allowances for execution count, duration and baseline",()=>{
  const offers=retail.options("Functions").filter(r=>r.apiSku==="Always Ready");
  assert.deepEqual(offers.map(r=>r.unit).sort(),["GB-second","baseline GB-second","million executions"]);
  for (const rule of offers) {
    const row=draft(rule,"always",2,"");
    const invalid={...row,included:1};
    const data=page(item(rule,0,0.01));
    assert.throws(()=>retail.read(invalid,JSON.stringify(data),now),/no free grant/);
    assert.match(retail.groups([invalid]).unsupported[0].reason,/no free grant/);
    const unassigned={...invalid,sku:""};
    assert.throws(()=>retail.assignOffer([unassigned],[unassigned],rule.sku),/no free grant/);
    const result=retail.select(retail.request(row),data,checked,now);
    const {matched}=retail.preview([row],{kind:retail.resultsKind,results:[result]},now);
    assert.throws(()=>retail.apply([invalid],matched,now),/no free grant/);
    const priced=retail.apply([row],matched,now);
    assert.equal(model.calculate(plan(priced)).total,rule.unit==="million executions"?200000:2);
    const saved=JSON.parse(files.save(plan(priced)));
    saved.project.rows[0].included=1;
    const reopened=files.open(JSON.stringify(saved),now).project.rows;
    const revised=returned(priced,"Included units",1);
    for (const rows of [reopened,revised]) {
      assert.equal(rows[0].included,1);
      assert.equal(rows[0].rate,null);
      assert.equal(rows[0].previousRate.source,"lookup");
      assert.equal(rows[0].previousRate.rate,priced[0].rate);
      assert.equal(model.calculate(plan(rows)).total,null);
    }
  }
});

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
