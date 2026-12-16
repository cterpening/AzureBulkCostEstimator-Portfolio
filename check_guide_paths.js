"use strict";

// Apply a live retail page in memory with both single-row and bulk paths.
const assert = require("node:assert/strict");
const examples = require("./docs/plan-examples.js");
const R = require("./docs/plan-retail.js");
const { calculate, reviewPrices, holdPrice } = require("./docs/plan-model.js");
const { inventory, csvTable, save, open } = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

function cases() {
  const all = [];
  const manual = ["Azure Migrate","Power BI Pro","Entra ID","Entra Workload ID"];
  for (const row of Object.values(examples)) {
    if (manual.includes(row.service)) {
      assert.throws(() => R.request(row));
      continue;
    }
    R.url(R.request(row));
    const rule = R.pricingRule(row), vm = R.linux(row);
    if (vm) assert.equal(row.sku.replace(/^Windows 11 /,""), "Standard_D2s_v5");
    else {
      assert.ok(rule && !rule.billingZone  && !rule.primaryProduct && !rule.pairRegion);
      if (rule.regionalPair) assert.equal(row.region, "eastus");
    }
    all.push({row, vm, rule});
  }
  assert.equal(all.length, 131);
  return all;
}

function roundTrip(project, now) {
  const { headers, records } = inventory(project, true, true);
  const [header, ...body] = csv(csvTable(headers, records));
  const review = answers.review([], header.cells, body, now);
  assert.equal(review.additions.length, 1, "Expected one returned row");
  const returned = { ...project, rows: answers.apply(review, [], now) };
  const [row] = project.rows;
  if (row.source==="lookup") {
    assert.deepEqual(returned.rows[0],holdPrice(row,"imported"),"Detached lookup or identity changed");
    assert.equal(calculate(returned).total,null);
  } else assert.deepEqual(returned,project);
  const same = answers.review(project.rows, header.cells, body, now);
  assert.equal(same.unchanged.length,1,"Reimport changed a priced row");
  const restored = open(save({...project,rows:answers.apply(same,[],now)}), now).project;
  assert.deepEqual(restored, project, "Returned pricing or row identity changed");
  const calculated = calculate(restored);
  assert.equal(calculated.missing, 0);
  assert.equal(calculate(reviewPrices(restored, now+86400001)).total, null, "Stale price counted");
  return calculated.total;
}

function price(page, {row,vm,rule:r}, now) {
  // Project the wider batch onto the exact filter used for this request.
  // Do not filter units, tier minima, currency or primary flags locally.
  const Items = page.Items.filter(i => vm ?
    i.armSkuName==="Standard_D2s_v5" && i.serviceName==="Virtual Machines" :
    i.serviceName===r.apiService && i.productName===r.product &&
    (r.sharedSku ? (i.skuName===r.apiSku && i.armRegionName===row.region) ||
      (i.skuName===r.sharedSku && i.isPrimaryMeterRegion===true) : i.skuName===r.apiSku) &&
    i.meterName===r.meter &&
    (r.apiService!=="Virtual Machines" || !r.armSkuName || i.armSkuName===r.armSkuName));
  const filtered = {...page, Items, Count:Items.length};
  const single = R.read(row, JSON.stringify(filtered), now);
  const result = R.select(R.request(row), filtered, new Date(now).toISOString(), now);
  const draft = [{...row, id:"trial", name:row.service, included:0, rate:null, source:"missing"}];
  const preview = R.preview(draft, {kind:R.resultsKind, results:[result]}, now);
  assert.equal(preview.matched.length, 1, "Bulk price did not match");
  const rows = R.apply(draft, preview.matched, now);
  assert.deepEqual(rows[0], {...draft[0],...single}, "Individual and batch pricing differ");
  const cents = roundTrip({name:"Guide example",budget:null,rows}, now);
  return {service:row.service, cents, schedule:[result.item,...(result.tiers || [])]};
}

function check({page,cases}, now=Date.now()) {
  assert.equal(page.NextPageLink,null);
  assert.equal(page.Count,page.Items.length);
  return cases.map(c => {
    try { return price(page,c,now); }
    catch (err) { return {error:err.message.split("\n")[0]}; }
  });
}

module.exports = { cases, check, roundTrip };
