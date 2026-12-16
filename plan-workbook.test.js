const test = require("node:test");
const assert = require("node:assert/strict");
const { crc32 } = require("node:zlib");
const { build, inventory, template } = require("./docs/plan-workbook.js");
const { services } = require("./docs/plan-services.js");
const { guides } = require("./docs/plan-guide.js");

const row = {
  id: "worker", name: "Batch", service: "Compute", sku: "001", region: "Test",
  unit: "hour", quantity: 2, usage: 10.5, included: 1, source: "manual", rate: 0.123456
};
const plan = { name: "Test plan", budget: 10, rows: [row] };
const headers = ["Resource name", "Service", "Region", "SKU", "Quantity", "Billing unit",
  "Usage each", "Included units", "USD per unit", "Rate source", "Planner row ID"];

function report(project, baseline) {
  return worksheets(build(project, baseline));
}

// Read the ZIP directory independently of the writer, including offsets,
// checksums (Node 22+) and byte lengths for non-ASCII data.
function worksheets(bytes) {
  assert.ok(bytes instanceof Uint8Array);
  const buf = Buffer.from(bytes), end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  const parts = {};
  let pos = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    assert.equal(buf.readUInt16LE(pos + 10), 0);
    const local = buf.readUInt32LE(pos + 42);
    assert.equal(buf.readUInt32LE(local), 0x04034b50);
    const n = buf.readUInt16LE(pos + 28);
    const name = buf.toString("utf8", pos + 46, pos + 46 + n);
    assert.equal(buf.toString("utf8", local + 30, local + 30 + n), name);
    const start = local + 30 + n + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + buf.readUInt32LE(pos + 24));
    if (crc32) assert.equal(crc32(data), buf.readUInt32LE(pos + 16));
    parts[name] = data.toString("utf8");
    pos += 46 + n + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  assert.equal(pos, end);
  for (const path of ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/workbook.xml", "xl/styles.xml"]) {
    assert.ok(parts[path], path);
  }
  return [1, 2, 3].map(i => parts["xl/worksheets/sheet" + i + ".xml"]);
}

function value(xml, ref) {
  const cell = xml.match(new RegExp(`<c r="${ref}" [^>]*?(?:/>|>(.*?)</c>)`));
  assert.ok(cell, ref);
  return cell[1] == null ? null : cell[1].replace(/<[^>]*>/g, "");
}

test("editable inventory carries both VM rows and every blank without injecting example data", () => {
  const records = [
    ["VMs", "Virtual Machines", "", "", 4, "hour", null, 0, null, null, "vm-a"],
    ["managed disks", "Managed Disks", null, null, 4, "disk-month", null, 0, null, null, "disks"],
    ["SQL", "SQL Database", null, null, null, "database-hour", null, 0, null, null, "sql"],
    ["Blob Storage", "Blob Storage", null, null, null, "GB-month", null, 0, null, null, "blob"],
    ["VM", "Virtual Machines", null, null, 1, "hour", null, 0, null, null, "vm-b"]
  ];
  const [inputs, guidance, extra] = worksheets(inventory({ headers, records }, services, guides));
  assert.equal(extra, undefined);
  assert.equal(value(inputs, "B3"), "Inventory");
  assert.equal(value(guidance, "B3"), "Guidance");
  for (const [i, row] of [headers, ...records].entries()) {
    assert.deepEqual([..."BCDEFGHIJKL"].map(c => value(inputs, c + (5 + i))),
      row.map(v => v == null || v === "" ? null : String(v)));
  }
  assert.match(inputs, /autoFilter ref="B5:L10"/);
  assert.match(inputs, /topLeftCell="C6"/);
  assert.doesNotMatch(inputs, /<row r="11"|<f[ >]|Total|730|Standard_D2s_v5/);
  assert.deepEqual(headers.map((_, i) => value(guidance, "B" + (6 + i))), headers);
  assert.equal(guidance.match(/Hours per VM/g).length, 1);
  assert.match(guidance, /Keep existing IDs unchanged/);
  assert.match(guidance, /distinct ID/);
  assert.match(guidance, /start and stop schedule/);
  assert.match(guidance, /Blanks preserve existing answers/);
});

test("editable cells preserve tiny prices and zeros as numbers, and sample labels and IDs as text", () => {
  const records = [
    ["Retail", "Virtual Machines", "westus", "001", 1, "hour", 0, 0.5, 0.000001, "lookup", "00012"],
    ["Free", "constructor", "", "", 2, "item", 0.000001, 0, 0, "manual", "free"],
    ["Example", "Virtual Machines", "", "", null, "GB", null, 0, null, "sample", "sample-row"]
  ];
  const [inputs, guidance] = worksheets(inventory({ headers, records }, services, guides));
  assert.match(inputs, /<c r="J6" s="\d+"><v>0\.000001<\/v>/);
  assert.match(inputs, /<c r="H7" s="\d+"><v>0\.000001<\/v>/);
  assert.match(inputs, /<c r="H6" s="\d+"><v>0<\/v>/);
  assert.match(inputs, /<c r="J7" s="\d+"><v>0<\/v>/);
  assert.deepEqual(["D6", "E6", "I6", "K6", "L6", "J8", "K8"].map(c => value(inputs, c)),
    ["westus", "001", "0.5", "lookup", "00012", null, "sample"]);
  assert.match(inputs, /may contain fictional data/);
  assert.match(inputs, /type="containsBlanks"/);
  assert.match(inputs, /\$K6="sample"/);
  assert.match(inputs, /type="whole"[^>]+sqref="F6:F8"/);
  assert.match(inputs, /type="decimal"[^>]+sqref="H6:I8"/);
  assert.match(inputs, /type="decimal"[^>]+sqref="J6:J8"/);
  assert.match(guidance, /Sample rates are omitted/);
  assert.match(guidance, /Custom meter/);
});

test("the blank starter template still has nine columns and only the selected services", () => {
  const [inputs, guidance] = worksheets(template(["Virtual Machines"], services, guides));
  assert.match(inputs, /autoFilter ref="B5:J6"/);
  assert.doesNotMatch(inputs, /Planner row ID|dataValidations/);
  assert.equal(value(inputs, "C6"), "Virtual Machines");
  assert.equal(value(inputs, "G6"), "hour");
  assert.equal(value(guidance, "D6"), "Hours per VM");
});

test("XLSX preserves raw rates, rounded costs, allowance and monthly budget headroom", () => {
  const [summary, charges, comparison] = report(plan);
  assert.equal(comparison, undefined);
  assert.deepEqual(["B6", "C6", "D6", "E6"].map(c => value(summary, c)), ["2.47", "29.64", "10", "7.53"]);
  assert.deepEqual(["E6", "G6", "H6", "L6", "N6", "O6"].map(c => value(charges, c)),
    ["001", "2.47", "29.64", "21", "20", "0.123456"]);
  assert.match(charges, /topLeftCell="C6"/);
});

test("missing rates leave totals incomplete while free rows and known subtotals stay numeric", () => {
  const [summary, charges] = report({ ...plan, rows: [row,
    { ...row, id: "free", rate: 0 }, { ...row, id: "missing", source: "missing", rate: null }
  ] });
  assert.equal(value(summary, "B6"), "Incomplete");
  assert.equal(value(summary, "E6"), "Incomplete");
  assert.equal(value(summary, "E9"), "2.47");
  assert.equal(value(charges, "G7"), "0");
  assert.match(charges, /<c r="G8" s="\d+"\/>/);
  assert.match(charges, /<c r="O8" s="\d+"\/>/);
  assert.equal(value(charges, "P8"), "Incomplete");
});

test("baseline includes added and removed charges with signed cost changes", () => {
  const [summary, , comparison] = report({ ...plan, budget: 0, rows: [{ ...row, id: "new", rate: 0.1 }] }, plan);
  assert.equal(value(summary, "E6"), "-2");
  assert.equal(value(summary, "C12"), "-0.47");
  assert.equal(value(summary, "E12"), "-5.64");
  assert.deepEqual(["C6", "F6", "C7", "F7"].map(c => value(comparison, c)), ["Removed", "-2.47", "Added", "2"]);
});

test("formula markers are rejected and embedded markup is literal text", () => {
  assert.throws(() => build({ ...plan, name: "=1+1" }), /formula/);
  const [, charges] = report({ ...plan, rows: [{ ...row, name: "Café & </t><f>1</f> 東京" }] });
  assert.match(charges, /Café &amp; &lt;\/t&gt;&lt;f&gt;1&lt;\/f&gt; 東京/);
  assert.doesNotMatch(charges, /<f[ >]/);
});

test("draft rows keep missing usage, quantities and costs blank", () => {
  const [summary, charges] = report({ ...plan, rows: [{ ...row, usage: null, quantity: null }] });
  assert.equal(value(summary, "B6"), "Incomplete");
  assert.equal(value(summary, "E9"), "Incomplete");
  assert.equal(value(charges, "P6"), "Incomplete");
  for (const column of ["G", "H", "J", "K", "L", "N"]) {
    assert.match(charges, new RegExp(`<c r="${column}6" s="\\d+"/>`));
  }
});

test("all 1,000 charges appear in the filter range", () => {
  const rows = Array.from({length: 1000}, (_, i) => ({ ...row, id: "item-" + i }));
  const [summary, charges] = report({ ...plan, rows });
  assert.equal(value(summary, "B6"), "2470");
  assert.equal(value(charges, "Q1005"), "item-999");
  assert.match(charges, /autoFilter ref="B5:R1005"/);
  assert.match(charges, /Allowance review/);
  assert.equal((charges.match(/Check for duplicate allowance/g)||[]).length,1000);
});
