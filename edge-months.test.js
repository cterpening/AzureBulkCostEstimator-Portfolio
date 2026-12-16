"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("./docs/plan-model.js");
const retail = require("./docs/plan-retail.js");
const files = require("./docs/plan-files.js");
const sheet = require("./docs/plan-sheet.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");
const now = Date.parse("2026-09-01T12:00:00Z");
const plan = rows => ({name:"Example",budget:null,rows});

// Synthetic rates only. Each row compares the same complete reading in
// both billing units, including the 744 rather than 730 hours in Tier 2.
const cases = [
  ["Azure Local","L1 Standard after trial","Standard","Standard Monthly Service Fee",30,0.125,3.75],
  ["Azure Local","L2 Standard after trial","L2 - Standard","L2 - Standard Monthly Service Fee",30,0.375,11.25],
  ...[0,1,2].map(i=>["IoT Central","Standard Tier "+i+" after two free devices per app",
    "Standard","Standard Tier "+i,i===2?744:730,0.00125,i===2?0.93:0.9125])
];

function page(...Items) {
  return JSON.stringify({BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
    Items,Count:Items.length,NextPageLink:null});
}

function sample([service,label,skuName,meterName,factor,retailPrice,rate], index) {
  const core=service==="Azure Local", quantity=core?16:10-2;
  const base={id:"test-"+index,name:"Example",service,quantity,region:"Global",included:0};
  const month={...base,usage:1,unit:core?"physical core-month":"device-month",
    sku:label+" ("+factor+(core?" days)":" h)")};
  const actual={...base,sku:label,unit:core?"physical core-day":"device-hour",
    quantity:core?quantity:1,usage:core?factor:quantity*factor};
  const meter={serviceName:service,productName:service,armRegionName:"Global",skuName,meterName,
    unitOfMeasure:core?"1/Day":"1/Hour",meterId:"11111111-1111-4111-8111-00000000000"+index,
    retailPrice,unitPrice:retailPrice,currencyCode:"USD",type:"Consumption",isPrimaryMeterRegion:true,
    tierMinimumUnits:0,effectiveStartDate:"2026-01-01T00:00:00Z"};
  return {month,actual,meter,rate,factor};
}
const samples=cases.map(sample);
const priced=(row,item)=>({...row,...retail.read(row,page(item),now)});

test("a complete fixed period matches its exact day or hour reading without inferring a calendar month",()=>{
  for (const {month,actual,meter,rate,factor} of samples) {
    const windows=retail.options(month.service).filter(r=>r.fullMonth && r.sku===month.sku);
    assert.equal(windows.length,1);
    assert.equal(windows[0].multiplier,factor);
    assert.ok(windows[0].usageNote.includes(String(factor)));
    assert.equal(retail.url(retail.request(month)),retail.url(retail.request(actual)));
    const complete=priced(month,meter), native=priced(actual,meter);
    assert.equal(complete.rate,rate);
    assert.equal(native.rate,meter.retailPrice);
    assert.equal(complete.matchedMeter,native.matchedMeter);
    const cost=model.calculate(plan([complete])).total;
    assert.equal(cost,Math.round(month.quantity*rate*100));
    assert.equal(cost,model.calculate(plan([native])).total);
    const combined=priced({...month,usageBasis:"combined",usage:month.quantity},meter);
    assert.equal(model.calculate(plan([combined])).total,cost);
    assert.throws(()=>priced({...month,region:"eastus"},meter),/Global/);
    assert.throws(()=>priced(month,{...meter,unitOfMeasure:"1/Month"}));
    assert.throws(()=>priced(month,{...meter,skuName:"Trial"}));
    assert.throws(()=>priced({...month,sku:actual.sku},meter));
  }
});

test("partial periods and duplicate allowances hold prices on lookup, edits, and saved-plan returns",()=>{
  for (const {month,meter,rate} of samples) {
    const pricedRow=priced(month,meter);
    for (const edits of [{usage:0.5},{included:1},{usage:2},{usageBasis:"combined",usage:1}]) {
      assert.throws(()=>priced({...month,...edits},meter),/full period/);
      const edited={...pricedRow,...edits};
      const calc=model.calculate(plan([edited]));
      assert.equal(calc.total,null);
      assert.equal(calc.rows[0].cost,null);
      assert.equal(calc.rows[0].previousRate.rate,rate);
      const data=JSON.parse(files.save(plan([pricedRow])));
      Object.assign(data.project.rows[0],edits);
      const [held]=files.open(JSON.stringify(data),now).project.rows;
      assert.equal(held.id,month.id);
      assert.equal(held.usage,edited.usage);
      assert.equal(held.rate,null);
      assert.equal(held.previousRate.rate,rate);
      assert.equal(held.previousRate.reason,"unverified");
    }
    const [expired]=files.open(files.save(plan([pricedRow])),now+86400000).project.rows;
    assert.equal(expired.rate,null);
    assert.equal(expired.previousRate.reason,"expired");
  }
});

test("pasting exact fixed-window SKUs holds counts and retains verified prices through sorted CSV and plans",()=>{
  const text=samples.map(({month:r})=>r.quantity+" "+r.service+" | Global | "+r.sku).join("\n");
  const draft=sheet.prepare(text), choices=new Map();
  let n=0;
  const build=()=>sheet.build(draft,choices,new Map(),()=>"paste-"+(++n)).rows;
  const held=build();
  assert.ok(held.every(r=>r.quantity===null && r.usage===null && r.rate===null));
  for (let i=0;i<samples.length;i++) {
    assert.equal(sheet.confirmCounts(draft,choices,"",i,true),1);
    assert.equal(sheet.setUsage(draft,choices,"",i,"1","each",true),1);
  }
  const rows=build().map((r,i)=>priced(r,samples[i].meter));
  assert.deepEqual(rows.map(r=>r.id),held.map(r=>r.id));
  assert.deepEqual(files.open(files.save(plan(rows)),now).project.rows,rows);
  const {headers,records}=files.inventory(plan(rows),true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(rows,head.cells,body,now);
  assert.equal(diff.unchanged.length,5);
  const restored=answers.apply(diff,[],now);
  assert.deepEqual(restored.map(model.validateRow),rows.map(model.validateRow));
});

test("10,000 mixed fixed periods share five queries and preserve each row's billable count",()=>{
  const rows=Array.from({length:10000},(_,i)=>({
    ...samples[i%5].month,id:"row-"+i,quantity:i%2?8:16,rate:null,source:"missing"
  }));
  const {meters}=retail.makeRequests(rows);
  assert.equal(meters.length,5);
  const results=meters.map(req=>{
    const {meter}=samples.find(s=>s.month.sku===req.sku);
    return retail.select(req,JSON.parse(page(meter)),new Date(now).toISOString(),now);
  });
  const {matched,failures}=retail.preview(rows,{kind:retail.resultsKind,results},now);
  assert.deepEqual(failures,[]);
  assert.equal(matched.length,5);
  const pricedRows=retail.apply(rows,matched,now);
  assert.ok(pricedRows.every((r,i)=>r.id===rows[i].id && r.quantity===rows[i].quantity &&
    r.rate===samples[i%5].rate && r.matchedMeter===samples[i%5].meter.meterId));
  const sampleTotal=model.calculate(plan(pricedRows.slice(0,10))).total;
  assert.equal(model.calculate(plan(pricedRows)).total,sampleTotal*1000);
});
