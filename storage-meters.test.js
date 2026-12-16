"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const model=require("./docs/plan-model.js");
const files=require("./docs/plan-files.js");
const sheet=require("./docs/plan-sheet.js");
const components=require("./docs/plan-components.js");

const plan=rows=>({name:"Synthetic",budget:null,rows});
const row=(service,sku,unit,usage=1,region="eastus")=>({
  id:"one",name:"Test",service,sku,unit,region,quantity:1,usage,included:0,rate:null,source:"missing"
});
const stub=(rule,region="eastus",amount=0.25)=>({
  productName:rule.product,skuName:rule.apiSku,serviceName:rule.apiService,meterName:rule.meter,
  ...(rule.productId?{productId:rule.productId}:{}),unitOfMeasure:rule.apiUnit,
  type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,armRegionName:region,
  retailPrice:amount,unitPrice:amount,tierMinimumUnits:0,effectiveStartDate:"2025-02-01T00:00:00Z",
  meterId:"cccc9876-1111-4111-8111-111111111111"
});
const offer=r=>retail.options(r.service).find(s=>s.sku===r.sku&&s.unit===r.unit);
function price(r,...Items) {
  const page={Items,Count:Items.length,BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",NextPageLink:null};
  return {...r,...retail.read(r,JSON.stringify(page))};
}

test("regional Table transactions keep key scope, copy type and operation separate",()=>{
  const table="Table Storage", unit="10K transactions";
  const rules=retail.options(table);
  assert.equal(rules.length,79);
  for (const r of rules) {
    assert.equal(r.productId,"DZH318Z0BNZ5");
    assert.equal(r.apiUnit,r.unit===unit?"10K":"1 GB/Month");
    assert.equal(!!r.freeMeter,r.meter==="Account Encrypted Delete Operations");
  }
  const read=row(table,"Standard ZRS read",unit,50);
  const primary={...stub(offer(read),"Global"),skuName:"Standard LRS"};
  const local={...primary,skuName:"Standard ZRS",isPrimaryMeterRegion:false,armRegionName:"eastus"};
  assert.equal(model.calculate(plan([price(read,primary,local)])).total,1250);
  for (const patch of [{skuName:"Account Encrypted ZRS"},{meterName:"Scan Operations"},
    {isPrimaryMeterRegion:true},{productId:"Different"},{retailPrice:3,unitPrice:3}]) {
    assert.throws(()=>price(read,primary,{...local,...patch}));
  }
  const del=row(table,"Account Encrypted LRS delete",unit,5);
  const free=stub(offer(del),"eastus",0);
  assert.equal(model.calculate(plan([price(del,free)])).total,0);
  assert.throws(()=>price(del,{...free,retailPrice:2,unitPrice:2}));
  const ordinary=row(table,"Standard LRS delete",unit,5);
  assert.throws(()=>price(ordinary,stub(offer(ordinary),"eastus",0)));
  assert.throws(()=>retail.request(row(table,"Account Encrypted RA-GRS","GB-month")),/disagree/);
  assert.throws(()=>retail.request(row(table,"Standard RA-GZRS write",unit)),/RA-GZRS/);
});

test("registry applies daily overage without truncating the full monthly API amount",()=>{
  const registry="Container Registry";
  const storage=row(registry,"Excess registry storage","GB-day",45,"Global");
  const api=stub(offer(storage),"Global",1.37);
  const quoted=price(storage,api);
  assert.equal(quoted.priceUnits,30);
  assert.equal(model.calculate(plan([quoted])).total,206);
  assert.throws(()=>price({...storage,included:1},api));
  assert.equal(model.calculate(plan([{...quoted,included:1}])).total,null);
  const saved=files.save(plan([quoted]));
  assert.equal(files.open(saved).project.rows[0].priceUnits,30);
  const task=row(registry,"Shared build tasks","CPU-second",6100,"Global");
  const first=stub(offer(task),"Global",0);
  const second={...first,tierMinimumUnits:6000,unitPrice:0.1,retailPrice:0.1};
  assert.throws(()=>price(task,first,second));
  task.scope="Shared";
  assert.throws(()=>price(task,first));
  assert.throws(()=>price(task,first,{...second,tierMinimumUnits:6001}));
  assert.equal(model.calculate(plan([price(task,second,first)])).total,1000);
  const replica=row(registry,"Premium geo-replication","replica-day",30,"Global");
  const check={row:{...row(registry,"Standard","day",30,"Global"),id:"base"},service:registry,unit:replica.unit};
  assert.equal(review.matches(check,replica),false);
  assert.equal(review.matches({...check,row:{...check.row,sku:"Premium"}},replica),true);
});

test("new backup drafts use native GB and retain historical quoted GiB without conversion",()=>{
  const pg="PostgreSQL Flexible Server";
  const server=row(pg,"Burstable B1ms","server-hour",730);
  const backup={...row(pg,"Excess backup storage (LRS)","GB-month of backup",40),id:"two"};
  const quote=price(backup,stub(offer(backup)));
  assert.equal(model.calculate(plan([quote])).total,1000);
  assert.throws(()=>price({...backup,included:10},stub(offer(backup))));
  const legacy={...backup,sku:"Old quote",unit:"GiB-month of backup",rate:1,source:"manual"};
  assert.throws(()=>retail.request(legacy),/GiB/);
  const linked=review.apply([server,legacy],[{id:"one",label:"Excess backup storage",link:"two"}]);
  const stored=files.open(files.save(plan(linked))).project.rows;
  assert.equal(stored[1].unit,legacy.unit);
  assert.equal(stored[1].usage,40);
  assert.equal(review.inspect(stored).linked,1);
  assert.ok(review.inspect([quote,{...legacy,id:"previous"}]).items.some(i=>i.overlap));
});

test("Elastic SAN capacity, Table transactions and Key Vault stay on their original tiers",()=>{
  for (const [service,sku,unit,addon,other,addonUnit] of [
    ["Elastic SAN","Premium base unit, ZRS","GiB-month","Premium capacity only, ZRS","Premium capacity only, LRS","GiB-month of capacity-only storage"],
    ["Table Storage","Standard LRS","GB-month","Standard LRS read","Account Encrypted LRS read","10K transactions"],
    ["Key Vault","Premium operations","10K operations","Premium advanced key operations","Standard advanced key operations","10K advanced key operations"]
  ]) {
    const owner=row(service,sku,unit);
    const extra={...row(service,addon,addonUnit),id:"extra"};
    const check={row:owner,service,unit:addonUnit};
    assert.ok(review.matches(check,extra));
    assert.ok(!review.matches(check,{...extra,sku:other}));
    assert.ok(!review.matches(check,{...extra,region:"westus"}));
    if (service!=="Table Storage") assert.equal(review.companionSku(owner,addonUnit),addon);
  }
});

test("a pasted Standard sentiment group carries through detailed units but never summaries",()=>{
  const service="AI Language";
  const input=sheet.prepare("1 AI Language | Global | Standard sentiment analysis | 1K text records | | Billing A");
  const selected=new Map([[service,new Set(components[service].map(m=>m.label))]]);
  let id=0;
  const draft=sheet.build(input,new Map(),selected,()=>"id"+(++id));
  assert.equal(draft.rows.length,6);
  assert.equal(draft.rows.filter(r=>r.scope==="Billing A").length,5);
  assert.equal(draft.rows.at(-1).scope,undefined);
  const all=retail.groups(draft.rows);
  assert.equal(all.ready.length,2);
  assert.equal(all.ready[0].rows.length,5);
  const split=draft.rows.map((r,i)=>({...r,usage:10,quantity:1,...(i===1?{scope:"Other"}:{})}));
  assert.ok(review.inspect(split).items.some(i=>i.label==="Shared language pricing"));
});
