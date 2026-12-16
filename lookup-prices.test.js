"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { run } = require("./lookup-prices.js");
const retail = require("./docs/plan-retail.js");

const name = "azure-requests.json";
const meterId = "00000000-0000-4000-8000-000000000001";
const disk = { region: "eastus", service: "Managed Disks", sku: "P10 LRS", unit: "disk-month" };
const row = { ...disk, name: "private test resource", quantity: 2, usage: 1, included: 0, rate: null, source: "missing" };
const price = {
  meterId, currencyCode: "USD", serviceName: "Storage", productName: "Premium SSD Managed Disks",
  armRegionName: "eastus", skuName: "P10 LRS", meterName: "P10 LRS Disk", unitOfMeasure: "1/Month",
  retailPrice: 3.05, unitPrice: 3.05, effectiveStartDate: "2020-01-01T00:00:00Z",
  tierMinimumUnits: 0, isPrimaryMeterRegion: true, type: "Consumption", extra: "DO-NOT-STORE"
};
const doc = items => ({
  BillingCurrency: "USD", CustomerEntityType: "Retail", CustomerEntityId: "Default", NextPageLink: null,
  Items: items, Count: items.length, extra: "DO-NOT-STORE"
});
const response = (...items) => Response.json(doc(items));
const input = meters => ({ kind: "azure-retail-requests-v1", meters });

async function fixture(t, fetcher) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "test-azure-local-lookup-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const source = path.join(cwd, name);
  const folder = path.join(cwd, ".price-cache");
  const output = path.join(folder, "azure-results.json");
  const calls = [], waits = [], messages = [];
  const options = {
    cwd,
    fetchPage: async (url, request) => {
      calls.push({ url, request });
      return fetcher(calls.length);
    },
    wait: async ms => { waits.push(ms); },
    log: line => messages.push(line)
  };
  return {
    source, folder, output, calls, waits, messages,
    invoke: (...args) => run(args, options),
    async perform(data) {
      await fs.writeFile(source, JSON.stringify(data));
      return run([name], options);
    },
    async results() {
      const text = await fs.readFile(output, "utf8");
      assert.doesNotMatch(text + messages.join(" "), /DO-NOT-STORE|private test resource/);
      return JSON.parse(text);
    }
  };
}

test("CLI checks the entire request before any lookup, and rejects unexpected fields and oversized input", async t => {
  const f = await fixture(t);
  await assert.rejects(f.invoke(), /Usage/);
  await assert.rejects(f.invoke(name, "--host=https://example.com"), /Usage/);
  await assert.rejects(f.invoke(".price-cache/azure-results.json"), /request file/);
  await assert.rejects(f.perform({ ...input([disk]), url: "https://example.com" }));
  await assert.rejects(f.perform(input([disk, { ...disk, name: "private test resource" }])));
  await assert.rejects(f.perform(input([disk, { ...disk, region: "e' or 'a" }])));
  await assert.rejects(f.perform(input([{ ...disk, sku: [disk.sku] }])));
  await assert.rejects(f.perform(input(Array(10001).fill(disk))));
  await fs.writeFile(f.source, "invalid DO-NOT-STORE");
  await assert.rejects(f.invoke(name), /UTF-8/);
  await fs.truncate(f.source, 16 * 1024 * 1024 + 1);
  await assert.rejects(f.invoke(name), /16 MiB/);
  assert.equal(f.calls.length, 0);
  await assert.rejects(fs.stat(f.folder), { code: "ENOENT" });
});

test("one scoped HTTPS lookup covers repeated rows and returns a minimal validated result for the planner", async t => {
  const f = await fixture(t, () => response(price));
  const rows = [{ ...row, id: "a" }, { ...row, id: "b" }];
  const file = retail.makeRequests(rows);
  file.meters.push(disk);
  assert.equal(await f.perform(file), 0);
  assert.equal(f.calls.length, 1);
  const [{ url, request }] = f.calls;
  assert.equal(url.origin, "https://prices.azure.com");
  assert.equal(url.pathname, "/api/retail/prices");
  assert.equal(url.href, retail.url(disk));
  assert.equal(request.method, "GET");
  assert.equal(request.redirect, "manual");
  assert.equal(request.body, undefined);
  assert.ok(request.signal instanceof AbortSignal);
  assert.deepEqual(request.headers, { Accept: "application/json" });
  assert.deepEqual(f.waits, []);
  const result = await f.results();
  assert.equal(result.kind, retail.resultsKind);
  assert.deepEqual(result.results[0].request, disk);
  assert.equal(result.results[0].item.meterId, meterId);
  const preview = retail.preview(rows, result);
  assert.equal(preview.matched.length, 1);
  assert.deepEqual(retail.apply(rows, preview.matched).map(r => r.rate), [3.05, 3.05]);
  assert.deepEqual(await fs.readdir(f.folder), ["azure-results.json"]);
  const before = await fs.readFile(f.output);
  await assert.rejects(f.perform(input([])));
  assert.deepEqual(await fs.readFile(f.output), before);
  assert.equal(await f.perform(input([{ region: "eastus", meterId }])), 0);
  assert.match(f.calls[1].url.searchParams.get("$filter"), /meterId eq/);
  assert.deepEqual((await f.results()).results[0].request, { region: "eastus", meterId });
  assert.deepEqual(await fs.readdir(f.folder), ["azure-results.json"]);
});

test("Linux VM compute shared across guides is fetched once per URL per run, preserving every request", async t => {
  const base = { service: "Virtual Machines", unit: "hour", sku: "Standard_D2s_v5", region: "eastus" };
  const requests = [
    base, { ...base, region: "westus" }, { ...base, service: "Batch", unit: "node-hour" },
    { ...base, service: "Virtual Machine Scale Sets", unit: "instance-hour" }
  ];
  const rows = requests.map((req, i) => ({ ...row, ...req, id: "vm" + i }));
  const f = await fixture(t, n => response({
    ...price, serviceName: "Virtual Machines", productName: "Virtual Machines Dsv5 Series",
    serviceFamily: "Compute", meterName: "D2s v5", skuName: "D2s v5", armSkuName: base.sku,
    unitOfMeasure: "1 Hour", armRegionName: n % 2 ? "eastus" : "westus",
    retailPrice: n / 10, unitPrice: n / 10
  }));
  for (const expected of [[0.1, 0.2, 0.1, 0.1], [0.3, 0.4, 0.3, 0.3]]) {
    assert.equal(await f.perform(retail.makeRequests(rows)), 0);
    const file = await f.results();
    assert.deepEqual(file.results.map(r => r.request), requests);
    assert.equal(file.results[0].checkedAt, file.results[2].checkedAt);
    assert.equal(file.results[0].checkedAt, file.results[3].checkedAt);
    const preview = retail.preview(rows, file);
    assert.deepEqual(retail.apply(rows, preview.matched).map(r => r.rate), expected);
  }
  assert.equal(f.calls.length, 4);
  assert.deepEqual(f.waits, [5000, 5000]);
});

test("failed HTTP, unexpected content, oversize, tiered or ambiguous offers never leak response bodies", async t => {
  const json = { "Content-Type": "application/json" };
  const replies = [
    [() => new Response("DO-NOT-STORE", { status: 302, headers: { Location: "https://example.com" } }), /302/],
    [() => new Response("DO-NOT-STORE", { status: 503 }), /503/],
    [() => new Response("DO-NOT-STORE"), /JSON/],
    [() => new Response("DO-NOT-STORE", { headers: json }), /UTF-8/],
    [() => new Response("x".repeat(262145), { headers: json }), /256 KiB/],
    [() => new Response("{}", { headers: { ...json, "Content-Length": "262145" } }), /256 KiB/],
    [() => { throw new Error("DO-NOT-STORE"); }, /connection/],
    [() => Response.json({ ...doc([price]), NextPageLink: "https://example.com/DO-NOT-STORE" }), /complete page/],
    [() => response(price, { ...price, tierMinimumUnits: 100 }), /single flat/],
    [() => response({ ...price, tierMinimumUnits: 1 }), /primary/],
    [() => response({ ...price, unitOfMeasure: "DO-NOT-STORE" }), /billing unit/]
  ];
  const f = await fixture(t, n => replies[n - 1][0]());
  for (const [, message] of replies) {
    assert.equal(await f.perform(input([disk])), 1);
    const { results } = await f.results();
    assert.equal(results.length, 1);
    assert.deepEqual(Object.keys(results[0]).sort(), ["error", "request"]);
    assert.match(results[0].error, message);
  }
  assert.equal(f.calls.length, replies.length);
});

test("CLI spaces unique requests, stops on 429, preserves earlier matches and marks remaining rows", async t => {
  const f = await fixture(t, n => n === 1 ? response(price) :
    new Response("DO-NOT-STORE", { status: 429, headers: { "Retry-After": "182" } }));
  const meters = [disk, { ...disk, region: "westus" }, { ...disk, region: "eastus2" }];
  assert.equal(await f.perform(input(meters)), 1);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.waits, [5000]);
  const { results } = await f.results();
  assert.deepEqual(results.map(r => r.request), meters);
  assert.equal(results[0].item.meterId, meterId);
  assert.match(results[1].error, /429.*182 seconds/);
  assert.match(results[2].error, /Skipped/);
  assert.match(f.messages.join(" "), /429.*182 seconds/);
});

test("CLI supports HTTP-date retry guidance and a safe fallback for missing Retry-After", async t => {
  const retryAt = new Date(Date.now() + 120000).toUTCString();
  const f = await fixture(t, n => new Response(null, {status: 429, headers: n === 1 ? { "Retry-After": retryAt } : {}}));
  await f.perform(input([disk]));
  const [{ error }] = (await f.results()).results;
  assert.ok(Number(error.match(/(\d+) seconds/)[1]) > 100);
  await f.perform(input([disk]));
  assert.match((await f.results()).results[0].error, /60 seconds/);
});

test("failed replacement leaves no working files and preserves unrelated cache contents", async t => {
  const f = await fixture(t, () => response(price));
  await fs.mkdir(f.output, { recursive: true });
  const original = path.join(f.folder, "compute.json");
  await fs.writeFile(original, "original");
  await assert.rejects(f.perform(input([disk])));
  assert.deepEqual((await fs.readdir(f.folder)).sort(), ["azure-results.json", "compute.json"]);
  assert.ok((await fs.stat(f.output)).isDirectory());
  assert.equal(await fs.readFile(original, "utf8"), "original");
});
