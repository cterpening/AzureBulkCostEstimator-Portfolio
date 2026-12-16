"use strict";

// Fictional offers generated in memory. No live queries or rate fixtures.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const {profiles} = require("./docs/plan-services.js");
const components = require("./docs/plan-components.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const rules = require("./docs/retail-intelligence.js");
const retail = require("./docs/plan-retail.js");
const at = Date.parse("2026-12-01T00:00:00Z");
const project = rows => ({name:"Synthetic AI",budget:null,rows});
const total = rows => model.calculate(project(rows)).total;
const byService = service => rules.filter(r=>r.service === service);
const byMeter = (service, meter) => byService(service).find(r=>r.meter === meter);
const byUnit = (service, unit) => byService(service).find(r=>r.unit === unit);
const region = r => r.global ? "Global" : "eastus";
function draft(r, usage = 1) {
  const id = "charge-" + rules.indexOf(r);
  return {id, name:id, service:r.service, sku:r.sku, unit:r.unit, region:region(r),
    quantity:1, usage, included:0, rate:null, source:"missing", ...(r.thresholds ? {scope:"monthly-"+id} : {})};
}
function offers(r, price = 0.032) {
  return [0, ...r.thresholds || []].map((tierMinimumUnits, i) => ({
    serviceName:r.apiService, productName:r.product, skuName:r.apiSku, meterName:r.meter,
    ...(r.productId ? {productId:r.productId} : {}),
    unitOfMeasure:r.apiUnit, meterId:"12345678-aaaa-4567-9abc-" + String(rules.indexOf(r)).padStart(12,"0"),
    effectiveStartDate:"2026-01-01T00:00:00Z", armRegionName:region(r), type:"Consumption",
    currencyCode:"USD", isPrimaryMeterRegion:true, retailPrice:price/2**i, unitPrice:price/2**i, tierMinimumUnits
  }));
}
function read(row, Items) {
  const data = {Items, Count:Items.length, CustomerEntityType:"Retail", CustomerEntityId:"Default",
    BillingCurrency:"USD", NextPageLink:null};
  return retail.read(row, JSON.stringify(data), at);
}
function priced(rule, usage, price) {
  const row = draft(rule, usage);
  return {...row,...read(row, offers(rule,price))};
}

test("AI selectors are price-free, immutable, registered and confined to supported guide units", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync("docs/retail-intelligence.js","utf8"),browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.RetailIntelligence)),rules);
  assert.ok(Object.isFrozen(rules));
  const selectors = new Set();
  for (const rule of rules) {
    assert.ok(Object.isFrozen(rule));
    const fields = ["service","sku","unit","apiService","product","apiSku","meter","apiUnit"];
    for (const key of fields) assert.ok(rule[key] && rule[key] === rule[key].trim());
    if (rule.global) fields.push("global");
    if (rule.multiplier) fields.push("multiplier");
    if (rule.service==="AI Content Understanding" && rule.apiService==="Foundry Models" && rule.unit!=="million embedding tokens") {
      fields.push("blockedRegions","productId","usageNote");
      assert.ok(Object.isFrozen(rule.blockedRegions));
    }
    if (rule.service==="AI Language") {
      fields.push("productId","usageNote");
      assert.equal(rule.productId,"DZH318Z0BQL9");
      if (rule.thresholds) fields.push("sharedVolume");
      if (rule.sku.startsWith("Standard pooled")) fields.push("pooled");
    }
    if (rule.thresholds) {
      assert.ok(Object.isFrozen(rule.thresholds));
      fields.push("thresholds");
    }
    assert.deepEqual(Object.keys(rule).sort(),fields.sort());
    const {service,sku,unit} = rule;
    assert.ok(retail.options(service).includes(rule));
    assert.ok(unit === profiles[service].unit || components[service]?.some(c=>!c.service && c.unit === unit), unit);
    selectors.add(JSON.stringify([service,sku,unit]));
  }
  assert.equal(selectors.size,rules.length);
});

test("each primary AI offer keeps its exact region, pack, SKU, tiers and evidence on reopening", () => {
  const rows = rules.map(r=>{
    const items = offers(r);
    const row = draft(r);
    const quote = read(row,items);
    assert.equal(quote.source,"lookup");
    assert.equal(quote.rate,0.032 * (r.multiplier || 1));
    assert.equal(quote.matchedMeter,items[0].meterId);
    assert.throws(()=>retail.request({...row,region:r.global ? "eastus" : "Global"}));
    assert.throws(()=>read(row,[...items,items[0]]));
    for (const mismatch of [{skuName:r.apiSku+" Other"},{productName:r.product+" Other"},
      {meterName:r.meter+" Other"},{unitOfMeasure:"unknown"},{isPrimaryMeterRegion:false}]) {
      assert.throws(()=>read(row,[{...items[0],...mismatch},...items.slice(1)]),r.meter);
    }
    if (r.thresholds) {
      assert.throws(()=>read({...row,scope:""},items));
      assert.throws(()=>read({...row,included:1},items));
      assert.throws(()=>read(row,items.slice(0,-1)));
      assert.throws(()=>read(row,[items[0],{...items[1],tierMinimumUnits:1},...items.slice(2)]));
    }
    return {...row,...quote};
  });
  const reopened = files.open(files.save(project(rows)),at).project.rows;
  assert.deepEqual(reopened,rows);
  assert.equal(total(reopened),total(rows));
});

test("each standard OpenAI deployment pins all three roles to one exact model and version", () => {
  const ai = byService("OpenAI");
  const meters = new Set(ai.map(r=>[r.product,r.apiSku,r.meter].join("|")));
  assert.equal(meters.size,ai.length);
  const keys = new Set(ai.map(r=>r.sku));
  assert.ok(keys.has("gpt-5.4-mini 2026-03-17 Global Standard"));
  assert.ok(keys.has("gpt-4.1-mini 2025-04-14 Regional Standard"));
  assert.ok(keys.has("gpt-5.5 2026-04-24 Data Zone Standard (long context)"));
  for (const sku of keys) {
    assert.match(sku,/^gpt-[\w.-]+ \d{4}-\d{2}-\d{2} (Global|Data Zone|Regional) Standard/);
    const triplet = ai.filter(r=>r.sku === sku);
    assert.deepEqual(triplet.map(r=>r.unit),
      ["million uncached input tokens", "million cached input tokens", "million output tokens"]);
    const [input,cached,output] = triplet;
    assert.match(cached.apiSku,/cached|cchd|cd inp/i);
    assert.doesNotMatch(input.apiSku,/cached|cchd|cd inp/i);
    assert.match(output.apiSku,/Outp|opt/i);
    for (const r of triplet) {
      assert.equal(r.global,undefined);
      assert.equal(r.apiService,"Foundry Models");
      assert.doesNotMatch(r.apiSku,/Batch|\bpp\b|\bft\b|audio|promo/i);
      assert.equal(r.apiUnit,sku.startsWith("gpt-4") ? "1K" : "1M");
      assert.equal(r.multiplier,r.apiUnit === "1K" ? 1000 : undefined);
      assert.throws(()=>read(draft(r),offers(triplet[(triplet.indexOf(r)+1)%3])));
    }
  }
  const {sku,unit} = profiles.OpenAI;
  assert.throws(()=>retail.request({service:"OpenAI",sku,unit,region:"eastus"}));
});

test("subtract cache hits once and scale only the thousand-token model packs", () => {
  for (const [sku,pack] of [["gpt-4.1 2025-04-14 Global Standard",1000],["gpt-5.4-mini 2026-03-17 Global Standard",1]]) {
    const [input,cached,output] = byService("OpenAI").filter(r=>r.sku === sku);
    const prompt = 8500000, hits = 2500000, completion = 1250000;
    const rows = [priced(input,(prompt-hits)/1e6,2/pack),priced(cached,hits/1e6,0.4/pack),
      priced(output,completion/1e6,8/pack)];
    assert.equal(total(rows),2300);
  }
  const ai = byService("OpenAI");
  const short = ai.find(r=>r.sku==="gpt-5.5 2026-04-24 Global Standard (short context)");
  const long = ai.find(r=>r.sku==="gpt-5.5 2026-04-24 Global Standard (long context)");
  assert.throws(()=>read(draft(short),offers(long)));
});

test("Speech bills enhanced real-time features individually, separate from batched or synthesized audio", () => {
  const speech = byService("AI Speech");
  const main = speech.find(r=>r.sku===profiles["AI Speech"].sku);
  const addons = speech.filter(r=>r.meter==="S1 Speech to Text Enhanced Feature Audio");
  assert.deepEqual(addons.map(r=>r.unit),["diarization audio hour","language ID audio hour","prosody audio hour"]);
  const batch = byMeter("AI Speech","S1 Speech to Text Batch");
  assert.match(batch.sku,/3\.2/);
  assert.throws(()=>read(draft(main),offers(batch)));
  assert.equal(total([priced(main,1.5,2),priced(addons[0],1.5,0.2),priced(addons[1],0.5,0.2),
    priced(byMeter("AI Speech","S1 Neural Text To Speech Characters"),0.1,3)]),370);
});

test("standard text checks count records per call and translator image units per image", () => {
  const safety = byService("AI Content Safety");
  const paid = safety.filter(r=>r.meter==="Standard Text Records");
  assert.equal(paid.length,4);
  assert.equal(new Set(paid.map(r=>r.unit)).size,4);
  const records = [1001,7500].reduce((n,size)=>n+Math.ceil(size/1000),0);
  assert.equal(total([priced(paid[0],records/1000,20),priced(paid[1],0.002,20)]),24);
  const imageUnits = [1001,100,0].reduce((n,size)=>n+Math.max(1,Math.ceil(size/500)),0);
  const images = byUnit("AI Translator","1K translated image units");
  assert.deepEqual([images.meter,images.apiUnit],["S1 Image Images","1K"]);
  assert.equal(total([priced(images,imageUnits/1000,60)]),30);
  assert.throws(()=>read(draft(images),offers(byUnit("AI Translator","million document characters"))));
});

test("volume bands pool Language records but keep Vision groups and Read jobs independent", () => {
  const lang = byUnit("AI Language","1K text records");
  assert.deepEqual(lang.thresholds,[500,2500,10000]);
  assert.equal(byService("AI Language").filter(r=>r.meter==="Standard Text Records").length,6);
  const sentiment = priced(lang,400,2);
  const entities = {...priced(lang,250,2),id:"entity-records"};
  assert.equal(total([sentiment,entities]),115000);
  const group1 = byUnit("AI Vision","1K transactions");
  const group2 = byUnit("AI Vision","1K Group 2 transactions");
  assert.deepEqual(group1.thresholds,[1000,10000,100000]);
  assert.deepEqual(group2.thresholds,[1000]);
  assert.equal(total([priced(group1,1200,2),priced(group2,200,2)]),260000);
  const read = byMeter("AI Document Intelligence","S0 Read Pages");
  const batch = byMeter("AI Document Intelligence","S0 Batch Read Pages");
  assert.equal(total([priced(read,1200,2),priced(batch,1200,1)]),330000);
});

test("page, context and embedding charges cannot substitute for one another", () => {
  const content = byService("AI Content Understanding");
  const extraction = content.find(r=>r.sku==="Basic document extraction");
  const context = content.find(r=>r.sku==="Standard contextualization");
  const embedding = content.find(r=>r.unit==="million embedding tokens");
  assert.equal(context.multiplier,1000);
  assert.equal(embedding.multiplier,1000);
  assert.throws(()=>read(draft(context),offers(embedding)));
  // Three thousand pages, one thousand context tokens per page, plus
  // two hundred thousand separately measured example embedding tokens.
  assert.equal(total([priced(extraction,3,4),priced(context,3,0.001),priced(embedding,0.2,0.003)]),1560);
});
