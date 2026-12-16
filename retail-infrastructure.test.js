"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const rules = require("./docs/retail-infrastructure.js");
const model = require("./docs/plan-model.js");
const review = require("./docs/plan-review.js");
const sheet = require("./docs/plan-sheet.js");
const files = require("./docs/plan-files.js");
const inputs = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");
const parts = require("./docs/plan-components.js");
const now = Date.UTC(2026, 8, 1);

function item(rule, rate, tierMinimumUnits=0) {
  return {productName:rule.product,serviceName:rule.apiService,skuName:rule.apiSku,
    meterName:rule.meter,unitOfMeasure:rule.apiUnit,armRegionName:rule.zone==="Nonregional"?"":
      rule.global?"Global":"eastus",isPrimaryMeterRegion:true,type:"Consumption",currencyCode:"USD",
    effectiveStartDate:"2026-01-01T00:00:00Z",meterId:"12345678-4321-5678-1234-"+String(rules.indexOf(rule)+1).padStart(12,"0"),
    tierMinimumUnits,retailPrice:rate,unitPrice:rate};
}
function page(...Items) {
  return JSON.stringify({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"});
}
function paste(text,services) {
  const select = new Map(services.map(s=>[s,new Set(parts[s].map(c=>c.label))]));
  let n=0;
  return sheet.build(sheet.prepare(text),new Map(),select,()=>"meter-"+(++n)).rows;
}
const plan=rows=>({name:"Synthetic rates",rows,budget:null});

test("each new infrastructure offer requires the exact product, unit, location and tier schedule",()=>{
  assert.equal(rules.length,80);
  for (const r of rules) {
    const row={id:"a",name:r.service,service:r.service,unit:r.unit,sku:r.sku,quantity:1,usage:1,
      rate:null,source:"missing",included:0,region:r.zone||(r.global?"Global":"eastus"),
      ...(r.thresholds?{scope:"One subscription"}:{})};
    const first=item(r,r.freeFirst?0:0.25);
    const tiers=(r.thresholds||[]).map(min=>item(r,0.01,min));
    const quote=retail.read(row,page(first,...tiers),now);
    assert.equal(quote.rate,r.freeFirst?0:r.service==="Azure Files"?182.5:r.fullMonth?7.5:0.25);
    for (const patch of [{unitOfMeasure:"1 Pack"},{productName:"Other family"},{armRegionName:"wrong"}]) {
      assert.throws(()=>retail.read(row,page({...first,...patch},...tiers),now));
    }
    if (r.thresholds) assert.throws(()=>retail.read(row,page(first),now));
    if (r.zone) assert.throws(()=>retail.request({...row,region:"eastus"}));
    if (r.global===true) assert.throws(()=>retail.request({...row,region:"eastus"}));
  }
});

test("file shares convert the five hourly metrics using 730, leaving bandwidth unpriced",()=>{
  const offers=rules.filter(r=>r.service==="Azure Files" && r.unit==="GiB-month");
  const rows=paste(offers.map(r=>"1 Azure Files | eastus | "+r.sku).join("\n"),["Azure Files"]);
  assert.equal(rows.length,36);
  assert.equal(review.inspect(rows).linked,30);
  assert.equal(retail.makeRequests(rows).meters.length,30);
  const saved=files.open(files.save(plan(rows))).project.rows;
  for (let i=0;i<offers.length;i++) {
    const block=saved.slice(i*6,i*6+6), blank=block.pop();
    assert.equal(blank.service,"Bandwidth");
    assert.equal(blank.sku,"");
    assert.equal(blank.region,"");
    assert.equal(blank.rate,null);
    const expected=["GiB-month","IOPS-month","MiB/s-month","GiB-month of snapshot overflow","GiB-month of soft-deleted data"];
    assert.deepEqual(block.map(r=>r.unit),expected);
    // 365 billable hours at 100 GiB, 500 chargeable IOPS, 20 MiB/s
    // and 4 GiB overflow. Then 10 used GiB soft deleted for 365 hours.
    const charged=block.map((row,j)=>{
      assert.equal(row.sku,offers[i].sku);
      const rule=rules.find(r=>r.sku===row.sku && r.unit===row.unit);
      assert.equal(rule.apiSku,offers[i].apiSku);
      const rate=[0.001,0.0001,0.01,0.005,0.002][j];
      const quote=retail.read(row,page(item(rule,rate)),now);
      return {...row,quantity:1,usage:[50,250,10,2,5][j],...quote};
    });
    assert.deepEqual(model.calculate(plan(charged)).rows.map(r=>r.cost),[3650,1825,7300,730,730]);
    assert.equal(model.calculate(plan(charged)).total,14235);
    assert.equal(model.calculate(plan([...charged,blank])).total,null);
    const [owner,child]=block;
    for(const patch of [{sku:offers[(i+1)%6].sku},{region:"westus"}]) {
      assert.throws(()=>review.apply([owner,{...child,...patch}],
        [{id:owner.id,label:"Provisioned IOPS",link:child.id}]),/offer/);
    }
  }
});

test("Front Door, SignalR and Grafana retain exact charge roles on sorted returns",()=>{
  const rows=paste("1 Front Door | Zone 1 | Premium base fee\n1 SignalR Service | Global | Standard\n"+
    "1 Managed Grafana | eastus | Standard unit",["Front Door","SignalR Service","Managed Grafana"]);
  assert.deepEqual(rows.map(r=>r.sku),["Premium base fee","Premium requests","Premium edge to client",
    "Premium edge to origin","Standard","Standard after daily grants","Standard unit",
    "Standard zone redundancy","Standard active users"]);
  assert.equal(review.inspect(rows).linked,6);
  assert.ok(rows.every(r=>r.rate===null && r.usage===null && !r.scope));
  assert.equal(retail.groups(rows).unsupported.length,2);
  const inv=files.inventory(plan(rows),false);
  const [head,...body]=inputs.csv(files.csvTable(inv.headers,inv.records.reverse()));
  const diff=answers.review(rows,head.cells,body);
  assert.equal(diff.unchanged.length,9);
  assert.equal(review.inspect(answers.apply(diff,[])).linked,6);
});

test("a subscription with two Entra rows gets a single 50,000 user grant, add-ons stay separate",()=>{
  const basic=rules.find(r=>r.service==="Entra External ID" && r.sku==="Basic");
  const base={name:"Tenants",service:basic.service,sku:basic.sku,unit:basic.unit,region:"Global",
    quantity:1,usage:30000,source:"missing",rate:null,included:0,scope:"Monthly subscription"};
  const quote=retail.read(base,page(item(basic,0.015,50000),item(basic,0)),now);
  const rows=["t1","t2"].map(id=>({...base,id,...quote}));
  assert.equal(model.calculate(plan(rows)).total,15000);
  assert.throws(()=>retail.read({...base,scope:""},page(item(basic,0),item(basic,0.015,50000)),now));
  const jmeter=rules.find(r=>r.service==="Load Testing" && r.thresholds);
  const row={...base,id:"t3",service:jmeter.service,unit:jmeter.unit,region:"eastus",sku:jmeter.sku,
    scope:"Billable load testing",usage:10002};
  const price=retail.read(row,page(item(jmeter,0.12),item(jmeter,0.05,10000)),now);
  assert.equal(model.calculate(plan([...rows,{...row,...price}])).total,135010);
});

test("alternate billing durations preserve review questions without converting usage",()=>{
  for (const [service,unit] of [["Integration Accounts","account-month"],["Azure Local","physical core-day"],
    ["NetApp Files","GiB-hour"],["Firewall Manager","policy-hour"],["ExpressRoute Gateway","scale unit-hour"]]) {
    const key=service==="NetApp Files" ? "NetApp Files · GiB-hour" : service;
    const charges=service==="NetApp Files" ? review.alternative({service,unit}).extras : parts[service];
    let n=0;
    const rows=sheet.build(sheet.prepare(service+" | | | "+unit),new Map(),
      new Map([[key,new Set(charges.map(c=>c.label))]]),()=>"row-"+(++n)).rows;
    assert.equal(rows[0].unit,unit);
    assert.equal(review.inspect(rows).linked,service==="NetApp Files"?6:parts[service].length);
    assert.ok(rows.every(r=>r.rate===null && r.usage===null));
  }
});
