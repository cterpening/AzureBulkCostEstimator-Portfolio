"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const csv = require("./docs/csv.js");

const header = "Name,Servers,Hours,DiskGB,OutboundGB";
const one = row => csv.parse(header + "\n" + row);

test("the frozen API and three-row template work in Node and a plain browser script", () => {
  assert.equal(globalThis.FleetCSV, csv);
  const browser = { TextEncoder };
  vm.runInNewContext(readFileSync(require.resolve("./docs/csv.js"), "utf8"), browser);
  for (const api of [csv, browser.FleetCSV]) {
    assert.ok(Object.isFrozen(api));
    assert.deepEqual(Object.keys(api).sort(), ["exportReport", "parse", "template"]);
    const rows = api.parse(api.template());
    assert.equal(rows.length, 3);
    assert.equal(new Set(rows.map(row => row.name)).size, 3);
  }
});

test("BOM, reordered headers, quoted commas, escaped quotes and inclusive limits", () => {
  const text = [
    '\uFEFF" outboundGB ",DISKgb, hours , servers, NAME ',
    '1000000000,100000,"744",10000," Web, ""North"" "',
    '0,0,0,1, Standby ',
    ""
  ].join("\r\n");
  assert.deepEqual(csv.parse(text), [
    { name: 'Web, "North"', servers: 10000, hours: 744, disk: 100000, data: 1000000000 },
    { name: "Standby", servers: 1, hours: 0, disk: 0, data: 0 }
  ]);
});

test("empty files, missing, extra or repeated headers, and wrong field counts fail", () => {
  assert.throws(() => csv.parse(null), TypeError);
  assert.throws(() => csv.parse(""), /empty/);
  assert.throws(() => csv.parse(header + "\r\n"), /workload/);
  assert.throws(() => csv.parse("Name,Servers,Hours,DiskGB, name "), /Duplicate/);
  assert.throws(() => csv.parse("Name,Servers,Hours,DiskGB"), /OutboundGB/);
  assert.throws(() => csv.parse(header + ",Extra\nWeb,1,2,3,4,5"), /columns/);
  for (const row of ["Web,1,2,3", "Web,1,2,3,4,", "Web,1,2,3,", "Web,1,2,3,4\n\n"]) {
    assert.throws(() => one(row), /Line/);
  }
});

test("reject malformed quoting, embedded newlines, and control characters", () => {
  for (const name of ['Web"', '"Web', '"Web"oops', 'a"b', '"a\nb"', '"a\rb"', "a\tb", "a\x00b", "a\x7fb", "a\u202eb"]) {
    assert.throws(() => one(name + ",1,2,3,4"), /Line 2/);
  }
});

test("workload names must be distinct, bounded and safe for spreadsheets", () => {
  assert.throws(() => one("Web,1,2,3,4\n web ,1,2,3,4"), /Line 3.*repeats/);
  for (const name of ["", " ", "a".repeat(81), "=1+1", " +123", "-1", "@test", '" =SUM(1,2)"', "＝1"]) {
    assert.throws(() => one(name + ",1,2,3,4"), /Line 2.*name/);
  }
  assert.equal(one("🖥".repeat(80) + ",1,2,3,4")[0].servers, 1);
});

test("each input requires a whole decimal number within its own range", () => {
  const labels = header.split(",");
  const limits = [null, 10000, 744, 100000, 1000000000];
  for (let i = 1; i < labels.length; i++) {
    for (const bad of ["", "  ", "-1", "+1", "1.5", "0x10", "1e2", "NaN", "Inf", "=1", '"1,000"', limits[i] + 1]) {
      const row = ["Web", 1, 1, 1, 1];
      row[i] = bad;
      assert.throws(() => one(row.join(",")), new RegExp("Line 2.*" + labels[i]));
    }
  }
  assert.throws(() => one("Web,0,0,0,0"), /Servers/);
});

test("enforce the workload count and UTF-8 byte limit including a BOM", () => {
  const rows = Array.from({ length: 500 }, (_, i) => `Job${i},1,0,0,0`).join("\n");
  assert.equal(one(rows + "\n").length, 500);
  assert.throws(() => one(rows + "\nJob500,1,0,0,0"), /500/);
  const start = "\uFEFF" + header + "\nCafé,1,2,3,4";
  const exact = start + " ".repeat(1024 * 1024 - Buffer.byteLength(start));
  assert.equal(csv.parse(exact)[0].name, "Café");
  assert.throws(() => csv.parse(exact + " "), /1 MB/);
});

const rates = { compute: 0.24, storage: 0.04, transfer: 0.06, included: 500 };
const result = {
  serverCount: 3, serverHours: 22, diskGB: 125, dataGB: 640, billedGB: 140,
  compute: 528, storage: 500, transfer: 840, total: 1868, annual: 22416,
  lines: [
    { name: 'Web, "North"', servers: 2, hours: 10, disk: 50, data: 420,
      billedGB: 0, compute: 480, storage: 400, transfer: 0, total: 880, annual: 10560 },
    { name: "Jobs", servers: 1, hours: 2, disk: 25, data: 220,
      billedGB: 140, compute: 48, storage: 100, transfer: 840, total: 988, annual: 11856 }
  ]
};

test("report keeps inputs, usage, shared allowance, rates and exact dollar totals", () => {
  const report = csv.exportReport(result, rates);
  const prices = "0.240000,0.040000,0.060000,500";
  assert.deepEqual(report.split("\r\n"), [
    "\uFEFF" + header + ",ServerHours,TotalDiskGB,USDPerServerHour,USDPerDiskGBMonth,USDPerBilledGB,FleetAllowanceGB,AllowanceUsedGB,BilledGB,ComputeUSD,StorageUSD,TransferUSD,MonthlyUSD,AnnualUSD,RateStatus,ComputeSource",
    `"Web, ""North""",2,10,50,420,20,100,${prices},420,0,4.80,4.00,0.00,8.80,105.60,Unchecked,`,
    `Jobs,1,2,25,220,2,25,${prices},80,140,0.48,1.00,8.40,9.88,118.56,Unchecked,`,
    `TOTAL,3,,,640,22,125,${prices},500,140,5.28,5.00,8.40,18.68,224.16,Unchecked,`,
    ""
  ]);
});

test("manually supplied report names cannot create extra rows or formulas", () => {
  for (const name of ["=1", " +1", "-1", "\t@A1", "\r\n=1", "＝1", '=SUM(1,2)', '="a",=1']) {
    const lines = [{ ...result.lines[0], name }];
    const report = csv.exportReport({ ...result, lines }, rates);
    assert.equal(report.split("\n").length, 4);
    assert.match(report.split("\r\n")[1], /^"?'[^\r\n]*,2,10,50,420,/);
  }
});
