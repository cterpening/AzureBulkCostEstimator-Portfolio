"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const importer = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");

const entered = "2026-03-02T11:00:00Z";
const expires = "2026-04-15T17:00:00.123Z";
const renewed = "2026-05-15T17:00:00Z";
const end = Date.parse(expires), before = end - 1;
const reference = 'Synthetic, "B3"';
const plan = rows => ({name:"Fictional", budget:null, rows});
const line = (id, patch = {}) => ({
  id, name:"Fictional " + id, service:"Managed Redis", region:"eastus", sku:"B3", unit:"cache-hour",
  quantity:1, usage:40, included:0, rate:0.25, source:"manual", checkedAt:entered,
  quoteRef:reference, quoteUntil:expires, ...patch
});

function sheet(rows, prices = true) {
  const {headers, records} = files.inventory(plan(rows), prices, true);
  const [header, ...body] = importer.csv(files.csvTable(headers, records));
  return [header.cells, body];
}

function expired(row) {
  assert.equal(row.source, "missing");
  assert.equal(row.rate, null);
  for (const key of ["checkedAt", "quoteRef", "quoteUntil", "bands"]) assert.equal(row[key], undefined);
  assert.equal(row.previousRate.reason, "expired");
  assert.equal(row.previousRate.source, "manual");
  assert.equal(row.previousRate.quoteUntil, expires);
  assert.equal(row.previousRate.quoteRef, reference);
}

test("manual quote terms are optional, safe text and UTC only, including on held rates", () => {
  const validate = patch => model.validateRow(line("a", patch));
  const ref = "A".repeat(128);
  assert.equal(validate({quoteRef:ref}).quoteRef, ref);
  for (const quoteRef of ["", 123, ref+"X", "A\nB", "\uFF1D1+1", " @sum"]) {
    assert.throws(() => validate({quoteRef}), /Quote reference/);
  }
  for (const quoteUntil of ["2026-02-29T00:00:00Z", "2026-04-15", "2026-04-15T17:00:00+00:00", null]) {
    assert.throws(() => validate({quoteUntil}), /UTC/);
  }
  for (const source of ["lookup", "sample", "missing"]) {
    assert.throws(() => validate({source, rate:source === "missing" ? null : 1, checkedAt:undefined}), /manual/);
  }
  assert.throws(() => validate({validUntil:expires}), /lookup/);
  const held = model.holdPrice(line("h"), "meter");
  for (const change of [{quoteRef:"=1"}, {quoteUntil:"invalid"}, {source:"lookup"}]) {
    assert.throws(() => model.validateRow({...held, previousRate:{...held.previousRate, ...change}}));
  }
});

test("manual prices last until their exclusive deadline, with future entry times held separately", () => {
  const quoted = line("a"), project = plan([quoted]);
  assert.equal(model.expiry(quoted), end);
  assert.equal(model.calculate(model.reviewPrices(project, before)).total, 1000);
  const stopped = model.reviewPrices(project, end);
  expired(stopped.rows[0]);
  assert.equal(model.calculate(stopped).total, null);
  assert.deepEqual(project.rows[0], line("a"));
  const future = model.reviewPrices(project, Date.parse(entered) - 1).rows[0];
  assert.equal(future.previousRate.reason, "unverified");
  assert.equal(future.previousRate.checkedAt, entered);
  for (const quoteRef of [reference, undefined]) {
    const undated = model.validateRow(line("b", {quoteRef, quoteUntil:undefined}));
    assert.equal(model.expiry(undated), Infinity);
    assert.equal(model.calculate(model.reviewPrices(plan([undated]), end)).total, 1000);
  }
});

test("a group shares a single allowance only across matching manual quote terms", () => {
  const tier = {scope:"pool", usage:4, rate:0, bands:"5=2"};
  const first = line("a", tier), second = line("b", {...tier, checkedAt:"2026-03-02T11:01:00Z"});
  const result = model.calculate(plan([first, second]));
  assert.equal(result.total, 600);
  assert.deepEqual(result.rows.map(row => row.cost), [300, 300]);
  for (const patch of [{quoteRef:"Other"}, {quoteRef:undefined}, {quoteUntil:renewed}, {quoteUntil:undefined}]) {
    const blocked = model.calculate(plan([first, {...second, ...patch}]));
    assert.equal(blocked.total, null);
    assert.equal(blocked.known, 0);
    assert.equal(blocked.missing, 2);
    assert.ok(blocked.pricingGroups[0].issue);
  }
});

test("saved plans hold expired tiers, keep the baseline historical and redact editable inputs by default", () => {
  const original = plan([line("a", {scope:"group", bands:"50=0.2"})]);
  const saved = files.save(original, original);
  assert.deepEqual(files.open(saved, before).project, original);
  const opened = files.open(saved, end);
  assert.deepEqual(opened.baseline, original);
  const [row] = opened.project.rows;
  expired(row);
  assert.equal(row.previousRate.bands, "50=0.2");
  assert.equal(row.previousRate.checkedAt, entered);
  assert.deepEqual(files.open(files.save(opened.project, opened.baseline), end), opened);
  for (const {headers, records} of [files.inventory(original), files.inventory(original, false, true),
    files.inventory(opened.project, true, true)]) {
    assert.doesNotMatch(files.csvTable(headers, records), /Synthetic|2026-|50=0\.2|0\.25|manual/);
  }
  const [head, item] = importer.csv(files.exportCSV(original,null,before));
  for (const [key, value] of [["QuoteReference",reference], ["QuoteExpiresUTC",expires], ["PriceCheckedUTC",entered]]) {
    assert.equal(item.cells[head.cells.indexOf(key)], value);
  }
});

test("sorted priced CSV returns preserve IDs, units, terms and entry dates across repeated edits", () => {
  const rows = [line("a"), line("b", {quoteRef:"Separate", quoteUntil:renewed, usageBasis:"combined", quantity:3})];
  const [headers, body] = sheet(rows);
  body.reverse();
  const first = answers.apply(answers.review([], headers, body, before), [], before);
  assert.deepEqual(first, [rows[1], rows[0]]);
  const again = answers.review(rows, headers, body, before);
  assert.equal(again.conflicts.length, 0);
  assert.deepEqual(answers.apply(again, [], before), rows);
});

test("mapped imports recognize quote aliases, hold expired rows and reject conflicting deadlines or retail evidence", t => {
  const clock = t.mock.method(Date, "now", () => before);
  const head = ["Service", "Quantity", "Usage each", "Billing unit", "USD per unit", "Quote ID", "Quote expiry UTC", "Manual entry UTC"];
  const record = ["Managed Redis", "1", "40", "cache-hour", "0.25", reference, expires, entered];
  const read = (extra = [], values = []) => importer.convert([{number:7, cells:record.concat(values)}], importer.guess(head.concat(extra)));
  const [row] = read().rows;
  assert.equal(row.quoteRef, reference);
  assert.equal(row.quoteUntil, expires);
  assert.equal(row.checkedAt, entered);
  assert.equal(model.calculate(plan([row])).total, 1000);
  clock.mock.mockImplementation(() => end);
  const held = read();
  expired(held.rows[0]);
  assert.ok(held.issues.some(issue => issue.number === 7 && issue.field === "rate" && /expired/i.test(issue.message)));
  for (const label of ["Quote expiry UTC", "Quote expires UTC"]) {
    assert.throws(() => read([label], [renewed]), /Row 7.*(expiry|deadline)/i);
  }
  assert.throws(() => read(["Quote reference"], ["Another ID"]), /conflicting quote columns/i);
  assert.throws(() => read(["Lookup checked UTC"], [entered]), /lookup/);
  assert.throws(() => read(["Rate source"], ["sample"]), /manual/);
});

test("conflicting mapped entry dates cannot turn a future price into an undated one", () => {
  const headers = ["Service", "Quantity", "Usage each", "Billing unit", "USD per unit", "Manual entry UTC"];
  const cells = ["Managed Redis", "1", "40", "cache-hour", "0.25", "2999-01-01T00:00:00Z"];
  const read = (extraHeader, extraCell) => importer.convert(
    [{number:9, cells:cells.concat(extraCell)}], importer.guess(headers.concat(extraHeader)));
  assert.throws(() => read("Manual entry UTC", ""), /Row 9.*Manual entry UTC/);
  assert.throws(() => read("Price checked UTC", entered), /Row 9.*Manual entry UTC/);
});

test("editable prices reject detached terms, copied retail evidence and hidden expiry aliases", () => {
  for (const [column, value] of [["USD per unit", ""], ["Rate source", "lookup"], ["Lookup checked UTC", entered],
    ["Quote expiry UTC", renewed]]) {
    const [head, body] = sheet([line("a")]);
    if (!head.includes(column)) head.push(column);
    body[0].cells[head.indexOf(column)] = value;
    assert.throws(() => answers.review([], head, body, before), /quote|expiry|deadline/i);
  }
});

test("renamed editable quote columns cannot drop the expiry when opening a detached inventory", () => {
  const [header, body] = sheet([line("a")]);
  header[header.indexOf("Quote reference")] = "Quote ID";
  header[header.indexOf("Quote expires UTC")] = "Quote expiry UTC";
  header[header.indexOf("Manual entry UTC")] = "PriceCheckedUTC";
  const preview = answers.review([], header, body, end);
  assert.ok(preview.heldQuotes.has("a"));
  const [row] = answers.apply(preview, [], end);
  expired(row);
  assert.equal(row.previousRate.checkedAt, entered);
  assert.throws(() => answers.review([], header.concat("Quote expires UTC"), body, end), /Duplicate column/);
});

test("changing only terms needs one explicit price decision and cannot reuse an old entry date", () => {
  const rows = [line("a")];
  const [headers, body] = sheet([line("a", {quoteRef:"Revision", quoteUntil:renewed})]);
  const preview = answers.review(rows, headers, body, before);
  assert.deepEqual(preview.conflicts.map(item => item.field), ["rate"]);
  const [change] = preview.conflicts;
  assert.equal(change.beforeQuoteRef, reference);
  assert.equal(change.beforeQuoteUntil, expires);
  assert.equal(change.quoteRef, "Revision");
  assert.equal(change.quoteUntil, renewed);
  assert.deepEqual(answers.apply(preview, [], before), rows);
  const [updated] = answers.apply(preview, [0], end);
  assert.equal(updated.rate, 0.25);
  assert.equal(updated.quoteRef, "Revision");
  assert.equal(updated.quoteUntil, renewed);
  assert.equal(updated.checkedAt, undefined);
});

test("expiry between preview and apply holds additions, accepted price edits and unchanged rows", () => {
  const rows = [line("edit", {rate:0.5}), line("same"), line("absent")];
  const [header, body] = sheet([line("edit"), line("same"), line("new")]);
  const preview = answers.review(rows, header, body, before);
  assert.equal(preview.heldQuotes.size, 0);
  assert.equal(preview.conflicts.length, 1);
  const applied = answers.apply(preview, [0], end);
  assert.deepEqual(applied.map(row => row.id), ["edit", "same", "absent", "new"]);
  applied.forEach(expired);
  assert.equal(applied[0].previousRate.rate, 0.25);
});

test("older sheets and cleared cells cannot silently renew a held rate, even after an amount edit", () => {
  const held = model.reviewPrices(plan([line("a")]), end).rows;
  for (const remove of [false, true]) {
    const [headers, body] = sheet([line("a", {rate:1})]);
    for (const key of ["Quote reference", "Quote expires UTC", "Manual entry UTC"]) {
      const index = headers.indexOf(key);
      if (remove) {
        headers.splice(index, 1);
        body[0].cells.splice(index, 1);
      } else body[0].cells[index] = "";
    }
    const preview = answers.review(held, headers, body, end);
    assert.ok(preview.heldQuotes.has("a"));
    expired(answers.apply(preview, preview.conflicts.map((_, i) => i), end)[0]);
  }
  const [headers, body] = sheet([line("a", {quoteUntil:renewed})]);
  const renewal = answers.review(held, headers, body, end);
  assert.deepEqual(renewal.conflicts.map(item => item.field), ["rate"]);
  expired(answers.apply(renewal, [], end)[0]);
  assert.equal(answers.apply(renewal, [0], end)[0].quoteUntil, renewed);
});

test("renewing an expired quote in the same group with blank tiers preserves all paid usage", () => {
  const original = line("a", {rate:0, scope:"pool", bands:"5=2"});
  const held = model.reviewPrices(plan([original]), end).rows;
  const [header, body] = sheet([{...original, quoteUntil:renewed}]);
  body[0].cells[header.indexOf("Additional tiers")] = "";
  const preview = answers.review(held, header, body, end);
  assert.deepEqual(preview.conflicts.map(item => item.field), ["rate"]);
  assert.equal(preview.conflicts[0].afterBands, "5=2");
  const [row] = answers.apply(preview, [0], end);
  assert.equal(row.quoteUntil, renewed);
  assert.equal(row.bands, "5=2");
  assert.equal(model.calculate(plan([row])).total, 7000);
});
