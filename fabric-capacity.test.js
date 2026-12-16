"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { run } = require("./lookup-prices.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const { csv } = require("./docs/plan-import.js");

const sizes = [2,4,8,16,32,64,128,256,512,1024,2048];
const sku = size => "F" + size + ", pay as you go";
const row = size => ({
  id:"fabric-" + size, name:"Fictional F" + size, service:"Microsoft Fabric", sku:sku(size),
  region:"eastus", unit:"capacity-hour", quantity:2, usage:2, included:0, rate:null, source:"missing"
});
const plan = rows => ({ name:"Fictional Fabric capacities", budget:null, rows });
const now = Date.parse("2026-03-02T12:00:00Z");
const page = (...Items) => ({ Items, Count:Items.length, NextPageLink:null,
  CustomerEntityType:"Retail", CustomerEntityId:"Default", BillingCurrency:"USD" });
function offer(region="eastus") {
  const rate = region==="eastus" ? 0.125 : 0.25;
  return {
    serviceName:"Microsoft Fabric", productName:"Fabric Capacity",
    skuName:"Compute Pool Capacity Usage", meterName:"Compute Pool Capacity Usage CU",
    unitOfMeasure:"1 Hour", currencyCode:"USD", armRegionName:region, isPrimaryMeterRegion:true,
    type:"Consumption", tierMinimumUnits:0, effectiveStartDate:"2020-01-01T00:00:00Z",
    retailPrice:rate, unitPrice:rate, meterId:"11111111-1111-4111-8111-00000000000" + (region==="eastus"?1:2)
  };
}

test("each Fabric PAYG capacity-hour costs its F size times the per-CU price",()=>{
  const offers = retail.options("Microsoft Fabric").filter(r=>r.unit==="capacity-hour");
  assert.deepEqual(offers.map(r=>r.sku).sort(), sizes.map(sku).sort());
  for (const size of sizes) {
    const input = row(size);
    const price = retail.read(input, JSON.stringify(page(offer())), now);
    assert.equal(price.rate, size * 0.125);
    const cost = model.calculate(plan([{...input,...price}]));
    // Two capacities running two hours each, at a fictional 12.5 cents per CU-hour.
    assert.equal(cost.total, size * 50);
    assert.equal(cost.rows[0].billed, 4);
  }
});

test("Fabric PAYG cannot substitute overage, autoscale, storage or an ambiguous regional price",()=>{
  const input = row(64);
  const read = (...items) => retail.read(input,JSON.stringify(page(...items)),now);
  for (const patch of [
    {skuName:"Capacity Overage Capacity Usage",meterName:"Capacity Overage Capacity Usage CU"},
    {skuName:"autoscale for Spark Capacity Usage",meterName:"autoscale for Spark Capacity Usage CU"},
    {productName:"OneLake",skuName:"SQL Storage",meterName:"SQL Storage Data Stored",unitOfMeasure:"1 GB/Month"},
    {armRegionName:"westus"}, {unitOfMeasure:"1/Month"}, {type:"Reservation"},
    {isPrimaryMeterRegion:false}, {meterName:"Other CU"}
  ]) assert.throws(()=>read({...offer(),...patch}));
  assert.throws(()=>read(offer(),offer()));
  assert.throws(()=>retail.request({...input,region:"Global"}));
  assert.throws(()=>retail.request({...input,unit:"CU-hour"}));
  assert.throws(()=>retail.request(row(3)));
});

test("one offline price per region serves all sizes and keeps separate row identities on return",async t=>{
  const rows = [...sizes.map(row),
    {...row(2),id:"pooled",usage:5,usageBasis:"combined"},
    {...row(2),id:"west",region:"westus"}];
  const requests = retail.makeRequests(rows);
  assert.equal(requests.meters.length,12);
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(),"test-fabric-capacity-"));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await fs.writeFile(path.join(cwd,"requests.json"),JSON.stringify(requests));
  const queries = [];
  const status = await run(["requests.json"],{
    cwd, log:()=>{}, wait:async()=>{},
    fetchPage:async url=>{
      const filter = url.searchParams.get("$filter");
      queries.push(filter);
      return Response.json(page(offer(filter.includes("armRegionName eq 'westus'")?"westus":"eastus")));
    }
  });
  assert.equal(status,0);
  assert.equal(queries.length,2);
  for (const region of ["eastus","westus"]) {
    const filter = queries.find(q=>q.includes("armRegionName eq '"+region+"'"));
    assert.match(filter,/meterName eq 'Compute Pool Capacity Usage CU'/);
    assert.match(filter,/skuName eq 'Compute Pool Capacity Usage'/);
  }
  const results = JSON.parse(await fs.readFile(path.join(cwd,".price-cache","azure-results.json"),"utf8"));
  const checked = Math.max(...results.results.map(r=>Date.parse(r.checkedAt)));
  const preview = retail.preview(rows,results,checked);
  assert.equal(preview.matched.length,12);
  const priced = retail.apply(rows,preview.matched,checked);
  assert.deepEqual(priced.map(r=>r.rate),[...sizes.map(size=>size*0.125),0.25,0.5]);
  assert.deepEqual(priced.map(r=>r.matchedMeter), rows.map(r=>offer(r.region).meterId));
  const saved = files.save(plan(priced));
  const reopened = files.open(saved,checked).project;
  assert.deepEqual(reopened.rows,priced);
  for (const includeRates of [false,true]) {
    const {headers,records} = files.inventory(reopened,includeRates);
    const [header,...body] = csv(files.csvTable(headers,records.reverse()));
    const review = answers.review(reopened.rows,header.cells,body,checked);
    assert.equal(review.unchanged.length,rows.length);
    const revised = answers.apply(review,[],checked);
    assert.deepEqual(revised,priced);
    // East US capacities plus 5 combined F2 hours and 4 West US F2 hours.
    assert.equal(model.calculate(plan(revised)).total,4094*50 + 125 + 200);
  }
  // An identical underlying meter ID must not let an old F2 price survive a resize.
  const resized = JSON.parse(saved);
  resized.project.rows[0].sku = sku(64);
  const held = files.open(JSON.stringify(resized),checked).project;
  assert.equal(held.rows[0].rate,null);
  assert.equal(model.calculate(held).total,null);
});
