"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const data = require("./docs/charges-data.js");
const model = require("./docs/plan-model.js");
const retail = require("./docs/plan-retail.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const {apply, review} = require("./docs/plan-answers.js");

const service = "NetApp Files", unit = "GiB replicated";
const now = Date.parse("2026-02-01T00:00:00Z");
const example = {id:"replica", name:"Example", service, unit, sku:"Cross Region Replication",
  region:"eastus", quantity:1, usage:860.8, included:0};

test("NetApp routes require a per-GiB quote even when an exact hourly meter ID is supplied", () => {
  const guide = data[service].extras.find(m => m.unit === unit);
  assert.match(guide.hint,/original destination.*frequency.*per-GiB/);
  assert.match(guide.hint,/reverse resync.*target pool.*bandwidth/);
  assert.ok(!retail.options(service).some(r => r.unit === unit));
  for (const suffix of ["Minutes","Hours","Days"]) {
    for (const sku of [example.sku,example.sku+" - US East to US West"]) {
      const row = {...example,sku};
      assert.throws(() => retail.request(row), /quote/i);
      const meterId = "00000000-0000-4000-b000-000000000001";
      const item = {currencyCode:"USD",tierMinimumUnits:0,retailPrice:0.25,unitPrice:0.25,
        armRegionName:row.region,effectiveStartDate:"2026-01-01T00:00:00Z",meterId,
        meterName:sku+" "+suffix,productId:"DZH318Z0BXV9",productName:"Azure NetApp Files",skuName:sku,
        serviceName:"Azure NetApp Files",serviceFamily:"Storage",unitOfMeasure:"1 GiB/Hour",
        type:"Consumption",isPrimaryMeterRegion:true,armSkuName:""};
      const page = {BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
        Items:[item],Count:1,NextPageLink:null};
      assert.throws(() => retail.read({...row,meterId},JSON.stringify(page),now), /API unit differs/);
    }
  }
});

test("NetApp quote rows count monthly copies, changes and reverse resync once and keep the original destination", () => {
  const quoted = {...example,source:"manual",checkedAt:new Date(now).toISOString(),rate:0.25};
  const rows = [
    {...quoted,region:"westus",sku:"eastus to westus, hourly",usage:500+360+0.8},
    {...quoted,id:"return",region:"eastus",sku:"westus to eastus, daily",usage:21.2,rate:0.5}
  ];
  const project = {name:"Fictional routes",budget:null,rows};
  assert.equal(model.calculate(project).total,22580);
  assert.deepEqual(files.open(files.save(project)).project,project);
  const {headers,records} = files.inventory(project,true);
  const [header,...body] = csv(files.csvTable(headers,records.reverse()));
  const returned = apply(review([],header.cells,body));
  assert.deepEqual(returned,[...rows].reverse());
  assert.equal(model.calculate({...project,rows:returned}).total,22580);
});
