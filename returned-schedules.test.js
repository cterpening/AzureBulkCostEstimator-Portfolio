"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const workbook = require("./docs/plan-workbook.js");
const retail = require("./docs/plan-retail.js");
const {services} = require("./docs/plan-services.js");
const {guides} = require("./docs/plan-guide.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const now = Date.parse("2026-08-01T12:00:00Z"), day = 86400000;
const iso = time => new Date(time).toISOString();
const plan = rows => ({name:"Synthetic grouped quote",budget:null,rows});
const quote = Object.freeze({id:"one",name:"Example",service:"Static Web Apps",sku:"Standard bandwidth",
  region:"eastus2",unit:"GB of total bandwidth",quantity:1,usage:250,included:0,scope:"Alpha",
  source:"manual",rate:0,bands:"100=0.1",quoteRef:"August A",quoteUntil:iso(now+day),checkedAt:iso(now)});
const meter = "11111111-1111-4111-8111-000000000001";
const blank = {"Additional tiers":"","Quote reference":"","Quote expires UTC":"","Manual entry UTC":""};
const all = (result,time=now) => answers.apply(result,result.conflicts.keys(),time);
const charge = rows => model.calculate(plan(rows)).total;

// Read the actual Inventory worksheet. Its inline cell values include the
// left margin column, unlike the CSV returned by the same editor.
function excel(inputs) {
  const bytes = workbook.inventory(inputs,services,guides,retail);
  const [sheet] = Buffer.from(bytes).toString("utf8").match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
  return Array.from(sheet.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g),m=>({
    number:Number(m[1]),
    cells:Array.from(m[2].matchAll(/<c [^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g),cell=>
      cell[1]?.replace(/<[^>]*>/g,"").replaceAll("&amp;","&") ?? "")
  })).filter(r=>r.number>=5);
}

function preview(current,exported,edits,{time=now,remove=false,xlsx=false}={}) {
  const inputs = files.inventory(plan([exported]),true,true);
  const {headers,records} = inputs;
  for (const [heading,value] of Object.entries(edits)) {
    const index = headers.indexOf(heading);
    assert.ok(index>=0,heading);
    if (remove && value==="") {
      headers.splice(index,1);
      records[0].splice(index,1);
    } else records[0][index] = value;
  }
  const [header,...body] = xlsx ? excel(inputs) : csv(files.csvTable(headers,records));
  return answers.review([current],header.cells,body,time);
}

test("renaming a pricing group with blank or omitted cells retains the complete quote and still needs consent",()=>{
  for (const format of [{},{remove:true},{xlsx:true}]) {
    const result = preview(quote,quote,{...blank,"Pricing group":"Beta"},format);
    assert.equal(result.heldSchedules.size,0);
    const rate = result.conflicts.findIndex(c=>c.field==="rate");
    const scope = result.conflicts.findIndex(c=>c.field==="scope");
    assert.equal(result.conflicts[rate].afterBands,quote.bands);
    assert.deepEqual(answers.apply(result,[],now),[quote]);
    assert.throws(()=>answers.apply(result,[rate],now),/Pricing group/);
    const [held] = answers.apply(result,[scope],now);
    assert.equal(held.scope,"Beta");
    assert.equal(held.previousRate.bands,quote.bands);
    assert.equal(held.previousRate.quoteRef,quote.quoteRef);
    assert.equal(charge([held]),null);
    const updated = all(result);
    assert.deepEqual(updated,[{...quote,scope:"Beta"}]);
    assert.equal(charge(updated),1500);
    const restored = files.open(files.save(plan(updated)),now).project.rows;
    assert.deepEqual(restored,updated);
    const again = preview(held,quote,{...blank,"Pricing group":"Beta"},format);
    assert.deepEqual(all(again),[held]);
    assert.deepEqual(all(preview(held,quote,{"Pricing group":"Beta"})),updated);
  }
});

test("a scoped quote that expires between preview and acceptance keeps the tiers available for renewal",()=>{
  const deadline = now+day;
  const result = preview(quote,quote,{...blank,"Pricing group":"Beta"});
  const [held] = all(result,deadline);
  assert.equal(held.previousRate.reason,"expired");
  assert.equal(held.previousRate.bands,quote.bands);
  assert.equal(held.previousRate.quoteUntil,quote.quoteUntil);
  assert.equal(held.previousRate.checkedAt,quote.checkedAt);
  assert.equal(charge([held]),null);
  const again = preview(held,quote,{...blank,"Pricing group":"Gamma"},{time:deadline});
  assert.ok(again.heldQuotes.has(quote.id));
  const [moved] = all(again,deadline);
  assert.equal(moved.previousRate.reason,"expired");
  assert.equal(charge([moved]),null);
  const renewed = preview(moved,quote,{...blank,"Pricing group":"Delta","Quote expires UTC":iso(deadline+day)},
    {time:deadline});
  const [accepted] = all(renewed,deadline);
  assert.equal(accepted.scope,"Delta");
  assert.equal(accepted.checkedAt,undefined);
  assert.equal(accepted.quoteUntil,iso(deadline+day));
  assert.equal(accepted.quoteRef,quote.quoteRef);
  assert.equal(charge([accepted]),1500);
});

test("accepting every offer change cannot turn a repeated first rate or zero into a standalone quote",()=>{
  for (const edits of [{SKU:"Other"},{Service:"Custom"},{Region:"westus"},{"Billing unit":"GiB"},
    {"Retail meter ID":meter},{SKU:"Other","Pricing group":"Beta"}]) {
    for (const [initial,returned] of [[0,0],[0.2,0.2],[0.2,0]]) {
      const before = {...quote,rate:initial};
      const changed = {...blank,...edits,"USD per unit":returned};
      const result = preview(before,before,changed);
      assert.deepEqual([...result.heldSchedules],[quote.id]);
      assert.ok(result.conflicts.every(c=>c.field!=="rate"));
      const [held] = all(result);
      // A previously blank identifier fills automatically and invalidates
      // the price. Populated offer fields still require a conflict choice.
      assert.deepEqual(answers.apply(result,[],now),[edits["Retail meter ID"]?held:before]);
      assert.equal(held.rate,null);
      assert.equal(held.previousRate.reason,"meter");
      assert.equal(held.previousRate.rate,initial);
      assert.equal(held.previousRate.bands,before.bands);
      assert.equal(held.previousRate.quoteRef,before.quoteRef);
      assert.equal(held.previousRate.quoteUntil,before.quoteUntil);
      assert.equal(held.previousRate.checkedAt,before.checkedAt);
      assert.equal(charge([held]),null);
      const [reopened] = files.open(files.save(plan([held])),now).project.rows;
      const repeat = preview(reopened,before,changed);
      assert.ok(repeat.heldSchedules.has(before.id));
      assert.deepEqual(all(repeat),[held]);
      const explicit = preview(reopened,before,{...changed,"Additional tiers":"125=0.4","Quote reference":"Revision B"});
      assert.equal(explicit.heldSchedules.size,0);
      assert.deepEqual(answers.apply(explicit,[],now),[held]);
      const [accepted] = all(explicit);
      assert.equal(accepted.bands,"125=0.4");
      assert.equal(accepted.quoteRef,"Revision B");
      assert.equal(accepted.rate,returned);
      assert.equal(charge([accepted]),5000+Math.round(returned*12500));
    }
  }
});

test("a changed meter stays on hold even when the original tiered quote had already expired",()=>{
  const time = now+day;
  for (const sku of [quote.sku,""]) {
    const before = {...quote,sku};
    const [expired] = model.reviewPrices(plan([before]),time).rows;
    assert.equal(expired.previousRate.reason,"expired");
    for (const edits of [{...blank,SKU:"New"},{...blank,SKU:"New","USD per unit":""}]) {
      const [moved] = all(preview(expired,before,edits,{time}),time);
      assert.equal(moved.sku,"New");
      assert.equal(moved.previousRate.reason,"meter");
      assert.equal(moved.previousRate.bands,quote.bands);
      const again = preview(moved,before,{...blank,SKU:"New","Quote expires UTC":iso(time+day)},{time});
      assert.ok(again.heldSchedules.has(quote.id));
      assert.deepEqual(all(again,time),[moved]);
    }
  }
});

test("a missing schedule cannot relabel a retail grant as a free manual price",()=>{
  const {quoteRef,quoteUntil,...basis} = quote;
  const priced = {...basis,source:"lookup",matchedMeter:meter};
  const result = preview(priced,quote,{...blank,SKU:"New"});
  assert.ok(result.heldSchedules.has(priced.id));
  const [held] = all(result);
  assert.equal(held.previousRate.matchedMeter,meter);
  assert.equal(held.previousRate.bands,priced.bands);
  assert.equal(charge([held]),null);
  const verified = preview(held,quote,{...blank,SKU:"New","USD per unit":0.2,"Quote reference":"Flat offer"});
  assert.equal(verified.heldSchedules.size,0);
  const [manual] = all(verified);
  assert.equal(manual.source,"manual");
  assert.equal(manual.bands,undefined);
  assert.equal(manual.quoteRef,"Flat offer");
  assert.equal(charge([manual]),5000);
});

test("a held starting price does not suppress other inventory answers",()=>{
  const other = {...quote,id:"two",scope:"Second",usage:null};
  const {headers,records} = files.inventory(plan([quote,other]),true,true);
  records[0][headers.indexOf("SKU")] = "Other";
  records[0][headers.indexOf("Additional tiers")] = "";
  records[1][headers.indexOf("Monthly usage")] = 200;
  const [head,...body] = csv(files.csvTable(headers,records.reverse()));
  const result = answers.review([quote,other],head.cells,body,now);
  assert.deepEqual([...result.heldSchedules],["one"]);
  const rows = all(result);
  assert.deepEqual(rows.map(r=>r.id),["one","two"]);
  const partial = model.calculate(plan(rows));
  assert.equal(partial.total,null);
  assert.equal(partial.known,1000);
  assert.equal(partial.missing,1);
});
