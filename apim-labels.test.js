"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const review = require("./docs/plan-review.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const service="API Management", unit="gateway unit-hour";
const now=Date.parse("2026-06-15T00:00:00Z");
const tiers=[
  ["Basic v2","Basic v2 first unit only (quote requests above 10M/month separately)"],
  ["Standard v2","Standard v2 first unit only (quote requests above 50M/month separately)"]
];
const line=(sku,id)=>({
  id,name:id,service,region:"eastus",sku,unit,quantity:1,usage:100,included:0,rate:null,source:"missing"
});
function page(tier) {
  const item={
    serviceName:service,productName:service,productId:"DZH318Z0BQCM",skuName:tier,
    meterName:tier+" Unit",unitOfMeasure:"1 Hour",meterId:"12345678-1234-4234-8234-000000000010",
    type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,armRegionName:"eastus",
    tierMinimumUnits:0,effectiveStartDate:"2026-06-01T00:00:00Z",retailPrice:0.23,unitPrice:0.23
  };
  return {Items:[item],Count:1,NextPageLink:null,
    BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"};
}

test("only the two exact old API Management gateway signatures resolve to current offers",()=>{
  const offers=retail.options(service);
  assert.ok(!offers.some(r=>r.sku.includes("quote requests")));
  for(const [tier,old] of tiers) {
    const row=line(old,"legacy");
    const current=line(tier+" first unit only","current");
    assert.equal(offers.filter(r=>r.sku===current.sku).length,1);
    assert.equal(retail.pricingRule(row),retail.pricingRule(current));
    assert.equal(retail.pricingRule(row).meter,tier+" Unit");
    assert.deepEqual(retail.alternatives(row),[]);
    assert.equal(retail.url(retail.request(row)),retail.url(retail.request(current)));
    assert.throws(()=>retail.request({...row,region:"mexicocentral"}));
    for (const change of [{sku:old.replace(/\d+M/,"20M")},{sku:old.toLowerCase()},
      {sku:old.replace(tier,"Premium v2")},{service:"Event Grid"},{unit:"additional gateway unit-hour"}]) {
      const other={...row,...change};
      assert.equal(retail.pricingRule(other),undefined);
      assert.throws(()=>retail.request(other));
    }
  }
});

test("new and saved gateway request files share one price without rewriting IDs, labels or evidence",()=>{
  for (const [tier,old] of tiers) {
    const rows=[line(old,"legacy"),line(tier+" first unit only","current")];
    const requests=rows.map(retail.request);
    assert.equal(requests[0].sku,old);
    const batch=retail.makeRequests(rows);
    assert.deepEqual(batch.meters,[requests[0]]);
    assert.deepEqual(retail.checkRequests(batch),batch.meters);
    assert.equal(retail.checkRequests({...batch,meters:requests}).length,1);
    for (const req of requests) {
      const result=retail.select(req,page(tier),new Date(now).toISOString(),now);
      const preview=retail.preview(rows,{kind:retail.resultsKind,results:[result]},now);
      assert.deepEqual(preview.failures,[]);
      assert.equal(preview.matched.length,1);
      const priced=retail.apply(rows,preview.matched,now);
      assert.deepEqual(priced.map(r=>[r.id,r.sku]),rows.map(r=>[r.id,r.sku]));
      const plan={name:"Example gateway hours",budget:null,rows:priced};
      assert.equal(model.calculate(plan).total,4600);
      const saved=files.save(plan);
      assert.deepEqual(files.open(saved,now).project,plan);
      const edited=JSON.parse(saved);
      edited.project.rows[0].sku=rows[1].sku;
      assert.equal(files.open(JSON.stringify(edited),now).project.rows[0].previousRate.reason,"unverified");
      assert.throws(()=>retail.apply([{...rows[0],sku:rows[1].sku},rows[1]],preview.matched,now));
    }
  }
});

test("old gateways and current request or scale rows link in both directions only for matching tiers and regions",()=>{
  for (const [tier,old] of tiers) {
    const owner=line(old,"legacy");
    const wrong=tiers.find(([name])=>name!==tier)[1];
    for (const [label,sku] of [["Gateway requests",tier+" calls (add gateway separately)"],
      ["Additional gateway units",tier+" additional units"]]) {
      const added=review.apply([owner],[{id:"legacy",label,add:"child"}],now);
      assert.equal(added[0].sku,old);
      assert.equal(added[1].sku,sku);
      const child={...line(sku,"child"),unit:added[1].unit};
      const reverse={id:"child",label:"First gateway unit",link:"legacy"};
      const linked=review.apply([child,owner],[reverse],now);
      assert.ok(review.inspect(linked,now).items.some(i=>i.label===reverse.label && i.state==="linked"));
      for (const change of [{region:"eastus2"},{sku:wrong}]) {
        assert.throws(()=>review.apply([child,{...owner,...change}],[reverse],now));
      }
      const created=review.apply([child],[{id:"child",label:reverse.label,add:"fresh"}],now);
      assert.equal(created[1].sku,tier+" first unit only");
    }
  }
});
