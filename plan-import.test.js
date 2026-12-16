"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const { csv, guess, convert, fields, roughList, resolveMatch } = require("./docs/plan-import.js");
const files = require("./docs/plan-files.js");
const model = require("./docs/plan-model.js");
const catalog = require("./docs/plan-services.js");

function read(text, options) {
  const [header, ...rows] = csv(text);
  return convert(rows, guess(header.cells), options);
}

test("imports the public CSV template with its units, allowances and sample provenance", () => {
  const text = files.template();
  const { rows, issues } = read(text);
  assert.deepEqual(issues, []);
  const expected = files.parseCSV(text).map((row, i) => ({ ...row, id: "row-" + (i + 2) }));
  assert.deepEqual(rows, expected);
  assert.equal(model.calculate({ name: "Samples", budget: null, rows }).samples, 3);
});

test("standalone browser scripts and CommonJS expose the same mapping API", () => {
  const context = vm.createContext({ TextEncoder });
  for (const file of ["plan-model", "plan-regions", "catalog-compute", "catalog-data", "catalog-network", "catalog-apps", "plan-services",
    "plan-import", "retail-extras", "charges-apps", "charges-data", "charges-network", "plan-components", "plan-review"]) {
    vm.runInContext(fs.readFileSync(require.resolve("./docs/" + file + ".js"), "utf8"), context);
  }
  const api = context.PlanImport;
  assert.deepEqual(Object.keys(api).sort(), ["convert", "csv", "evidenceField", "fields", "guess", "isReport", "priceColumns", "resolveMatch", "roughList", "visitCsv", "workspaceChoices"]);
  const [header, ...records] = api.csv(files.template());
  const imported = api.convert(records, api.guess(header.cells));
  assert.equal(JSON.stringify(imported), JSON.stringify(read(files.template())));
  const [head,...data] = api.csv("Service,Count,Usage,Rate,CurrencyCode\nCosmos DB,1,730,.01,EUR");
  const result = api.convert(data, api.guess(head.cells));
  assert.equal(result.rows[0].quantity,null);
  assert.equal(result.rows[0].rate,null);
  assert.deepEqual(guess(Object.values(fields)), Object.fromEntries(Object.keys(fields).map((key, i) => [key, i])));
});

test("comma files preserve quotes, trailing cells and physical numbers across line endings", () => {
  assert.deepEqual(csv('\uFEFF\r\nName,Notes,Qty\r\n\n"A ""quoted"", B","line\r\nbreak",2\r\nC,,\rD,x,4'), [
    { number: 2, cells: ["Name", "Notes", "Qty"] },
    { number: 4, cells: ['A "quoted", B', "line\r\nbreak", "2"] },
    { number: 6, cells: ["C", "", ""] },
    { number: 7, cells: ["D", "x", "4"] }
  ]);
  assert.deepEqual(csv(""), []);
  assert.deepEqual(csv(" \r\n\t\n ,,\r\n"), []);
  assert.deepEqual(csv("Name\nsolo\n"), [
    { number: 1, cells: ["Name"] }, { number: 2, cells: ["solo"] }
  ]);
});

test("quoted separators never control detection of tab and semicolon files", () => {
  for (const sep of ["\t", ";"]) {
    const text = ['"Comment, with, commas"', "Name", "Quantity"].join(sep) + "\r\n" +
      ['"text' + sep + 'here"', "worker", "03"].join(sep);
    const result = read(text);
    assert.equal(result.rows[0].quantity, 3);
    assert.equal(result.rows[0].name, "worker");
  }
  assert.equal(read("\t\t\t\nName,Quantity\nworker,1").rows[0].id, "row-3");
});

test("malformed quotes, null bytes, excess rows, excess columns and UTF-8 size are rejected", () => {
  for (const line of ['"unterminated', 'a"b,c', '"a"b,c']) {
    assert.throws(() => csv("Name,Qty\n\n" + line), /Row 3.*quoting/);
  }
  assert.throws(() => csv(null), /CSV text/);
  assert.throws(() => csv("a\0b"), /UTF-8/);
  assert.equal(csv("x\n".repeat(10_050)).length, 10_050);
  assert.throws(() => csv("x\n".repeat(10_051)), /10050/);
  assert.equal(csv("x,".repeat(149) + "x")[0].cells.length, 150);
  assert.throws(() => csv("x,".repeat(150) + "x"), /150/);
  assert.throws(() => csv("é".repeat(8 * 1024 * 1024 + 1)), /16 MiB/);
});

test("header matching favors explicit ARM dimensions and ignores totals", () => {
  const names = ["Resource", "Resource_Name", "Type", "Location", "Region", "armRegionName", "Size",
    "skuName", "armSkuName", "Qty", "Billing Unit", "Monthly Hours", "Included", "price", "RateUSD", "source"];
  assert.deepEqual(guess(names), {
    name: 1, service: 2, region: 5, sku: 8, quantity: 9, unit: 10, usage: 11, usageBasis: -1, included: 12, rate: 14, source: 15, meterId: -1, scope: -1, bands: -1, quoteRef:-1, quoteUntil:-1, manualAt:-1
  });
  const unrelated = guess(["Resource Group", "Total", "MonthlyUSD", "Cost", "Currency", "Capacity", "SKU", "sku"]);
  assert.ok(Object.values(unrelated).every(index => index === -1));
  assert.equal(guess(["ServiceId"]).service, 0);
  assert.equal(guess(["Resource type"]).service, 0);
  assert.equal(guess(["COUNT"]).quantity, 0);
  for (const column of ["Tax rate","Net price","Per hour","Per unit"]) {
    assert.equal(guess([column]).rate,-1,column);
  }
});

test("the workbook Charges tab maps inputs without reusing derived totals", () => {
  const labels = ["Charge", "Service", "Region", "SKU", "Rate source", "Monthly USD", "Annual USD",
    "Unit", "Quantity", "Usage each", "Gross units", "Included units", "Billed units", "USD per unit",
    "Status", "Charge ID"];
  assert.deepEqual(guess(labels), {
    name: 0, service: 1, region: 2, sku: 3, source: 4, unit: 7, quantity: 8, usage: 9, usageBasis: -1, included: 11, rate: 13, meterId: -1, scope: -1, bands: -1, quoteRef:-1, quoteUntil:-1, manualAt:-1
  });
});

test("ambiguous usage needs a choice before pricing, including legacy CSV and late inventory rows", () => {
  const cost = rows => model.calculate({name:"Fictional",budget:null,rows}).total;
  for (const heading of ["Usage","Hours","Monthly usage","Hours per month","usageQuantity","MonthlyHours"]) {
    const text = "Service,Qty," + heading + ",Price\nVM,4,176,0.25";
    const uncertain = read(text);
    assert.deepEqual(uncertain.usageReview,
      {count:1, number:2, quantity:4, usage:176, unit:"hour", required:true},heading);
    assert.equal(uncertain.rows[0].usage,null);
    assert.equal(cost(uncertain.rows),null);
    const each = read(text,{usageBasis:"each"});
    assert.equal(each.usageReview.required,false);
    assert.equal(each.rows[0].usage,176);
    assert.equal(each.rows[0].usageBasis,undefined);
    assert.equal(cost(each.rows),17600);
    const combined = read(text.replace("176","704"),{usageBasis:"combined"});
    assert.equal(combined.rows[0].quantity,4);
    assert.equal(combined.rows[0].usage,704);
    assert.equal(combined.rows[0].usageBasis,"combined");
    assert.equal(cost(combined.rows),17600);
  }
  const legacy = read("Name,Service,Region,SKU,Unit,Quantity,Usage,Included,RateUSD,Source\nApp,VM,eastus,Demo,hour,4,176,0,.25,sample");
  assert.ok(legacy.usageReview.required);
  const many = read("Service,Qty,Usage\n" + "VM,1,100\n".repeat(9999) + "VM,4,704");
  assert.equal(many.usageReview.number,10001);
  assert.equal(many.rows.at(-1).usage,null);
  assert.equal(read("Service,Qty,Usage\nVM,1,100\nVM,4,").usageReview,undefined);
  assert.equal(read("Service,Qty,Usage\nVM,4,0").usageReview.required,true);
  for (const text of ["Service,Qty,Usage\nVM,,704", "Service,Count,Hours\nApp Service,1,704"]) {
    const missing = read(text);
    assert.equal(missing.usageReview.required,true);
    assert.equal(missing.usageReview.quantity,null);
    const confirmed = read(text,{usageBasis:"combined"}).rows[0];
    assert.equal(confirmed.usage,704);
    assert.equal(confirmed.usageBasis,"combined");
    assert.equal(confirmed.quantity,null);
  }
});

test("explicit readings preserve entered quantity, apply allowances once and override fallback choices", () => {
  for (const [heading,basis] of [
    ["Usage each","each"], ["Usage per resource","each"], ["Hours per instance","each"],
    ["Total usage","combined"], ["Combined usage","combined"], ["Total monthly hours","combined"]
  ]) {
    const text = "Service,Quantity," + heading + ",Included,Price\nVM,4," + (basis==="each"?176:704) + ",4,0.25";
    const result = read(text,{usageBasis:basis==="each"?"combined":"each"});
    assert.equal(result.usageReview,undefined,heading);
    assert.equal(result.rows[0].quantity,4);
    assert.equal(result.rows[0].usageBasis || "each",basis);
    assert.equal(model.calculate({name:"Fictional",budget:null,rows:result.rows}).total,17500);
  }
  const mismatch = read("Service,Qty,Total hours,Price\nBlob Storage,4,704,0.25");
  assert.equal(mismatch.rows[0].usage,null);
  assert.equal(mismatch.issues[0].field,"usage");
});

test("a mixed usage basis column overrides the choice for unmarked readings only", () => {
  const text = "Service,Qty,Monthly usage,Usage basis,Price\nVM,4,176,Each,0.25\nVM,4,704, COMBINED ,0.25\nVM,4,704,,0.25";
  const preview = read(text);
  assert.equal(preview.usageReview.count,1);
  assert.equal(preview.usageReview.number,4);
  assert.deepEqual(preview.rows.map(r=>r.usage),[176,704,null]);
  const {rows} = read(text,{usageBasis:"combined"});
  assert.deepEqual(rows.map(r=>r.usageBasis),[undefined,"combined","combined"]);
  const summary = model.calculate({name:"Fictional",budget:null,rows});
  assert.deepEqual(summary.rows.map(r=>r.gross),[704,704,704]);
  assert.equal(summary.total,52800);
  assert.throws(()=>read(text.replace("Each","average")),/Row 2.*each or combined/);
  assert.throws(()=>read(text.replace("Monthly usage","Usage each")),/Row 3.*conflicts/);
  assert.throws(()=>read(text.replace("Monthly usage","Total usage")),/Row 2.*conflicts/);
  assert.throws(()=>read(text,{usageBasis:"total"}),/each or combined/);
});

test("ARM imports preserve SKU and region but do not apply hours to accounts or transactions", () => {
  const { rows, issues } = read([
    "Resource,Resource Type,Location,Size,Monthly hours,Price",
    "worker,Microsoft.Compute/virtualMachines,eastus,Standard_D2s_v5,730,.125",
    "photos,microsoft.storage/storageaccounts,westus,Hot LRS,120,0.02",
    "db,Microsoft.Sql/servers/databases,East US,GP,1,0.04",
    "vault,Microsoft.KeyVault/vaults,northeurope,Premium,3,0",
    "cluster,AKS,westus2,Standard,5,1"
  ].join("\n"), { onePerRow: true });
  assert.deepEqual(issues.map(i => [i.number,i.field]), [[3,"unit"],[3,"usage"],[5,"usage"]]);
  assert.deepEqual(rows.map(row => row.service), ["Virtual Machines", "microsoft.storage/storageaccounts", "SQL Database", "Key Vault", "Kubernetes Service"]);
  assert.deepEqual(rows.map(row => row.unit), ["hour","","database-hour","10K operations","cluster-hour"]);
  assert.deepEqual(rows.map(row => row.usage), [730,null,1,null,5]);
  assert.deepEqual(rows.map(row => row.rate), [0.125,null,0.04,null,1]);
  assert.deepEqual(rows[0], {
    id: "row-2", name: "worker", service: "Virtual Machines", region: "eastus", sku: "Standard_D2s_v5",
    unit: "hour", quantity: 1, usage: 730, included: 0, rate: 0.125, source: "manual"
  });
  assert.equal(rows[2].region, "eastus");
  assert.equal(rows[1].previousRate.rate, 0.02);
  assert.equal(rows[3].previousRate.rate, 0);
  assert.equal(model.calculate({name:"Review", budget:null, rows}).total,null);
});

test("public service names normalize without replacing unknown resources or explicit units", () => {
  const serviceNames = Object.keys(catalog.services);
  const result = read(["ServiceId", ...serviceNames.map(name => name.replaceAll(" ", "").toLowerCase())].join("\n"));
  assert.deepEqual(result.rows.map(row => row.service), serviceNames);
  const { rows } = read("Type,Unit\n VMs , machine-month \nExample.Cloud/resources,\n__proto__,\nconstructor,");
  assert.equal(rows[0].service, "Virtual Machines");
  assert.equal(rows[0].unit, "machine-month");
  assert.equal(rows[1].service, "Example.Cloud/resources");
  assert.deepEqual(rows.slice(1).map(row => row.unit), ["", "", ""]);
});

test("manual quotes for unknown meters need a unit even for zero prices", () => {
  const {rows,issues} = read([
    "Service,Quantity,Usage each,Rate,Unit",
    "Unlisted meter,2,100,0.25,",
    "Microsoft.Web/sites,1,12,0,",
    "Custom meter,1,10,0.01,",
    "New service,2,100,0.25,1K operations",
    "Storage Accounts,2,100,0.25,GiB-month"
  ].join("\n"));
  assert.deepEqual(issues.map(i=>[i.number,i.field]),[[2,"unit"],[3,"unit"],[4,"unit"]]);
  for (const row of rows.slice(0,3)) {
    assert.equal(row.rate,null);
    assert.equal(row.unit,"");
    assert.equal(row.source,"missing");
    assert.equal(row.previousRate.reason,"imported");
  }
  assert.deepEqual(rows.slice(0,3).map(r=>r.previousRate.rate),[0.25,0,0.01]);
  assert.equal(rows[4].service,"Storage Accounts");
  assert.equal(rows[4].unit,"GiB-month");
  assert.equal(model.calculate({name:"Quoted units",budget:null,rows}).known,10000);
});

test("resource counts cannot stand in for provisioned capacity without confirmation", () => {
  const {rows,issues} = read([
    "Service,Quantity,Unit,Monthly hours each,Price",
    "Microsoft.DocumentDB/databaseAccounts,3,,730,0.01",
    "2nd Party,1,hour,10,0.1",
    "Azure AI Search,2,,100,0.125",
    "Cosmos DB,8,100 RU/s-hour,730,0.01"
  ].join("\n"));
  assert.deepEqual(rows.map(r=>r.quantity),[null,1,null,8]);
  assert.deepEqual(rows.map(r=>r.usage),[730,10,100,730]);
  assert.deepEqual(issues.map(i=>[i.number,i.field]),[[2,"quantity"],[4,"quantity"]]);
  assert.match(issues[0].message,/count 3.*100 RU/);
  assert.match(issues[1].message,/replica/i);
  const counted=read("Service,Resource count,Unit\nApp Service,7,Instance-hour");
  assert.equal(counted.rows[0].quantity,null);
  assert.equal(counted.rows[0].unit,"Instance-hour");
  const implied=read("Service,Unit\nLoad Balancer,rule-hour",{onePerRow:true});
  assert.equal(implied.rows[0].quantity,null);
  const total=model.calculate({name:"Reviewed",budget:null,rows});
  assert.equal(total.known,5940);
  assert.equal(total.total,null);
});

test("resource counts need review on alternate starting units in both paste and mapped imports", () => {
  const sheet=require("./docs/plan-sheet.js");
  const retail=require("./docs/plan-retail.js");
  const review=require("./docs/plan-review.js");
  const checked=new Set();
  for (const service of Object.keys(globalThis.PlanCountChecks)) {
    for (const unit of new Set(retail.options(service).map(r=>r.unit))) {
      const guide=review.alternative({service,unit});
      if (!guide) continue;
      checked.add(service);
      const pasted=sheet.resolve(sheet.prepare("2 "+service+" | Global | | "+unit),0);
      assert.equal(pasted.row.quantity,null,service);
      assert.ok(pasted.check.includes(guide.quantity.toLowerCase()),service);
      for (const label of [unit,unit.toUpperCase()]) {
        const mapped=read("Service,Resource count,Billing unit,Usage each,USD per unit\n"+service+",2,"+label+",30,0.4");
        assert.equal(mapped.rows[0].quantity,null,service);
        assert.equal(mapped.rows[0].unit,label);
        assert.equal(model.calculate({name:"Check",budget:null,rows:mapped.rows}).total,null);
        assert.equal(mapped.issues[0].message,"Review source count 2. "+pasted.check);
      }
      const implied=read("Service,Billing unit\n"+service+","+unit,{onePerRow:true});
      assert.equal(implied.rows[0].quantity,null);
      for (const heading of ["Quantity","Qty"]) {
        const explicit=read("Service,"+heading+",Unit\n"+service+",2,"+unit);
        assert.equal(explicit.rows[0].quantity,2);
        assert.deepEqual(explicit.issues,[]);
      }
    }
  }
  for (const service of ["Azure Local","IoT Central","Virtual Network Manager","NetApp Files"]) assert.ok(checked.has(service));
  const extra=read("Service,Count,Unit\nIoT Central,3,1K excess messages");
  assert.equal(extra.rows[0].quantity,3);
});

test("header evidence follows manual column mapping and explicit units survive review", () => {
  const header=["Service","Hours per month","Unit","HourlyRate"];
  const input=[{number:7,cells:["Storage Account","730","GB-month","1"]},
    {number:8,cells:["VM","730","hour","0.25"]}];
  const {rows,issues}=convert(input,{service:0,usage:1,unit:2,rate:3},{header,onePerRow:true});
  assert.deepEqual(issues.map(i=>[i.number,i.field]),[[7,"usage"],[7,"rate"]]);
  assert.equal(rows[0].unit,"GB-month");
  assert.equal(rows[0].usage,null);
  assert.equal(rows[0].previousRate.rate,1);
  assert.equal(rows[1].rate,0.25);
  assert.equal(rows[1].usage,730);
});

test("explicit non-USD, blank or conflicting currency evidence cannot become USD history", () => {
  const {rows,issues}=read([
    "Service,Qty,Hours,Unit price,Currency,CurrencyCode",
    "VM,1,10,1.5,usd,USD",
    "VM,2,20,0,EUR,USD",
    "VM,2,20,5,,",
    "VM,2,20,5,USD,GBP"
  ].join("\n"));
  assert.deepEqual(rows.map(r=>r.rate),[1.5,null,null,null]);
  assert.ok(rows.slice(1).every(r=>r.source==="missing" && !r.previousRate));
  assert.deepEqual(issues.map(i=>[i.number,i.field]),[[3,"rate"],[4,"rate"],[5,"rate"]]);
  assert.ok(issues.every(i=>i.message.includes("USD")));
  for (const column of ["Price (CAD)","EUR Rate","Unit Price €","Hourly Rate GBP","GBP per unit",
    "Rate in AUD","CAD/hour","CA$ per hour"]) {
    const result=read("Service,Usage,Qty,"+column+"\nVM,5,1,4");
    assert.equal(result.rows[0].rate,null,column);
    assert.equal(result.issues[0].field,"rate",column);
  }
  const hourly = read("Service,Usage,Qty,USD/hour\nVM,5,1,4\nBlob Storage,1,1,4");
  assert.equal(hourly.rows[0].rate,4);
  assert.equal(hourly.rows[1].rate,null);
  assert.equal(hourly.rows[1].previousRate.rate,4);
  const manual=convert([{number:44,cells:["VM","1","EUR"]}],{service:0,rate:1},
    {header:["Service","Chosen Quote","Billing Currency Code"]});
  assert.equal(manual.rows[0].rate,null);
  assert.equal(manual.issues[0].number,44);
});

test("defaults only apply to unmapped quantity, missing labels, unit and allowance", () => {
  const options = { service: "Virtual Machines", onePerRow: true };
  const { rows, issues } = read("Location\n\neastus\n", options);
  assert.deepEqual(rows, [{
    id: "row-3", name: "Virtual Machines 3", service: "Virtual Machines", region: "eastus", sku: "",
    unit: "hour", quantity: 1, usage: null, included: 0, rate: null, source: "missing"
  }]);
  assert.deepEqual(issues, []);
  assert.equal(read("Name\nVM1", { onePerRow: false }).rows[0].quantity, null);
  assert.equal(read("Name\nVM1").rows[0].quantity, null);
  const explicit = read("Name,Quantity,Usage each,Price,Included\nVM1,,,,\nVM2,2,0,0,\nVM3", options);
  assert.deepEqual(explicit.rows.map(row => [row.quantity, row.usage, row.rate, row.included]), [
    [null, null, null, 0], [2, 0, 0, 0], [null, null, null, 0]
  ]);
  assert.deepEqual(explicit.issues, []);
  assert.equal(model.calculate({ name: "Mapped", budget: null, rows: explicit.rows }).missing, 2);
});

test("worksheet records keep physical IDs and normalize explicit price provenance", () => {
  const records = [
    { number: 14, cells: ["first", "2", "LOOKUP"] },
    { number: 87, cells: ["second", "", "manual"] },
    { number: 95, cells: ["third", "0.01", " Sample "] }
  ];
  const { rows } = convert(records, { name: 0, rate: 1, source: 2 }, { onePerRow: true, service: "Virtual Machines" });
  assert.deepEqual(rows[0].previousRate, {rate:2,source:"lookup",reason:"imported"});
  assert.deepEqual(rows.map(row => [row.id, row.source, row.quantity]), [
    ["row-14", "missing", 1], ["row-87", "missing", 1], ["row-95", "sample", 1]
  ]);
});

test("malformed numbers, worksheet errors and formulas are visible and cannot produce totals", () => {
  const { rows, issues } = read([
    "Name,Qty,Usage,Price", "", "bad,=formula,#ERROR,=formula",
    "bounds,0,1000000001,1000001", "syntax,1.5,0.0000001,1e-3",
    'symbols,-1,"1,000",$2'
  ].join("\n"), { onePerRow: true });
  assert.equal(issues.length, 12);
  for (const [i, row] of rows.entries()) {
    assert.deepEqual([row.quantity, row.usage, row.rate, row.source], [null, null, null, "missing"]);
    assert.deepEqual(issues.filter(issue => issue.number === i + 3).map(issue => issue.field), ["quantity", "usage", "rate"]);
  }
  assert.ok(issues.every(issue => issue.message.length && !issue.message.includes("=formula")));
  const result = model.calculate({ name: "Drafts", budget: 5, rows });
  assert.equal(result.missing, 4);
  assert.equal(result.total, null);
});

test("unrecoverable label, allowance and price source errors identify the physical row and field", () => {
  const invalid = [
    ["Name", "=formula", /Row 4.*name/], ["Type", "-VM", /Row 4.*Service/],
    ["SKU", "  ＋unsafe", /Row 4.*SKU/], ["Region", "@SUM", /Row 4.*Region/],
    ["Unit", '"h\nour"', /Row 4.*Unit/], ["Included", "=formula", /Row 4.*Included units/],
    ["Included", "-1", /Row 4.*Included units/], ["Included", "0.0000001", /Row 4.*Included units/],
    ["Source", "unknown", /Row 4.*Rate source/], ["Source", "missing", /Row 4.*Rate source/],
    ["Name", "#ERROR", /Row 4.*Resource name/], ["SKU", "#ERROR", /Row 4.*SKU/]
  ];
  for (const [field, value, error] of invalid) {
    assert.throws(() => read(field + ",Price\n\n\n" + value + ",2"), error);
  }
});

test("duplicate or out-of-range source assignments and row identifiers are rejected", () => {
  const record = { number: 8, cells: ["some data"] };
  assert.throws(() => convert([record], { sku: 0, region: 0 }), /Duplicate column/);
  for (const mapping of [{ region: -2 }, { sku: 150 }, { sku: "1" }, { unknown: 1 }]) {
    assert.throws(() => convert([record], mapping), /column mapping/);
  }
  assert.throws(() => convert([record, record], { name: 0 }), /unique/);
  assert.throws(() => convert([{ ...record, number: 0 }], {}), /positive/);
  assert.throws(() => convert([{ ...record, cells: Array(151) }], {}), /150 cells/);
});

test("data conversion accepts 1 through 10000 rows after header selection", () => {
  const records = csv("Name\n" + "Job\n".repeat(10_001)).slice(1);
  assert.throws(() => convert([], { name: 0 }), /10000/);
  assert.throws(() => convert(records, { name: 0 }), /10000/);
  const { rows, issues } = convert(records.slice(0, 10_000), { name: 0 });
  assert.equal(rows.length, 10_000);
  assert.equal(rows.at(-1).id, "row-10001");
  assert.equal(issues.length, 0);
});

test("a rough list becomes editable drafts with unknown quantities preserved", () => {
  const {rows, issues} = roughList("4 VMs\n\n- 4 x managed disks\nSQL Databases\nBlob Storage");
  assert.deepEqual(issues, []);
  assert.deepEqual(rows.map(r => [r.service,r.quantity]), [
    ["Virtual Machines",4],["Managed Disks",4],["SQL Database",null],["Blob Storage",null]
  ]);
  assert.ok(rows.every(row => row.rate === null && row.usage === null));
  assert.equal(rows[1].id, "row-3");
  assert.throws(() => roughList("name,service,quantity"), /spreadsheet/);
  assert.throws(() => roughList("2 =bad"), /formula/);
});

test("rough list preview keeps both VM lines and asks for clarification only on SQL", () => {
  const lines = ["4 VMs", "4 managed disks", "SQL", "Blob Storage", "1 VM"];
  const { rows, issues, matches } = roughList(lines.join("\n"));
  assert.deepEqual(issues, []);
  assert.deepEqual(matches, lines.map((original, i) => ({ number: i + 1, original, unresolved: i === 2 })));
  assert.deepEqual(rows.map(r => [r.id, r.service, r.quantity, r.unit]), [
    ["row-1", "Virtual Machines", 4, "hour"],
    ["row-2", "Managed Disks", 4, "disk-month"],
    ["row-3", "SQL", null, "unit"],
    ["row-4", "Blob Storage", null, "GB-month"],
    ["row-5", "Virtual Machines", 1, "hour"]
  ]);
  const sql = Object.freeze(rows[2]);
  const database = resolveMatch(sql, "SQL Database");
  assert.deepEqual(database, { ...sql, service: "SQL Database", unit: "database-hour" });
  assert.deepEqual(resolveMatch(sql, "Custom meter"), { ...sql, name: "SQL 3", service: "Custom meter" });
  assert.ok([...rows, database].every(row => row.usage === null && row.rate === null && row.source === "missing"));
});

test("rough list matches retain physical lines and recognize only catalog names or aliases", () => {
  const text = "sql_db\r\n\nAzure SQL Database\rAKS\nCustom meter\nVM\n  • 2 × Other service  \nSQL\nconstructor";
  const { rows, matches } = roughList(text);
  assert.deepEqual(matches.filter(m => m.unresolved), [
    { number: 7, original: "  • 2 × Other service  ", unresolved: true },
    { number: 8, original: "SQL", unresolved: true },
    { number: 9, original: "constructor", unresolved: true }
  ]);
  const other = rows[5];
  assert.deepEqual(resolveMatch(other, "Custom meter"), {
    ...other, id: "row-7", name: "Other service 7", service: "Custom meter", quantity: 2, unit: "unit"
  });
  for (const invalid of ["", "SQL", "constructor", "__proto__", null]) {
    assert.throws(() => resolveMatch(other, invalid), /Choose a listed service/);
  }
});

test("long labels and alphanumeric product names keep their neighbors and never infer a count", () => {
  const long = "Example group " + "A".repeat(100);
  const labels = ["4 VMs", long, "1ES Example", "Workspace", "1 VM"];
  const { rows, matches } = roughList(labels.join("\n"));
  assert.deepEqual(matches.map(m => m.original), labels);
  assert.deepEqual(matches.map(m => m.unresolved), [false, true, true, true, false]);
  assert.deepEqual(rows.map(r => r.quantity), [4, null, null, null, 1]);
  assert.equal(rows[1].name, long);
  assert.equal(rows[2].service, "1ES Example");
  assert.equal(resolveMatch(rows[1], "Custom meter").name, long);
  for (const service of require("./docs/plan-import.js").workspaceChoices) {
    const workspace = resolveMatch(rows[3], service);
    assert.equal(workspace.service, service);
    assert.equal(workspace.rate, null);
    assert.equal(workspace.unit, "unit");
    assert.throws(() => resolveMatch(rows[2], service), /Choose a listed/);
  }
  assert.throws(() => roughList("2 =" + long), /formula/);
  assert.throws(() => roughList("2.5 VMs"), /optional count/);
  assert.throws(() => roughList("c".repeat(129)), /128/);
});

test("rough list keeps count errors separate from unresolved services through the 10000th row", () => {
  const text = "VM\n".repeat(9998) + "0 VMs\n1000001 SQL";
  const { rows, matches, issues } = roughList(text);
  assert.equal(rows.length, 10_000);
  assert.equal(matches.length, 10_000);
  assert.deepEqual(matches.filter(m => m.unresolved), [
    { number: 10_000, original: "1000001 SQL", unresolved: true }
  ]);
  assert.deepEqual(issues.map(i => [i.number, i.field]), [[9999, "quantity"], [10_000, "quantity"]]);
  assert.equal(resolveMatch(rows.at(-1), "SQL Database").quantity, null);
  assert.throws(() => roughList(text + "\nVM"), /10000/);
});
