"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const audit = require("./check_guide_regions.js");
const matrix = require("./docs/guide-regions.js");
const examples = require("./docs/plan-examples.js");
const {codes,definitions,quotes} = audit.catalog();
const now = Date.parse("2026-01-02T12:34:56Z");
const page = (...Items) => ({BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
  Items,Count:Items.length,NextPageLink:null});
const find = service=>definitions.find(c=>c.row.service===service);

function meter(rule,region,extra={}) {
  return {serviceName:rule.apiService, productName:rule.product, productId:rule.productId,
    armRegionName:region, skuName:rule.apiSku, meterName:rule.meter, unitOfMeasure:rule.apiUnit,
    type:"Consumption",currencyCode:"USD",isPrimaryMeterRegion:true,tierMinimumUnits:0,
    retailPrice:0.125,unitPrice:0.125,effectiveStartDate:"2025-01-01T00:00:00Z",
    meterId:"11111111-1111-4111-8111-000000000001",...extra};
}
function check(service,items) {
  return new Map(audit.examine({page:page(...items),cases:[find(service)]},now)
    .map(r=>[r.region,r.status]));
}

test("regional evidence applies only to the pinned SKU, billing unit and location",()=>{
  assert.equal(codes.length,60);
  assert.equal(definitions.filter(r=>r.fixed).length,50);
  assert.equal(definitions.length,131);
  assert.equal(quotes.length,4);
  for (const row of Object.values(examples)) {
    assert.equal(matrix.kind({...row,sku:row.sku+" plus"}),"other");
    assert.equal(matrix.kind({...row,meterId:"custom"}),"other");
    assert.equal(matrix.status({...row,sku:row.sku+" plus"}),"unchecked");
    assert.equal(matrix.status({...row,unit:"Other"}),"unchecked");
    assert.equal(matrix.status({...row,service:"Other"}),"unchecked");
    assert.equal(matrix.status({...row,meterId:"custom"}),"unchecked");
  }
  for (const {row,fixed} of definitions) {
    assert.equal(matrix.kind(row),fixed?"fixed":"regional");
    assert.equal(matrix.status({...row,region:"usgovvirginia"}),"unchecked");
    assert.equal(matrix.status({...row,region:"chinaeast2"}),"unchecked");
    assert.equal(matrix.status({...row,region:""}),"unchecked");
    if(fixed) assert.equal(matrix.status({...row,region:"canadacentral"}),"unchecked");
    for (const region of fixed?[row.region]:codes) {
      assert.ok(["verified","held","missing","unchecked"].includes(matrix.status({...row,region})));
    }
  }
  for(const row of quotes) {
    assert.equal(matrix.kind(row),"quote");
    assert.equal(matrix.status(row),"quote");
  }
});

test("single offer never borrows a neighboring price or ignores an ambiguous or expired record",()=>{
  const service="Managed Disks", {rule}=find(service);
  const result=check(service,[meter(rule,"eastus"),meter(rule,"westus",{unitOfMeasure:"wrong"}),
    meter(rule,"westus2",{effectiveEndDate:"2025-10-01T00:00:00Z"}),meter(rule,"westus3"),
    meter(rule,"westus3"),meter(rule,"centralus",{skuName:"other"}),meter(rule,"westeurope",{retailPrice:0.01})]);
  assert.equal(result.size,60);
  assert.equal(result.get("eastus"),"verified");
  for (const region of ["westus","westus2","westus3","westeurope"]) assert.equal(result.get(region),"held");
  for (const region of ["centralus","eastus2"]) assert.equal(result.get(region),"missing");
  assert.equal(result.has("usgovvirginia"),false);
});

test("Global primary must match local billing evidence and an allowed region",()=>{
  const service="Public IP", {rule}=find(service);
  const result=check(service,[meter(rule,"Global"),meter(rule,"eastus",{isPrimaryMeterRegion:false}),
    meter(rule,"westus",{isPrimaryMeterRegion:false,unitPrice:0.5,retailPrice:0.5})]);
  assert.equal(result.get("eastus"),"verified");
  assert.equal(result.get("westus"),"held");
  assert.equal(result.get("westus2"),"missing");
  const restricted=find("Confidential Ledger");
  assert.ok(!restricted.rule.allowedRegions.includes("saudiarabiaeast"));
  assert.equal(check("Confidential Ledger",[meter(restricted.rule,"saudiarabiaeast")]).get("saudiarabiaeast"),"held");
});

test("incomplete and cross-currency pages never feed coverage",()=>{
  for (const change of [{NextPageLink:"unread"},{Count:1},{BillingCurrency:"GBP"},{CustomerEntityId:"Offer"}]) {
    assert.throws(()=>audit.examine({page:{...page(),...change},cases:[find("App Service")]},now));
  }
});
