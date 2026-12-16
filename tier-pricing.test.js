"use strict";

// Synthetic quotes and pages only. No clock, network, or disk price fixtures.
const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("./docs/plan-model.js");
const retail = require("./docs/plan-retail.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const { csv } = require("./docs/plan-import.js");
const offers = require("./docs/retail-bands.js");

const checkedAt = "2026-08-01T00:00:00.000Z";
const now = Date.parse(checkedAt);
const validUntil = "2026-08-01T01:00:00.000Z";
const end = Date.parse(validUntil);
const guid = "12345678-aaaa-4567-9abc-000000000001";
const other = "12345678-aaaa-4567-9abc-000000000002";
const scope = "Monthly inbound";
const bands = "1000000=0.002 | 5000000=0.001";
const demand = {service: "Private Link", sku: "Private endpoint", unit: "GB processed inbound", region: "Global"};
const plan = rows => ({name: "Synthetic", budget: null, rows});
const calculate = rows => model.calculate(plan(rows));
const row = (id, usage, patch = {}) => ({
  ...demand, id, name: id, quantity: 1, usage, included: 0, rate: 0.004, source: "manual", scope, bands, ...patch
});
const draft = (id, usage, patch = {}) => row(id, usage, {rate: null, source: "missing", bands: undefined, ...patch});
const lookup = (id, usage, patch = {}) => row(id, usage,
  {source: "lookup", checkedAt, validUntil, matchedMeter: guid, ...patch});
const costs = rows => Object.fromEntries(calculate(rows).rows.map(r => [r.id, r.cost]));

test("two 4 GB charges share 5 free GB once and show exactly 3 GB billed", () => {
  const terms = {scope:"September transfer", service:"Bandwidth",sku:"Example",
    unit:"GB",rate:0,bands:"5=0.10"};
  const rows = [row("a",4,terms),row("b",4,terms)];
  for (const order of [rows, rows.slice().reverse()]) {
    const result = calculate(order);
    const [group] = result.pricingGroups;
    assert.deepEqual([group.units,group.free,group.billed,group.cost],["8","5","3",30]);
    assert.deepEqual(result.rows.map(r=>[r.gross,r.billed,r.cost]),[[4,1.5,15],[4,1.5,15]]);
    assert.deepEqual(group.tiers,[
      {start:"0",usage:"5",rate:"0",usd:"0"},
      {start:"5",usage:"3",rate:"0.1",usd:"0.3"}
    ]);
  }
  assert.equal(calculate([rows[0],{...rows[1],scope:"Independent transfer"}]).total,0);
});

test("DNS meters require explicit pricing regions and all primary bands",()=>{
  const rule=offers.find(r=>r.service==="DNS");
  const charge=draft("dns",1200,{region:"Nonregional",service:"DNS",unit:rule.unit,sku:rule.sku});
  const req=retail.request(charge);
  const filter=new URL(retail.url(req)).searchParams.get("$filter");
  assert.ok(filter.includes("armRegionName eq ''"));
  for(const region of ["", "Zone 1", "Global", "eastus"]) {
    assert.throws(()=>retail.request({...charge,region}),/Nonregional/);
  }
  const items=[0,1000].map(min=>({...page().Items[0],armRegionName:"",serviceName:"Azure DNS",
    productName:"Azure DNS",unitOfMeasure:"1M",skuName:"Public",meterName:"Public Queries",
    tierMinimumUnits:min,retailPrice:min?0.1:0.2,unitPrice:min?0.1:0.2}));
  const input={...page(),Items:items,Count:2};
  const quote=retail.read(charge,JSON.stringify(input),now);
  assert.equal(quote.bands,"1000=0.1");
  assert.equal(calculate([{...charge,...quote}]).total,22000);
  for(const settings of [{armRegionName:"Zone 1"},{isPrimaryMeterRegion:false},{tierMinimumUnits:1}]) {
    const wrong={...input,Items:[items[0],{...items[1],...settings}]};
    assert.throws(()=>retail.read(charge,JSON.stringify(wrong),now));
  }
});

test("thresholds apply to cumulative units, including exact boundaries and fractional packs", () => {
  for (const [usage, cost] of [[0,0],[1e6,400000],[1e6 + 2.5,400001],[5e6,1200000],[6e6,1300000]]) {
    assert.equal(calculate([row("one", usage)]).total, cost);
  }
  const result = calculate([row("a", 1e6, {quantity: 2}), row("b", 4e6, {scope: "  MONTHLY INBOUND  "})]);
  assert.equal(result.total, 1300000);
  assert.equal(result.annual, 15600000);
  assert.deepEqual(result.rows.map(r => r.cost), [433333,866667]);
  assert.deepEqual(result.services, [{service: demand.service, known: 1300000, missing: 0}]);
  for (const r of result.rows) {
    assert.equal(r.scopeUnits, 6e6);
    assert.equal(r.scopeCost, result.total);
    assert.equal(r.scopeCount, 2);
  }
  assert.equal(calculate([row("a", 2e6), row("b", 4e6, {scope:"Other subscription"})]).total, 1600000);
  const precision = row("fine", 0.015, {rate: 0, bands: "0.01=1"});
  assert.equal(calculate([precision]).total, 1);
  assert.equal(calculate([{...precision, usage: 0.014999}]).total, 0);
  const tiny = row("tiny", 5000001, {rate: 0, bands: "1=0.000000001"});
  assert.equal(calculate([tiny]).total, 1);
  assert.throws(() => calculate([row("overflow", 1e9, {quantity: 1e6, bands: "1=1000000"})]), /safe range/);
});

test("a free first tier is shared once and tied remainders follow IDs, independent of row order", () => {
  const allowance = {rate: 0, bands: "2=0.01"};
  const rows = ["c","b","a"].map(id => row(id, 1, allowance));
  assert.deepEqual(costs(rows.slice(0,2)), {b:0,c:0});
  assert.deepEqual(costs(rows), {a:1,b:0,c:0});
  assert.deepEqual(costs(rows.slice().reverse()), costs(rows));
  assert.equal(model.compare(plan(rows), plan(rows.slice().reverse())).delta, 0);
  const weighted = [row("z", 2, allowance), row("a", 1, allowance), row("x", 0, allowance)];
  assert.deepEqual(costs(weighted), {z:1,a:0,x:0});
  assert.deepEqual(costs(weighted.slice().reverse()), costs(weighted));
  assert.deepEqual(costs([row("one", 0), row("two", 0)]), {one:0,two:0});
  assert.throws(() => calculate([{...rows[0], included: 1}]), /included units/i);
});

test("10,000 sub-cent charges round once and reconcile with a single aggregate row", () => {
  const quote = {rate: 0.000025, bands: "5000=0.000015"};
  const rows = Array.from({length: 10000}, (_, i) => row("r" + String(i).padStart(4,"0"), 1, quote));
  const result = calculate(rows);
  assert.equal(result.total, 20);
  assert.equal(result.total, calculate([row("all", 1, {...quote, quantity:10000})]).total);
  const reordered = calculate(rows.slice().reverse());
  assert.deepEqual(reordered.rows.filter(r => r.cost).map(r=>r.id).reverse(), rows.slice(0,20).map(r=>r.id));
  assert.equal(reordered.rows.reduce((sum,r) => sum + r.cost, 0), result.total);
  assert.equal(reordered.rows[0].scopeCount, 10000);
});

test("a malformed schedule cannot silently become a flat quote", () => {
  assert.equal(model.tierText(" 1.50 = .010 | 9=0 "), "1.5=0.01 | 9=0");
  for (const value of ["0=1","4=0|4=1","3=1|2=1","1=1|","1.0000001=1","1=0.0000000001","1=-1",
    "1=1e-4","1=3=2","1000000001=1","1=1000001",Array.from({length:17}, (_,i)=> (i+1)+"=1").join("|")]) {
    assert.throws(() => model.tierText(value), value);
  }
  assert.throws(() => calculate([row("bad",1,{scope:""})]), /pricing group/);
  assert.throws(() => calculate([draft("bad",1,{bands})]), /first rate/);
});

test("incomplete and mixed groups withhold all affected rows without hiding unrelated costs", () => {
  const otherGroup = row("ok", 10, {scope:"Other", rate:1, bands:undefined});
  for (const patch of [{quantity:null},{usage:null},{rate:null, source:"missing", bands:undefined},
    {service:"Another"}, {sku:"Different"}, {region:"eastus"}, {unit:"GB processed outbound"},
    {meterId:guid}, {source:"sample"}, {rate:0.003}, {bands:undefined}, {bands:"1000000=0.1"}]) {
    const result = calculate([row("a", 100), row("b", 100, patch), otherGroup]);
    assert.deepEqual(result.rows.map(r=>r.cost), [null,null,1000]);
    assert.ok(result.rows[0].scopeIssue);
    assert.equal(result.rows[0].scopeIssue, result.rows[1].scopeIssue);
    assert.equal(result.known, 1000);
    assert.equal(result.missing, 2);
    assert.equal(result.total, null);
    assert.equal(result.annual, null);
  }
  assert.equal(calculate([lookup("a",1),lookup("b",1,{matchedMeter:other})]).total, null);
});

function page() {
  const Items = [[5000000,0.001],[0,0.004],[1000000,0.002]].map(([tierMinimumUnits,price]) => ({
    armRegionName:"Global", currencyCode:"USD", isPrimaryMeterRegion:true, type:"Consumption",
    serviceName:"Virtual Network", productName:"Virtual Network Private Link", skuName:"Standard",
    meterName:"Standard Data Processed - Ingress", unitOfMeasure:"1 GB", meterId:guid,
    effectiveStartDate:"2026-07-01T00:00:00Z", effectiveEndDate:validUntil,
    tierMinimumUnits, retailPrice:price, unitPrice:price
  }));
  return {Items, Count:Items.length, BillingCurrency:"USD", NextPageLink:null,
    CustomerEntityType:"Retail", CustomerEntityId:"Default"};
}
const select = () => retail.select(demand, page(), checkedAt, now);
const preview = (rows, result) => retail.preview(rows, {kind:retail.resultsKind, results:[result]}, now);

test("Global Private Link matches an unordered schedule with one private group per billing scope", () => {
  const rules = offers.filter(r => r.service === demand.service);
  assert.deepEqual(rules.map(r=>r.unit).sort(), ["GB processed inbound","GB processed outbound"]);
  for (const rule of rules) {
    assert.equal(rule.global, true);
    assert.deepEqual(rule.thresholds, [1000000,5000000]);
  }
  const rows = [draft("a",2e6),draft("b",4e6),draft("c",2e6,{scope:"Separate"})];
  const requests = retail.makeRequests(rows);
  assert.deepEqual(retail.checkRequests(requests), [demand]);
  const selected = select();
  assert.deepEqual(selected.tiers.map(t=>t.tierMinimumUnits), [1000000,5000000]);
  const review = preview(rows, selected);
  assert.equal(review.matched.length, 1);
  const quote = retail.read(rows[0], JSON.stringify(page()), now);
  assert.deepEqual(quote, {rate:0.004, source:"lookup", checkedAt, validUntil, matchedMeter:guid, bands});
  assert.deepEqual(review.matched[0].quote, quote);
  const priced = retail.apply(rows, review.matched, now);
  assert.deepEqual(priced, [lookup("a",2e6),lookup("b",4e6),lookup("c",2e6,{scope:"Separate"})]);
  assert.equal(calculate(priced).total, 1900000);
  assert.throws(() => retail.apply(rows, review.matched, end), /inactive|expired/i);
  assert.ok(rows.every(r => r.rate === null));
  for (const patch of [{scope:" "},{included:1},{region:"eastus"},{region:"global"}]) {
    const bad = draft("invalid", 100, patch);
    assert.equal(retail.groups([bad]).unsupported.length, 1);
    assert.throws(() => retail.read(bad, JSON.stringify(page()), now));
  }
});

test("incomplete, repeated, incompatible or expired tiers fail both pasted and helper imports", () => {
  const rows = [draft("a",1e6),draft("b",2e6)];
  const invalid = [
    tiers => tiers.pop(),
    tiers => tiers.push({...tiers[0]}),
    tiers => tiers[1] = {...tiers[0]},
    tiers => tiers.reverse(),
    ...[{tierMinimumUnits:1000001},{unitPrice:1},{currencyCode:"EUR"}, {armRegionName:"eastus"},
      {meterName:"Standard Data Processed - Egress"},{unitOfMeasure:"1 TB"},{meterId:other},
      {retailPrice:0,unitPrice:0},{effectiveEndDate:checkedAt},{effectiveEndDate:undefined},
      {effectiveStartDate:"2026-06-01T00:00:00Z"}].map(patch => tiers => Object.assign(tiers[0],patch))
  ];
  for (const change of invalid) {
    const result = select();
    change(result.tiers);
    const attempt = preview(rows, result);
    assert.equal(attempt.matched.length, 0);
    assert.equal(attempt.failures.length, 1);
    assert.deepEqual(attempt.failures[0].rows, rows);
    // Pasted pages can be unordered. The helper's reviewed output must be ordered.
    if (result.tiers[0]?.tierMinimumUnits === 5000000 && result.tiers[1]?.tierMinimumUnits === 1000000) continue;
    const Items = [result.item,...result.tiers];
    const response = JSON.stringify({...page(),Items,Count:Items.length});
    assert.throws(() => retail.read(rows[0],response,now));
  }
  const noTiers = select();
  delete noTiers.tiers;
  assert.equal(preview(rows,noTiers).matched.length,0);
  const matched = preview(rows,select()).matched;
  matched[0].tiers.pop();
  assert.throws(() => retail.apply(rows,matched,now),/tier/);
  assert.ok(rows.every(r=>r.rate === null));
});

function returned(rows, includeRates = true) {
  const {headers,records} = files.inventory(plan(rows),includeRates);
  const [header,...data] = csv(files.csvTable(headers,records));
  return {data, head:header.cells};
}

test("scope stays local, persists through paste and cannot change after a review", () => {
  const sheet = require("./docs/plan-sheet.js");
  const lines = Array(2).fill("1 Private Link | Global | Private endpoint | GB processed inbound | | Shared");
  let index=0;
  const built=sheet.build(sheet.prepare(lines.join("\n")),new Map(),new Map(),()=>String(++index));
  assert.deepEqual(built.rows.map(r=>r.scope),["Shared","Shared"]);
  const rows = [draft("a",2e6),draft("b",4e6)];
  const result=preview(rows,select());
  assert.throws(()=>retail.apply([rows[0],{...rows[1],scope:"Other"}],result.matched,now),/changed/);
  assert.ok(!JSON.stringify(retail.makeRequests(built.rows)).includes("Shared"));
});

test("a new manual flat quote cannot borrow marginal rates from a previous lookup",()=>{
  const before=lookup("a",2e6);
  const after=row("a",2e6,{rate:0.003,bands:undefined});
  const {head,data}=returned([after]);
  const result=answers.review([before],head,data);
  const [changed]=answers.apply(result,result.conflicts.keys());
  assert.equal(changed.source,"manual");
  assert.equal(changed.rate,0.003);
  assert.equal(changed.bands,undefined);
  assert.equal(calculate([changed]).total,600000);
});

test("moving a row from a per-row allowance to shared usage is an explicit choice",()=>{
  const before=row("a",200,{included:100,scope:undefined,bands:undefined});
  const after=row("a",200,{rate:0,bands:"100=0.1"});
  const {head,data}=returned([after]);
  const result=answers.review([before],head,data);
  assert.deepEqual(answers.apply(result,[]),[model.validateRow(before)]);
  assert.deepEqual(answers.apply(result,result.conflicts.keys()),[after]);
  assert.equal(calculate(answers.apply(result,result.conflicts.keys())).total,1000);
});

test("CSV conflicts bind the first price and marginal rates together, even when the first price is unchanged", () => {
  const rows = [row("a",2e6),row("b",4e6)];
  const replacement = "1000000=0.001 | 5000000=0.0005";
  const {head,data} = returned(rows.map(r=>({...r,bands:replacement})));
  const review = answers.review(rows,head,data.reverse());
  assert.equal(review.conflicts.length,2);
  for (const change of review.conflicts) {
    assert.equal(change.field,"rate");
    assert.equal(change.before,change.after);
    assert.equal(change.beforeBands,bands);
    assert.equal(change.afterBands,replacement);
  }
  assert.deepEqual(answers.apply(review,[]),rows);
  assert.equal(calculate(answers.apply(review,[1])).total,null);
  const revised = answers.apply(review,[1,0]);
  assert.equal(calculate(revised).total,850000);
  assert.equal(answers.review(revised,head,data).unchanged.length,2);
  data[0].cells[head.indexOf("USD per unit")] = "";
  assert.throws(() => answers.review(rows,head,data),/first USD rate/);
});

test("moving a price to another group requires confirmation and retains held tiers on a partial edit", () => {
  const before = row("a",2e6);
  const {head,data} = returned([{...before,scope:"New group"}]);
  const preview = answers.review([before],head,data);
  const index = field => preview.conflicts.findIndex(c=>c.field === field);
  assert.throws(() => answers.apply(preview,[index("rate")]),/Pricing group/);
  const [held] = answers.apply(preview,[index("scope")]);
  assert.equal(held.scope,"New group");
  assert.equal(held.rate,null);
  assert.equal(held.bands,undefined);
  assert.deepEqual(held.previousRate,{source:"manual",reason:"meter",rate:before.rate,bands});
  const again = answers.review([held],head,data);
  assert.deepEqual(answers.apply(again,[]),[held]);
  assert.equal(answers.apply(again,[0])[0].bands,bands);
  assert.deepEqual(answers.apply(preview,[index("rate"),index("scope")]),[{...before,scope:"New group"}]);
});

test("redaction hides marginal rates and copied lookup evidence cannot price a new plan", () => {
  const rows = [lookup("a",2e6),lookup("b",4e6)];
  const redacted = returned(rows,false);
  for (const {cells} of redacted.data) {
    assert.equal(cells[redacted.head.indexOf("Pricing group")],scope);
    assert.equal(cells[redacted.head.indexOf("Additional tiers")],"");
    assert.equal(cells[redacted.head.indexOf("USD per unit")],"");
  }
  const {head,data} = returned(rows);
  assert.deepEqual(answers.apply(answers.review(rows,head,data.reverse())),rows);
  const copy = answers.review([],head,data);
  assert.equal(copy.heldLookups.size,2);
  const imported = answers.apply(copy);
  for (const r of imported) {
    assert.equal(r.rate,null);
    assert.equal(r.scope,scope);
    assert.deepEqual(r.previousRate,{rate:0.004,source:"lookup",reason:"imported",bands,matchedMeter:guid,checkedAt,validUntil});
  }
  assert.equal(calculate(imported).total,null);
  data[0].cells[head.indexOf("Additional tiers")] = "1000000=0.001 | 5000000=0.0005";
  const tampered = answers.review(rows,head,data);
  assert.equal(tampered.heldLookups.size,1);
  assert.deepEqual(answers.apply(tampered),rows);
});

test("saved evidence binds the schedule and group, preserving the baseline at partial expiry", () => {
  const baseline = plan([lookup("a",2e6),lookup("b",4e6)]);
  const project = plan([lookup("a",2e6),lookup("b",4e6,{validUntil:undefined})]);
  const saved = files.save(project,baseline);
  const fresh = files.open(saved,end-1);
  assert.equal(calculate(fresh.project.rows).total,1300000);
  assert.deepEqual(fresh.baseline,baseline);
  const expired = files.open(saved,end);
  assert.deepEqual(expired.baseline,baseline);
  assert.equal(model.calculate(expired.baseline).total,1300000);
  assert.equal(model.calculate(expired.project).missing,2);
  assert.equal(expired.project.rows[0].previousRate.reason,"expired");
  assert.equal(expired.project.rows[0].previousRate.bands,bands);
  assert.equal(expired.project.rows[1].bands,bands);
  assert.equal(model.compare(baseline,expired.project).delta,null);
  const later = files.open(saved,now+86400000);
  assert.ok(later.project.rows.every(r=>r.previousRate?.reason === "expired"));
  for (const patch of [{scope:"Changed"},{bands:"1000000=0.001 | 5000000=0.0005"},{bands:undefined}]) {
    const edited = JSON.parse(saved);
    Object.assign(edited.project.rows[1],patch);
    const loaded = files.open(JSON.stringify(edited),now);
    assert.equal(loaded.project.rows[1].previousRate.reason,"unverified");
    assert.equal(model.calculate(loaded.project).total,null);
    assert.deepEqual(loaded.baseline,baseline);
  }
  const changedUsage = JSON.parse(saved);
  changedUsage.project.rows[0].usage = 1e6;
  changedUsage.project.rows.reverse();
  const restored = files.open(JSON.stringify(changedUsage),now);
  assert.equal(model.calculate(restored.project).total,1200000);
  assert.equal(model.compare(restored.baseline,restored.project).delta,-100000);
});
