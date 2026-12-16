"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const workbook = require("./docs/plan-workbook.js");
const files = require("./docs/plan-files.js");
const review = require("./docs/plan-review.js");
const {services} = require("./docs/plan-services.js");
const {guides} = require("./docs/plan-guide.js");

// Fictional charges. Linking the existing disk line must not add a second fee.
const vm = {id:"vm-01", name:"Web tier", service:"Virtual Machines", region:"eastus", sku:"Example",
  unit:"hour", quantity:4, usage:176, included:0, source:"manual", rate:0.25};
const disk = {...vm, id:"000012", name:"OS disks", service:"Managed Disks", unit:"disk-month", usage:1, rate:2};
const reason = "Image includes license & support <f>2</f> _x0041_";
const rows = review.apply([vm,disk], [
  {id:vm.id, label:"Managed disks", link:disk.id},
  {id:vm.id, label:"Software licensing", reason}
]);
const plan = rows => ({name:"Synthetic estimate", budget:200, rows});

// The XLSX writer uses ZIP store mode. Inspect worksheet XML by tab name.
function sheets(bytes) {
  const xml = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("utf8");
  const tabs = [...xml.matchAll(/<sheet name="([^"]+)" sheetId="/g)].map(m=>m[1]);
  const parts = xml.match(/<worksheet\b[\s\S]*?<\/worksheet>/g);
  assert.equal(parts.length, tabs.length);
  return Object.fromEntries(tabs.map((name,i)=>[name,parts[i]]));
}

function row(xml, number) {
  const start = xml.indexOf('<row r="' + number + '"');
  assert.ok(start >= 0, "Missing row " + number);
  const cells = xml.slice(start, xml.indexOf("</row>",start));
  return Array.from(cells.matchAll(/<c [^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g), m =>
    m[1]?.replace(/<[^>]*>/g,"").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&amp;","&")
      .replace(/_x005F_(?=x[0-9a-f]{4}_)/gi,"_") ?? null);
}

function checks(xml) {
  const names = row(xml,5);
  return [...xml.matchAll(/<row r="(\d+)"/g)].filter(m=>Number(m[1])>=6).map(m=>{
    const cells = row(xml,m[1]);
    return Object.fromEntries(names.map((k,i)=>[k,cells[i]]));
  });
}

test("entered amounts and related checks remain distinct when linked, excluded and pending charges coexist", () => {
  const book = sheets(workbook.build(plan(rows)));
  const summary = book.Summary, details = book["Related charges"];
  assert.match(summary,/Entered charges only.*Open checks/);
  assert.deepEqual(row(summary,6), ["184","2208","200","16"]);
  assert.deepEqual(row(summary,9), ["2","0","0","184"]);
  assert.deepEqual(row(summary,12), ["Review pending","5","1","1"]);
  assert.match(book.Charges,/autoFilter ref="B5:Q7"/);
  assert.match(details,/autoFilter ref="B5:K12"/);
  const items = checks(details);
  const linked = items.find(i=>i.State === "Linked");
  assert.equal(linked.Resource,vm.name);
  assert.equal(linked["Planner row ID"],vm.id);
  assert.equal(linked["Related charge"],"Managed disks");
  assert.equal(linked["Expected service"],disk.service);
  assert.equal(linked["Billing unit"],disk.unit);
  assert.equal(linked["Linked row ID"],disk.id);
  assert.equal(linked.Details,disk.name);
  assert.equal(items.find(i=>i.State === "Excluded")["Exclusion reason"],reason);
  assert.ok(items.filter(i=>i.State === "Open").every(i=>i.Details && i["When to include"]));
  assert.match(details,/&amp; support &lt;f&gt;2&lt;\/f&gt; _x005F_x0041_/);
  assert.doesNotMatch(details,/<f[ >]|<hyperlink/);
});

test("a linked draft leaves the price incomplete and a fully decided review does not supply missing prices", () => {
  const expanded = review.apply([vm],[{id:vm.id,label:"Managed disks",add:"new-disk"}]);
  const book = sheets(workbook.build(plan(expanded)));
  assert.equal(row(book.Summary,6)[0],"Incomplete");
  assert.deepEqual(row(book.Summary,9),["2","0","1","176"]);
  assert.ok(checks(book["Related charges"]).some(i=>i["Linked row ID"] === "new-disk"));
  const missing = {...vm,source:"missing",rate:null};
  const all = review.inspect([missing]).items.map(({label})=>({id:vm.id,label,reason:"Out of scope"}));
  const decided = sheets(workbook.build(plan(review.apply([missing],all))));
  assert.match(decided.Summary,/All checks decided/);
  assert.equal(row(decided.Summary,6)[0],"Incomplete");
  assert.ok(checks(decided["Related charges"]).every(i=>i.State === "Excluded"));
});

test("a removed target reopens its check without changing the baseline decision", () => {
  const book = sheets(workbook.build(plan([rows[0]]),plan(rows)));
  assert.deepEqual(row(book.Summary,6),["176","2112","200","24"]);
  assert.deepEqual(row(book.Summary,12),["184","-8","2208","-96"]);
  assert.deepEqual(row(book.Summary,15),["Current · Review pending","4","0","1"]);
  assert.deepEqual(row(book.Summary,16),["Baseline · Review pending","5","1","1"]);
  const references = checks(book["Related charges"]).filter(i=>i["Linked row ID"]===disk.id);
  assert.deepEqual(references.map(i=>[i.Plan,i.State]),[["Current","Open"],["Baseline","Linked"]]);
  assert.match(references[0].Details,/missing/i);
  assert.equal(references[1].Details,disk.name);
  const retired = sheets(workbook.build(plan([{...rows[0],service:"Custom meter",unit:"task"}])));
  const old = checks(retired["Related charges"]);
  assert.equal(old.length,2);
  assert.ok(old.every(i=>i.State==="Open" && /no longer/i.test(i.Details)));
  assert.equal(old.find(i=>i["Related charge"]==="Software licensing")["Exclusion reason"],reason);
});

test("editable inventories preserve decision JSON as literal text and explain where to edit it", () => {
  const inputs = files.inventory(plan(rows),true,true);
  const book = sheets(workbook.inventory(inputs,services,guides));
  const columns = row(book.Inventory,5);
  assert.deepEqual(columns,inputs.headers);
  assert.equal(columns.at(-1),"Related decisions");
  assert.deepEqual(JSON.parse(row(book.Inventory,6).at(-1)),rows[0].checks);
  assert.equal(row(book.Inventory,7).at(-1),null);
  assert.doesNotMatch(book.Inventory,/<f[ >]/);
  const help = row(book.Guidance,5+columns.length);
  assert.equal(help[0],"Related decisions");
  assert.match(help[1],/JSON.*unchanged.*planner/);
  assert.match(help[2],/reasons.*sharing/);
  assert.equal(book["Related charges"],undefined);
});

test("10,000 dated VM charges retain all checks within the 25 MiB workbook import limit", () => {
  const many = Array.from({length:10000},(_,i)=>({
    ...vm, id:"12345678-0000-0000-0000-" + String(i).padStart(12,"0"),
    name:"Web-"+i, sku:"Standard_D2s_v5", checkedAt:"2026-08-01T00:00:00.000Z"
  }));
  // The linked target later disappeared. The compact export must keep that
  // reference and the existing exclusion on the correct owner.
  many[0] = review.apply([many[0],disk],[
    {id:many[0].id,label:"Managed disks",link:disk.id},
    {id:many[0].id,label:"Software licensing",reason}
  ])[0];
  const bytes = workbook.build(plan(many));
  assert.ok(bytes.byteLength <= 25 * 1024 * 1024, bytes.byteLength);
  const book = sheets(bytes);
  const related = book["Related charges"];
  assert.deepEqual(row(book.Summary,12),["Review pending","49999","0","1"]);
  assert.match(related,/autoFilter ref="B5:H10005"/);
  const first = row(related,6), last = row(related,10005);
  assert.equal(first[1],many[0].id);
  assert.match(first[4],/Managed disks.*000012.*missing/);
  assert.ok(first[6].includes(reason));
  assert.equal(last[1],many.at(-1).id);
  assert.equal(last[3],"5");
  assert.equal(last[4].split("\n").length,5);
  for (const {label} of review.inspect([vm]).items) assert.ok(last[4].includes(label),label);
});
