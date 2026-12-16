"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const charges = require("./docs/charges-network.js");
const components = require("./docs/plan-components.js");
const {profiles} = require("./docs/plan-services.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {csv} = require("./docs/plan-import.js");
const {review, apply} = require("./docs/plan-answers.js");
const sheet = require("./docs/plan-sheet.js");

const categories = ["Networking", "Security", "Identity", "Management", "Developer tools"];
const single = ["Entra ID", "Managed HSM", "Public IP", "Test Plans", "Update Manager"];

test("each guide in these categories has a reviewed starting offer or existing component list", () => {
  const context = {};
  runInNewContext(readFileSync(require.resolve("./docs/charges-network.js"), "utf8"), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.ChargesNetwork)), JSON.parse(JSON.stringify(charges)));
  assert.equal(globalThis.ChargesNetwork, charges);
  assert.ok(Object.isFrozen(charges));
  assert.equal(charges.constructor, undefined);
  for (const p of Object.values(profiles)) {
    if (categories.includes(p.category)) assert.ok(charges[p.name] || components[p.name], p.name);
  }
  assert.equal(Object.keys(charges).length, 36);
  assert.deepEqual(Object.keys(charges).filter(name => !charges[name].extras.length).sort(), single);
  for (const [name, entry] of Object.entries(charges)) {
    const {source, scope, count, extras} = entry;
    assert.ok(categories.includes(profiles[name].category), name);
    assert.equal(source, profiles[name].url, name);
    assert.match(source, /^https:\/\/(azure|www|learn)\.microsoft\.com\//);
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(extras));
    assert.ok(scope.length >= 60 && scope.length <= 280, name);
    if (count) assert.ok(count.length > 20 && count.length <= 120, name);
    const seen = new Set([name + "|" + profiles[name].unit]);
    for (const extra of extras) {
      const {service, unit, label, hint} = extra;
      const key = (service || name) + "|" + unit;
      assert.ok(Object.isFrozen(extra));
      assert.ok(!seen.has(key) && !seen.has(label.toLowerCase()), name + " " + label);
      seen.add(key);
      seen.add(label.toLowerCase());
      assert.ok(label.length <= 42 && unit.length <= 48 && hint.length >= 30);
      assert.deepEqual(Object.keys(extra).sort(), service ? ["hint","label","service","unit"] : ["hint","label","unit"]);
      if (service) {
        assert.notEqual(service, name);
        assert.ok(unit===profiles[service].unit ||
          require("./docs/plan-retail.js").options(service).some(r=>r.unit===unit),key);
      }
      for (const field of [label, unit, hint]) assert.doesNotMatch(field, /^[=+@-]|[\p{Cc}\p{Cf}]|\$|\bUSD\b/u);
    }
    assert.doesNotMatch([scope, count].join(" "), /^[=+@-]|[\p{Cc}\p{Cf}]|\$|\bUSD\b/u);
  }
});

test("pasting each guide adds only selected charges with fresh quantities and stable row IDs", () => {
  const names = Object.keys(charges);
  const draft = sheet.prepare(names.map(n => "2 " + n).join("\n"));
  const selected = new Map(names.map(n => [n, new Set(charges[n].extras.map(extra => extra.label))]));
  let serial = 0;
  const build = choices => sheet.build(draft, new Map(), choices, () => "draft-" + (++serial));
  const base = build(new Map());
  assert.deepEqual(base.rows.map(row => row.service), names);
  const expanded = build(selected);
  assert.deepEqual(build(selected), expanded);
  const {rows} = expanded;
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  let i = 0;
  for (const [index, name] of names.entries()) {
    const {count, extras} = charges[name];
    const {checks = [], ...original} = rows[i];
    assert.deepEqual(original, base.rows[index]);
    assert.deepEqual(checks.map(c=>[c.label,c.link]), extras.map((extra,j)=>[extra.label,rows[i+1+j].id]));
    if (count) {
      assert.equal(rows[i].quantity, null);
      assert.ok(expanded.review[i].hint.includes(count));
    }
    i++;
    for (const extra of extras) {
      const row = rows[i];
      assert.equal(row.parentService, name);
      assert.equal(row.service, extra.service || name);
      assert.equal(row.unit, extra.unit);
      assert.equal(row.quantity, null);
      assert.equal(row.usage, null);
      assert.equal(row.rate, null);
      assert.equal(expanded.review[i].hint, extra.hint);
      i++;
    }
  }
  assert.equal(rows.length, i);
  const {headers, records} = sheet.inventory(expanded);
  const [header, ...returned] = csv(files.csvTable(headers, records));
  assert.deepEqual(apply(review([], header.cells, returned)), rows.map(({origin, ...row}) => row));
});

// All prices here are fictional inputs to the planning model.
function line(parent, label, usage, rate, options = {}) {
  const extra = label && charges[parent].extras.find(item => item.label === label);
  if (label) assert.ok(extra, parent + " " + label);
  const service = extra?.service || parent;
  return {name: parent + (label ? " / " + label : ""), service, region: "test-region",
    sku: extra ? label : profiles[parent].sku, unit: extra?.unit || profiles[parent].unit,
    quantity: 1, usage, included: 0, rate, source: "manual",
    ...(extra ? {parentService:parent} : {}), ...options};
}

function example(lines, cents) {
  const rows = lines.map((line, i) => ({...line, id:"network-" + i}));
  const project = {name:"Fictional cost exercise", budget:null, rows};
  const result = model.calculate(project);
  assert.equal(result.total, cents);
  assert.deepEqual(files.open(files.save(project)).project, project);
  const {headers, records} = files.inventory(project, true);
  const [header, ...returned] = csv(files.csvTable(headers, records));
  const imported = apply(review([], header.cells, returned));
  assert.deepEqual(imported, rows);
  assert.equal(review(imported, header.cells, returned.reverse()).unchanged.length, rows.length);
  assert.equal(model.calculate({...project, rows:imported}).total, cents);
  return result.rows;
}

test("all new starting meters and related lines preserve service, unit, identity, parent and price on export", () => {
  const rows = [];
  for (const [name, {extras}] of Object.entries(charges)) {
    rows.push(line(name, null, 2, 1.25));
    for (const {label} of extras) rows.push(line(name, label, 2, 1.25));
  }
  example(rows, rows.length * 250);
  const missing = rows.map((row,i) => ({...row,id:"missing-" + i, rate:null, source:"missing"}));
  const incomplete = model.calculate({name:"Unquoted", budget:null, rows:missing});
  assert.equal(incomplete.missing, rows.length);
  assert.equal(incomplete.total, null);
});

test("peering bills both ends by direction and VPN overage applies to concurrent tunnels", () => {
  const peer = "Virtual Network Peering";
  const inbound = "Destination ingress";
  // 80 GB one way, 20 back. Swap source and destination rates for return traffic.
  const traffic = example([
    line(peer, null, 80, 0.04), line(peer, inbound, 80, 0.03),
    line(peer, null, 20, 0.02), line(peer, inbound, 20, 0.01)
  ], 620);
  assert.deepEqual(traffic.map(r => r.unit), ["GB","GB peering inbound","GB","GB peering inbound"]);
  const vpn = "VPN Gateway";
  const excess = (hours, limit) => hours.reduce((sum,n) => sum + Math.max(n-limit, 0), 0);
  assert.match(charges[vpn].extras.find(e => e.unit === "S2S tunnel-hour").hint, /10 /);
  assert.match(charges[vpn].extras.find(e => e.unit === "P2S connection-hour").hint, /128 /);
  const tunnels = example([
    line(vpn, null, 3, 1),
    line(vpn, "Additional site-to-site tunnels", excess([12,8,11], 10), 0.5),
    line(vpn, "Additional point-to-site connections", excess([130,90,128], 128), 0.25)
  ], 500);
  assert.deepEqual(tunnels.map(r => r.billed), [3,3,2]);
});

test("a Standard X1 and X2 Grafana workspace share one set of active users", () => {
  const name = "Managed Grafana";
  const active = new Set(["user", "key", "user", "service-account"]);
  const rows = example([
    line(name, null, 20, 0.2, {quantity:2}), line(name, null, 10, 0.2, {quantity:4}),
    line(name, "Zone redundancy", 20 + 2*10, 0.1),
    line(name, "Active users", active.size, 2)
  ], 2600);
  assert.deepEqual(rows.map(r => r.billed), [40,40,40,3]);
});

test("external identity allowance applies once across linked tenants and excludes SMS", () => {
  const name = "Entra External ID";
  const group = {scope:"Subscription A", bands:"50000=0.01"};
  assert.match(charges[name].scope, /50,000/);
  const rows = example([
    line(name, null, 32000, 0, group), line(name, null, 19000, 0, group),
    line(name, "SMS authentication", 60, 0.15)
  ], 1900);
  assert.equal(rows[0].scopeUnits, 51000);
  assert.equal(rows[0].scopeCost, 1000);
  assert.equal(rows[2].cost, 900);
});

test("load test minima are applied per run before the marginal volume band", () => {
  const name = "Load Testing";
  const usage = (users, engines, minutes) => Math.max(users*minutes, 10*engines*Math.max(10, minutes))/60;
  assert.match(charges[name].scope, /10 users per engine/);
  const group = {scope:"One project", bands:"10000=0.2"};
  const rows = example([
    line(name, null, usage(5,3,5) + usage(4,1,60), 0.5, group),
    line(name, null, usage(10000,2,60), 0.5, group)
  ], 500300);
  assert.equal(rows[0].gross, 15);
  assert.equal(rows[0].scopeUnits, 10015);
});

test("Sentinel excludes mirrored records from lake ingestion and separates compressed storage from scans", () => {
  const name = "Microsoft Sentinel";
  const rows = example([
    line(name, null, 120, 0.1),
    line(name, "Lake-only ingestion", 60, 0.2),
    line(name, "Lake-only processing", 60, 0.05),
    line(name, "Data lake retention", (120 + 60) / 6, 0.08),
    line(name, "Data lake queries", 180, 0.01)
  ], 3120);
  assert.deepEqual(rows.map(r => r.cost), [1200,1200,300,240,180]);
  assert.ok(!charges[name].extras.some(e => e.service === "Log Analytics"));
});
