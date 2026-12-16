"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const databaseRules = require("./docs/retail-databases.js");
const { profiles } = require("./docs/plan-services.js");
const components = require("./docs/plan-components.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");

const pg = "PostgreSQL Flexible Server", mysql = "MySQL Flexible Server";
const pgApi = "Azure Database for PostgreSQL", myApi = "Azure Database for MySQL";
const now = Date.parse("2026-04-01T00:00:00.000Z");
const checkedAt = new Date(now).toISOString();
const plan = rows => ({ name: "Synthetic databases", rows, budget: null });

function row(service, sku = profiles[service].sku, unit = profiles[service].unit, region = "eastus") {
  return { id: "db", name: service, service, sku, unit, region, quantity: 1, usage: 100, included: 0,
    rate: null, source: "missing" };
}

// Fictional prices. Spell the expected public identifiers independently of
// the selector so changes to a family or meter cannot pass by construction.
function page(serviceName, productName, skuName, meterName, unitOfMeasure, rate, armRegionName = "eastus") {
  const item = { serviceName, productName, skuName, meterName, unitOfMeasure, armRegionName,
    effectiveStartDate: "2026-01-01T00:00:00Z", unitPrice: rate, retailPrice: rate, tierMinimumUnits: 0,
    meterId: "123abcde-1234-4bcd-b123-000000000001", isPrimaryMeterRegion: true, type: "Consumption", currencyCode: "USD" };
  return { BillingCurrency: "USD", CustomerEntityType: "Retail", CustomerEntityId: "Default",
    NextPageLink: null, Count: 1, Items: [item] };
}
const quote = (input, response) => retail.read(input, JSON.stringify(response), now);

test("the offline database catalog contains distinct, immutable SKU and unit choices without prices", () => {
  const sandbox = {};
  runInNewContext(readFileSync(require.resolve("./docs/retail-databases.js"), "utf8"), sandbox);
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.RetailDatabases)), databaseRules);
  assert.ok(Object.isFrozen(databaseRules));
  const keys = new Set();
  for (const rule of databaseRules) {
    const { service, sku, unit } = rule;
    assert.ok(Object.isFrozen(rule));
    assert.ok(retail.options(service).includes(rule));
    assert.ok(unit === profiles[service].unit || components[service]?.some(m => !m.service && m.unit === unit) ||
      (service === "Cosmos DB" && unit === "million RUs"), service + " / " + unit);
    assert.ok(!Object.hasOwn(rule, "rate") && !Object.hasOwn(rule, "retailPrice"));
    const key = JSON.stringify([service, sku, unit]);
    assert.ok(!keys.has(key), key);
    keys.add(key);
    if (service === "Managed Redis") {
      assert.equal(rule.multiplier ?? 1, sku.endsWith(", high availability") ? 2 : 1, key);
      assert.equal(rule.apiUnit, "1 Hour", key);
      assert.equal(rule.meter, rule.apiSku + " Cache Instance", key);
    } else if (service==="DocumentDB" && unit==="node-hour") {
      const cores={M10:1,M20:1,M25:1,M30:2,M40:4,M50:8,M60:16,M80:32,M200:64};
      assert.equal(rule.multiplier??1,cores[sku]);
      assert.equal(rule.apiUnit,"1 Hour");
      assert.equal(rule.productId,"DZH318Z0J95H");
    } else if (rule.multiplier) {
      assert.equal(rule.apiSku, "1 vCore", key);
      assert.equal(rule.apiUnit, "1 Hour", key);
      assert.equal(Number(sku.match(/\d+(?= vCores)|(?<=[A-Z])\d+/)[0]), rule.multiplier, key);
    }
  }
});

test("flexible servers turn an explicit core price into one server-hour and keep a single B1ms intact", () => {
  const burstable = page(pgApi, pgApi + " Flexible Server Burstable Batsv2", "1 vCore", "1 vCore", "1 Hour", 0.125);
  const small = page(myApi, myApi + " Flexible Server Burstable BS Series Compute", "B1MS", "B1MS", "1 Hour", 0.125);
  const primary = row(pg), replica = row(mysql);
  const rows = [
    { ...primary, ...quote(primary, burstable), quantity: 2 },
    { ...replica, ...quote(replica, small), id: "mysql" }
  ];
  assert.deepEqual(rows.map(r => r.rate), [0.25, 0.125]);
  assert.equal(model.calculate(plan(rows)).total, 6250);
  assert.throws(() => quote(primary, small), /differs/);
  const large = row(pg, "General Purpose D128s v6");
  const p = page(pgApi, pgApi + " Flexible Server General Purpose Dsv6 Series Compute", "1 vCore", "1 vCore", "1 Hour", 0.000000011);
  assert.equal(quote(large, p).rate, 0.000001408);
  p.Items[0].skuName = "128 vCore";
  assert.throws(() => quote(large, p), /differs/);
});

test("SQL compute reuses one raw meter across sizes and counts separate licensed core-hours once", () => {
  const gp = "SQL Database Single/Elastic Pool General Purpose";
  const inputs = [
    row("SQL Database", "General Purpose Gen5, 2 vCores, compute only"),
    { ...row("SQL Elastic Pool", "General Purpose Gen5, 8 vCores, compute only"), id: "pool" }
  ];
  const requests = inputs.map(retail.request);
  assert.equal(retail.url(requests[0]), retail.url(requests[1]));
  const compute = page("SQL Database", gp + " - Compute Gen5", "1 vCore", "vCore", "1 Hour", 0.125);
  const first = retail.select(requests[0], compute, checkedAt, now);
  const results = [first, { ...first, request: requests[1] }];
  const preview = retail.preview(inputs, { kind: retail.resultsKind, results }, now);
  const priced = retail.apply(inputs, preview.matched, now);
  assert.deepEqual(priced.map(r => r.rate), [0.25, 1]);
  const software = row("SQL Database", "General Purpose SQL Server license", "licensed vCore-hour", "Global");
  const license = page("SQL Database", gp + " - SQL License", "vCore", "vCore", "1 Hour", 0.01, "Global");
  const entitlement = { ...software, ...quote(software, license), quantity: 10, id: "licenses" };
  assert.equal(model.calculate(plan([...priced, entitlement])).total, 13500);
  assert.throws(() => retail.request({ ...software, region: "eastus" }), /Global/);
  assert.throws(() => quote(inputs[0], license), /region/);
  const instance = row("SQL Managed Instance", "Business Critical Gen5, 8 vCores, compute only");
  const managed = page("SQL Managed Instance", "SQL Managed Instance Business Critical - Compute Gen5",
    "1 vCore", "vCore", "1 Hour", 0.3);
  assert.equal(quote(instance, managed).rate, 2.4);
  assert.throws(() => quote(instance, compute), /differs/);
});

test("data storage cannot silently take a backup, retention, or different byte unit price", () => {
  const postgres = row(pg, "Premium SSD v2 storage", "GiB-month of data");
  const ssd = page(pgApi, pgApi + " Flex Server Storage", "Premium SSD v2 Storage",
    "Premium SSD v2 Storage Data Stored", "1 GiB/Month", 0.125);
  assert.equal(quote(postgres, ssd).rate, 0.125);
  ssd.Items[0].unitOfMeasure = "1 GB/Month";
  assert.throws(() => quote(postgres, ssd), /differs/);
  const backup = row("SQL Elastic Pool", "PITR backup ZRS", "GB-month of backup");
  const pitr = page("SQL Database", "SQL Database Single/Elastic Pool PITR Backup Storage", "Backup ZRS",
    "ZRS Data Stored", "1 GB/Month", 0.02);
  assert.equal(quote(backup, pitr).rate, 0.02);
  pitr.Items[0].productName = "SQL Database - LTR Backup Storage";
  assert.throws(() => quote(backup, pitr), /differs/);
});

test("serverless request units and two-node Standard caches keep their native charging basis", () => {
  const requests = row("Cosmos DB", "Serverless", "million RUs");
  const responses = page("Azure Cosmos DB", "Azure Cosmos DB serverless", "RUs", "1M RUs", "1M", 0.6);
  const cache = row("Cache for Redis");
  const standard = page("Redis Cache", "Azure Redis Cache Standard", "C1", "C1 Cache Instance", "1 Hour", 0.5);
  assert.equal(model.calculate(plan([
    { ...requests, ...quote(requests, responses), usage: 2.5 },
    { ...cache, ...quote(cache, standard), id: "cache" }
  ])).total, 5150);
  for (const service of ["Cosmos DB", "SQL Database", "SQL Managed Instance", "SQL Elastic Pool"]) {
    assert.throws(() => retail.request(row(service)), /quote/, service);
  }
});

test("DocumentDB combines an M30 quote with regional storage by billed shard, leaving compute pending without a quote",()=>{
  const review = require("./docs/plan-review.js");
  const files = require("./docs/plan-files.js");
  const answers = require("./docs/plan-answers.js");
  const {csv} = require("./docs/plan-import.js");
  // Three primary nodes plus their three billed standbys. Six 512 GiB
  // volumes, no extra copies for the storage service's own redundancy.
  const compute = {...row("DocumentDB"),quantity:6,usage:720};
  const storage = {...row("DocumentDB","General Purpose Storage","GiB-month of data"),id:"data",quantity:6,usage:512};
  const data = page("Azure Cosmos DB","Azure DocumentDB","General Purpose Storage",
    "General Purpose Storage Data Stored","1 GB/Month",0.125);
  const price = quote(storage,data);
  assert.equal(price.rate,0.125);
  assert.throws(()=>quote(compute,data),/Product|SKU/);
  for (const bad of [{skuName:"General Purpose Storage Free"},{meterName:"Backup LRS Data Stored"},
      {productName:"Azure Cosmos DB"},{unitOfMeasure:"1 GB"},{armRegionName:"westus"}]) {
    assert.throws(()=>quote(storage,{...data,Items:[{...data.Items[0],...bad}]}));
  }
  const rows = review.apply([compute,{...storage,...price}],[{
    id:compute.id,label:"General purpose storage",link:storage.id
  }]);
  assert.equal(model.calculate(plan(rows)).total,null);
  assert.equal(model.calculate(plan(rows)).known,38400);
  rows[0]={...rows[0],source:"manual",rate:0.25,quoteRef:"Fictional per-node quote"};
  const project=files.open(files.save(plan(rows)),now).project;
  const sheet=files.inventory(project,true,true);
  const [head,...body]=csv(files.csvTable(sheet.headers,sheet.records.reverse()));
  const restored=answers.apply(answers.review(project.rows,head.cells,body,now),[],now);
  assert.deepEqual(restored,rows);
  assert.equal(review.inspect(restored).linked,1);
  assert.equal(model.calculate(plan(restored)).total,146400);
  assert.equal(model.calculate(files.open(files.save(project),now+86400000).project).total,null);
});

test("Managed Redis PAYG pairs use one base meter per size with explicit whole-cache pricing",()=>{
  const tiers = {
    "Memory Optimized":["M", "10 20 50 100 150 250 350 500 700 1000 1500 2000"],
    "Balanced":["B", "0 1 3 5 10 20 50 100 150 250 350 500 700 1000"],
    "Compute Optimized":["X", "3 5 10 20 50 100 150 250 350 500 700"],
    "Flash Optimized":["A", "250 500 700 1000 1500 2000 4500"]
  };
  const drafts=[], results=[], urls=new Set();
  for (const [tier,[prefix,sizes]] of Object.entries(tiers)) for(const size of sizes.split(" ")){
    const name=prefix+size, product="Azure Managed Redis - "+tier;
    const response=page("Redis Cache",product,name,name+" Cache Instance","1 Hour",0.125);
    for (const ha of [false,true]){
      const sku=tier+" "+name+(ha?", high availability":", non-HA");
      const input={...row("Managed Redis",sku),id:"cache-"+drafts.length,quantity:3,usage:10.5};
      const req=retail.request(input);
      urls.add(retail.url(req));
      results.push(retail.select(req,response,checkedAt,now));
      drafts.push(input);
      assert.equal(quote(input,response).rate,ha?0.25:0.125);
      for(const wrong of [{productName:"Azure Redis Cache Standard"},{skuName:"X1"},
        {unitOfMeasure:"1 GB"},{meterName:name+" Shard"},{armRegionName:"westus"},{type:"Reservation"}]){
        assert.throws(()=>quote(input,{...response,Items:[{...response.Items[0],...wrong}]}));
      }
    }
  }
  assert.equal(urls.size,44);
  assert.equal(retail.options("Managed Redis").length,88);
  const review=retail.preview(drafts,{kind:retail.resultsKind,results:results.reverse()},now);
  assert.equal(review.matched.length,88);
  const rows=retail.apply(drafts,review.matched,now);
  const totals=model.calculate(plan(rows));
  assert.equal(totals.total,44*(394+788));
  assert.ok(totals.rows.every((r,i)=>r.cost===(i%2?788:394) && r.billed===31.5));
  for (const sku of ["B3","Balanced B3","Compute Optimized X1, high availability","Standard C1"]) {
    assert.throws(()=>retail.request(row("Managed Redis",sku)));
  }
});
