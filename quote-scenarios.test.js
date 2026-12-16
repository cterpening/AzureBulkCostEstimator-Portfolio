"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");
const review = require("./docs/plan-review.js");
const retail = require("./docs/plan-retail.js");
const sheet = require("./docs/plan-sheet.js");
const {profiles, match} = require("./docs/plan-services.js");

// Test the exact fictional CSV a reader pastes, with no external prices or clock dependency.
const doc = fs.readFileSync(path.join(__dirname, "QUOTE-SCENARIOS.md"), "utf8");
const [head, ...body] = csv(doc.split("```csv")[1].split("```")[0].trim());
const quoteUntil = "2030-06-01T00:00:00Z";
const end = Date.parse(quoteUntil), before = end - 1;
const source = answers.apply(answers.review([], head.cells, body, before), [], before);
const project = rows => ({name:"Fictional", budget:null, rows});
const calculate = rows => model.calculate(project(rows));
const row = id => source.find(r => r.id === id);
const reviewer = {id:"workload", label:"Access reviewers"};
const licenseReview = {id:"p1",label:"Potential duplicate licenses",reason:"P1 staff and P2 reviewers belong to different tenants"};
const decisions = [
  {...reviewer, link:"reviewers"},
  {id:"replication", label:"Replica storage", link:"replica"},
  {id:"replication", label:"Replication transactions", link:"writes"},
  {id:"replication", label:"Replication data transfer", link:"transfer"},
  {id:"replication", label:"Agent-based dependency analysis", reason:"Agentless only"},
  {id:"replica", label:"Read operations", reason:"No billable reads"},
  {id:"replica", label:"Write operations", reason:"Already included in writes"},
  {id:"replica", label:"Data retrieval", reason:"No retrieval"},
  {id:"replica", label:"Outbound bandwidth", link:"transfer"},
  {id:"transfer", label:"Inter-region transfer", reason:"No inter-region traffic"},
  {id:"plan", label:"Additional protected IPs", links:["ip-a","ip-b"]},
  {id:"calls", label:"Mixed recording", link:"mixed"},
  {id:"calls", label:"Unmixed audio recording", link:"unmixed"},
  {id:"calls", label:"Closed captions", reason:"No captions"},
  {id:"calls", label:"Chat messages", reason:"No chat"},
  {id:"calls", label:"Email sends", link:"sends"},
  {id:"calls", label:"Email transfer", link:"email-mb"}
];

function example(service, ids, cents) {
  const rows = ids.map(row);
  assert.equal(rows[0].service, service);
  assert.equal(rows[0].unit, profiles[service].unit);
  assert.equal(rows[0].sku, profiles[service].sku);
  if (["DDoS Protection","Communication Services"].includes(service)) {
    assert.equal(retail.quoteAdvice(rows[0]),"");
    assert.ok(retail.options(service).some(r=>r.unit===rows[0].unit));
  } else assert.match(retail.quoteAdvice(rows[0]), /quote/i);
  const linked = review.apply(rows, decisions.filter(d => ids.includes(d.id)));
  assert.equal(review.inspect(linked, before).open, 0);
  assert.equal(calculate(rows).total, cents);
  const result = calculate(linked);
  assert.equal(result.total, cents);
  return result;
}

test("Power BI Pro counts paid user-months once per tenant at a quoted partial term", () => {
  const [pro] = example("Power BI Pro", ["pro"], 8500).rows;
  assert.equal(pro.quantity, 1);
  assert.equal(pro.gross, (25 - 8) * 0.5);
  assert.equal(pro.rate, 120 / 12);
  assert.equal(calculate([{...row("pro"), usage:17}]).total, 17000);
});

test("Entra ID P1 seats exclude distinct E3 and E5 entitlements", () => {
  const [p1] = example("Entra ID", ["p1"], 8000).rows;
  assert.equal(p1.quantity, 45 - 20 - 5);
  assert.equal(p1.billed, 20);
  assert.equal(p1.rate, 4);
});

test("Workload ID counts eligible identities separately from uncovered P2 reviewers", () => {
  const [apps, people] = example("Entra Workload ID", ["workload","reviewers"], 1800).rows;
  assert.deepEqual([apps.billed, apps.cost], [3 + 2, 1000]);
  assert.deepEqual([people.sku, people.billed, people.cost], ["P2", 2 - 1, 800]);
  assert.throws(() => review.apply(source, [{...reviewer, link:"p1"}]));
  const changed = review.apply(source, [{...reviewer, link:"reviewers"}])
    .map(r => r.id === "reviewers" ? {...r, sku:"P1"} : r);
  assert.equal(review.inspect(changed, before).items.find(i => i.label === reviewer.label).state, "open");
  const [, added] = review.apply([row("workload")], [{...reviewer, add:"new"}]);
  let index = 0;
  const selected = new Map([[apps.service, new Set([reviewer.label])]]);
  const [, pasted] = sheet.build(sheet.prepare(apps.service), new Map(), selected, () => "id" + ++index).rows;
  for (const draft of [added, pasted]) {
    assert.deepEqual([draft.service, draft.sku, draft.unit], ["Entra ID", "P2", "user-month"]);
    assert.equal(draft.quantity, null);
    assert.equal(draft.rate, null);
    assert.equal(calculate([row("workload"), draft]).total, null);
  }
});

test("Azure Catalyst leaves day-one expenses when both machines qualify for the first 180 days", () => {
  assert.equal(match("Azure Catalyst"), "Azure Migrate");
  const ids = ["replication","replica","writes","transfer"];
  const result = example("Azure Migrate", ids, 3000);
  assert.equal(result.rows[0].usageBasis, "combined");
  assert.equal(result.rows[0].quantity, 2);
  assert.deepEqual(result.rows.map(r => r.billed), [1, 200, 40000 / 10000, 20]);
  assert.deepEqual(result.rows.map(r => r.cost), [2000, 800, 100, 100]);
  assert.equal(calculate([{...row("replication"), usage:0}, ...ids.slice(1).map(row)]).total, 1000);
});

test("Network Protection pools the first 100 IPs across two networks and prices the plan once", () => {
  const result = example("DDoS Protection", ["plan","ip-a","ip-b"], 30000);
  assert.equal(result.pricingGroups.length, 1);
  const [group] = result.pricingGroups;
  assert.deepEqual([group.count, group.units, group.free, group.billed, group.cost], [2, "120", "100", "20", 10000]);
  assert.deepEqual(result.rows.map(r => r.cost), [20000, 5833, 4167]);
  const cost = patch => calculate([row("plan"), row("ip-a"), {...row("ip-b"), ...patch}]);
  assert.equal(cost({usage:30}).total, 20000);
  assert.equal(cost({usage:31}).total, 20500);
  assert.equal(cost({quoteRef:"Other plan"}).total, null);
  assert.throws(() => cost({included:100}), /included/i);
});

test("Communication Services distinguishes mixed and unmixed audio, email sends and MB", () => {
  const ids = ["calls","mixed","unmixed","sends","email-mb"];
  const {rows} = example("Communication Services", ids, 400);
  assert.deepEqual(rows.map(r => r.billed), [2 * 2 * 10, 10, 2 * 10, 100, 100 * 0.2]);
  assert.deepEqual(rows.map(r => r.cost), [120, 40, 40, 100, 100]);
  assert.throws(() => review.apply(source, [{id:"calls", label:"Mixed recording", link:"unmixed"}]));
});

function status(rows) {
  const [header, ...records] = csv(files.exportCSV(project(rows), null, before));
  return records.at(-1).cells[header.cells.indexOf("Status")];
}

test("all six examples survive a saved project, a reordered editable CSV and repeated usage edits", () => {
  assert.ok(answers.recognizes(head.cells));
  assert.equal(source.length, 16);
  assert.equal(status(source), "Priced subtotal");
  const pending = review.apply(source, decisions);
  assert.equal(status(pending),"Priced subtotal");
  const rows = review.apply(pending, [licenseReview]);
  assert.equal(status(rows), "Complete");
  assert.equal(calculate(rows).total, 51700);
  const saved = files.save(project(rows));
  assert.deepEqual(files.open(saved, before).project, project(rows));
  const {headers, records} = files.inventory(project(rows), true, true);
  const [header, ...lines] = csv(files.csvTable(headers, records.reverse()));
  const detached = answers.apply(answers.review([], header.cells, lines, before), [], before);
  assert.deepEqual(detached, rows.slice().reverse());
  assert.equal(calculate(detached).total, 51700);
  const changes = new Map([["pro",17],["replication",0],["ip-b",30]]);
  for (const {cells} of lines) {
    const id = cells[headers.indexOf("Planner row ID")];
    if (changes.has(id)) cells[headers.indexOf("Monthly usage")] = String(changes.get(id));
  }
  const preview = answers.review(rows, header.cells, lines, before);
  assert.deepEqual(preview.conflicts.map(c => [c.id,c.field]), [...changes.keys()].reverse().map(id => [id,"usage"]));
  assert.deepEqual(answers.apply(preview, [], before), rows);
  const updated = answers.apply(preview, [0,1,2], before);
  assert.deepEqual(updated, rows.map(r => changes.has(r.id) ? {...r, usage:changes.get(r.id)} : r));
  assert.equal(calculate(updated).total, 51700 + 8500 - 2000 - 10000);
  const repeated = answers.review(updated, header.cells, lines, before);
  assert.equal(repeated.conflicts.length, 0);
  assert.deepEqual(answers.apply(repeated, [], before), updated);
});

test("saved plans and pasted CSV hold every expired reference, including the IP tiers", () => {
  const preview = answers.review([], head.cells, body, before);
  const expired = files.open(files.save(project(source)), end).project.rows;
  for (const rows of [expired, answers.apply(preview, [], end),
    answers.apply(answers.review([], head.cells, body, end), [], end)]) {
    const result = calculate(rows);
    assert.equal(result.total, null);
    assert.equal(result.missing, 16);
    assert.equal(result.known, 0);
    for (const held of rows) {
      const original = row(held.id);
      assert.equal(original.source, "manual");
      assert.match(original.quoteRef, /^Demo-/);
      assert.equal(original.checkedAt, "2026-03-02T11:00:00Z");
      assert.equal(original.quoteUntil, quoteUntil);
      assert.equal(held.rate, null);
      assert.equal(held.previousRate.reason, "expired");
      for (const field of ["rate","bands","quoteRef","quoteUntil","checkedAt","source"]) {
        assert.equal(held.previousRate[field], original[field], held.id + " " + field);
      }
    }
  }
});
