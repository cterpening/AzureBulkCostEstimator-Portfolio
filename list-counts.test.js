"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const sheet = require("./docs/plan-sheet.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const model = require("./docs/plan-model.js");
const {csv} = require("./docs/plan-import.js");

let sequence = 0;
function build(draft,choices,region="",selected=new Map()) {
  return sheet.build(draft,choices,selected,()=>"row-"+(++sequence),region);
}

test("each count-check guide holds a positive input until explicitly confirmed",()=>{
  const checks=globalThis.PlanCountChecks;
  const names=Object.keys(checks);
  assert.ok(names.length>=59);
  const draft=sheet.prepare(names.map((name,i)=>(i+1)+" "+name).join("\n"));
  const choices=new Map();
  const before=build(draft,choices);
  for (const [i,name] of names.entries()) {
    const held=sheet.resolve(draft,i);
    assert.equal(held.check,checks[name],name);
    assert.equal(held.inputCount,i+1,name);
    assert.equal(held.confirmedCount,false,name);
    assert.equal(before.rows[i].quantity,null,name);
    assert.deepEqual(sheet.usageTargets(draft,choices,"",i),[],name);
    assert.deepEqual(sheet.countTargets(draft,choices,"",i),[i],name);
    assert.equal(sheet.confirmCounts(draft,choices,"",i),1,name);
    const current=sheet.resolve(draft,i);
    assert.equal(current.confirmedCount,true,name);
    assert.equal(current.check,checks[name],name);
    assert.equal(current.inputCount,i+1,name);
    assert.equal(current.row.quantity,i+1,name);
    assert.equal(draft.rows[i].quantity,i+1,name);
    assert.deepEqual(sheet.usageTargets(draft,choices,"",i),[i],name);
    assert.deepEqual(sheet.countTargets(draft,choices,"",i),[],name);
    assert.equal(sheet.confirmCounts(draft,choices,"",i,true),0,name);
  }
  const result=build(draft,choices);
  assert.deepEqual(result.review,before.review);
  assert.deepEqual(result.rows,before.rows.map((r,i)=>({...r,quantity:i+1})));
});

test("confirmation skips ordinary, missing, invalid and unresolved counts, including within a batch",()=>{
  const draft=sheet.prepare([
    "App Service","0 App Service","1000001 App Service","4 VMs","2 Microsoft.Web/sites",
    "5 App Service | eastus | Plan | workspace","1000000 App Service","6 App Service"
  ].join("\n"));
  const choices=new Map();
  for (let i=0;i<6;i++) {
    assert.deepEqual(sheet.countTargets(draft,choices,"eastus",i),[]);
    assert.equal(sheet.confirmCounts(draft,choices,"eastus",i,true),0);
    assert.equal(sheet.undoCounts(draft,choices,"eastus",i,true),0);
  }
  assert.equal(sheet.resolve(draft,0).inputCount,null);
  assert.equal(sheet.resolve(draft,3).inputCount,4);
  assert.equal(sheet.resolve(draft,3).row.quantity,4);
  assert.equal(sheet.resolve(draft,5).row.quantity,5);
  for (const invalid of [0,-1,0.5,"6",1000001]) {
    draft.rows[7].quantity=invalid;
    assert.deepEqual(sheet.countTargets(draft,choices,"eastus",6),[6]);
  }
  draft.rows[7].quantity=6;
  choices.set(draft.matches[4].number,{service:"App Service"});
  assert.deepEqual(sheet.countTargets(draft,choices,"eastus",4),[4,6,7]);
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",4,true),3);
  assert.deepEqual(build(draft,choices,"eastus").rows.map(r=>r.quantity),
    [null,null,null,4,2,5,1000000,6]);
});

test("bulk confirmation groups the effective service, unit, region, SKU, meter and pricing group",()=>{
  const meter="11111111-1111-4111-8111-000000000001";
  const spec=" | eastus | Plan A | instance-hour | "+meter+" | Scope A";
  const draft=sheet.prepare([
    "2 App Service"+spec,
    "",
    "3 App Service"+spec.replace("eastus",""),
    "4 Microsoft.Web/sites"+spec.replace("eastus","East US"),
    "5 Virtual Machine Scale Sets"+spec,
    "6 App Service"+spec.replace("eastus","westus"),
    "7 App Service"+spec.replace("Plan A","Plan B"),
    "8 App Service"+spec.replace(meter,"11111111-1111-4111-8111-000000000002"),
    "9 App Service"+spec.replace("Scope A","Scope B"),
    "10 Cosmos DB","11 Cosmos DB | eastus | | million RUs"
  ].join("\n"));
  const choices=new Map([[4,{service:"App Service"}]]);
  assert.deepEqual(sheet.countTargets(draft,choices,"westus",0),[0,2]);
  assert.deepEqual(sheet.countTargets(draft,choices,"eastus",8),[8]);
  assert.deepEqual(sheet.countTargets(draft,choices,"eastus",9),[9]);
  assert.deepEqual(sheet.countTargets(draft,choices,"eastus",0),[0,1,2]);
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",2,true),3);
  const {rows}=build(draft,choices,"eastus");
  assert.deepEqual(rows.map(r=>r.quantity),[2,3,4,null,null,null,null,null,null,null]);
  assert.deepEqual(rows.slice(0,3).map(r=>r.origin),["List line 1","List line 3","List line 4"]);
  assert.equal(rows[2].meterId,meter);
  assert.equal(rows[2].scope,"Scope A");
  assert.deepEqual(sheet.usageTargets(draft,choices,"eastus",1),[0,1,2]);
});

test("undo clears readings for just the chosen line or the remaining members of its own confirmation",()=>{
  const draft=sheet.prepare("2 App Service\n3 App Service\n4 App Service\n5 App Service");
  const choices=new Map();
  assert.equal(sheet.confirmCounts(draft,choices,"",0),1);
  assert.deepEqual(sheet.countTargets(draft,choices,"",1),[1,2,3]);
  assert.equal(sheet.confirmCounts(draft,choices,"",1,true),3);
  const [single,first,second,last]=draft.matches;
  assert.notEqual(single.confirmed,first.confirmed);
  assert.ok(Object.isFrozen(first.confirmed));
  assert.equal(second.confirmed,first.confirmed);
  assert.equal(last.confirmed,first.confirmed);
  assert.equal(sheet.setUsage(draft,choices,"",1,"5","combined",true),4);
  assert.equal(sheet.undoCounts(draft,choices,"",2),1);
  assert.equal(second.reading,undefined);
  assert.equal(second.confirmed,undefined);
  assert.equal(sheet.confirmCounts(draft,choices,"",2),1);
  assert.notEqual(second.confirmed,first.confirmed);
  assert.equal(sheet.resolve(draft,2).row.usage,null);
  assert.equal(sheet.setUsage(draft,choices,"",2,"7","each"),1);
  assert.equal(sheet.undoCounts(draft,choices,"",1,true),2);
  assert.equal(sheet.undoCounts(draft,choices,"",1,true),0);
  assert.deepEqual(build(draft,choices).rows.map(r=>[r.quantity,r.usage,r.usageBasis]),
    [[2,5,"combined"],[null,null,undefined],[4,7,undefined],[null,null,undefined]]);
  assert.equal(sheet.confirmCounts(draft,choices,"",3,true),2);
  assert.deepEqual(sheet.usageTargets(draft,choices,"",3),[1,3]);
});

test("changing the original line, count or billing context permanently expires the decision and reading",()=>{
  for (const [target,field,value] of [
    ["rows","quantity",3],["matches","original","2 × App Service"],["matches","number",5],
    ["rows","sku","Linux B1"],["rows","meterId","11111111-1111-4111-8111-000000000001"],
    ["rows","scope","Other group"],["matches","suppliedUnit","hour"],
    ["context","region","westus"],["context","service","Virtual Machine Scale Sets"]
  ]) {
    const draft=sheet.prepare("2 App Service"), choices=new Map();
    const context={region:"eastus",service:undefined};
    const changed=target==="context"?context:draft[target][0];
    const resolve=()=>sheet.resolve(draft,0,context.service,context.region);
    const initial=changed[field];
    assert.equal(sheet.confirmCounts(draft,choices,"eastus",0),1);
    assert.equal(sheet.setUsage(draft,choices,"eastus",0,"13.5","combined"),1);
    assert.equal(resolve().row.usage,13.5);
    changed[field]=value;
    assert.equal(resolve().confirmedCount,false,field);
    assert.equal(resolve().row.usage,null,field);
    changed[field]=initial;
    assert.equal(resolve().row.quantity,null,field);
    assert.equal(sheet.confirmCounts(draft,choices,"eastus",0),1,field);
    assert.equal(resolve().row.usage,null,field);
    assert.equal(resolve().row.usageBasis,undefined,field);
  }
});

test("an offer change resets only affected counts, and a fixed input region takes priority",()=>{
  const draft=sheet.prepare("2 App Service\n3 App Service | eastus");
  const choices=new Map();
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",0,true),2);
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"1","each",true),2);
  assert.equal(sheet.chooseOffer(draft,choices,"eastus",0,"Linux B1"),1);
  const changed=build(draft,choices,"eastus");
  assert.deepEqual(changed.rows.map(r=>[r.sku,r.quantity,r.usage]),[["Linux B1",null,null],["",3,1]]);
  const fixed=sheet.resolve(draft,1,undefined,"westus");
  assert.equal(fixed.row.region,"eastus");
  assert.equal(fixed.confirmedCount,true);
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",0),1);
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"2","each"),1);
  delete draft.matches[0].offer;
  assert.equal(sheet.resolve(draft,0,undefined,"eastus").confirmedCount,false);
  assert.equal(sheet.chooseOffer(draft,choices,"eastus",0,"Linux B1"),1);
  const restored=build(draft,choices,"eastus");
  assert.deepEqual(restored.rows.map(r=>[r.sku,r.quantity,r.usage]),[["Linux B1",null,null],["",3,1]]);
});

test("IDs, original text, related charge checks and totals survive confirmation, CSV sorting and saved plans",()=>{
  const lines=["2 App Service","","3 App Service"];
  const draft=sheet.prepare(lines.join("\n")), choices=new Map();
  const selected=new Map([["App Service",new Set(["Outbound bandwidth"])]]);
  const expanded=()=>build(draft,choices,"eastus",selected);
  const before=expanded();
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",0,true),2);
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"12.5","each",true),2);
  const result=expanded();
  assert.deepEqual(result.rows.map(r=>r.id),before.rows.map(r=>r.id));
  assert.deepEqual(result.rows.map(r=>[r.quantity,r.usage,r.rate]),
    [[2,12.5,null],[null,null,null],[3,12.5,null],[null,null,null]]);
  assert.equal(result.rows[0].checks[0].link,result.rows[1].id);
  assert.equal(result.rows[2].checks[0].link,result.rows[3].id);
  const {headers,records,review}=sheet.inventory(result);
  assert.deepEqual(review.map(r=>r.original),[lines[0],lines[0],lines[2],lines[2]]);
  const [header,...body]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.review(result.rows,header.cells,body);
  assert.equal(returned.unchanged.length,4);
  const plan={name:"Sample",budget:null,rows:result.rows};
  assert.deepEqual(files.open(files.save(plan)).project.rows,result.rows);
  const returnedRows=answers.apply(returned,[]);
  assert.deepEqual(returnedRows.map(model.validateRow),result.rows.map(model.validateRow));
  const priced=returnedRows.filter(r=>!r.parentService).map(r=>({...r,rate:2,source:"manual"}));
  assert.equal(model.calculate({...plan,rows:priced}).total,12500);
  assert.equal(sheet.undoCounts(draft,choices,"eastus",0,true),2);
  assert.deepEqual(expanded(),before);
});

test("10,000 lines retain distinct counts and row IDs across confirmation, usage, export and undo",()=>{
  const draft=sheet.prepare(Array.from({length:10000},(_,i)=>(i+1)+" App Service").join("\n"));
  const choices=new Map();
  assert.equal(sheet.countTargets(draft,choices,"eastus",9999).length,10000);
  assert.equal(sheet.confirmCounts(draft,choices,"eastus",9999,true),10000);
  assert.ok(draft.matches.every(m=>m.confirmed===draft.matches[0].confirmed));
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"0.125001","each",true),10000);
  const result=build(draft,choices,"eastus");
  assert.equal(new Set(result.rows.map(r=>r.id)).size,10000);
  const {records,headers,review}=sheet.inventory(result);
  const count=headers.indexOf("Quantity"), usage=headers.indexOf("Monthly usage");
  assert.equal(records.length,10000);
  assert.ok(records.every((r,i)=>r[count]===i+1 && r[usage]===0.125001));
  assert.ok(review.every((r,i)=>r.original===(i+1)+" App Service"));
  assert.equal(sheet.undoCounts(draft,choices,"eastus",9999,true),10000);
  const held=build(draft,choices,"eastus");
  assert.ok(held.rows.every((r,i)=>r.quantity===null && r.usage===null && r.id===result.rows[i].id));
});
