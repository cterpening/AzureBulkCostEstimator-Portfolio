"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const selectors = require("./docs/retail-data.js");
const {profiles} = require("./docs/plan-services.js");
const components = require("./docs/plan-components.js");
const model = require("./docs/plan-model.js");

function find(service, sku, unit = profiles[service].unit) {
  return selectors.find(s => s.service === service && s.sku === sku && s.unit === unit);
}

test("storage selectors load offline and identify distinct plan and billing dimensions", () => {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync("docs/retail-data.js", "utf8"), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.RetailData)), selectors);
  assert.ok(Object.isFrozen(selectors));
  const keys = new Set(), meters = new Set();
  const units = {
    "disk-month": "1/Month", "server-month": "1/Month", "GB-month": "1 GB/Month",
    "GiB-month": "1 GiB/Month", "GiB-month of capacity-only storage": "1 GiB/Month", "GB retrieved": "1 GB", "10K operations": "10K",
    "10K Class 2 operations": "10K", "10K read operations": "10K",
    "10K replication operations": "10K", "10K write operations": "10K", "10K transactions": "10K"
  };
  for (const s of selectors) {
    assert.ok(Object.isFrozen(s));
    const {productId,usageNote,regionalPair,sharedSku,freeMeter,primaryProduct,sharedVolume,thresholds,...fields}=s;
    if (s.service==="Table Storage") {
      assert.equal(productId,"DZH318Z0BNZ5");
      assert.ok(usageNote);
      if (sharedSku) assert.ok(regionalPair && / (LRS|GRS)$/.test(sharedSku));
      if (freeMeter) assert.equal(s.meter,"Account Encrypted Delete Operations");
    } else if (s.service==="Blob Storage" && productId) {
      assert.equal(productId,"DZH318Z0BPH7");
      if (!s.apiSku.includes("Z")) assert.deepEqual(primaryProduct,{name:"Blob Storage",id:"DZH318Z0BNZJ"});
      if (s.unit==="GB-month") {
        assert.deepEqual(thresholds,[51200,512000]);
        assert.equal(sharedVolume,s.meter);
      }
      if (s.unit==="10K replication operations") {
        assert.match(usageNote,/10,000/);
        const [,base,op]=/^(GPv2 .+) (read|write)$/.exec(s.sku);
        const same=find("Blob Storage",base,"10K "+op+" operations");
        assert.equal(same.meter,s.meter);
        assert.equal(same.apiSku,s.apiSku);
      }
    } else assert.deepEqual(fields,s);
    assert.deepEqual(Object.keys(fields).sort(), ["apiService", "apiSku", "apiUnit", "meter", "product", "service", "sku", "unit"]);
    assert.ok(Object.values(fields).every(v => typeof v === "string" && v && v.trim() === v));
    const profile = profiles[s.service];
    const others = (components[s.service] || []).filter(m => !m.service).map(m => m.unit);
    assert.ok([profile.unit,...others].includes(s.unit) ||
      components["Site Recovery"].some(c=>c.service===s.service && c.unit===s.unit));
    assert.equal(s.apiUnit, units[s.unit]);
    keys.add(JSON.stringify([s.service, s.sku, s.unit]).toLowerCase());
    meters.add(JSON.stringify([s.apiService, s.product, s.apiSku, s.meter, s.apiUnit]));
  }
  assert.equal(keys.size, selectors.length);
  assert.equal(meters.size, selectors.length-8);
});

test("disk selectors preserve product, size, redundancy and month, including common LRS, ZRS and HDD sizes", () => {
  for (const [sku, product] of [
    ["P10 LRS", "Premium SSD Managed Disks"], ["E80 ZRS", "Standard SSD Managed Disks"],
    ["S4 LRS", "Standard HDD Managed Disks"]
  ]) {
    const s = find("Managed Disks", sku);
    assert.equal(s.product, product);
    assert.equal(s.apiSku, sku);
    assert.equal(s.meter, sku + " Disk");
    assert.equal(s.apiUnit, "1/Month");
  }
  assert.equal(find("Managed Disks", "S4 ZRS"), undefined);
  assert.equal(find("Managed Disks", "P10"), undefined);
  assert.equal(find("Managed Disks", "P10 LRS", "10K transactions"), undefined);
  assert.equal(find("Disk Snapshots", "Standard SSD Managed Disks snapshots LRS").meter, "Snapshots LRS Snapshots");
  assert.equal(find("Elastic SAN", "Premium base unit, LRS").meter, "Premium LRS Provisioned Base Unit");
});

test("storage separates GPv2 hot capacity from Gen2, unconfirmed units and generic transactions", () => {
  assert.equal(find("Data Lake Storage", "Gen2 Hot LRS"), undefined);
  assert.deepEqual(find("Blob Storage", "GPv2 Hot ZRS").thresholds,[51200,512000]);
  assert.equal(find("Data Lake Storage", "Gen2 Hot LRS", "10K write operations").meter, "Hot Write Operations");
  assert.equal(find("Blob Storage", "GPv2 Cold LRS", "10K write operations").meter, "Cold LRS Write Operations");
  assert.equal(find("Azure Files", "Provisioned v2, SSD LRS"), undefined);
  assert.equal(find("File Sync", "Registered server"), undefined);
  assert.equal(find("Queue Storage", "GPv2 LRS Class 1").meter, "LRS Class 1 Operations");
  assert.equal(find("Queue Storage", "GPv2 LRS Class 2", "10K Class 2 operations").meter, "Class 2 Operations");
  assert.equal(find("Table Storage", "Standard ZRS", "10K transactions"), undefined);
});

test("fictional Gen2 rates apply once per GB-month, 10K operations or retrieved GB", () => {
  const rows = [
    ["GB-month", 125, 0.02], ["10K read operations", 3.5, 0.1],
    ["10K write operations", 2, 0.25], ["GB retrieved", 90, 0.01]
  ].map(([unit, usage, rate], i) => {
    const {service, sku, meter} = find("Data Lake Storage", "Gen2 Cool LRS", unit);
    return {id: "test" + i, service, sku, name: meter, region: "eastus", quantity: 2,
      usage, unit, rate, included: 0, source: "sample"};
  });
  const result = model.calculate({name: "Two test accounts", budget: null, rows});
  assert.deepEqual(result.rows.map(r => r.cost), [500, 70, 100, 180]);
  assert.equal(result.total, 850);
});
