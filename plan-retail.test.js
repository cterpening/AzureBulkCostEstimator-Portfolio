"use strict";

// Pure helper -> website tests. Offers and rates are generated in memory.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const retail = require("./docs/plan-retail.js");
const compute = require("./docs/retail-compute.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const { csv } = require("./docs/plan-import.js");

const checkedAt = "2026-03-02T03:04:05Z";
const now = Date.parse(checkedAt);
const day = 86400000;
const iso = time => new Date(time).toISOString();
const guid = i => `123abcde-1234-4bcd-b123-${i.toString(16).padStart(12, "0")}`;
const wire = value => JSON.parse(JSON.stringify(value));
const plan = rows => ({ name: "Synthetic", budget: null, rows });
const resultFile = results => ({ kind: retail.resultsKind, results });
const regional = retail.rules.find(r => !r.global && !r.multiplier && !r.zone);
const globalOnly = retail.rules.find(r => r.global === true && !r.thresholds);
const projectRow = (r = regional, i = 0) => ({
  id: "input-" + i, name: "Private resource " + i, origin: "List line " + (i + 1),
  region: r.zone || (r.global === true ? "Global" : "eastus"), sku: r.sku, service: r.service,
  unit: r.unit, quantity: r.fullMonth ? 6 : 2, usage: r.unit==="billed graph query-second" ? 60 : r.fullMonth ? 1 : r.thresholds || model.netOnly(r) || (r.priceUnits===31 && r.unit!=="server-day") || r.sharedSku || ["Functions","Defender for Cloud"].includes(r.service) ? 3 : 3.25,
  included: r.fullMonth || r.thresholds || model.netOnly(r) || (r.priceUnits===31 && r.unit!=="server-day") || r.sharedSku || ["Functions","Defender for Cloud"].includes(r.service) ? 0 : 0.5,
  ...(r.thresholds ? {scope:"group-"+i} : {}), rate: null, source: "missing"
});

function item(r = regional, i = 0) {
  return {
    serviceName: r.apiService, productName: r.product, skuName: r.apiSku,
    ...(r.apiService==="Virtual Machines" ? {serviceFamily:"Compute"} : {}),
    ...(r.productId ? {productId:r.productId,armSkuName:r.armSkuName} : {}),
    meterName: r.meter, unitOfMeasure: r.apiUnit, meterId: guid(i),
    isPrimaryMeterRegion: true, armRegionName: r.zone === "Nonregional" ? "" : r.regions?.eastus?.billingZone || r.zone || (r.global === true ? "Global" : "eastus"),
    effectiveStartDate: iso(now - day), retailPrice: 0.25, unitPrice: 0.25,
    tierMinimumUnits: 0, currencyCode: "USD", type: "Consumption"
  };
}
function page(...Items) {
  return { Items, BillingCurrency: "USD", CustomerEntityType: "Retail",
    CustomerEntityId: "Default", Count: Items.length, NextPageLink: null };
}
function selected(row, offer) {
  return retail.select(retail.request(row), page(offer), checkedAt, now);
}

// Exercise the browser build without Node globals, file access or requests.
function browser() {
  const context = vm.createContext({ URL });
  const source = file => readFileSync("docs/" + file + ".js", "utf8");
  const dependencies = [...source("plan-retail").matchAll(/require\(['"]\.\/(retail-[\w-]+)\.js['"]\)/g)];
  for (const file of [
    "plan-model", "catalog-compute", "catalog-network", "catalog-apps", "catalog-data",
    "plan-regions", "plan-services", ...dependencies.map(m => m[1]), "plan-retail"
  ]) vm.runInContext(source(file), context, { filename: file });
  return context;
}

test("every curated selector crosses the Node helper and standalone browser in both directions", () => {
  const { PlanRetail: web, PlanModel: webModel } = browser();
  const rules = retail.rules;
  assert.deepEqual(wire(web.rules), rules);
  const rows = rules.map(projectRow);
  const requests = wire(web.makeRequests(rows));
  const work = retail.checkRequests(requests);
  const representative=rules.map((r,i)=>r.sharedVolume ? rules.findIndex(x=>x.sharedVolume===r.sharedVolume && x.product===r.product && x.apiSku===r.apiSku) : i);
  const exact=[...new Set(representative)];
  assert.equal(work.length,exact.length);
  const results = work.map((request, index) => {
    const i=exact[index],r=rules[i];
    assert.ok(retail.options(r.service).includes(r));
    const uri = new URL(retail.url(request));
    assert.equal(web.url(request), uri.href);
    assert.equal(uri.origin + uri.pathname, "https://prices.azure.com/api/retail/prices");
    assert.equal(uri.searchParams.get("currencyCode"), "'USD'");
    assert.equal(uri.searchParams.get("meterRegion"), r.regionalPair || r.primaryProduct ? null : "'primary'");
    const filter = uri.searchParams.get("$filter");
    for (const [field, value] of Object.entries({
      armRegionName: r.zone === "Nonregional" ? "" : r.regions?.eastus?.billingZone || rows[i].region, priceType: "Consumption", serviceName: r.apiService,
      productName: r.product, skuName: r.apiSku, meterName: r.meter
    })) assert.ok(filter.includes(`${field} eq '${value.replaceAll("'", "''")}'`), filter);
    const initial = r.freeMeter || r.freeFirst && !r.publishedGrant ? 0 : 0.25;
    const tiers = r.publishedGrant ? r.thresholds.slice(1).map(n=>n-r.thresholds[0]) : r.thresholds || [];
    const response = page({ ...item(r,i), unrelated:"do not retain", unitPrice:initial, retailPrice:initial },
      ...tiers.map(start=>({...item(r,i),tierMinimumUnits:start*(r.multiplier||1)})));
    const result = retail.select(request, response, checkedAt, now);
    assert.deepEqual(wire(web.select(request, response, checkedAt, now)), result);
    const direct = web.read(rows[i], JSON.stringify(response), now);
    assert.equal(direct.matchedMeter, guid(i));
    assert.equal(direct.rate, r.freeMeter || r.freeFirst ? 0 : 0.25 * (r.multiplier ?? 1));
    assert.equal(Date.parse(direct.checkedAt), now);
    assert.ok(!Object.hasOwn(result.item, "unrelated"));
    return result;
  });
  const preview = web.preview(rows, wire(resultFile(results.reverse())), now);
  assert.equal(preview.matched.length, exact.length);
  assert.equal(preview.failures.length + preview.unsupported.length, 0);
  const priced = wire(web.apply(rows, preview.matched, now));
  const actual = model.calculate(plan(priced));
  assert.equal(actual.total, webModel.calculate(plan(priced)).total);
  let expected = 0;
  for (const [i, row] of actual.rows.entries()) {
    // Two resources at 3.25 units each, less one allowance of 0.5. Six billed
    // units at a fictional 25 cents per API unit before any pack conversion.
    const multiplier = rules[i].multiplier ?? 1;
    assert.equal(row.id, rows[i].id);
    assert.equal(priced[i].origin, rows[i].origin);
    assert.equal(row.matchedMeter, guid(representative[i]));
    assert.equal(row.source, "lookup");
    assert.equal(row.checkedAt, checkedAt);
    const free = rules[i].freeFirst ? rules[i].thresholds[0] : 0;
    const billed = Math.max((row.unit==="billed graph query-second"?120:6)-free,0);
    assert.equal(row.billed, billed);
    assert.equal(row.rate, free || rules[i].freeMeter ? 0 : 0.25 * multiplier);
    assert.equal(row.priceUnits,rules[i].priceUnits);
    const cost = rules[i].freeMeter ? 0 : Math.round(25 * multiplier * billed / (rules[i].priceUnits || 1));
    assert.equal(row.cost, cost);
    expected += cost;
  }
  assert.equal(actual.total, expected);
  assert.equal(actual.annual, 12 * expected);
  assert.deepEqual(files.open(files.save(plan(priced)), now).project.rows, priced);
  // Both a redacted and a price-inclusive reordered return must remain
  // idempotent and retain the original lookup dates and verified IDs.
  for (const include of [false, true]) {
    const { headers, records } = files.inventory(plan(priced), include);
    const [header, ...returned] = csv(files.csvTable(headers, records.reverse()));
    const reviewed = answers.review(priced, header.cells, returned);
    assert.equal(reviewed.unchanged.length, rows.length);
    assert.equal(reviewed.conflicts.length + reviewed.additions.length, 0);
    assert.deepEqual(answers.apply(reviewed, []), priced.map(row => model.validateRow(row)));
  }
});

test("Linux VM compute guides reject Spot, Windows and ambiguous schedules", () => {
  for (const [service, unit] of Object.entries(compute.linux)) {
    const size = "Standard_D2s_v5";
    const row = { ...projectRow(), service, unit, sku: service==="Virtual Desktop" ? "Windows 11 "+size : size };
    const request = retail.request(row);
    const vm = { ...item(), serviceName: "Virtual Machines", serviceFamily: "Compute",
      armSkuName: size, skuName: "D2s v5", meterName: "D2s v5",
      productName: "Virtual Machines Dsv5 Series", unitOfMeasure: "1 Hour" };
    const windows = { ...vm, meterId: guid(1), productName: vm.productName + " Windows" };
    const spot = { ...vm, meterId: guid(2), meterName: vm.meterName + " Spot" };
    const entry = retail.select(request, page(spot, windows, vm), checkedAt, now);
    const preview = retail.preview([row], resultFile([entry]), now);
    const [priced] = retail.apply([row], preview.matched, now);
    assert.equal(priced.matchedMeter, vm.meterId);
    assert.equal(priced.service, service);
    assert.equal(priced.unit, unit);
    assert.equal(model.calculate(plan([priced])).total, 150);
    for (const invalid of [page(spot, windows), page(vm, vm), page({ ...vm, armSkuName: "Standard_D4s_v5" })]) {
      assert.throws(() => retail.select(request, invalid, checkedAt, now));
    }
  }
});

test("pasted responses must be complete and local VM files retain their actual retrieval time", () => {
  const row = projectRow();
  for (const text of ["", "{", JSON.stringify({ Items: [item()] }), " ".repeat(262145)]) {
    assert.throws(() => retail.read(row, text, now));
  }
  const vm = { ...row, service: "Virtual Machines", sku: "Standard_D2s_v5", unit: "hour" };
  const local = JSON.stringify({
    schema: 1, currency: "USD", sku: vm.sku, region: vm.region, compute: 0.12, fetchedAt: checkedAt
  });
  assert.throws(() => retail.read(row, local, now));
  const quote = retail.read(vm, local, now + day - 1);
  assert.equal(quote.rate, 0.12);
  assert.equal(quote.checkedAt, checkedAt);
  assert.throws(() => retail.read(vm, local, now + day));
  assert.throws(() => retail.read({ ...vm, region: "westus" }, local, now));
});

test("10,000 input rows share one request per region and keep separate amounts and IDs", () => {
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    ...projectRow(regional, i), region: i % 2 ? "westus" : "eastus"
  }));
  const requests = retail.makeRequests(rows);
  assert.equal(requests.meters.length, 2);
  assert.equal(retail.checkRequests({ ...requests, meters: requests.meters.concat(requests.meters) }).length, 2);
  assert.throws(() => retail.checkRequests({ ...requests, meters: Array(10001).fill(requests.meters[0]) }));
  const results = requests.meters.map((request, i) =>
    retail.select(request, page({ ...item(regional, i), armRegionName: request.region }), checkedAt, now));
  const preview = retail.preview(rows, resultFile(results), now);
  assert.deepEqual(preview.matched.map(g => g.rows.length), [5000, 5000]);
  const priced = retail.apply(rows, preview.matched, now);
  assert.equal(model.calculate(plan(priced)).total, 1500000);
  assert.equal(new Set(priced.map(row => row.id)).size, 10000);
  assert.ok(priced.every((row, i) => row.id === rows[i].id && row.matchedMeter === guid(i % 2)));
  assert.ok(rows.every(row => row.rate === null));
});

test("only lookup dimensions leave the planner and only unpriced rows are eligible", () => {
  const row = projectRow();
  const already = [
    { ...row, id: "free", rate: 0, source: "manual" },
    { ...row, id: "quote", rate: 0.2, source: "manual" },
    { ...row, id: "local", rate: 0.5, source: "lookup", checkedAt },
    { ...row, id: "example", rate: 0.15, source: "sample" }
  ];
  const unsupported = { ...row, id: "other", service: "Unsupported service" };
  const rows = [row, ...already, unsupported];
  const { region, service, sku, unit } = row;
  const request = retail.makeRequests(rows);
  assert.deepEqual(request.meters, [{ region, service, sku, unit }]);
  assert.throws(() => retail.checkRequests({
    ...request, meters: [{ ...request.meters[0], url: "https://example.invalid/" }]
  }));
  assert.throws(() => retail.makeRequests([...already, unsupported]));
  const preview = retail.preview(rows, resultFile([selected(row, item())]), now);
  assert.equal(preview.priced, already.length);
  assert.equal(preview.unsupported.length, 1);
  assert.deepEqual(retail.apply(rows, preview.matched, now).slice(1), rows.slice(1));
});

test("regional and Global offers cannot fall back to one another", () => {
  const both = retail.rules.find(r => r.global === "also");
  const local = projectRow(regional);
  const global = projectRow(globalOnly);
  for (const invalid of ["", "Global", "global", "East US", "eastus'", "eastus ", "eastus\n"]) {
    assert.throws(() => retail.request({ ...local, region: invalid }));
  }
  assert.throws(() => retail.request({ ...global, region: "eastus" }));
  assert.throws(() => selected(global, { ...item(globalOnly), armRegionName: "eastus" }));
  const regionalRow = projectRow(both);
  const globalRow = { ...regionalRow, id: "second", region: "Global" };
  assert.equal(retail.makeRequests([regionalRow, globalRow]).meters.length, 2);
  assert.throws(() => selected(globalRow, item(both)));
  assert.throws(() => selected(regionalRow, { ...item(both), armRegionName: "Global" }));
});

test("every required envelope and offer dimension is checked before storing a rate", () => {
  const request = retail.request(projectRow());
  const valid = item();
  const original = page(valid);
  for (const field of Object.keys(original)) {
    const copy = { ...original };
    delete copy[field];
    assert.throws(() => retail.select(request, copy, checkedAt, now), field);
  }
  for (const field of Object.keys(valid)) {
    const incomplete = { ...valid };
    delete incomplete[field];
    assert.throws(() => retail.select(request, page(incomplete), checkedAt, now), field);
  }
  for (const invalid of [
    page(), page(valid, valid), page(valid, { ...valid, tierMinimumUnits: 1000 }),
    { ...original, Count: 2 }, { ...original, NextPageLink: "https://example.invalid/" },
    { ...original, BillingCurrency: "EUR" }, { ...original, CustomerEntityType: "Enterprise" }
  ]) assert.throws(() => retail.select(request, invalid, checkedAt, now));
  for (const patch of [
    { serviceName: "Other" }, { meterName: "Unrelated meter" }, { productName: "Different product" },
    { skuName: "Another SKU" }, { unitOfMeasure: "Other unit" }, { armRegionName: "westus" },
    { currencyCode: "EUR" }, { type: "Reservation" }, { reservationTerm: "1 Year" },
    { isPrimaryMeterRegion: false }, { isPrimaryMeterRegion: "true" }, { tierMinimumUnits: 1 },
    { unitPrice: 0.2 }, { retailPrice: 0, unitPrice: 0 }, { meterId: "wrong" },
    { effectiveStartDate: iso(now + 1) }, { effectiveEndDate: checkedAt }
  ]) {
    const offer = { ...valid, ...patch };
    assert.throws(() => retail.select(request, page(offer), checkedAt, now), JSON.stringify(patch));
    const preview = retail.preview([projectRow()], resultFile([{ request, item: offer, checkedAt }]), now);
    assert.equal(preview.matched.length, 0);
    assert.equal(preview.failures.length, 1);
  }
});

test("failed, unreturned, duplicated and unrelated results cannot silently change a plan", () => {
  const first = projectRow();
  const second = projectRow(globalOnly, 1);
  const ok = selected(first, item());
  const failed = { request: retail.request(second), error: "Unavailable" };
  const rows = [first, second];
  for (const results of [[ok], [ok, failed]]) {
    const preview = retail.preview(rows, resultFile(results), now);
    assert.equal(preview.failures.length, 1);
    assert.equal(preview.failures[0].rows[0].id, second.id);
    const partial = model.calculate(plan(retail.apply(rows, preview.matched, now)));
    assert.equal(partial.known, 150);
    assert.equal(partial.total, null);
  }
  assert.throws(() => retail.preview(rows, resultFile([ok, ok]), now));
  assert.throws(() => retail.preview([second], resultFile([ok]), now));
  assert.throws(() => retail.apply([first, first], [], now));
});

test("selection is atomic when a later unit, price, row ID or evidence changes", () => {
  const rows = [projectRow(), projectRow(globalOnly, 1)];
  const before = wire(rows);
  const results = resultFile([selected(rows[0], item()), selected(rows[1], item(globalOnly, 1))]);
  const { matched } = retail.preview(rows, results, now);
  const [first, second] = matched;
  for (const patch of [{ unit: "Different unit" }, { id: "changed" }, { rate: 0, source: "manual" }]) {
    const current = [rows[0], { ...rows[1], ...patch }];
    assert.throws(() => retail.apply(current, matched, now));
    assert.equal(current[0].rate, null);
  }
  assert.throws(() => retail.apply(rows, [...matched, first], now));
  const changed = { ...second, item: { ...second.item, tierMinimumUnits: 3 } };
  assert.throws(() => retail.apply(rows, [first, changed], now));
  const huge = { ...rows[1], usage: 1000000000, quantity: 1000000 };
  assert.throws(() => retail.apply([rows[0], huge], matched, now));
  assert.deepEqual(rows, before);
});

test("helper, browser preview and apply check offer and retrieval time independently", () => {
  const row = projectRow();
  const request = retail.request(row);
  const due = now + 60000;
  const result = selected(row, { ...item(), effectiveEndDate: iso(due) });
  const aged = selected(row, item());
  for (const [entry, expiry] of [[result, due], [aged, now + day]]) {
    const data = resultFile([entry]);
    const view = retail.preview([row], data, expiry - 1);
    const [priced] = retail.apply([row], view.matched, expiry - 1);
    assert.equal(model.expiry(priced), expiry);
    assert.throws(() => retail.select(request, page(entry.item), checkedAt, expiry));
    assert.throws(() => retail.apply([row], view.matched, expiry));
    assert.equal(retail.preview([row], data, expiry).failures.length, 1);
  }
  for (const when of [iso(now + 1), "2026-02-29T00:00:00Z", "2026-03-02", ""]) {
    assert.throws(() => retail.select(request, page(item()), when, now));
  }
});

test("pack conversion uses exact decimal shifts and never silently drops a small price", () => {
  assert.equal(retail.scale(1e-9), 1e-9);
  assert.equal(retail.scale(0.000000123456, 1000), 0.000123456);
  assert.equal(retail.scale(1e-14, 100000), 1e-9);
  assert.equal(retail.scale(10, 100000), 1000000);
  for (const bad of [-1, 0, 1e-10, 1000001, Infinity, NaN, "0.5", null]) {
    assert.throws(() => retail.scale(bad));
  }
  assert.throws(() => retail.scale(1e-15, 100000));
  assert.throws(() => retail.scale(10.01, 100000));
  const row = { ...projectRow(), quantity: 1, usage: 5000000, included: 0 };
  const response = selected(row, { ...item(), retailPrice: 1e-9, unitPrice: 1e-9 });
  const { matched } = retail.preview([row], resultFile([response]), now);
  const priced = retail.apply([row], matched, now);
  assert.equal(model.calculate(plan(priced)).total, 1);
  const { headers, records } = files.inventory(plan(priced), true);
  const [header, ...recordsIn] = csv(files.csvTable(headers, records));
  const review = answers.review(priced, header.cells, recordsIn);
  assert.equal(review.unchanged.length, 1);
});

test("a meter ID requires an exact SKU, API unit, service and region, including on reimport", () => {
  const row = { ...projectRow(), service: "Synthetic product", meterId: guid(1),
    sku: "Custom SKU", unit: "1K" };
  const offer = { ...item(), serviceName: row.service, skuName: row.sku,
    unitOfMeasure: row.unit, meterId: row.meterId.toUpperCase() };
  const req = retail.request(row);
  assert.deepEqual(req, { meterId: row.meterId, region: row.region });
  const filter = new URL(retail.url(req)).searchParams.get("$filter");
  assert.ok(filter.includes(`meterId eq '${row.meterId}'`) && !filter.includes(row.service));
  for (const patch of [{ meterId: "bad" }, { sku: "" }, { unit: "" }]) {
    assert.throws(() => retail.request({ ...row, ...patch }));
  }
  assert.throws(() => selected(row, { ...offer, meterId: guid(2) }));
  const results = resultFile([selected(row, offer)]);
  const { matched } = retail.preview([row], results, now);
  const priced = retail.apply([row], matched, now);
  assert.equal(priced[0].matchedMeter, row.meterId);
  assert.equal(priced[0].meterId, row.meterId);
  for (const patch of [{ service: "Other" }, { sku: "different" }, { unit: "1" }]) {
    const changed = [{ ...row, ...patch }];
    const review = retail.preview(changed, results, now);
    assert.equal(review.failures.length, 1);
    assert.equal(review.matched.length, 0);
    assert.throws(() => retail.apply(changed, matched, now));
    assert.throws(() => retail.read(changed[0], JSON.stringify(page(offer)), now));
  }
  const { headers, records } = files.inventory(plan(priced));
  const index = headers.indexOf("Retail meter ID");
  assert.equal(records[0][index], row.meterId);
  records[0][index] = guid(3);
  const review = answers.review(priced, headers, [{ number: 6, cells: records[0] }]);
  const changed = answers.apply(review, [review.conflicts.findIndex(c => c.field === "meterId")]);
  assert.equal(changed[0].meterId, guid(3));
  assert.equal(changed[0].rate, null);
  assert.equal(changed[0].previousRate.reason, "meter");
  assert.equal(changed[0].matchedMeter, undefined);
});

test("SQL uses only the matching primary record and scales each selected size independently", () => {
  const [two,four] = retail.options("SQL Database");
  const rows = [projectRow(two), projectRow(four,1)];
  const [a,b] = retail.makeRequests(rows).meters;
  assert.equal(retail.url(a), retail.url(b));
  const primary = item(two);
  const copy = {...primary, isPrimaryMeterRegion:false, retailPrice:8, unitPrice:8};
  const match = (...items) => retail.select(a, page(...items), checkedAt, now);
  for (const records of [[copy,primary],[primary,copy]]) {
    const first = match(...records);
    const next = retail.preview(rows,resultFile([first,{...first,request:b}]),now);
    const priced = retail.apply(rows,next.matched,now);
    assert.deepEqual(priced.map(row=>row.rate),[0.5,1]);
    assert.deepEqual(priced.map(row=>row.matchedMeter),[primary.meterId,primary.meterId]);
    assert.equal(model.calculate(plan(priced)).total,900);
  }
  for (const change of [{isPrimaryMeterRegion:true},{isPrimaryMeterRegion:undefined},
    {isPrimaryMeterRegion:"false"},{armRegionName:"westus"},{meterId:guid(3)},
    {meterName:"other"},{skuName:"other"},{unitOfMeasure:"1/Month"},{tierMinimumUnits:1}]) {
    assert.throws(()=>match(primary,{...copy,...change}));
  }
  assert.throws(()=>match(copy));
  assert.throws(()=>match(primary,copy,primary));
});

test("choosing an offer in bulk preserves each reading and refuses unsafe or stale groups", () => {
  const service = "SQL Database";
  const offer = retail.options(service)[0];
  const row = {...projectRow(offer),sku:"General Purpose",usageBasis:"combined"};
  const other = {...row,id:"other",quantity:60,usage:23};
  const before = wire([row,other]);
  assert.ok(retail.alternatives(row).includes(offer));
  assert.deepEqual(retail.assignOffer([row,other],[other],offer.sku),[row,{...other,sku:offer.sku}]);
  assert.deepEqual([row,other],before);
  assert.throws(()=>retail.assignOffer([row],[row,row],offer.sku));
  assert.throws(()=>retail.assignOffer([row,row],[row],offer.sku));
  assert.throws(()=>retail.assignOffer([other],[row],offer.sku));
  assert.throws(()=>retail.assignOffer([row],[row],"Arbitrary SKU"));
  for (const patch of [
    {source:"manual",rate:0},{meterId:guid(1)},{previousRate:{rate:2}},{scope:"team"},
    {matchedMeter:guid(1)},{region:""},{region:"Global"},{sku:offer.sku},{unit:"hour"}
  ]) {
    const changed = {...row,...patch};
    assert.deepEqual(retail.alternatives(changed),[]);
    assert.throws(()=>retail.assignOffer([changed],[row],offer.sku));
  }
  for (const patch of [{region:"westus"},{sku:"another"},{unit:"licensed vCore-hour"},{service:"SQL Elastic Pool"}]) {
    assert.throws(()=>retail.assignOffer([row,{...other,...patch}],[row,other],offer.sku));
  }
});

test("bulk SKU replacement reopens license decisions without losing their recorded reason", () => {
  const review = require("./docs/plan-review.js");
  const offer = retail.options("SQL Database")[0];
  const draft = {...projectRow(offer),sku:"General Purpose"};
  const reason = "License included in the previous quote";
  const rows = review.apply([draft],[{id:draft.id,label:"SQL Server license",reason}]);
  assert.equal(review.inspect(rows).excluded,1);
  const changed = retail.assignOffer(rows,rows,offer.sku);
  assert.equal(review.inspect(changed).excluded,0);
  const license = review.inspect(changed).items.find(i=>i.label==="SQL Server license");
  assert.equal(license.state,"open");
  assert.equal(license.reason,reason);
  assert.equal(changed[0].rate,null);
});
