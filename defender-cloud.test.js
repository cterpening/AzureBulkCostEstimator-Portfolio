"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const sheet = require("./docs/plan-sheet.js");
const review = require("./docs/plan-review.js");
const components = require("./docs/plan-components.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");

const service="Defender for Cloud", now=Date.parse("2026-11-12T00:00:00Z");
const offers=retail.options(service);
const plan=rows=>({name:"Fictional protection",rows,budget:null});
const cost=rows=>model.calculate(plan(rows)).total;
function page(...Items) {
  return JSON.stringify({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"});
}

// Independent meter names, usage and synthetic unit rates. Include every
// starting plan and related unit. Never infer consumption from a server.
const inputs=[
  ["Defender for Servers Plan 1","server-hour","Servers","Standard P1","Standard P1 Node","1/Hour",0.01,2,60,120],
  ["Defender for Servers Plan 2","server-hour","Servers","Standard P2","Standard P2 Node","1/Hour",0.03,1,40,120],
  ["Storage per account","storage account-hour","Storage","Standard","Standard Node","1/Hour",0.02,2,730,2920],
  ["Storage per account (730 h)","storage account-month","Storage","Standard","Standard Node","1/Hour",0.02,2,1,2920],
  // Two accounts with 80M and 50M transactions. The lower usage cannot
  // offset 7M overage on the first account.
  ["Storage excess above 73M per account","million excess storage transactions","Storage","Standard",
    "Standard Transactions","1M",0.2,1,Math.max(0,80-73)+Math.max(0,50-73),140],
  ["Blob malware scanning","GB scanned","Storage","Malware Scanning",
    "Malware Scanning Data Ingested","1 GB",0.25,1,120,3000],
  ["Containers worker protection","worker vCore-hour","Containers","Standard vCore",
    "Standard vCore vCore Pack","1/Hour",0.01,8,150,1200],
  // Previous month's four charged vCores, independent of today's eight.
  ["Containers excess image assessments","image digest scan","Containers","Standard Images",
    "Standard Images","1",0.31,1,90-20*4,310],
  ["Key Vault per vault","protected vault-hour","Key Vault","Per node Std",
    "Per node Std Node","1/Hour",0.0005,2,730,73],
  ["Key Vault per vault (730 h)","protected vault-month","Key Vault","Per node Std",
    "Per node Std Node","1/Hour",0.0005,2,1,73],
  ["AI Services after trial","1K protected tokens","AI Services","Standard",
    "Standard Tokens","1K",0.001,1,2000000/1000,200]
];

const samples=inputs.map(([sku,unit,product,skuName,meterName,unitOfMeasure,retailPrice,quantity,usage,cents],i)=>{
  const region=product==="AI Services" ? "Global" : "eastus";
  const row={id:"row-"+i,name:"Example",service,sku,unit,region,quantity,usage,included:0,rate:null,source:"missing"};
  const meter={serviceName:"Microsoft Defender for Cloud",productName:"Microsoft Defender for "+product,
    skuName,meterName,unitOfMeasure,armRegionName:region,isPrimaryMeterRegion:true,currencyCode:"USD",
    effectiveStartDate:"2026-01-01T00:00:00Z",type:"Consumption",tierMinimumUnits:0,
    meterId:"00000000-0000-4000-8000-"+String(inputs.findIndex(item=>item[4]===meterName)+1).padStart(12,"0"),
    retailPrice,unitPrice:retailPrice};
  return {row,meter,cents};
});
const price=(row,meter)=>({...row,...retail.read(row,page(meter),now)});

test("each Defender plan and related unit requires an exact paid offer and billing region",()=>{
  assert.equal(offers.length,samples.length);
  for(const {row,meter,cents} of samples) {
    const actual=price(row,meter);
    assert.equal(actual.matchedMeter,meter.meterId);
    assert.equal(cost([actual]),cents,row.sku);
    for (const patch of [{skuName:"Trial"},{unitOfMeasure:"1/Month"},{productName:"Other"},
      {isPrimaryMeterRegion:false},{meterName:"Other"},{tierMinimumUnits:1}]) {
      assert.throws(()=>price(row,{...meter,...patch}),undefined,row.sku);
    }
    assert.throws(()=>retail.read(row,page(meter,meter),now));
    assert.throws(()=>price({...row,included:1},meter),/included/i);
    assert.equal(cost([{...actual,included:1}]),null);
    const saved=JSON.parse(files.save(plan([actual])));
    saved.project.rows[0].included=1;
    const [held]=files.open(JSON.stringify(saved),now).project.rows;
    assert.equal(held.rate,null);
    assert.equal(held.previousRate.reason,"unverified");
    assert.equal(held.previousRate.matchedMeter,meter.meterId);
    assert.throws(()=>retail.request({...row,region:"usgovtexas"}));
  }
});

test("Global is an explicit billing scope and never a substitute for an unsupported region",()=>{
  for (const {row,meter} of samples) {
    const global={...row,region:"Global"};
    if (row.unit.startsWith("protected vault")) {
      assert.throws(()=>retail.request(global));
    } else {
      assert.equal(price(global,{...meter,armRegionName:"Global"}).matchedMeter,meter.meterId);
    }
    if (row.region==="Global") {
      assert.throws(()=>retail.request({...row,region:"eastus"}));
    } else {
      assert.throws(()=>price(row,{...meter,armRegionName:"Global"}));
    }
    for (const region of ["invalidarea","saudiarabiaeast","chilecentral","southeastasia3"]) {
      assert.throws(()=>retail.request({...row,region}));
    }
  }
});

test("730-hour windows require complete protected account or vault periods after trial",()=>{
  for (const [hourly,monthly] of [[2,3],[8,9]]) {
    const {row,meter}=samples[monthly], actual=samples[hourly];
    const priced=price(row,meter);
    assert.equal(retail.url(retail.request(row)),retail.url(retail.request(actual.row)));
    assert.equal(cost([priced]),cost([price(actual.row,meter)]));
    assert.equal(cost([priced]),cost([price({...row,usageBasis:"combined",usage:row.quantity},meter)]));
    assert.throws(()=>price({...row,usage:0.5},meter));
    const held=model.validateRow({...priced,usage:0.5});
    assert.equal(held.rate,null);
    assert.equal(held.previousRate.reason,"unverified");
    assert.equal(cost([held]),null);
    assert.equal(cost([price({...actual.row,usage:365},meter)]),Math.ceil(actual.cents/2));
  }
});

test("every related workload retains an independent offer and source after sorted CSV and saves",()=>{
  const related=components[service];
  assert.equal(related.length,7);
  const selected=new Map([[service,new Set(related.map(c=>c.label))]]);
  const draft=sheet.prepare("2 Defender for Cloud | eastus | Defender for Servers Plan 1");
  let n=0;
  const built=sheet.build(draft,new Map(),selected,()=>"defender-"+(++n));
  assert.equal(built.rows.length,8);
  assert.equal(review.inspect(built.rows).linked,7);
  assert.ok(built.rows.every(r=>r.usage===null && r.rate===null));
  assert.ok(built.rows.slice(1).every(r=>r.quantity===null));
  const rows=built.rows.map(r=>{
    const {row,meter}=samples.find(e=>e.row.unit===r.unit);
    return price({...r,region:row.region,sku:row.sku,quantity:row.quantity,usage:row.usage},meter);
  });
  assert.equal(cost(rows),120+2920+140+3000+1200+310+73+200);
  assert.equal(new Set(rows.map(r=>r.matchedMeter)).size,8);
  const saved=files.open(files.save(plan(rows)),now).project.rows;
  assert.deepEqual(saved,rows);
  const {headers,records}=files.inventory(plan(rows),true);
  const [header,...body]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.review(rows,header.cells,body,now);
  assert.equal(returned.unchanged.length,8);
  assert.deepEqual(answers.apply(returned,[],now).map(model.validateRow),rows.map(model.validateRow));
  const expired=files.open(files.save(plan(rows)),now+86400000).project.rows;
  assert.ok(expired.every(r=>r.rate===null && r.previousRate.reason==="expired"));
});

test("regional copies require the correct Global primary and identical dates, IDs, and rates",()=>{
  for(const {row:base,meter,cents} of samples) {
    const row={...base,region:"westus"};
    const target=offers.find(r=>r.sku===row.sku && r.unit===row.unit);
    if (!target.regionalPair) continue;
    const regional={...meter,isPrimaryMeterRegion:false,armRegionName:"westus"};
    const primary={...meter,armRegionName:target.pairRegion||"Global"};
    const read=(...items)=>retail.read(row,page(...items),now);
    assert.throws(()=>read(regional));
    assert.throws(()=>read(primary));
    for (const changes of [
      {meterId:"00000000-0000-4000-b000-999999999999"},
      {effectiveStartDate:"2026-02-01T00:00:00Z"},
      {retailPrice:4.8,unitPrice:4.8}
    ]) assert.throws(()=>read(regional,{...primary,...changes}));
    const paired={...row,...read(regional,primary)};
    assert.equal(paired.primaryRegion,primary.armRegionName);
    assert.equal(paired.region,row.region);
    assert.equal(cost([paired]),cents);
    assert.deepEqual(files.open(files.save(plan([paired])),now).project.rows,[paired]);
  }
});
