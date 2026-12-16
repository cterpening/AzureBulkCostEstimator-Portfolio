"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const review=require("./docs/plan-review.js");
const retail=require("./docs/plan-retail.js");
const files=require("./docs/plan-files.js");

const line=(id,service,sku,unit,usage,region="Global")=>({
  id, name:id, service, sku, unit, usage, region, quantity:1, included:0, rate:1, source:"manual"
});
const project=rows=>({name:"Synthetic network",budget:null,rows});
const peer=(id,direction,gb)=>line(id,"Virtual Network Peering","Regional peering "+direction,
  direction==="inbound"?"GB peering inbound":"GB",gb);

test("peering checks compare both directions by ID after splitting or sharing a charge",()=>{
  const send={...peer("a","outbound",2.125),quantity:2};
  const more=peer("b","outbound",1.75);
  const first={...peer("c","inbound",5),quantity:3,usageBasis:"combined"};
  const next=peer("d","inbound",1);
  assert.equal(review.inspect([first]).items[0].label,"Source peering traffic");
  const label="Destination ingress";
  const linked=review.apply([send,more,first,next],[{id:"a",label,links:["c","d"]},{id:"b",label,link:"c"}]);
  const restored=files.open(files.save(project(linked.reverse()))).project.rows;
  assert.equal(review.inspect(restored).linked,2);
  assert.equal(review.inspect(restored).open,0);
  assert.equal(model.calculate(project(restored)).total,1200);
  for (const reading of [0,4.999999,5.000001,10]) {
    const result=review.inspect(restored.map(r=>r.id==="c"?{...r,usage:reading}:r));
    assert.equal(result.open,2);
    assert.equal(result.linked,0);
    assert.ok(result.items.every(i=>i.detail.includes("volumes differ")));
  }
});

test("combining billing models or standalone and secured firewalls requires a review",()=>{
  for (const rows of [
    [line("one","Virtual Network Manager","Subscription billing","subscription-hour",48),
      line("two","Virtual Network Manager","Virtual network billing","network-hour",48)],
    [line("one","Defender for Cloud","Storage per account (730 h)","storage account-month",1),
      line("two","Defender for Cloud","Storage per account","storage account-hour",730)],
    [line("one","Virtual WAN","Standard Secured Virtual Hub","secured hub firewall-hour",730,"eastus"),
      line("two","Firewall","Standard","deployment-hour",730,"eastus")]
  ]) {
    const warning=review.inspect(rows).items.find(i=>i.overlap);
    assert.ok(warning);
    const checked=review.apply(rows,[{id:warning.row.id,label:warning.label,reason:"Separate resources"}]);
    assert.equal(review.inspect(checked).excluded,1);
    assert.equal(review.inspect(checked.map(r=>r.id==="two"?{...r,usage:3}:r)).excluded,0);
    assert.ok(!review.inspect([rows[0],{...rows[1],region:"westus"}]).items.some(i=>i.overlap));
  }
});

test("a VPN connection needs the selected gateway, location and matching shared primary",()=>{
  const row=line("gateway","VPN Gateway","VpnGw1AZ","S2S tunnel-hour",20,"eastus");
  const record={
    productId:"DZH318Z0BNXL",serviceName:row.service,productName:row.service,
    meterId:"67504b90-0051-4157-b9b8-090895333f15",meterName:"S2S Connection",
    currencyCode:"USD",type:"Consumption",unitOfMeasure:"1 Hour",tierMinimumUnits:0,
    isPrimaryMeterRegion:true,skuName:"Basic",armRegionName:"Global",unitPrice:0.25,
    retailPrice:0.25,effectiveStartDate:"2025-01-01T00:00:00Z"
  };
  const local={...record,skuName:row.sku,armRegionName:row.region,isPrimaryMeterRegion:false};
  const page=(...Items)=>JSON.stringify({Count:Items.length,Items,NextPageLink:null,
    BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"});
  const priced={...row,...retail.read(row,page(record,local))};
  assert.equal(priced.primaryRegion,"Global");
  assert.equal(model.calculate(project([priced])).total,500);
  assert.equal(model.calculate(project([{...priced,included:10}])).total,null);
  assert.throws(()=>retail.read({...row,included:1},page(record,local)),/excess/);
  const localPrimary={...record,armRegionName:row.region};
  assert.equal(retail.read(row,page(localPrimary,local)).primaryRegion,undefined);
  const mismatch={...localPrimary,meterId:"67504b90-0051-4157-b9b8-090895333f16"};
  for (const items of [[record],[local],[local,record,mismatch],[record,local,local],
    [record,{...local,skuName:"VpnGw1"}],[record,{...local,armRegionName:"westus"}],
    [record,{...local,unitPrice:3,retailPrice:3}],[record,{...local,productId:"Unknown"}]]) {
    assert.throws(()=>retail.read(row,page(...items)));
  }
  for (const sku of ["VpnGw4AZ","VpnGw5AZ"]) {
    assert.throws(()=>retail.request({...row,sku}),/verified.*quote/);
    assert.equal(review.companionSku({...row,sku,unit:"gateway-hour"},row.unit),sku);
  }
  assert.throws(()=>retail.request({...row,region:"brazilsoutheast"}),/region/);
});

test("a rate for a different deployment or gateway size cannot complete an existing charge",()=>{
  const owner=line("g","VPN Gateway","VpnGw1AZ","gateway-hour",730,"eastus");
  const label="Additional site-to-site tunnels";
  const add=review.apply([owner],[{id:"g",label,add:"extra"}]);
  assert.equal(add[1].sku,owner.sku);
  assert.equal(add[1].usage,null);
  assert.equal(review.inspect(add).linked,1);
  for (const patch of [{sku:"VpnGw2AZ"},{region:"westus"}]) {
    assert.equal(review.inspect([owner,{...add[1],...patch}]).linked,0);
    assert.throws(()=>review.apply([owner,{...add[1],...patch}],[{id:"g",label,link:"extra"}]));
  }
});
