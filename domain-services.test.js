"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const review = require("./docs/plan-review.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const sheet = require("./docs/plan-sheet.js");
const domain = "Entra Domain Services", lb = "Load Balancer";
const now = Date.parse("2026-06-15T00:00:00.000Z");
const plan = rows => ({name:"Example domains", budget:null, rows});
const offer = (service,sku) => retail.options(service).find(r=>r.sku===sku);
const line = (r,usage=1,id="example") => ({
  id,name:id,service:r.service,sku:r.sku,unit:r.unit,region:r.service===domain?"eastus":"Global",
  quantity:1,usage,included:0,rate:null,source:"missing"
});
function primary(r,rate=0.07) {
  return {
    serviceName:r.apiService,productName:r.product,productId:r.productId,skuName:r.apiSku,meterName:r.meter,
    unitOfMeasure:r.apiUnit,meterId:"12345678-1234-4234-8234-000000000001",type:"Consumption",
    currencyCode:"USD",isPrimaryMeterRegion:true,armRegionName:"Global",tierMinimumUnits:0,
    effectiveStartDate:"2026-06-01T00:00:00Z",retailPrice:rate,unitPrice:rate
  };
}
const payload = (...Items) => JSON.stringify({
  Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"
});
const priced=(row,...items)=>({...row,...retail.read(row,payload(...items),now)});

test("domain replica sets require a matching region, forest, tier and effective period", () => {
  assert.equal(retail.options(domain).length,5);
  for (const r of retail.options(domain)) {
    assert.equal(r.unit,"domain-hour");
    assert.equal(r.product,"Microsoft Entra Domain Services");
    const draft={...line(r,117),quantity:r.sku==="Standard"?1:3};
    const base=primary(r,0.19),local={...base,armRegionName:"eastus",isPrimaryMeterRegion:false};
    const row=priced(draft,local,base);
    assert.equal(row.primaryRegion,"Global");
    assert.equal(model.calculate(plan([row])).total,draft.quantity*117*19);
    assert.deepEqual(files.open(files.save(plan([row])),now).project.rows,[row]);
    assert.throws(()=>priced(draft,base));
    assert.throws(()=>priced(draft,local));
    for(const patch of [{productId:"Other"},{unitOfMeasure:"1 Hour"},{meterName:"Different forest"},
      {retailPrice:1,unitPrice:1},{effectiveStartDate:"2026-05-01T00:00:00Z"}]) {
      assert.throws(()=>priced(draft,local,{...base,...patch}));
    }
    for(const region of ["Global","usgovvirginia","australiacentral",...r.blockedRegions]) {
      assert.throws(()=>retail.request({...draft,region}));
    }
    const select=()=>retail.request({...draft,region:"belgiumcentral"});
    if(r.sku.endsWith("resource forest"))assert.throws(select);
    else assert.doesNotThrow(select);
  }
});

test("load balancing charges one bundle per active balancer-hour plus excess rules and data", () => {
  const bundle=offer(lb,"Standard first 5 rules");
  const extra=offer(lb,"Standard additional rules only");
  const data=offer(lb,"Standard");
  assert.equal(bundle.unit,"rule bundle-hour");
  assert.equal(extra.unit,"rule-hour");
  assert.equal(data.unit,"GB processed");
  // Eight billable rules for two hours, two for three hours, and only
  // inbound NAT rules for a further hour. Data is billed independently.
  const rows=[
    priced(line(bundle,2+3,"bundle"),primary(bundle,0.19)),
    priced(line(extra,3*2,"extra"),primary(extra,0.07)),
    priced(line(data,10+15.5,"bytes"),primary(data,0.04))
  ];
  assert.equal(model.calculate(plan(rows)).total,5*19+6*7+102);
  assert.deepEqual(files.open(files.save(plan(rows)),now).project.rows,rows);
  assert.throws(()=>retail.request({...line(extra),sku:"Standard"}));
  assert.equal(retail.options(lb).length,5);
  for(const r of retail.options(lb)){
    const draft=line(r);
    const rate=primary(r);
    assert.equal(priced(draft,rate).matchedMeter,rate.meterId);
    assert.throws(()=>retail.request({...draft,region:"eastus"}));
    for(const other of retail.options(lb)) if(r!==other) assert.throws(()=>priced(draft,primary(other)));
    for(const patch of [{productId:"Other"},{skuName:"Gateway"},{meterName:r.meter+" - Free"},
      {tierMinimumUnits:5},{isPrimaryMeterRegion:false},{effectiveEndDate:"2026-06-02T00:00:00Z"}]) {
      assert.throws(()=>priced(draft,{...rate,...patch}));
    }
  }
});

test("Entra defaults select Standard regional balancing and reuse existing rows", () => {
  const owner=line(offer(domain,"Standard"),1,"domain");
  const extras=review.choices(owner).filter(r=>r.service===lb);
  assert.deepEqual(extras.map(m=>m.unit),["rule bundle-hour","rule-hour","GB processed"]);
  const selections=new Map([[domain,new Set(extras.map(m=>m.label))]]);
  let id=0;
  const built=sheet.build(sheet.prepare("2 Entra Domain Services"),new Map(),selections,()=>"r"+(++id));
  const children=built.rows.slice(1);
  assert.deepEqual(children.map(row=>row.sku),["Standard first 5 rules","Standard additional rules only","Standard"]);
  assert.ok(children.every(row=>row.service===lb && row.region==="Global" && row.quantity===null && row.usage===null && row.rate===null));
  assert.deepEqual(review.choices(children[1]).map(m=>m.service),["Bandwidth"]);
  const links=extras.map(({label},i)=>({id:owner.id,label,link:children[i].id}));
  const rows=review.apply([owner,...children],links);
  assert.equal(rows.length,4);
  assert.equal(review.inspect(rows).linked,3);
  assert.throws(()=>review.apply([owner,{...children[0],sku:"Global first 5 rules"}],[links[0]]));
  assert.throws(()=>review.apply([owner,{...children[1],sku:"Global additional rules only"}],[links[1]]));
  assert.throws(()=>review.apply([owner,{...children[2],region:"eastus"}],[links[2]]));
});

test("saved Entra quotes retain their original units and flag overlapping Standard rows", () => {
  const owner=line(offer(domain,"Standard"),1,"domain");
  for(const [legacy,sku] of [["rule bundle-hour","Standard first 5 rules"],["GB load balanced","Standard"]]) {
    const r=offer(lb,sku);
    const old={...owner,id:"old",unit:legacy,sku:"Example quote",source:"manual",rate:1};
    const meter=review.choices(owner).find(m=>m.unit===r.unit);
    const approved=review.apply([owner,old],[{id:owner.id,label:meter.label,link:old.id}]);
    const restored=files.open(files.save(plan(approved)),now).project.rows;
    assert.equal(restored[1].unit,legacy);
    assert.equal(review.inspect(restored).linked,1);
    const mixed=[...restored,priced(line(r),primary(r))];
    const overlap=review.inspect(mixed).items.find(i=>i.label==="Potential duplicate load balancing");
    assert.equal(overlap.state,"open");
    assert.equal(review.inspect(restored).items.some(i=>i.label===overlap.label),false);
  }
});
