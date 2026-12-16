"use strict";

// Synthetic prices exercise the planner, including the same response used
// with different input units. The opt-in live checks use Microsoft records.
const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const checked="2026-10-02T11:00:00.000Z",now=Date.parse(checked);
const plan=rows=>({name:"Synthetic readings",budget:null,rows});
const cost=rows=>model.calculate(plan(rows));
const meter=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
function quote(id,service,sku,unit,usage,prices,number,scope,paired=false) {
  const region=service==="Update Manager"?"Global":"eastus";
  const rule=retail.options(service,region).find(r=>r.sku===sku && r.unit===unit);
  assert.ok(rule);
  const row={id,name:id,service,region,sku,unit,usage,quantity:1,included:0,rate:null,source:"missing",...(scope?{scope}:{})};
  const starts=[0,...(rule.thresholds||[])];
  assert.equal(prices.length,starts.length);
  const Items=prices.map((price,i)=>({
    armRegionName:paired?"Global":region,serviceName:rule.apiService,productName:rule.product,skuName:rule.apiSku,
    meterName:rule.meter,unitOfMeasure:rule.apiUnit,meterId:meter(number),currencyCode:"USD",type:"Consumption",
    tierMinimumUnits:starts[i],isPrimaryMeterRegion:true,effectiveStartDate:checked,unitPrice:price,retailPrice:price
  }));
  if (paired) Items.push(...Items.map(item=>({...item,armRegionName:region,isPrimaryMeterRegion:false})));
  const page={Items:Items.reverse(),Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"};
  const direct=retail.read(row,JSON.stringify(page),now);
  const req=retail.request(row), result=retail.select(req,page,checked,now);
  const preview=retail.preview([row],{kind:retail.resultsKind,results:[result]},now);
  const [updated]=retail.apply([row],preview.matched,now);
  assert.deepEqual(updated,model.validateRow({...row,...direct}));
  return updated;
}
function roundTrip(rows) {
  const saved=files.open(files.save(plan(rows)),now).project.rows;
  assert.deepEqual(saved,rows);
  const inventory=files.inventory(plan(rows),true,true);
  const [head,...body]=csv(files.csvTable(inventory.headers,inventory.records.reverse()));
  const result=answers.review(saved,head.cells,body,now);
  assert.equal(result.unchanged.length,rows.length);
  return answers.apply(result,[],now);
}

test("elapsed seconds and Arc days divide only once and handle exact half cents",()=>{
  const cpu=quote("cpu","Container Instances","Standard","vCPU-second",720,[0.025],1);
  assert.equal(cost([cpu]).total,1);
  assert.equal(cost([{...cpu,usage:719.999999}]).total,0);
  assert.equal(cost([{...cpu,included:1}]).total,0);
  assert.equal(cost([{...cpu,quantity:3,usageBasis:"combined"}]).total,1);
  assert.equal(cost([{...cpu,quantity:3}]).total,2);
  for (const sku of ["Standard","Confidential containers ACI","Standard Spot"]) {
    for (const [kind,reading] of [["vCPU",450000],["GB",495000]]) {
      const elapsed=quote("job","Container Instances",sku,kind+"-second",reading,[0.005],2);
      const hours=quote("job","Container Instances",sku,kind+"-hour",reading/3600,[0.005],2);
      assert.equal(elapsed.priceUnits,3600);
      assert.equal(hours.priceUnits,undefined);
      assert.equal(cost([elapsed]).total,cost([hours]).total);
      assert.equal(cost([elapsed]).total,kind==="GB"?69:63);
    }
  }
  const arc=quote("arc","Update Manager","Arc after benefits","server-day",14,[5],3);
  assert.equal(arc.priceUnits,31);
  assert.equal(cost([arc]).total,226);
  assert.equal(cost([{...arc,usage:31}]).total,500);
  assert.equal(cost([{...arc,usage:1,quantity:31000}]).total,500000);
  for(const patch of [{priceUnits:0},{priceUnits:"31"},{priceUnits:731},{source:"manual"},{scope:"x",bands:"5=4"}])
    assert.throws(()=>model.validateRow({...arc,...patch}));
  const saved=roundTrip([arc,cpu]);
  assert.deepEqual(saved,[arc,cpu]);
  assert.deepEqual(model.reviewPrices(plan(saved),now+86400000).rows.map(r=>r.previousRate.priceUnits),[31,3600]);
});

const apps="Application Insights", logs="Log Analytics", monitor="Monitor";
const ingest=(id,service,gb,scope)=>quote(id,service,"Analytics Logs PAYG (billing account)","GB",gb,[0,2],4,scope,true);
test("three workspace guides share one free band and prompt for duplicate telemetry",()=>{
  const rows=[ingest("a",apps,4,"Billing A"),ingest("b",logs,8,"billing a"),ingest("c",monitor,13,"Billing A")];
  assert.equal(cost(rows).total,4000);
  assert.equal(cost(rows).pricingGroups[0].free,"5");
  assert.deepEqual(cost(rows).services.map(s=>s.known),[2080,1280,640]);
  const risk=list=>review.inspect(list,now).items.find(i=>i.overlap);
  const check=risk(rows);
  assert.equal(check.state,"open");
  const action={id:check.row.id,label:check.label};
  assert.throws(()=>review.apply(rows,[{...action,link:"b"}],now));
  assert.throws(()=>review.apply(rows,[{...action,add:"d"}],now));
  const distinct=review.apply(rows,[{...action,reason:"Disjoint tables"}],now);
  assert.equal(risk(roundTrip(distinct.slice().reverse())).state,"excluded");
  assert.equal(risk(distinct.map(r=>r.id==="b"?{...r,usage:7}:r)).state,"open");
  const separate=rows.map(r=>r.id==="b"?{...r,scope:"Billing B"}:r);
  const [grant]=retail.allowanceRisks(separate,now);
  assert.equal(grant.units,5);
  const merged=review.mergeAllowance(separate,grant.key,"Billing B","Billing A",now);
  assert.equal(cost(merged).total,4000);
  assert.deepEqual(merged.map(r=>r.service),[apps,logs,monitor]);
  for(const change of [{region:"westus"},{matchedMeter:meter(8)},{sku:"Basic Logs"},{bands:"5=2.5"}])
    assert.equal(cost([{...rows[0],...change},...rows.slice(1)]).total,null);
  const held=files.open(files.save(plan([{...rows[1],region:"Global",primaryRegion:undefined}])),now);
  assert.equal(held.project.rows[0].previousRate.reason,"unverified");
  const retention=quote("keep",apps,"Analytics Logs interactive retention","GB-month of interactive retention",120,[0.25],5);
  assert.equal(cost(roundTrip([...rows,retention])).total,7000);
  assert.equal(review.matches(review.inspect(rows,now).items.find(r=>r.unit===retention.unit),retention),true);
});

const hub="Notification Hubs";
const basic=(id,usage,group)=>quote(id,hub,"Basic pushes","million pushes",usage,[0,1],6,group,true);
test("namespace charges and push allowances stay separate by tier and exclude legacy net overages",()=>{
  const base=quote("fee",hub,"Basic base charge","namespace-month",1,[10],7,undefined,true);
  const first=basic("one",5,"Basic"), second=basic("two",9,"Basic");
  const grouped=[{...base,quantity:2},first,second];
  assert.equal(cost(grouped).total,2400);
  const link={id:"fee",label:"Additional pushes",link:"one"};
  const linked=review.apply(grouped,[link],now);
  assert.ok(!review.inspect(linked,now).items.some(i=>i.label==="Notification Hubs namespace fee"));
  assert.equal(cost(roundTrip(linked)).total,2400);
  const premium=quote("std",hub,"Standard pushes","million pushes",140,[0,2,1],8,"Standard");
  assert.equal(cost([...grouped,premium]).total,24400);
  assert.equal(retail.allowanceRisks([first,premium],now).length,0);
  assert.throws(()=>review.apply([...grouped,premium],[{...link,link:"std"}],now));
  assert.equal(cost([first,{...premium,scope:first.scope}]).total,null);
  const legacy={...first,id:"legacy",sku:"Net",unit:"million excess pushes",source:"manual",rate:2,
    checkedAt:undefined,bands:undefined,scope:undefined,matchedMeter:undefined,primaryRegion:undefined};
  assert.throws(()=>retail.request(legacy));
  assert.ok(review.inspect([first,legacy],now).items.some(i=>i.overlap && i.state==="open"));
  const added=review.apply([base],[{id:"fee",label:"Additional pushes",add:"usage"}],now);
  assert.equal(added[1].sku,"Basic pushes");
  assert.equal(added[1].rate,null);
  const [fee]=review.inspect([premium],now).items;
  assert.equal(fee.label,"Notification Hubs namespace fee");
  assert.equal(review.apply([premium],[{id:"std",label:fee.label,add:"fee"}],now)[1].sku,"Standard base charge");
});

test("10,000 push rows keep one 10 million allowance after a sorted return",()=>{
  const one=basic("one",0.002,"subscription");
  const rows=Array.from({length:10000},(_,i)=>({...one,id:"p"+i}));
  const returned=roundTrip(rows);
  const result=cost(returned);
  assert.equal(result.total,1000);
  assert.equal(result.pricingGroups[0].free,"10");
  assert.equal(review.inspect(returned,now).open,1);
  assert.equal(model.reviewPrices(plan(rows),now+86400000).rows.filter(r=>r.previousRate).length,10000);
});

test("France South uses the distinct hourly memory meter and never treats a second as an hour",()=>{
  const row={id:"fr",name:"Fictional memory",service:"Container Instances",sku:"Standard",region:"francesouth",
    unit:"GB-second",usage:360000,quantity:1,included:0,rate:null,source:"missing"};
  const hourly={armRegionName:row.region,serviceName:row.service,productName:row.service,skuName:"Standard",
    meterName:"Standard Memory Duration",unitOfMeasure:"1 GB Hour",meterId:meter(1),isPrimaryMeterRegion:true,
    type:"Consumption",currencyCode:"USD",tierMinimumUnits:0,retailPrice:0.006,unitPrice:0.006,effectiveStartDate:checked};
  const sibling={...hourly,unitOfMeasure:"1 GB Second",meterId:meter(2),retailPrice:0.00001,unitPrice:0.00001};
  const response=(...Items)=>JSON.stringify({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"});
  const data=response(sibling,hourly);
  for(const [unit,usage] of [["GB-hour",100],["GB-second",360000]]) {
    const draft={...row,unit,usage}, rate=retail.read(draft,data,now);
    assert.equal(rate.matchedMeter,hourly.meterId);
    assert.equal(cost([{...draft,...rate}]).total,60);
    assert.throws(()=>retail.read(draft,response(sibling),now));
    for(const edited of [{meterId:hourly.meterId},{meterName:"Other"},{unitOfMeasure:"100 Seconds"},
      {armRegionName:"Global"},{skuName:"Standard Spot"}]) {
      assert.throws(()=>retail.read(draft,response(hourly,{...sibling,...edited}),now));
    }
  }
});

test("a Windows add-on requires the same region as its container group and fresh evidence",()=>{
  const cpu=quote("cpu","Container Instances","Standard","vCPU-second",7200,[0.025],1);
  const fee=quote("license",cpu.service,"Standard Windows software","licensed vCPU-second",7200,[0.00001],2,undefined,true);
  const action={id:cpu.id,label:"Windows software by second",link:fee.id};
  assert.equal(cost(review.apply([cpu,fee],[action],now)).total,12);
  for(const changed of [{sku:"Standard Spot"},{sku:"Confidential containers ACI"},{region:"westus"}]) {
    assert.throws(()=>review.apply([{...cpu,...changed},fee],[action],now));
  }
  const old={...fee,primaryRegion:undefined,region:"Global"};
  assert.throws(()=>retail.request(old));
  const [held]=files.open(files.save(plan([old])),now).project.rows;
  assert.equal(held.rate,null);
  assert.equal(held.previousRate.reason,"unverified");
});

test("the three documented paste examples retain readings, checks, regions and subscription tiers",()=>{
  const sheet=require("./docs/plan-sheet.js");
  const readme=require("node:fs").readFileSync("README.md","utf8");
  const section=readme.split("### Enter billed seconds or server-days")[1].split("### Estimate Service Bus")[0];
  const samples=Array.from(section.matchAll(/```text\r?\n([\s\S]+?)```/g),m=>m[1].trim());
  const extras=new Map([
    [hub,new Set(["Additional pushes","Availability zone add-on","Private Link add-on"])],
    ["Container Instances",new Set(["Container group memory","Windows software by second"])]
  ]);
  let serial=0;
  const examples=samples.map(text=>sheet.build(sheet.prepare(text),new Map(),extras,()=>"source"+(++serial)).rows);
  assert.equal(examples.length,3);
  const [time,workspace,notifications]=examples;
  assert.deepEqual(time.map(r=>[r.sku,r.unit,r.quantity]),[
    ["Standard","vCPU-second",1500],["Standard","GB-second",null],
    ["Standard Windows software","licensed vCPU-second",null],["Arc after benefits","server-day",10]
  ]);
  assert.deepEqual(workspace.map(r=>r.service),[apps,monitor,logs]);
  assert.ok(workspace.every(r=>r.scope==="April PAYG"));
  assert.deepEqual(notifications.map(r=>r.sku),
    ["Basic base charge","Basic pushes","Private Link add-on","Availability zone add-on"]);
  assert.ok(notifications.every(r=>r.quantity===null && r.region==="eastus"));
  assert.equal(review.inspect(notifications).open,0);
  const all=examples.flat();
  assert.ok(all.every(r=>r.rate===null && retail.request(r).region===r.region));
  assert.deepEqual(roundTrip(all),all.map(r=>model.validateRow(r)));
});
