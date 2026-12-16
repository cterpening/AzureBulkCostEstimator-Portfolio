"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const sheet=require("./docs/plan-sheet.js");
const model=require("./docs/plan-model.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

const now=Date.parse("2026-02-01T11:00:00Z"), end="2026-02-01T11:30:00Z";
const service="Logic Apps", capacity="GB-month of workflow storage", ops="10K storage operations";
const plan=rows=>({rows,name:"Synthetic forecast",budget:null});
const base=(id,sku,unit,usage=1)=>({
  id,name:"Example "+id,service,region:"eastus",quantity:1,sku,unit,usage,included:0,source:"missing",rate:null
});
const page=Items=>({BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
  Count:Items.length,NextPageLink:null,Items});
const priced=(row,...items)=>({...row,...retail.read(row,JSON.stringify(page(items)),now)});
const offers=retail.options(service).filter(r=>r.apiService==="Storage");

function api(id,productName,productId,skuName,meterName,unitOfMeasure,price,tierMinimumUnits=0) {
  return {serviceName:"Storage",armRegionName:"eastus",productName,productId,skuName,meterName,
    unitOfMeasure,tierMinimumUnits,retailPrice:price,unitPrice:price,type:"Consumption",currencyCode:"USD",
    meterId:"11111111-1111-4111-8111-"+String(id).padStart(12,"0"),isPrimaryMeterRegion:true,
    effectiveStartDate:"2026-01-01T00:00:00Z",effectiveEndDate:end};
}

test("pasted workflow meters keep their exact units and never infer storage from a workflow count",()=>{
  const text=offers.map((r,i)=>"1 Logic Apps | eastus | "+r.sku+" | "+r.unit+
    (r.thresholds?" | | Independent storage "+i:"")).join("\n");
  const draft=sheet.prepare(text);
  let id=0;
  const {rows}=sheet.build(draft,new Map(),new Map(),()=>"feed-"+(++id));
  assert.equal(rows.length,offers.length);
  for (const [i,row] of rows.entries()) {
    assert.equal(row.sku,offers[i].sku);
    assert.equal(row.unit,offers[i].unit);
    assert.equal(row.usage,null);
    assert.equal(row.rate,null);
    assert.equal(row.scope,offers[i].thresholds?"Independent storage "+i:undefined);
  }
  assert.equal(retail.makeRequests(rows).meters.length,offers.length);
  assert.equal(model.calculate(plan(rows)).missing,rows.length);
});

test("Standard workflow storage requires the billed service, redundancy and operation class",()=>{
  const queue=base("q","Workflow queues GPv2 LRS Class 1",ops,2500/10000);
  const item=api(1,"Queues v2","DZH318Z0BNZ4","Standard LRS","LRS Class 1 Operations","10K",0.12);
  assert.equal(model.calculate(plan([priced(queue,item)])).total,3);
  for(const bad of [{serviceName:service},{productName:"Tables"},{productId:"DZH318Z0BNZ5"},
    {skuName:"Standard ZRS"},{meterName:"Class 2 Operations"},{meterName:"LRS Class 1 Additional IO"},
    {unitOfMeasure:"1"},{isPrimaryMeterRegion:false},{tierMinimumUnits:1},
    {effectiveStartDate:end},{armRegionName:"Global"}]) {
    assert.throws(()=>priced(queue,{...item,...bad}));
  }
  for(const change of [{unit:"action execution"},{unit:"GB-month retained"},{region:"Global"},
    {sku:"Standard plan"},{sku:"Workflow queues GPv2 LRS Class 2"}]) {
    assert.throws(()=>priced({...queue,...change},item));
  }
  const share=base("file","Workflow files transaction optimized GRS read",ops,10);
  const primary={...api(2,"Files","DZH318Z0BP0B","Standard LRS","Read Operations","10K",0.095),armRegionName:"Global"};
  const local={...primary,armRegionName:"eastus",skuName:"Standard GRS",isPrimaryMeterRegion:false};
  const file=priced(share,local,primary);
  assert.equal(file.primaryRegion,"Global");
  assert.equal(model.calculate(plan([file])).total,95);
  assert.throws(()=>priced(share,primary));
  assert.throws(()=>priced(share,local));
  assert.throws(()=>priced(share,local,{...primary,effectiveStartDate:"2026-01-02T00:00:00Z"}));
  assert.throws(()=>priced(share,local,{...primary,skuName:"Standard ZRS"}));
  const table=base("table","Workflow tables Standard LRS read",ops);
  assert.throws(()=>priced(table,api(1,"Tables","DZH318Z0BNZ5","Account Encrypted LRS",
    "Account Encrypted Read Operations","10K",0.01)));
});

test("Hot workflow capacity binds all GPv2 tiers to one matching schedule and one volume group",()=>{
  const item={...base("blob","Workflow blobs GPv2 Hot LRS",capacity,512000),scope:"One paid meter"};
  const steps=[[0,0.08],[51200,0.05],[512000,0.03]].map(([start,price])=>
    api(3,"Blob Storage","DZH318Z0BNZJ","Hot LRS","Hot LRS Data Stored","1 GB/Month",price,start));
  const aliases=steps.map(i=>({...i,productName:"General Block Blob v2",
    productId:"DZH318Z0BPH7",isPrimaryMeterRegion:false}));
  const all=[...aliases,...steps].reverse();
  const first=priced(item,...all);
  const other={...first,id:"second",usage:100};
  assert.equal(first.bands,"51200=0.05 | 512000=0.03");
  assert.equal(first.primaryRegion,undefined);
  const result=model.calculate(plan([first,other]));
  assert.equal(result.total,51200*8+460800*5+100*3);
  assert.equal(result.pricingGroups.length,1);
  assert.equal(result.total,result.rows[0].cost+result.rows[1].cost);
  assert.throws(()=>priced({...item,scope:""},...all));
  assert.throws(()=>priced({...item,included:1},...all));
  for(const partial of [aliases,steps,all.slice(1),[...all,steps[0]]]) assert.throws(()=>priced(item,...partial));
  for(const bad of [{tierMinimumUnits:50000},{productId:"DZH318Z0BNZJ"},{isPrimaryMeterRegion:true},
    {armRegionName:"westus"},{meterId:api(8).meterId},{retailPrice:0.15,unitPrice:0.15},
    {effectiveStartDate:"2026-01-02T00:00:00Z"}]) {
    assert.throws(()=>priced(item,...steps,aliases[0],{...aliases[1],...bad},aliases[2]));
  }
});

test("explicit links can cover Standard storage with existing account rows exactly once",()=>{
  const cpu=base("cpu","Standard plan","vCPU-hour",100);
  const storage={...base("queue","GPv2 ZRS","GB-month",3),service:"Queue Storage"};
  const tables={...base("table","Account Encrypted LRS","GB-month",7),service:"Table Storage"};
  const io={...base("io","GPv2 Hot LRS","10K read operations",1.5),service:"Blob Storage"};
  const manual=[cpu,storage,tables,io].map(row=>({...row,source:"manual",rate:0.25}));
  const edits=[{id:"cpu",label:"Workflow storage",links:["queue","table"]},
    {id:"cpu",label:"Storage operations",link:"io"}];
  const linked=review.apply(manual,edits);
  const inspect=rows=>review.inspect(rows).items.filter(item=>item.row.id==="cpu" && item.state==="linked");
  assert.equal(inspect(linked).length,2);
  assert.equal(linked.length,manual.length);
  assert.equal(model.calculate(plan(linked)).total,2788);
  assert.equal(inspect(linked.map(r=>r===linked[1]?{...r,sku:"GPv2 GRS"}:r)).length,1);
  for(const unit of ["GB","GB retrieved","GiB-month of snapshot overflow","10K write operations"]) {
    assert.throws(()=>review.apply([manual[0],{...manual[1],unit}],[
      {id:"cpu",label:"Workflow storage",link:"queue"}]));
  }
  assert.throws(()=>review.apply(manual,[{id:"cpu",label:"Storage operations",link:"queue"}]));
  assert.throws(()=>review.apply(manual,[{id:"cpu",label:"Workflow storage",link:"io"}]));
  assert.deepEqual(files.open(files.save(plan(linked)),now).project.rows,linked);
});

test("all workflow offers preserve billed units, meter IDs, regional evidence and scope through sorted CSV",()=>{
  const products=new Set(offers.map(r=>r.product));
  assert.deepEqual(products,new Set(["General Block Blob v2","Tables","Queues v2","Files"]));
  const rows=offers.map((r,i)=>{
    const data=r.unit===capacity;
    assert.equal(r.unit,data?capacity:ops);
    assert.equal(r.apiUnit,data?"1 GB/Month":"10K");
    assert.ok(r.usageNote.length>30);
    const row=base("sample-"+i,r.sku,r.unit,r.thresholds?512100:125);
    if (r.thresholds) row.scope="Separate meter "+i;
    const prices=r.thresholds?[[0,0.07],[51200,0.05],[512000,0.01]]:[[0,0.04]];
    const items=prices.flatMap(([start,price])=>{
      const primary=api(i+1,r.primaryProduct?.name||r.product,r.primaryProduct?.id||r.productId,
        r.sharedSku||r.apiSku,r.meter,r.apiUnit,price,start);
      if (!r.primaryProduct && !r.regionalPair) return [primary];
      const local={...primary,skuName:r.apiSku,productName:r.product,productId:r.productId,isPrimaryMeterRegion:false};
      if(r.regionalPair) primary.armRegionName="Global";
      return [local,primary];
    });
    const verified=priced(row,...items);
    assert.equal(model.calculate(plan([verified])).total,r.thresholds?51200*7+460800*5+100:500);
    return verified;
  });
  const {headers,records}=files.inventory(plan(rows),true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(rows,head.cells,body,now);
  assert.equal(diff.unchanged.length,offers.length);
  const returned=answers.apply(diff,[],now);
  assert.deepEqual(returned.map(model.validateRow),rows.map(model.validateRow));
  const saved=files.save(plan(returned));
  assert.deepEqual(files.open(saved,now).project.rows,rows);
  const expired=files.open(saved,Date.parse(end)).project.rows;
  assert.ok(expired.every(r=>r.rate===null && r.previousRate.reason==="expired"));
});
