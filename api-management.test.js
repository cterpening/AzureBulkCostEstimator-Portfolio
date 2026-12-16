"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const review = require("./docs/plan-review.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const service = "API Management";
const now = Date.parse("2026-06-15T00:00:00Z");
const plan = rows => ({name:"Example gateways",budget:null,rows});
const extra="Additional gateway units", calls="Gateway requests", base="First gateway unit";
const rules=retail.options(service);
const rule=meter=>rules.find(r=>r.meter===meter);
const line=(meter,id="example",usage=1)=>({
  service,id,name:id,region:"eastus",sku:rule(meter).sku,unit:rule(meter).unit,
  quantity:1,usage,included:0,rate:null,source:"missing"
});
function record(meter,rate) {
  return {
    serviceName:service,productName:service,productId:"DZH318Z0BQCM",
    skuName:rule(meter).apiSku,meterName:meter,unitOfMeasure:meter.endsWith(" Calls")?"10K":"1 Hour",
    meterId:"12345678-1234-4234-8234-0000000000"+(10+rules.indexOf(rule(meter))),
    type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,armRegionName:"eastus",
    tierMinimumUnits:0,effectiveStartDate:"2026-06-01T00:00:00Z",retailPrice:rate,unitPrice:rate
  };
}
function price(row,...Items) {
  return {...row,...retail.read(row,JSON.stringify({Items,Count:Items.length,NextPageLink:null,
    BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"}),now)};
}
function reading(tier,id,usage,grant) {
  const meter=tier+" Calls";
  return price({...line(meter,id,usage),scope:"One instance"},
    record(meter,0),{...record(meter,0.08),tierMinimumUnits:grant});
}
const select=(rows,label)=>review.inspect(rows,now).items.filter(item=>item.label===label);

test("v2 gateway hours, incremental hours and a single service allowance reconcile after a saved plan",()=>{
  assert.equal(rules.length,14);
  for (const [tier,grant] of [["Basic v2",1000],["Standard v2",5000],["Premium v2",0]]) {
    const first=tier+" Unit",next=tier+" Secondary Unit";
    const firstRow=price(line(first,"first",100),record(first,0.23));
    const nextRow=price(line(next,"extra",300),record(next,0.13));
    for (const row of [firstRow,nextRow]) {
      assert.equal(model.calculate(plan([{...row,included:1}])).total,null);
    }
    const rows=[firstRow,nextRow];
    const links=[{id:"first",label:extra,link:"extra"}];
    assert.deepEqual(review.choices(firstRow).map(m=>m.label),grant?[calls,extra]:[extra]);
    if (grant) {
      rows.push(reading(tier,"one",grant*0.6,grant),reading(tier,"two",grant*0.4+25,grant));
      links.push({id:"first",label:calls,links:["one","two"]});
    }
    const linked=review.apply(rows,links,now);
    const result=review.inspect(linked,now);
    assert.equal(result.open,0);
    assert.equal(result.linked,links.length);
    // 100 x 23 cents + 300 x 13 cents, then 25 excess packs at 8 cents each.
    assert.equal(model.calculate(plan(linked)).total,grant?6400:6200);
    assert.deepEqual(files.open(files.save(plan(linked)),now).project.rows,linked);
  }
  const split=[reading("Consumption","left",67,100),reading("Consumption","right",70,100)];
  assert.equal(model.calculate(plan(split)).total,296);
  assert.equal(select(split,base).length,0);
});

test("classic uses all-unit hours except for Premium and never imports a monthly sibling as the hourly fee",()=>{
  for (const [tier,units] of [["Developer",1],["Basic",2],["Standard",4],["Premium",1],["Secondary",11]]) {
    const meter=tier+" Unit",row=line(meter,"classic",units*24);
    const local={...record(meter,0.07),isPrimaryMeterRegion:false};
    const global={...local,armRegionName:"Global",isPrimaryMeterRegion:true};
    const monthly={...global,unitOfMeasure:"1/Month",meterId:"12345678-1234-4234-8234-000000000098"};
    const priced=price(row,local,global);
    assert.equal(priced.primaryRegion,"Global");
    assert.equal(model.calculate(plan([{...priced,included:1}])).total,null);
    assert.equal(model.calculate(plan([priced])).total,units*24*7);
    assert.deepEqual(review.choices(priced).map(x=>x.label),tier==="Premium"?[extra]:[]);
    assert.throws(()=>price(row,monthly));
    assert.throws(()=>price(row,local,monthly));
    if (["Developer","Standard","Premium"].includes(tier)) {
      assert.equal(price(row,local,global,monthly).rate,0.07);
      assert.throws(()=>price(row,local,global,{...monthly,meterId:global.meterId}));
    }
    for (const mismatch of [{productId:"different"},{meterId:monthly.meterId},
      {effectiveStartDate:"2026-06-03T00:00:00Z"},{retailPrice:0.08,unitPrice:0.08}]) {
      assert.throws(()=>price(row,local,{...global,...mismatch}));
    }
  }
});

test("unavailable and inconsistent locations cannot substitute prices from a different tier or region",()=>{
  for(const r of rules) {
    assert.ok(Object.isFrozen(r.blockedRegions));
    for(const region of r.blockedRegions) assert.throws(()=>retail.request({...line(r.meter),region}));
    assert.throws(()=>price(line(r.meter),{...record(r.meter,0.09),productId:"DZH318Z0XXXX"}));
  }
  const request=(meter,region)=>retail.request({...line(meter),region});
  assert.throws(()=>request("Standard v2 Calls","chilecentral"));
  assert.doesNotThrow(()=>request("Basic v2 Calls","chilecentral"));
  assert.throws(()=>request("Secondary Unit","swedencentral"));
  assert.doesNotThrow(()=>request("Premium Unit","brazilsoutheast"));
  assert.doesNotThrow(()=>request("Basic Unit","brazilsoutheast"));
  assert.throws(()=>request("Premium v2 Unit","italynorth"));
  assert.doesNotThrow(()=>request("Basic v2 Unit","italynorth"));
});

test("each additional unit and v2 request row requires its own matching first unit or explicit coverage",()=>{
  for (const [meter,first,label] of [
    ["Secondary Unit","Premium Unit",extra],["Premium v2 Secondary Unit","Premium v2 Unit",extra],
    ["Basic v2 Secondary Unit","Basic v2 Unit",extra],["Standard v2 Secondary Unit","Standard v2 Unit",extra],
    ["Basic v2 Calls","Basic v2 Unit",calls],["Standard v2 Calls","Standard v2 Unit",calls]
  ]) {
    const owner=line(first,"owner"),child=line(meter,"child");
    const addParent=review.apply([child],[{id:"child",label:base,add:"parent"}],now);
    assert.equal(addParent[1].sku,owner.sku);
    assert.equal(addParent[1].region,owner.region);
    assert.equal(select(addParent,base)[0].state,"linked");
    const addChild=review.apply([owner],[{id:"owner",label,add:"new"}],now);
    assert.equal(addChild[1].sku,child.sku);
    assert.equal(addChild[1].region,child.region);
    assert.equal(select(addChild,base).length,0);
    const wrong=line(first==="Basic v2 Unit"?"Standard v2 Unit":"Basic v2 Unit","owner");
    for (const bad of [wrong,{...owner,region:"westeurope"}]) {
      assert.throws(()=>review.apply([bad,child],[{id:"owner",label,link:"child"}],now));
      assert.throws(()=>review.apply([bad,child],[{id:"child",label:base,link:"owner"}],now));
    }
  }
});

test("gateway review compares total linked scale hours, counting each ID once across splits and reverse links",()=>{
  for(const [tier,max] of [["Basic v2",10],["Standard v2",10],["Premium v2",30],["Premium",12]]) {
    const meter=tier==="Premium"?"Secondary Unit":tier+" Secondary Unit";
    const first={...line(tier+" Unit","first",10),quantity:2};
    const split=line(tier+" Unit","split",5);
    const total=(max-1)*25;
    const added={...line(meter,"added",total),quantity:2,usageBasis:"combined"};
    const rows=review.apply([first,added,split],[
      {id:"first",label:extra,link:"added"},{id:"split",label:extra,link:"added"}
    ],now);
    assert.deepEqual(select(rows,extra).map(i=>i.state),["linked","linked"]);
    const over=rows.map(row=>row===added?{...row,usage:total+1}:row);
    assert.equal(select(over,extra).length,2);
    assert.ok(select(over,extra).every(i=>i.state==="open" && i.detail.includes(max+"-unit")));
    // Two imports individually fit, together exceed a single first-unit line.
    const other=line(meter,"second",1);
    const reverse=review.apply([first,{...added,usage:(max-1)*20,scope:"Same service"},{...other,scope:"Same service"}],[
      {id:"added",label:base,link:"first"},{id:"second",label:base,link:"first"}
    ],now);
    assert.deepEqual(select(reverse,base).map(i=>i.state),["open","open"]);
    const repaired=reverse.map(row=>row.id==="added"?{...row,usage:row.usage-1}:row);
    assert.deepEqual(select(repaired,base).map(i=>i.state),["linked","linked"]);
  }
});
