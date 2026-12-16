"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const service = "Communication Services";
const now = Date.parse("2026-12-01T15:00:00Z");
const rows = retail.options(service);
function example(sku, rate=0.125, usage=1) {
  const rule = rows.find(r=>r.sku===sku);
  assert.ok(rule,sku);
  const region = rule.global?"Global":"eastus";
  const id = "sample-"+rows.indexOf(rule);
  const row = {service,sku,unit:rule.unit,region,quantity:1,usage,included:0,id,name:sku};
  const item = {
    serviceName:rule.apiService,productName:rule.product,productId:rule.productId,
    skuName:rule.apiSku,meterName:rule.meter,unitOfMeasure:rule.apiUnit,
    currencyCode:"USD",type:"Consumption",tierMinimumUnits:0,unitPrice:rate,retailPrice:rate,
    armRegionName:rule.regionalPair?"Global":region,isPrimaryMeterRegion:true,
    meterId:"00000000-0000-4000-8000-00000000000"+rows.indexOf(rule),
    effectiveStartDate:"2026-01-01T00:00:00Z"
  };
  const local = {...item,armRegionName:region,isPrimaryMeterRegion:false};
  const read = (...Items)=>retail.read(row,JSON.stringify({
    Items,Count:Items.length,BillingCurrency:"USD",CustomerEntityType:"Retail",
    CustomerEntityId:"Default",NextPageLink:null
  }),now);
  const quote = rule.regionalPair?read(item,local):read(item);
  return {item,local,read,priced:{...row,...quote}};
}

test("standalone IP, chat, caption and recording offers require the exact billing meter",()=>{
  assert.equal(rows.length,8);
  for(const [sku,other] of [
    ["Voice and video over IP","A2AGroupCalling User InterOp Azure Minute"],
    ["Basic chat messages","Basic Sent InterOp Azure Message"],
    ["Mixed audio","Dual Channel Stereo Audio Recording"],
    ["Mixed audio and video","Single Channel Mixed Audio Recording"],
    ["Unmixed audio","Unmixed Audio and Video Recording Participant"],
    ["Closed captions","Mixed Audio Streaming Call"]
  ]) {
    const {priced,item,read}=example(sku);
    const east=sku==="Voice and video over IP" || sku==="Basic chat messages";
    assert.equal(priced.region,east?"eastus":"Global");
    assert.throws(()=>retail.request({...priced,region:east?"westus":"eastus"}));
    for(const bad of [{productId:undefined},{productId:"Other"},{meterName:other},
      {armRegionName:"US Gov"},{isPrimaryMeterRegion:false}]) {
      assert.throws(()=>read({...item,...bad}));
    }
  }
});

test("email rejects a missing regional copy, a reused ID with changed dates and an unverified location",()=>{
  for(const sku of ["Email sends","Email transfer"]) {
    const {priced,item,local,read}=example(sku);
    assert.equal(priced.primaryRegion,"Global");
    assert.throws(()=>read(local));
    assert.throws(()=>read(item));
    assert.throws(()=>read(item,{...local,effectiveStartDate:"2026-02-01T00:00:00Z"}));
    assert.throws(()=>read(item,{...local,productId:"Different"}));
    for(const region of ["Global","southeastasia3","austriaeast","US Gov","chinaeast"]) {
      assert.throws(()=>retail.request({...priced,region}));
    }
  }
});

test("fractional participant time and separate send, data and recording amounts retain evidence after sorting",()=>{
  // Fictional prices only. Two app participants stay 10 and 9.5 minutes.
  // Mixed and unmixed examples refer to separate sessions.
  const project={name:"Apps",budget:null,rows:[
    example("Voice and video over IP",0.1,19.5).priced,
    example("Mixed audio",0.02,5).priced,
    example("Mixed audio and video",0.03,2).priced,
    example("Unmixed audio",0.04,4).priced,
    example("Closed captions",0.05,5).priced,
    example("Basic chat messages",0.01,7).priced,
    example("Email sends",0.003,500).priced,
    example("Email transfer",0.002,100).priced
  ]};
  const result=model.calculate(project);
  assert.deepEqual(result.rows.map(r=>r.cost),[195,10,6,16,25,7,150,20]);
  assert.equal(result.total,429);
  const {headers,records}=files.inventory(project,true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const {rows:reopened}=files.open(files.save(project),now).project;
  assert.deepEqual(reopened,project.rows);
  const returned=answers.review(reopened,head.cells,body,now);
  assert.equal(returned.unchanged.length,8);
  assert.deepEqual(answers.apply(returned,[],now),project.rows);
  const expired=files.open(files.save(project),now+86400000).project;
  assert.ok(expired.rows.every(row=>row.rate===null && row.previousRate.reason==="expired"));
});
