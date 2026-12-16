"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const rules = require("./docs/retail-network.js").filter(r=>r.service==="Key Vault");
const now = Date.parse("2026-06-15T00:00:00.000Z");
const plan = rows => ({name:"Fictional vaults", budget:null, rows});
const line = (r,quantity=1,usage=1,id="sample") => ({
  id,name:id,service:r.service,sku:r.sku,unit:r.unit,region:"eastus",quantity,usage,
  included:0,rate:null,source:"missing",...(r.thresholds?{scope:"Advanced versions"}:{})
});
function primary(r,rate=0.07,tierMinimumUnits=0) {
  return {
    serviceName:"Key Vault",productName:r.product,productId:r.productId,skuName:r.apiSku,meterName:r.meter,
    unitOfMeasure:r.apiUnit,meterId:"12345678-1234-4234-8234-000000000001",type:"Consumption",
    currencyCode:"USD",isPrimaryMeterRegion:true,armRegionName:"eastus",
    tierMinimumUnits,effectiveStartDate:"2026-06-01T00:00:00Z",retailPrice:rate,unitPrice:rate
  };
}
const tiers = r => [primary(r,0.20),primary(r,0.15,250),primary(r,0.08,1500),primary(r,0.02,4000)];
const payload = (...Items) => JSON.stringify({
  Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"
});
const priced=(row,...items)=>({...row,...retail.read(row,payload(...items),now)});

test("Key Vault keeps billed calls, renewals and scheduled rotations separate", () => {
  assert.equal(rules.length,10);
  assert.equal(new Set(rules.map(r=>r.unit)).size,6);
  for (const apiSku of ["Standard","Premium"]) {
    const find = meter=>rules.find(r=>r.apiSku===apiSku && r.meter===meter);
    const ordinary=find("Operations"),advanced=find("Advanced Key Operations");
    const renewal=find("Certificate Renewal Request"),rotation=find("Automated Key Rotation");
    assert.equal(ordinary.unit,"10K operations");
    assert.equal(advanced.unit,"10K advanced key operations");
    assert.equal(renewal.unit,"renewal request");
    assert.equal(rotation.unit,"scheduled key rotation");
    // 25,000 ordinary operations and 7,500 advanced operations plus two
    // renewals and one scheduled rotation across different vaults.
    const rows=[
      priced(line(ordinary,1,2.5,"secret"),primary(ordinary,0.04)),
      priced(line(advanced,1,0.75,"key"),primary(advanced,0.32)),
      priced(line(renewal,1,2,"certificate"),primary(renewal,1.23)),
      priced(line(rotation,1,1,"rotate"),primary(rotation,0.12))
    ];
    assert.equal(model.calculate(plan(rows)).total,10+24+2*123+12);
    assert.deepEqual(files.open(files.save(plan(rows)),now).project.rows,rows);
    assert.throws(()=>priced({...line(advanced),unit:ordinary.unit},primary(advanced)));
    assert.throws(()=>priced(line(rotation),{...primary(rotation),meterName:"Secret Renewal"}));
  }
});

test("Premium HSM bills active versions once by group and never prorates a version", () => {
  const simple=rules.find(r=>r.unit==="RSA 2048 key version-month");
  const advanced=rules.find(r=>r.unit==="advanced key version-month");
  assert.equal(simple.apiSku,"Premium");
  assert.equal(advanced.apiSku,"Premium");
  assert.deepEqual(advanced.thresholds,[250,1500,4000]);
  for (const [count,cents] of [[1,20],[250,5000],[251,5015],[1500,23750],[1501,23758],[4000,43750],[4001,43752]]) {
    const row=priced(line(advanced,count),...tiers(advanced).reverse());
    assert.equal(model.calculate(plan([row])).total,cents);
  }
  const batch=(id,n)=>priced(line(advanced,n,1,id),...tiers(advanced));
  const rows=[batch("a",200),batch("b",4000),priced(line(simple,30,1,"rsa"),primary(simple,0.4))];
  const result=model.calculate(plan(rows.reverse()));
  assert.equal(result.total,250*20+1250*15+2500*8+200*2+30*40);
  assert.equal(result.pricingGroups.length,1);
  assert.deepEqual(files.open(files.save(plan(rows)),now).project.rows,rows);
  for(const r of [simple,advanced]){
    const records=r.thresholds?tiers(r):[primary(r)];
    for(const patch of [{usage:0.5},{included:1},{usageBasis:"combined",quantity:2,usage:1}]) {
      assert.throws(()=>priced({...line(r),...patch},...records));
    }
  }
  assert.throws(()=>priced({...line(advanced),scope:""},...tiers(advanced)));
  const held=model.calculate(plan([{...batch("c",4000),usage:0.5},batch("d",100)]));
  assert.equal(held.total,null);
  assert.ok(held.pricingGroups[0].issue);
});

test("Key Vault rejects wrong tiers, products, pricing windows and unsupported locations", () => {
  for (const r of rules) {
    const draft=line(r);
    const records=r.thresholds?tiers(r):[primary(r)];
    for(const region of [...r.blockedRegions,"Global","usgovvirginia"]) {
      assert.throws(()=>retail.request({...draft,region}));
    }
    const last=records.at(-1);
    for (const patch of [
      {productId:"Other"},{productName:"Key Vault HSM Pool"},{serviceName:"Managed HSM"},
      {skuName:"Wrong"},{meterName:"Secret Renewal"},{armRegionName:"westus"},
      {unitOfMeasure:"100K"},{tierMinimumUnits:last.tierMinimumUnits+1},
      {isPrimaryMeterRegion:false},{effectiveStartDate:"2027-01-01T00:00:00Z"},
      {effectiveEndDate:"2026-06-14T00:00:00Z"}
    ]) assert.throws(()=>priced(draft,...records.slice(0,-1),{...last,...patch}),r.meter);
    assert.throws(()=>priced(draft,...records,...records));
    if (r.thresholds) {
      assert.throws(()=>priced(draft,...records.slice(1)));
      assert.throws(()=>priced(draft,...records.slice(0,-1),{...last,meterId:"12345678-1234-4234-8234-000000000002"}));
    }
  }
});

test("a Managed HSM pool-hour cannot stand in for Premium key use or rotations", () => {
  const managed=retail.options("Managed HSM").find(r=>r.sku==="Standard B1");
  assert.equal(managed.unit,"pool-hour");
  const item=primary(managed,0.21);
  const row=priced(line(managed,2,112),item);
  assert.equal(model.calculate(plan([row])).total,2*112*21);
  assert.throws(()=>priced(line(managed),{...item,productName:"Key Vault"}));
  assert.throws(()=>priced(line(managed),{...item,unitOfMeasure:"1"}));
  for (const r of rules) assert.throws(()=>priced(line(r),item));
});

test("shared vault prices require matching regional evidence and an exact primary SKU", () => {
  const shared=rules.filter(r=>r.sharedSku);
  assert.equal(shared.length,3);
  for (const r of shared) {
    const draft=line(r);
    const item=primary(r);
    const local={...item,isPrimaryMeterRegion:false};
    const partner={...item,skuName:r.sharedSku,armRegionName:"Global"};
    const quote=priced(draft,local,partner);
    assert.equal(quote.sku,r.sku);
    assert.equal(quote.primaryRegion,"Global");
    assert.throws(()=>priced(draft,partner));
    assert.throws(()=>priced(draft,local));
    for(const patch of [{unitPrice:0.05,retailPrice:0.05},{meterName:"Secret Renewal"},
       {effectiveStartDate:"2026-05-01T00:00:00Z"},{meterId:"12345678-1234-4234-8234-000000000002"}]) {
      assert.throws(()=>priced(draft,local,{...partner,...patch}));
    }
    const regional={...draft,region:"italynorth"};
    const params=new URL(retail.url(retail.request(regional))).searchParams;
    assert.equal(params.get("meterRegion"),"'primary'");
    assert.ok(!params.get("$filter").includes("Global"));
    const own={...item,armRegionName:regional.region};
    assert.equal(priced(regional,own).primaryRegion,undefined);
    assert.throws(()=>priced(regional,{...own,skuName:r.sharedSku}));
  }
});

test("HSM version tiers require a matching primary for every regional tier", () => {
  const advanced=rules.find(r=>r.thresholds);
  const region=advanced.pairRegion || "Global";
  const draft={...line(advanced,1000),region:"westus2"};
  const main=tiers(advanced).map(item=>({...item,armRegionName:region}));
  const local=main.map(row=>({...row,armRegionName:draft.region,isPrimaryMeterRegion:false}));
  const row=priced(draft,...local,...main);
  assert.equal(row.primaryRegion,region);
  assert.equal(model.calculate(plan([row])).total,250*20+750*15);
  assert.deepEqual(files.open(files.save(plan([row])),now).project.rows,[row]);
  assert.throws(()=>priced(draft,...local));
  assert.throws(()=>priced(draft,...main));
  assert.throws(()=>priced(draft,...local,...main.slice(1)));
  assert.throws(()=>priced(draft,...local.slice(1),...main));
  for(const patch of [{retailPrice:0.25,unitPrice:0.25},{tierMinimumUnits:249},
    {effectiveStartDate:"2026-05-01T00:00:00Z"},{skuName:"Standard"}]) {
    const changed=local.map((x,i)=>i===1?{...x,...patch}:x);
    assert.throws(()=>priced(draft,...changed,...main));
  }
});
