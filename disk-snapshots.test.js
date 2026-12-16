"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const sheet=require("./docs/plan-sheet.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const service="Disk Snapshots", now=Date.parse("2026-09-01T00:00:00Z");
const copy="Cross-region copy bandwidth", reads="Managed cross-region copy reads";
const unit="GB inter-region outbound", route="Different region within the same continent";
const retained={service,id:"snapshot",name:"Example retained storage",sku:"Standard HDD Managed Disks snapshots LRS",
  unit:"GB-month",region:"eastus",quantity:1,usage:90,included:0,source:"manual",rate:0.05};
const transfer={...retained,id:"transfer",service:"Bandwidth",name:"Example transfer",unit,sku:route,
  usage:10,rate:0.12,quoteRef:"Example route quote"};
const link={id:retained.id,label:copy,link:transfer.id};
const state=rows=>review.inspect(rows,now).items.find(i=>i.label===copy).state;
const plan=rows=>({name:"Example snapshots",budget:null,rows});
const save=rows=>files.open(files.save(plan(rows)),now).project.rows;

test("snapshot paste and charge review default source region and leave destination, volume and rate unconfirmed",()=>{
  const extra=new Map([[service,new Set([reads,copy])]]);
  let n=0;
  const draft=sheet.prepare("Disk Snapshots | eastus\nDisk Snapshots | westus");
  const {rows}=sheet.build(draft,new Map(),extra,()=>"line-"+(++n));
  assert.equal(rows.length,6);
  for (const i of [0,3]) {
    assert.equal(rows[i+1].unit,"source snapshot read transaction");
    assert.equal(rows[i+2].service,"Bandwidth");
    assert.equal(rows[i+2].unit,unit);
    for (const child of [rows[i+1],rows[i+2]]) {
      assert.equal(child.region,i?"westus":"eastus");
      assert.equal(child.parentService,service);
      assert.equal(child.sku,"");
      assert.equal(child.quantity,null);
      assert.equal(child.usage,null);
      assert.equal(child.rate,null);
      assert.throws(()=>retail.request(child));
    }
  }
  assert.equal(review.inspect(rows,now).linked,4);
  const [,child]=review.apply([retained],[{id:retained.id,label:copy,add:"draft"}],now);
  assert.deepEqual([child.service,child.region,child.sku,child.unit],["Bandwidth","eastus","",unit]);
});

test("a managed snapshot copy bills the quoted reads and the inter-region transfer once, including the first GB",()=>{
  const reading={...retained,id:"read",sku:"Example managed copy reads",unit:"source snapshot read transaction",
    usage:25000,rate:0.0001,quoteRef:"Example source read quote"};
  assert.throws(()=>retail.request(reading));
  const item={serviceName:"Bandwidth",productName:"Rtn Preference: MGN",productId:"DZH318Z0BNVX",
    skuName:"Standard",meterName:"Standard Inter-Region Data Transfer",unitOfMeasure:"1 GB",
    meterId:"12345678-1234-4234-8234-000000000001",isPrimaryMeterRegion:true,armRegionName:"eastus",
    tierMinimumUnits:0,effectiveStartDate:"2026-06-01T00:00:00Z",retailPrice:0.12,unitPrice:0.12,
    type:"Consumption",currencyCode:"USD"};
  const quote=offer=>retail.read(transfer,JSON.stringify({Items:[offer],Count:1,NextPageLink:null,
    BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"}),now);
  assert.throws(()=>quote({...item,meterName:"Standard Data Transfer Out"}));
  assert.throws(()=>quote({...item,armRegionName:"westus"}));
  const {quoteRef,...draft}=transfer;
  const priced={...draft,...quote(item)};
  const related={id:retained.id,label:reads,link:reading.id};
  const rows=review.apply([retained,reading,priced],[link,related],now);
  assert.equal(review.inspect(rows,now).open,0);
  assert.equal(model.calculate(plan(rows)).total,450+250+120);
  assert.deepEqual(save(rows),rows);
  const {headers,records}=files.inventory(plan(rows),true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  assert.deepEqual(answers.apply(answers.review(rows,head.cells,body,now),[],now),rows);
  assert.throws(()=>review.apply([retained,{...reading,region:"westus"}],[related],now));
  for (const mismatch of [{region:"westus"},{included:100},{sku:"Internet outbound, Microsoft network"},
    {unit:"GB"},{unit:"GB",sku:"Internet outbound, transit ISP"},{meterId:item.meterId}]) {
    assert.throws(()=>review.apply([retained,{...priced,...mismatch}],[link],now));
  }
  assert.equal(state(review.apply([retained,{...transfer,sku:"Example cross-continent quote"}],[link],now)),"linked");
});

test("legacy source GB quotes keep their original units and ambiguous saved links reopen without losing evidence",()=>{
  const legacy={...transfer,unit:"GB",parentService:service};
  for (const region of ["","Global"]) {
    assert.throws(()=>review.apply([{...retained,region},{...legacy,region}],[link],now));
  }
  const [owner]=review.apply([retained,legacy],[link],now);
  const reopened=save([owner,legacy]);
  assert.deepEqual(reopened,[owner,legacy]);
  assert.equal(state(reopened),"linked");
  const {quoteRef,...undocumented}=legacy;
  for (const ambiguous of [undocumented,{...legacy,region:"westus"},{...legacy,included:100},
    {...legacy,sku:"Internet outbound, Microsoft network"},{...legacy,sku:"Example GB"}]) {
    const rows=save([owner,ambiguous]);
    assert.deepEqual(rows,[owner,ambiguous]);
    assert.equal(state(rows),"open");
    assert.throws(()=>review.apply(rows,[link],now));
  }
});
