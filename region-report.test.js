"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("./docs/plan-workbook.js");
const { apply } = require("./docs/plan-review.js");

const row = {
  id: "example", service: "Custom meter", name: "Fictional charge", region: "eastus", sku: "",
  unit: "hour", quantity: 1, usage: 1, included: 0, source: "manual", rate: 0.25
};
const plan = rows => ({ name: "Regional estimate", budget: null, rows });

// The workbook stores XML uncompressed. Inspect the actual report tabs and
// distinguish numeric cells from literal text in the regional data rows.
function report(rows, baseline) {
  const bytes = build(plan(rows), baseline && plan(baseline));
  const xml = Buffer.from(bytes).toString("utf8");
  const names = [...xml.matchAll(/<sheet name="([^"]+)" sheetId="/g)].map(m => m[1]);
  const parts = xml.match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
  assert.equal(names.length, parts.length);
  return Object.fromEntries(names.map((name, i) => [name, parts[i]]));
}

function table(xml) {
  return [...xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/g)]
    .filter(match => Number(match[1]) >= 5)
    .map(match => [...match[2].matchAll(/<c [^>]*>(.*?)<\/c>/g)].map(cell => {
      const value = cell[1].match(/^<v>(.*)<\/v>$/);
      return value ? Number(value[1]) : cell[1].replace(/<[^>]*>/g, "");
    }));
}

test("regional costs appear only for multiple current groups, independently of a baseline", () => {
  const baseline = [row, { ...row, id: "prior", region: "westus" }];
  for (const current of [[], [row], [{ ...row, region: "" }], [row, { ...row, id: "b" }]]) {
    assert.equal(report(current, baseline)["Regional costs"], undefined);
  }
  const mixed = report([row, { ...row, id: "free", region: "", rate: 0 }]);
  assert.deepEqual(Object.keys(mixed), ["Summary", "Charges", "Regional costs"]);
  assert.deepEqual(table(mixed["Regional costs"]).slice(1), [
    ["eastus", 1, 0, 0, 0, 0.25], ["Unassigned", 1, 0, 0, 0, 0]
  ]);
});

test("the regional tab separates incomplete, fictional and pending charges while counting linked costs once", () => {
  const vm = { ...row, service: "Virtual Machines", id: "vm", quantity: 4, usage: 176 };
  const disks = { ...row, id: "disks", region: "westus", service: "Managed Disks", unit: "disk-month", quantity: 4, rate: 8 };
  const rows = apply([vm, disks], [
    { id: vm.id, label: "Managed disks", link: disks.id },
    { id: vm.id, label: "Software licensing", reason: "Covered by existing rights" }
  ]);
  rows.push({ ...row, id: "sample", source: "sample", rate: 2.05 },
    { ...row, id: "unpriced", region: "", rate: null, source: "missing" });
  const book = report(rows, [{ ...row, region: "centralus", rate: 999 }]);
  assert.deepEqual(Object.keys(book), ["Summary", "Charges", "Comparison", "Related charges", "Regional costs"]);
  const xml = book["Regional costs"];
  assert.match(xml, /Current plan by region/);
  assert.match(xml, /Subtotals omit incomplete rows.*Open checks.*Sample rates are fictional/);
  assert.match(xml, /autoFilter ref="B5:G8"/);
  assert.match(xml, /topLeftCell="C6"/);
  assert.doesNotMatch(xml, /centralus|999|Annual|Grand total/);
  assert.deepEqual(table(xml), [
    ["Region", "Entered rows", "Incomplete rows", "Open checks", "Sample rates", "Monthly subtotal USD"],
    ["eastus", 2, 0, 3, 1, 178.05],
    ["westus", 1, 0, 2, 0, 32],
    ["Unassigned", 1, 1, 0, 0, "Incomplete"]
  ]);
});

test("regional subtotals sum allocated cents and preserve unknown billing locations as literal text", () => {
  // Each charge rounds down on its own. Their shared price rounds up to one cent.
  const pooled = { ...row, scope: "shared", usage: 0.49, rate: 0.01 };
  const book = report([pooled, { ...pooled, id: "peer" },
    { ...row, id: "special", region: "A & <f>2</f> _x0041_", rate: 0.5 }]);
  assert.deepEqual(Object.keys(book), ["Summary", "Charges", "Pricing groups", "Regional costs"]);
  const xml = book["Regional costs"];
  assert.doesNotMatch(xml, /<f[ >]/);
  assert.deepEqual(table(xml).slice(1), [
    ["A &amp; &lt;f&gt;2&lt;/f&gt; _x005F_x0041_", 1, 0, 0, 0, 0.5],
    ["eastus", 2, 0, 0, 0, 0.01]
  ]);
});
