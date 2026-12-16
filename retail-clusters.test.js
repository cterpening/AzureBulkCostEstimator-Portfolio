"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("./docs/retail-clusters.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const review = require("./docs/plan-review.js");
const files = require("./docs/plan-files.js");
const sheet = require("./docs/plan-sheet.js");

// All prices, meter IDs and usage below are fictional.
const checkedAt = "2026-01-01T00:00:00Z";
const now = Date.parse(checkedAt);
const id = n => "fadab123-1234-4567-8abc-00000000000" + n;
const row = (name, service, sku, unit, quantity, usage, extra={}) => ({
  id:name, name, region:"eastus", service, sku, unit, quantity, usage,
  included:0, rate:null, source:"missing", ...extra
});
const project = rows => ({name:"Cluster example", budget:null, rows});

function response(n, serviceName, productName, skuName, meterName, prices, armRegionName="eastus") {
  const Items = prices.map(([tierMinimumUnits, price]) => ({
    meterId:id(n), serviceName, productName, skuName, meterName, unitOfMeasure:"1 Hour", armRegionName,
    isPrimaryMeterRegion:true, type:"Consumption", currencyCode:"USD", effectiveStartDate:checkedAt,
    tierMinimumUnits, retailPrice:price, unitPrice:price
  }));
  return {Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"};
}

test("HDInsight prices each role by node-hours, with no VM or core multiplier", () => {
  const service = "HDInsight";
  const rows = [
    row("workers", service, "E8ads v5", "node-hour", 4, 3.5),
    row("heads", service, "E4as v4", "head node-hour", 2, 3.5, {parentService:service}),
    row("coordination", service, "A4 v2", "ZooKeeper node-hour", 3, 3.5, {parentService:service})
  ];
  const pages = [
    response(1, service, "HDInsight Eadsv5 Series", "E8ads v5", "E8ads v5", [[0,1.5]]),
    response(2, service, "HDInsight Eav4/Easv4 Series", "E4a v4/E4as v4", "E4a v4/E4as v4", [[0,0.5]]),
    response(3, service, "HDInsight Av2 Series", "A4 v2", "A4 v2", [[0,0.2]])
  ];
  const priced = rows.map((r, i) => ({...r, ...retail.read(r, JSON.stringify(pages[i]), now)}));
  const grouped = model.calculate(project(priced));
  assert.deepEqual(grouped.rows.map(r => [r.id,r.cost]), [["workers",2100],["heads",350],["coordination",210]]);
  assert.equal(grouped.total, 2660);
  assert.throws(() => retail.read(rows[1], JSON.stringify(pages[0]), now));
  assert.throws(() => retail.request({...rows[1], sku:"F4s v2"}));
  assert.throws(() => retail.request({...rows[2], sku:"A1"}));
  assert.equal(rules.filter(r => r.service===service).length, 39);
});

const stream = "Stream Analytics";
const standard = row("jobs", stream, "Standard V2", "SU-hour", 2, 730, {scope:"Job group"});
const cluster = row("cluster", stream, "Dedicated V2", "cluster SU-hour", 1, 12*730, {scope:"Cluster group"});
const jobPage = () => response(4, stream, stream, "Standard V2", "Standard V2 Streaming Unit/Job",
  [[5840,0.25],[0,1],[730,0.5]]);

test("Stream Analytics applies both monthly boundaries once across jobs and separately on a cluster", () => {
  const rows = [standard, {...standard,id:"batch",quantity:1,usage:4440},
    {...standard,id:"fractional",quantity:1,usage:300/3}, cluster];
  const pages = [jobPage(), response(5, stream, stream, "Dedicated V2", "Dedicated V2 Streaming Unit/Job",
    [[0,0.5],[5840,0.125],[730,0.25]])];
  const {meters} = retail.makeRequests(rows);
  assert.equal(meters.length, 2);
  const results = meters.map((req,i) => retail.select(req, pages[i], checkedAt, now));
  const preview = retail.preview(rows, {kind:retail.resultsKind,results}, now);
  const priced = retail.apply(rows, preview.matched, now);
  const estimate = model.calculate(project(priced));
  assert.deepEqual(estimate.pricingGroups.map(g => [g.units,g.cost]), [["6000",332500],["8760",200750]]);
  assert.equal(estimate.total, 533250);
  assert.deepEqual(files.open(files.save(project(priced)), now).project.rows, priced);
  assert.throws(() => retail.request({...cluster,unit:standard.unit}));
  assert.throws(() => retail.read({...standard,scope:""}, JSON.stringify(jobPage()), now));
  assert.throws(() => retail.read(standard, JSON.stringify(pages[1]), now));
});

test("a pasted cluster inventory keeps charge links, separate scopes and unanswered quantities", () => {
  const input = [
    "1 HDInsight | eastus | E8ads v5",
    "1 Stream Analytics | eastus | Standard V2 | SU-hour | | Job group",
    "1 Stream Analytics | eastus | Dedicated V2 | cluster SU-hour | | Cluster group",
    "1 Data Explorer | Global | Production engine markup"
  ].join("\n");
  const selected = new Map([
    ["HDInsight",new Set(["Spark head nodes","Spark coordination nodes"])],
    [stream,new Set(["Event Hubs input"])]
  ]);
  let i = 0;
  const draft = sheet.build(sheet.prepare(input), new Map(), selected, () => "line-" + ++i);
  const rows = draft.rows;
  assert.deepEqual(rows.map(r => r.unit), [
    "node-hour","head node-hour","ZooKeeper node-hour","SU-hour","throughput unit-hour",
    "cluster SU-hour","throughput unit-hour","vCore-hour"
  ]);
  assert.equal(review.inspect(rows).linked, 4);
  assert.deepEqual(review.choices(rows[5]), review.choices(rows[3]));
  assert.match(draft.review[5].hint, /12/);
  assert.equal(rows[3].scope, "Job group");
  assert.equal(rows[5].scope, "Cluster group");
  assert.equal(retail.makeRequests(rows).meters.length, 4);
  assert.ok(rows.every(r => r.quantity===null && r.usage===null && r.rate===null));
});

test("Stream Analytics rejects incomplete, changed or mixed tier evidence", () => {
  const page = jobPage();
  const [last,base,middle] = page.Items;
  for (const Items of [[base,middle],[base,middle,{...last,tierMinimumUnits:5841}],
    [base,middle,{...last,meterId:id(5)}],[base,middle,{...last,armRegionName:"westus"}]]) {
    assert.throws(() => retail.read(standard, JSON.stringify({...page,Items,Count:Items.length}), now));
  }
});

test("10,000 jobs use one price query and independent schedules at 730, 5840 and 6860 SU-hours", () => {
  const rows = Array.from({length:10000}, (_,i) => ({
    ...standard, id:"job-" + i, quantity:1, usage:i<6570 ? 1 : 2,
    scope:i<730 ? "Account A" : i<6570 ? "Account B" : "Account C"
  }));
  const {meters} = retail.makeRequests(rows);
  assert.deepEqual(meters, [{service:stream,sku:"Standard V2",unit:"SU-hour",region:"eastus"}]);
  const result = retail.select(meters[0], jobPage(), checkedAt, now);
  const preview = retail.preview(rows, {kind:retail.resultsKind,results:[result]}, now);
  const priced = retail.apply(rows, preview.matched, now);
  const estimate = model.calculate(project(priced));
  assert.deepEqual(estimate.pricingGroups.map(g => [g.units,g.cost]),
    [["730",73000],["5840",328500],["6860",354000]]);
  const byId = new Map(estimate.rows.map(r => [r.id,r.cost]));
  assert.equal(byId.size, 10000);
  const reversed = model.calculate(project(priced.reverse()));
  assert.equal(reversed.total, 755500);
  for (const r of reversed.rows) assert.equal(r.cost, byId.get(r.id));
});

test("Data Explorer accepts only Global production engine markup per vCore-hour", () => {
  const markup = row("engine", "Data Explorer", "Production engine markup", "vCore-hour", 1, 2*8*3.5, {region:"Global"});
  const api = "Azure Data Explorer";
  const page = response(6, api, api, "Standard", "Standard Engine Cluster Markup", [[0,0.25]], "Global");
  const quote = retail.read(markup, JSON.stringify(page), now);
  assert.equal(model.calculate(project([{...markup,...quote}])).total, 1400);
  assert.throws(() => retail.request({...markup,region:"eastus"}));
  assert.throws(() => retail.request({...markup,sku:"Development"}));
  for (const patch of [{isPrimaryMeterRegion:false},{unitOfMeasure:"1 Month"},{armRegionName:"eastus"}]) {
    const wrong = {...page,Items:[{...page.Items[0],...patch}]};
    assert.throws(() => retail.read(markup, JSON.stringify(wrong), now));
  }
});
