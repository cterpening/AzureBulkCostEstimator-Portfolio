"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const sheet = require("./docs/plan-sheet.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const review = require("./docs/plan-review.js");
const files = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const plan = rows => ({rows,name:"Fictional usage",budget:null});
const picked = entries => new Map(entries.map(([key,...labels])=>[key,new Set(labels)]));
const aci = "Container Instances · vCPU-hour";
const logic = "Logic Apps · vCPU-hour";
const pool = "NetApp Files · GiB-hour";
const standardGroup = "1 Container Instances | eastus | Standard | vCPU-hour";
const confidential = "1 Container Instances | eastus | Confidential containers ACI | vCPU-hour";
const standard = "1 Logic Apps | eastus | Standard plan | vCPU-hour";
const consumption = "1 Logic Apps | Global | Consumption built-in actions | action execution | | One subscription";
const flexible = "1 NetApp Files | eastus | Flexible capacity pool | GiB-hour";
const hot = "1 NetApp Files | eastus | Standard capacity pool | GiB-hour";
function build(draft, selections) {
  let id = 0;
  return sheet.build(draft,new Map(),selections,()=>"item-"+(++id)).rows;
}
function paste(lines, selections) {
  return build(sheet.prepare(lines.join("\n")),selections);
}
function reverse(rows) {
  const {headers,records}=files.inventory(plan(rows),true);
  const [header,...body]=csv(files.csvTable(headers,records.reverse()));
  const result=answers.review(rows,header.cells,body);
  assert.equal(result.unchanged.length,rows.length);
  return answers.apply(result,[]);
}

test("a mixed paste keeps related choices, billing periods and source IDs independent",()=>{
  const draft=sheet.prepare([
    "1 Container Instances | eastus",standardGroup,consumption,standard,
    "1 NetApp Files | eastus | Standard capacity pool",hot
  ].join("\n"));
  const selected=picked([
    ["Container Instances","Container group memory"],
    [aci,"Hourly container memory","Log ingestion"],
    ["Logic Apps","Standard connector calls"],
    [logic,"Standard plan memory","Enterprise connector calls","Integration account"],
    ["NetApp Files","Cool capacity"],[pool,"Hourly cool capacity","Backup storage"]
  ]);
  const rows=build(draft,selected);
  assert.deepEqual(rows.map(r=>r.unit),[
    "vCPU-second","GB-second","vCPU-hour","GB-hour","GB",
    "action execution","standard connector call","vCPU-hour","GiB-hour","enterprise connector call","account-hour",
    "GiB-month","GiB-month of cool storage","GiB-hour","GiB-hour of cool storage","GiB-month of backup"
  ]);
  assert.deepEqual(rows[4].service,"Log Analytics");
  assert.deepEqual(rows[10].service,"Integration Accounts");
  assert.equal(rows[6].sku,"Consumption standard connectors");
  assert.equal(rows[8].sku,"Standard plan");
  assert.equal(rows[14].sku,"Cool capacity removed from hot pool");
  assert.ok(rows.every(r=>r.usage===null && r.rate===null && !r.meterId));
  assert.ok(rows.filter(r=>r.parentService).every(r=>r.quantity===null && !r.scope));
  assert.ok([rows[4],rows[10]].every(r=>!r.region && !r.sku));
  assert.equal(review.inspect(rows).linked,10);
  assert.deepEqual(build(draft,selected),rows);
  const reopened=files.open(files.save(plan(rows))).project.rows;
  assert.deepEqual(reopened,rows);
  // PlanLoader restores source line labels from the working plan.
  assert.deepEqual(reverse(reopened),rows.map(({origin,...inputs})=>inputs));
  const unselected=build(draft,new Map());
  assert.deepEqual(unselected.map(r=>r.id),rows.filter(r=>!r.parentService).map(r=>r.id));
  assert.equal(model.calculate(plan(rows)).total,null);
});

test("an hourly container group needs memory and a Windows license check, even in a single estimate",()=>{
  const [,software]=paste([standardGroup],picked([[aci,"Windows software"]]));
  assert.equal(software.sku,"Standard Windows software");
  assert.equal(software.region,"eastus");
  assert.equal(software.unit,"licensed vCPU-hour");
  const [cpu]=paste([confidential],new Map());
  assert.deepEqual(review.choices(cpu).map(m=>m.unit),["GB-hour","licensed vCPU-hour","GB"]);
  const actions=[
    {id:cpu.id,label:"Hourly container memory",add:"ram"},
    {id:cpu.id,label:"Windows software",reason:"Linux group"},
    {id:cpu.id,label:"Log ingestion",reason:"Priced on the workspace"}
  ];
  const initial=review.apply([cpu],actions);
  const memory=initial[1];
  assert.equal(memory.sku,"Confidential containers ACI");
  assert.equal(memory.region,cpu.region);
  assert.equal(review.inspect(initial).open,0);
  assert.equal(model.calculate(plan(initial)).total,null);
  // Microsoft ACI example. 50 groups/day for 30 days, 150 seconds per
  // group. A request for 1.3 cores and 2.15 GB bills 2 cores and 2.2 GB.
  // Rates are fictional. Enter each combined reading only once.
  const rows=initial.map((row,i)=>({...row,quantity:1500,usageBasis:"combined",
    usage:i?137.5:125,rate:i?0.16:0.24,source:"manual"}));
  assert.equal(review.inspect(rows).open,3);
  const confirmed=review.apply(rows,[{id:cpu.id,label:actions[0].label,link:memory.id},...actions.slice(1)]);
  assert.equal(review.inspect(confirmed).open,0);
  assert.equal(model.calculate(plan(confirmed)).total,5200);
  for (const patch of [{sku:"Standard"},{region:"westus"},{unit:"GB-second"}]) {
    const changed=[confirmed[0],{...confirmed[1],...patch}];
    assert.equal(review.inspect(changed).open,1);
    assert.throws(()=>review.apply(changed,[{id:cpu.id,label:actions[0].label,link:memory.id}]),/billing unit/);
  }
});

test("Logic Apps Standard prices CPU and memory once and keeps storage and connector usage separate",()=>{
  const [cpu,ram]=paste([standard],picked([[logic,"Standard plan memory"]]));
  assert.equal(retail.makeRequests([cpu,ram]).meters.length,2);
  assert.deepEqual(review.choices(cpu).map(m=>m.unit),["GiB-hour","standard connector call",
    "enterprise connector call","GB-month of workflow storage","10K storage operations","account-hour"]);
  const priced=plan([cpu,ram].map((row,i)=>({...row,source:"manual",quantity:1,
    usage:i?3.5*100:100,rate:i?0.04:0.2})));
  assert.equal(model.calculate(priced).total,3400);
  assert.ok(review.inspect(priced.rows).open>0);
  const old=paste([consumption],picked([["Logic Apps","Standard plan CPU","Standard plan memory"]]));
  assert.ok(old.slice(1).every(r=>r.region==="" && r.sku===""));
  assert.deepEqual(review.choices(old[1]).map(m=>m.label),["Workflow storage","Storage operations","Integration account"]);
  assert.equal(review.inspect(old).linked,2);
  assert.equal(review.inspect(old).total,review.choices(old[0]).length+3);
  assert.equal(review.choices(old[0]).some(m=>m.unit==="10K storage operations"),false);
});

test("NetApp cool GiB-hours and flexible throughput use their own hourly readings and confirm changed meters",()=>{
  const [baseline,cool]=paste([hot],picked([[pool,"Hourly cool capacity"]]));
  const [custom,throughput]=paste([flexible],picked([[pool,"Flexible throughput"]]));
  assert.equal(throughput.sku,"Flexible throughput above 128 MiB/s per pool");
  assert.equal(cool.unit,"GiB-hour of cool storage");
  assert.equal(retail.makeRequests([baseline,cool,custom,throughput]).meters.length,4);
  // 1 TiB pool for 10 hours with 24 GiB cold. Another 1 TiB Flexible
  // pool provisions 150 MiB/s for 10 hours with 128 MiB/s included.
  const rows=[baseline,cool,custom,throughput].map((row,i)=>({...row,id:"r"+i,
    checks:undefined,source:"manual",quantity:1,usage:[10000,240,10240,220][i],rate:[0.01,0.001,0.01,0.1][i]}));
  assert.equal(model.calculate(plan(rows)).total,22464);
  const previous=paste(["NetApp Files | eastus | Standard capacity pool | GiB-month"],
    picked([["NetApp Files","Cool capacity"]]));
  const switched=[{...previous[0],unit:"GiB-hour"},previous[1]];
  const audit=review.inspect(switched);
  assert.equal(audit.linked,0);
  assert.equal(audit.items.filter(i=>i.retired).length,1);
  assert.throws(()=>review.apply(switched,[{id:switched[0].id,label:"Hourly cool capacity",link:switched[1].id}]));
  assert.equal(review.companionSku(custom,cool.unit),"");
});

test("active and idle Container Apps replicas use their respective memory offers",()=>{
  const rows=paste(["active","idle"].map(state=>"1 Container Apps | eastus | Consumption · "+state+" CPU"),
    picked([["Container Apps","Memory"]]));
  assert.equal(rows[1].sku,"Consumption · active memory");
  assert.equal(rows[3].sku,"Consumption · idle memory");
  assert.equal(review.inspect(rows).linked,2);
  assert.equal(retail.makeRequests(rows).meters.length,4);
  const link={id:rows[0].id,label:"Memory",link:rows[3].id};
  assert.throws(()=>review.apply(rows,[link]),/billing unit/);
  const moved=rows.map((r,i)=>i===1?{...r,region:"westus"}:r);
  assert.throws(()=>review.apply(moved,[{...link,link:rows[1].id}]),/billing unit/);
});

test("Functions Always Ready links separate baseline and execution usage without copying rates",()=>{
  const [run,active,baseline]=paste(["1 Functions | eastus | Flex Always Ready (add baseline separately)"],
    picked([["Functions","Execution time","Always Ready baseline"]]));
  assert.equal(active.sku,run.sku);
  assert.equal(baseline.sku,"Flex Always Ready baseline");
  assert.equal(retail.makeRequests([run,active,baseline]).meters.length,3);
  assert.ok([active,baseline].every(r=>r.quantity===null && r.usage===null && r.rate===null));
  assert.match(review.choices(run)[0].hint,/Always Ready has no free grant/);
});

test("5,000 groups with memory use four fictional hourly rates and survive reordered 10,000-row returns",()=>{
  const selected=picked([[aci,"Hourly container memory"]]);
  const lines=Array.from({length:5000},(_,i)=>i%2?confidential:standardGroup);
  const pending=paste(lines,selected);
  const rows=pending.map((r,i)=>({...r,quantity:1,usage:i%2?1.5:0.5}));
  assert.equal(new Set(rows.map(r=>r.id)).size,10000);
  const {meters}=retail.makeRequests(rows);
  assert.equal(meters.length,4);
  const now=Date.parse("2026-05-02T00:00:00Z");
  const results=meters.map((request,i)=>{
    const memory=request.unit==="GB-hour";
    const rate=(request.sku==="Standard"?1:2)*(memory?0.04:0.1);
    return {request,checkedAt:new Date(now).toISOString(),item:{
      serviceName:"Container Instances",productName:"Container Instances",
      skuName:request.sku,meterName:request.sku+(memory?" Memory Duration":" vCPU Duration"),
      armRegionName:"eastus",type:"Consumption",unitOfMeasure:memory?"1 GB Hour":"1 Hour",
      isPrimaryMeterRegion:true,currencyCode:"USD",tierMinimumUnits:0,retailPrice:rate,unitPrice:rate,
      meterId:"00000000-0000-4000-8000-00000000000"+i,effectiveStartDate:"2026-01-01T00:00:00Z"
    }};
  });
  const matched=retail.preview(rows,{kind:retail.resultsKind,results},now).matched;
  assert.equal(matched.length,4);
  const priced=retail.apply(rows,matched,now);
  const links=priced.filter(r=>r.checks).map(r=>({id:r.id,label:r.checks[0].label,link:r.checks[0].link}));
  const initial=review.apply(priced,links);
  assert.equal(review.inspect(initial).linked,5000);
  const reopened=files.open(files.save(plan(initial)),now).project.rows;
  const restored=reverse(reopened);
  assert.equal(review.inspect(restored).linked,5000);
  assert.deepEqual(restored.map(r=>r.id),rows.map(r=>r.id));
  // Per four rows, 5 + 6 cents at a Standard price and 10 + 12 cents
  // at a Confidential price. Windows and logging decisions stay open.
  assert.equal(model.calculate(plan(restored)).total,2500*33);
  assert.equal(review.inspect(restored).open,10000);
  assert.throws(()=>paste([...lines,standardGroup],selected),/10,000/);
});
