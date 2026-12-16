"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const checked="2026-07-01T00:00:00Z", now=Date.parse(checked);
const plan=rows=>({name:"Synthetic subscriptions",budget:null,rows});
const bus="Service Bus";
const data=[
  [bus,"Standard","subscription-hour","Standard Base Unit","1/Hour",[[0,0.05]]],
  [bus,"Standard operations","million operations","Standard Messaging Operations","1M",[[0,0],[13,1],[100,0.5],[2500,0.25]]],
  [bus,"Standard brokered connections","connection-month","Standard Brokered Connection","1",[[0,0],[1000,0.1],[100000,0.05],[500000,0.01]]],
  ["Relay","Hybrid Connections","listener-month","Hybrid Connections Listener Unit","1 Hour",[[0,0.02]]],
  ["Relay","Hybrid transfer","GB of total hybrid transfer","Hybrid Connections Data Transfer","1 GB",[[0,0],[5,0.5]]]
];
const draft=(k,usage,region="eastus")=>{
  const [service,sku,unit]=data[k];
  return {service,sku,unit,region,id:"row"+k,name:"Fictional subscription",quantity:1,usage,included:0,
    rate:null,source:"missing",...(data[k][5].length>1?{scope:"Group "+k}:{})};
};
function items(k,region,tiers=data[k][5]) {
  const [,,,meterName,unitOfMeasure]=data[k];
  return tiers.map(([tierMinimumUnits,rate])=>({
    serviceName:bus, productName:bus, skuName:k<3?"Standard":"Hybrid Connections",
    meterName,unitOfMeasure,armRegionName:region,tierMinimumUnits,retailPrice:rate,unitPrice:rate,
    type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,effectiveStartDate:checked,
    meterId:"00000000-0000-0000-0000-00000000000"+k
  }));
}
const pair=k=>items(k,"Global").flatMap(r=>[r,{...r,isPrimaryMeterRegion:false,armRegionName:"eastus"}]);
const page=Items=>({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"});
const price=(row,lines)=>({...row,...retail.read(row,JSON.stringify(page(lines)),now)});

test("regional Standard and Relay charges use the exact hourly base, one fee and one free band per meter",()=>{
  const rows=[730,2510,500100,0.5,10].map((usage,i)=>price(draft(i,usage),pair(i).reverse()));
  const sum=model.calculate(plan(rows));
  // Operations 87 + 1200 + 2.50. Connections 9900 + 20000 + 1.
  assert.deepEqual(sum.rows.map(r=>r.cost),[3650,128950,2990100,730,250]);
  assert.deepEqual(sum.rows.map(r=>r.billed),[730,2497,499100,0.5,5]);
  assert.ok(rows.every(r=>r.primaryRegion==="Global" && r.region==="eastus"));
  const added=review.apply([draft(0,730)],[
    {id:"row0",label:"Messaging operations",add:"ops"},
    {id:"row0",label:"Brokered connections",add:"peaks"}
  ]);
  assert.deepEqual(added.slice(1).map(r=>r.sku),[rows[1].sku,rows[2].sku]);
  const operations=review.inspect(added).items[0];
  assert.equal(review.matches(operations,{...rows[1],sku:"Basic messaging operations"}),false);
  assert.equal(review.matches(operations,{...rows[1],region:"westus"}),false);
  const filter=new URL(retail.url(retail.request(rows[0]))).searchParams.get("$filter");
  assert.doesNotMatch(filter,/unitOfMeasure/);
  const month=pair(0).map(r=>({...r,unitOfMeasure:"1/Month"}));
  const sibling=month.map(r=>({...r,meterId:r.meterId.slice(0,-1)+"9",retailPrice:100,unitPrice:100}));
  assert.equal(price(draft(0,730),[...sibling,...pair(0)]).rate,0.05);
  for (const invalid of [month,[...month,...pair(0)],pair(0).slice(1),
    [...pair(0),{...sibling[0],meterName:"Another base fee"}],
    [...pair(0),{...sibling[0],unitOfMeasure:"1/Day"}]]) {
    assert.throws(()=>price(draft(0,730),invalid));
  }
  for (const k of [1,2,4]) {
    const unpaired=pair(k);
    unpaired[1].effectiveStartDate="2026-06-30T00:00:00Z";
    assert.throws(()=>price(draft(k,1),unpaired));
    assert.throws(()=>price(draft(k,1),pair(k).slice(2)));
    assert.throws(()=>price({...draft(k,1),included:1},pair(k)));
  }
  assert.throws(()=>retail.request({...draft(4,5),unit:"GB of hybrid transfer overage"}));
});

test("only the six reviewed local schedules depart from the normal regional tier shapes",()=>{
  for (const [k,regions,terms,usage,cost,free] of [
    [1,["uaecentral","uaenorth"],[[0,1],[87,0.5],[2487,0.25]],2497,128950,"0"],
    [1,["malaysiawest"],[[0,0],[13,1]],15,200,"13"],
    [2,["malaysiawest","southafricanorth","southafricawest"],[[0,0],[1000,0.1]],1010,100,"1000"]
  ]) for (const region of regions) {
    const row=draft(k,usage,region);
    const params=new URL(retail.url(retail.request(row))).searchParams;
    assert.equal(params.get("meterRegion"),"'primary'");
    assert.doesNotMatch(params.get("$filter"),/Global/);
    const records=items(k,region,terms);
    const active=price(row,records);
    const result=model.calculate(plan([active]));
    assert.equal(result.total,cost);
    assert.equal(result.pricingGroups[0].free,free);
    assert.equal(files.open(files.save(plan([active])),now).project.rows[0].rate,terms[0][1]);
    assert.throws(()=>price(row,items(k,region)));
    assert.throws(()=>price(row,records.slice(1)));
    assert.throws(()=>price(draft(k,usage),items(k,"eastus",terms)));
    const bad=records.map((r,i)=>i?r:{...r,retailPrice:1-r.retailPrice,unitPrice:1-r.unitPrice});
    assert.throws(()=>price(row,bad));
    assert.throws(()=>price(row,[...items(k,"Global"),...records.map(r=>({...r,isPrimaryMeterRegion:false}))]));
  }
});

test("10,000 East US operations rows share all four price bands and survive a sorted return",()=>{
  const rows=Array.from({length:10000},(_,i)=>({...draft(1,0.5),id:"op"+i}));
  const requests=retail.makeRequests(rows);
  assert.equal(requests.meters.length,1);
  const result=retail.select(requests.meters[0],page(pair(1)),checked,now);
  const preview=retail.preview(rows,{kind:retail.resultsKind,results:[result]},now);
  const priced=retail.apply(rows,preview.matched,now);
  // 5,000 million operations. (100 - 13) + (2,500 - 100)/2 + (5,000 - 2,500)/4.
  assert.equal(model.calculate(plan(priced)).total,191200);
  const inputs=files.inventory(plan(priced),true,true);
  const [head,...body]=csv(files.csvTable(inputs.headers,inputs.records.reverse()));
  const proposal=answers.review(priced,head.cells,body,now);
  const updated=answers.apply(proposal,[],now);
  assert.equal(updated.length,10000);
  assert.ok(updated.every((row,i)=>row.id===rows[i].id && row.matchedMeter===result.item.meterId &&
    row.primaryRegion==="Global" && row.bands==="13=1 | 100=0.5 | 2500=0.25"));
  assert.equal(model.calculate(plan(updated)).total,191200);
  const held=model.reviewPrices(plan(updated),now+86400000);
  assert.equal(model.calculate(held).missing,10000);
});
