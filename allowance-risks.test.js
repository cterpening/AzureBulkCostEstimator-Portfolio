"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const review = require("./docs/plan-review.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");

const now = Date.parse("2026-08-01T12:00:00Z");
const iso = time => new Date(time).toISOString();
const day = 86400000;
const grants = retail.rules.filter(r=>r.freeFirst);
const logs = grants.find(r=>r.service==="Log Analytics");
const routes = grants.filter(r=>r.service==="Bandwidth");
const risks = rows => retail.allowanceRisks(rows,now);
const plan = rows => ({name:"Fictional monthly usage",budget:null,rows});
const label = "Duplicate free allowance";
const reason = "Different billing accounts with separate grants";
const traffic = (id,scope,route=routes[0],region="eastus",paidPrice=0.1) =>
  Object.freeze({...lookup(route,id,scope,region,false,paidPrice),usage:80});
const duplicate = rows => review.inspect(rows,now).items.filter(item=>item.allowance);

// Use a real match against synthetic schedules, including API pack sizes
// and grants published separately from the flat consumption rate.
function lookup(rule,id,scope,region=rule.global?"Global":"eastus",paired=false,paidPrice=1) {
  const {service,sku,unit} = rule;
  const row = {id,name:"Fictional charge",service,sku,unit,region,scope,
    usage:rule.fullMonth?1:4,quantity:rule.fullMonth?4:1,included:0,rate:null,source:"missing"};
  const starts = rule.publishedGrant ? [0,...rule.thresholds.slice(1).map(t=>t-rule.thresholds[0])] : [0,...rule.thresholds.map(t=>t*(rule.multiplier||1))];
  const items = starts.map(tierMinimumUnits=>{
    const price = tierMinimumUnits || rule.publishedGrant ? paidPrice : 0;
    return {
      serviceName:rule.apiService,productName:rule.product,skuName:rule.apiSku,meterName:rule.meter,
      ...(rule.productId ? {productId:rule.productId} : {}),
      meterId:"11111111-1111-4111-8111-"+String(grants.indexOf(rule)+1).padStart(12,"0"),
      currencyCode:"USD",type:"Consumption",unitOfMeasure:rule.apiUnit,tierMinimumUnits,
      retailPrice:price,unitPrice:price,armRegionName:paired?"Global":region,isPrimaryMeterRegion:true,
      effectiveStartDate:"2026-01-01T00:00:00Z"
    };
  });
  if (paired) items.push(...items.map(item=>({...item,armRegionName:region,isPrimaryMeterRegion:false})));
  const page = {Items:items,Count:items.length,NextPageLink:null,BillingCurrency:"USD",
    CustomerEntityType:"Retail",CustomerEntityId:"Default"};
  return Object.freeze({...row,...retail.read(row,JSON.stringify(page),now)});
}

test("two 4 GB readings consume one 5 GB grant unless split across different pricing groups",()=>{
  const a = lookup(logs,"a"," August A "), b = lookup(logs,"b","AUGUST A");
  assert.deepEqual(risks([a,b]),[]);
  assert.equal(model.calculate(plan([a,b])).total,300);
  const separate = Object.freeze({...b,scope:"August B"});
  const rows = Object.freeze([a,separate]);
  const before = model.calculate(plan(rows));
  assert.equal(before.total,0);
  const warning = {
    key:JSON.stringify(["Analytics Logs",logs.sku,"GB"]),service:"Analytics Logs",meters:[logs.sku],
    scopes:["August A","August B"],units:5,unit:"GB",scopeLabel:logs.allowanceScope,rowIds:["a","b"]
  };
  assert.deepEqual(risks(rows),[warning]);
  assert.deepEqual(risks(before.rows),[warning]);
  const reopened = files.open(files.save(plan(rows)),now).project.rows;
  assert.deepEqual(risks(reopened),[warning]);
  assert.equal(risks([...rows].reverse())[0].key,warning.key);
  assert.deepEqual(model.calculate(plan(rows)),before);
  // Separate plans are independent. No warning or grant state survives a call.
  assert.deepEqual(risks([a]),[]);
  assert.deepEqual(risks([separate]),[]);
});

test("every reviewed free-first rule reports one grant identity across multiple eligible groups",()=>{
  for (const rule of grants) {
    const a = lookup(rule,"a","Scope A"), b = lookup(rule,"b","Scope B");
    const result = risks([a,b,{...a,id:"c",scope:"Scope C"}]);
    assert.equal(result.length,1,rule.service+" "+rule.sku);
    const sharedService=rule.sku===logs.sku?"Analytics Logs":rule.service;
    assert.deepEqual(result[0],{
      key:JSON.stringify([sharedService,rule.service==="Bandwidth"?"*":rule.sku,rule.unit]),
      service:sharedService,meters:[rule.sku],scopes:["Scope A","Scope B","Scope C"],
      units:rule.thresholds[0],unit:rule.unit,scopeLabel:rule.allowanceScope,rowIds:["a","b","c"]
    });
  }
});

test("only Internet egress and the three Analytics Logs guides share allowance identities",()=>{
  // In particular, Functions duration and execution counts, API Management
  // tiers, and the two 5 GB Network Watcher flow-log meters are independent.
  const rows = grants.map((rule,i)=>lookup(rule,"id-"+i,"Group "+i));
  const results = risks(rows);
  assert.equal(results.length,2);
  assert.deepEqual(results.find(r=>r.service==="Bandwidth").meters,routes.map(r=>r.sku));
  assert.equal(results.find(r=>r.service==="Analytics Logs").rowIds.length,3);
  const independent = rows.filter(row=>row.service!=="Bandwidth" && row.sku!==logs.sku);
  assert.deepEqual(risks(independent),[]);
  const paired = independent.flatMap(r=>[r,{...r,id:r.id+"-2",scope:r.scope+" copy"}]);
  assert.equal(new Set(risks(paired).map(r=>r.key)).size,independent.length);
});

test("regional copies and distinct routes expose a single bandwidth risk without combining costs",()=>{
  const a = lookup(routes[0],"east","Account A");
  const b = lookup(routes[0],"west","Account B","westus",true);
  const c = lookup(routes[1],"third","Account C","westeurope");
  const zero = {...a,id:"zero",usage:0};
  assert.equal(b.primaryRegion,"Global");
  assert.equal(risks([a,b]).length,1);
  assert.equal(risks([a,c]).length,1);
  assert.deepEqual(risks([a,zero,b,c]),[{
    key:'["Bandwidth","*","GB"]',service:"Bandwidth",meters:routes.map(r=>r.sku),
    scopes:["Account A","Account B","Account C"],units:100,unit:"GB",
    scopeLabel:routes[0].allowanceScope,rowIds:["east","zero","west","third"]
  }]);
  const limit = {...a,quantity:2,usage:10100,usageBasis:"combined"};
  assert.equal(risks([limit,c]).length,1);
  const over = [limit,{...a,id:"extra",usage:0.000001},c];
  assert.deepEqual(risks(over),[]);
  assert.deepEqual(risks(model.calculate(plan(over)).rows),[]);
  assert.deepEqual(risks([{...a,scope:c.scope},c,b]),[]);
});

test("only fresh, verified free-tier schedules with positive usage can draw an allowance",()=>{
  const a = lookup(logs,"a","Group A"), b = lookup(logs,"b","Group B");
  for (const patch of [
    {source:"sample"},{source:"manual"},{source:"missing",rate:null},{rate:0.1},{included:1},
    {meterId:b.matchedMeter},{matchedMeter:undefined},{matchedMeter:"wrong"},{primaryRegion:"unverified"},
    {quantity:null},{usage:null},{usage:0},{scope:""},{scope:"   "},{scopeIssue:"Incomplete"},
    {region:"Global"},{sku:"Unknown"},{unit:"GB-day"},{bands:""},{bands:"5=0"},{bands:"4=1"},
    {bands:"5=1 | 7=1"},{checkedAt:undefined},{checkedAt:iso(now+1)},{checkedAt:iso(now-day)},
    {validUntil:iso(now)}
  ]) assert.deepEqual(risks([a,{...b,...patch}]),[],JSON.stringify(patch));
  assert.equal(risks([a,{...b,validUntil:iso(now+1)}]).length,1);
  assert.deepEqual(retail.allowanceRisks([a,b],now+day),[]);
  assert.deepEqual(risks([a,model.holdPrice(b,"expired")]),[]);
});

test("an incomplete or inconsistent group cannot produce a duplicate grant warning",()=>{
  const a = lookup(logs,"a","Group A"), b = lookup(logs,"b","Group B");
  for (const patch of [
    {source:"manual"},{service:"Other"},{region:"westus"},{sku:"Other"},{unit:"GB-month"},
    {bands:"5=0.5"},{matchedMeter:"11111111-1111-4111-8111-999999999999"},
    {usage:null},{checkedAt:iso(now-day)},{primaryRegion:"Global"}
  ]) {
    const bad = {...b,id:"bad",scope:" GROUP b ",...patch};
    assert.deepEqual(risks([a,b,bad]),[]);
    const good = {...a,id:"c",scope:"Group C"};
    assert.deepEqual(risks([a,b,bad,good])[0].rowIds,["a","c"]);
  }
});

test("10,000 separate monthly group labels produce one review item for one grant",()=>{
  const sample = lookup(logs,"a","Scope");
  const rows = Array.from({length:10000},(_,i)=>({...sample,id:"charge-"+i,scope:"Scope "+i}));
  const result = risks(rows);
  assert.equal(result.length,1);
  assert.equal(result[0].scopes.length,10000);
  assert.deepEqual(result[0].rowIds,rows.map(r=>r.id));
  assert.deepEqual(risks(rows.map(r=>({...r,scope:"One billing account"}))),[]);
  const accepted = review.apply(rows,[{id:rows[0].id,label,reason}],now);
  const items = duplicate(accepted.slice().reverse());
  assert.equal(items.length,1);
  assert.equal(items[0].state,"excluded");
  assert.ok(JSON.stringify(accepted[0].checks).length<32767);
});

function roundTrip(rows) {
  const saved = files.open(files.save(plan(rows)),now).project;
  assert.deepEqual(saved.rows,rows);
  const {headers,records} = files.inventory(saved,true);
  const [header,...body] = csv(files.csvTable(headers,records.reverse()));
  const returned = answers.review(saved.rows,header.cells,body,now);
  assert.equal(returned.unchanged.length,rows.length);
  assert.deepEqual(returned.conflicts,[]);
  return answers.apply(returned,[],now);
}

test("the duplicate allowance is one review decision for the lowest row ID and needs a reason",()=>{
  const rows = [traffic("z","East"),traffic("a","West"),traffic("k","East")];
  const ordinary = rows.reduce((n,row)=>n+review.choices(row).length,0);
  assert.equal(review.inspect(rows,now).total,ordinary+1);
  const checks = duplicate(rows);
  assert.equal(checks.length,1);
  assert.deepEqual(checks[0].allowance,risks(rows)[0]);
  assert.equal(checks[0].label,label);
  assert.equal(checks[0].row.id,"a");
  assert.equal(checks[0].state,"open");
  assert.equal(review.matches(checks[0],rows[0]),false);
  const choice = {id:"a",label};
  for (const action of [{link:"z"},{links:["k","z"]},{add:"new"},{reason:" "},{id:"z",reason}]) {
    assert.throws(()=>review.apply(rows,[{...choice,...action}],now));
  }
  const accepted = review.apply(rows,[{...choice,reason}],now);
  assert.equal(model.calculate(plan(accepted)).total,model.calculate(plan(rows)).total);
  for (const inputs of [accepted,accepted.slice().reverse(),roundTrip(accepted)]) {
    const [item] = duplicate(inputs);
    assert.equal(item.row.id,"a");
    assert.equal(item.state,"excluded");
    assert.equal(item.reason,reason);
    assert.equal(review.inspect(inputs,now).total,ordinary+1);
  }
  assert.deepEqual(review.apply(accepted,[{...choice,reset:true}],now),rows);
});

test("a change to any participating group reopens the decision even when its owner is untouched",()=>{
  const rows = [traffic("a","First"),traffic("b","Second"),traffic("c","Third")];
  const decision = {id:"a",label,reason};
  const [owner,second,third] = review.apply(rows,[decision],now);
  for (const membership of [
    [second,third,traffic("d","Third")], [second], [second,{...third,id:"other"}],
    [second,{...third,scope:"Fourth"}], [second,{...third,scope:"Second"}],
    [second,traffic("c","Third",routes[0],"westus")], [second,traffic("c","Third",routes[1])]
  ]) {
    const changed = [owner,...membership];
    const checks = duplicate(changed);
    assert.equal(checks.length,1);
    assert.equal(checks[0].row.id,owner.id);
    assert.equal(checks[0].state,"open");
    assert.equal(duplicate(review.apply(changed,[decision],now))[0].state,"excluded");
  }
  const newOwner = duplicate([owner,second,third,traffic("A","First")]);
  assert.equal(newOwner.length,1);
  assert.equal(newOwner[0].row.id,"A");
  assert.equal(newOwner[0].state,"open");
  assert.equal(duplicate([owner,second,third])[0].state,"excluded");
});

test("merging compatible groups shares one 100 GB allowance and keeps all rates and row IDs",()=>{
  const rows = Object.freeze([traffic("b","Group B"),traffic("a","Group A")]);
  const [risk] = risks(rows);
  const accepted = review.apply(rows,[{id:"a",label,reason}],now);
  assert.equal(duplicate(accepted)[0].state,"excluded");
  assert.equal(model.calculate(plan(accepted)).total,0);
  const merged = review.mergeAllowance(rows,risk.key,"Group B","Group A",now);
  assert.deepEqual(merged,[{...rows[0],scope:"Group A"},rows[1]]);
  assert.equal(rows[0].scope,"Group B");
  assert.deepEqual(review.mergeAllowance(accepted,risk.key,"Group B","Group A",now),merged);
  assert.deepEqual(duplicate(merged),[]);
  const result = model.calculate(plan(roundTrip(merged)));
  assert.equal(result.total,600);
  assert.deepEqual(result.rows.map(r=>[r.id,r.cost]),[["b",300],["a",300]]);
  assert.deepEqual(result.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["160","100","60"]]);
});

test("a partial merge moves every matching row and keeps the remaining review visible",()=>{
  const rows = [traffic("a","Source"),traffic("b","SOURCE"),traffic("c","Destination"),traffic("d","Other")];
  const [{key}] = risks(rows);
  const ordinary = {id:"a",label:"Inter-region transfer",reason:"Single region only"};
  const accepted = review.apply(rows,[ordinary,{id:"a",label,reason}],now);
  const merged = review.mergeAllowance(accepted,key,"Source","Destination",now);
  assert.deepEqual(merged.map(row=>row.scope),["Destination","Destination","Destination","Other"]);
  assert.equal(model.calculate(plan(merged)).total,1400);
  assert.deepEqual(merged[0].checks,accepted[0].checks.filter(c=>c.label===ordinary.label));
  const [remaining] = duplicate(merged);
  assert.equal(remaining.state,"open");
  assert.deepEqual(remaining.allowance.scopes,["Destination","Other"]);
});

test("an allowance merge rejects stale, mismatched, cross-route and excessive combined usage",()=>{
  const a = traffic("a","First"), b = traffic("b","Second");
  const [{key}] = risks([a,b]);
  const merge = (rows,time=now) => review.mergeAllowance(rows,key,"First","Second",time);
  for (const other of [
    traffic("b","Second",routes[1]),traffic("b","Second",routes[0],"westus"),
    traffic("b","Second",routes[0],"eastus",0.09),
    {...b,matchedMeter:"11111111-1111-4111-8111-999999999999"},{...b,primaryRegion:"Global"},
    {...b,scope:"Missing"},{...b,scope:"First"}
  ]) assert.throws(()=>merge([a,other]));
  assert.throws(()=>merge([a,b],now+day));
  assert.throws(()=>review.mergeAllowance([a,b],"other","First","Second",now));
  assert.throws(()=>review.mergeAllowance([a,b],key,"First","First",now));
  const exact = {...b,usage:10020};
  assert.equal(model.calculate(plan(merge([a,exact]))).total,100000);
  assert.throws(()=>merge([a,{...exact,usage:10020.000001}]));
});
