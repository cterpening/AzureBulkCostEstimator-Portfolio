"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const rules = require("./docs/retail-network.js");
const { profiles } = require("./docs/plan-services.js");
const components = require("./docs/plan-components.js");
const model = require("./docs/plan-model.js");

const pairedProducts={"ExpressRoute Gateway":"DZH318Z0BXM7","Public IP":"DZH318Z0BNXN","Firewall":"DZH318Z0BZ06"};
const pick = (service, sku, unit) => rules.find(r =>
  r.service === service && r.sku === sku && r.unit === unit);

test("network and security identifiers are immutable offline metadata in both environments", () => {
  const context = {};
  vm.runInNewContext(readFileSync("docs/retail-network.js", "utf8"), context);
  assert.equal(JSON.stringify(context.RetailNetwork), JSON.stringify(rules));
  assert.ok(Object.isFrozen(rules));
  assert.equal(rules.length, 74);
  assert.equal(new Set(rules.map(r => r.service)).size, 17);
  const plannerKeys = new Set();
  const meterKeys = new Set();
  for (const r of rules) {
    assert.ok(Object.isFrozen(r));
    const { service, sku, unit, apiService, product, apiSku, meter, apiUnit } = r;
    const fields = { service, sku, unit, apiService, product, apiSku, meter, apiUnit };
    // No price, raw response, region, account or client-specific metadata.
    if (service==="VPN Gateway" && unit==="GB outbound inter-VNet") {
      assert.equal(r.productId,"DZH318Z0CNCK");
      assert.equal(r.allowedRegions.length,16);
      assert.ok(Object.isFrozen(r.allowedRegions) && Object.isFrozen(r.regions));
    } else if (service==="VPN Gateway") {
      assert.ok(r.regionalPair && r.productId==="DZH318Z0BNXL");
      assert.equal(r.sharedSku,unit==="gateway-hour"?undefined:"Basic");
      assert.equal(r.pairRegion,unit==="gateway-hour" && /[45]AZ$/.test(sku)?"eastus":undefined);
      assert.ok(Object.isFrozen(r.blockedRegions));
    } else if (pairedProducts[service]) {
      assert.deepEqual(r,{...fields,productId:pairedProducts[service],regionalPair:true,global:"also"});
    } else if (service==="Confidential Ledger") {
      assert.equal(r.productId,"DZH318Z0HC1C");
      assert.ok(Object.isFrozen(r.allowedRegions) && r.allowedRegions.length===18 && r.usageNote);
    } else if (service==="Load Balancer") {
      assert.deepEqual(r,{...fields,productId:"DZH318Z0BNXH",global:true,usageNote:r.usageNote});
      assert.ok(r.usageNote);
    } else if (service==="Entra Domain Services") {
      assert.equal(r.productId,"DZH318Z0BQFM");
      assert.ok(r.regionalPair && Object.isFrozen(r.blockedRegions));
      assert.ok(r.usageNote);
    } else if (service==="Key Vault" || service==="Managed HSM") {
      assert.equal(r.productId,service==="Key Vault"?"DZH318Z0BQG0":"DZH318Z0DHT9");
      assert.ok(Object.isFrozen(r.blockedRegions));
      assert.equal(r.global,undefined);
    } else assert.deepEqual(r, r.global ? { ...fields, global: r.global } : fields);
    assert.ok([undefined, true, "also"].includes(r.global));
    for (const value of Object.values(fields)) {
      assert.equal(typeof value, "string");
      assert.ok(value && value.trim() === value && !value.includes("'"));
    }
    const profile = profiles[service];
    assert.ok(profile, service);
    assert.ok(unit === profile.unit ||
      (service==="Virtual Network Manager" && unit==="subscription-hour") || components[service]?.some(c => !c.service && c.unit === unit), `${service} / ${unit}`);
    plannerKeys.add(JSON.stringify([service, sku, unit]));
    meterKeys.add(JSON.stringify([apiService, product, apiSku, meter, apiUnit]));
    if (unit.endsWith("-hour")) assert.match(apiUnit, /^1[ /]Hour$/);
    else if (unit==="reachability analysis run") assert.equal(apiUnit,"1");
    else if (service==="Confidential Ledger") assert.equal(apiUnit,"1 GB/Month");
    else if (service==="Key Vault") {
      assert.equal(apiUnit, unit.startsWith("10K ") ? "10K" : unit==="scheduled key rotation" ? "1 Rotation" : "1");
    }
    else {
      assert.match(unit, /^GB( processed| peering inbound| outbound inter-VNet)?$/);
      assert.equal(apiUnit, "1 GB");
    }
  }
  assert.equal(plannerKeys.size, rules.length);
  assert.equal(meterKeys.size, rules.length);
});

test("separate container gateway, association, frontend and capacity units by WAF mode", () => {
  const service = "Application Gateway for Containers";
  for (const [sku, product] of [
    ["Gateway without WAF", service], ["Gateway with WAF", service + " WAF"]
  ]) {
    const costs = [
      ["gateway-hour", "Standard AGC", 1, 0.2],
      ["frontend-hour", "Standard Frontend", 3, 0.07],
      ["association-hour", "Standard Association", 2, 0.12],
      ["capacity unit-hour", "Standard Capacity Units", 5, 0.03]
    ];
    const rows = costs.map(([unit, meter, quantity, rate], i) => {
      const rule = pick(service, sku, unit);
      assert.equal(rule.product, product);
      assert.equal(rule.meter, meter);
      return {
        id: "agc-" + i, name: meter, region: "eastus", service, sku, unit,
        quantity, usage: 10, included: 0, rate, source: "manual"
      };
    });
    // Synthetic 10 hours at 20 + 3*7 + 2*12 + 5*3 cents per hour.
    assert.equal(model.calculate({ name: "Test", budget: null, rows }).total, 800);
  }
});

test("avoid conflating billable network units, bundled traffic and Global SKUs", () => {
  assert.equal(pick("NAT Gateway", "Standard", "gateway-hour").global, true);
  assert.equal(pick("NAT Gateway", "Standard", "GB processed").meter, "Standard Data Processed");
  assert.equal(pick("Load Balancer", "Standard", "rule-hour"), undefined);
  assert.equal(pick("Load Balancer", "Standard additional rules only", "rule-hour").meter,
    "Standard Overage LB Rules and Outbound Rules");
  assert.equal(pick("Load Balancer", "Global", "GB processed"), undefined);
  assert.equal(pick("Public IP", "Standard static IPv4", "address-hour").apiSku, "Standard");
  assert.equal(pick("Virtual Network Peering", "Regional peering outbound", "GB").meter,
    "Intra-Region Egress");
  assert.ok(rules.filter(r => r.service === "Private Link").every(r => r.unit === "endpoint-hour"));
  assert.equal(pick("ExpressRoute Gateway", "ErGwScale", "gateway-hour"), undefined);
  assert.equal(pick("VPN Gateway", "VpnGw1AZ", "gateway-hour").meter, "VpnGw1AZ");
});

test("regional network copies require matching Global evidence and preserve the selected source region",()=>{
  const retail=require("./docs/plan-retail.js"), files=require("./docs/plan-files.js");
  const now=Date.parse("2026-06-01T00:00:00Z");
  const rows=[];
  const paired=rules.filter(r=>r.regionalPair && pairedProducts[r.service]);
  assert.equal(paired.length,10);
  for(const r of paired) {
    const {service,sku,unit}=r;
    const draft={service,sku,unit,region:"eastus",id:"row-"+rows.length,name:"Example network charge",
      quantity:2,usage:37,included:0,rate:null,source:"missing"};
    const query=new URL(retail.url(retail.request(draft))).searchParams;
    assert.ok(!query.has("meterRegion"));
    assert.match(query.get("$filter"),/\(armRegionName eq 'eastus' or armRegionName eq 'Global'\)/);
    const item={serviceName:r.apiService,productName:r.product,productId:pairedProducts[service],
      skuName:r.apiSku,meterName:r.meter,unitOfMeasure:r.apiUnit,type:"Consumption",currencyCode:"USD",
      retailPrice:0.125,unitPrice:0.125,tierMinimumUnits:0,armRegionName:"Global",isPrimaryMeterRegion:true,
      effectiveStartDate:"2026-01-01T00:00:00Z",meterId:"12345678-1234-4234-8234-0000000000"+(10+rows.length),skuId:"primary"};
    // Microsoft assigns a distinct SKU ID to the regional copy.
    const local={...item,armRegionName:"eastus",isPrimaryMeterRegion:false,skuId:"regional"};
    const page=(...Items)=>({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
      CustomerEntityType:"Retail",CustomerEntityId:"Default"});
    const read=(...items)=>retail.read(draft,JSON.stringify(page(...items)),now);
    const quote=read(local,item);
    assert.equal(quote.primaryRegion,"Global");
    assert.equal(quote.matchedMeter,item.meterId);
    assert.deepEqual(read(item,local),quote);
    const req=retail.request(draft);
    const result=retail.select(req,page(item,local),new Date(now).toISOString(),now);
    const preview=retail.preview([draft],{kind:retail.resultsKind,results:[result]},now);
    const [priced]=retail.apply([draft],preview.matched,now);
    assert.deepEqual(priced,{...draft,...quote});
    assert.equal(priced.region,"eastus");
    rows.push(priced);
    assert.throws(()=>read(local));
    assert.throws(()=>read(item));
    assert.throws(()=>read(local,item,item));
    assert.throws(()=>read(local,{...local,armRegionName:"Global"}));
    for(const change of [{skuName:"Other"},{meterName:"Other"},{productId:"Other"},
      {meterId:"12345678-1234-4234-8234-000000000098"},{unitOfMeasure:"1/Month"},
      {effectiveStartDate:"2026-02-01T00:00:00Z"},{retailPrice:0.126,unitPrice:0.126},
      {armRegionName:"westus"},{tierMinimumUnits:2}]) {
      assert.throws(()=>read(item,{...local,...change}));
    }
    assert.throws(()=>read({...item,productId:"Wrong"},{...local,productId:"Wrong"}));
    const direct=read({...local,isPrimaryMeterRegion:true});
    assert.equal(direct.rate,0.125);
    assert.equal(direct.primaryRegion,undefined);
    const global={...draft,region:"Global"};
    const exact=new URL(retail.url(retail.request(global))).searchParams.get("$filter");
    assert.ok(exact.startsWith("armRegionName eq 'Global' and "));
    assert.deepEqual(retail.read(global,JSON.stringify(page(item)),now),direct);
    assert.throws(()=>retail.read(global,JSON.stringify(page(item,local)),now));
  }
  const project={name:"Example regional network prices",budget:null,rows};
  assert.equal(model.calculate(project).total,925*paired.length);
  const saved=files.save(project);
  assert.deepEqual(files.open(saved,now).project,project);
  const answers=require("./docs/plan-answers.js"), {csv}=require("./docs/plan-import.js");
  const {headers,records}=files.inventory(project,true,true);
  const [header,...data]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.review(project.rows,header.cells,data,now);
  assert.equal(returned.unchanged.length,rows.length);
  assert.deepEqual(answers.apply(returned,[],now),project.rows);
  const expired=files.open(saved,now+86400000).project;
  assert.equal(model.calculate(expired).total,null);
  assert.ok(expired.rows.every(r=>r.region==="eastus" && r.previousRate.primaryRegion==="Global"));
});

test("separate security products, operations, plans and protected gateways", () => {
  assert.equal(pick("Application Gateway", "Standard_v2", "gateway-hour").product,
    "Application Gateway Standard v2");
  assert.equal(pick("Web Application Firewall", "Application Gateway WAF_v2", "gateway-hour").product,
    "Application Gateway WAF v2");
  assert.equal(pick("Firewall", "Standard", "GB processed").meter, "Standard Data Processed");
  assert.equal(pick("Firewall", "Standard", "deployment-hour").meter, "Standard Deployment");
  assert.equal(pick("Key Vault", "Standard advanced key operations", "10K operations"),undefined);
  assert.equal(pick("Key Vault", "Standard advanced key operations", "10K advanced key operations").meter,
    "Advanced Key Operations");
  assert.equal(pick("Managed HSM", "Standard B1", "pool-hour").product, "Key Vault HSM Pool");
  assert.equal(pick("Entra Domain Services", "Premium resource forest", "domain-hour").meter,
    "Premium Resource Forest");
});
