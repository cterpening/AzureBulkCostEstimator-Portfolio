const test = require("node:test");
const assert = require("node:assert/strict");
const { crc32 } = require("node:zlib");
const { build } = require("./docs/plan-workbook.js");

const row = {
  id: "worker", name: "Batch", service: "Compute", sku: "001", region: "Test",
  unit: "hour", quantity: 2, usage: 10.5, included: 1, source: "manual", rate: 0.123456
};
const plan = { name: "Test plan", budget: 10, rows: [row] };

// Read the ZIP directory independently of the writer, including offsets,
// checksums (Node 22+) and byte lengths for non-ASCII data.
function report(project, baseline) {
  const bytes = build(project, baseline);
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
  const cell = xml.match(new RegExp(`<c r="${ref}" [^>]*>(.*?)</c>`));
  assert.ok(cell, ref);
  return cell[1].replace(/<[^>]*>/g, "");
}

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
  assert.match(charges, /autoFilter ref="B5:Q1005"/);
});
