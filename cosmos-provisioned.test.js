"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");

const checkedAt = "2026-03-02T12:00:00.000Z";
const now = Date.parse(checkedAt);
const plan = rows => ({name:"Fictional Cosmos DB account",budget:null,rows});
const page = (...Items) => ({Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
  CustomerEntityType:"Retail", CustomerEntityId:"Default"});
const resultFile = (...results) => ({kind:retail.resultsKind,results});
// Independent fictional USD prices in two regions. One throughput unit is
// one block of 100 RU/s provisioned for one hour, not 100 consumed RUs.
const offers = [
  {sku:"Manual throughput, single write region",unit:"100 RU/s-hour",
    skuName:"RUs",meterName:"100 RU/s",unitOfMeasure:"1/Hour",eastus:0.0101,westus:0.0134},
  {sku:"Manual throughput, multiple write regions",unit:"100 RU/s-hour",
    skuName:"mRUs",meterName:"100 Multi-master RU/s",unitOfMeasure:"1/Hour",eastus:0.0201,westus:0.0251},
  {sku:"Transactional storage",unit:"GB-month of data",
    skuName:"RUs",meterName:"Data Stored",unitOfMeasure:"1 GB/Month",eastus:0.123,westus:0.167}
];
const row = (offer,region="eastus") => ({
  id:"account",name:"Fictional account",service:"Cosmos DB",region,sku:offer.sku,unit:offer.unit,
  quantity:8,usage:10,included:0,source:"missing",rate:null
});
function meter(offer,region="eastus") {
  const {skuName,meterName,unitOfMeasure} = offer;
  return {
    serviceName:"Azure Cosmos DB",productName:"Azure Cosmos DB",skuName,meterName,unitOfMeasure,
    armRegionName:region,isPrimaryMeterRegion:true,type:"Consumption",currencyCode:"USD",tierMinimumUnits:0,
    retailPrice:offer[region],unitPrice:offer[region],effectiveStartDate:"2026-02-01T00:00:00Z",
    effectiveEndDate:"2026-03-05T00:00:00Z",
    meterId:"00000000-0000-4000-8000-0000000000"+offers.indexOf(offer)+(region==="eastus"?"1":"2")
  };
}
const globalCopy = record => ({...record,armRegionName:"Global"});
const regionalCopy = record => ({...record,isPrimaryMeterRegion:false});
const select = (input,...items) => retail.select(retail.request(input),page(...items),checkedAt,now);

for (const offer of offers) {
  test("Cosmos DB "+offer.sku+" prefers an exact primary and requires regional evidence for a Global one",()=>{
    const east = row(offer), west = row(offer,"westus");
    assert.throws(()=>retail.request({...east,region:"Global"}));
    assert.throws(()=>retail.request({...east,region:""}));
    const endpoint = new URL(retail.url(retail.request(east)));
    const filter = endpoint.searchParams.get("$filter");
    for (const [field,value] of Object.entries({
      serviceName:"Azure Cosmos DB",productName:"Azure Cosmos DB",skuName:offer.skuName,
      meterName:offer.meterName,armRegionName:"eastus"
    })) assert.ok(filter.includes(field+" eq '"+value+"'"),filter);
    assert.ok(filter.includes("armRegionName eq 'Global'"));
    assert.notEqual(endpoint.searchParams.get("meterRegion"),"'primary'");

    const direct = meter(offer), fallback = globalCopy(meter(offer,"westus"));
    const local = regionalCopy(meter(offer,"westus"));
    const quote = retail.read(east,JSON.stringify(page(direct)),now);
    assert.equal(quote.rate,offer.eastus);
    assert.equal(quote.matchedMeter,direct.meterId);
    assert.equal(quote.primaryRegion,undefined);
    for (const items of [[fallback,direct],[direct,fallback]]) {
      const entry = select(east,...items);
      assert.equal(entry.item.armRegionName,east.region);
      assert.equal(entry.regionalItem,undefined);
      assert.deepEqual(retail.read(east,JSON.stringify(page(...items)),now),quote);
    }

    const entry = select(west,local,fallback);
    assert.deepEqual(entry,select(west,fallback,local));
    assert.deepEqual(entry.item,fallback);
    assert.deepEqual(entry.regionalItem,local);
    const paired = retail.read(west,JSON.stringify(page(fallback,local)),now);
    assert.equal(paired.primaryRegion,"Global");
    assert.equal(paired.rate,offer.westus);
    assert.equal(paired.matchedMeter,local.meterId);
    assert.equal(paired.validUntil,local.effectiveEndDate);
    const review = retail.preview([west],resultFile(entry),now);
    assert.deepEqual(review.matched[0].quote,paired);
    const priced = retail.apply([west],review.matched,now);
    assert.equal(priced[0].region,"westus");
    assert.equal(priced[0].primaryRegion,"Global");
    assert.equal(priced[0].rate,offer.westus);
    const saved = files.save(plan(priced));
    assert.deepEqual(files.open(saved,now).project.rows,priced);
    const expired = files.open(saved,now+86400000).project.rows[0];
    assert.equal(expired.rate,null);
    assert.equal(expired.previousRate.primaryRegion,"Global");
    const altered = JSON.parse(saved);
    delete altered.project.rows[0].primaryRegion;
    assert.equal(files.open(JSON.stringify(altered),now).project.rows[0].rate,null);
  });
}

test("different regional SKU IDs can refer to the same primary meter and product",()=>{
  const input = row(offers[0]);
  const common = {...meter(offers[0]),serviceId:"ABCD-1234-EF56",productId:"FICTITIOUS01"};
  const local = {...regionalCopy(common),skuId:"FICTITIOUS01/0001"};
  const global = {...globalCopy(common),skuId:"FICTITIOUS01/0002"};
  const entry = select(input,local,global);
  assert.equal(entry.regionalItem.armRegionName,"eastus");
  assert.equal(entry.item.armRegionName,"Global");
  const {matched} = retail.preview([input],resultFile(entry),now);
  const [priced] = retail.apply([input],matched,now);
  assert.equal(priced.matchedMeter,common.meterId);
  assert.equal(priced.rate,offers[0].eastus);
  assert.equal(priced.primaryRegion,"Global");
});

test("a Global price never replaces missing, unrelated or ambiguous deployment evidence",()=>{
  const input = row(offers[0]);
  const direct = meter(offers[0]), global = globalCopy(direct), local = regionalCopy(direct);
  const other = meter(offers[0],"westus");
  assert.equal(select(input,direct).item.meterId,direct.meterId);
  for (const items of [
    [global],[local],[other],[other,global],[regionalCopy(other),globalCopy(other)],
    [direct,global],[{...direct,meterId:"abcdef12-1234-4ab1-8123-000000000001"},
      {...global,meterId:"ABCDEF12-1234-4AB1-8123-000000000001"}],
    [direct,direct],[local,local,global],[local,global,global],[direct,local,global],
    [{...direct,retailPrice:0,unitPrice:0},global],[{...direct,unitOfMeasure:"1M"},global],
    [local,global,globalCopy(other)],[local,globalCopy(other)],
    [direct,globalCopy(other),global],[globalCopy(meter(offers[1])),local],
    [meter(offers[1])],[meter(offers[2])],[{...direct,meterName:"Autoscale 100 RU/s"}],
    [{...direct,unitOfMeasure:"1 Hour"}],[{...direct,type:"Reservation"}]
  ]) assert.throws(()=>select(input,...items),JSON.stringify(items));
  assert.throws(()=>select({...input,meterId:direct.meterId},global,local));
  const regionalServerless = {...local,productName:"Azure Cosmos DB serverless",meterName:"1M RUs",unitOfMeasure:"1M"};
  const serverless = {...input,sku:"Serverless",unit:"million RUs"};
  assert.throws(()=>select(serverless,regionalServerless,{...globalCopy(regionalServerless),isPrimaryMeterRegion:true}));
});

test("both halves of the regional match are verified at selection, preview and apply",()=>{
  const input = row(offers[0]);
  const local = regionalCopy(meter(offers[0])), global = globalCopy(meter(offers[0]));
  const entry = select(input,global,local);
  const {matched} = retail.preview([input],resultFile(entry),now);
  for (const key of ["item","regionalItem"]) {
    for (const patch of [
      {armRegionName:"westus"},{isPrimaryMeterRegion:undefined},{isPrimaryMeterRegion:key==="regionalItem"},
      {meterId:meter(offers[1]).meterId},
      {skuName:"mRUs"},{meterName:"100 Multi-master RU/s"},{productName:"Azure Cosmos DB serverless"},
      {serviceName:"Storage"},{unitOfMeasure:"1M"},{tierMinimumUnits:1},{currencyCode:"EUR"},
      {serviceId:"CHANGED"},{productId:"CHANGED"},{armSkuName:"CHANGED"},{serviceFamily:"CHANGED"},
      {reservationTerm:"1 Year"},{type:"Reservation"},
      {retailPrice:0.99,unitPrice:0.99},{unitPrice:0.01},{effectiveStartDate:"2026-02-10T00:00:00Z"},
      {effectiveEndDate:"2026-03-06T00:00:00Z"},{effectiveEndDate:undefined}
    ]) {
      const changed = {[key]:{...entry[key],...patch}};
      const bad = {...entry,...changed};
      assert.throws(()=>select(input,bad.item,bad.regionalItem));
      const result = retail.preview([input],resultFile(bad),now);
      assert.equal(result.matched.length,0);
      assert.equal(result.failures.length,1);
      assert.throws(()=>retail.apply([input],[{...matched[0],...changed}],now));
    }
  }
  const detached = {...entry,regionalItem:undefined};
  assert.equal(retail.preview([input],resultFile(detached),now).matched.length,0);
  assert.throws(()=>retail.apply([input],[{...matched[0],regionalItem:undefined}],now));
  assert.throws(()=>retail.apply([{...input,region:"westus"}],matched,now));
  assert.equal(input.rate,null);
});

test("10,000 rows keep throughput blocks, storage and regional pricing groups separate",()=>{
  // Per repetition, in each region, count 400 and 600 RU/s for 10 h
  // (100 block-hours), 800 RU/s multi-write for 5 h (40 block-hours),
  // and 12.5 + 7.5 GB-months of data and indexes.
  const parts = [[0,4,10],[0,6,60,"combined"],[1,8,5],[2,1,12.5],[2,1,7.5]];
  const rows = Array.from({length:10000},(_,i)=>{
    const [kind,quantity,usage,basis] = parts[i%5];
    const region = i%10<5 ? "eastus" : "westus";
    return {...row(offers[kind],region),id:"charge-"+i,scope:region+"-"+kind,quantity,usage,
      ...(basis?{usageBasis:basis}:{})};
  });
  const requests = retail.checkRequests(retail.makeRequests(rows));
  assert.equal(requests.length,6);
  const results = requests.map(req=>{
    const offer = offers.find(o=>o.sku===req.sku);
    const west = meter(offer,"westus");
    const match = req.region==="eastus" ? meter(offer) : regionalCopy(west);
    return select(req,globalCopy(west),match);
  });
  const review = retail.preview(rows,resultFile(...results.reverse()),now);
  assert.equal(review.matched.length,6);
  const priced = retail.apply(rows,review.matched,now);
  const total = model.calculate(plan(priced));
  const groups = Object.fromEntries(total.pricingGroups.map(g=>[g.scope,[g.units,g.cost]]));
  assert.deepEqual(groups,{
    "eastus-0":["100000",101000],"eastus-1":["40000",80400],"eastus-2":["20000",246000],
    "westus-0":["100000",134000],"westus-1":["40000",100400],"westus-2":["20000",334000]
  });
  assert.equal(total.total,995800);
  assert.equal(total.rows.reduce((sum,r)=>sum+r.cost,0),995800);
  assert.equal(model.calculate(plan(priced.slice().reverse())).total,995800);
  assert.equal(priced.filter(r=>r.primaryRegion==="Global" && r.region==="westus").length,5000);
  assert.deepEqual(priced.map(r=>r.id),rows.map(r=>r.id));
  const mixed = priced.slice();
  mixed[0]={...mixed[0],scope:"westus-0"};
  assert.equal(model.calculate(plan(mixed)).total,null);
});
