"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {run} = require("./lookup-prices.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const {csv} = require("./docs/plan-import.js");
const sheet = require("./docs/plan-sheet.js");
const review = require("./docs/plan-review.js");

const service = "Virtual Desktop";
const size = "Standard_D2s_v5";
const checkedAt = "2026-08-01T00:00:00.000Z";
const now = Date.parse(checkedAt);
const day = 86400000;
const plan = rows => ({name:"Fictional session hosts",budget:null,rows});
const host = (version,id="host") => ({
  service,id,name:"Session hosts",region:"eastus",sku:"Windows "+version+" "+size,unit:"VM-hour",
  quantity:2,usage:5,included:0,rate:null,source:"missing"
});
const page = (...Items) => ({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"});
const resultFile = results => ({kind:retail.resultsKind,results});
const base = {
  serviceName:"Virtual Machines",productName:"Virtual Machines Dsv5 Series",serviceFamily:"Compute",
  armSkuName:size,skuName:"D2s v5",meterName:"D2s v5",unitOfMeasure:"1 Hour",
  meterId:"11111111-1111-4111-8111-000000000001",armRegionName:"eastus",isPrimaryMeterRegion:true,
  currencyCode:"USD",tierMinimumUnits:0,type:"Consumption",effectiveStartDate:"2025-01-01T00:00:00Z",
  retailPrice:0.125,unitPrice:0.125
};
const windows = {...base,meterId:"11111111-1111-4111-8111-000000000002",
  productName:base.productName+" Windows",retailPrice:0.3,unitPrice:0.3};
const spot = {...base,meterId:"11111111-1111-4111-8111-000000000003",
  meterName:"D2s v5 Spot",skuName:"D2s v5 Spot",retailPrice:0.01,unitPrice:0.01};
const select = (input,...items) => retail.select(retail.request(input),page(...items),checkedAt,now);

test("only explicit Windows 10 and 11 session hosts map to the base hourly VM meter",()=>{
  for (const version of [10,11]) {
    const input = host(version);
    const req = retail.request(input);
    assert.deepEqual(req,{service,region:input.region,sku:input.sku,unit:"VM-hour"});
    const filter = new URL(retail.url(req)).searchParams.get("$filter");
    assert.ok(filter.includes("serviceName eq 'Virtual Machines'"));
    assert.ok(filter.includes("armSkuName eq 'Standard_D2s_v5'"));
    assert.doesNotMatch(filter,/Windows|Desktop/);
    const entry = select(input,spot,windows,base);
    assert.equal(entry.item.meterId,base.meterId);
    const quote = retail.read(input,JSON.stringify(page(spot,windows,base)),now);
    assert.equal(quote.rate,0.125);
    const {matched} = retail.preview([input],resultFile([entry]),now);
    assert.deepEqual(matched[0].quote,quote);
    const priced = retail.apply([input],matched,now);
    assert.equal(priced[0].sku,input.sku);
    assert.equal(priced[0].matchedMeter,base.meterId);
    assert.equal(model.calculate(plan(priced)).total,125);
    assert.ok(review.inspect(priced,now).items.some(i=>i.label==="External access" && i.state==="open"));
    for (const items of [[spot],[windows],[spot,windows],[base,base],[{...base,armSkuName:input.sku}],
      [{...base,armSkuName:"Standard_D4s_v5"}],[{...base,armRegionName:"westus"}],
      [{...base,unitOfMeasure:"1/Month"}],[{...base,type:"Reservation"}],[{...base,isPrimaryMeterRegion:false}]]) {
      assert.throws(()=>select(input,...items));
    }
    const bad = retail.preview([input],resultFile([{...entry,item:windows}]),now);
    assert.equal(bad.matched.length,0);
    assert.throws(()=>retail.apply([input],[{...matched[0],item:spot}],now));
    assert.throws(()=>retail.apply([host(version===10?11:10)],matched,now));
  }
});

test("unqualified, server and discounted host descriptions cannot activate a lookup or saved price",()=>{
  for (const sku of [size,"Session host compute","Windows Server "+size,"Windows Server 2022 "+size,
    "Windows 12 "+size,"windows 11 "+size,"Windows 11  "+size,"Windows 10 "+size+" Spot",
    "Windows 11 D2s v5","Windows 11 "+size+" Low Priority","Linux "+size]) {
    const input = {...host(11),sku};
    assert.throws(()=>retail.request(input),sku);
    assert.equal(retail.groups([input]).ready.length,0);
    assert.throws(()=>retail.read(input,JSON.stringify(page(base)),now));
    const copied = {...input,source:"lookup",checkedAt,matchedMeter:base.meterId,rate:0.125};
    const held = files.open(files.save(plan([copied])),now).project;
    assert.equal(held.rows[0].rate,null);
    assert.equal(model.calculate(held).total,null);
  }
  for (const patch of [{unit:"hour"},{region:"Global"},{region:"usgovvirginia"},{service:"DevTest Labs"}]) {
    assert.throws(()=>retail.request({...host(10),...patch}));
  }
  const manual = {...host(11),sku:"Windows Server "+size,source:"manual",rate:0.3,quoteRef:"Fictional quote"};
  assert.equal(model.calculate(files.open(files.save(plan([manual])),now).project).total,300);
});

test("schema 1 local evidence needs the bare ARM size and cannot change the saved host OS",()=>{
  const evidence = {schema:1,currency:"USD",region:"eastus",sku:size,compute:0.125,fetchedAt:checkedAt};
  for (const version of [10,11]) {
    const input = host(version);
    const read = (doc,time=now) => retail.read(input,JSON.stringify(doc),time);
    const quote = read(evidence);
    assert.equal(quote.rate,0.125);
    assert.equal(quote.matchedMeter,undefined);
    for (const patch of [{sku:input.sku},{sku:"Standard_D4s_v5"},{region:"westus"},{currency:"EUR"}]) {
      assert.throws(()=>read({...evidence,...patch}));
    }
    assert.throws(()=>read(evidence,now+day));
    assert.throws(()=>retail.read({...input,sku:size},JSON.stringify(evidence),now));
    const priced = {...input,...quote,source:"lookup"};
    const saved = files.save(plan([priced]));
    assert.deepEqual(files.open(saved,now).project.rows,[priced]);
    assert.equal(files.open(saved,now+day).project.rows[0].rate,null);
    const changed = JSON.parse(saved);
    changed.project.rows[0].sku=host(version===10?11:10).sku;
    assert.equal(files.open(JSON.stringify(changed),now).project.rows[0].rate,null);
  }
});

test("host aliases retain a count check and the offline helper fetches one URL for both OS labels and a VM",async t=>{
  const aliases = ["AVD","Azure Virtual Desktop","WVD","Microsoft.DesktopVirtualization/hostPools"];
  const draft = sheet.prepare(aliases.map(name=>"2 "+name+" | eastus | "+host(11).sku).join("\n"));
  for (let i=0;i<aliases.length;i++) {
    const {row,check} = sheet.resolve(draft,i);
    assert.equal(row.service,service);
    assert.equal(row.quantity,null);
    assert.ok(check);
  }
  const vm = {...host(10,"vm"),service:"Virtual Machines",unit:"hour",sku:size};
  const rows = [host(10,"a"),host(11,"b"),vm,host(11,"c")];
  const requests = retail.makeRequests(rows);
  assert.equal(requests.meters.length,3);
  const urls = new Set(requests.meters.map(req=>retail.url(req)));
  assert.equal(urls.size,1);
  assert.ok(!urls.has(retail.url({...vm,region:"westus"})));
  assert.ok(!urls.has(retail.url({...host(11),sku:"Windows 11 Standard_D4s_v5"})));

  // Supply a fake transport and a temporary fixture to the actual CLI.
  const root = await fs.realpath(os.tmpdir());
  const cwd = await fs.mkdtemp(path.join(root,"avd-offline-"));
  t.after(async()=>{
    assert.equal(path.dirname(cwd),root);
    await fs.rm(cwd,{recursive:true,force:true});
  });
  await fs.writeFile(path.join(cwd,"requests.json"),JSON.stringify(requests));
  const calls = [];
  const code = await run(["requests.json"],{cwd,log:()=>{},wait:async()=>{},
    fetchPage:async url=>{calls.push(url.href);return Response.json(page(spot,windows,base));}});
  assert.equal(code,0);
  assert.deepEqual(calls,[...urls]);
  const file = JSON.parse(await fs.readFile(path.join(cwd,".price-cache","azure-results.json"),"utf8"));
  assert.deepEqual(file.results.map(r=>r.request),requests.meters);
  assert.equal(new Set(file.results.map(r=>r.checkedAt)).size,1);
  const fetched = Date.parse(file.results[0].checkedAt);
  const review = retail.preview(rows,file,fetched);
  assert.equal(review.matched.length,3);
  const priced = retail.apply(rows,review.matched,fetched);
  assert.deepEqual(priced.map(r=>r.sku),rows.map(r=>r.sku));
  assert.equal(model.calculate(plan(priced)).total,500);
});

test("10,000 hosts retain OS labels, IDs and combined hours through a reversed priced CSV",()=>{
  const rows = Array.from({length:10000},(_,i)=>i%2?
    {...host(11,"host-"+i),quantity:3,usage:18,usageBasis:"combined"}:host(10,"host-"+i));
  const requests = retail.checkRequests(retail.makeRequests(rows));
  assert.equal(requests.length,2);
  const results = requests.map(req=>select(req,base)).reverse();
  const preview = retail.preview(rows,resultFile(results),now);
  const priced = retail.apply(rows,preview.matched,now);
  const reopened = files.open(files.save(plan(priced)),now).project;
  const {headers,records} = files.inventory(reopened,true);
  const [header,...body] = csv(files.csvTable(headers,records.reverse()));
  const returned = answers.review(reopened.rows,header.cells,body,now);
  assert.equal(returned.unchanged.length,10000);
  const restored = answers.apply(returned,[],now);
  assert.deepEqual(restored,priced);
  assert.deepEqual(restored.map(r=>r.id),rows.map(r=>r.id));
  // A 2-host row at 5 hours each plus 18 combined hours on the next row.
  // A fictional $0.125/hour gives 350 cents per pair of rows.
  assert.equal(model.calculate(plan(restored)).total,5000*350);
});
