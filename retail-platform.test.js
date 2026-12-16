"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const rules = require("./docs/retail-platform.js");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const parts = require("./docs/plan-components.js");
const {profiles} = require("./docs/plan-services.js");

function offer(service, sku) {
  const found = rules.filter(rule => rule.service === service && rule.sku === sku);
  assert.equal(found.length, 1, service + " / " + sku);
  return found[0];
}

test("platform requests are distinct even when daily and fixed windows share meters", () => {
  const browser = {};
  runInNewContext(readFileSync(require.resolve("./docs/retail-platform.js"), "utf8"), browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.RetailPlatform)), rules);
  assert.ok(Object.isFrozen(rules));
  const alternate = new Set(["Azure DevOps|user-day", "Test Plans|user-day", "Azure Pipelines|job-day",
    "Azure Pipelines|agent-minute", "Update Manager|server-month", "IoT Central|device-hour"]);
  const requests = new Set(), queries = new Set();
  for (const r of rules) {
    assert.ok(Object.isFrozen(r));
    assert.ok(retail.options(r.service).includes(r));
    const fields = ["service", "sku", "unit", "apiService", "product", "apiSku", "meter", "apiUnit"];
    if (r.global) fields.push("global");
    if (r.zone) fields.push("zone");
    if ((r.service==="IoT Central" && r.apiUnit==="1/Hour") || r.priceUnits || r.apiService==="GitHub" ||
        r.unit==="agent-minute" || r.product==="Azure Artifacts") fields.push("usageNote");
    if (r.priceUnits) fields.push("priceUnits");
    if (r.product==="Azure Artifacts") fields.push("thresholds","freeFirst","publishedGrant","allowanceScope");
    if (r.unit==="device-month") fields.push("multiplier","fullMonth");
    assert.deepEqual(Object.keys(r).sort(), fields.sort());
    assert.ok(r.sku.length <= 80 && r.unit.length <= 48);
    assert.ok(profiles[r.service].unit === r.unit || alternate.has(r.service + "|" + r.unit) ||
      parts[r.service]?.some(c => !c.service && c.unit === r.unit), r.service + " / " + r.unit);
    const region = r.global ? "Global" : r.zone || "eastus";
    const request = retail.request({...r,region});
    requests.add(JSON.stringify(request));
    const url=retail.url(request);
    if (r.priceUnits) {
      assert.equal(r.priceUnits,31);
      assert.ok(["user-day","job-day"].includes(r.unit));
      const month=offer(r.service,r.sku.replace(/ \(daily\)$/,""));
      assert.equal(month.unit,r.unit.replace("-day","-month"));
      assert.equal(url,retail.url(retail.request({...month,region})));
    } else if (r.fullMonth) {
      assert.equal(r.service,"IoT Central");
      assert.equal(r.unit,"device-month");
      assert.equal(r.multiplier,r.meter==="Standard Tier 2" ? 744 : 730);
      const [hourly]=rules.filter(other=>other.unit==="device-hour" && other.meter===r.meter);
      assert.equal(url,retail.url(retail.request({...hourly,region})));
    } else {
      assert.ok(!queries.has(url));
      queries.add(url);
    }
    assert.throws(() => retail.request({...r,region:region === "Global" ? "eastus" : "Global"}));
  }
  assert.equal(requests.size, rules.length);
  assert.equal(queries.size, rules.length-3-4);
});

// Quotes are synthetic. Keep exact external names independent from the
// generated selector so a changed SKU or unit cannot pass by construction.
function price(rule, [serviceName,productName,skuName,meterName,unitOfMeasure], usage, rate, i) {
  const region = rule.global ? "Global" : rule.zone || "eastus";
  const row = {id:"sample-"+i, name:rule.sku, service:rule.service, sku:rule.sku, unit:rule.unit,
    region, usage, quantity:1, included:0};
  const item = {serviceName, productName, skuName, meterName, unitOfMeasure, armRegionName:region,
    currencyCode:"USD", type:"Consumption", tierMinimumUnits:0, isPrimaryMeterRegion:true,
    meterId:"00000000-0000-4000-b000-" + String(i).padStart(12,"0"),
    effectiveStartDate:"2026-01-01T00:00:00Z", retailPrice:rate, unitPrice:rate};
  const read = (...Items) => retail.read(row, JSON.stringify({
    Items, Count:Items.length, NextPageLink:null, BillingCurrency:"USD",
    CustomerEntityType:"Retail", CustomerEntityId:"Default"
  }), Date.parse("2026-02-01T12:00:00Z"));
  assert.throws(() => read({...item, unitOfMeasure:"different"}));
  assert.throws(() => read({...item, meterName:"different"}));
  assert.throws(() => read(item, {...item, tierMinimumUnits:100}));
  return {...row, ...read(item)};
}
const bill = rows => model.calculate({name:"Fictional pricing", budget:null, rows});

test("DevOps prices net Basic seats separately from Test Plans and paid parallel jobs", () => {
  const devops = "Azure DevOps", pipelines = "Azure Pipelines";
  // Twelve assigned users, two Test Plans, one otherwise entitled.
  // Five free Basic seats leave four paid Basic and two Test Plans seats.
  const rows = [
    price(offer(devops,"Basic after entitlements and 5 free seats"),
      [devops,"Azure Repos and Boards (Basic)","Basic","Basic User","1/Month"], 12-2-1-5, 1.5, 1),
    price(offer("Test Plans","Basic + Test Plans after trial and entitlements"),
      [devops,"Azure Test Plans","Standard","Standard User","1/Month"], 2, 3.25, 2),
    price(offer(pipelines,"Microsoft-hosted paid parallel job after grants"),
      [devops,pipelines,"Microsoft-hosted CI/CD","Microsoft-hosted CI/CD Concurrent Job","1/Month"], 1, 4, 3),
    price(offer(pipelines,"Self-hosted paid parallel job after grants"),
      [devops,pipelines,"Self-hosted CI/CD","Self-hosted CI/CD Concurrent Job","1/Month"], 2, 2, 4)
  ];
  assert.equal(bill(rows).total, 2050);
  for (const service of [devops, "Test Plans", pipelines]) {
    assert.match(globalThis.PlanChargeGuides[service].scope, /divide.*31/i);
  }
  for (const size of ["Linux 8-core","Linux 16-core","Windows 8-core","Windows 16-core","macOS Standard","macOS XL"]) {
    const agent = price(offer(pipelines,"GitHub-hosted "+size),
      [devops,pipelines,size,size+" Job","1/Minute"], 47, 0.03, 5);
    assert.equal(agent.unit, "agent-minute");
    assert.equal(bill([agent]).total, 141);
  }
});

test("Arc policies, monthly updates and Chaos Studio preserve the distinct measurement bases", () => {
  const arc = "Azure Arc", updates = "Azure Update Manager", chaos = "Azure Chaos Studio";
  const policy = price(offer(arc,"Standalone guest configuration after benefits"),
    [arc,arc,"Server","Guest Configuration Policy/Server","1/Month"], 1, 1.25, 1);
  const update = price(offer("Update Manager","Arc after benefits (billable days divided by 31)"),
    [updates,updates,"Basic","Basic Server","1/Month"], 31/31, 2.5, 2);
  const actions = price(offer("Chaos Studio","Experiment actions"),
    [chaos,chaos,"Essential","Essential Action-Minute","1"], 5+7, 0.02, 3);
  assert.equal(update.unit, "server-month");
  assert.throws(() => retail.request({...update,unit:"server-day"}));
  assert.throws(() => retail.request({...policy,sku:"Essential Machine Management"}));
  assert.equal(bill([policy,update,actions]).total, 399);
});

test("IoT Hub unit-months, provisioning operations and registry meters stay independent", () => {
  const hub = "IoT Hub", registry = "Azure Device Registry", operations = "Azure IoT Operations";
  for (const family of ["Basic","Standard"]) {
    for (const level of [1,2,3]) {
      const tier = family[0]+level;
      const priced = price(offer(hub,family+" "+tier),[hub,hub,tier,tier+" Unit","1/Month"],1,3,1);
      assert.equal(priced.unit,"hub unit-month");
    }
  }
  const rows = [
    price(offer("IoT Hub Device Provisioning Service","S1 provisioning"),
      [hub,"IoT Hub Device Provisioning","S1","S1 Operations","1K"],2500/1000,0.4,2),
    price(offer("IoT Operations","Essentials after 30-day trial"),
      [operations,operations,"Essentials Azure IoT Operations","Essentials Azure IoT Operations Node","1/Hour"],0,0.9,3),
    price(offer("Device Registry","IoT Operations registered asset"),
      [registry,registry,"Asset","Asset","1 Hour"],120,0.1,4),
    price(offer("Device Registry","Registered device"),
      [registry,registry,"Device Device","Device Device","1 Hour"],15,0.3,5),
    price(offer("Device Registry","Certificate authority"),
      [registry,registry,"Certificate Authority Certificate Authority","Certificate Authority Certificate Authority CA","1 Hour"],10,0.5,6),
    price(offer("Device Registry","Certificate issuance and renewal"),
      [registry,registry,"Certificate Operation Certificate Operation","Certificate Operation Operations","1K"],50/1000,1,7)
  ];
  assert.equal(bill(rows).total,2255);
});

test("IoT Central checks hourly peaks and keeps pooled message excess in thousands", () => {
  const c = "IoT Central";
  for (const tier of [0,1,2]) {
    const sku = "Standard Tier "+tier;
    const billed = [1,5,2,3].reduce((sum, peak) => sum + Math.max(0,peak-2),0);
    const devices = price(offer(c,sku+" after two free devices per app"),
      [c,c,"Standard",sku,"1/Hour"],billed,0.05,1);
    assert.equal(devices.unit,"device-hour");
    assert.equal(bill([devices]).total,20);
    assert.throws(() => retail.request({...devices,unit:"device-month"}));
  }
  // Four full-month tier 0 devices, including the two free devices, pool
  // 1,600 messages. 2,100 billed message equivalents leave 500 excess.
  const overage = price(offer(c,"Tier 0 excess after pooled allowance"),
    [c,c,"Standard","Standard Overage Messages ST0","1K"],(2100-4*400)/1000,0.5,2);
  assert.equal(bill([overage]).total,25);
  assert.ok(!rules.some(r=>r.service===c && r.meter==="Standard Overage Messages"));
});
