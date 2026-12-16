"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const model=require("./docs/plan-model.js");
const sheet=require("./docs/plan-sheet.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

// All rates and meter IDs are fictional.
const service="Microsoft Sentinel", region="eastus";
const start="2026-09-01T00:00:00Z", end="2026-09-01T00:50:00Z", now=Date.parse(start);
const plan=rows=>({name:"Fictional workspace",budget:null,rows});
const cost=(...rows)=>model.calculate(plan(rows)).total;
const base=(id,sku,unit,usage)=>({id,name:"Synthetic "+id,service,region,quantity:1,sku,unit,
  usage,included:0,rate:null,source:"missing"});
const analytics=base("analytics","Analytics pay-as-you-go","GB",60);
const retained=base("retained","Analytics retention after 90 days","GB-month analytics retention",180);
const notebook=base("notebook","Advanced Data Insights","compute-hour",32*3);
const build=base("build","Custom graph build","graph build-second",300);
const query=base("query","Custom graph query","billed graph query-second",60);
const workspace={...retained,id:"logs",service:"Log Analytics",unit:"GB-month of interactive retention",
  sku:"Analytics Logs interactive retention"};
const price=(row,...Items)=>({...row,...retail.read(row,JSON.stringify({Items,Count:Items.length,
  NextPageLink:null,BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"}),now)});
const api=(i,sku,rate)=>({serviceName:"Sentinel",productName:"Sentinel",productId:"DZH318Z0CF6H",
  skuName:sku,meterName:sku,armRegionName:region,type:"Consumption",currencyCode:"USD",
  meterId:"12345678-0000-4000-8000-"+String(i).padStart(12,"0"),isPrimaryMeterRegion:true,
  unitOfMeasure:"1 Hour",tierMinimumUnits:0,unitPrice:rate,retailPrice:rate,
  effectiveStartDate:start,effectiveEndDate:end});
const primary={...api(1,"Analytics Logs",0.04),serviceName:"Log Analytics",productName:"Log Analytics",
  productId:"DZH318Z0BQD2",meterName:"Analytics Logs Data Retention",unitOfMeasure:"1 GB/Month",
  armRegionName:"Global"};
const local={...primary,armRegionName:region,isPrimaryMeterRegion:false};
const graph=api(2,"Graph",2.4), spark=api(3,"Advanced Data Insights",0.25);

test("Sentinel prices only billable interactive GB-months via the matching modern workspace meter",()=>{
  // Steady daily retention at 2 GB/day, 180 days Analytics and 365 total.
  // Days 1-90 included. Days 91-180 charged here. Only days 181-365 lake.
  const usage=days=>2*Math.max(0,days-90);
  for (const days of [31,90,91,180,730]) {
    const row=price({...retained,usage:usage(days)},primary,local);
    assert.equal(row.primaryRegion,"Global");
    assert.equal(row.matchedMeter,local.meterId);
    assert.equal(cost(row),usage(days)*4);
  }
  const distinct={...local,isPrimaryMeterRegion:true,meterId:api(4).meterId};
  assert.equal(price(retained,primary,distinct).primaryRegion,undefined);
  assert.equal(cost(price(retained,distinct)),720);
  const lake=base("lake","Data lake storage","compressed GB-month",6*(365-180)/6);
  const storage={...api(5,"Data lake storage",0.02),meterName:"Data lake storage Data Stored",unitOfMeasure:"1 GB/Month"};
  assert.equal(cost(price(lake,storage)),370);
  assert.throws(()=>price(retained,storage));
  assert.throws(()=>price(lake,primary,local));
  assert.throws(()=>price({...retained,included:90},primary,local));
  for (const pair of [[primary],[local],[primary,primary,local]]) assert.throws(()=>price(retained,...pair));
  for (const bad of [{meterId:api(6).meterId},{productId:"other"},{meterName:"Data Archive"},
    {unitOfMeasure:"1 GB"},{skuName:"Standard"},{effectiveStartDate:end},{effectiveEndDate:start},
    {retailPrice:1,unitPrice:1},{tierMinimumUnits:100},{serviceName:"Sentinel"},{armRegionName:"westus"}]) {
    assert.throws(()=>price(retained,primary,{...local,...bad}));
    assert.throws(()=>price(retained,local,{...primary,...bad}));
  }
});

test("graph elapsed seconds carry 49 or 6 cores once and queries have a per-operation minimum",()=>{
  const b=price(build,graph), q=price(query,graph), n=price(notebook,spark);
  assert.equal(b.priceUnits,3600);
  assert.equal(q.priceUnits,3600);
  assert.equal(b.rate,117.6);
  assert.equal(q.rate,14.4);
  assert.equal(cost(n,b,q),2400+980+24);
  assert.equal(cost(price({...build,usage:1},graph)),3);
  assert.equal(cost(price({...query,quantity:2},graph)),48);
  const combined={...query,quantity:2,usageBasis:"combined",usage:Math.max(10,60)+Math.max(90,60)};
  assert.equal(cost(price(combined,graph)),60);
  for (const row of [{...query,usage:59.99},{...combined,usage:119}]) {
    assert.throws(()=>price(row,graph),/60/);
    assert.equal(cost({...q,usage:row.usage,usageBasis:row.usageBasis,quantity:row.quantity}),null);
  }
  for (const row of [query,build]) {
    assert.throws(()=>price(row,spark));
    assert.throws(()=>price(row,{...graph,unitOfMeasure:"1 Second"}));
    assert.throws(()=>price({...row,included:1},graph));
    assert.throws(()=>price(row,{...graph,productId:"other"}));
  }
  assert.throws(()=>price(notebook,graph));
  assert.throws(()=>review.apply([analytics,b],[{id:analytics.id,label:"Data lake compute",link:b.id}]));
  assert.throws(()=>review.apply([analytics,{...b,unit:notebook.unit}],
    [{id:analytics.id,label:"Data lake compute",link:b.id}]));
});

test("shared workspace retention can be linked in either direction, overlapping ingestion needs review",()=>{
  const parent={...analytics,rate:1,source:"manual"};
  const link={id:analytics.id,label:"Extended analytics retention",link:workspace.id};
  for (const name of ["Log Analytics","Application Insights","Monitor"]) {
    const ws=price({...workspace,service:name},local,primary);
    const billed=price(retained,local,primary);
    const linked=review.apply([parent,ws],[link]);
    assert.equal(review.inspect(linked).linked,1);
    assert.equal(cost(...linked),6000+720);
    for (const bad of [{region:"westus"},{unit:"GB-month retained"},{sku:"Legacy"}]) {
      assert.throws(()=>review.apply([parent,{...ws,...bad}],[link]));
    }
    const ingest={...parent,id:"monitor",service:name,sku:"Analytics Logs PAYG (billing account)"};
    const reverse=review.apply([ingest,billed],[{id:ingest.id,label:"Interactive log retention",link:billed.id}]);
    assert.equal(review.inspect(reverse).linked,1);
    const rows=[parent,billed,ingest,ws];
    const overlaps=items=>review.inspect(items).items.filter(i=>i.overlap);
    const quoted={...ingest,sku:require("./docs/plan-services.js").profiles[name].sku};
    assert.equal(overlaps([parent,quoted]).length,1);
    assert.equal(overlaps([parent,{...quoted,sku:"Basic Logs ingestion without Sentinel"}]).length,0);
    const alerts=overlaps(rows);
    assert.deepEqual(alerts.map(i=>i.label).sort(),["Potential duplicate meter","Potential duplicate telemetry"]);
    const decided=review.apply(rows,alerts.map(i=>({id:i.row.id,label:i.label,reason:"Distinct workspaces"})));
    assert.ok(overlaps(decided).every(i=>i.state==="excluded"));
    assert.equal(overlaps([...decided.slice(0,3),{...ws,usage:181}]).filter(i=>i.state==="open").length,1);
    assert.equal(overlaps([parent,billed,{...ingest,region:"westus"},{...ws,region:"westus"}]).length,0);
  }
});

test("one pasted Sentinel workspace generates exact candidates and keeps readings blank",()=>{
  const draft=sheet.prepare("1 Microsoft Sentinel | eastus | Analytics pay-as-you-go | GB");
  const {rows}=sheet.build(draft,new Map(),new Map(),()=>"root");
  const additions=review.choices(rows[0]).map(({label},i)=>({id:"root",label,add:"draft-"+i}));
  const linked=review.apply(rows,additions);
  assert.equal(linked.length,9);
  assert.equal(review.inspect(linked).linked,8);
  assert.ok(linked.every(r=>r.region===region && r.usage===null && r.rate===null));
  assert.equal(retail.makeRequests(linked).meters.length,9);
});

test("sorted CSV and saved evidence preserve the selected role and hold expired or altered pricing",()=>{
  const rows=[price(retained,local,primary),price(query,graph),price(build,graph),price(notebook,spark)];
  const {headers,records}=files.inventory(plan(rows),true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(rows,head.cells,body,now);
  assert.equal(diff.unchanged.length,rows.length);
  assert.deepEqual(answers.apply(diff,[],now),rows);
  const saved=files.save(plan(rows));
  assert.deepEqual(files.open(saved,now).project.rows,rows);
  const expired=files.open(saved,Date.parse(end)).project.rows;
  assert.ok(expired.every(r=>r.rate===null && r.previousRate.reason==="expired"));
  const edited=JSON.parse(saved);
  delete edited.project.rows[0].primaryRegion;
  Object.assign(edited.project.rows[1],{unit:build.unit,sku:build.sku});
  edited.project.rows[2].priceUnits=730;
  const held=files.open(JSON.stringify(edited),now).project.rows;
  assert.ok(held.slice(0,3).every(r=>r.rate===null && r.previousRate.reason==="unverified"));
  assert.deepEqual(held[3],rows[3]);
});
