"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const files = require("./docs/plan-files.js");
const model = require("./docs/plan-model.js");
const {csv} = require("./docs/plan-import.js");
const {review,apply} = require("./docs/plan-answers.js");

const now = Date.parse("2026-06-10T00:00:00Z");
const draft = {
  id:"local",name:"Local",region:"Global",service:"Azure Local",
  sku:"L1 Standard after trial (30 days)",unit:"physical core-month",
  quantity:null,usage:null,rate:null,source:"missing",included:0
};
const daily = {
  ...draft,sku:"L1 Standard after trial",unit:"physical core-day",
  quantity:4,usage:30,rate:0.4,source:"manual",checkedAt:"2026-06-09T00:00:00Z"
};
const project = rows=>({name:"Consent",budget:null,rows});
const reopen = rows=>files.open(files.save(project(rows)),now).project.rows;
function inventory(rows,patch={}) {
  const {headers,records}=files.inventory(project(rows),true,true);
  for (const record of records) {
    for (const [column,value] of Object.entries(patch)) record[headers.indexOf(column)]=value;
  }
  const [head,...data]=csv(files.csvTable(headers,records));
  return current=>review(current,head.cells,data,now);
}
const accept=(preview,...fields)=>apply(preview,preview.conflicts.flatMap((c,i)=>fields.includes(c.field)?[i]:[]),now);
const amounts=["quantity","usage","rate"];

test("accepted meter changes retain consent separately for each declined blank answer after saving",()=>{
  const preview=inventory([daily]);
  for (let mask=0;mask<8;mask++) {
    const picked=amounts.filter((_,i)=>mask & (1<<i));
    const pending=amounts.filter(k=>!picked.includes(k));
    const first=preview([draft]);
    assert.equal(first.conflicts.length,5);
    const saved=reopen(accept(first,...picked,"sku","unit"));
    assert.equal(model.calculate(project(saved)).total,pending.length?null:4800);
    for (const k of amounts) assert.equal(saved[0][k],picked.includes(k)?daily[k]:null);
    const next=preview(saved);
    assert.deepEqual(next.conflicts.map(c=>c.field),pending);
    assert.equal(next.updates.length,0);
    assert.deepEqual(accept(next),saved);
    const complete=accept(next,...pending);
    assert.deepEqual(complete,[daily]);
    assert.deepEqual(reopen(complete),[daily]);
    assert.deepEqual(preview(complete).unchanged,[daily]);
    // Reusing a preview cannot mutate its original selections.
    assert.deepEqual(accept(first),[draft]);
  }
});

test("a declined zero remains a decision, with combined usage and unrelated updates handled independently",()=>{
  const changed={...daily,unit:draft.unit,usage:0,usageBasis:"combined",rate:0};
  const original={...draft,quantity:3};
  const base=accept(inventory([changed])([original]),"sku");
  assert.equal(base[0].quantity,3);
  const other={...daily,id:"new"};
  const untouched={...draft,id:"other",unit:daily.unit,sku:daily.sku};
  const response=inventory([other,changed,{...daily,id:"other"}])(reopen([...base,untouched]));
  assert.deepEqual(response.updates.map(r=>r.id),["other"]);
  assert.deepEqual(response.additions,[other]);
  assert.deepEqual(response.conflicts.map(c=>c.field),amounts);
  const skipped=accept(response);
  assert.equal(skipped[0].quantity,3);
  assert.equal(skipped[0].usage,null);
  assert.equal(skipped[0].rate,null);
  assert.equal(skipped[1].rate,0.4);
  assert.deepEqual(accept(response,...amounts),[changed,{...daily,id:"other"},other]);
});

test("blank answers and actually missing readings do not add consent to unrelated fields",()=>{
  const onlyMeter={...draft,sku:daily.sku,unit:daily.unit};
  const changed=accept(inventory([onlyMeter])([draft]),"sku","unit");
  assert.deepEqual(changed,[onlyMeter]);
  assert.deepEqual(accept(inventory([daily])(reopen(changed))),[daily]);
  const {confirmRate,confirmUsage,confirmQuantity}=model.validateRow({
    ...daily,confirmRate:true,confirmUsage:true,confirmQuantity:true
  });
  assert.deepEqual([confirmRate,confirmUsage,confirmQuantity],[undefined,undefined,undefined]);
});

test("a blank Rate source still respects manual entry UTC for a supplied manual price",()=>{
  const implicit={"Rate source":""};
  for (const rows of [[],[{...daily,rate:null,source:"missing",checkedAt:undefined}]]) {
    assert.deepEqual(accept(inventory([daily],implicit)(rows)),[daily]);
    const future={...daily,checkedAt:"2026-06-11T00:00:00Z"};
    const result=inventory([future],implicit)(rows);
    assert.ok(result.heldQuotes.has(daily.id));
    const [held]=accept(result);
    assert.equal(held.rate,null);
    assert.equal(held.previousRate.reason,"unverified");
    assert.equal(held.previousRate.checkedAt,future.checkedAt);
    assert.throws(()=>inventory([daily],{...implicit,"Manual entry UTC":"not a date"})(rows),/UTC/);
  }
});
