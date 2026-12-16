"use strict";

// Optional offline stress check. Run all guides with node check_inventories.js
// or a single inventory with node check_inventories.js "Managed Redis".
const assert = require("node:assert/strict");
const { profiles } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");
const { calculate, reviewPrices } = require("./docs/plan-model.js");
const { inventory, csvTable, save, open } = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");
const charges = require("./docs/plan-review.js");

const count = 10_000;
const checkedAt = "2026-03-02T11:00:00Z";
const quoteUntil = "2026-04-01T00:00:00Z";
const deadline = Date.parse(quoteUntil);
const active = deadline - 1;

// Keep units in thousandths and prices in millionths of a dollar. Round
// once per line using integer arithmetic independent of the planning model.
function fixture(service) {
  const rows = [], links = [], amounts = new Map();
  const { sku, unit } = profiles[service];
  const examples = guides[service].options.map(o => o.value * 1000);
  assert.ok(examples.length && examples.every(Number.isSafeInteger));
  let monthly = 0;
  function add(meter, base) {
    const i = rows.length;
    const id = "line-" + i;
    const quantity = 2 + i % 3;
    const combined = i % 2 === 1;
    // Match the first source's per-network GB to the combined receiving end.
    const peer = service === "Virtual Network Peering" && i === 1;
    const usage = peer ? examples[0] * 2 : i % 101 === 100 ? 0 : base + i % 4 * 125;
    // A routed transfer is already billable GB. The Internet grant
    // cannot be applied to these links, even on a per-GB manual quote.
    const included = peer || ["GB inter-region outbound","GB outbound inter-VNet"].includes(meter.unit) ? 0 : i % 5 * 25;
    const price = i % 97 === 96 ? 0 : 125000 + i;
    const gross = combined ? usage : usage * quantity;
    const billed = Math.max(gross - included, 0);
    const numerator = billed * price + 5_000_000;
    assert.ok(Number.isSafeInteger(numerator), id);
    const cost = Math.floor(numerator / 10_000_000);
    monthly += cost;
    amounts.set(id, { gross: gross / 1000, billed: billed / 1000, cost });
    rows.push({
      id, name: "Fictional resource " + i, region: "eastus", ...meter,
      quantity, usage: usage / 1000, ...(combined ? { usageBasis: "combined" } : {}),
      included: included / 1000, rate: price / 1e6, source: "manual",
      checkedAt, quoteRef: 'Fictional, "Q' + i + '"', quoteUntil
    });
    return id;
  }

  // Price each linked component as its own row. Include the distinct
  // checklists that apply to alternative units such as dedicated capacity.
  const starting = { service, unit, sku };
  const alternative = charges.capacityGuides[service] || charges.unitGuides[service];
  const owners = [starting];
  if (alternative) owners.push({ service, unit: alternative.unit, sku: "Synthetic alternate" });
  for (const owner of owners) {
    const id = add(owner, owner === starting ? examples[0] : 176000);
    for (const extra of charges.choices(owner)) {
      const link = add({
        service: extra.service || service, parentService: service,
        unit: extra.unit, sku: extra.label==="Access reviewers"?"P2":extra.label
      }, 1000);
      links.push({ id, label: extra.label, link });
    }
  }
  while (rows.length < count) add(starting, examples[rows.length % examples.length]);
  const project = { name: service, budget: null, rows: charges.apply(rows, links) };
  assert.ok(Number.isSafeInteger(monthly * 12));
  return { project, amounts, monthly, linked: links.length, alternate: owners.length - 1 };
}

function roundTrip(project) {
  const { headers, records } = inventory(project, true, true);
  const [header, ...body] = csv(csvTable(headers, records.reverse()));
  assert.ok(answers.recognizes(header.cells));
  // Rebuild from the returned file without relying on retained plan data.
  const preview = answers.review([], header.cells, body, active);
  assert.equal(preview.additions.length, count);
  assert.equal(preview.conflicts.length, 0);
  const returned = { ...project, rows: answers.apply(preview, [], active) };
  assert.equal(returned.rows[0].id, project.rows.at(-1).id);
  const restored = open(save(returned), active).project;
  assert.deepEqual(restored, returned);
  // Sort back into the original order. No ID should be added or updated
  // when the plan owner accepts the same answers twice.
  const again = answers.review(restored.rows, header.cells, body.reverse(), active);
  assert.equal(again.unchanged.length, count);
  for (const key of ["additions", "conflicts", "updates", "absent"]) {
    assert.equal(again[key].length, 0, key);
  }
  const rows = answers.apply(again, [], active);
  assert.deepEqual(rows, restored.rows);
  return { ...restored, rows };
}

function check(service) {
  const { project, amounts, monthly, linked, alternate } = fixture(service);
  const expected = new Map(project.rows.map(row => [row.id, row]));
  assert.equal(expected.size, count);
  const restored = roundTrip(project);
  const coverage = charges.inspect(restored.rows);
  assert.equal(coverage.linked, linked);
  assert.equal(coverage.excluded, 0);
  const priced = calculate(restored);
  assert.equal(priced.rows.length, count);
  assert.equal(priced.known, monthly);
  assert.equal(priced.total, monthly);
  assert.equal(priced.annual, monthly * 12);
  for (const row of priced.rows) {
    assert.deepEqual(row, { ...expected.get(row.id), ...amounts.get(row.id) }, row.id);
  }

  const expired = calculate(reviewPrices(restored, deadline));
  assert.equal(expired.missing, count);
  assert.equal(expired.known, 0);
  assert.equal(expired.total, null);
  assert.equal(expired.annual, null);
  for (const row of expired.rows) {
    const { rate, source, checkedAt, quoteRef, quoteUntil, ...inputs } = expected.get(row.id);
    assert.deepEqual(row, {
      ...inputs, ...amounts.get(row.id), rate: null, source: "missing", cost: null,
      previousRate: { rate, source, checkedAt, quoteRef, quoteUntil, reason: "expired" }
    }, row.id);
  }
  return { linked, alternate };
}

function run(args) {
  const names = Object.keys(profiles);
  assert.ok(names.length >= 135);
  assert.deepEqual(Object.keys(guides).filter(name => name !== "Custom meter").sort(), [...names].sort());
  if (args[0] === "--help" || args.length > 1 || (args.length && !names.includes(args[0]))) {
    console.log('Usage: node check_inventories.js ["Managed Redis"]');
    if (args[0] !== "--help") process.exitCode = 1;
    return;
  }
  const selected = args.length ? args : names;
  const started = performance.now();
  let linked = 0, alternate = 0;
  for (const [i, service] of selected.entries()) {
    // Keep one guide in memory at a time. Retain only summary counts.
    console.log("[" + (i + 1) + "/" + selected.length + "] " + service);
    const result = check(service);
    linked += result.linked;
    alternate += result.alternate;
  }
  const rows = count * selected.length;
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log("Passed " + selected.length + (selected.length === 1 ? " inventory" : " inventories") +
    " of " + count + " rows in " + seconds + " s.");
  console.log(rows + " synthetic quotes checked and expired, " + rows / 2 + " rows per usage basis.");
  console.log("Linked charges tested: " + linked + ". Alternate checklists tested: " + alternate + ".");
}

if (require.main === module) run(process.argv.slice(2));
