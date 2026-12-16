"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { inventory } = require("./docs/plan-workbook.js");
const { services } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");
const { headers } = require("./docs/plan-files.js").inventory({ name: "Test", rows: [], budget: null });

const records = [
  ["VMs", "Virtual Machines", "", "", 4, "hour", null, 0, null, null, "0001"],
  ["Workspace", "", "", "", null, "", null, 0, null, null, "unsure"]
];
const review = [
  {
    line: 1, original: "4 VMs", type: "Microsoft.Compute/virtualMachines",
    candidates: "Virtual Machines", meter: "VM hours", hint: "Confirm monthly hours per VM."
  },
  {
    line: 3, original: "Workspace", type: "", candidates: "API Center workspace, Virtual Desktop workspace",
    meter: "", hint: "Confirm the service and billing unit."
  }
];
const workbook = (records, review) => inventory({ headers, records, review }, services, guides);

// The writer stores XML uncompressed. ZIP structure is checked in plan-workbook.test.js.
function sheets(bytes) {
  return Buffer.from(bytes).toString("utf8").match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
}

function row(xml, number) {
  const cells = xml.match(new RegExp('<row r="' + number + '"[^>]*>(.*?)</row>'))[1];
  return Array.from(cells.matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/g),
    match => match[1]?.replace(/<[^>]*>/g, "") ?? null);
}

test("review maps source lines to original inventory rows and IDs without filling in guesses", () => {
  const [input, help, matches] = sheets(workbook(records, review));
  const plain = sheets(workbook(records));
  assert.equal(plain.length, 2);
  assert.equal(plain[1], help);
  assert.match(input, /Edit Inventory only.*Review.*quantities.*usage.*blank billing units/);
  assert.doesNotMatch(input, /sheetProtection|Service candidates|API Center/);
  assert.deepEqual(row(input, 5), headers);
  for (const [i, record] of records.entries()) {
    assert.deepEqual(row(input, i + 6), record.map(v => v === "" || v == null ? null : String(v)));
  }
  assert.match(input, /sqref="F6:F7"/);
  assert.match(input, /sqref="J6:J7"/);
  assert.match(matches, /autoFilter ref="B5:I7"/);
  assert.match(matches, /Planner row ID after sorting/);
  assert.deepEqual(row(matches, 5), ["Inventory row", "Planner row ID", "Source line", "Original",
    "Azure resource type", "Service candidates", "Meter", "What to verify"]);
  assert.deepEqual(row(matches, 6), ["6", "0001", "1", "4 VMs", "Microsoft.Compute/virtualMachines",
    "Virtual Machines", "VM hours", "Confirm monthly hours per VM."]);
  assert.deepEqual(row(matches, 7), ["7", "unsure", "3", "Workspace", null,
    "API Center workspace, Virtual Desktop workspace", null, "Confirm the service and billing unit."]);
});

test("review keeps original labels literal, including formula markers and Excel escapes", () => {
  const original = "=1+1 & Café <f>2</f> _x0041_ 東京";
  const [, , matches] = sheets(workbook([records[0]], [{ ...review[0], original, hint: "@example" }]));
  assert.match(matches, /<c r="C6" s="\d+" t="inlineStr">/);
  assert.match(matches, /<c r="E6" s="\d+" t="inlineStr">/);
  assert.equal(row(matches, 6)[3], "=1+1 &amp; Café &lt;f&gt;2&lt;/f&gt; _x005F_x0041_ 東京");
  assert.equal(row(matches, 6)[7], "@example");
  assert.doesNotMatch(matches, /<f[ >]|<hyperlink/);
});

test("missing mappings and oversized source cells cannot produce misleading review sheets", () => {
  assert.throws(() => workbook(records, [review[0]]), /one review entry/);
  assert.throws(() => workbook(records, [review[0], { ...review[1], line: 0 }]), /row 7/);
  const longest = { ...review[1], original: "x".repeat(32767) };
  const [, , matches] = sheets(workbook(records, [review[0], longest]));
  assert.match(matches, /<row r="7" ht="409"/);
  assert.equal(row(matches, 7)[3], longest.original);
  assert.throws(() => workbook(records, [review[0], { ...longest, original: longest.original + "x" }]), /32,767/);
});

test("a 10,000-line inventory with review fits the 25 MiB workbook reader limit", () => {
  const list = [], notes = [];
  for (let i = 1; i <= 10000; i++) {
    const id = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
    list.push(["Batch VM " + i, ...records[0].slice(1, 10), id]);
    notes.push({ ...review[0], line: i, original: "4 Microsoft.Compute/virtualMachines Batch VM " + i,
      hint: "Confirm the VM size, operating system, region, monthly hours per VM and separate disk charges." });
  }
  const bytes = workbook(list, notes);
  assert.ok(bytes.byteLength <= 25 * 1024 * 1024, bytes.byteLength);
  const [input, , matches] = sheets(bytes);
  assert.match(input, /autoFilter ref="B5:L10005"/);
  assert.match(matches, /autoFilter ref="B5:I10005"/);
  assert.deepEqual(row(matches, 10005).slice(0, 4), ["10005", list.at(-1)[10], "10000", notes.at(-1).original]);
});
