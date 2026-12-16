"use strict";

// Keep eligibility checks and price selection identical to the site. Each API
// batch spans many locations. Pass the complete requested location (and any
// required primary partner) to the single and bulk example checks.
const assert = require("node:assert/strict");
const R = require("./docs/plan-retail.js");
const regions = require("./docs/plan-regions.js");
const examples = require("./docs/plan-examples.js");
const paths = require("./check_guide_paths.js");
const codes = regions.entries.filter(r => r.cloud === "Public").map(r => r.code);

function catalog() {
  const definitions = paths.cases().map(c => ({...c, fixed:regions.fixedLocation(c.row)}));
  const retail = new Set(definitions.map(c => c.row.service));
  const quotes = Object.values(examples).filter(r => !retail.has(r.service));
  return {codes, definitions, quotes};
}

function localRecord(item, row, vm, rule) {
  if (item.armRegionName !== (row.region === "Nonregional" ? "" : row.region)) return false;
  if (vm) return item.armSkuName === "Standard_D2s_v5" && item.serviceName === "Virtual Machines";
  return item.serviceName===rule.apiService && item.productName===rule.product &&
    item.skuName===rule.apiSku && item.meterName===rule.meter &&
    (rule.apiService!=="Virtual Machines" || !rule.armSkuName || item.armSkuName===rule.armSkuName);
}

function examine({page,cases}, now=Date.now()) {
  assert.equal(page.Count,page.Items.length);
  assert.equal(page.NextPageLink,null);
  assert.equal(page.BillingCurrency,"USD");
  assert.equal(page.CustomerEntityType,"Retail");
  assert.equal(page.CustomerEntityId,"Default");
  const answers=[];
  for (const c of cases) {
    for (const region of c.fixed ? [c.row.region] : codes) {
      const row={...c.row,region};
      const {service}=row;
      const rule=R.pricingRule(row);
      try { R.url(R.request(row)); }
      catch {
        answers.push({service,region,status:"held"});
        continue;
      }
      if (!page.Items.some(i=>localRecord(i,row,c.vm,rule))) {
        answers.push({service,region,status:"missing"});
        continue;
      }
      const partner=rule?.regionalPair && (rule.pairRegion || "Global");
      const code=region==="Nonregional" ? "" : region;
      const Items=page.Items.filter(i=>i.armRegionName===code || (partner && i.armRegionName===partner));
      const [result]=paths.check({page:{...page,Items,Count:Items.length},cases:[{row,vm:c.vm,rule}]},now);
      if (result.error) answers.push({service,region,status:"held"});
      else answers.push({...result,region,status:"verified"});
    }
  }
  return answers;
}

function existing() {
  const evidence=require("./docs/guide-regions.js");
  const rows=[];
  for (const c of catalog().definitions) {
    for (const region of c.fixed ? [c.row.region] : codes) {
      rows.push([c.row.service,region,evidence.status({...c.row,region})]);
    }
  }
  return {date:evidence.asOf,rows};
}

module.exports={catalog,examine,existing};
