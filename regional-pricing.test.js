"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const files=require("./docs/plan-files.js");
const review=require("./docs/plan-review.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const now=Date.parse("2026-10-03T12:00:00.000Z");
const plan=rows=>({name:"Example",budget:null,rows});
const row=(id,service,sku,unit,usage,quantity=1,region="eastus")=>({
  id,name:id,service,sku,region,unit,quantity,usage,included:0,source:"missing",rate:null
});
const meter=(skuName,meterName,price,patch={})=>({
  skuName,meterName,armRegionName:"eastus",type:"Consumption",retailPrice:price,unitPrice:price,
  unitOfMeasure:"1 Hour",currencyCode:"USD",isPrimaryMeterRegion:true,
  tierMinimumUnits:0,meterId:"d64ff074-c612-4cef-9c1c-000000000001",effectiveStartDate:"2026-01-01T00:00:00Z",...patch
});
const read=(draft,...Items)=>retail.read(draft,JSON.stringify({
  Items,Count:Items.length,BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",NextPageLink:null
}),now);
function roundtrip(rows) {
  const {headers,records}=files.inventory(plan(rows),true);
  const [header,...body]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.review(rows,header.cells,body,now);
  assert.equal(returned.unchanged.length,rows.length);
  const restored=answers.apply(returned,[],now);
  assert.deepEqual(restored,rows);
  assert.deepEqual(files.open(files.save(plan(restored)),now).project.rows,rows);
}

test("all nine DocumentDB PAYG equivalents require the correct role and ARM SKU before node scaling",()=>{
  const rows=[];
  for(const [sku,api,arm,multiplier] of [
    ["M10","B1MS","B1MS",1],["M20","Burstable 2 vCore","2 vCore - burstable",1],
    ["M25","B2MS","B2MS",1],
    ...[["M30",2],["M40",4],["M50",8],["M60",16],["M80",32],["M200",64]]
      .map(([name,n])=>[name,"Coordinator Node 1 vCore","Azure_Cosmos_DB_for_MongoDB_Coordinator_Node_1vCore",n])
  ]) {
    const node=row(sku,"DocumentDB",sku,"node-hour",5,2);
    const record=meter(api,"vCore",0.125,{serviceName:"Azure Cosmos DB",productName:"Azure DocumentDB",
      productId:"DZH318Z0J95H",armSkuName:arm});
    for(const bad of [{armSkuName:"B2S"},{armSkuName:undefined},{skuName:"Worker Node 1 vCore"},
        {productId:undefined},{productId:"another"},{meterName:"Storage"},{unitOfMeasure:"1/Month"}]) {
      assert.throws(()=>read(node,{...record,...bad}));
    }
    const priced={...node,...read(node,record)};
    assert.equal(model.calculate(plan([priced])).total,125*multiplier);
    assert.equal(review.companionSku(node,"GiB-month of data"),"General Purpose Storage");
    rows.push(priced);
  }
  roundtrip(rows);
  for(const sku of ["M300","M200 Autoscale","M30 reserved"]) assert.throws(()=>retail.request({...rows[0],sku}));
  for(const region of ["austriaeast","southeastasia3","saudiarabiaeast","unknown"]) {
    assert.throws(()=>retail.request({...rows[0],region}),/quote/);
    assert.throws(()=>retail.request(row("data","DocumentDB","General Purpose Storage","GiB-month of data",512,1,region)));
  }
});

test("a Cassandra data center links an existing same-region disk only once and reviews excess backup separately",()=>{
  const service="Managed Instance for Apache Cassandra";
  const n=row("n",service,"D2s v4","node-hour",600,3);
  const existing={...row("d","Managed Disks","P30 LRS","disk-month",1,12),rate:5,source:"manual"};
  const charges=review.apply([n,existing],[
    {id:"n",label:"Persistent disks",link:"d"},
    {id:"n",label:"Extra backup storage",add:"b"}
  ]);
  assert.equal(charges[2].sku,"Backup beyond two included copies");
  assert.equal(charges[2].unit,"GB-month of backup");
  assert.equal(charges[2].quantity,null);
  assert.equal(review.inspect(charges).linked,2);
  assert.equal(model.calculate(plan(charges)).known,6000);
  const moved=charges.map(r=>r.id==="d"?{...r,region:"westus"}:r);
  assert.equal(review.inspect(moved).linked,1);
  const [owner,disk]=review.apply([n],[{id:"n",label:"Persistent disks",add:"direct"}]);
  assert.equal(disk.service,service);
  assert.equal(disk.sku,"");
  assert.equal(disk.quantity,null);
  const priced={...disk,sku:"P30 disk (count once across disk rows)",quantity:12,usage:1};
  assert.equal(retail.request(priced).sku,priced.sku);
  assert.equal(owner.quantity,3);
});

test("full-month DNS bands require a consistent zone population before and after price matching",()=>{
  for(const kind of ["Public","Private"]) {
    const rule=kind+" zones (full month)";
    const a={...row("a","DNS",rule,"zone-month",1,15,"Nonregional"),scope:"billing"};
    const b={...a,id:"b",usage:12,usageBasis:"combined",quantity:12};
    const first=meter(kind,kind+" Zone",0.60,{armRegionName:"",unitOfMeasure:"1",serviceName:"Azure DNS",productName:"Azure DNS"});
    const second={...first,tierMinimumUnits:25,retailPrice:0.15,unitPrice:0.15};
    for (const patch of [{scope:""},{usage:0.5},{usage:2},{region:"Global"},{usageBasis:"combined",usage:14}]) {
      assert.throws(()=>read({...a,...patch},first,second));
    }
    assert.throws(()=>read(a,first));
    assert.throws(()=>read(a,first,{...second,tierMinimumUnits:26}));
    assert.throws(()=>read(a,first,{...second,skuName:kind==="Public"?"Private":"Public"}));
    const rows=[a,b].map(r=>({...r,...read(r,second,first)}));
    roundtrip(rows);
    assert.equal(model.calculate(plan(rows)).total,1530);
    const edited=[rows[0],{...rows[1],quantity:13}];
    const held=model.calculate(plan(edited));
    assert.equal(held.total,null);
    assert.ok(held.rows.every(r=>r.cost===null && r.scopeIssue.includes("full month")));
    assert.equal(model.calculate(files.open(files.save(plan(edited)),now).project).total,null);
    const target=row("other","DNS","Public queries","million queries",5,1,"Nonregional");
    const item=review.inspect([a]).items.find(r=>r.label==="DNS queries");
    assert.equal(review.matches(item,target),kind==="Public");
  }
});

test("each time conversion reopens one decision if any member changes, without merging distinct charges",()=>{
  for(const [service,a,b,another] of [
    ["Firewall Manager","policy-month","policy-hour","policy-region-month"],
    ["Integration Accounts","account-hour","account-month"],
    ["NetApp Files","GiB-hour","GiB-month","GiB-month of cool storage"],
    ["NetApp Files","GiB-month of cool storage","GiB-hour of cool storage","GiB-month of backup"],
    ["Container Instances","vCPU-hour","vCPU-second","GB-hour"],
    ["Container Instances","GB-second","GB-hour","licensed vCPU-hour"],
    ["Container Instances","licensed vCPU-hour","licensed vCPU-second","vCPU-hour"],
    ["Update Manager","server-day","server-month"]
  ]) {
    const rows=[row("a",service,"Example",a,1),row("b",service,"Example",b,1)];
    if(another) rows.push(row("c",service,"Example",another,1));
    const tests=rs=>review.inspect(rs).items.filter(i=>i.label==="Potential duplicate time");
    assert.equal(tests(rows).length,1);
    const change={id:"a",label:tests(rows)[0].label,reason:"Separate example workloads"};
    const checked=review.apply(rows,[change]);
    assert.equal(tests(checked.slice().reverse())[0].state,"excluded");
    assert.equal(tests(checked.map(r=>r.id==="b"?{...r,usage:0.5}:r))[0].state,"open");
    assert.equal(tests(checked.map(r=>r.id==="b"?{...r,region:"westus"}:r)).length,0);
  }
});

test("a 730-hour NetApp price covers one fixed planning duration, never the entire variable month",()=>{
  for (const [name,api,unit] of [
    ["Standard capacity pool","Standard","GiB"],
    ["Premium Double Encrypted capacity pool","Premium Double Encrypted","GiB"],
    ["Flexible capacity pool","Flexible Service Level","GiB"],
    ["Cool capacity removed from hot pool","Standard Storage with Cool Access","cool"]
  ]) {
    const measure=period=>"GiB-"+period+(unit==="cool"?" of cool storage":"");
    const bill=meter(api,api+" Capacity",0.000125,{unitOfMeasure:"1 GiB/Hour",
      serviceName:"Azure NetApp Files",productName:"Azure NetApp Files"});
    const native=row("hours","NetApp Files",name,measure("hour"),1024*730);
    const monthly=row("month","NetApp Files",name+" (730 h)",measure("month"),1024);
    const priced=[native,monthly].map(r=>({...r,...read(r,bill)}));
    assert.equal(priced[1].rate,0.09125);
    for(const r of priced) assert.equal(model.calculate(plan([r])).total,9344);
    roundtrip(priced);
    assert.throws(()=>read({...native,unit:monthly.unit},bill));
    assert.throws(()=>retail.request({...monthly,region:"austriaeast"}));
    assert.throws(()=>read(monthly,{...bill,unitOfMeasure:"1 GiB/Month"}));
    if(api==="Standard") {
      assert.equal(review.companionSku(monthly,"GiB-month of cool storage"),"Cool capacity removed from hot pool (730 h)");
    }
    if(api==="Flexible Service Level") {
      assert.equal(review.companionSku(monthly,"MiB/s-hour above baseline"),"Flexible throughput above 128 MiB/s per pool");
    }
  }
});
