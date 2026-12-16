"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("./docs/plan-model.js");
const retail = require("./docs/plan-retail.js");
const review = require("./docs/plan-review.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");

const now = Date.parse("2026-08-01T12:00:00Z"), day = 86400000;
const iso = time => new Date(time).toISOString();
const plan = rows => ({name:"Fictional monthly charges",budget:null,rows});
const decision = {id:"a",label:"Duplicate free allowance",reason:"Separate subscriptions in August"};
const accept = rows => review.apply(rows,[decision],now);
const grants = (rows,time=now) => review.inspect(rows,time).items.filter(item=>item.allowance);
const risks = (rows,time=now) => retail.allowanceRisks(rows,time);
const meter = "11111111-1111-4111-8111-000000000001";
const input = (id,scope) => ({id,name:"Fictional site "+id,scope,service:"Static Web Apps",
  region:"eastus2",sku:"Standard bandwidth",unit:"GB of total bandwidth",
  quantity:1,usage:80,included:0,source:"missing",rate:null});
const manual = (id,scope,patch={}) => ({...input(id,scope),source:"manual",rate:0,
  bands:"100=0.1",quoteRef:"Fictional schedule",quoteUntil:iso(now+day),...patch});

function lookup(rows,time=now,price=0.1) {
  const Items = [[0,0],[100,price]].map(([tierMinimumUnits,rate])=>({
    serviceName:"Azure App Service",productName:"Static Web Apps",skuName:"Standard",
    meterName:"Standard Bandwidth Usage",unitOfMeasure:"1 GB",armRegionName:"eastus2",
    type:"Consumption",tierMinimumUnits,isPrimaryMeterRegion:true,currencyCode:"USD",
    retailPrice:rate,unitPrice:rate,meterId:meter,effectiveStartDate:iso(now)
  }));
  const page = {Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"};
  const results = retail.makeRequests(rows).meters.map(req=>retail.select(req,page,iso(time),time));
  const preview = retail.preview(rows,{kind:retail.resultsKind,results},time);
  assert.deepEqual(preview.failures,[]);
  return retail.apply(rows,preview.matched,time);
}

function roundTrip(rows) {
  const saved = files.open(files.save(plan(rows)),now).project;
  const {headers,records} = files.inventory(saved,true,true);
  const [header,...body] = csv(files.csvTable(headers,records.reverse()));
  const returned = answers.review(saved.rows,header.cells,body,now);
  assert.equal(returned.unchanged.length,rows.length);
  assert.deepEqual(returned.conflicts,[]);
  return answers.apply(returned,[],now);
}

test("named manual groups share a monthly grant only after an explicit compatible merge",()=>{
  const rows = Object.freeze([Object.freeze(manual("b","Second")),Object.freeze(manual("a","First"))]);
  const [item] = grants(rows);
  assert.equal(item.state,"open");
  assert.equal(item.row.id,"a");
  assert.equal(item.allowance.units,100);
  assert.match(item.allowance.scopeLabel,/subscription/);
  assert.deepEqual(item.allowance.rowIds,["b","a"]);
  assert.equal(model.calculate(plan(rows)).total,0);
  assert.deepEqual(risks(model.calculate(plan(rows)).rows),[item.allowance]);
  const accepted = roundTrip(accept(rows));
  assert.equal(grants(accepted)[0].state,"excluded");
  const merged = review.mergeAllowance(accepted,item.allowance.key,"Second","First",now);
  assert.deepEqual(merged,[{...rows[0],scope:"First"},rows[1]]);
  assert.deepEqual(grants(merged),[]);
  const result = model.calculate(plan(roundTrip(merged)));
  assert.equal(result.total,600);
  assert.deepEqual(result.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["160","100","60"]]);
  assert.deepEqual(risks([rows[0],{...rows[1],scope:" SECOND "}]),[]);
});

test("catalog grants span quoted and retail groups without mixing their evidence",()=>{
  const [retailRow] = lookup([input("b","Second")]);
  const quote = manual("a","First",{bands:"100=0.08 | 500=0.07"});
  const key = JSON.stringify([quote.service,quote.sku,quote.unit]);
  const rows = [quote,retailRow];
  assert.equal(risks(rows)[0].key,key);
  assert.equal(grants(roundTrip(accept(rows)))[0].state,"excluded");
  for (const other of [quote,{...quote,bands:retailRow.bands}]) {
    assert.throws(()=>review.mergeAllowance([other,retailRow],key,"First","Second",now),/schedule/);
    const mixed = [{...other,scope:"Second"},retailRow];
    assert.deepEqual(risks(mixed),[]);
    assert.equal(model.calculate(plan(mixed)).total,null);
  }
  const routes = retail.options("Bandwidth").filter(rule=>rule.freeFirst);
  const crossRoute = routes.map((r,i)=>manual("id"+i,"Group "+i,{service:r.service,sku:r.sku,
    unit:r.unit,region:i?"westus":"eastus",usage:20000}));
  const [risk] = risks(crossRoute);
  assert.equal(risk.key,'["Bandwidth","*","GB"]');
  assert.deepEqual(risk.meters,routes.map(r=>r.sku));
  assert.throws(()=>review.mergeAllowance(crossRoute,risk.key,"Group 0","Group 1",now));
});

test("unknown quoted meters require a matching basis and schedule with a finite free band",()=>{
  const custom = {service:"Custom charge",sku:"Data pack",unit:"GB",meterId:meter,bands:"25=0 | 100=0.1"};
  const a = manual("a","First",custom), b = manual("b","Second",custom);
  const [risk] = risks([a,b]);
  assert.equal(risk.units,100);
  assert.match(risk.scopeLabel,/quoted/);
  assert.equal(grants([a,b])[0].state,"open");
  const merge = row => review.mergeAllowance([a,row],risk.key,"First","Second",now);
  assert.equal(model.calculate(plan(merge(b))).total,600);
  for (const patch of [{quoteRef:"Other terms"},{quoteUntil:iso(now+2*day)}]) {
    const other = {...b,...patch};
    assert.equal(risks([a,other]).length,1);
    assert.throws(()=>merge(other),/schedule/);
  }
  for (const patch of [{meterId:undefined},{unit:"GiB"},{sku:"Other"},{region:"westus"},
    {service:"Different"},{bands:"25=0 | 99=0.1"},{bands:"25=0 | 100=0.2"}]) {
    assert.deepEqual(risks([a,{...b,...patch}]),[]);
  }
  const fractional = [a,b].map(r=>({...r,bands:"0.000001=1",sku:"",meterId:undefined}));
  assert.match(grants(fractional)[0].hint,/0\.000001 GB/);
});

test("inactive, invalid and incomplete named quotes cannot grant another free tier",()=>{
  const a = manual("a","First"), b = manual("b","Second");
  for (const patch of [{scope:undefined},{scope:"  "},{scope:"FIRST"},{rate:1},{rate:null,source:"missing"},
    {usage:0},{usage:null},{quantity:null},{included:100},{bands:"100=0"},{bands:""},{bands:"bad"},
    {source:"sample"},{checkedAt:iso(now+1)},{quoteUntil:iso(now)},{validUntil:iso(now+day)},
    {primaryRegion:"Global"},{matchedMeter:meter}]) {
    assert.deepEqual(risks([a,{...b,...patch}]),[],JSON.stringify(patch));
  }
  assert.equal(risks([a,{...b,quoteUntil:undefined}]).length,1);
  for (const patch of [{quoteRef:"Other"},{quoteUntil:iso(now+2*day)},{usage:null},{bands:"100=0.08"}]) {
    const rows = [a,b,{...b,id:"c",scope:" SECOND ",...patch}];
    assert.deepEqual(risks(rows),[]);
    assert.deepEqual(risks(model.calculate(plan(rows)).rows),[]);
  }
  assert.deepEqual(risks([a,{...b,id:"c",scope:"First",usage:0},b])[0].rowIds,["a","c","b"]);
});

test("fresh evidence and revised schedules reopen the decision, unrelated edits do not",()=>{
  const a = manual("a","First"), b = manual("b","Second");
  const other = manual("c","Third",{bands:undefined,rate:1});
  const [owner] = accept([a,b,other]);
  for (const patch of [{quoteRef:"Renewal"},{quoteUntil:iso(now+2*day)},{checkedAt:iso(now)},
    {bands:"100=0.11"},{bands:"100=0.1 | 200=0.07"}]) {
    const [item] = grants([owner,{...b,...patch},other]);
    assert.equal(item.state,"open",JSON.stringify(patch));
    assert.equal(item.reason,decision.reason);
  }
  assert.equal(grants([{...other,rate:3},{...b,usage:90},owner])[0].state,"excluded");
  const [changedSource] = lookup([input("b","Second")]);
  assert.equal(grants([owner,changedSource])[0].state,"open");
  const retailRows = accept(lookup([input("a","First"),input("b","Second")]));
  for (const patch of [{checkedAt:iso(now-1)},{validUntil:iso(now+5000)},{bands:"100=0.08"}]) {
    assert.equal(grants([retailRows[0],{...retailRows[1],...patch}])[0].state,"open");
  }
  const later = now+60*day;
  const held = files.open(files.save(plan(retailRows)),later).project;
  assert.equal(model.calculate(held).total,null);
  assert.deepEqual(grants(held.rows,later),[]);
  for (const rate of [0.1,0.2]) {
    const refreshed = lookup(held.rows,later,rate);
    assert.equal(grants(refreshed,later)[0].state,"open");
  }
});

test("a historical snapshot retains both pending checks and decisions without refreshing the active plan",()=>{
  const later = now+day;
  const rows = [manual("a","First"),...lookup([input("b","Second")])];
  for (const original of [rows,accept(rows)]) {
    const {project,baseline} = files.open(files.save(plan(original),plan(original)),later);
    assert.equal(model.calculate(project).total,null);
    assert.deepEqual(grants(project.rows,null),[]);
    assert.deepEqual(grants(baseline.rows,later),[]);
    assert.deepEqual(grants(baseline.rows,null),grants(original));
    assert.deepEqual(risks(baseline.rows,null),risks(original));
    const [key] = risks(original).map(r=>r.key);
    assert.throws(()=>review.mergeAllowance(original,key,"First","Second",null),/historical/);
    assert.throws(()=>review.mergeAllowance(original,key,"First","Second",later));
  }
  for (const patch of [{checkedAt:undefined},{validUntil:iso(now)},{matchedMeter:undefined},{bands:"bad"}]) {
    assert.deepEqual(risks([rows[0],{...rows[1],...patch}],null),[]);
  }
});

test("10,000 manually quoted rows retain a single stable review per repeated grant",()=>{
  const rows = Array.from({length:10000},(_,i)=>manual(i?"z"+i:"a","Group "+i));
  const result = grants(accept(rows).reverse());
  assert.equal(result.length,1);
  assert.equal(result[0].state,"excluded");
  assert.equal(result[0].allowance.scopes.length,10000);
  assert.equal(result[0].allowance.rowIds.length,10000);
  assert.ok(JSON.stringify(result[0].row.checks).length<32767);
});

const deduction=(id,patch={})=>({...input(id,undefined),rate:0.1,source:"manual",included:100,
  checkedAt:iso(now),quoteRef:"August transfer",quoteUntil:iso(now+day),...patch});

test("per-row grants pool one matching quote with stable IDs, usage, terms and exact rounding",()=>{
  const rows=[deduction("b",{quantity:20,usageBasis:"combined"}),deduction("a",{quantity:2,usage:40})];
  const [item]=grants(rows);
  assert.equal(item.label,"Repeated included units");
  assert.equal(item.state,"open");
  assert.equal(model.calculate(plan(rows)).total,0);
  const {rows:pooled,group}=review.poolIncluded(rows,item.token,"One subscription",now);
  assert.deepEqual([group.units,group.free,group.billed,group.cost],["160","100","60",600]);
  assert.deepEqual(pooled,rows.map(row=>({...row,scope:"One subscription",included:0,bands:"100=0.1",rate:0})));
  assert.deepEqual(model.calculate(plan(pooled)).rows.map(r=>r.cost),[300,300]);
  assert.deepEqual(grants(pooled),[]);
  const confirmed=review.apply(rows,[{...decision,label:item.label}],now);
  assert.equal(grants(confirmed.toReversed())[0].state,"excluded");
  const changed=[{...confirmed[0],quoteRef:"Changed agreement"},confirmed[1]];
  assert.equal(grants(changed)[0].state,"open");
  assert.throws(()=>review.poolIncluded(changed,item.token,"Original",now));
  assert.throws(()=>review.poolIncluded(changed,grants(changed)[0].token,"Mismatch",now));
  assert.throws(()=>review.poolIncluded(rows,item.token,"Late",now+day));
  assert.throws(()=>review.poolIncluded(rows,item.token,"Snapshot",null));
  assert.throws(()=>review.poolIncluded(rows,item.token,"=bad",now));
  assert.throws(()=>review.poolIncluded([...rows,manual("x","Existing",{usage:0})],item.token," existing ",now));
});

test("an individual deduction can repeat a named grant, but cannot rewrite its retail evidence",()=>{
  const [priced]=lookup([input("b","Group")]);
  const rows=[priced,deduction("a")];
  const [item]=grants(rows);
  assert.deepEqual(item.allowance.individualIds,["a"]);
  assert.deepEqual(item.allowance.scopes,["Group"]);
  assert.throws(()=>review.poolIncluded(rows,item.token,"New",now));
  const flags=review.grantReview(grants(rows));
  assert.equal(flags.byId.size,2);
  assert.equal(flags.byScope.size,1);
  const prior=plan(rows), active=plan([priced]);
  const workbook=require("./docs/plan-workbook.js");
  // This direct export receives raw lookup evidence even after its deadline.
  // Do not treat a stale active quote as paid or age out a closed baseline.
  const [header,...lines]=csv(files.exportCSV(active,prior,now+day));
  const records=lines.map(line=>Object.fromEntries(header.cells.map((key,i)=>[key,line.cells[i]])));
  assert.equal(records.at(-1).Status,"Incomplete");
  assert.equal(records.at(-1).BaselineAllowanceReview,"Check for duplicate allowance");
  assert.equal(records.at(-2).Status,"Priced subtotal");
  assert.equal(records.at(-2).AllowanceReview,"Check for duplicate allowance");
  assert.match(records[0].Status,/held.*expired/i);
  const xml=Buffer.from(workbook.build(active,prior,now+day)).toString();
  assert.match(xml,/Price held \(expired\)/);
  assert.match(xml,/Check for duplicate allowance/);
});

test("pool 10,000 per-row quotes once without losing usage basis, dates or independent reviewed costs",()=>{
  const rows=Array.from({length:10000},(_,i)=>deduction("q"+i,{
    usage:i%2?0.01:0.02,quantity:2,...(i%2?{}:{usageBasis:"combined"})}));
  const [check]=grants(rows);
  assert.equal(check.allowance.rowIds.length,10000);
  const result=review.poolIncluded(rows,check.token,"August",now);
  assert.equal(result.group.cost,1000);
  const saved=files.open(files.save(plan(result.rows)),now);
  assert.equal(model.calculate(saved.project).total,1000);
  assert.equal(new Set(saved.project.rows.map(r=>r.id)).size,10000);
  assert.ok(saved.project.rows.every((row,i)=>row.quoteRef===rows[i].quoteRef && row.usage===rows[i].usage &&
    row.usageBasis===rows[i].usageBasis && row.checkedAt===rows[i].checkedAt));
});
