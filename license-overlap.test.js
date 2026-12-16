"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const review=require("./docs/plan-review.js");
const model=require("./docs/plan-model.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

const label="Potential duplicate licenses";
const member=(id,options={})=>({id,name:"Example "+id,service:"Power BI Pro",unit:"user-month",
  region:"Global",sku:"Pro, annual commitment",quantity:1,usage:20,included:0,rate:10,
  source:"manual",quoteRef:"Example contract",quoteUntil:"2090-01-01T00:00:00Z",...options});
const plan=rows=>({name:"Independent groups",budget:null,rows});
const due=rows=>model.calculate(plan(rows)).total;
const overlap=rows=>review.inspect(rows).items.filter(i=>i.label===label);
const confirm={id:"a",label,reason:"Distinct tenants for these users"};
const powers=[member("c",{parentService:"Power BI Embedded",region:"eastus"}),member("a"),
  member("b",{parentService:"Microsoft Fabric",region:"westus"})];
const p2=member("reviewers",{service:"Entra ID",sku:"P2",parentService:"Entra Workload ID"});
const workload=member("app",{service:"Entra Workload ID",unit:"identity-month",sku:"Premium"});
const link={id:"app",label:"Access reviewers",link:"reviewers"};

test("license checks group paid seats across guide origins and keep identities separate from reviewers",()=>{
  const rows=[...powers,p2,workload,{...workload,id:"other-app"},
    {...p2,id:"staff",sku:"P1",parentService:undefined}];
  const checks=overlap(rows);
  assert.deepEqual(checks.map(i=>[i.row.service,i.licenseIds]),[
    ["Power BI Pro",["a","b","c"]],["Entra ID",["reviewers","staff"]],
    ["Entra Workload ID",["app","other-app"]]]);
  assert.ok(checks.every(i=>i.state==="open" && i.overlap));
  assert.equal(due(powers),60000);
  assert.throws(()=>review.apply(powers,[{id:"a",label,link:"b"}]),/reason/);
  const reviewed=review.apply(powers,[confirm]);
  assert.equal(due(reviewed),60000);
  assert.equal(review.inspect(reviewed).open,0);
  assert.equal(overlap(reviewed.slice().reverse())[0].state,"excluded");
  assert.equal(overlap(reviewed.slice(1))[0].state,"open");
  assert.equal(review.inspect([reviewed[1]]).open,0);
  assert.equal(due([reviewed[1]]),20000);
});

test("bundled licenses can be explained without buying them or linking a zero reading as paid coverage",()=>{
  for (const options of [{rate:0},{usage:0},{included:20},{usage:0.1,quantity:3,included:0.3}]) {
    const free={...p2,...options};
    assert.equal(overlap([free,{...p2,id:"b"}]).length,0);
    assert.throws(()=>review.apply([workload,free],[link]),/billing unit/);
    const justified=review.apply([workload,free],[{id:link.id,label:link.label,reason:"Covered by existing P2 agreement"}]);
    assert.equal(review.inspect(justified).open,0);
    assert.equal(due(justified),20000);
  }
  assert.equal(overlap([p2,{...p2,id:"b",quantity:2,included:20}]).length,1);
  assert.equal(overlap([p2,{...p2,id:"b",quantity:2,included:20,usageBasis:"combined"}]).length,0);
  assert.equal(overlap([p2,{...p2,id:"b",scope:"Other",rate:0,bands:"1=2"}]).length,1);
});

test("paid reviewer and Pro links reopen on changes to usage, basis, coverage or quote terms",()=>{
  const linked=review.apply([workload,p2],[link]);
  assert.equal(review.inspect(linked).linked,1);
  assert.equal(review.inspect([{...linked[0],name:"Renamed"},p2]).linked,1);
  const powersLinked=review.apply([member("fabric",{service:"Microsoft Fabric",unit:"capacity-hour",sku:"F2, pay as you go"}),powers[2]],
    [{id:"fabric",label:"Power BI Pro licenses",link:"b"}]);
  const confirmed=review.apply(powers,[confirm]);
  for (const patch of [{usage:0},{usage:2},{usageBasis:"combined"},{included:1},{included:20},{rate:0},
    {quoteRef:"Another tenant"},{quoteUntil:"2080-01-01T00:00:00Z"}]) {
    assert.equal(review.inspect([linked[0],{...p2,...patch}]).open,1);
    assert.equal(review.inspect([powersLinked[0],{...powers[2],...patch}]).linked,0);
    assert.equal(review.inspect(confirmed.map(r=>r.id==="b"?{...r,...patch}:r)).open,1);
  }
});

test("sorted CSV and saved plans retain distinct license confirmations and reopen changed coverage",()=>{
  const rows=review.apply([...powers,workload,p2],[confirm,link]);
  const saved=files.open(files.save(plan(rows))).project;
  const {headers,records}=files.inventory(saved,true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.apply(answers.review([],head.cells,body),[]);
  assert.deepEqual(returned,rows.slice().reverse());
  assert.equal(review.inspect(returned).open,0);
  const index=field=>headers.indexOf(field);
  for (const line of body) {
    if (line.cells[index("Planner row ID")]==="reviewers") line.cells[index("Monthly usage")]="0";
    if (line.cells[index("Planner row ID")]==="b") line.cells[index("Quote reference")]="Revised";
  }
  const preview=answers.review(rows,head.cells,body);
  assert.equal(review.inspect(answers.apply(preview,[])).open,0);
  const changed=answers.apply(preview,preview.conflicts.map((_,i)=>i));
  assert.equal(review.inspect(changed).open,2);
  assert.equal(review.inspect(files.open(files.save(plan(changed))).project.rows).open,2);
});
