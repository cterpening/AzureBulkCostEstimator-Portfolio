"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const review = require("./docs/plan-review.js");
const workbook = require("./docs/plan-workbook.js");
const sheet = require("./docs/plan-sheet.js");
const {services} = require("./docs/plan-services.js");
const {guides} = require("./docs/plan-guide.js");
const {csv} = require("./docs/plan-import.js");

const checkedAt = "2026-08-01T00:00:00.000Z";
const now = Date.parse(checkedAt);
const service = "Static Web Apps";
const region = "eastus2";
const gross = "GB of total bandwidth";
const net = "GB of bandwidth overage";
const plan = rows => ({name:"Fictional static sites",budget:null,rows});
const page = Items => ({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"});
const app = {sku:"Standard",unit:"app-month",meter:"Standard App",apiUnit:"1/Month",rate:12};
const edge = {sku:"Enterprise-grade edge",unit:"edge app-month",meter:"Standard Azure Front Door Add-on",
  apiUnit:"1 Hour",rate:0.02};
const bandwidth = {sku:"Standard bandwidth",unit:gross,meter:"Standard Bandwidth Usage",apiUnit:"1 GB",rate:0.1};
const offers = [app,edge,bandwidth];
const draft = (offer,id,usage=1,quantity=1) => ({
  id,name:"Site "+id,service,region,sku:offer.sku,unit:offer.unit,quantity,usage,
  included:0,rate:null,source:"missing",...(offer===bandwidth?{scope:"Subscription A"}:{})
});
function records(offer) {
  const prices = offer===bandwidth ? [[100,offer.rate],[0,0]] : [[0,offer.rate]];
  return prices.map(([tierMinimumUnits,price])=>({
    serviceName:"Azure App Service",productName:service,skuName:"Standard",meterName:offer.meter,
    unitOfMeasure:offer.apiUnit,armRegionName:region,type:"Consumption",tierMinimumUnits,
    isPrimaryMeterRegion:true,currencyCode:"USD",retailPrice:price,unitPrice:price,
    meterId:"11111111-1111-4111-8111-00000000000"+offers.indexOf(offer),effectiveStartDate:checkedAt
  }));
}
function price(rows) {
  const results = retail.makeRequests(rows).meters.map(req=>{
    const offer = offers.find(o=>o.sku===req.sku);
    return retail.select(req,page(records(offer)),checkedAt,now);
  });
  const preview = retail.preview(rows,{kind:retail.resultsKind,results},now);
  assert.deepEqual(preview.failures,[]);
  assert.equal(preview.matched.length,results.length);
  return retail.apply(rows,preview.matched,now);
}

// The writer uses ZIP store mode and inline text. Read the actual Inventory
// worksheet independently of the CSV records before reconciling by ID.
function excel(inputs) {
  const bytes = workbook.inventory(inputs,services,guides,retail);
  const xml = Buffer.from(bytes).toString("utf8");
  assert.match(xml,/<sheet name="Inventory" sheetId="1"/);
  const [sheet] = xml.match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
  return Array.from(sheet.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g),m=>({
    number:Number(m[1]),
    cells:Array.from(m[2].matchAll(/<c [^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g),cell=>
      cell[1]?.replace(/<[^>]*>/g,"").replaceAll("&amp;","&") ?? "")
  })).filter(r=>r.number>=5);
}
function roundTrip(rows) {
  const reopened = files.open(files.save(plan(rows)),now).project;
  assert.deepEqual(reopened.rows,rows);
  const inputs = files.inventory(reopened,true,true);
  inputs.records.reverse();
  for (const [header,...body] of [excel(inputs),csv(files.csvTable(inputs.headers,inputs.records))]) {
    const preview = answers.review(reopened.rows,header.cells,body,now);
    assert.equal(preview.unchanged.length,rows.length);
    assert.deepEqual(preview.conflicts,[]);
    const restored = answers.apply(preview,[],now);
    assert.deepEqual(restored,rows);
    assert.equal(model.calculate(plan(restored)).total,model.calculate(plan(rows)).total);
  }
}

test("the Standard app, managed edge and gross bandwidth match distinct units and regional meters",()=>{
  for (const offer of offers) {
    const input = draft(offer,"test");
    const items = records(offer);
    const quote = retail.read(input,JSON.stringify(page(items)),now);
    assert.equal(quote.rate,offer===app?12:offer===edge?14.6:0);
    if (offer===bandwidth) assert.equal(quote.bands,"100=0.1");
    assert.throws(()=>retail.request({...input,region:"Global"}));
    for (const patch of [
      {unitOfMeasure:offer===app?"1 Hour":"1/Month"},{armRegionName:"westus"},
      {isPrimaryMeterRegion:false},{productName:"Azure App Service"},{skuName:"Free"},
      {meterName:offer===app?edge.meter:app.meter}
    ]) {
      assert.throws(()=>retail.read(input,JSON.stringify(page(items.map(i=>({...i,...patch})))),now));
    }
  }
  const input = draft(bandwidth,"transfer");
  const [paid,free] = records(bandwidth);
  const read = items => retail.read(input,JSON.stringify(page(items)),now);
  for (const items of [[free],[paid],[free,{...paid,tierMinimumUnits:101}],
    [paid,{...free,unitPrice:0.01,retailPrice:0.01}]]) assert.throws(()=>read(items));
  for (const patch of [{scope:""},{included:100}]) {
    assert.throws(()=>retail.read({...input,...patch},JSON.stringify(page([free,paid])),now),/pricing group/);
  }
});

test("a pasted Standard site proposes a regional edge and a separate gross allowance review",()=>{
  let sequence = 0;
  const draft = sheet.prepare("2 Static Web Apps | eastus2 | Standard");
  const selected = new Map([[service,new Set(["Enterprise-grade edge","Bandwidth overage"])]]);
  const {rows} = sheet.build(draft,new Map(),selected,()=>"site-"+(++sequence));
  assert.equal(rows.length,3);
  assert.equal(review.inspect(rows,now).linked,2);
  for (const offer of [edge,bandwidth]) {
    const charge = rows.find(r=>r.unit===offer.unit);
    assert.equal(charge.sku,offer.sku);
    assert.equal(charge.region,region);
    assert.equal(charge.scope,undefined);
    assert.ok([charge.rate,charge.quantity,charge.usage].every(v=>v===null));
    const check = review.inspect(rows,now).items.find(i=>i.link===charge.id);
    assert.equal(review.matches(check,{...charge,region:"westus"}),false);
  }
  const ungrouped = retail.groups(rows);
  assert.equal(ungrouped.ready.length,2);
  assert.equal(ungrouped.unsupported[0].rows[0].unit,gross);
  assert.match(ungrouped.unsupported[0].reason,/pricing group/);
});

test("two Standard sites, half a month of edge and 160 GB of gross traffic survive Excel and CSV edits",()=>{
  const rows = price([draft(app,"apps",1,2),draft(edge,"edge",0.5),
    draft(bandwidth,"site-a",80),draft(bandwidth,"site-b",80)]);
  const linked = review.apply(rows,[
    {id:"apps",label:"Enterprise-grade edge",link:"edge"},
    {id:"apps",label:"Bandwidth overage",links:["site-b","site-a"]},
    {id:"apps",label:"Consumption API executions",reason:"Static content only"}
  ],now);
  assert.equal(review.inspect(linked,now).linked,2);
  const total = model.calculate(plan(linked));
  // Fictional USD. 2 x $12 plus 365 x $0.02 and (160 - 100) x $0.10.
  assert.deepEqual(total.rows.map(r=>r.cost),[2400,730,300,300]);
  assert.equal(total.total,3730);
  assert.equal(total.pricingGroups[0].free,"100");
  assert.equal(total.pricingGroups[0].billed,"60");
  roundTrip(linked);
  const inputs = files.inventory(plan(linked),true,true);
  inputs.records[3][inputs.headers.indexOf("Monthly usage")]=100;
  inputs.records.reverse();
  for (const [header,...body] of [excel(inputs),csv(files.csvTable(inputs.headers,inputs.records))]) {
    const edited = answers.review(linked,header.cells,body,now);
    assert.deepEqual(edited.conflicts.map(c=>[c.id,c.field]),[["site-b","usage"]]);
    const updated = answers.apply(edited,[0],now);
    assert.deepEqual(updated[3],{...linked[3],usage:100});
    assert.equal(model.calculate(plan(updated)).total,3930);
    assert.equal(review.inspect(updated,now).linked,2);
  }
});

test("legacy net bandwidth remains a quote and cannot borrow the 100 GB grant or close a gross check",()=>{
  const old = {...draft(bandwidth,"transfer",60),unit:net};
  delete old.scope;
  assert.throws(()=>retail.request(old));
  assert.deepEqual(retail.alternatives(old),[]);
  assert.throws(()=>retail.read(old,JSON.stringify(page(records(bandwidth))),now));
  const quoted = {...old,source:"manual",quoteRef:"Fictional net overage",rate:0.1};
  assert.equal(model.calculate(plan([quoted])).total,600);
  roundTrip([quoted]);

  const charge = {id:"apps",label:"Bandwidth overage",link:old.id};
  const [owner] = review.apply([draft(app,"apps"),draft(bandwidth,old.id,160)],[charge],now);
  const current = [owner,quoted];
  const check = review.inspect(current,now).items.find(i=>i.label===charge.label);
  assert.equal(check.unit,gross);
  assert.equal(check.state,"open");
  assert.equal(review.matches(check,quoted),false);
  assert.throws(()=>review.apply(current,[charge],now));

  // Selecting a different unit alone never carries a net reading or rate
  // into a fresh gross schedule, even if the spreadsheet repeats the digits.
  const inputs = files.inventory(plan([quoted]),true,true);
  inputs.records[0][inputs.headers.indexOf("Billing unit")]=gross;
  const [header,...body] = excel(inputs);
  const changes = answers.review([quoted],header.cells,body,now);
  const unit = changes.conflicts.findIndex(c=>c.field==="unit");
  assert.ok(unit>=0);
  const [converted] = answers.apply(changes,[unit],now);
  assert.equal(converted.unit,gross);
  assert.equal(converted.usage,null);
  assert.equal(converted.rate,null);
  assert.equal(converted.previousRate.quoteRef,quoted.quoteRef);
});

test("10,000 Static Web Apps sources use one 100 GB bandwidth grant in one subscription",()=>{
  const rows = Array.from({length:10000},(_,i)=>draft(bandwidth,"site-"+i,0.012));
  assert.equal(retail.makeRequests(rows).meters.length,1);
  const priced = price(rows);
  const total = model.calculate(plan(priced));
  assert.equal(total.total,200);
  assert.deepEqual(total.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["120","100","20"]]);
  assert.equal(total.rows.reduce((n,r)=>n+r.cost,0),200);
  assert.equal(model.calculate(plan(priced.reverse())).total,200);
});
