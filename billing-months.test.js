"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const M=require("./docs/plan-model.js");
const review=require("./docs/plan-review.js");
const retail=require("./docs/plan-retail.js");
const regions=require("./docs/plan-regions.js");
const sheet=require("./docs/plan-sheet.js");
const files=require("./docs/plan-files.js");

const row=(id,extra={})=>({
  id,name:id,service:"Network Watcher",region:"Global",sku:"Virtual network flow logs",unit:"GB",
  quantity:1,usage:4,included:0,rate:0,source:"manual",bands:"5=1 | 10=0.75",
  scope:"Flow",subscription:"Prod",month:"2027-01",...extra
});
const plan=rows=>({name:"Forecast",budget:5,rows});
const calc=rows=>M.calculate(plan(rows));
const risks=rows=>review.inspect(rows).items.filter(i=>i.allowance);
const costs=rows=>Object.fromEntries(calc(rows).rows.map(r=>[r.id,r.cost]));

test("identical group names reset grants by month and subscription and preserve stable allocations",()=>{
  const rows=[row("a"),row("b",{subscription:"PROD",scope:"flow"}),
    row("c",{month:"2027-02"}),row("d",{subscription:"Test"}),row("e",{month:"2027-02",usage:10})];
  const p=calc(rows);
  assert.equal(p.total,1100);
  assert.deepEqual(costs(rows),costs(rows.toReversed()));
  assert.deepEqual(p.periods,[
    {month:"2027-01",count:3,known:300,total:300,missing:0,budgetDelta:200},
    {month:"2027-02",count:2,known:800,total:800,missing:0,budgetDelta:-300}
  ]);
  assert.equal(p.annual,null);
  assert.equal(p.budgetDelta,null);
  assert.deepEqual(p.pricingGroups.map(g=>[g.units,g.free,g.billed]),[["8","5","3"],["14","5","9"],["4","4","0"]]);
  assert.deepEqual(risks(rows),[]);
  assert.equal(M.compare(plan(rows),plan(rows.slice(0,2))).annualDelta,null);
  const plain=calc(rows.slice(0,2).map(r=>({...r,month:undefined})));
  assert.equal(plain.annual,3600);
  assert.equal(plain.budgetDelta,200);
  assert.equal(plain.periods,undefined);
});

test("blank months and incomplete groups cannot finalize a dated forecast",()=>{
  const mixed=calc([row("a",{usage:9}),row("b",{month:undefined,usage:6})]);
  assert.equal(mixed.known,500);
  assert.equal(mixed.total,null);
  assert.equal(mixed.periods[0].month,"");
  assert.equal(mixed.periods[0].total,null);
  const invalid=calc([row("a"),row("b",{bands:"5=2"}),row("c",{usage:7,month:"2027-12"})]);
  assert.equal(invalid.missing,2);
  assert.equal(invalid.periods[0].total,null);
  assert.equal(invalid.periods[1].total,200);
  for(const month of ["2027-2","2027-00","0000-12","2027-13","2027-02-01","=bad",202701]) {
    assert.throws(()=>calc([row("a",{month})]),/billing month/i);
  }
  for(const subscription of ["=cmd","@A","a\u001fb","a".repeat(65)]) {
    assert.throws(()=>calc([row("a",{subscription})]),/subscription/i);
  }
});

test("duplicate reviews and grant merges cannot reach a matching group in another month",()=>{
  const rows=[row("a"),row("b",{scope:"Other"}),row("c",{month:"2027-02"}),row("d",{month:"2027-02",scope:"Other"})];
  const grants=risks(rows);
  assert.equal(grants.length,2);
  assert.notEqual(grants[0].allowance.key,grants[1].allowance.key);
  assert.equal(review.grantReview(grants).byScope.size,4);
  const accepted=review.apply(rows,[{id:"a",label:grants[0].label,reason:"Separate eligible billing accounts"}]);
  assert.deepEqual(risks(accepted).map(g=>g.state),["excluded","open"]);
  const next=review.mergeAllowance(rows,grants[0].allowance.key,"Other","Flow");
  assert.equal(next[1].scope,"Flow");
  assert.equal(next[3].scope,"Other");
  assert.equal(calc(next).known,300);
  assert.equal(risks(next).length,1);
  const changed=accepted.map(r=>({...r,subscription:"Other plan"}));
  assert.deepEqual(risks(changed).map(g=>g.state),["open","open"]);
});

test("billing account allowances across subscriptions require separate review and cannot be merged implicitly",()=>{
  const account={service:"Log Analytics",sku:"Analytics Logs PAYG (billing account)",region:"eastus"};
  const rows=[row("a",account),row("b",{...account,subscription:"Dev"}),row("c",{...account,month:"2027-02"})];
  const [risk]=risks(rows);
  assert.ok(risk.allowance.crossSubscription);
  assert.deepEqual(risk.allowance.rowIds,["a","b"]);
  assert.throws(()=>review.mergeAllowance(rows,risk.allowance.key,"Flow","Flow"),/subscription/);
  assert.equal(review.grantReview([risk]).byScope.size,2);
});

test("individual deductions can be pooled without editing the same name in another period",()=>{
  const flat={scope:undefined,bands:undefined,rate:1,included:5};
  const rows=[row("a",flat),row("b",flat),row("c",{month:"2027-02"})];
  const [item]=risks(rows);
  const result=review.poolIncluded(rows,item.token,"Flow");
  assert.equal(result.group.cost,300);
  assert.deepEqual(result.rows[2],rows[2]);
});

test("month and subscription follow linked charges and remain private on retail requests",()=>{
  const input=sheet.prepare("2 VMs | eastus | Standard_D2s_v5 | hour | | | Demo subscription | 2027-02");
  const [vm]=input.rows;
  assert.equal(vm.month,"2027-02");
  const [disk]=review.choices(vm);
  const companion=review.companionDefaults(vm,disk);
  assert.equal(companion.month,vm.month);
  assert.equal(companion.subscription,vm.subscription);
  const requests=retail.makeRequests([vm,{...vm,id:"vm2",subscription:"Test",month:"2027-01"}]);
  assert.equal(requests.meters.length,1);
  assert.doesNotMatch(JSON.stringify(requests),/Demo|2027|Test/);
  const target={...vm,id:"disk",service:disk.service,unit:disk.unit,sku:"P10 LRS"};
  const item=review.inspect([vm]).items.find(i=>i.label===disk.label);
  assert.ok(review.matches(item,target));
  assert.ok(!review.matches(item,{...target,month:"2027-01"}));
  const linked=review.apply([vm,target],[{id:vm.id,label:disk.label,link:"disk"}]);
  assert.equal(review.inspect(linked).linked,1);
  assert.equal(review.inspect(linked.map(r=>({...r,month:"2028-01"}))).linked,0);
});

test("similar free amounts on unrelated custom quotes trigger review without pooling or changing terms",()=>{
  const first=row("a",{service:"Custom meters A",sku:"First",quoteRef:"Contract one"});
  const second=row("b",{service:"Custom meters B",sku:"Second",quoteRef:"Contract two",
    region:"eastus",scope:"Separate",bands:"5=2"});
  const rows=[first,second];
  const [warning]=risks(rows);
  assert.ok(warning.allowance.custom);
  assert.throws(()=>review.mergeAllowance(rows,warning.allowance.key,"Flow","Separate"),/separate prices/);
  assert.deepEqual(risks([first,{...second,month:"2027-02"}]),[]);
  assert.deepEqual(risks([first,{...second,unit:"GiB"}]),[]);
  const accepted=review.apply(rows,[{id:first.id,label:warning.label,reason:"Verified independent contracts"}]);
  assert.equal(risks(accepted)[0].state,"excluded");
  assert.equal(risks([accepted[0],{...second,quoteRef:"Revised contract"}])[0].state,"open");
  assert.deepEqual(costs(rows),costs(accepted));
});

test("regional edits check only the affected period and subscription",()=>{
  const network={region:"eastus",service:"Custom meter",sku:"Traffic"};
  const rows=[row("a",network),row("b",network),row("c",{...network,month:"2027-02"})];
  assert.throws(()=>regions.move(rows,new Set(["a"]),"eastus2"),/split/);
  const updated=regions.move(rows,new Set(["a","b"]),"eastus2").rows;
  assert.equal(updated[0].rate,null);
  assert.deepEqual(updated[2],rows[2]);
});

test("a full CSV report can import 10,000 charges without counting removed rows or monthly totals",()=>{
  const importer=require("./docs/plan-import.js");
  const rows=Array.from({length:10000},(_,i)=>row("id"+i,{
    month:(2027+Math.floor(i%60/12))+"-"+String(i%12+1).padStart(2,"0")
  }));
  const report=files.exportCSV(plan(rows),plan([row("removed")]));
  assert.throws(()=>importer.csv(report),/10050/);
  const [header,...data]=importer.csv(report,true);
  assert.equal(data.length,10000);
  const restored=importer.convert(data,importer.guess(header.cells),{header:header.cells});
  assert.equal(restored.issues.length,0);
  assert.deepEqual(calc(restored.rows).periods,calc(rows).periods);
  assert.throws(()=>importer.csv(report.replace("KnownPlanUSD","Other"),true),/10050/);
});

test("10,000 shuffled readings reconcile per subscription and per month including marginal bands",()=>{
  const rows=Array.from({length:10000},(_,i)=>row("r"+i,{
    subscription:"Account "+(Math.floor(i/2)%250),month:"2027-"+String(1+Math.floor(i/1000)).padStart(2,"0")
  }));
  const restored=files.open(files.save(plan(rows.toReversed()))).project;
  const p=M.calculate(restored);
  assert.equal(p.periods.length,10);
  assert.equal(p.pricingGroups.length,2500);
  assert.ok(p.pricingGroups.every(g=>g.units==="16" && g.free==="5" && g.billed==="11" && g.cost===950));
  assert.equal(p.total,2375000);
  assert.ok(p.periods.every(m=>m.total===237500));
  assert.equal(risks(restored.rows).length,0);
  assert.deepEqual(costs(restored.rows),costs(rows));
});
