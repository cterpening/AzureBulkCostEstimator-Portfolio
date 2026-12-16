"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const rows = Object.values(require("./docs/plan-examples.js"));
const { profiles } = require("./docs/plan-services.js");
const R = require("./docs/plan-retail.js");
const M = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const paths = require("./check_guide_paths.js");

const checkedAt = "2026-03-10T00:00:00.000Z", now = Date.parse(checkedAt);
const quoteUntil = "2026-03-11T00:00:00.000Z";
const project = rows => ({name:"Example inventory", budget:null, rows});
const base = (row,i) => ({...row,id:"guide-"+i,name:row.service,source:"missing",rate:null,included:0});
const manual = ["Azure Migrate","Power BI Pro","Entra ID","Entra Workload ID"];

test("every guide links to the matching starting example and retail or quote path", () => {
  const coverage = require("./service-coverage.js")();
  const links = [...coverage.matchAll(/\[(Retail|Quote) · ([^\]]+)\]\(https:\/\/cterpening\.github\.io\/AzureBulkCostEstimator-Portfolio\/#sheet\/guide\/([^)]+)\)/g)];
  assert.equal(links.length,135);
  const names = new Set();
  for (const [,method,region,key] of links) {
    const name = decodeURIComponent(key), row = rows.find(r=>r.service===name);
    assert.equal(encodeURIComponent(name),key);
    assert.equal(method,manual.includes(name)?"Quote":"Retail");
    assert.equal(row.region,region,name);
    names.add(name);
  }
  assert.equal(names.size,135);
});

test("each starting unit has a distinct, unpriced example with a matching billing path", () => {
  assert.equal(rows.length,135);
  assert.deepEqual(rows.map(r=>r.service).sort(),Object.keys(profiles).sort());
  for (const row of rows) {
    assert.equal(row.unit,profiles[row.service].unit,row.service);
    assert.ok(row.quantity>=1 && Number.isSafeInteger(row.quantity) && row.usage>0);
    assert.ok(!("rate" in row || "source" in row || "id" in row));
    assert.equal(!!row.scope,!!R.pricingRule(row)?.thresholds,row.service);
  }
  const drafts = rows.map(base);
  const {unsupported,ready} = R.groups(drafts);
  assert.equal(ready.length,131);
  assert.deepEqual(unsupported.map(u=>u.rows[0].service),manual);
  assert.equal(R.checkRequests(R.makeRequests(drafts)).length,131);
  assert.equal(M.calculate(project(drafts)).total,null);
  assert.equal(Object.keys(require("./docs/plan-examples.js")).length,135);
});

// Synthetic prices only. Each paid band adds a cent per native API pack.
function fixture({row,rule:r,vm},index) {
  const vmFields = {serviceName:"Virtual Machines",productName:"Virtual Machines Dsv5 Series",
    serviceFamily:"Compute",armSkuName:"Standard_D2s_v5",skuName:"D2s v5",meterName:"D2s v5",unitOfMeasure:"1 Hour"};
  const fields = vm ? vmFields : {serviceName:r.apiService,productName:r.product,
    skuName:r.apiSku,meterName:r.meter,unitOfMeasure:r.apiUnit,productId:r.productId,armSkuName:r.armSkuName};
  const starts = r?.publishedGrant ? [0] : [0,...(r?.thresholds||[])];
  const factor = r?.multiplier||1;
  const Items = starts.map((start,i) => {
    const cents = !i && r?.freeFirst && !r.publishedGrant ? 0 : 2+i;
    return {...fields,meterId:"11111111-1111-4111-8111-"+String(index+1).padStart(12,"0"),
      armRegionName:row.region==="Nonregional"?"":row.region,isPrimaryMeterRegion:true,
      type:"Consumption",currencyCode:"USD",effectiveStartDate:checkedAt,
      tierMinimumUnits:start*factor,retailPrice:cents/100,unitPrice:cents/100};
  });
  const page = {Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"};
  const quantity = row.quantity*row.usage;
  const units = Math.max(0,quantity-(r?.publishedGrant?4000:0))*factor/(r?.priceUnits||1);
  const cost = Items.reduce((sum,item,i) => {
    const end = Math.min(Items[i+1]?.tierMinimumUnits??units,units);
    return sum+Math.max(0,end-item.tierMinimumUnits)*Math.round(item.retailPrice*100);
  },0);
  return {page,expected:Math.round(cost)};
}

test("single and batch selection, reimport, price holds and independent costs for 131 retail and four quote examples", () => {
  for (const [i,c] of paths.cases().entries()) {
    const {page,expected} = fixture(c,i);
    const [result] = paths.check({page,cases:[c]},now);
    assert.equal(result.error,undefined,c.row.service+" "+result.error);
    assert.equal(result.cents,expected,c.row.service);
  }
  for (const name of manual) {
    const row = base(rows.find(r=>r.service===name),0);
    assert.throws(()=>R.request(row),/quote/);
    const quote = {...row,source:"manual",checkedAt,quoteUntil,quoteRef:"Fictional example",rate:2.65};
    assert.equal(paths.roundTrip(project([quote]),now),265);
  }
});

test("10,000 example rows share only 131 price requests and keep four quote routes separate", () => {
  // Each synthetic group represents an independent billing scope. Use repeated
  // requests to exercise fan-out. Check the priced subtotal while reviews remain.
  const offers = paths.cases();
  const costs = new Map();
  const results = offers.map((c,i) => {
    const {page,expected} = fixture(c,i);
    costs.set(c.row.service,expected);
    return R.select(R.request(c.row),page,checkedAt,now);
  });
  const drafts = Array.from({length:10000},(_,i) => {
    const row = base(rows[i%rows.length],i);
    if (row.scope) row.scope="Separate subscription "+i;
    return row;
  });
  assert.equal(R.makeRequests(drafts).meters.length,131);
  const review = R.preview(drafts,{kind:R.resultsKind,results:results.reverse()},now);
  assert.equal(review.matched.length,131);
  assert.equal(review.failures.length,0);
  const applied = R.apply(drafts,review.matched,now);
  const partial = M.calculate(project(applied));
  assert.equal(partial.total,null);
  assert.equal(partial.missing,drafts.filter(r=>manual.includes(r.service)).length);
  const complete = applied.map(r=>manual.includes(r.service) ?
    {...r,source:"manual",checkedAt,quoteUntil,quoteRef:"Fictional agreement",rate:2.65} : r);
  const restored = files.open(files.save(project(complete)),now).project;
  const priced = M.calculate(restored);
  let expected=0;
  for(const [i,row] of priced.rows.entries()) {
    const cents=costs.get(row.service)??265;
    assert.equal(row.id,drafts[i].id);
    assert.equal(row.cost,cents,row.service);
    expected+=cents;
  }
  assert.equal(priced.known,expected);
  assert.equal(M.calculate(M.reviewPrices(restored,Date.parse(quoteUntil))).missing,10000);
});
