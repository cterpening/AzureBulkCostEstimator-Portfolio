"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const review = require("./docs/plan-review.js");
const model = require("./docs/plan-model.js");
const parts = require("./docs/plan-components.js");
const {profiles} = require("./docs/plan-services.js");

// Prices and readings below are fictional. Coverage and pricing are independent.
function row(id, service, values = {}) {
  return Object.freeze({
    id, name: "Example " + id, service, region: "eastus", sku: "Example",
    quantity: 1, usage: 1, included: 0, unit: profiles[service].unit,
    rate: 2, source: "manual", ...values
  });
}
const cost = rows => model.calculate({name: "Review", budget: null, rows});
const vm = row("vm", "Virtual Machines", {quantity: 4, usage: 176, rate: 0.25});
const disks = row("disks", "Managed Disks", {quantity: 4, rate: 8});
const link = {id: vm.id, label: "Managed disks", link: disks.id};
const exclusion = {id: vm.id, label: "Software licensing", reason: "Included with the selected image"};
const reset = ({id, label}) => ({id, label, reset: true});
const item = (rows, {id, label} = link) =>
  review.inspect(rows).items.find(i => i.row.id === id && i.label === label);

const owners = Object.freeze(Object.keys(profiles).map((name, i) => row("owner-" + i, name)));
const expected = owners.flatMap(owner => (parts[owner.service] || []).map(meter => ({
  id: owner.id, label: meter.label, service: meter.service || owner.service, unit: meter.unit, hint: meter.hint
})));

test("every starting guide exposes only its own pending checks and each accepts an explicit exclusion", () => {
  assert.equal(owners.length, 135);
  assert.equal(expected.length, 384);
  const initial = review.inspect(owners);
  assert.equal(initial.open, expected.length);
  assert.equal(initial.total, initial.open);
  assert.deepEqual(initial.items.map(({row, label, service, unit, hint}) =>
    ({id:row.id, label, service, unit, hint})), expected);
  assert.ok(initial.items.every(i => i.state === "open" && i.detail && !i.link && !i.reason));
  const changes = expected.map(({id, label}) => ({id, label, reason: "Covered separately for " + label}));
  const next = review.apply(owners, changes);
  const result = review.inspect(next);
  assert.equal(result.open, 0);
  assert.equal(result.linked, 0);
  assert.equal(result.excluded, expected.length);
  assert.ok(result.items.every(i => i.state === "excluded" && i.reason === "Covered separately for " + i.label));
  assert.deepEqual(review.apply(next, changes.map(reset)), owners);
  assert.equal(cost(next).total, cost(owners).total);
  assert.equal(review.inspect(owners).open, expected.length);
});

test("serverless request units and hourly listeners retain their storage and transfer checks", () => {
  const cosmos = row("cosmos", "Cosmos DB", {sku:"Serverless", unit:"million RUs", quantity:2, usage:2.5});
  const relay = row("relay", "Relay", {sku:"Hybrid Connections (whole hours)", unit:"listener-hour",
    region:"Global", quantity:2, usage:120, usageBasis:"combined", rate:0.25});
  const inputs = [cosmos, relay];
  const checks = review.inspect(inputs);
  assert.equal(checks.open, 3);
  assert.deepEqual(checks.items.map(c => [c.row.id, c.label, c.unit]), [
    ["cosmos", "Transactional storage", "GB-month of data"],
    ["cosmos", "Analytical storage", "GB-month of analytical data"],
    ["relay", "Hybrid data overage", "GB of total hybrid transfer"]
  ]);
  for (const input of inputs) {
    assert.equal(review.choices(input), parts[input.service]);
    assert.equal(review.alternative({...input, unit:profiles[input.service].unit}), null);
  }
  const drafts = review.apply(inputs, checks.items.map(({row, label}, i) => ({id:row.id, label, add:"draft-"+i})));
  assert.equal(review.inspect(drafts).linked, 3);
  assert.equal(review.inspect(drafts).open, 0);
  assert.equal(cost(drafts).total, null);
  assert.equal(cost(drafts).known, 4000);
  assert.deepEqual(drafts.slice(2).map(d => [d.region, d.included, d.usage, d.rate]), [
    ["eastus", 0, null, null], ["eastus", 0, null, null], ["", 0, null, null]
  ]);
  // A fictional listener group used 7 GB with 5 GB included. Enter the
  // gross transfer once and apply the shared allowance in a named group.
  const transfer = {...drafts[4], region:"eastus", quantity:1, usage:7, scope:"Listeners", bands:"5=0.2", rate:0, source:"manual"};
  const linked = review.apply([relay, transfer], [{id:relay.id, label:"Hybrid data overage", link:transfer.id}]);
  assert.equal(cost(linked).total, 3040);
  assert.equal(review.inspect(linked).linked, 1);
  const changed = [{...linked[0], unit:"listener-month"}, transfer];
  assert.equal(review.inspect(changed).open, 1);
  assert.equal(review.inspect(changed).items[0].retired, undefined);
  const storage = {...drafts[0], unit:"GB-month of data"};
  assert.ok(review.inspect([storage]).items.every(check => check.retired));
});

test("alternate guidance is specific to the service and billing unit", () => {
  const serverless = review.alternative({service:"Cosmos DB", unit:"million RUs"});
  assert.match(serverless.quantity, /accounts/);
  assert.match(serverless.hint, /1,000,000/);
  assert.match(serverless.combinedHint, /across all accounts/);
  const hourly = review.alternative({service:"Relay", unit:"listener-hour"});
  assert.match(hourly.hint, /billed whole hours/);
  assert.match(hourly.combinedHint, /billed whole hours/);
  assert.match(hourly.caution, /5 GB/);
  assert.match(hourly.caution, /Included per row at zero/);
  for (const [service, unit] of [
    ["Cosmos DB","listener-hour"], ["Relay","million RUs"], ["Relay","GB of hybrid transfer overage"],
    ["Service Bus","messaging unit-hour"], ["Event Hubs","processing unit-hour"], ["Unknown","million RUs"]
  ]) {
    assert.equal(review.alternative({service,unit}), null);
    assert.deepEqual(review.choices({service,unit}), []);
  }
});

function domainSku(parent,service,unit) {
  if (parent==="Entra Domain Services" && service==="Load Balancer") {
    return {"rule bundle-hour":"Standard first 5 rules","rule-hour":"Standard additional rules only","GB processed":"Standard"}[unit];
  }
}

test("each optional charge can link to an exact existing meter, with no new quantity or duplicate cost", () => {
  const targets = expected.map(({id, label, service, unit}, i) => {
    const balancer=domainSku(owners.find(r=>r.id===id).service,service,unit);
    const sameRegion=["Disk Snapshots","Cosmos DB","DocumentDB","Managed Instance for Apache Cassandra","DDoS Protection","Microsoft Sentinel","Confidential Ledger","DNS Security Policy"].includes(service) ||
      unit==="GB inter-region outbound";
    return row("target-" + i, service, {
      unit, sku:balancer || (label==="Access reviewers"?"P2":"Example"),
      region:balancer?"Global":sameRegion?"eastus":"westus", quantity:i+1
    });
  });
  const before = Object.freeze([...owners, ...targets]);
  const changes = expected.map(({id, label}, i) => ({id, label, link: targets[i].id}));
  const linked = review.apply(before, changes.reverse());
  assert.equal(linked.length, before.length);
  assert.deepEqual(linked.slice(owners.length), targets);
  const result = review.inspect(linked.slice().reverse());
  assert.equal(result.linked, expected.length);
  const byId = new Map(linked.map(r => [r.id, r]));
  const requested = new Map(changes.map(c => [c.id + "|" + c.label, c.link]));
  for (const i of result.items.filter(i => i.state === "linked")) {
    assert.equal(i.link, requested.get(i.row.id + "|" + i.label));
    assert.ok(review.matches(i, byId.get(i.link)));
    assert.equal(i.detail, byId.get(i.link).name);
  }
  assert.equal(cost(linked).total, cost(before).total);
  assert.deepEqual(review.apply(linked, changes.map(reset)), before);
});

test("draft creation preserves every charge's service and unit without copying count, price, SKU or usage", () => {
  const changes = expected.map(({id, label}, i) => ({id, label, add: "draft-" + i}));
  const rows = review.apply(owners, changes);
  assert.equal(rows.length, owners.length + changes.length);
  const ownerById = new Map(owners.map(r => [r.id, r]));
  const targets = new Map(rows.slice(owners.length).map(r => [r.id, r]));
  let extraChecks = 0;
  for (const [index, {id, service, unit}] of expected.entries()) {
    const owner = ownerById.get(id), target = targets.get(changes[index].add);
    assert.equal(target.parentService, owner.service);
    assert.equal(target.service, service);
    assert.equal(target.unit, unit);
    const calls=service==="Communication Services";
    const domain=domainSku(owner.service,service,unit);
    const global=domain || calls && ["mixed recording minute","recorded participant-minute","caption minute"].includes(unit);
    const sameSource=service===owner.service || (owner.service==="Disk Snapshots" && service==="Bandwidth");
    assert.equal(target.region, global?"Global":sameSource ? owner.region : "");
    const sku=calls && ({"recorded participant-minute":"Unmixed audio","caption minute":"Closed captions",
      "chat message sent":"Basic chat messages","email sent":"Email sends","MB of email data":"Email transfer"})[unit];
    assert.equal(target.sku, expected[index].label === "Access reviewers" ? "P2" : domain||sku||"");
    assert.equal(target.source, "missing");
    assert.equal(target.included, 0);
    for (const field of ["quantity", "usage", "rate"]) assert.equal(target[field], null);
    if (unit === profiles[service].unit) extraChecks += domain?1:parts[service]?.length || 0;
    if (target.service==="Logic Apps" && target.unit==="vCPU-hour") extraChecks+=3;
  }
  // A child billed on a different guide's starting meter can have its own checks.
  const result = review.inspect(rows);
  assert.equal(result.linked, expected.length);
  assert.deepEqual(result.items.filter(i => i.state === "linked").map(i => i.link), changes.map(c => c.add));
  assert.equal(result.open, extraChecks);
  assert.equal(result.total, expected.length + extraChecks);
  assert.ok(result.items.filter(i => i.state === "open").every(i => targets.has(i.row.id)));
  const totals = cost(rows);
  assert.equal(totals.known, cost(owners).total);
  assert.equal(totals.missing, expected.length);
  assert.equal(totals.total, null);
  assert.deepEqual(review.apply(rows, changes.map(reset)), [...owners, ...targets.values()]);
});

test("a draft becomes a priced row once and its entered count must be checked before confirming coverage", () => {
  const label = link.label;
  const longName = "x".repeat(127 - (label + " · ").length) + "🌍";
  const [owner, draft] = review.apply([{...vm, name: longName}], [{id: vm.id, label, add: disks.id}]);
  assert.equal(draft.name.length, 127);
  assert.equal(item([owner, draft]).state, "linked");
  assert.equal(cost([owner, draft]).total, null);
  const priced = {...draft, quantity: 4, usage: 1, rate: 8, source: "manual"};
  assert.equal(item([owner, priced]).state, "open");
  const confirmed = review.apply([owner, priced], [link]);
  assert.equal(item(confirmed).state, "linked");
  assert.equal(cost(confirmed).total, 20800);
  const excluded = review.apply(confirmed, [{id: vm.id, label, reason: "Independent storage"}]);
  assert.equal(item(excluded).link, undefined);
  assert.equal(item(excluded).state, "excluded");
  assert.equal(cost(excluded).total, 20800);
});

test("shared targets count once and losing or replacing one reference leaves the other intact", () => {
  const other = row("vm2", "Virtual Machines", {usage: 240, rate: 0.25});
  const secondLink = {...link, id: other.id};
  const rows = review.apply([vm, other, disks], [link, secondLink]);
  assert.equal(review.inspect(rows).linked, 2);
  assert.equal(cost(rows).total, 17600 + 6000 + 3200);
  const cleared = review.apply(rows, [reset(link)]);
  assert.equal(item(cleared).state, "open");
  assert.equal(item(cleared, secondLink).state, "linked");
  assert.equal(cost(cleared).total, cost(rows).total);
  const replacement = {...disks, id: "replacement"};
  const changed = [rows[0], rows[1], replacement];
  assert.equal(review.inspect(changed).linked, 0);
  assert.equal(item(changed).link, disks.id);
  assert.match(item(changed).detail, /missing/i);
  const repaired = review.apply(changed, [{...link, link: replacement.id}]);
  assert.equal(item(repaired).state, "linked");
  assert.equal(item(repaired, secondLink).state, "open");
  assert.equal(item(repaired, secondLink).link, disks.id);
});

test("a price, reading, usage basis or display name change alone preserves reviewed coverage", () => {
  const reviewed = review.apply([vm, disks], [link, exclusion]);
  const changed = reviewed.map(r => ({...r, name: "Renamed " + r.id, rate: 0.5, usageBasis: "combined",
    usage: 30, included: 10, checkedAt: "2026-01-01T00:00:00Z"}));
  assert.equal(item(changed).state, "linked");
  assert.equal(item(changed, exclusion).state, "excluded");
  assert.equal(cost(changed).total, 2000);
  const unpriced = [changed[0], model.holdPrice(changed[1], "expired")];
  assert.equal(item(unpriced).state, "linked");
  assert.equal(cost(unpriced).total, null);
  assert.equal(cost(unpriced).known, 1000);
});

test("changed billing dimensions reopen decisions on the affected side until explicitly reviewed", () => {
  const rows = review.apply([vm, disks], [link, exclusion]);
  for (const edit of [
    {quantity: 5}, {region: "westus"}, {sku: "Other"}, {scope: "Shared"},
    {meterId: "12345678-abcd-1234-5678-123456789abc"}
  ]) {
    const ownerChanged = [{...rows[0], ...edit}, disks];
    assert.equal(item(ownerChanged).state, "open");
    assert.equal(item(ownerChanged, exclusion).state, "open");
    assert.equal(item(ownerChanged, exclusion).reason, exclusion.reason);
    const targetChanged = [rows[0], {...disks, ...edit}];
    assert.equal(item(targetChanged).state, "open");
    assert.equal(item(targetChanged).link, disks.id);
    assert.equal(item(targetChanged, exclusion).state, "excluded");
    assert.equal(item(review.apply(targetChanged, [link])).state, "linked");
    assert.equal(item(review.apply(ownerChanged, [exclusion]), exclusion).state, "excluded");
  }
  for (const edit of [{service: "Other storage"}, {unit: "GB-month"}]) {
    const incompatible = [rows[0], {...disks, ...edit}];
    assert.equal(item(incompatible).state, "open");
    assert.equal(review.matches(item(incompatible), incompatible[1]), false);
    assert.throws(() => review.apply(incompatible, [link]), /service and billing unit/);
  }
  assert.equal(item(rows).state, "linked");
});

test("a retired decision is visible and can only be reset after the owner switches meter", () => {
  const [owner] = review.apply([vm, disks], [link, exclusion]);
  for (const changed of [{...owner, unit: "license-month"}, {...owner, service: "Public IP", unit: "address-hour"}]) {
    const rows = [changed, disks];
    const retired = item(rows);
    assert.equal(retired.retired, true);
    assert.equal(retired.state, "open");
    assert.equal(retired.link, link.link);
    assert.equal(review.matches(retired, disks), false);
    assert.throws(() => review.apply(rows, [link]));
    assert.throws(() => review.apply(rows, [exclusion]));
    const cleared = review.apply(rows, [reset(link), reset(exclusion)]);
    assert.equal(cleared[0].checks, undefined);
    assert.equal(item(cleared), undefined);
    assert.deepEqual(cleared[1], disks);
  }
});

test("invalid or conflicting actions abort the batch without modifying earlier rows or decisions", () => {
  const rows = review.apply([vm, disks], [exclusion]);
  const original = structuredClone(rows);
  const draft = {id: vm.id, label: link.label, add: "new-disk"};
  for (const change of [
    {...link, id: "missing"}, {...link, label: "Not offered"}, {...link, link: "missing"},
    {...link, link: vm.id}, {...link, reason: "Unclear"}, {...link, add: "extra"}, {...link, reset: false},
    {...draft, add: disks.id}, {...draft, add: "bad id"}, {...draft, add: "x".repeat(65)},
    {id: vm.id, label: link.label}, reset(link)
  ]) {
    assert.throws(() => review.apply(rows, [reset(exclusion), change]));
    assert.deepEqual(rows, original);
  }
  assert.throws(() => review.apply(rows, [link, link]), /Repeated/);
  assert.throws(() => review.apply([vm, vm], [exclusion]), /Duplicate/);
  const second = {...vm, id: "vm2"};
  assert.throws(() => review.apply([vm, second], [draft, {...draft, id: second.id}]), /new row ID/);
  assert.throws(() => review.apply([vm, second], [draft, {...link, id: second.id, link: draft.add}]));
  assert.equal(review.matches(item(rows), null), false);
  assert.equal(review.matches(item(rows), {...disks, id: vm.id}), false);
});

test("stored decisions require a unique label, valid stamps and exactly one safe reason or target", () => {
  const [owner] = review.apply([vm, disks], [link, exclusion]);
  const [savedLink, savedReason] = owner.checks;
  assert.deepEqual(review.validate(owner.checks, owner.id), owner.checks);
  for (const records of [
    null, {}, [], [null], [savedLink, savedLink], Array(33).fill(savedLink),
    [{...savedLink, label: ""}], [{...savedLink, owner: "invalid"}], [{...savedLink, target: null}],
    [{...savedLink, link: owner.id}], [{...savedLink, link: "space in ID"}],
    [{...savedLink, reason: exclusion.reason}], [{...savedReason, target: savedLink.target}],
    [{...savedReason, unexpected: true}], [{...savedReason, reason: null}]
  ]) assert.throws(() => review.validate(records, owner.id));
  for (const reason of ["", "   ", "  =A1", "+1", "@SUM", "-10", "＝A1", "line\nbreak", "hidden\u202e", "z".repeat(161)]) {
    assert.throws(() => review.apply([vm], [{...exclusion, reason}]));
  }
  const valid = review.apply([vm], [{...exclusion, reason: "z".repeat(160)}]);
  assert.equal(item(valid, exclusion).reason.length, 160);
});

test("at 10,000 rows an explicit batch can link or exclude, while too many new drafts fail atomically", () => {
  const fleet = Array.from({length: 9999}, (_, i) => ({...vm, id: "vm-" + i}));
  const add = {id: fleet[0].id, label: link.label, add: "last-draft"};
  assert.equal(review.apply(fleet, [add]).length, 10000);
  assert.throws(() => review.apply(fleet, [add, {...add, id: fleet[1].id, add: "too-many"}]), /10,000/);
  const rows = [...fleet, disks];
  assert.throws(() => review.apply(rows, [add]), /10,000/);
  const changes = fleet.map(({id}, i) => ({...(i % 2 ? link : exclusion), id}));
  const reviewed = review.apply(rows, changes);
  const result = review.inspect(reviewed);
  assert.equal(reviewed.length, 10000);
  assert.equal(result.linked, 4999);
  assert.equal(result.excluded, 5000);
  assert.equal(result.total, fleet.length * parts[vm.service].length + parts[disks.service].length);
  assert.equal(result.open, result.total - changes.length);
  assert.ok(rows.every(r => !r.checks));
  assert.deepEqual(review.apply(reviewed, changes.map(reset)), rows);
});
