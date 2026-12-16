"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const service = "DDoS Protection", apiService = "Azure DDOS Protection";
const now = Date.parse("2026-04-10T12:00:00Z");
const project = rows => ({name:"Sample network plan", budget:null, rows});
const sum = rows => model.calculate(project(rows)).total;

function draft(unit, quantity=1, usage=1) {
  const sku = {"plan-month":"Network Protection (730 h)", "plan-hour":"Network Protection",
    "protected IP-month":"All protected IPs (730 h)"}[unit];
  return {service, sku, unit, quantity, usage, region:"eastus", id:unit.replace(" ","-"),
    name:"Example", rate:null, included:0, source:"missing",
    ...(unit==="protected IP-month" ? {scope:"One network plan"} : {})};
}

function meter(type, unitPrice) {
  return {serviceName:apiService, productName:apiService, skuName:"Network Protection",
    meterName:"Network Protection " + type, unitOfMeasure:"1 Hour", type:"Consumption",
    meterId:"23345678-1234-4234-8234-00000000000" + (type==="Plan" ? 1 : 2),
    currencyCode:"USD", isPrimaryMeterRegion:true, armRegionName:"eastus",
    tierMinimumUnits:0, effectiveStartDate:"2026-03-01T00:00:00Z", unitPrice, retailPrice:unitPrice};
}

function price(row, ...Items) {
  const payload = {Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"};
  return {...row, ...retail.read(row, JSON.stringify(payload), now)};
}

test("Network Protection prices a full plan once or prorates the actual active hours", () => {
  const plan = draft("plan-month"), hourly = draft("plan-hour",1,100);
  const rate = meter("Plan", 0.05);
  assert.equal(sum([price(plan, rate)]), 3650);
  assert.equal(sum([price(hourly, rate)]), 500);
  assert.throws(() => price({...plan, usage:0.5}, rate));
  assert.equal(sum([{...price(plan, rate), usage:0.5}]), null);
  for (const unit of ["plan-hour","plan-month","protected IP-month"]) {
    const row = draft(unit);
    assert.throws(() => retail.request({...row, region:"Global"}));
    assert.throws(() => retail.request({...row, region:"switzerlandnorth"}));
    assert.throws(() => retail.request({...row, region:"southeastasia3"}));
    assert.throws(() => price(row,meter("Data Processed",0.02)));
    assert.throws(() => price(row,{...rate, skuName:"Azure DDoS Protection IP Protection",
      meterName:"IP Protection Resource"}));
    assert.throws(() => price(row,{...rate,armRegionName:"westus"}));
    assert.throws(() => price(row,rate,rate));
  }
});

test("one group counts gross full-month IPs across networks and deducts 100 once", () => {
  const monthly = price(draft("plan-month"), meter("Plan", 0.05));
  const rate = meter("Resource", 0.001);
  const first = price(draft("protected IP-month", 70), rate);
  assert.equal(first.rate, 0);
  assert.equal(first.bands, "100=0.73");
  const second = {...first, id:"network2", quantity:40, usageBasis:"combined", usage:40};
  assert.equal(sum([first]), 0);
  assert.equal(sum([first, {...second, quantity:30, usage:30}]), 0);
  assert.equal(sum([first, {...second, quantity:31, usage:31}]), 73);
  assert.equal(sum([monthly, second, first]), 4380);
  const saved = files.save(project([monthly, second, first]));
  assert.equal(model.calculate(files.open(saved, now).project).total, 4380);
  assert.throws(() => price({...first, scope:""}, rate));
  assert.throws(() => price({...first, included:100}, rate));
  assert.throws(() => price({...first, usage:0.5}, rate));
  assert.throws(() => price({...second, usage:39}, rate));
  assert.equal(sum([first, {...second,usage:39}]), null);
  assert.throws(() => price(draft("protected IP-month", 100), meter("Plan",0.05)));
  assert.throws(() => price(draft("protected IP-month", 100), rate, {...rate,tierMinimumUnits:100}));
});

test("the 100 IP grant requires a matching flat price record for the plan region", () => {
  for (const unit of ["plan-month","plan-hour","protected IP-month"]) {
    const ip = unit==="protected IP-month";
    const row = draft(unit,ip?110:1);
    const local = {...meter(ip?"Resource":"Plan",ip?0.001:0.05),isPrimaryMeterRegion:false};
    const primary = {...local,armRegionName:"Global",isPrimaryMeterRegion:true};
    const regional = price(row,primary,local);
    assert.equal(regional.primaryRegion,"Global");
    assert.equal(regional.matchedMeter,primary.meterId);
    assert.equal(sum([regional]),ip?730:unit==="plan-hour"?5:3650);
    assert.equal(regional.bands,ip?"100=0.73":undefined);
    assert.throws(() => price(row,primary));
    assert.throws(() => price(row,local));
    assert.throws(() => price(row,local,primary,{...local,tierMinimumUnits:100}));
    assert.throws(() => price(row,local,primary,{...primary,tierMinimumUnits:100}));
    for (const patch of [
      {tierMinimumUnits:100}, {effectiveStartDate:"2026-02-02T00:00:00Z"},
      {retailPrice:0.8,unitPrice:0.8}, {meterName:"Network Protection Data Processed"},
      {meterId:"00000000-0000-4000-8000-000000000099"}
    ]) {
      assert.throws(() => price(row,{...local,...patch},primary));
      assert.throws(() => price(row,local,{...primary,...patch}));
    }
    assert.throws(() => price(row,{...local,tierMinimumUnits:100},{...primary,tierMinimumUnits:100}));
    assert.throws(() => price(row,{...local,isPrimaryMeterRegion:true},primary));
  }
});

test("server migration never substitutes a Site Recovery or database replication price", () => {
  const migration={id:"server",name:"Server",service:"Azure Migrate",unit:"instance-month",
    sku:"Extended server replication",quantity:2,usage:1,included:0,region:"eastus",rate:null,source:"missing"};
  for(const entry of [
    {serviceName:"Azure Site Recovery",productName:"Azure Site Recovery",skuName:"Azure",
      meterName:"VM Replicated to Azure",unitOfMeasure:"1/Month"},
    {serviceName:"Azure Database Migration Service",productName:"Azure Database Migration Service Premium Compute",
      skuName:"4 vCore",meterName:"4 vCore"}
  ]) {
    const item={...meter("Plan",2),...entry};
    assert.throws(()=>price(migration,item));
    assert.throws(()=>price({...migration,meterId:item.meterId,unit:item.unitOfMeasure,sku:item.skuName}, item));
  }
  assert.equal(sum([migration]),null);
  // User-supplied equivalent for two complete instance-months after the included period.
  assert.equal(sum([{...migration,source:"manual",rate:2.5}]),500);
});

const review = require("./docs/plan-review.js");
test("a protected IP group needs one base plan in the same region even when no base was imported",()=>{
  const rows=Array.from({length:120},(_,i)=>({id:"ip"+i,name:"Public IP",service:"DDoS Protection",region:"eastus",
    sku:"All protected IPs (730 h)",unit:"protected IP-month",quantity:1,usage:1,scope:"Plan",included:0,rate:null,source:"missing"}));
  const label="Network Protection plan fee";
  assert.equal(review.inspect(rows).open,1);
  const withPlan=review.apply(rows,[{id:"ip0",label,add:"network-plan"}]);
  assert.equal(withPlan.at(-1).sku,"Network Protection (730 h)");
  assert.equal(review.inspect(withPlan).linked,1);
  const other={...withPlan.at(-1),region:"westus"};
  assert.throws(()=>review.apply([...rows,other],[{id:"ip0",label,link:"network-plan"}]),/billing region/);
});
