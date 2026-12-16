"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const review = require("./docs/plan-review.js");
const rules = require("./docs/retail-connectivity.js").filter(r => r.service === "Virtual WAN");
const now = Date.parse("2026-06-15T00:00:00.000Z");
const plan = rows => ({name:"Example hubs", budget:null, rows});
const line = (r, usage = 1, id = "sample") => ({
  id, name:id, service:r.service, region:"eastus", sku:r.sku, unit:r.unit, usage,
  quantity:1, included:0, rate:null, source:"missing"
});
function primary(r, rate = 1) {
  return {
    serviceName:r.apiService, productName:r.product, skuName:r.apiSku, meterName:r.meter,
    unitOfMeasure:r.apiUnit, meterId:"12345678-1234-4234-8234-000000000001", type:"Consumption",
    currencyCode:"USD", isPrimaryMeterRegion:true, armRegionName:"eastus",
    tierMinimumUnits:0, effectiveStartDate:"2026-06-01T00:00:00Z", retailPrice:rate, unitPrice:rate
  };
}
const payload = (...Items) => JSON.stringify({
  Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
  CustomerEntityType:"Retail", CustomerEntityId:"Default"
});
const priced = (row, ...items) => ({...row, ...retail.read(row, payload(...items), now)});

test("Virtual WAN prices the first five and additional ExpressRoute units independently each hour", () => {
  const first = rules.find(r => r.unit === "ExpressRoute scale unit-hour");
  const extra = rules.find(r => r.unit === "ExpressRoute additional scale unit-hour");
  const link = rules.find(r => r.unit === "ExpressRoute connection-hour");
  assert.equal(first.meter,"ExpressRoute Scale Unit");
  assert.equal(extra.meter,"ExpressRoute Additional Scale Unit");
  assert.equal(link.meter,"ExpressRoute Connection Unit");
  // Eight units for two hours then four units for three hours, plus two
  // concurrent connections across this whole five-hour window.
  const rows = [
    priced(line(first, 5*2+4*3, "base"), primary(first, 0.13)),
    priced(line(extra, 3*2, "extra"), primary(extra, 0.07)),
    priced(line(link, 2*5, "links"), primary(link, 0.02))
  ];
  assert.equal(model.calculate(plan(rows)).total, 22*13+6*7+10*2);
  for (const [a,b] of [[first,extra],[extra,first],[link,first],[first,link]]) {
    assert.throws(() => priced(line(a),primary(b)));
  }
});

test("all Virtual WAN rates use explicit units, regional evidence and row-level rounding", () => {
  assert.equal(rules.length,20);
  assert.equal(new Set(rules.map(r=>r.unit)).size,14);
  const rows=[];
  for (const [i,r] of rules.entries()) {
    const draft={...line(r,37.5,"test-"+i),quantity:3};
    assert.ok(retail.options("Virtual WAN","eastus").includes(r));
    assert.equal(r.apiUnit,r.unit.startsWith("GB ")?"1 GB":"1 Hour");
    assert.equal(r.apiService,r.unit.includes("secured hub")?"Azure Firewall":"Virtual WAN");
    assert.equal(r.product,r.apiService);
    assert.throws(()=>retail.request({...draft,region:"Global"}));
    assert.throws(()=>retail.request({...draft,region:"usgovvirginia"}));
    assert.ok(Object.isFrozen(r.blockedRegions));
    for(const region of r.blockedRegions) {
      assert.throws(()=>retail.request({...draft,region}));
      assert.ok(!retail.alternatives({...draft,region,sku:"Unknown"}).includes(r));
    }
    const record=primary(r,0.13);
    const pricedRow=priced(draft,record);
    assert.equal(model.calculate(plan([pricedRow])).total,1463);
    rows.push(pricedRow);
    for(const patch of [{unitOfMeasure:"1/Month"},{tierMinimumUnits:1},{skuName:"Unknown"},
      {isPrimaryMeterRegion:false},{armRegionName:"Global"},{productName:"Unknown"}]) {
      assert.throws(()=>priced(draft,{...record,...patch}),r.meter);
    }
    assert.throws(()=>priced(draft,record,record));
  }
  assert.equal(model.calculate(plan(rows)).total,1463*20);
  assert.deepEqual(files.open(files.save(plan(rows)),now).project.rows,rows);
});

test("only matching East US evidence confirms paired routing and policy meters", () => {
  const paired=rules.filter(r=>r.pairRegion==="eastus");
  assert.deepEqual(paired.map(r=>r.unit).sort(),["hub-hour","routing unit-hour"]);
  for(const r of paired) {
    const draft={...line(r),region:"westus2"};
    const filter=region=>new URL(retail.url(retail.request({...draft,region}))).searchParams.get("$filter");
    assert.match(filter("westus2"),/^\(armRegionName eq 'westus2' or armRegionName eq 'eastus'\)/);
    assert.match(filter("eastus"),/^armRegionName eq 'eastus' and /);
    const origin=primary(r), local={...origin,armRegionName:"westus2",isPrimaryMeterRegion:false};
    const accepted=priced(draft,origin,local);
    assert.equal(accepted.primaryRegion,"eastus");
    assert.equal(accepted.region,"westus2");
    assert.deepEqual(files.open(files.save(plan([accepted])),now).project.rows,[accepted]);
    assert.throws(()=>priced(draft,origin));
    assert.throws(()=>priced(draft,local));
    for(const patch of [{effectiveStartDate:"2025-12-01T00:00:00Z"},{armRegionName:"Global"},
      {meterId:"12345678-1234-4234-8234-000000000022"},{unitPrice:2,retailPrice:2}]) {
      assert.throws(()=>priced(draft,local,{...origin,...patch}));
    }
  }
});

test("billable hub traffic requires the selected hub type, region and firewall tier", () => {
  const hub = line(rules.find(r=>r.unit==="hub-hour" && r.pairRegion==="eastus"),1,"hub");
  const traffic = line(rules.find(r=>r.unit==="GB hub processing" && r.sku===hub.sku),9,"traffic");
  assert.equal(review.companionSku(hub,traffic.unit),traffic.sku);
  // A hub SKU alone gives no evidence of the firewall tier.
  assert.equal(review.companionSku(hub,"secured hub firewall-hour"),"");
  const deployment = line(rules.find(r=>r.unit==="secured hub firewall-hour" && r.sku.startsWith("Basic ")),1,"deployment");
  const processed = line(rules.find(r=>r.unit==="GB secured hub firewall processing" && r.sku===deployment.sku),10,"processed");
  for(const [owner,related,other] of [
    [hub,traffic,"Standard virtual hub"],[processed,deployment,"Premium Secured Virtual Hub"]
  ]) {
    const rows = [owner,related];
    const {label}=review.inspect(rows,now).items.find(x=>x.row.id===owner.id && x.unit===related.unit);
    const changes = [{id:owner.id,label,link:related.id}];
    const accepted=review.apply(rows,changes,now);
    assert.equal(review.inspect(accepted,now).linked,1);
    for(const patch of [{region:"westus"},{sku:other}]) {
      const changed={...related,...patch};
      assert.throws(()=>review.apply([owner,changed],changes,now));
      assert.equal(review.inspect([accepted[0],changed],now).linked,0);
    }
  }
});

test("secured hub tiers, regular hubs, integrated policies and appliances cannot exchange prices", () => {
  const hubs=rules.filter(r=>r.unit.includes("hub")||r.unit.includes("NVA"));
  assert.equal(hubs.length,12);
  for(const a of hubs) {
    for(const b of hubs) {
      if(a!==b) assert.throws(()=>priced(line(a),primary(b)),a.meter+" vs "+b.meter);
    }
    if(a.apiService==="Azure Firewall") {
      assert.throws(()=>retail.request({...line(a),region:"qatarcentral"}));
      const expected=a.sku.startsWith("Standard ")?"Standard Secure Virtual Hub":a.sku;
      assert.equal(a.apiSku,expected);
      assert.equal(a.meter,expected+(a.unit.startsWith("GB ")?" Data Processed":" Deployment"));
      assert.throws(()=>priced(line(a),{...primary(a),meterName:expected+" Capacity Unit"}));
      const standalone=a.apiSku.split(" ")[0];
      assert.throws(()=>priced(line(a),{...primary(a),skuName:standalone,
        meterName:a.meter.replace(/ Secured? Virtual Hub/,"")}));
    }
  }
});
