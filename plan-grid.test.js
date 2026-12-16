"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Draft } = require("./docs/plan-grid.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const now = Date.parse("2026-04-01T01:00:00Z");

const line=(id,extra={})=>({
  id,name:"Fictional "+id,service:"Custom meter",sku:"Basic",region:"eastus",unit:"GB",
  quantity:1,usage:null,included:0,source:"missing",rate:null,...extra
});
const plan=rows=>({name:"Grid example",budget:null,rows});
const editor=(rows,matched=rows)=>new Draft(plan(rows),matched);

test("rectangular paste preserves blank rows and empty cells without shifting filtered or sorted IDs",()=>{
  const rows=["one","hidden","two","three","four"].map(id=>line(id));
  const before=structuredClone(rows);
  const draft=editor(rows,[rows[3],rows[2],rows[0],rows[4]]);
  assert.equal(draft.paste(0,"quantity",'3\t2\t.25\r\n\r\n\t6\t0\r\n1\t8\t0.05\tcombined\r\n'),9);
  draft.paste(0,"sku",'"Tier, ""North"""');
  const result=draft.preview(now);
  assert.deepEqual(rows,before);
  assert.deepEqual(result.rows.map(r=>r.id),rows.map(r=>r.id));
  assert.deepEqual(result.rows.map(r=>r.usage),[6,null,null,2,8]);
  assert.deepEqual(result.rows.map(r=>r.rate),[0,null,null,.25,.05]);
  assert.equal(result.rows[3].sku,'Tier, "North"');
  assert.equal(result.rows[4].usageBasis,"combined");
  assert.equal(result.after.known,190);
  assert.equal(result.after.total,null);
  assert.equal(result.rates,3);
  draft.undo();
  assert.equal(draft.cell(0,"sku"),"Basic");
  draft.undo();
  assert.throws(()=>draft.preview(now),/at least one/);
  assert.deepEqual(rows,before);
});

test("no partial updates on out-of-range or malformed spreadsheet input",()=>{
  const draft=editor([line("a"),line("b")]);
  draft.paste(0,"usage","10");
  for (const [key,txt,problem] of [
    ["usage","3\n4\n5",/last filtered row/],
    ["sku","Test\t22",/last editable column/],
    ["usage","3\n=1+1",/Row 2.*formula/],
    ["usage","3\n0.1234567",/Row 2.*number/],
    ["quantity","1\n0",/Row 2.*Quantity/],
    ["rate","2\n1e-6",/Row 2.*USD/],
    ["usageBasis","each\ntotal",/Row 2.*basis/],
    ["month","2026-01\n2026-13",/Row 2.*YYYY-MM/],
    ["sku","Open\n\"No ending",/Invalid spreadsheet/],
    ["subscription",'safe\n"two\nlines"',/last filtered row/]
  ]) {
    assert.throws(()=>draft.paste(0,key,txt),problem);
    assert.equal(draft.edits.size,1);
    assert.equal(draft.cell(0,"usage"),"10");
    assert.equal(draft.cell(1,"usage"),"");
  }
  draft.stage([[0,"quantity","1.2"]],true);
  assert.throws(()=>draft.preview(now),/Row 1.*whole number/);
  draft.undo();
  assert.equal(draft.preview(now).rows[0].usage,10);
});

test("fill down uses a bounded range, skips nonblank zeroes, and validates units and basis atomically",()=>{
  const rows=[line("a",{usage:12}),line("b"),line("c",{usage:0}),line("d"),line("e",{unit:"hour"})];
  const draft=editor(rows);
  assert.equal(draft.fill(0,"usage",3,true),1);
  assert.equal(draft.cell(1,"usage"),"12");
  assert.equal(draft.cell(2,"usage"),"0");
  assert.throws(()=>draft.fill(0,"usage",5,false),/Row 5.*units differ/);
  assert.equal(draft.cell(3,"usage"),"");
  assert.throws(()=>draft.fill(0,"usage",6,true),/last row/);
  draft.paste(2,"usageBasis","combined");
  assert.throws(()=>draft.fill(0,"usage",4,false),/Row 3.*bases differ/);
  draft.undo();
  assert.equal(draft.fill(0,"usage",4,false),2);
  assert.deepEqual(draft.preview(now).rows.map(r=>r.usage),[12,12,12,12,null]);
  draft.undo();
  assert.equal(draft.cell(2,"usage"),"0");
});

test("moving subscription holds a negotiated rate, retains a current lookup and keeps month changes price-neutral",()=>{
  const checkedAt="2026-04-01T00:00:00Z";
  const manual={usage:2,rate:0.27,source:"manual",checkedAt,quoteRef:"Fictional A",quoteUntil:"2026-04-30T00:00:00Z"};
  const lookup={usage:2,rate:0.23,source:"lookup",checkedAt,matchedMeter:"11111111-1111-4111-8111-000000000001"};
  const rows=[line("a",manual),line("b",lookup),line("c",manual),line("d",lookup)];
  const draft=editor(rows);
  draft.paste(0,"subscription","Team\t2026-05\nTeam\t2026-05\n\t2026-06\n\t2026-06");
  const result=draft.preview(now);
  assert.equal(result.held,1);
  assert.deepEqual(result.rows[0],{...model.holdPrice(rows[0],"meter"),month:"2026-05",subscription:"Team"});
  assert.deepEqual(result.rows[1],{...rows[1],month:"2026-05",subscription:"Team"});
  assert.deepEqual(result.rows[2],{...rows[2],month:"2026-06"});
  assert.deepEqual(result.rows[3],{...rows[3],month:"2026-06"});
  assert.equal(result.after.total,null);
  assert.throws(()=>draft.paste(0,"rate","0.11"),/protected/);
  assert.throws(()=>draft.paste(1,"rate","0.11"),/protected/);
  draft.paste(3,"region","West Europe");
  const moved=draft.preview(now).rows[3];
  assert.equal(moved.region,"westeurope");
  assert.equal(moved.previousRate.matchedMeter,lookup.matchedMeter);
  assert.equal(moved.rate,null);
  assert.throws(()=>draft.preview(now+86400000),/expired/);
});

test("repeated readings include hidden companion rows, using the complete pricing group during preview",()=>{
  const grant={quantity:1,usage:4,rate:0,source:"manual",scope:"Fictional grant",bands:"5=1"};
  const rows=[line("hidden",{...grant,parentService:"Monitor"}),line("visible",{...grant,usage:1})];
  const draft=editor(rows,[rows[1]]);
  draft.paste(0,"usage","4");
  const preview=draft.preview(now);
  assert.equal(preview.repeated,2);
  assert.equal(preview.after.known,300);
  assert.equal(preview.outside,1);
  assert.deepEqual(preview.rows[0],rows[0]);
  draft.paste(0,"region","westus");
  assert.throws(()=>draft.preview(now),/split pricing group/);
  draft.undo();
  draft.paste(0,"month","2026-05");
  const split=draft.preview(now);
  assert.equal(split.after.known,0);
  assert.equal(split.after.total,null);
  assert.equal(split.repeated,0);
});

test("a changed offer never reuses the prior price or loses evidence",()=>{
  const rows=[line("a",{source:"manual",rate:0.35,usage:10,origin:"List line 4"}),line("b",{sku:"Other"})];
  const draft=editor(rows);
  assert.throws(()=>draft.fill(0,"rate",2,false),/same service/);
  draft.paste(0,"sku","New");
  draft.paste(0,"rate","0.4");
  assert.throws(()=>draft.preview(now),/replacement price/);
  draft.undo();
  const result=draft.preview(now);
  assert.equal(result.held,1);
  assert.equal(result.rows[0].rate,null);
  assert.equal(result.rows[0].previousRate.rate,0.35);
  assert.equal(result.rows[0].origin,"List line 4");
  const grouped=editor([line("a",{scope:"Overall"})]);
  grouped.paste(0,"included","1");
  assert.throws(()=>grouped.preview(now),/included units/);
});

test("10,000 sorted edits, rate provenance, exact row costs and IDs survive a saved plan",()=>{
  const rows=Array.from({length:10000},(_,i)=>line("id-"+i));
  const draft=editor(rows,rows.slice().reverse());
  const input=rows.map((_,i)=>(i%5+1)+"\t"+(i%3+1)+"\t0.01").join("\n");
  assert.equal(draft.paste(0,"quantity",input),30000);
  draft.paste(0,"subscription","Development\t2026-05");
  assert.equal(draft.fill(0,"subscription",10000,true),9999);
  assert.equal(draft.fill(0,"month",10000,true),9999);
  const result=draft.preview(now);
  assert.equal(result.changes.length,10000);
  assert.equal(result.rates,10000);
  let expected=0;
  const restored=files.open(files.save(plan(result.rows)),now).project;
  for (const [i,row] of restored.rows.entries()) {
    const n=9999-i;
    expected+=(n%5+1)*(n%3+1);
    assert.equal(row.id,"id-"+i);
    assert.equal(row.quantity,n%5+1);
    assert.equal(row.usage,n%3+1);
    assert.equal(row.rate,0.01);
    assert.equal(row.source,"manual");
    assert.equal(row.checkedAt,new Date(now).toISOString());
    assert.equal(row.month,"2026-05");
    assert.equal(row.subscription,"Development");
  }
  assert.equal(result.after.known,expected);
  assert.equal(result.after.total,expected);
  assert.equal(result.after.annual,null);
});
