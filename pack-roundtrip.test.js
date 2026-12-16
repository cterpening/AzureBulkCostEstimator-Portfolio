"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const answers = require("./docs/plan-answers.js");
const files = require("./docs/plan-files.js");
const model = require("./docs/plan-model.js");
const retail = require("./docs/plan-retail.js");
const workbook = require("./docs/plan-workbook.js");
const { services } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");
const { csv } = require("./docs/plan-import.js");

const checkedAt = "2026-12-01T10:00:00Z", now = Date.parse(checkedAt);
const validUntil = "2026-12-01T11:00:00Z";
const plan = rows => ({ name: "Fictional pack prices", budget: null, rows });
const meter = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const cpu = {
  id: "cpu", name: "Example compute", region: "eastus", service: "Container Instances",
  sku: "Standard", quantity: 2, usage: 1800, unit: "vCPU-second", included: 0,
  rate: 0.012345679, priceUnits: 3600, source: "lookup", matchedMeter: meter(1), checkedAt, validUntil
};
const arc = {
  ...cpu, id: "arc", name: "Example maintenance", service: "Update Manager", region: "Global",
  sku: "Arc after benefits", usage: 31, usageBasis: "combined", unit: "server-day",
  rate: 4.375, priceUnits: 31, matchedMeter: meter(2)
};
const hourly = {
  id: "hour", name: "Example hourly", service: cpu.service, sku: cpu.sku, region: "westus",
  unit: "GB-hour", quantity: 1, usage: 730, included: 0, source: "lookup",
  matchedMeter: meter(3), rate: 0.25, checkedAt
};
const rows = [cpu, arc, hourly];
const field = (head, cells, key) => cells[head.indexOf(key)];
const read = (current, {headers, records}) => {
  const [header, ...body] = csv(files.csvTable(headers, records));
  return answers.review(current, header.cells, body, now);
};

test("a saved lookup binds the exact numerator and denominator to the offer and its prior evidence", () => {
  const project = plan(rows);
  const saved = files.save(project, project);
  const reopened = files.open(saved, now);
  assert.deepEqual(reopened, {project, baseline: project});
  assert.equal(model.calculate(reopened.project).total, 1 + 438 + 18250);
  for (const edit of [
    data => { delete data.project.rows[0].priceUnits; },
    data => { data.project.rows[0].priceUnits = 31; },
    data => { data.lookupBasis.cpu.pop(); },
    data => { data.project.rows[0].priceUnits = 31; data.lookupBasis.cpu.splice(-1,1,31); },
    data => { delete data.project.rows[0].priceUnits; data.lookupBasis.cpu.pop(); }
  ]) {
    const data = JSON.parse(saved);
    edit(data);
    const opened = files.open(JSON.stringify(data), now);
    assert.equal(opened.project.rows[0].rate, null);
    assert.equal(opened.project.rows[0].previousRate.reason, "unverified");
    assert.deepEqual(opened.baseline, project);
  }
  // Losing the denominator would overflow the cost limit for this
  // otherwise valid row. Preserve the inventory and hold the old price.
  const huge = {...cpu, quantity: 1000000, usage: 1000000000, rate: 0.2};
  const corrupted = JSON.parse(files.save(plan([huge])));
  delete corrupted.project.rows[0].priceUnits;
  const [held] = files.open(JSON.stringify(corrupted), now).project.rows;
  assert.equal(held.quantity, huge.quantity);
  assert.equal(held.rate, null);
  assert.equal(held.previousRate.reason, "unverified");
  const expired = files.open(saved, Date.parse(validUntil));
  for (const [i, before] of [cpu, arc].entries()) {
    const held = expired.project.rows[i];
    assert.equal(held.rate, null);
    assert.equal(held.previousRate.priceUnits, before.priceUnits);
    assert.equal(held.previousRate.rate, before.rate);
  }
  assert.deepEqual(expired.baseline, project);
  assert.deepEqual(files.open(files.save(expired.project), Date.parse(validUntil)).project, expired.project);
});

test("CSV inputs redact prices by default and never copy the pack amount into a per-unit cell", () => {
  const project = plan(rows);
  const hidden = files.inventory(project);
  assert.ok(!hidden.headers.includes("Lookup price USD") && !hidden.headers.includes("Units per price"));
  assert.ok(hidden.records.every(record => record[8] === null && record[9] === null));
  assert.deepEqual(answers.apply(read(rows, hidden), [], now), rows);
  const sheet = files.inventory(project, true, true);
  const { headers, records } = sheet;
  for (const [i, row] of rows.entries()) {
    const get = key => field(headers, records[i], key);
    assert.equal(get("Lookup price USD"), row.priceUnits ? row.rate : null);
    assert.equal(get("Units per price"), row.priceUnits ?? null);
    assert.equal(get("USD per unit"), row.priceUnits ? null : row.rate);
    assert.equal(get("Rate source"), "lookup");
  }
  const detached = read([], sheet);
  assert.equal(detached.heldLookups.size, 3);
  const held = answers.apply(detached, [], now);
  for (const [i, item] of held.entries()) {
    assert.equal(item.rate, null);
    assert.equal(item.source, "missing");
    assert.equal(item.previousRate.rate, rows[i].rate);
    assert.equal(item.previousRate.priceUnits, rows[i].priceUnits);
    assert.equal(item.previousRate.matchedMeter, rows[i].matchedMeter);
  }
  const repeat = read(held, sheet);
  assert.deepEqual(answers.apply(repeat, [], now), held);
  records[1][headers.indexOf("Monthly usage")] = 16;
  const changed = read(rows, sheet);
  assert.equal(changed.conflicts.length, 1);
  const updated = answers.apply(changed, [0], now);
  assert.deepEqual(updated[1], {...arc, usage: 16});
  assert.equal(model.calculate(plan(updated)).rows[1].cost, 226);
});

test("mixed columns, partial denominators, copied amounts and currency conflicts cannot become per-unit quotes", () => {
  function edited(patch) {
    const sheet = files.inventory(plan([cpu]), true);
    for (const [key, value] of Object.entries(patch)) {
      if (!sheet.headers.includes(key)) sheet.headers.push(key);
      sheet.records[0][sheet.headers.indexOf(key)] = value;
    }
    return sheet;
  }
  for (const patch of [
    {"USD per unit": cpu.rate}, {"Lookup price USD": ""}, {"Units per price": ""},
    {"Units per price": "3.5"}, {"Lookup price USD": "1e9"}, {"Currency": "EUR"},
    {"Additional tiers": "10=2"}, {"Rate source": "manual"}
  ]) assert.throws(() => read([cpu], edited(patch)), /Row 2\./);
  const altered = read([cpu], edited({"Units per price": "31"}));
  assert.equal(altered.heldLookups.size, 1);
  assert.deepEqual(answers.apply(altered, [], now), [cpu]);
  const moved = read([cpu], edited({"Region":"westus"}));
  const [updated] = answers.apply(moved, [0], now);
  assert.equal(updated.rate, null);
  assert.equal(updated.previousRate.priceUnits, 3600);
  assert.equal(updated.previousRate.reason, "meter");
  const manual = read([cpu], edited({
    "USD per unit": cpu.rate, "Rate source": "manual", "Units per price": "",
    "Lookup price USD": "", "Matched meter ID": "", "Lookup checked UTC": "", "Offer ends UTC": ""
  }));
  assert.equal(manual.conflicts[0].beforePriceUnits, 3600);
  assert.deepEqual(answers.apply(manual, [], now), [cpu]);
  const [replacement] = answers.apply(manual, [0], now);
  assert.equal(replacement.source, "manual");
  assert.equal(replacement.rate, cpu.rate);
  assert.equal(replacement.priceUnits, undefined);
});

// The exporter writes uncompressed inline XML. Read the stored numeric
// cells, not the number format displayed by a particular spreadsheet app.
function sheetRows(bytes, name) {
  const sheets = Buffer.from(bytes).toString("utf8").match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
  const sheet = sheets.find(xml => xml.includes(">" + name + "</t>"));
  assert.ok(sheet, name);
  const data = Array.from(sheet.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g))
    .filter(([, n]) => Number(n) >= 5)
    .map(([, , line]) => Array.from(line.matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/g),
      ([, raw]) => raw?.replace(/<[^>]*>/g,"") ?? ""));
  const [header, ...records] = data;
  return {header, records, sheet};
}

test("Excel returns input prices separately, including supplementary guidance and ordinary rates", () => {
  const project = plan(rows);
  const original = files.inventory(project, true, true);
  const bytes = workbook.inventory(original, services, guides, retail);
  const {header, records, sheet} = sheetRows(bytes, "Inventory");
  assert.deepEqual(header, original.headers);
  assert.equal(field(header, records[0], "USD per unit"), "");
  assert.equal(Number(field(header, records[0], "Lookup price USD")), cpu.rate);
  assert.equal(Number(field(header, records[1], "Units per price")), 31);
  assert.equal(field(header, records[2], "USD per unit"), "0.25");
  assert.match(sheet, /AND\(LEN\(TRIM\(J6\)\)/);
  const guidance = sheetRows(bytes, "Guidance").records;
  assert.deepEqual(guidance.slice(0, header.length).map(row => row[0]), header);
  assert.ok(guidance.some(row => row[0] === "Units per price" && row[2].includes("3,600")));
  assert.ok(sheetRows(bytes, "Retail offers").records.some(row => row.includes("1 Hour = 3600 vCPU-second")));
  assert.ok(sheetRows(bytes, "Retail offers").records.some(row => row.includes("1/Month = 31 server-day")));
  const changes = answers.review(rows, header, records.reverse().map((cells,i) => ({cells, number:i+6})), now);
  assert.equal(changes.unchanged.length, 3);
  assert.deepEqual(answers.apply(changes, [], now), rows);
});

test("CSV and workbook reports distinguish grouped packs, active per-unit quotes and historical denominators", () => {
  const project = plan([{...cpu, scope:"Workers"}, hourly]);
  const baseline = plan([arc, cpu, hourly]);
  const [head, ...report] = csv(files.exportCSV(project, baseline, now));
  const get = (id, key) => field(head.cells, report.find(({cells}) => field(head.cells, cells, "ID") === id).cells, key);
  assert.equal(get(cpu.id,"RateUSD"), "");
  assert.equal(get(cpu.id,"LookupPriceUSD"), "0.012345679");
  assert.equal(get(cpu.id,"UnitsPerPrice"), "3600");
  assert.equal(get(cpu.id,"MonthlyUSD"), "0.01");
  assert.equal(get(hourly.id,"RateUSD"), "0.25");
  assert.equal(get(hourly.id,"LookupPriceUSD"), "");
  assert.equal(get(arc.id,"BaselineLookupPriceUSD"), "4.375");
  assert.equal(get(arc.id,"BaselineUnitsPerPrice"), "31");
  assert.equal(get(arc.id,"BaselineUnit"), "server-day");
  const bytes = workbook.build(project, baseline, now);
  const charges = sheetRows(bytes, "Charges");
  const group = sheetRows(bytes, "Pricing groups");
  for (const sheet of [charges, group]) {
    assert.equal(field(sheet.header,sheet.records[0],"USD per unit"), "");
    assert.equal(field(sheet.header,sheet.records[0],"Units per price"), "3600");
    assert.equal(field(sheet.header,sheet.records[0],"Lookup price USD"), "0.012345679");
  }
  assert.equal(field(group.header, group.records[0], "Tier USD"), "0.01");
  const {header, records} = sheetRows(bytes, "Comparison");
  const removed = records.find(line => field(header, line, "Charge ID") === arc.id);
  assert.equal(field(header, removed, "Baseline lookup price USD"), "4.375");
  assert.equal(field(header, removed, "Baseline units per price"), "31");
  assert.equal(field(header, removed, "Baseline unit"), "server-day");
});

test("10,000 grouped seconds and managed days preserve precise meter prices after two sorted returns", () => {
  const fleet = Array.from({length:10000}, (_, i) => ({
    ...(i%2 ? arc : cpu), id:"row-"+i, scope:i%2 ? "Servers" : "Containers",
    usage:i%2 ? 1 : 1800
  }));
  const project = plan(fleet);
  const restored = files.open(files.save(project), now).project;
  assert.deepEqual(restored, project);
  const sheet = files.inventory(restored, true, true);
  sheet.records.reverse();
  let current = restored.rows;
  for (let pass=0;pass<2;pass++) {
    const result = read(current, sheet);
    assert.equal(result.unchanged.length, 10000);
    assert.equal(result.heldLookups.size, 0);
    current = answers.apply(result, [], now);
    assert.deepEqual(current, fleet);
    const summary = model.calculate(plan(current));
    // 5,000 hours at the full hourly price. 5,000 days at 1/31 of the monthly price.
    assert.equal(summary.total, 6173+70565);
    assert.equal(summary.rows.reduce((cents, row) => cents + row.cost, 0), summary.total);
  }
});
