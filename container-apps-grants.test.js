"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const retail=require("./docs/plan-retail.js");
const model=require("./docs/plan-model.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const now=Date.parse("2026-06-01T00:00:00Z"), day=86400000;
const plan=rows=>({name:"Example subscription",budget:null,rows});
const risks=rows=>retail.allowanceRisks(rows,now);
const checks=rows=>review.inspect(rows,now).items.filter(i=>i.allowance);
const storage="GiB-second", cpu="vCPU-second", service="Container Apps";
function app(id,state,unit=storage) {
  const memory=unit===storage;
  return {id,name:"App "+id,service,region:"eastus",sku:"Consumption · "+state+(memory?" memory":" CPU"),
    unit,quantity:1,usage:400000,included:memory?360000:180000,source:"manual",rate:0.001,quoteRef:"One offer"};
}
function lookup(input,rate=0.002) {
  const {quoteRef,...row}=input;
  const r=retail.pricingRule(row);
  const offer={serviceName:r.apiService,productName:r.product,skuName:r.apiSku,meterName:r.meter,
    unitOfMeasure:r.apiUnit,armRegionName:row.region,meterId:"12345678-1234-4234-8234-000000000001",
    tierMinimumUnits:0,retailPrice:rate,unitPrice:rate,type:"Consumption",currencyCode:"USD",
    effectiveStartDate:"2026-01-01T00:00:00Z",isPrimaryMeterRegion:true};
  const page={Count:1,Items:[offer],NextPageLink:null,BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"};
  return {...row,...retail.read(row,JSON.stringify(page),now)};
}
function named(row,scope,units=row.included) {
  return {...row,scope,included:0,rate:0,bands:model.decimalText(units)+"="+model.decimalText(row.rate)};
}
const confirm=rows=>review.apply(rows,checks(rows).map(({row,label})=>({
  id:row.id,label,reason:"Independent subscription grants verified"
})),now);

test("the same subscription cannot silently receive a second Container Apps memory grant",()=>{
  const active=app("a","active"),idle=app("i","idle");
  const rows=[active,idle];
  const result=model.calculate(plan(rows));
  assert.equal(result.total,8000);
  const [item]=checks(rows);
  assert.equal(item.label,"Repeated included units");
  assert.equal(item.state,"open");
  assert.match(item.hint,/720,000 GiB-second.*360,000 GiB-second/);
  assert.deepEqual(risks(result.rows),[item.allowance]);
  assert.throws(()=>review.poolIncluded(rows,item.token,"Shared",now));
  const report=csv(files.exportCSV(plan(rows),null,now));
  assert.equal(report.at(-1).cells[report[0].cells.indexOf("Status")],"Priced subtotal");
  const split=[{...active,included:170000},{...idle,included:190000}];
  assert.deepEqual(checks(split),[]);
  assert.equal(model.calculate(plan(split)).total,44000);
  assert.equal(model.calculate(plan([{...idle,included:0},active])).total,44000);
  const [a,b]=split;
  const [excess]=checks([a,{...b,included:190000.000001}]);
  assert.equal(excess.allowance.assigned,"360,000.000001");
});

test("mixed active and idle price evidence keeps CPU, memory and request entitlements separate",()=>{
  const rows=[lookup(app("01","active")),{...app("02","idle"),region:"westus"},
    lookup(app("03","idle",cpu),0.015),app("04","active",cpu)];
  const extra={...rows[1],id:"requests",unit:"million requests",sku:"Consumption requests (exclude jobs)",included:2};
  const items=checks([...rows,extra]);
  assert.equal(items.length,2);
  assert.deepEqual(items.map(i=>[i.allowance.units,i.unit,i.allowance.rowIds]),[
    [360000,storage,["01","02"]],[180000,cpu,["03","04"]]
  ]);
  for (const row of rows) {
    const note=retail.allowance(retail.pricingRule(row));
    assert.match(note,/across active and idle/);
    assert.ok(note.includes(row.included.toLocaleString("en-US")));
  }
  const checked=confirm(rows);
  assert.deepEqual(checks(checked.toReversed()).map(i=>i.state),["excluded","excluded"]);
  const saved=files.save(plan(checked),plan(checked));
  const reopened=files.open(saved,now).project;
  assert.deepEqual(reopened.rows,checked);
  const {headers,records}=files.inventory(reopened,true,true);
  const [heading,...data]=csv(files.csvTable(headers,records.reverse()));
  assert.deepEqual(answers.apply(answers.review(checked,heading.cells,data,now),[],now),checked);
  const changed=checked.map(r=>r.id==="04"?{...r,rate:0.004}:r);
  assert.deepEqual(checks(changed).map(i=>i.state),["excluded","open"]);
  const expired=files.open(saved,now+day);
  assert.deepEqual(checks(expired.project.rows),[]);
  assert.equal(model.calculate(expired.project).total,null);
  assert.equal(review.inspect(expired.baseline.rows,null).items.filter(i=>i.allowance && i.state==="excluded").length,2);
});

test("a pricing group claims its allowance once, independently of readings and assignment order",()=>{
  const first=named(app("a","active"),"Active",220000);
  const second={...first,id:"c",scope:"ACTIVE",usageBasis:"combined",quantity:3};
  const idle=named(app("b","idle"),"Idle",140000);
  assert.deepEqual(risks([first,second,idle]),[]);
  const over={...idle,bands:"2000=0 | 140001=0.0005"};
  const [item]=checks([first,second,over]);
  assert.equal(item.label,"Duplicate free allowance");
  assert.equal(item.allowance.assigned,"360,001");
  assert.deepEqual(item.allowance.scopes,["Active","Idle"]);
  assert.equal(item.allowance.rowIds.length,3);
  assert.throws(()=>review.mergeAllowance([first,second,over],item.allowance.key,"Active","Idle",now));
  const flat=lookup({...app("retail","idle"),included:140001});
  const mixed=[first,second,flat];
  const [risk]=risks(mixed);
  assert.deepEqual(risk.scopes,["Active"]);
  assert.deepEqual(risk.individualIds,["retail"]);
  assert.deepEqual(checks(confirm(mixed).toReversed()).map(i=>i.state),["excluded"]);
  for(const patch of [{usage:null},{quantity:null},{source:"sample"},{usage:0},{meterId:flat.matchedMeter},
    {sku:"Private offer"},{unit:"GiB-hour"},{checkedAt:new Date(now-day).toISOString()}]) {
    assert.deepEqual(risks([first,second,{...flat,...patch}]),[]);
  }
  assert.deepEqual(risks([first,{...second,bands:"210000=0.001"},flat]),[]);
});

test("verified free-first grants flag distinct partial schedules over the limit without combining meters",()=>{
  for(const r of retail.rules.filter(r=>r.freeFirst)) {
    const limit=r.thresholds[0];
    const a={...app("a","active"),service:r.service,region:r.global?"Global":"eastus",sku:r.sku,unit:r.unit,
      included:limit/2,rate:0.01};
    const b={...a,id:"b",rate:0.02};
    assert.deepEqual(risks([a,b]),[],r.meter);
    const over={...b,included:(Math.round(limit*500000)+1)/1000000};
    const [risk]=risks([a,over]);
    assert.equal(risk.units,limit,r.meter);
    assert.deepEqual(risk.rowIds,["a","b"]);
    assert.deepEqual(risks([a,{...over,sku:"Unrelated offer"}]),[]);
  }
  const log={...app("a","active"),service:"Monitor",sku:"Analytics Logs PAYG (billing account)",unit:"GB",included:3};
  const second={...log,id:"b",service:"Application Insights",included:2.5,region:"westus"};
  assert.equal(risks([log,second])[0].service,"Analytics Logs");
  const [a,b]=retail.options("Bandwidth").filter(r=>r.freeFirst);
  assert.deepEqual(risks([{...log,service:a.service,sku:a.sku,included:60},
    {...second,service:b.service,sku:b.sku,included:41}])[0].meters,[a.sku,b.sku]);
  const ops={...log,service:"Service Bus",sku:"Standard operations",unit:"million operations",included:13};
  assert.deepEqual(risks([ops,{...ops,id:"b",region:"uaenorth",included:1}]),[]);
});

test("a larger shared grant review supersedes prior same-meter decisions without erasing them",()=>{
  const rows=[app("a","active"),app("b","active")];
  const reviewed=confirm(rows);
  assert.equal(checks(reviewed)[0].state,"excluded");
  const expanded=[...reviewed,app("c","idle")];
  assert.equal(checks(expanded).length,1);
  assert.equal(checks(expanded)[0].state,"open");
  assert.equal(checks(expanded.slice(0,2))[0].state,"excluded");
  const many=Array.from({length:10000},(_,i)=>({...app("row"+i,i%2?"idle":"active"),rate:(i+1)/100000}));
  const [warning]=checks(many);
  assert.equal(warning.allowance.rowIds.length,10000);
  assert.equal(warning.allowance.assigned,"3,600,000,000");
  assert.equal(checks(confirm(many).toReversed())[0].state,"excluded");
});
