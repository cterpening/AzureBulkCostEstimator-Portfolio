"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const rules=require("./docs/retail-analytics.js");
const retail=require("./docs/plan-retail.js");
const profiles=require("./docs/plan-services.js").profiles;
const components=require("./docs/plan-components.js");
const model=require("./docs/plan-model.js");

test("analytics offers match a documented guide or component and keep billing locations explicit",()=>{
  assert.equal(rules.length,77);
  for (const rule of rules) {
    const {service,unit,sku}=rule;
    const units=[profiles[service].unit,...(components[service]||[]).filter(c=>!c.service).map(c=>c.unit)];
    assert.ok(units.includes(unit),service+" "+sku+" "+unit);
    assert.ok(retail.options(service).includes(rule));
    const region=rule.global?"Global":"eastus";
    const request=retail.request({...rule,region});
    const filter=new URL(retail.url(request)).searchParams.get("$filter");
    assert.ok(filter.includes("meterName eq '"+rule.meter+"'"));
    assert.throws(()=>retail.request({...rule,region:rule.global?"eastus":"Global"}));
  }
  const capacities=rules.filter(r=>r.service==="Microsoft Fabric" && r.unit==="capacity-hour");
  assert.equal(capacities.length,11);
  assert.ok(capacities.every(r=>r.meter==="Compute Pool Capacity Usage CU" && r.multiplier>1));
  assert.equal(rules.some(r=>r.apiSku.startsWith("Self Hosted") && r.unit==="DIU-hour"),false);
  assert.equal(rules.some(r=>/Trial|SSIS|Wrangling|Photon/.test(r.apiSku+r.product)),false);
});

test("fictional hosted copy, orchestration, execution and mapping charges add once",()=>{
  const cases=[
    ["Azure integration runtime","1K orchestration runs",2.5,1.5,"Global","Cloud Orchestration Activity Run","1K"],
    ["Azure integration runtime copy","DIU-hour",8,0.5,"Global","Cloud Data Movement","1 Hour"],
    ["Azure integration runtime Pipeline Activity","pipeline runtime-hour",5,0.25,"Global","Cloud Pipeline Activity","1 Hour"],
    ["Azure integration runtime External Pipeline Activity","external runtime-hour",1,0.5,"Global","Cloud External Pipeline Activity","1 Hour"],
    ["General Purpose mapping data flow","vCore-hour",10,0.25,"eastus","vCore","1 Hour"]
  ];
  const service="Data Factory";
  const rows=cases.map(([sku,unit,usage,,region],i)=>({service,sku,unit,usage,region,
    name:sku,quantity:1,rate:null,included:0,id:"charge-"+i,source:"missing"}));
  const checkedAt="2026-03-02T10:00:00Z";
  const now=Date.parse(checkedAt);
  const results=rows.map((row,i)=>{
    const [,,,price,region,meterName,unitOfMeasure]=cases[i];
    const item={type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,tierMinimumUnits:0,
      retailPrice:price,unitPrice:price,effectiveStartDate:checkedAt,armRegionName:region,
      serviceName:"Azure Data Factory v2",productName:i===4?"Azure Data Factory v2 Data Flow - General Purpose":"Azure Data Factory v2",
      meterName,skuName:i===4?"vCore":"Cloud",unitOfMeasure,meterId:"abcdef12-abcd-4def-8123-00000000000"+i};
    return retail.select(retail.request(row),{Items:[item],Count:1,NextPageLink:null,BillingCurrency:"USD",
      CustomerEntityType:"Retail",CustomerEntityId:"Default"},checkedAt,now);
  });
  const review=retail.preview(rows,{kind:retail.resultsKind,results},now);
  const estimate=model.calculate({name:"Factory",budget:null,rows:retail.apply(rows,review.matched,now)});
  assert.deepEqual(estimate.rows.map(r=>r.cost),[375,400,125,50,250]);
  assert.equal(estimate.total,1200);
});
