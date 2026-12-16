"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const components = require("./docs/plan-components.js");
const countChecks = globalThis.PlanCountChecks;
const { profiles, match } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const { csv } = require("./docs/plan-import.js");
const { review, apply } = require("./docs/plan-answers.js");

test("the same read-only companion catalog loads in a browser without Node or network access", () => {
  const context = {};
  for (const file of ["retail-extras","charges-apps","charges-data","charges-network"]) {
    runInNewContext(readFileSync(require.resolve("./docs/"+file+".js"), "utf8"), context);
  }
  runInNewContext(readFileSync(require.resolve("./docs/plan-components.js"), "utf8"), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.PlanComponents)), JSON.parse(JSON.stringify(components)));
  assert.deepEqual({ ...context.PlanCountChecks }, { ...countChecks });
  assert.equal(globalThis.PlanComponents, components);
  assert.equal(components.constructor, undefined);
  assert.equal(components["Custom meter"], undefined);
  assert.ok(Object.isFrozen(components));
});

test("only selected guides ask for a count review, independently of optional charges", () => {
  assert.ok(Object.isFrozen(countChecks));
  assert.equal(countChecks.constructor, undefined);
  for (const [name, text] of Object.entries(countChecks)) {
    assert.ok(Object.hasOwn(profiles, name), name);
    assert.ok(guides[name].quantity, name);
    assert.equal(typeof text, "string", name);
    assert.ok(text.length > 20 && text.length <= 120, name);
    assert.doesNotMatch(text, /^[=+@-]|[\p{Cc}\p{Cf}]|\$|\bUSD\b/u, name);
  }
  for (const name of [
    "Virtual Machines", "Managed Disks", "SQL Database", "Blob Storage", "Container Apps",
    "Key Vault", "Kubernetes Service", "Log Analytics", "Public IP", "Custom meter"
  ]) assert.equal(countChecks[name], undefined, name);
});

test("resource counts needing review explain the quantity used in the guide", () => {
  for (const [name, expected] of [
    ["Cosmos DB", /100 RU\/s/i], ["Load Balancer", /rules/i], ["App Service", /plan instances/i],
    ["Virtual Machine Scale Sets", /instances/i], ["AI Search", /search units/i],
    ["Disk Snapshots", /source disks/i], ["Machine Learning", /compute nodes/i],
    ["HDInsight", /nodes/i], ["IoT Hub", /hub units/i], ["Power BI Pro", /tenants/i]
  ]) {
    assert.match(countChecks[name], expected);
    assert.match(guides[name].quantity, expected);
  }
});

test("companions have canonical guides, distinct billing units and no assumed inputs", () => {
  assert.ok(Object.keys(components).length >= 43);
  assert.ok(Object.values(components).flat().length >= 104);
  for (const [parent, options] of Object.entries(components)) {
    assert.ok(Object.hasOwn(profiles, parent), parent);
    assert.equal(match(parent), parent);
    assert.ok(Array.isArray(options) && options.length && Object.isFrozen(options), parent);
    const labels = new Set();
    const meters = new Set([JSON.stringify([parent, profiles[parent].unit])]);
    for (const entry of options) {
      const { label, unit, hint, service } = entry;
      const context = parent + " / " + label;
      assert.ok(Object.isFrozen(entry), context);
      assert.deepEqual(Object.keys(entry).sort(), service ? ["hint", "label", "service", "unit"] : ["hint", "label", "unit"], context);
      for (const text of [label, unit, hint]) {
        assert.equal(typeof text, "string", context);
        assert.ok(text && text.trim() === text, context);
        assert.doesNotMatch(text, /^[=+@-]|[\p{Cc}\p{Cf}]/u, context);
      }
      assert.ok(label.length <= 42 && unit.length <= 48, context);
      assert.ok(hint.length >= 30, context);
      assert.doesNotMatch(hint, /\$|\bUSD\b/, context);
      if (service) {
        assert.notEqual(service, parent, context);
        assert.ok(Object.hasOwn(profiles, service), context);
        assert.ok(profiles[service].unit===unit ||
          require("./docs/plan-retail.js").options(service).some(r=>r.unit===unit),context);
      }
      const key = JSON.stringify([service || parent, unit]);
      assert.ok(!meters.has(key), context);
      meters.add(key);
      assert.ok(!labels.has(label.toLowerCase()), context);
      labels.add(label.toLowerCase());
    }
  }
});

test("common workloads separate compute, storage, transfer and other billable meters", () => {
  const units = parent => components[parent].map(c => c.unit);
  const related = parent => components[parent].map(c => c.service).filter(Boolean);
  assert.ok(units("Container Apps").includes("GiB-second"));
  assert.ok(units("Container Apps").includes("million requests"));
  assert.ok(units("Container Instances").includes("GB-second"));
  assert.ok(units("Functions").includes("GB-second"));
  assert.ok(units("OpenAI").includes("million output tokens"));
  assert.ok(units("OpenAI").includes("million cached input tokens"));
  for (const [guide, measure] of [
    ["SQL Database", "GB"], ["PostgreSQL Flexible Server", "GiB"], ["MySQL Flexible Server", "GB"]
  ]) {
    assert.ok(units(guide).includes(measure + "-month of data"));
    assert.ok(units(guide).includes("GB-month of backup"));
  }
  for (const service of ["Managed Disks", "Backup", "Bandwidth", "Log Analytics"]) {
    assert.ok(related("Virtual Machines").includes(service));
  }
  assert.ok(components["Virtual Machines"].some(c => /licens/i.test(c.label)));
  assert.ok(related("Kubernetes Service").includes("Virtual Machines"));
  assert.ok(related("Kubernetes Service").includes("Managed Disks"));
  assert.ok(units("Blob Storage").includes("10K read operations"));
  assert.ok(units("Blob Storage").includes("10K write operations"));
  assert.ok(units("Cosmos DB").includes("GB-month of data"));
  assert.ok(units("Application Gateway").includes("capacity unit-hour"));
  assert.ok(units("NAT Gateway").includes("GB processed"));
});

test("all companion choices survive editable CSV as separate drafts with no invented prices or usage", () => {
  const rows = [];
  for (const [parent, options] of Object.entries(components)) {
    for (const { label, unit, service } of options) {
      rows.push({
        id: "choice-" + rows.length, name: parent + " / " + label, service: service || parent, unit,
        region: "", sku: "", quantity: null, usage: null, included: 0, rate: null, source: "missing"
      });
    }
  }
  const project = { name: "Optional meters", budget: null, rows };
  const { headers, records } = files.inventory(project, true);
  const [header, ...data] = csv(files.csvTable(headers, records));
  const result = apply(review([], header.cells, data));
  assert.deepEqual(result, rows);
  const again = review(result, header.cells, data.reverse());
  assert.equal(again.unchanged.length, rows.length);
  assert.deepEqual(apply(again), rows);
  const costs = model.calculate({ ...project, rows: result });
  assert.equal(costs.missing, rows.length);
  assert.equal(costs.total, null);
});
