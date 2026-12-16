"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const service = "AI Language";
const features = [
  ["Standard sentiment analysis","1K text records"],
  ["Standard key phrase extraction","1K key phrase records"],
  ["Standard language detection","1K language detection records"],
  ["Standard named entity recognition","1K entity recognition records"],
  ["Standard PII detection","1K PII records"]
];
const pooled = ["Standard pooled sentiment, key phrases, language detection, entities and PII","1K text records"];
const summaries = ["Standard summaries (input plus output)","1K summarization records"];
const checkedAt = "2026-12-01T00:00:00Z";
const now = Date.parse(checkedAt);
const plan = rows => ({name:"Language",budget:null,rows});
const result = rows => model.calculate(plan(rows));
const draft = ([sku,unit],i=0,usage=2500)=>({
  id:"task-"+i,name:"Workload "+i,service,sku,unit,region:"Global",quantity:1,usage,
  included:0,rate:null,source:"missing",...(unit===summaries[1]?{}:{scope:"One account"})
});

function offer(summary=false) {
  // Fictional descending prices and unrelated generated IDs.
  const levels = summary?[[0,4]]:[[0,8],[500,6],[2500,4],[10000,2]];
  const Items=levels.map(([tierMinimumUnits,rate])=>({
    armRegionName:"Global",isPrimaryMeterRegion:true,currencyCode:"USD",type:"Consumption",
    serviceName:"Foundry Tools",productName:"Azure Language",productId:"DZH318Z0BQL9",skuName:"Standard",
    unitOfMeasure:"1K",meterName:summary?"Standard Summarization Text Records":"Standard Text Records",
    meterId:summary?"00000000-0000-4000-8000-000000000201":"00000000-0000-4000-8000-000000000202",
    effectiveStartDate:"2026-01-01T00:00:00Z",tierMinimumUnits,retailPrice:rate,unitPrice:rate
  }));
  return {Items,Count:Items.length,CustomerEntityType:"Retail",CustomerEntityId:"Default",
    BillingCurrency:"USD",NextPageLink:null};
}

function priced(row) {
  const data=offer(row.unit===summaries[1]);
  return {...row,...retail.read(row,JSON.stringify(data),now)};
}

test("Azure Language accepts only Standard web Global meters with exact schedules",()=>{
  for(const dimension of [...features,pooled,summaries]) {
    const row=draft(dimension), summary=dimension===summaries;
    const read=data=>retail.read(row,JSON.stringify(data),now);
    assert.throws(()=>retail.request({...row,region:"eastus"}));
    assert.throws(()=>read(offer(!summary)));
    if(!summary) {
      assert.throws(()=>retail.checkScope({...row,scope:""}));
      assert.throws(()=>retail.checkScope({...row,included:5}));
    }
    for(const bad of [{productId:undefined},{productId:"other"},{skuName:"Free"},
      {meterName:"Standard Custom Text Records"},{meterName:"Standard Text Records - Free"},
      {unitOfMeasure:"1K Pages"},{armRegionName:"US Gov"},{tierMinimumUnits:0.5},
      {effectiveEndDate:"2026-08-01T00:00:00Z"}]) {
      const invalid=offer(summary);
      Object.assign(invalid.Items.at(-1),bad);
      assert.throws(()=>read(invalid));
    }
  }
});

test("five features use the four shared paid bands once and retain their own inputs on return",()=>{
  const rows=features.map((feature,i)=>draft(feature,i));
  rows.push(draft(summaries,5,7.5));
  const requests=retail.checkRequests(retail.makeRequests(rows));
  assert.equal(requests.length,2);
  const results=requests.map(req=>retail.select(req,offer(req.unit===summaries[1]),checkedAt,now));
  const preview=retail.preview(rows,{kind:retail.resultsKind,results},now);
  assert.equal(preview.failures.length,0);
  const selected=retail.apply(rows,preview.matched,now);
  const calculated=result(selected);
  // 500*8 + 2000*6 + 7500*4 + 2500*2 = $51,000. Summaries add $30.
  assert.equal(calculated.total,5103000);
  assert.equal(calculated.pricingGroups.length,1);
  assert.deepEqual(calculated.pricingGroups[0].tiers.map(t=>t.usage),["500","2000","7500","2500"]);
  assert.deepEqual(calculated.rows.map(r=>r.cost),[1020000,1020000,1020000,1020000,1020000,3000]);
  assert.deepEqual(selected.map(r=>r.unit),rows.map(r=>r.unit));
  assert.equal(result([priced(draft(pooled,9,12500))]).total,5100000);
  const project=plan(selected);
  const {headers,records}=files.inventory(project,true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const reopened=files.open(files.save(project),now).project;
  assert.deepEqual(reopened,project);
  const returned=answers.review(reopened.rows,head.cells,body,now);
  assert.equal(returned.unchanged.length,6);
  assert.deepEqual(answers.apply(returned,[],now),selected);
  assert.ok(files.open(files.save(project),now+86400000).project.rows.every(r=>
    r.rate===null && r.previousRate.reason==="expired"));
});

test("pooled and per-feature inputs, mismatched meters and separate scopes cannot share a schedule",()=>{
  const [first,next]=features.map((f,i)=>priced(draft(f,i,300)));
  assert.equal(result([first,next]).total,460000);
  assert.equal(result([first,{...next,scope:"Other account"}]).total,480000);
  for(const conflict of [priced(draft(pooled,3,600)),{...next,matchedMeter:offer(true).Items[0].meterId},
    {...next,bands:"500=6 | 2500=4 | 10000=1"},{...priced(draft(summaries,4,10)),scope:first.scope}]) {
    assert.equal(result([first,conflict]).total,null);
    assert.equal(result([conflict,first]).total,null);
  }
});
