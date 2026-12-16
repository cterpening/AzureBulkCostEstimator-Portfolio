"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const sheet = require("./docs/plan-sheet.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const review = require("./docs/plan-review.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const inputs = retail.options("OpenAI").filter(r=>r.unit==="million uncached input tokens");
const selected = new Map([["OpenAI",new Set(["Output tokens","Cached input tokens"])]]);
function paste(skus) {
  let i=0;
  return sheet.build(sheet.prepare(skus.map(sku=>"1 OpenAI | eastus | "+sku).join("\n")),new Map(),
    selected,()=>"row-"+(++i)).rows;
}

test("each OpenAI model carries its token roles into linked rows and a reversed editable return",()=>{
  const rows = paste(inputs.map(r=>r.sku));
  assert.equal(rows.length,3*inputs.length);
  assert.equal(review.inspect(rows).linked,2*inputs.length);
  assert.equal(retail.makeRequests(rows).meters.length,rows.length);
  for (const [i,row] of rows.entries()) {
    assert.equal(row.sku,inputs[Math.floor(i/3)].sku);
    assert.equal(row.region,"eastus");
    assert.equal(row.rate,null);
    assert.equal(row.usage,null);
    if (i%3) assert.equal(row.quantity,null);
  }
  const plan = {name:"Tokens",rows,budget:null};
  const {headers,records} = files.inventory(plan,false);
  const [header,...body] = csv(files.csvTable(headers,records.reverse()));
  const returned = answers.review(rows,header.cells,body);
  assert.equal(returned.unchanged.length,rows.length);
  assert.equal(review.inspect(answers.apply(returned,[])).linked,inputs.length*2);
});

test("linked charges cannot silently switch the model, context class or deployment region",()=>{
  const [input,output,cached] = paste([inputs[0].sku]);
  const link = {id:input.id,label:"Output tokens",link:output.id};
  for (const patch of [{region:"westus"},{sku:inputs[1].sku},{sku:"unverified"},{unit:cached.unit}]) {
    const changed = [input,{...output,...patch},cached];
    assert.equal(review.inspect(changed).open,1);
    assert.throws(()=>review.apply(changed,[link]),/matching token/);
  }
  const parent = model.validateRow({...input,checks:undefined,quantity:1,usage:3,rate:1,source:"manual"});
  const [,child] = review.apply([parent],[{id:parent.id,label:"Output tokens",add:"out"}]);
  assert.equal(child.sku,parent.sku);
  assert.equal(child.rate,null);
  assert.equal(child.usage,null);
  assert.equal(child.source,"missing");
});

test("API Management and Event Grid capacity checks stay off Consumption and Basic rows",()=>{
  let id=0;
  const selected = new Map(Object.entries(review.capacityGuides).map(([service,guide])=>
    [service,new Set(guide.extras.map(c=>c.label))]));
  const gateway=retail.options("API Management").find(r=>r.unit==="gateway unit-hour" && r.apiSku==="Basic v2");
  const text = [
    "1 API Management | eastus | Consumption",
    "2 API Management | eastus | "+gateway.sku+" | gateway unit-hour",
    "1 Event Grid | Global | Basic",
    "3 Event Grid | eastus | Standard namespace | throughput unit-hour"
  ].join("\n");
  const draft=sheet.build(sheet.prepare(text),new Map(),selected,()=>"id-"+(++id));
  const {rows} = draft;
  assert.equal(rows.length,8);
  assert.deepEqual(rows.map(r=>r.unit),[
    "10K API operations","gateway unit-hour","10K gateway operations","additional gateway unit-hour",
    "million operations","throughput unit-hour","million event operations","million MQTT operations"
  ]);
  assert.equal(review.inspect(rows).linked,4);
  assert.equal(review.choices(rows[0]).length+review.choices(rows[4]).length,0);
  assert.ok(rows[2].sku.startsWith("Basic v2"));
  assert.equal(rows[3].sku,"Basic v2 additional units");
  assert.equal(retail.groups([rows[2],rows[6],rows[7]]).ready.length,0);
  const operations = [rows[2],rows[6],rows[7]].map(r=>({...r,scope:"monthly "+r.id}));
  assert.equal(retail.makeRequests(operations).meters.length,3);
  const mistake=retail.options("API Management").find(r=>r.unit===rows[2].unit && r.apiSku==="Standard v2");
  assert.equal(review.matches({service:rows[2].service,unit:rows[2].unit,row:rows[1]},{...rows[2],sku:mistake.sku}),false);
  const revised=rows.map(r=>r===rows[1]?{...r,unit:"10K API operations"}:r);
  // Two retired links plus the two usage rows that lost first-unit evidence.
  assert.equal(review.inspect(revised).open,4);
  assert.equal(review.inspect(revised).linked,2);
});
