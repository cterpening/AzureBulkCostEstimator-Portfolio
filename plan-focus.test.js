"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const focus=require("./docs/plan-focus.js");
const files=require("./docs/plan-files.js");
const importer=require("./docs/plan-import.js");
const answers=require("./docs/plan-answers.js");
const model=require("./docs/plan-model.js");
const review=require("./docs/plan-review.js");
const retail=require("./docs/plan-retail.js");
const regions=require("./docs/plan-regions.js");

const header=["ProviderName","ResourceId","SkuPriceId","ResourceType","ServiceName","ChargeDescription",
  "PricingUnit","RegionId","ResourceName","BillingPeriodStart","BillingAccountId","ListUnitPrice","BilledCost","ConsumedQuantity"];
const raw=(resource="/resource/1",price="-2",changes={})=>{
  const source={ProviderName:"Microsoft",ResourceId:resource,SkuPriceId:price,ResourceType:"Disk",ServiceName:"Virtual Machines",
    ChargeDescription:'SSD, "managed"',PricingUnit:"1/Month",RegionId:"East US",ResourceName:"Fictional disk",
    BillingPeriodStart:"2026-01-01",BillingAccountId:"private-account",ListUnitPrice:"43.24",BilledCost:"439.21",ConsumedQuantity:"1952",...changes};
  return header.map(h=>source[h]);
};
const parse=(...records)=>focus.analyze(files.csvTable(header,records)).views;
const plan=rows=>({name:"FOCUS test",budget:null,rows});
const identified=(r,i=0)=>({...r,id:"focus-12345678-abcd-4def-abc0-"+String(i).padStart(12,"0")});
const quoted=r=>({...r,sku:"P10 LRS",service:"Managed Disks",unit:"disk-month",quantity:2,usage:1,
  source:"manual",rate:4,quoteRef:"Demo",quoteUntil:"2029-01-01T00:00:00Z"});
const at=Date.parse("2026-06-01T00:00:00Z");

test("only inventory dimensions enter the plan, regardless of provider order and repeated billing lines",()=>{
  const disk=raw();
  const views=parse(raw("x","1",{ProviderName:"Example"}),disk,disk,raw("/resource/1","p2",{RegionId:"westus",PricingUnit:"GB"}));
  assert.deepEqual(Object.values(views).map(v=>v.length),[1,1,2]);
  const r=views.meter[0];
  assert.deepEqual([r.region,r.inventorySource.price,r.inventorySource.lines,r.inventorySource.charge],["eastus","-2",2,'SSD, "managed"']);
  assert.deepEqual([r.service,r.sku,r.quantity,r.unit,r.usage,r.rate],["Confirm meter","",null,"",null,null]);
  assert.equal(views.resource[0].region,"");
  assert.equal(views.resource[0].inventorySource.regions,"East US | westus");
  assert.ok(!("meterId" in r));
  const saved=files.save(plan(views.meter.map(identified)));
  assert.doesNotMatch(saved,/private-account|43\.24|439\.21|1952/);
  assert.throws(()=>model.validateRow({...identified(r),unit:"hour",rate:0,source:"manual"}),/Confirm the billable/);
  assert.throws(()=>retail.request({...r,unit:"hour",sku:"X",meterId:"00000000-0000-4000-8000-000000000000"}),/Confirm/);
  const ready=identified({...r,service:"Managed Disks",unit:"disk-month",sku:"P10 LRS"});
  assert.doesNotMatch(JSON.stringify(retail.makeRequests([ready])),/private-account|resource\/1|Fictional|managed"|Demo|"-2"/);
});

test("batches never cross billing dimensions and never use historical consumption",()=>{
  const {meter}=parse(raw(),raw("/resource/2"),raw("/resource/3","42"),raw("/resource/4","-2",{RegionId:"westus"}));
  const before=meter.map(r=>r.inventorySource);
  assert.equal(focus.map(meter,0,"Managed Disks","disk-month",true).length,2);
  assert.equal(focus.targets(meter,0).length,0);
  assert.deepEqual(meter.map(r=>r.inventorySource),before);
  for (const r of meter) assert.deepEqual([r.quantity,r.usage,r.rate],[null,null,null]);
  assert.throws(()=>focus.map(meter,2,"Managed Disks","=bad",true),/formula/);
  assert.throws(()=>focus.map(meter,2,"Imaginary","unit"),/service/);
});

test("price ID text, original resources, manual quote, baseline and expiry survive repeated CSV and plan returns",()=>{
  const {meter}=parse(raw(),raw("/resource/"+"b".repeat(460),"00001538765432101234"));
  const project=plan(meter.map(identified).map(quoted));
  const {headers,records}=files.inventory(project,true,true);
  const csv=files.csvTable(headers,records.reverse());
  assert.match(csv,/'-2/);
  const [head,...lines]=importer.csv(csv);
  let rows=[];
  for(let n=0;n<2;n++){
    rows=answers.apply(answers.review(rows,head.cells,lines,at),[],at);
    assert.equal(model.calculate(plan(rows)).total,1600);
    assert.deepEqual(rows.map(r=>r.inventorySource),[...project.rows].reverse().map(r=>r.inventorySource));
  }
  const data=files.save(plan(rows),project);
  const {project:current,baseline}=files.open(data,Date.parse("2029-01-01T00:00:00Z"));
  assert.equal(model.calculate(baseline).total,1600);
  assert.ok(current.rows.every(r=>r.previousRate.quoteRef==="Demo" && r.rate===null));
  const bad=structuredClone(lines);
  bad[0].cells[headers.indexOf("Source resource ID")]=bad[1].cells[headers.indexOf("Source resource ID")];
  assert.throws(()=>answers.review(rows,headers,bad,at),/Source details differ/);
  const removed=lines.map(({number,cells})=>({number,cells:cells.slice(0,headers.indexOf("Source grouping"))}));
  for (const old of [[],rows]) assert.throws(()=>answers.review(old,headers,removed,at),/FOCUS/);
  assert.throws(()=>model.calculate(plan([...rows,{...rows[0],id:"other"}])),/already in the plan/);
  assert.throws(()=>model.calculate(plan([...rows,identified(parse(raw()).resource[0],3)])),/separate FOCUS/);
});

test("unknown regions, case variants, mixed accounts, missing identifiers and incomplete evidence fail safely",()=>{
  const r=identified(parse(raw("r","p",{RegionId:"unrecognizedinternalregion"})).meter[0]);
  assert.equal(r.region,"");
  assert.throws(()=>model.validateRow(quoted(r)),/billing region/);
  assert.throws(()=>parse(raw(),raw("/RESOURCE/1")),/capitalization/);
  assert.throws(()=>parse(raw(),raw(undefined,undefined,{BillingAccountId:"a"})),/single Microsoft/);
  assert.throws(()=>parse(raw(),raw(undefined,undefined,{BillingPeriodStart:"2026-02"})),/single Microsoft/);
  assert.throws(()=>parse(raw("r","")),/Missing resource/);
  assert.throws(()=>parse(raw(),raw(undefined,undefined,{PricingUnit:"seconds"})),/conflicting meter/);
  const invalid=files.csvTable(header,[raw("r","bogus")]).replace("bogus","-2+1");
  assert.throws(()=>focus.analyze(invalid),/formula/);
  assert.throws(()=>parse(raw("r","1",{ProviderName:"Example"})),/No Microsoft/);
  const all=regions.entries.map(({code})=>raw("/resource/"+code,"1",{RegionId:code}));
  assert.equal(parse(...all).type[0].inventorySource.regions.split(" | ").length,71);
});

test("multi-meter summaries only show a priced subtotal until scope is explicitly reviewed",()=>{
  const views=parse(raw(),raw("/resource/1","2",{ChargeDescription:"Disk storage operations",PricingUnit:"10K"}));
  const row=quoted(identified(views.resource[0]));
  const label="FOCUS charge coverage";
  const check=rows=>review.inspect(rows).items.find(i=>i.label===label);
  assert.equal(check([row]).state,"open");
  assert.throws(()=>review.apply([row],[{id:row.id,label,add:"extra"}]),/reason/);
  const done=review.apply([row],[{id:row.id,label,reason:"Operations billed under a separate agreement."}]);
  assert.equal(check(done).state,"excluded");
  assert.equal(check([{...done[0],usage:2}]).state,"open");
  assert.equal(check(views.meter.map(identified).map(quoted)),undefined);
});
