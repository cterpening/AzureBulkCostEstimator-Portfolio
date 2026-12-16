"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const regions=require("./docs/plan-regions.js");
const model=require("./docs/plan-model.js");
const files=require("./docs/plan-files.js");
const retail=require("./docs/plan-retail.js");
const sheet=require("./docs/plan-sheet.js");
const answers=require("./docs/plan-answers.js");
const review=require("./docs/plan-review.js");
const imports=require("./docs/plan-import.js");
const project=rows=>({name:"Locations",rows,budget:null});
const vm=(id,region="",extra={})=>({id,region,name:"Fictional host",service:"Virtual Machines",
  unit:"hour",sku:"Standard_D2s_v5",quantity:2,usage:5,included:0,rate:0.25,source:"manual",...extra});

test("every listed location accepts the display name and code without inventing nearby matches",()=>{
  const {entries}=regions;
  assert.equal(new Set(entries.map(r=>r.code)).size,71);
  assert.equal(entries.filter(r=>r.cloud==="Public").length,60);
  assert.equal(entries.filter(r=>r.cloud==="Public"&&r.status==="Restricted").length,8);
  assert.equal(entries.filter(r=>r.status==="Preview").length,2);
  for (const r of entries) {
    assert.equal(regions.canonical(r.name.toUpperCase()),r.code);
    assert.equal(regions.find(r.code),r);
    assert.ok(regions.note(r.code).includes(r.name));
    assert.ok(regions.options().includes('value="'+r.code+'"'));
    if(r.status) assert.ok(regions.note(r.name).includes(r.status));
  }
  for(const label of ["US East","westus40","x-job","East US (DR)","Global","Zone 1","Nonregional"]) {
    assert.equal(regions.canonical(label),label);
    assert.equal(regions.find(label),undefined);
  }
  assert.throws(()=>regions.destination("=A7"),/formula/);
  for(const label of regions.billing) assert.throws(()=>regions.destination(label),/billing/);
});

test("all names return from list, CSV and editable sheets by ID without losing the source line",()=>{
  const lines=regions.entries.map(r=>"4 VMs | "+r.name+" | Standard_D2s_v5 | hour");
  const draft=sheet.prepare(lines.join("\n"));
  let i=0;
  const plan=sheet.build(draft,new Map(),new Map(),()=>"vm-"+i++);
  const codes=regions.entries.map(r=>r.code);
  assert.deepEqual(plan.review.map(r=>r.original),lines);
  assert.deepEqual(plan.rows.map(r=>r.region),codes);
  const {headers,records}=sheet.inventory(plan);
  const col=headers.indexOf("Region");
  records.forEach((record,j)=>record[col]=regions.entries[j].name);
  const data=imports.csv(files.csvTable(headers,records));
  const results=answers.review([],data[0].cells,data.slice(1).reverse());
  assert.deepEqual(results.additions.map(r=>r.region),codes.slice().reverse());
  assert.deepEqual(results.additions.map(r=>r.id),plan.rows.map(r=>r.id).reverse());
  const csv=imports.csv("Service,Region\n"+regions.entries.map(r=>"VM,"+r.name).join("\n"));
  assert.deepEqual(imports.convert(csv.slice(1),imports.guess(csv[0].cells)).rows.map(r=>r.region),codes);
  assert.deepEqual(files.open(files.save(project(plan.rows))).project.rows,plan.rows);
});

test("retail requests separate every public location and reject an otherwise identical response from another region",()=>{
  const rule=retail.rules.find(r=>!r.global&&!r.zone&&!r.thresholds&&!r.multiplier);
  const rows=regions.entries.filter(r=>r.cloud==="Public").map(({code},i)=>vm(String(i),code,{sku:rule.sku,service:rule.service,unit:rule.unit,rate:null,source:"missing"}));
  assert.equal(retail.makeRequests(rows.concat(rows)).meters.length,rows.length);
  const now=Date.UTC(2026,0,1);
  for (const [i,row] of rows.entries()) {
    const url=new URL(retail.url(retail.request(row)));
    assert.ok(url.searchParams.get("$filter").includes("armRegionName eq '"+row.region+"'"));
    const item={serviceName:rule.apiService, productName:rule.product, skuName:rule.apiSku,
      meterName:rule.meter, unitOfMeasure:rule.apiUnit, meterId:"a0000000-1234-5678-9abc-0123456789ab",
      isPrimaryMeterRegion:true,armRegionName:row.region,effectiveStartDate:"2025-09-01T00:00:00Z",
      retailPrice:0.25,unitPrice:0.25,tierMinimumUnits:0,currencyCode:"USD",type:"Consumption"};
    const read=()=>retail.read(row,JSON.stringify({Items:[item],Count:1,NextPageLink:null,
      BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"}),now);
    assert.equal(read().rate,0.25);
    item.armRegionName=rows[(i+1)%rows.length].region;
    assert.throws(read,/region/);
  }
});

test("keep noncommercial locations and authorized quotes off Commercial Cloud lookups",()=>{
  const services=require("./docs/plan-services.js");
  const checkedAt="2026-11-12T12:00:00Z", now=Date.parse(checkedAt);
  const matchedMeter="11111111-2222-4333-8444-555555555555";
  const locations=regions.entries.filter(r=>r.cloud!=="Public");
  const quotes=locations.map(({code},i)=>vm("vm"+i,code,{quoteRef:"Authorized pricing"}));
  assert.equal(quotes.length,11);
  const saved=files.open(files.save(project(quotes)),now).project;
  assert.deepEqual(saved.rows,quotes);
  assert.equal(model.calculate(saved).total,2750);
  const drafts=quotes.map(({quoteRef,...row})=>({...row,source:"missing",rate:null}));
  assert.equal(retail.groups(drafts).unsupported.length,11);
  assert.equal(retail.groups(drafts).ready.length,0);
  for(const row of drafts) {
    const denied=/Commercial Cloud.*authorized USD quote/;
    assert.throws(()=>services.query(row.region,row.sku),denied);
    assert.throws(()=>services.readQuote("{}",row.region,row.sku,now),denied);
    assert.throws(()=>retail.request({...row,service:"Managed Disks",sku:"P10 LRS",unit:"disk-month"}),denied);
    assert.throws(()=>retail.request({...row,meterId:matchedMeter}),denied);
    assert.throws(()=>retail.url({region:row.region,meterId:matchedMeter}),denied);
  }
  const old=drafts.map(row=>({...row,source:"lookup",rate:0.1,checkedAt,matchedMeter}));
  const held=files.open(files.save(project(old)),now).project;
  assert.ok(held.rows.every(row=>row.rate===null && row.previousRate.reason==="unverified"));
  assert.equal(model.calculate(held).total,null);
});

test("default only fills missing regional locations and preserves source regions and billing labels",()=>{
  const draft=sheet.prepare("VM\nVM | East US 2\nVM | Global\nVM | Private zone");
  let id=0;
  const build=code=>sheet.build(draft,new Map(),new Map(),()=>String(++id),code);
  const a=build("UK South"),b=build("West Europe");
  assert.deepEqual(a.rows.map(r=>r.region),["uksouth","eastus2","Global","Private zone"]);
  assert.deepEqual(b.rows.map(r=>r.region),["westeurope","eastus2","Global","Private zone"]);
  assert.deepEqual(b.rows.map(r=>r.id),a.rows.map(r=>r.id));
  assert.throws(()=>build("Nonregional"),/billing/);
});

test("10,000 selected rows preserve identities, prices go on hold and exclusions reopen only where the region changed",()=>{
  const source=Array.from({length:10000},(_,i)=>vm("m"+i,i%2?"eastus":"",{origin:"List line "+(i+1)}));
  const original=review.apply(source,source.slice(0,2).map(r=>({id:r.id,label:"Managed disks",reason:"Ephemeral only"})));
  const ids=new Set(original.filter(r=>!r.region).map(r=>r.id));
  const {rows,changed,held,skipped}=regions.move(original,ids,"East US 2");
  assert.deepEqual([changed,held,skipped],[5000,5000,0]);
  assert.deepEqual(rows.map(r=>[r.id,r.origin]),source.map(r=>[r.id,r.origin]));
  assert.deepEqual(rows[0].previousRate,{source:"manual",rate:0.25,reason:"meter"});
  assert.equal(rows[1],original[1]);
  assert.equal(original[0].region,"");
  const plan=model.calculate(project(rows)), groups=regions.breakdown(plan);
  assert.equal(plan.total,null);
  assert.equal(groups.length,2);
  assert.deepEqual(groups.map(g=>[g.region,g.count,g.missing,g.known,g.open]),[
    ["eastus",5000,0,1250000,24999],["eastus2",5000,5000,0,25000]]);
});

test("region moves never split tier groups, replace protected locations or carry forward sample, free or retail prices",()=>{
  const a=vm("a","eastus",{scope:"monthly",rate:0,bands:"15=0.1"});
  const b={...a,id:"b",scope:"Monthly"};
  assert.throws(()=>regions.move([a,b],new Set(["a"]),"westus"),/split/);
  const source=[a,b,vm("vm","eastus",{source:"lookup",checkedAt:"2026-01-01T00:00:00Z"}),
    vm("example","eastus",{source:"sample"}),vm("zero","eastus",{rate:0}),
    ...regions.billing.map((region,i)=>vm("protected"+i,region))];
  const pinned=retail.rules.filter(r=>r.global===true || r.zone);
  source.push(...pinned.map((r,i)=>vm("rule"+i,"",{service:r.service,sku:r.sku,unit:r.unit})));
  const moved=regions.move(source,new Set(source.map(r=>r.id)),"North Europe");
  assert.equal(moved.changed,5);
  assert.equal(moved.held,5);
  assert.equal(moved.skipped,regions.billing.length+pinned.length);
  assert.equal(moved.rows[0].previousRate.bands,"15=0.1");
  assert.equal(moved.rows[2].previousRate.checkedAt,source[2].checkedAt);
  assert.equal(moved.rows[3].previousRate.source,"sample");
  assert.equal(moved.rows[4].previousRate.rate,0);
  assert.deepEqual(moved.rows.slice(5),source.slice(5));
  assert.equal(regions.breakdown(model.calculate(project([a,b])))[0].known,50);
});
