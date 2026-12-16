"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const now = Date.parse("2026-12-01T15:00:00Z");
const service = "Traffic Manager";
const offers = retail.options(service);
const rules = new Map(offers.map(r => [r.sku,r]));
const dns = "Azure Endpoint queries";
const measurements = "Azure region measurements";
const view = "Traffic View";
const schedule = {scope:"Monthly DNS"};
const plan = rows => ({name:"Routing",budget:null,rows});
function example(sku,quantity,usage,rate) {
  const r = rules.get(sku);
  const id = "line-"+offers.indexOf(r);
  const row = {id,name:sku,service,sku,unit:r.unit,region:"Global",quantity,usage,
    included:0,rate:null,source:"missing",...(sku===dns?schedule:{})};
  const first = {
    serviceName:service, productName:service, productId:"DZH318Z0BNXM",
    skuName:r.apiSku, meterName:r.meter, unitOfMeasure:r.apiUnit,
    armSkuName:sku==="Nested profiles"?"Nested Endpoint":"",
    currencyCode:"USD",type:"Consumption",tierMinimumUnits:0,unitPrice:rate,retailPrice:rate,
    armRegionName:"Global",isPrimaryMeterRegion:true,
    meterId:"00000000-0000-4000-8000-00000000000"+offers.indexOf(r),
    effectiveStartDate:"2026-01-01T00:00:00Z"
  };
  const second = {...first,tierMinimumUnits:1000,unitPrice:0.1,retailPrice:0.1};
  const read = (...Items) => retail.read(row,JSON.stringify({
    Items,Count:Items.length,BillingCurrency:"USD",CustomerEntityType:"Retail",
    CustomerEntityId:"Default",NextPageLink:null
  }),now);
  const quote = sku===dns ? read(second,first) : read(first);
  return {row,first,second,read,priced:{...row,...quote}};
}

test("Traffic Manager separates endpoint types and add-ons and only prices whole monitored months",()=>{
  assert.equal(offers.length,10);
  for(const offer of offers) {
    const sku=offer.sku;
    const {row,first,read,priced}=example(sku,2,1,sku===measurements?0:1);
    assert.equal(offer.global,true);
    assert.throws(()=>retail.request({...row,region:"eastus"}));
    if (sku===dns) continue;
    for(const change of [{armRegionName:"US Gov"},{productId:"different"},{isPrimaryMeterRegion:false},
      {unitOfMeasure:"1 Hour"},{tierMinimumUnits:1}]) {
      assert.throws(()=>read({...first,...change}));
    }
    assert.throws(()=>read(first,first));
    if(sku===view || sku===measurements) continue;
    assert.equal(offer.fullMonth,true);
    assert.equal(offer.apiUnit,"1");
    assert.throws(()=>retail.checkScope({...row,usage:0.5}));
    assert.throws(()=>retail.checkScope({...row,included:1}));
    const combined={...priced,usageBasis:"combined",usage:2};
    assert.equal(model.calculate(plan([combined])).total,200);
    const changed=model.calculate(plan([{...combined,quantity:3}]));
    assert.equal(changed.total,null);
    assert.equal(changed.rows[0].previousRate.reason,"unverified");
    if(sku==="Nested profiles") {
      assert.throws(()=>read({...first,armSkuName:"Azure Endpoint"}));
      continue;
    }
    const other=first.skuName==="Azure Endpoint"?"Non-Azure Endpoint":"Azure Endpoint";
    assert.throws(()=>read({...first,skuName:other,meterName:first.meterName.replace(first.skuName,other)}));
    assert.throws(()=>read({...first,meterName:first.skuName+" Ping"}));
  }
});

test("only Azure region measurements accept an exact zero, with the same identity and expiry safeguards",()=>{
  const {priced,row,first,read}=example(measurements,1,3.125,0);
  assert.equal(priced.source,"lookup");
  assert.equal(priced.rate,0);
  assert.equal(model.calculate(plan([priced])).total,0);
  assert.throws(()=>read({...first,skuName:"Non-Azure Region",meterName:"Non-Azure Region Real User Measurements"}));
  assert.throws(()=>read({...first,unitPrice:1,retailPrice:1}));
  assert.throws(()=>read({...first,productId:undefined}));
  assert.throws(()=>example(view,1,2,0));
  assert.throws(()=>example("Azure basic checks",1,1,0));
  const saved=files.save(plan([priced]));
  assert.deepEqual(files.open(saved,now).project.rows,[priced]);
  const expired=files.open(saved,now+86400000).project.rows[0];
  assert.equal(expired.rate,null);
  assert.equal(expired.previousRate.rate,0);
  assert.equal(expired.previousRate.reason,"expired");
  const copied=files.inventory(plan([priced]),true,true);
  const [head,...body]=csv(files.csvTable(copied.headers,copied.records));
  const imported=answers.apply(answers.review([row],head.cells,body,now),[],now);
  assert.equal(imported[0].rate,null);
  assert.equal(imported[0].previousRate.rate,0);
});

test("two profiles share one DNS threshold and preserve independently priced options on return",()=>{
  const {first,second,read,priced}=example(dns,1,700,0.24);
  assert.throws(()=>read(first));
  assert.throws(()=>read(first,{...second,tierMinimumUnits:999}));
  const b={...priced,id:"profile-b",usage:500};
  const rows=[priced,b,...[
    ["Azure basic checks",4,1,0.25],
    ["Azure fast checks",2,1,0.5],
    ["Azure HTTPS checks",3,1,0.25],
    ["External basic checks",3,1,0.5],
    ["External fast checks",1,1,0.75],
    ["External HTTPS checks",2,1,0.5],
    ["Nested profiles",1,1,2],
    [measurements,1,6,0],
    [view,1,2,0.75]
  ].map(args=>example(...args).priced)];
  const project=plan(rows);
  const result=model.calculate(project);
  assert.equal(result.total,26950); // $260 across both DNS bands and $9.50 in other charges.
  assert.deepEqual(result.pricingGroups[0].tiers.map(t=>t.usage),["1000","200"]);
  const {headers,records}=files.inventory(project,true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const opened=files.open(files.save(project),now).project;
  const preview=answers.review(opened.rows,head.cells,body,now);
  assert.equal(preview.unchanged.length,rows.length);
  assert.deepEqual(answers.apply(preview,[],now),rows);
});
