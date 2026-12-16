"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");

const checkedAt = "2026-08-01T00:00:00.000Z";
const now = Date.parse(checkedAt);
const day = 86400000;
const plan = rows => ({name:"Fictional outbound traffic",budget:null,rows});
const page = Items => ({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"});
const resultFile = entry => ({kind:retail.resultsKind,results:[entry]});

// Synthetic USD prices per GB. Check every API threshold even when the
// published pricing guidance limits how much usage the planner can price.
const routes = [
  {sku:"Internet outbound, Microsoft network",product:"Rtn Preference: MGN",
    thresholds:[100,10335,51295,153695,512095],rates:[0,0.11,0.09,0.07,0.05,0.03],
    meterId:"11111111-1111-4111-8111-000000000001",end:"2026-08-01T12:00:00Z",
    limit:10100,cents:110000},
  {sku:"Internet outbound, routing preference Internet",product:"Bandwidth - Routing Preference: Internet",
    thresholds:[100,10100,50100,150100],rates:[0,0.12,0.08,0.06,0.04],
    meterId:"11111111-1111-4111-8111-000000000002",end:"2026-08-03T00:00:00Z",
    limit:500000,cents:2439600}
];
const row = (route,id="a",usage=120,scope="August A") => ({
  id,name:"Traffic "+id,service:"Bandwidth",unit:"GB",region:"eastus",sku:route.sku,scope,
  quantity:1,usage,included:0,rate:null,source:"missing"
});
function prices(route,region="eastus",primary=true) {
  return [0,...route.thresholds].map((tierMinimumUnits,i)=>({
    serviceName:"Bandwidth",productName:route.product,skuName:"Standard",meterName:"Standard Data Transfer Out",
    unitOfMeasure:"1 GB",meterId:route.meterId,currencyCode:"USD",type:"Consumption",
    armRegionName:region,isPrimaryMeterRegion:primary,tierMinimumUnits,
    retailPrice:route.rates[i],unitPrice:route.rates[i],
    effectiveStartDate:"2026-07-01T00:00:00Z",effectiveEndDate:route.end
  }));
}
function paired(route) {
  const global = prices(route,"Global"), regional = prices(route,"eastus",false);
  return [...regional.reverse(),...global];
}
const select = (route,items) => retail.select(retail.request(row(route)),page(items),checkedAt,now);
function price(rows,entry) {
  const preview = retail.preview(rows,resultFile(entry),now);
  assert.deepEqual(preview.failures,[]);
  assert.equal(preview.matched.length,1);
  return retail.apply(rows,preview.matched,now);
}

for (const route of routes) {
  test(route.sku+" needs a deployment region, gross GB and one named monthly scope",()=>{
    const input = row(route);
    const rule = retail.options("Bandwidth").find(r=>r.sku===route.sku && r.unit==="GB");
    assert.equal(rule.freeFirst,true);
    assert.equal(rule.regionalPair,true);
    assert.deepEqual(rule.thresholds,route.thresholds);
    const query = new URL(retail.url(retail.request(input)));
    const filter = query.searchParams.get("$filter");
    assert.ok(filter.includes("productName eq '"+route.product+"'"));
    assert.ok(filter.includes("(armRegionName eq 'eastus' or armRegionName eq 'Global')"));
    assert.equal(query.searchParams.has("meterRegion"),false);
    for (const region of ["","Global"]) assert.throws(()=>retail.request({...input,region}));
    for (const patch of [{scope:""},{scope:"   "},{included:100}]) {
      const bad = {...input,...patch};
      assert.throws(()=>retail.read(bad,JSON.stringify(page(prices(route))),now),/pricing group/);
      assert.equal(retail.groups([bad]).ready.length,0);
    }
    const rows = [row(route,"a",70),row(route,"b",50,"AUGUST A"),row(route,"c",90,"August B")];
    const requests = retail.makeRequests(rows);
    assert.equal(requests.meters.length,1);
    assert.doesNotMatch(JSON.stringify(requests),/August/i);
    const direct = select(route,prices(route).reverse());
    const distinct = prices(route,"Global").map((r,i)=>({...r,
      meterId:"11111111-1111-4111-8111-000000000003",retailPrice:i,unitPrice:i}));
    assert.deepEqual(select(route,[...distinct,...prices(route)]),direct);
    const priced = price(rows,direct);
    assert.ok(priced.every(r=>r.primaryRegion===undefined));
    const total = model.calculate(plan(priced));
    assert.deepEqual(total.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["120","100","20"],["90","90","0"]]);
    assert.equal(total.total,20*Math.round(route.rates[1]*100));
    assert.equal(model.calculate(plan(priced.slice().reverse())).total,total.total);
    for (const patch of [{sku:routes.find(r=>r!==route).sku},{region:"westus"}]) {
      const mixed = model.calculate(plan([priced[0],{...priced[1],...patch}]));
      assert.equal(mixed.total,null);
      assert.ok(mixed.rows.every(r=>r.scopeIssue));
    }
  });

  test(route.sku+" retains the complete paired schedule through preview, saved plan and reordered CSV",()=>{
    const items = paired(route), entry = select(route,items);
    assert.deepEqual(entry,select(route,items.slice().reverse()));
    assert.deepEqual([entry.item,...entry.tiers],prices(route,"Global"));
    assert.deepEqual([entry.regionalItem,...entry.regionalTiers],prices(route,"eastus",false));
    const rows = [row(route,"a",70),row(route,"b",50)];
    const quote = retail.read(rows[0],JSON.stringify(page(items)),now);
    assert.equal(quote.primaryRegion,"Global");
    assert.equal(quote.rate,0);
    assert.equal(quote.bands,route.thresholds.map((start,i)=>start+"="+route.rates[i+1]).join(" | "));
    const priced = price(rows,entry);
    assert.ok(priced.every(r=>r.region==="eastus" && r.primaryRegion==="Global" &&
      r.matchedMeter===route.meterId && r.rate===0 && r.bands===quote.bands));
    const saved = files.save(plan(priced));
    const current = files.open(saved,now).project;
    assert.deepEqual(current.rows,priced);
    const {headers,records} = files.inventory(current,true);
    const [header,...body] = csv(files.csvTable(headers,records.reverse()));
    const returned = answers.review(current.rows,header.cells,body,now);
    assert.equal(returned.unchanged.length,2);
    assert.deepEqual(answers.apply(returned,[],now),priced);
    const altered = JSON.parse(saved);
    altered.project.rows[0].bands="100=0.01";
    assert.equal(model.calculate(files.open(JSON.stringify(altered),now).project).total,null);
    const stale = Math.min(now+day,Date.parse(route.end));
    const held = files.open(saved,stale).project;
    assert.ok(held.rows.every(r=>r.rate===null && r.previousRate.primaryRegion==="Global"));
    assert.equal(model.calculate(held).total,null);
    assert.equal(retail.preview(rows,resultFile(entry),stale).matched.length,0);
    const preview = retail.preview(rows,resultFile(entry),now);
    assert.throws(()=>retail.apply(rows,preview.matched,stale));
  });

  test(route.sku+" rejects partial, mixed or conflicting schedules even above the usage limit",()=>{
    const direct = prices(route), global = prices(route,"Global"), regional = prices(route,"eastus",false);
    const replace = (items,i,patch) => items.map((r,j)=>j===i?{...r,...patch}:r);
    const last = direct.length-1;
    for (const items of [
      global,regional,direct.slice(1),direct.slice(0,-1),[...direct,direct[1]],[...direct,...global],
      [...global,...regional.slice(0,-1)],[...global.slice(1),...regional],
      [...global,...regional,regional[1]],[...global,global[1],...regional],
      [...global,...regional.slice(1),direct[0]],[...global,...prices(route,"westus",false)],
      replace(direct,0,{unitPrice:0.01,retailPrice:0.01}),replace(direct,last,{unitPrice:0,retailPrice:0}),
      replace(direct,last,{tierMinimumUnits:route.thresholds.at(-1)+1}),
      replace(direct,last,{meterId:"22222222-2222-4222-8222-000000000003"}),
      replace(direct,1,{productName:routes.find(r=>r!==route).product}),
      replace(direct,1,{unitOfMeasure:"1 TB"}),replace(direct,last,{effectiveStartDate:"2026-07-31T00:00:00Z"}),
      [...global,...replace(regional,last,{effectiveEndDate:"2026-08-04T00:00:00Z"})],
      [...global,...replace(regional,last,{unitPrice:0.9,retailPrice:0.9})]
    ]) assert.throws(()=>select(route,items));
  });

  test(route.sku+" revalidates all primary and regional bands before applying a lookup",()=>{
    const rows = [row(route)], entry = select(route,paired(route));
    const [match] = retail.preview(rows,resultFile(entry),now).matched;
    const corrupt = tiers => tiers.map((r,i)=>i===tiers.length-1?{...r,retailPrice:0.9,unitPrice:0.9}:r);
    for (const patch of [
      {regionalItem:undefined},{regionalTiers:undefined},{regionalTiers:entry.regionalTiers.slice(1)},
      {tiers:entry.tiers.slice(1)},{tiers:corrupt(entry.tiers)},{regionalTiers:corrupt(entry.regionalTiers)},
      {regionalItem:{...entry.regionalItem,isPrimaryMeterRegion:true}},
      {item:{...entry.item,unitPrice:1,retailPrice:1}}
    ]) {
      const bad = retail.preview(rows,resultFile({...entry,...patch}),now);
      assert.equal(bad.matched.length,0);
      assert.equal(bad.failures.length,1);
      assert.throws(()=>retail.apply(rows,[{...match,...patch}],now));
    }
    const direct = select(route,prices(route));
    const stray = {...direct,regionalTiers:entry.regionalTiers};
    assert.equal(retail.preview(rows,resultFile(stray),now).matched.length,0);
    assert.throws(()=>retail.apply([{...rows[0],included:1}],[match],now));
    assert.equal(rows[0].rate,null);
  });

  test(route.sku+" stops at "+route.limit+" grouped GB and accepts explicit quotes beyond that volume",()=>{
    const rows = [row(route,"a",route.limit-75),row(route,"b",75)];
    for (const items of [prices(route),paired(route)]) {
      const priced = price(rows,select(route,items));
      const atLimit = model.calculate(plan(priced));
      assert.equal(atLimit.total,route.cents);
      assert.equal(atLimit.pricingGroups[0].free,"100");
      const {headers,records} = files.inventory(plan(priced),true);
      records[1][headers.indexOf("Usage each")] = 75.000001;
      const [header,...body] = csv(files.csvTable(headers,records.reverse()));
      const reviewed = answers.review(priced,header.cells,body,now);
      assert.deepEqual(reviewed.conflicts.map(c=>c.field),["usage"]);
      const excess = model.calculate(plan(answers.apply(reviewed,[0],now)));
      assert.equal(excess.total,null);
      assert.equal(excess.pricingGroups[0].cost,null);
      assert.ok(excess.rows.every(r=>r.cost===null && /quote/i.test(r.scopeIssue)));
    }
    const manual = rows.map(r=>({...r,source:"manual",rate:0.1,quoteRef:"Fictional provider quote"}));
    manual[1].usage=75.000001;
    assert.equal(model.calculate(plan(manual)).total,route.limit*10);
  });
}

test("10,000 one-GB sources use the first 100 GB once and row allocation survives reordering",()=>{
  const route = routes[0];
  const rows = Array.from({length:10000},(_,i)=>row(route,"source-"+i,1));
  const priced = price(rows,select(route,paired(route)));
  const result = model.calculate(plan(priced));
  assert.equal(result.total,108900);
  const [group] = result.pricingGroups;
  assert.deepEqual([group.count,group.units,group.free,group.billed],[10000,"10000","100","9900"]);
  const reversed = model.calculate(plan(priced.slice().reverse()));
  const costs = p => p.rows.map(r=>[r.id,r.cost,r.billed]);
  assert.deepEqual(costs(reversed).reverse(),costs(result));
  assert.equal(result.rows.reduce((total,r)=>total+r.cost,0),result.total);
});
