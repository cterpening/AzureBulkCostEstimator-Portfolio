"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const sheet = require("./docs/plan-sheet.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");

let sequence = 0;
function build(draft,choices=new Map(),region="",selected=new Map()) {
  return sheet.build(draft,choices,selected,()=>"line-"+(++sequence),region);
}
const plan = rows => ({name:"Fictional inventory",budget:null,rows});
const rate = rows => rows.map(r=>({...r,rate:2,source:"manual"}));

test("batch assignment matches service, unit, effective region, SKU, meter and scope and skips filled values",()=>{
  const meter = "11111111-1111-4111-8111-000000000001";
  const same = " | eastus | Standard_D2s_v5 | hour | "+meter+" | Scope A";
  const draft = sheet.prepare([
    "2 VMs"+same,
    "3 Virtual Machines"+same.replace("eastus","East US"),
    "4 VMs"+same.replace("eastus",""),
    "1 Other service"+same,
    "1 VM"+same.replace("hour","day"),
    "1 VM"+same.replace("eastus","westus"),
    "1 VM"+same.replace("D2s","D4s"),
    "1 VM"+same.replace(meter,"11111111-1111-4111-8111-000000000002"),
    "1 VM"+same.replace("Scope A","Scope B"),
    "VMs"+same,
    "1 VM"+same,
    "2 VMs"+same
  ].join("\n"));
  const choices = new Map();
  draft.rows[11].usage=9;
  assert.deepEqual(sheet.usageTargets(draft,choices,"eastus",0),[0,1,2,10]);
  assert.deepEqual(sheet.usageTargets(draft,choices,"westus",0),[0,1,10]);
  assert.equal(sheet.setUsage(draft,choices,"eastus",10,"0","combined"),1);
  assert.deepEqual(sheet.usageTargets(draft,choices,"eastus",10),[]);
  assert.throws(()=>sheet.setUsage(draft,choices,"eastus",10,"3","each",true));
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"12.500001","each",true),3);
  const reading = draft.matches[0].reading;
  assert.deepEqual(reading,{service:"Virtual Machines",unit:"hour",usage:12.500001,usageBasis:"each"});
  assert.equal(draft.matches[1].reading,reading);
  assert.equal(draft.matches[2].reading,reading);
  assert.notEqual(draft.matches[10].reading,reading);
  assert.ok(draft.rows.slice(0,11).every(r=>r.usage===null));
  const {rows} = build(draft,choices,"eastus");
  assert.deepEqual(rows.map(r=>r.usage),[12.500001,12.500001,12.500001,null,null,null,null,null,null,null,0,9]);
  assert.equal(rows[10].usageBasis,"combined");
  assert.ok(rows.every(r=>r.rate===null && r.source==="missing"));
});

test("equal readings assigned separately can be undone independently without losing a later choice",()=>{
  const draft = sheet.prepare("2 VMs\n3 VMs\n4 VMs"), choices = new Map();
  assert.equal(sheet.setUsage(draft,choices,"",0,"0","each"),1);
  assert.equal(sheet.setUsage(draft,choices,"",1,"0","each",true),2);
  const [single,first,second] = draft.matches;
  assert.deepEqual(single.reading,first.reading);
  assert.notEqual(single.reading,first.reading);
  assert.equal(second.reading,first.reading);
  delete second.reading;
  assert.equal(sheet.setUsage(draft,choices,"",2,"4","combined"),1);
  const batch = first.reading;
  for (const m of draft.matches) if (m.reading===batch) delete m.reading;
  assert.deepEqual(build(draft).rows.map(r=>[r.usage,r.usageBasis]),[
    [0,undefined],[null,undefined],[4,"combined"]
  ]);
});

test("unknown counts, ambiguous names and resource counts that need conversion cannot receive a reading",()=>{
  const draft = sheet.prepare([
    "VMs","0 VMs","2 Cosmos DB","3 Load Balancers","2 Azure AI Search",
    "2 Microsoft.Web/sites","","4 Functions","2 Unknown product","3 Fictional product | eastus | Example | seat"
  ].join("\n"));
  const choices = new Map();
  for (const i of [0,1,2,3,4,5,7]) {
    assert.deepEqual(sheet.usageTargets(draft,choices,"",i),[]);
    assert.throws(()=>sheet.setUsage(draft,choices,"",i,"1","each",true));
  }
  assert.ok(draft.matches.every(m=>!m.reading));
  assert.equal(sheet.setUsage(draft,choices,"",8,"2.5","each"),1);
  assert.equal(sheet.resolve(draft,8).row.unit,"seat");
  choices.set(draft.matches[5].number,{service:"Functions"});
  assert.deepEqual(sheet.usageTargets(draft,choices,"",5),[5,6]);
  assert.equal(sheet.setUsage(draft,choices,"",5,".5","combined",true),2);
  const rows = build(draft,choices).rows;
  assert.deepEqual(rows.map(r=>r.usage),[null,null,null,null,null,0.5,0.5,null,2.5]);
  assert.equal(rows[6].origin,"List line 8");
  assert.equal(rows[2].quantity,null);
  choices.set(draft.matches[5].number,{service:"App Service"});
  const changed = build(draft,choices).rows;
  assert.equal(changed[5].usage,null);
  assert.equal(changed[6].usage,0.5);
  assert.equal(changed[5].id,rows[5].id);
});

test("usage follows its service and unit through later offer and location choices",()=>{
  const draft = sheet.prepare("2 Managed Disks\n3 Managed Disks | eastus");
  const choices = new Map();
  const before = build(draft,choices,"eastus");
  assert.equal(sheet.setUsage(draft,choices,"eastus",0,"1","combined"),1);
  assert.equal(sheet.chooseOffer(draft,choices,"eastus",0,"P10 LRS"),1);
  const east = build(draft,choices,"eastus").rows;
  assert.equal(east[0].sku,"P10 LRS");
  assert.equal(east[0].usage,1);
  const west = build(draft,choices,"westus").rows;
  assert.equal(west[0].region,"westus");
  assert.equal(west[0].sku,"");
  assert.equal(west[0].usage,1);
  assert.equal(west[0].usageBasis,"combined");
  assert.deepEqual(west.map(r=>r.id),before.rows.map(r=>r.id));
  // Even if an explicit unit stays the same, a service change needs a new reading.
  draft.matches[0].suppliedUnit="disk-month";
  const changed = sheet.resolve(draft,0,"Private Link","westus").row;
  assert.equal(changed.unit,"disk-month");
  assert.equal(changed.usage,null);
  assert.equal(changed.usageBasis,undefined);
  draft.matches[0].suppliedUnit="GB-month";
  const otherUnit = sheet.resolve(draft,0,undefined,"westus").row;
  assert.equal(otherUnit.service,"Managed Disks");
  assert.equal(otherUnit.usage,null);
  assert.equal(otherUnit.usageBasis,undefined);
});

test("each multiplies the resource count and combined repeats once per line, never on related charges",()=>{
  for (const [basis,expected,cents] of [["each","62.5",12500],["combined","25",5000]]) {
    const draft = sheet.prepare("2 VMs\n3 VMs");
    const choices = new Map();
    assert.equal(sheet.setUsage(draft,choices,"",0,"12.500000",basis,true),2);
    assert.equal(sheet.usageTotal("12.500000",basis,2,5),expected);
    const result = build(draft,choices);
    const priced = rate(result.rows);
    assert.equal(model.calculate(plan(priced)).total,cents);
    const {headers,records} = sheet.inventory(result);
    const [header,...body] = csv(files.csvTable(headers,records.reverse()));
    const returned = answers.review(result.rows,header.cells,body);
    assert.equal(returned.unchanged.length,2);
    const restored = answers.apply(returned,[]);
    assert.equal(model.calculate(plan(rate(restored))).total,cents);
    assert.deepEqual(restored.map(r=>[r.quantity,r.usage,r.usageBasis||"each"]),[[2,12.5,basis],[3,12.5,basis]]);
    const selected = new Map([["Virtual Machines",new Set(["Managed disks"])]]);
    const expanded = build(draft,choices,"",selected).rows;
    assert.deepEqual(expanded.map(r=>r.usage),[12.5,null,12.5,null]);
    assert.deepEqual(expanded.filter(r=>!r.parentService).map(r=>r.id),result.rows.map(r=>r.id));
    assert.deepEqual(files.open(files.save(plan(expanded))).project.rows,expanded);
  }
});

test("invalid decimal syntax, bounds or basis cannot partially fill a batch",()=>{
  const draft = sheet.prepare("2 VMs\n3 VMs"), choices = new Map();
  for (const value of [""," ","-1","1,000","1.","0.0000001","1.2300000","1e3","NaN",
    "Infinity","1000000000.000001",null,0,1.25]) {
    assert.throws(()=>sheet.setUsage(draft,choices,"",0,value,"each",true));
    assert.throws(()=>sheet.usageTotal(value,"each",2,5));
  }
  for (const basis of ["","total","Each",null]) {
    assert.throws(()=>sheet.setUsage(draft,choices,"",0,"5",basis,true));
  }
  assert.ok(draft.matches.every(m=>!m.reading));
  for (const quantity of [-1,0,0.5,null]) {
    draft.rows[0].quantity=quantity;
    assert.deepEqual(sheet.usageTargets(draft,choices,"",0),[]);
    assert.deepEqual(sheet.usageTargets(draft,choices,"",1),[1]);
  }
  for (const invalid of [-1,0,0.5,Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>sheet.usageTotal("0.1","each",2,invalid));
    assert.throws(()=>sheet.usageTotal("0.1","combined",invalid,5));
  }
});

test("totals preserve six-place inputs and separators past the safe integer range",()=>{
  assert.equal(sheet.usageTotal("0","each",2,3),"0");
  assert.equal(sheet.usageTotal(".1","each",2,3),"0.3");
  assert.equal(sheet.usageTotal("0.000001","combined",3,1000),"0.000003");
  assert.equal(sheet.usageTotal("1000000000","combined",10000,10000000000),"10,000,000,000,000");
  assert.equal(sheet.usageTotal("999999999.999999","each",10000,9999999999),"9,999,999,998,999,990,000.000001");
});

test("10,000 pasted lines share one reading decision and preserve their individual IDs",()=>{
  const draft = sheet.prepare(Array.from({length:10000},(_,i)=>i?"2 VMs":"3 VMs").join("\n"));
  const choices = new Map();
  assert.equal(sheet.usageTargets(draft,choices,"eastus",9999).length,10000);
  assert.equal(sheet.setUsage(draft,choices,"eastus",9999,"0.125001","each",true),10000);
  assert.ok(draft.matches.every(m=>m.reading===draft.matches[0].reading));
  assert.deepEqual(sheet.usageTargets(draft,choices,"eastus",0),[]);
  assert.equal(sheet.usageTotal("0.125001","each",10000,20001),"2,500.145001");
  const result = build(draft,choices,"eastus");
  assert.equal(new Set(result.rows.map(r=>r.id)).size,10000);
  assert.ok(result.rows.every((r,i)=>r.usage===0.125001 && r.origin==="List line "+(i+1)));
  const input = sheet.inventory(result);
  assert.ok(input.records.every(r=>r[input.headers.indexOf("Monthly usage")]===0.125001));
  const rebuilt = build(draft,choices,"eastus");
  assert.deepEqual(rebuilt.rows.map(r=>r.id),result.rows.map(r=>r.id));
});
