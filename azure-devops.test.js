"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

const now=Date.parse("2026-09-12T01:00:00Z");
const ends="2026-09-12T02:00:00Z";
const plan=rows=>({name:"Sample",budget:null,rows});
const devops="Azure DevOps", pipelines="Azure Pipelines", security="GitHub Advanced Security";
const line=(id,sku,unit,usage,service=devops)=>({
  id,name:"Example "+id,region:"Global",service,sku,unit,quantity:1,usage,included:0
});

// Independent synthetic rate card. No online or historical datasets.
function meter(id,productName,skuName,meterName,unitOfMeasure,rate,serviceName=devops) {
  return {serviceName,productName,skuName,meterName,unitOfMeasure,retailPrice:rate,unitPrice:rate,
    currencyCode:"USD",type:"Consumption",armRegionName:"Global",tierMinimumUnits:0,
    meterId:"11111111-1111-4111-8111-"+String(id).padStart(12,"0"),isPrimaryMeterRegion:true,
    effectiveStartDate:"2026-09-01T00:00:00Z",effectiveEndDate:ends};
}
function lookup(row,...Items) {
  const data={BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
    Items,Count:Items.length,NextPageLink:null};
  return {...row,...retail.read(row,JSON.stringify(data),now)};
}
const storage={...line("feed","Artifacts storage (constant 31 days)","GiB-month",1005),scope:"Organization"};
const steps=[[0,0.83],[8,0.51],[98,0.27],[998,0.13]].map(([tierMinimumUnits,rate])=>({
  ...meter(1,"Azure Artifacts","Standard","Standard Data Stored","1 GB/Month",rate),tierMinimumUnits
}));
const amount=rows=>model.calculate(plan(rows)).total;

test("Artifacts applies the organization grant once and moves paid breakpoints to gross GiB",()=>{
  const priced=lookup(storage,...steps.slice().reverse());
  assert.equal(priced.rate,0);
  assert.equal(priced.bands,"2=0.83 | 10=0.51 | 100=0.27 | 1000=0.13");
  const third=8*83+90*51, fourth=third+900*27;
  for (const [usage,cents] of [[1,0],[2,0],[3,83],[10,8*83],[11,8*83+51],[100,third],
    [101,third+27],[1000,fourth],[1005,fourth+5*13]]) {
    assert.equal(amount([{...priced,usage}]),cents);
  }
  const merged=[{...priced,usage:1},{...priced,id:"other",usage:1004,scope:"ORGANIZATION"}];
  const {rows,pricingGroups,total}=model.calculate(plan(merged));
  assert.equal(pricingGroups.length,1);
  assert.deepEqual(pricingGroups[0].tiers.map(t=>t.usage),["2","8","90","900","5"]);
  assert.equal(total,fourth+5*13);
  assert.equal(rows[0].cost+rows[1].cost,total);
  assert.deepEqual(retail.allowanceRisks(merged,now),[]);
  const split=[merged[0],{...merged[1],scope:"Another organization"}];
  assert.equal(retail.allowanceRisks(split,now).length,1);
});

test("Artifacts holds partial, fabricated, shifted, expired and mixed schedules",()=>{
  for (const edit of [{scope:""},{included:2},{region:"eastus"},{unit:"GB-month"}]) {
    assert.throws(()=>lookup({...storage,...edit},...steps));
  }
  for (const change of [{meterId:meter(7).meterId},{unitOfMeasure:"1 GiB/Month"},{tierMinimumUnits:1000},
    {skuName:"Basic"},{currencyCode:"CAD"},{effectiveStartDate:"2026-09-13T00:00:00Z"},
    {effectiveEndDate:"2026-09-12T01:59:59Z"},{effectiveEndDate:"2026-09-11T00:00:00Z"},
    {isPrimaryMeterRegion:false},{unitPrice:0.99},{retailPrice:0,unitPrice:0}]) {
    assert.throws(()=>lookup(storage,...steps.slice(0,3),{...steps[3],...change}));
  }
  assert.throws(()=>lookup(storage,...steps.slice(1)));
  assert.throws(()=>lookup(storage,...steps,steps[1]));
  assert.throws(()=>lookup(storage,...steps.map(i=>({...i,tierMinimumUnits:i.tierMinimumUnits+2}))));
  const verified=lookup(storage,...steps);
  const bad={...verified,bands:"8=0.51 | 98=0.27 | 998=0.13"};
  const [held]=files.open(files.save(plan([bad])),now).project.rows;
  assert.equal(held.rate,null);
  assert.equal(held.previousRate.reason,"unverified");
});

const paid=[
  [devops,"Basic after entitlements and 5 free seats","user","Azure Repos and Boards (Basic)","Basic","Basic User"],
  ["Test Plans","Basic + Test Plans after trial and entitlements","user","Azure Test Plans","Standard","Standard User"],
  ...["Microsoft-hosted","Self-hosted"].map(host=>[pipelines,host+" paid parallel job after grants","job",
    pipelines,host+" CI/CD",host+" CI/CD Concurrent Job"])
].map(([service,sku,unit,product,name,meterName],i)=>({
  day:line("daily-"+i,sku+" (daily)",unit+"-day",28,service),
  month:line("month-"+i,sku,unit+"-month",1,service),
  item:meter(i+2,product,name,meterName,"1/Month",1.07)
}));

test("day-based offers charge the net daily population at exactly 1/31 before cents rounding",()=>{
  for (const {day,month,item} of paid) {
    const priced=lookup(day,item);
    assert.equal(priced.rate,1.07);
    assert.equal(priced.priceUnits,31);
    assert.equal(amount([priced]),97); // 1.07 * 28/31
    assert.equal(amount([{...priced,usage:31}]),amount([lookup(month,item)]));
    assert.equal(amount([{...priced,usage:17,quantity:5000}]),Math.round(107*17*5000/31));
    assert.throws(()=>lookup({...day,usage:0.5},item));
    assert.throws(()=>lookup({...day,included:1},item));
    assert.throws(()=>lookup({...day,unit:month.unit},item));
    assert.throws(()=>lookup(day,{...item,unitOfMeasure:"1/Day"}));
    for(const edit of [{priceUnits:undefined},{priceUnits:730},{usage:0.25},{included:1}]) {
      const [held]=files.open(files.save(plan([{...priced,...edit}])),now).project.rows;
      assert.equal(held.rate,null);
    }
  }
});

const github=[
  ["Code Security (AzDO active committers)","Code Security committer-month",security,
    "Code Scanning for AzDO","Code Scanning for AzDO Committer","1/Month",1.25],
  ["Secret Protection (AzDO active committers)","Secret Protection committer-month",security,
    "Secret Scanning for AzDO","Secret Scanning for AzDO Committer","1/Month",0.85],
  ["Copilot code review (AzDO)","GitHub AI credit","GitHub Copilot for AzDO",
    "AI Credit for AzDO","AI Credit for AzDO GAC","1",0.02],
  ["Copilot Autofix (AzDO Code Security)","GitHub AI credit",security,
    "AI Credit for AzDO","AI Credit for AzDO GAC","1",0.03]
].map(([sku,unit,product,apiSku,name,measure,rate],i)=>({
  row:line("github-"+i,sku,unit,8),item:meter(i+6,product,apiSku,name,measure,rate,"GitHub")
}));

test("Azure Repos security and Copilot require the correct GitHub product, platform and active meter",()=>{
  const rows=github.map(({row,item},i)=>{
    assert.throws(()=>lookup(row,github[i^1].item));
    assert.throws(()=>lookup(row,{...item,serviceName:"Azure DevOps"}));
    assert.throws(()=>lookup(row,{...item,productName:security+" GHE"}));
    assert.throws(()=>lookup(row,{...item,skuName:"Advanced Security for AzDO"}));
    assert.throws(()=>lookup(row,{...item,armRegionName:"eastus"}));
    assert.throws(()=>lookup(row,{...item,effectiveStartDate:"2027-01-01T00:00:00Z"}));
    assert.throws(()=>lookup(row,{...item,effectiveEndDate:new Date(now).toISOString()}));
    assert.throws(()=>lookup(row,item,{...item,meterId:meter(40).meterId}));
    if (i>=2) assert.throws(()=>lookup({...row,included:1},item));
    return lookup(row,item);
  });
  assert.equal(amount(rows),8*(125+85+2+3));
  assert.equal(retail.makeRequests(github.map(({row})=>({...row,source:"missing",rate:null}))).meters.length,4);
  const agent=line("runner","GitHub-hosted Linux 8-core","agent-minute",20,pipelines);
  const runner=meter(10,pipelines,"Linux 8-core","Linux 8-core Job","1/Minute",0.031);
  assert.equal(amount([lookup(agent,runner)]),62);
  assert.throws(()=>lookup({...agent,included:1},runner));
  assert.throws(()=>lookup(agent,{...runner,skuName:"Linux ARM64 8-core"}));
  assert.throws(()=>lookup(agent,{...runner,serviceName:"GitHub",productName:"GitHub Actions"}));
});

test("DevOps retail and quoted rows retain separate meters, IDs, grouped tiers and divisors through CSV and plans",()=>{
  const quote={...line("legacy","Legacy security","bundled committer-month",6),rate:2.75,
    source:"manual",checkedAt:new Date(now).toISOString(),quoteRef:"Example agreement",quoteUntil:ends};
  const rows=[lookup(storage,...steps),...paid.flatMap(({day,month,item})=>[lookup(day,item),lookup(month,item)]),
    ...github.map(({row,item})=>lookup(row,item)),quote];
  const loaded=files.open(files.save(plan(rows)),now).project.rows;
  assert.deepEqual(loaded,rows);
  const {headers,records}=files.inventory(plan(loaded),true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(rows,head.cells,body,now);
  assert.equal(diff.unchanged.length,rows.length);
  const returned=answers.apply(diff,[],now);
  assert.deepEqual(returned.map(model.validateRow),rows.map(model.validateRow));
  const expired=files.open(files.save(plan(returned)),Date.parse(ends)).project.rows;
  assert.equal(amount(expired),null);
  assert.ok(expired.every((r,i)=>r.id===rows[i].id && r.rate===null && r.previousRate.reason==="expired"));
});
