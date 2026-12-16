// Run with Node.js 22 or newer. Only the selected validation fields are saved.
"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const retail = require("./docs/plan-retail.js");

const fileLimit = 16 * 1024 * 1024;
const pageLimit = 256 * 1024;
const cacheFile = ".price-cache/azure-results.json";
const usage = "Usage: node lookup-prices.js azure-requests.json";
const decoder = new TextDecoder("utf-8", { fatal: true });

async function readRequests(file) {
  if (!(await fs.lstat(file)).isFile()) throw Error("Choose a regular request file.");
  const input = await fs.open(file, "r");
  let data;
  try {
    const { size } = await input.stat();
    if (size > fileLimit) throw Error("The request file exceeds 16 MiB.");
    const buffer = Buffer.alloc(size + 1);
    let n = 0;
    while (n < buffer.length) {
      const { bytesRead } = await input.read(buffer, n, buffer.length - n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n !== size) throw Error("The request file changed during reading.");
    try {
      data = JSON.parse(decoder.decode(buffer.subarray(0, n)));
    } catch {
      throw Error("Expected a UTF-8 planner request file.");
    }
  } finally {
    await input.close();
  }
  if (!Array.isArray(data?.meters) || Object.keys(data).length !== 2 || data.meters.length > 10000 ||
      data.meters.some(req => !req || typeof req !== "object" || Array.isArray(req) ||
        Object.values(req).some(value => typeof value !== "string"))) {
    throw Error("Choose the unmodified request file from the planner.");
  }
  return retail.checkRequests(data);
}

function retrySeconds(header) {
  if (/^\d{1,10}$/.test(header)) return Math.max(1, Number(header));
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(1, Math.ceil((at - Date.now()) / 1000)) : 60;
}

// No error entry includes server-provided diagnostics, response text or URLs.
async function lookup(request, href, fetchPage) {
  const url = new URL(href);
  if (url.origin !== "https://prices.azure.com" || url.pathname !== "/api/retail/prices" ||
      url.username || url.password) throw Error("Expected the Azure Retail Prices endpoint.");
  const signal = AbortSignal.timeout(20000);
  const failure = error => ({ request, error });
  let response, page;
  try {
    response = await fetchPage(url, {
      method: "GET", redirect: "manual", signal, headers: { Accept: "application/json" }
    });
    if (response.status === 429) {
      const seconds = retrySeconds(response.headers.get("retry-after"));
      return failure(`HTTP 429. Stop and wait at least ${seconds} seconds before retrying.`);
    }
    if (response.status !== 200) return failure(`Azure Retail Prices returned HTTP ${response.status}.`);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type"))) {
      return failure("Expected JSON from Azure Retail Prices.");
    }
    const tooLarge = "The retail response exceeds 256 KiB.";
    if (Number(response.headers.get("content-length")) > pageLimit) return failure(tooLarge);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > pageLimit) return failure(tooLarge);
      chunks.push(chunk);
    }
    try {
      page = JSON.parse(decoder.decode(Buffer.concat(chunks)));
    } catch {
      return failure("Azure Retail Prices did not return valid UTF-8 JSON.");
    }
  } catch {
    return failure(signal.aborted ? "The retail request timed out." : "The retail request failed. Check the connection.");
  } finally {
    if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {});
  }
  const now = Date.now();
  try {
    return retail.select(request, page, new Date(now).toISOString(), now);
  } catch (err) {
    // Only the shared selector's own validation messages are safe to show.
    return failure(err.constructor === Error ? err.message : "Unexpected retail response structure.");
  }
}

async function replaceResults(file, body) {
  const tmp = path.join(path.dirname(file), `.retail-${randomUUID()}.tmp`);
  const handle = await fs.open(tmp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(body);
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

async function run(args, { cwd = process.cwd(), fetchPage = fetch, wait = delay, log = console.log } = {}) {
  if (args.length !== 1 || !/\.json$/i.test(args[0])) throw Error(usage);
  const source = path.resolve(cwd, args[0]);
  const output = path.resolve(cwd, cacheFile);
  if (source.toLowerCase() === output.toLowerCase()) throw Error("Choose the request file, not the results file.");
  const requests = await readRequests(source);
  const folder = path.dirname(output);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(folder)).isDirectory()) throw Error("Use a local .price-cache directory without links.");

  const results = [], byUrl = new Map();
  let matched = 0, stop = "";
  let bytes = Buffer.byteLength(JSON.stringify({ kind: retail.resultsKind, results }));
  log(`Checking ${requests.length} requests at prices.azure.com. Distinct queries run sequentially, 5 seconds apart.`);
  for (const request of requests) {
    // A Batch node, VM and scale set may use the same Linux offer. Reuse
    // the validated evidence and timestamp but retain each guide's identity.
    const href = retail.url(request);
    let entry;
    if (byUrl.has(href)) {
      entry = { ...byUrl.get(href), request };
    } else if (stop) {
      entry = { request, error: stop };
    } else {
      if (byUrl.size) await wait(5000);
      entry = await lookup(request, href, fetchPage);
      byUrl.set(href, entry);
      if (entry.error?.startsWith("HTTP 429.")) {
        log(entry.error);
        stop = "Skipped after HTTP 429. Retry after the indicated wait.";
      }
    }
    bytes += Buffer.byteLength(JSON.stringify(entry)) + (results.length ? 1 : 0);
    if (bytes > fileLimit) throw Error("Results exceed 16 MiB. Split the requests and try again.");
    results.push(entry);
    if (!entry.error) matched++;
  }
  await replaceResults(output, JSON.stringify({ kind: retail.resultsKind, results }));
  log(`Matched ${matched} of ${requests.length}. Review ${cacheFile} in the planner. Keep the file private.`);
  return matched === requests.length ? 0 : 1;
}

if (require.main === module) {
  run(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  }, err => {
    console.error("Price lookup failed.", err.message);
    process.exitCode = 1;
  });
}
module.exports = { run };
