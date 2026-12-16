"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const files = require("./docs/plan-files.js");
const model = require("./docs/plan-model.js");

const header = "Name,Service,Region,SKU,Unit,Quantity,Usage,Included,RateUSD";
const record = "DB,SQL,,,hours,2,10,1,0.125";
const parseOne = line => files.parseCSV(header + "\n" + line);
const row = parseOne(record)[0];
const missing = { ...row, id: "unknown", rate: null, source: "missing" };
const plan = { name: "Shop", budget: 5, rows: [row] };

test("changing saved lookup dimensions, rate or evidence holds the offer but preserves the baseline", () => {
  const checkedAt = "2026-05-01T12:00:00Z", now = Date.parse(checkedAt);
  const matchedMeter = "00000000-0000-4000-8000-000000000001";
  const offer = { ...row, service: "Virtual Machines", sku: "Standard_D2s_v5",
    region: "eastus", unit: "hour", source: "lookup", rate: 0.1, id: "__proto__", checkedAt, matchedMeter };
  const priced = { ...plan, rows: [offer, missing] };
  const saved = files.save(priced, priced);
  assert.deepEqual(files.open(saved, now), { project: priced, baseline: priced });
  for (const patch of [{ sku: "Standard_D4s_v5" }, { region: "westus" }, { unit: "day" },
    { service: "Batch" }, { rate: 0 }, { rate: 0.25 }, { id: "other" },
    { matchedMeter: matchedMeter.slice(0,-1) + "2" }, { meterId: matchedMeter },
    { checkedAt: new Date(now - 1000).toISOString() }, { validUntil: "2026-05-02T12:00:00Z" }, {}]) {
    const data = JSON.parse(saved);
    Object.assign(data.project.rows[0], patch);
    if (!Object.keys(patch).length) delete data.lookupBasis;
    const opened = files.open(JSON.stringify(data), now);
    assert.equal(opened.project.rows[0].rate, null);
    assert.equal(opened.project.rows[0].previousRate.reason, "unverified");
    assert.deepEqual(opened.baseline, priced);
    assert.deepEqual(files.open(files.save(opened.project), now).project, opened.project);
  }
  const reordered = JSON.parse(saved);
  reordered.project.rows.reverse();
  Object.assign(reordered.project.rows[1], { name: "Updated", usage: 20, quantity: 3 });
  assert.deepEqual(files.open(JSON.stringify(reordered), now).project, reordered.project);
  for (const invalid of [{ service: "Unsupported" }, { rate: 0 }, { region: "" }, { sku: "" }]) {
    const data = files.save({ ...plan, rows: [{ ...offer, ...invalid }] });
    assert.equal(model.calculate(files.open(data, now).project).total, null);
  }
});

test("manual entry time is opt-in and separate from the checked date of a retail lookup", () => {
  const checkedAt = "2025-01-03T01:02:03Z";
  const manual = { ...row, checkedAt };
  const lookup = { ...manual, id: "vm2", source: "lookup" };
  const answers = require("./docs/plan-answers.js");
  for (const rows of [[manual], [manual, lookup]]) {
    const priced = { ...plan, rows };
    assert.ok(!JSON.stringify(files.inventory(priced)).includes(checkedAt));
    const sheet = files.inventory(priced, true);
    assert.equal(sheet.headers.at(-1), "Manual entry UTC");
    const returned = answers.review([], sheet.headers, sheet.records.map((cells,i) => ({ number: i + 2, cells })));
    assert.deepEqual(returned.rows[0], manual);
    if (rows.length > 1) {
      assert.equal(returned.rows[1].rate, null);
      assert.equal(returned.rows[1].previousRate.checkedAt, checkedAt);
    }
  }
});

test("source locations survive a private save without exposing them in input sheets", () => {
  for (const origin of ["List line 5", "Excel VM nodes row 64", "CSV row 2", "Clipboard row 8", "Returned row 6"]) {
    const project = { ...plan, rows: [{ ...row, origin }] };
    assert.deepEqual(files.open(files.save(project)).project, project);
    assert.ok(!files.inventory(project).records[0].includes(origin));
  }
  const other = { ...plan, rows: [{ ...row, origin: "/private/inventory.csv" }] };
  assert.deepEqual(files.open(files.save(other)).project, plan);
});

test("editable inventories preserve the reviewed five lines without inventing answers", () => {
  const importer = require("./docs/plan-import.js");
  const { rows } = importer.roughList("4 VMs\n4 managed disks\nSQL\nBlob Storage\n1 VM");
  rows[2] = importer.resolveMatch(rows[2], "SQL Database");
  const { headers, records } = files.inventory({ ...plan, rows });
  assert.deepEqual(records.map(r => r[4]), [4, 4, null, null, 1]);
  assert.ok(records.every(r => r[6] === null && r[8] === null && r[9] === null));
  assert.deepEqual(records.map(r => r[10]), rows.map(r => r.id));
  const csv = files.csvTable(headers, records);
  const [head, ...data] = importer.csv(csv);
  assert.doesNotMatch(csv, /Shop|budget|total|sample/i);
  const parsed = importer.convert(data, importer.guess(head.cells));
  assert.deepEqual(parsed.rows, rows.map((r, i) => ({ ...r, id: "row-" + (i + 2) })));
});

test("rates are opt-in, sample prices never leave in editable files, zero and commas survive", () => {
  const rows = [row, { ...row, id: "ex", source: "sample", rate: 55.99 },
    { ...row, id: "free", source: "lookup", rate: 0, usage: 0, name: 'Unit, "west"' }, missing];
  const project = { ...plan, rows };
  const hidden = files.inventory(project);
  assert.ok(hidden.records.every(r => r[8] === null));
  const { headers, records } = files.inventory(project, true);
  assert.deepEqual(records.map(r => r.slice(8, 10)), [[0.125, "manual"], [null, "sample"], [0, "lookup"], [null, null]]);
  const csv = files.csvTable(headers, records);
  assert.doesNotMatch(csv, /55\.99/);
  assert.equal(require("./docs/plan-import.js").csv(csv)[3].cells[0], 'Unit, "west"');
  assert.equal(rows[1].rate, 55.99);
});

function report(project, baseline, api = files) {
  const text = api.exportCSV(project, baseline);
  assert.ok(text.startsWith("\uFEFF") && text.endsWith("\r\n"));
  const [columns, ...lines] = require("./docs/plan-import.js").csv(text).map(row => row.cells);
  assert.equal(new Set(columns).size, columns.length);
  return lines.map(values => {
    assert.equal(values.length, columns.length);
    return Object.fromEntries(columns.map((name, i) => [name, values[i]]));
  });
}

test("the Node and browser APIs load the same sample project", () => {
  assert.equal(globalThis.PlanFiles, files);
  const browser = { TextEncoder, PlanRetail:require("./docs/plan-retail.js") };
  for (const file of [
    "plan-model", "plan-files", "catalog-compute", "catalog-data", "catalog-network", "catalog-apps",
    "plan-services", "retail-extras", "charges-apps", "charges-data", "charges-network", "plan-components", "plan-review"
  ]) {
    vm.runInNewContext(readFileSync("./docs/" + file + ".js", "utf8"), browser);
  }
  for (const api of [files, browser.PlanFiles]) {
    assert.ok(Object.isFrozen(api));
    const rows = api.parseCSV(api.template());
    assert.equal(rows.length, 3);
    assert.equal(new Set(rows.map(item => item.service)).size, 3);
    assert.ok(rows.every(item => item.source === "sample"));
    const result = model.calculate({ ...plan, rows });
    assert.equal(result.total, 57085);
    assert.equal(result.annual, 685020);
    const total = report(result, null, api).at(-1);
    assert.equal(total.Status, "Priced subtotal");
    assert.ok(Number(total.OpenRelated) > 0);
    assert.deepEqual([total.IncompleteRows, total.MissingRates, total.SampleRates, total.MonthlyUSD, total.AnnualUSD],
      ["0", "0", "3", "570.85", "6850.20"]);
    assert.equal(api.open(api.save(result)).project.rows.length, 3);
  }
});

test("accept BOM, quoted and reordered fields, optional Source, blanks and real zero prices", () => {
  const rows = files.parseCSV([
    "\uFEFFSource,Service, UNIT ,name, SKU ,Region,RateUSD,Quantity,Included,Usage",
    'LOOKUP,SQL,hour,"  DB, ""North""  ",Example,eastus,.123456,2,2.25,10',
    "sample,SQL,hour,DB,,,,1,0,0",
    ",SQL,hour,DB,,,0,1,0,0"
  ].join("\r\n"));
  assert.deepEqual(rows[0], {
    id: "csv-1", name: 'DB, "North"', service: "SQL", sku: "Example", region: "eastus",
    unit: "hour", rate: null, quantity: 2, included: 2.25, usage: 10, source: "missing",
    previousRate: {source:"lookup",reason:"imported",rate:.123456}
  });
  assert.equal(new Set(rows.map(item => item.id)).size, 3);
  assert.equal(rows[1].rate, null);
  assert.equal(rows[1].source, "missing");
  assert.equal(rows[2].rate, 0);
  assert.equal(rows[2].source, "manual");
  assert.equal(row.source, "manual");
  assert.equal(parseOne("DB,SQL,,,hours,1,10,0,")[0].source, "missing");
});

test("reject ambiguous headers, wrong field counts, malformed quoting and embedded newlines", () => {
  assert.throws(() => files.parseCSV(null), TypeError);
  assert.throws(() => files.parseCSV(""), /empty/);
  assert.throws(() => files.parseCSV(header), /at least one/);
  assert.throws(() => files.parseCSV(header + ", name "), /Duplicate/);
  assert.throws(() => files.parseCSV(header + ",Other"), /Unexpected/);
  assert.throws(() => files.parseCSV(header.replace("Usage,", "")), /Usage/);
  for (const bad of ["DB", record + ",", '"DB', '"DB"x', 'D"B', '"D\nB"', "D\u0000B", "D\u202eB"]) {
    assert.throws(() => parseOne(bad), /Line 2/);
  }
  assert.throws(() => parseOne(record + "\n\n"), /Line 3/);
});

test("require decimal values, valid sources and model-validated labels and limits", () => {
  for (const value of ["-2", "+1", "1e3", "0x2", "1.1234567891", "=1", "3%", "NaN"]) {
    assert.throws(() => parseOne(record.replace("0.125", value)), /Line 2.*RateUSD/);
  }
  assert.throws(() => parseOne(record.replace(",2,", ",1.5,")), /Quantity/);
  assert.throws(() => parseOne(record.replace(",2,", ",0,")), /Quantity/);
  assert.throws(() => parseOne(record.replace(",10,", ",3kg,")), /Usage/);
  assert.throws(() => parseOne(record.replace(",1,", ",1000000001,")), /Included/);
  assert.throws(() => files.parseCSV(header + ",Source\n" + record + ",other"), /Source/);
  assert.throws(() => files.parseCSV(header + ",Source\n" + record + ",missing"), /missing/);
  for (const name of ["=1", " +1", "＠text", "-1"]) {
    assert.throws(() => parseOne(record.replace("DB", name)), /formula/);
  }
});

test("cap input size in UTF-8 bytes and reject excess rows", () => {
  const rows = Array(10000).fill(record).join("\r\n");
  assert.equal(parseOne(rows + "\r\n").length, 10000);
  assert.throws(() => parseOne(rows + "\n" + record), /10000/);
  assert.throws(() => parseOne("\n".repeat(15000)), /10000/);
  for (const read of [files.parseCSV, files.open]) {
    assert.throws(() => read("é".repeat(16 * 1024 * 1024) + "x"), /32 MiB/);
  }
});

test("JSON keeps canonical inputs only and validates the current project and baseline", () => {
  const calculated = model.calculate(plan);
  const baseline = { ...plan, name: "Original", budget: null, rows: [missing] };
  const text = files.save({ ...calculated, notes: "ignored" }, baseline);
  assert.deepEqual(JSON.parse(text), { version: 1, project: plan, baseline });
  assert.deepEqual(files.open("\uFEFF" + text), { project: plan, baseline });
  const saved = JSON.parse(files.save(plan));
  saved.project.rows[0].cost = -1;
  saved.project.rows[0].extraneous = { text: "ignored" };
  saved.project.total = 9999;
  assert.deepEqual(files.open(JSON.stringify(saved)), { project: plan, baseline: null });

  for (const invalid of ["", "{", "null", "[]", '{"version":2}', '{"version":1}']) {
    assert.throws(() => files.open(invalid));
  }
  assert.throws(() => files.save({ ...plan, rows: [row, row] }), /Duplicate/);
  assert.throws(() => files.open(JSON.stringify({ ...saved, baseline: { ...plan, budget: -1 } })), /baseline/i);
  assert.throws(() => files.open(JSON.stringify({ ...saved, project: { ...plan, rows: [{ ...row, rate: "1" }] } })));
});

test("a 10,000-row project and baseline fit in one file with maximum-length multibyte labels", () => {
  const full = "東".repeat(80);
  const large = {
    name: full, budget: null,
    rows: Array.from({ length: 10000 }, (_, i) => ({
      ...row, id: String(i).padStart(64, "x"), name: "東".repeat(128), region: full, sku: full,
      service: full.slice(0, 64), unit: full.slice(0, 48)
    }))
  };
  const saved = files.save(large, large);
  assert.ok(Buffer.byteLength(saved) < 32 * 1024 * 1024);
  const loaded = files.open(saved);
  for (const project of [loaded.project, loaded.baseline]) {
    assert.equal(project.rows.length, 10000);
    assert.deepEqual(project.rows.at(-1), large.rows.at(-1));
  }
});

test("an unpriced inventory cannot look like a confirmed zero-cost plan", () => {
  const unknown = report({...plan, rows:[missing]}).at(-1);
  assert.equal(unknown.KnownMonthlyUSD, "");
  assert.equal(unknown.MonthlyUSD, "");
  const free = report({...plan, rows:[{...row,rate:0}]}).at(-1);
  assert.equal(free.KnownMonthlyUSD, "0.00");
  assert.equal(free.MonthlyUSD, "0.00");
  const mixed = report({...plan, rows:[missing,{...row,rate:0}]}).at(-1);
  assert.equal(mixed.KnownMonthlyUSD, "0.00");
  assert.equal(mixed.MonthlyUSD, "");
});

test("draft usage, quantity and rates stay unknown through CSV, JSON and reports", () => {
  const drafts = files.parseCSV([
    header, "VM,Compute,,,hours,,10,1,2", "Logs,Storage,,,GB,3,,0,2", "Unknown,Other,,,GB,,,0,"
  ].join("\n"));
  const project = { ...plan, rows: [row, ...drafts.map(item => ({ ...item, id: item.id + "-draft" }))] };
  assert.deepEqual(files.open(files.save(project)).project, project);
  const [known, quantity, usage, blank, total] = report(project);
  assert.equal(known.GrossUnits, "20");
  assert.equal(known.BilledUnits, "19");
  assert.equal(known.MonthlyUSD, "2.38");
  assert.equal(known.RateUSD, "0.125");
  assert.equal(known.Source, "manual");
  assert.equal(quantity.Quantity, "");
  assert.equal(usage.Usage, "");
  assert.equal(blank.RateUSD, "");
  assert.equal(blank.Source, "missing");
  for (const item of [quantity, usage, blank]) {
    assert.equal(item.GrossUnits, "");
    assert.equal(item.BilledUnits, "");
    assert.match(item.Status, /Missing/);
  }
  assert.equal(total.KnownMonthlyUSD, "2.38");
  assert.equal(total.Status, "Incomplete");
  assert.equal(total.IncompleteRows, "3");
  assert.equal(total.MissingRates, "1");
  for (const item of [quantity, usage, blank, total]) {
    assert.equal(item.MonthlyUSD, "");
    assert.equal(item.AnnualUSD, "");
    assert.equal(item.BudgetRemainingUSD, "");
  }
});

test("report matches rows by ID and exports signed changes, removed items and both budgets", () => {
  const project = { ...plan, name: "Revised", budget: 1, rows: [
    { ...row, name: "Renamed", usage: 5 }, { ...row, id: "new", usage: 3 }
  ] };
  const baseline = { ...plan, rows: [row, { ...row, id: "old" }] };
  const [kept, added, removed, prior, total] = report(project, baseline);
  assert.equal(kept.Name, "Renamed");
  assert.equal(kept.CostChange, "Decreased");
  assert.equal(kept.MonthlyDeltaUSD, "-1.25");
  assert.equal(kept.AnnualDeltaUSD, "-15.00");
  assert.equal(added.CostChange, "Added");
  assert.equal(added.MonthlyDeltaUSD, "0.63");
  assert.equal(removed.CostChange, "Removed");
  assert.equal(removed.MonthlyDeltaUSD, "-2.38");
  assert.equal(prior.Record, "Baseline total");
  assert.equal(prior.BudgetUSD, "5.00");
  assert.equal(total.BaselineMonthlyUSD, "4.76");
  assert.equal(total.MonthlyUSD, "1.76");
  assert.equal(total.MonthlyDeltaUSD, "-3.00");
  assert.equal(total.AnnualDeltaUSD, "-36.00");
  assert.equal(total.BudgetUSD, "1.00");
  assert.equal(total.BudgetRemainingUSD, "-0.76");
  const incomplete = report({ ...project, rows: [missing] }, baseline);
  for (const item of [incomplete[0], incomplete.at(-1)]) {
    assert.equal(item.MonthlyDeltaUSD, "");
    assert.equal(item.AnnualDeltaUSD, "");
  }
});

test("report safely quotes labels and protects spreadsheet-like IDs without changing numeric signs", () => {
  const project = { ...plan, name: 'A, "B"', rows: [{ ...row, id: "-A1", name: 'Store, "East"' }] };
  const output = files.exportCSV(project);
  assert.ok(output.includes('"A, ""B""",Item,\'-A1,"Store, ""East"""'));
  assert.equal(output.split("\r\n").length, 4);
});

test("report retains cents near the budget limit and on large individual projections", () => {
  const large = { ...row, quantity: 5, usage: 900719925.474099, included: 0, rate: 10000 };
  const [item, , total] = report({ ...plan, budget: 42000000000000.02, rows: [large, missing] });
  assert.equal(item.MonthlyUSD, "45035996273704.95");
  assert.equal(item.AnnualUSD, "540431955284459.40");
  assert.equal(total.BudgetUSD, "42000000000000.02");
});
