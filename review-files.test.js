"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const review = require("./docs/plan-review.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const { csv } = require("./docs/plan-import.js");
const { calculate } = require("./docs/plan-model.js");

const hosts = {
  id: "hosts", name: "Four hosts", service: "Virtual Machines", region: "eastus",
  sku: "Fictional compute", quantity: 4, usage: 704, usageBasis: "combined", included: 0,
  unit: "hour", rate: 0.25, source: "manual"
};
const disks = {
  id: "disk-set", name: "Existing disks", service: "Managed Disks", region: "eastus",
  sku: "Fictional storage", quantity: 4, usage: 1, included: 0, unit: "disk-month", rate: 8, source: "manual"
};
const project = rows => ({ name: "Fictional review", budget: null, rows });
const reason = 'Already covered by "shared", regional services';
const link = { id: hosts.id, label: "Managed disks", link: disks.id };

function reviewed() {
  const rows = [hosts, disks];
  const changes = review.inspect(rows).items.map(({ row, label }) =>
    row.id === link.id && label === link.label ? link : { id: row.id, label, reason });
  return review.apply(rows, changes);
}

function report(current, baseline) {
  const [head, ...body] = csv(files.exportCSV(project(current), baseline && project(baseline)));
  return body.map(({ cells }) => Object.fromEntries(head.cells.map((key, index) => [key, cells[index]])));
}

function preview(current, sheet) {
  const [header, ...records] = csv(files.csvTable(sheet.headers, sheet.records));
  return answers.review(current, header.cells, records);
}

test("saved plans retain independent baseline and current decisions, including a disconnected link", () => {
  const baseline = reviewed();
  const current = [baseline[0]];
  const saved = files.save(project(current), project(baseline));
  const result = files.open(saved);
  assert.deepEqual(result, { project: project(current), baseline: project(baseline) });
  assert.equal(review.inspect(result.project.rows).open, 1);
  assert.equal(review.inspect(result.baseline.rows).open, 0);
  for (const key of ["project", "baseline"]) {
    const altered = JSON.parse(saved);
    altered[key].rows[0].checks = [{ label: link.label, link: disks.id, reason }];
    assert.throws(() => files.open(JSON.stringify(altered)));
  }
  const old = project([hosts]);
  assert.deepEqual(files.open(files.save(old)).project, old);
  assert.ok(!files.inventory(old).headers.includes("Related decisions"));
});

test("editable sheets preserve decisions and stable links even when rates are withheld or rows sorted", () => {
  const rows = reviewed();
  for (const priced of [false, true]) {
    const sheet = files.inventory(project(rows), priced);
    assert.deepEqual(sheet.headers.slice(-2), ["Usage basis", "Related decisions"]);
    assert.equal(sheet.records[0].at(-1), JSON.stringify(rows[0].checks));
    if (!priced) {
      assert.ok(sheet.records.every(row => row[8] === null && row[9] === null));
      assert.ok(!files.csvTable(sheet.headers, sheet.records).includes("0.25"));
    }
    sheet.headers.reverse();
    sheet.records = sheet.records.reverse().map(record => record.reverse());
    const first = preview([], sheet);
    const detached = answers.apply(first);
    const expected = rows.slice().reverse().map(row => priced ? row : { ...row, rate: null, source: "missing" });
    assert.deepEqual(detached, expected);
    assert.equal(review.inspect(detached).linked, 1);
    assert.equal(calculate(project(detached)).total, priced ? 20800 : null);
    const repeat = preview(detached, sheet);
    assert.equal(repeat.unchanged.length, 2);
    assert.deepEqual(answers.apply(repeat), detached);
    assert.deepEqual(answers.apply(preview(rows, sheet)), rows);
  }
});

test("blank or reordered decisions preserve existing answers, while edits need review in the app", () => {
  const rows = reviewed();
  const sheet = files.inventory(project(rows), true);
  const i = sheet.headers.indexOf("Related decisions");
  const checks = rows[0].checks;
  for (const value of ["", "   ", JSON.stringify(checks.slice().reverse())]) {
    sheet.records[0][i] = value;
    assert.deepEqual(answers.apply(preview(rows, sheet)), rows);
  }
  const different = review.apply(rows, [{ id: hosts.id, label: link.label, reason: "Temporary disks only" }]);
  for (const value of ["[]", JSON.stringify(different[0].checks)]) {
    sheet.records[0][i] = value;
    assert.throws(() => preview(rows, sheet), /Row 2.*Related decisions.*review/i);
  }
  const returned = files.inventory(project(rows), true);
  assert.throws(() => preview([hosts, disks], returned), /Related decisions differ/);
  assert.deepEqual(answers.apply(preview(rows, files.inventory(project([hosts, disks]), true))), rows);
});

test("malformed or ambiguous decision columns cannot silently activate a link on new rows", () => {
  const sheet = files.inventory(project(reviewed()), true);
  const i = sheet.headers.indexOf("Related decisions");
  assert.ok(answers.recognizes(["Resource name", "Related decisions"]));
  for (const value of ["{", "null", "true", "{}", "[null]", '[{"label":"Managed disks"}]', "#ERROR"]) {
    sheet.records[0][i] = value;
    assert.throws(() => preview([], sheet), /Row 2/);
  }
  const decision = reviewed()[0].checks.find(check => check.reason);
  for (const invalid of [[{ ...decision, rate: 7 }], [{ ...decision, reason: "=FORMULA()" }], [decision, decision]]) {
    sheet.records[0][i] = JSON.stringify(invalid);
    assert.throws(() => preview([], sheet), /Row 2/);
  }
  assert.throws(() => answers.review([], [...sheet.headers, "related decisions"], []), /Duplicate column/);
});

test("reports distinguish missing prices from open decisions and count linked charges once", () => {
  const rows = reviewed();
  const [owner, , total] = report(rows);
  assert.equal(total.LinkedRelated, "1");
  assert.equal(total.OpenRelated, "0");
  assert.equal(total.Status, "Complete");
  assert.equal(total.MonthlyUSD, "208.00");
  assert.equal(total.AnnualUSD, "2496.00");
  assert.ok(Number(total.ExcludedRelated) > 0);
  assert.ok(owner.RelatedDetails.includes(disks.id));
  assert.ok(owner.RelatedDetails.includes(reason));
  const [unreviewed, , subtotal] = report([hosts, disks]);
  assert.ok(unreviewed.RelatedDetails.includes(link.label));
  assert.equal(subtotal.Status, "Priced subtotal");
  assert.equal(subtotal.MonthlyUSD, "208.00");
  assert.equal(subtotal.AnnualUSD, "2496.00");
  assert.equal(subtotal.OpenRelated, String(review.inspect([hosts, disks]).open));
  assert.equal(subtotal.IncompleteRows, "0");
  const incomplete = report([{ ...hosts, rate: null, source: "missing" }, disks]).at(-1);
  assert.equal(incomplete.Status, "Incomplete");
  assert.equal(incomplete.MonthlyUSD, "");
  assert.equal(incomplete.KnownMonthlyUSD, "32.00");
  assert.equal(incomplete.OpenRelated, subtotal.OpenRelated);
});

test("comparison reports isolate removed charges, dangling links and earlier decisions by row ID", () => {
  const prior = reviewed();
  const [owner, removed, baseline, total] = report([prior[0]], prior);
  assert.equal(owner.OpenRelated, "1");
  assert.equal(owner.LinkedRelated, "0");
  assert.ok(owner.RelatedDetails.includes(disks.id));
  assert.equal(owner.BaselineLinkedRelated, "1");
  assert.ok(owner.BaselineRelatedDetails.includes(disks.id));
  assert.equal(removed.Record, "Removed");
  assert.equal(removed.OpenRelated, "");
  assert.equal(removed.BaselineOpenRelated, "0");
  assert.equal(baseline.Status, "Complete");
  assert.equal(total.Status, "Priced subtotal");
  assert.equal(total.OpenRelated, "1");
  assert.equal(total.BaselineOpenRelated, "0");
  assert.equal(total.MonthlyDeltaUSD, "-32.00");
  const [removedOwner, , , empty] = report([], prior);
  assert.equal(removedOwner.Record, "Removed");
  assert.ok(removedOwner.BaselineRelatedDetails.includes(reason));
  assert.equal(removedOwner.BaselineLinkedRelated, "1");
  assert.equal(empty.Status, "Empty");
});

test("returned quantity changes reopen the original decisions without adapting the saved evidence", () => {
  const rows = reviewed();
  const sheet = files.inventory(project(rows), true);
  sheet.records[0][sheet.headers.indexOf("Quantity")] = 8;
  const change = preview(rows, sheet);
  assert.deepEqual(change.conflicts.map(c => c.field), ["quantity"]);
  assert.deepEqual(answers.apply(change), rows);
  const edited = answers.apply(change, [0]);
  assert.deepEqual(answers.apply(preview([], sheet)), edited);
  const [owner, , total] = report(edited);
  assert.equal(Number(owner.OpenRelated), rows[0].checks.length);
  assert.ok(owner.RelatedDetails.includes(reason));
  assert.equal(total.Status, "Priced subtotal");
});

test("a 10,000-row inventory keeps 5,000 disk links attached after sorting without adding charges", () => {
  const rows = [], changes = [];
  for (let i = 0; i < 5000; i++) {
    const id = "hosts-" + i;
    const target = "disks-" + i;
    rows.push({ ...hosts, id }, { ...disks, id: target });
    changes.push({ ...link, id, link: target });
  }
  const linked = review.apply(rows, changes);
  const sheet = files.inventory(project(linked), true);
  sheet.records.reverse();
  const detached = answers.apply(preview([], sheet));
  assert.equal(detached.length, rows.length);
  assert.equal(review.inspect(detached).linked, 5000);
  assert.equal(calculate(project(detached)).total, 5000 * 20800);
  assert.equal(preview(linked, sheet).unchanged.length, rows.length);
});
