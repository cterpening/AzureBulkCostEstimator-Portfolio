// Local inventory import. Both delimited text and worksheet readers supply
// records with a physical row number and an array of string cells.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const { services } = globalThis.PlanServices || require("./plan-services.js");
  const maxBytes = 16 * 1024 * 1024;
  const maxColumns = 150;
  const maxRecords = 10_050;
  const maxRows = 10_000;
  const fields = Object.freeze({
    name: "Resource name", service: "Service", region: "Region", sku: "SKU / tier",
    quantity: "Quantity", unit: "Billing unit", usage: "Usage per resource",
    included: "Included units", rate: "USD unit price", source: "Rate source"
  });

  // Inspect the first record containing separators, ignoring quoted delimiters.
  function separator(text) {
    const counts = new Map([[",", 0], ["\t", 0], [";", 0]]);
    let quoted = false;
    let content = false;
    let best = ",";
    for (const char of text) {
      if (char === '"') quoted = !quoted;
      if (quoted) continue;
      if (char === "\n" || char === "\r") {
        if (content && counts.get(best)) break;
        counts.set("\t", 0);
        content = false;
        continue;
      }
      if (char !== " " && char !== "\t") content = true;
      if (counts.has(char)) {
        counts.set(char, counts.get(char) + 1);
        if (counts.get(char) > counts.get(best)) best = char;
      }
    }
    return best;
  }

  function csv(text) {
    if (typeof text !== "string") throw new TypeError("Expected CSV text.");
    if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
      throw new RangeError("CSV files must be at most 16 MiB.");
    }
    if (text.includes("\0")) throw new Error("Unexpected null character. Save the file as UTF-8 text.");
    text = text.replace(/^\uFEFF/, "");
    const delimiter = separator(text);
    const records = [];
    let pos = 0;
    let line = 1;
    const atBreak = () => text[pos] === "\r" || text[pos] === "\n";
    function nextLine() {
      if (text[pos++] === "\r" && text[pos] === "\n") pos++;
      line++;
    }
    while (pos < text.length) {
      if (atBreak()) {
        nextLine();
        continue;
      }
      const number = line;
      const cells = [];
      const invalid = () => new Error(`Row ${number}. Invalid CSV quoting in column ${cells.length + 1}.`);
      while (true) {
        if (cells.length >= maxColumns) throw new RangeError(`Row ${number}. Import at most 150 columns.`);
        if (text[pos] === '"') {
          const start = ++pos;
          while (pos < text.length) {
            if (text[pos] === '"') {
              if (text[pos + 1] !== '"') break;
              pos += 2;
            } else if (atBreak()) nextLine();
            else pos++;
          }
          if (pos === text.length) throw invalid();
          cells.push(text.slice(start, pos++).replace(/""/g, '"'));
          if (pos < text.length && !atBreak() && text[pos] !== delimiter) throw invalid();
        } else {
          const start = pos;
          while (pos < text.length && text[pos] !== delimiter && !atBreak()) {
            if (text[pos] === '"') throw invalid();
            pos++;
          }
          cells.push(text.slice(start, pos));
        }
        if (text[pos] !== delimiter) break;
        pos++;
      }
      if (atBreak()) nextLine();
      if (cells.every(cell => !cell.trim())) continue;
      if (records.length >= maxRecords) throw new RangeError("Import at most 10050 CSV records.");
      records.push({ number, cells });
    }
    return records;
  }

  // Prefer an explicit unit price over a generic price, and ARM identifiers
  // over display labels. Never infer a unit price from a total cost column.
  const headers = {
    name: ["resourcename", "name", "resource", "vmname", "servername", "hostname", "charge"],
    service: ["service", "servicename", "resourcetype", "type", "serviceid"],
    region: ["armregionname", "armregion", "region", "regionname", "resourcelocation", "location"],
    sku: ["armskuname", "armsku", "sku", "skutier", "skuname", "vmsize", "size", "tier"],
    quantity: ["quantity", "qty", "instancecount", "resourcecount", "vmcount", "count", "instances"],
    unit: ["billingunit", "unit", "unitofmeasure", "meterunit"],
    usage: ["usageperresource", "usageperinstance", "usageeach", "usage", "monthlyusage", "monthlyhours",
      "hourspermonth", "hours", "usagequantity"],
    included: ["includedunits", "included", "includedusage", "freeunits", "allowance"],
    rate: ["usdunitprice", "unitpriceusd", "usdperunit", "rateusd", "usdprice", "priceusd", "unitprice",
      "unitrate", "retailprice", "hourlyrate", "rate", "price"],
    source: ["ratesource", "pricesource", "source"]
  };

  function guess(cells) {
    if (!Array.isArray(cells) || cells.length > maxColumns) throw new Error("Choose a header of up to 150 columns.");
    const names = cells.map(cell => (cell ?? "").trim().toLowerCase().replace(/[ _./()-]/g, ""));
    const mapping = {};
    for (const [key, choices] of Object.entries(headers)) {
      const match = choices.find(choice => names.includes(choice));
      const index = names.indexOf(match);
      // Duplicated headers need the user's choice of column.
      mapping[key] = index === names.lastIndexOf(match) ? index : -1;
    }
    return mapping;
  }

  const aliases = new Map();
  const serviceKey = value => value.toLowerCase().replace(/[ _]/g, "");
  function register(service, ...names) {
    for (const name of [service, ...names]) aliases.set(serviceKey(name), service);
  }
  for (const service of Object.keys(services)) register(service);
  register("Virtual Machines", "VM", "VMs", "Virtual Machine", "Azure Virtual Machines", "Microsoft.Compute/virtualMachines");
  register("Managed Disks", "Managed Disk", "Disks", "Microsoft.Compute/disks");
  register("App Service", "App Service Plan", "Microsoft.Web/serverfarms");
  register("SQL Database", "SQL DB", "SQL Databases", "Azure SQL Database", "Microsoft.Sql/servers/databases");
  register("Blob Storage", "Storage Account", "Storage Accounts", "Microsoft.Storage/storageAccounts");
  register("Log Analytics", "Log Analytics Workspace", "Microsoft.OperationalInsights/workspaces");
  register("Functions", "Azure Functions", "Function App");
  register("Application Gateway", "Microsoft.Network/applicationGateways");
  register("Kubernetes Service", "AKS", "Azure Kubernetes Service", "Microsoft.ContainerService/managedClusters");
  register("Cosmos DB", "Azure Cosmos DB", "Microsoft.DocumentDB/databaseAccounts");
  register("Key Vault", "Microsoft.KeyVault/vaults");
  register("Service Bus", "Microsoft.ServiceBus/namespaces");
  register("Container Registry", "ACR", "Microsoft.ContainerRegistry/registries");
  register("Load Balancer", "Microsoft.Network/loadBalancers");

  function columns(mapping) {
    if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
      throw new TypeError("Choose the columns to import.");
    }
    const selected = new Map();
    for (const [field, index] of Object.entries(mapping)) {
      if (!Object.hasOwn(fields, field) || !Number.isInteger(index) || index < -1 || index >= maxColumns) {
        throw new Error("Invalid column mapping. Choose a column or leave the field unmapped.");
      }
      if (index === -1) continue;
      if (selected.has(index)) {
        throw new Error(`Duplicate column for ${fields[selected.get(index)]} and ${fields[field]}.`);
      }
      selected.set(index, field);
    }
    return selected;
  }

  function convert(records, mapping, options = {}) {
    if (!Array.isArray(records) || !records.length || records.length > maxRows) {
      throw new RangeError("Import between 1 and 10000 data rows.");
    }
    const selected = columns(mapping);
    const onePerRow = options.onePerRow === true && (mapping.quantity ?? -1) === -1;
    const fallbackService = options.service || "Custom meter";
    if (typeof fallbackService !== "string") throw new TypeError("Choose a default service name.");
    const issues = [];
    const rows = [];
    const seen = new Set();
    for (const record of records) {
      const { number, cells } = record || {};
      if (!Number.isSafeInteger(number) || number < 1 || seen.has(number)) {
        throw new Error("Each source record needs a unique, positive row number.");
      }
      seen.add(number);
      if (!Array.isArray(cells) || cells.length > maxColumns) {
        throw new Error(`Row ${number}. Expected up to 150 cells.`);
      }
      const values = {};
      for (const [index, field] of selected) {
        const raw = cells[index] ?? "";
        if (typeof raw !== "string") throw new Error(`Row ${number}. Expected text for ${fields[field]}.`);
        // Keep controls visible to validation, including inside quoted cells.
        values[field] = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw) ? raw : raw.trim();
        if (values[field] === "#ERROR" && !["quantity", "usage", "rate"].includes(field)) {
          throw new Error(`Row ${number}. ${fields[field]} contains a spreadsheet error.`);
        }
      }

      function numeric(field, max) {
        const value = values[field];
        if (!value) return field === "included" ? 0 : null;
        const whole = field === "quantity";
        const syntax = whole ? /^\d+$/ : /^(?:\d+|\d*\.\d{1,6})$/;
        if (syntax.test(value)) {
          const n = Number(value);
          if (n >= (whole ? 1 : 0) && n <= max) return n;
        }
        const range = whole ? "a whole number from 1 to " + max :
          "a number from 0 to " + max + " with up to six decimal places";
        const message = `${fields[field]} must be ${range}.`;
        if (field === "included") throw new Error(`Row ${number}. ${message}`);
        issues.push({ number, field, message });
        return null;
      }

      const label = values.service || fallbackService;
      const service = aliases.get(serviceKey(label)) || label;
      const unit = values.unit || (Object.hasOwn(services, service) ? services[service][0] : "unit");
      const quantity = onePerRow ? 1 : numeric("quantity", 1_000_000);
      const usage = numeric("usage", 1_000_000_000);
      const included = numeric("included", 1_000_000_000);
      const rate = numeric("rate", 1_000_000);
      const source = values.source?.toLowerCase() || "manual";
      if (!["manual", "sample", "lookup", "missing"].includes(source) || (source === "missing" && rate !== null)) {
        throw new Error(`Row ${number}. Rate source must be manual, sample or lookup for a price, or missing for a blank price.`);
      }
      try {
        const row = model.validateRow({
          id: "row-" + number, name: values.name || "Resource",
          service, region: values.region || "", sku: values.sku || "", unit,
          quantity, usage, included, rate, source: rate === null ? "missing" : source
        });
        // Derive names only after validation so a bad service is identified
        // by its original field, even when no name column was supplied.
        rows.push(values.name ? row : model.validateRow({ ...row, name: row.service + " " + number }));
      } catch (cause) {
        throw new Error(`Row ${number}. ${cause.message}`, { cause });
      }
    }
    return { rows, issues };
  }

  // Workspace is ambiguous. These choices label custom meters. They do not
  // assert a particular billing unit, rate or charge.
  const workspaceChoices = Object.freeze(["API Center workspace", "API Management workspace", "Virtual Desktop workspace"]);

  function roughList(text) {
    const lines = text.split(/\r\n|\r|\n/);
    const records = [];
    for (const [i, raw] of lines.entries()) {
      const line = raw.trim().replace(/^[-*•]\s+/, "");
      if (!line) continue;
      const match = /^(\d+)(?:\s*[x×]\s+|\s+)(.+)$/i.exec(line);
      const service = match ? match[2].trim() : line;
      if (/[\t,;]/.test(line) || /^\d+(?![\d\p{L}])/u.test(service)) {
        throw Error("Line " + (i+1) + ". Use a service name with an optional count, or switch to spreadsheet mode.");
      }
      // A display label may be longer than a service key. Preserve it as
      // the resource name so it can be corrected without losing its neighbors.
      const long = service.length > 64;
      records.push({ number: i + 1, cells: [long ? "Custom meter" : service, match ? match[1] : "", long ? service : ""] });
    }
    const { rows, issues } = convert(records, { service: 0, quantity: 1, name: 2 });
    // Check the canonical services after alias matching. Keep preview metadata
    // separate so only validated plan fields make it into a saved row.
    const matches = records.map(({ number }, i) => ({
      number, original: lines[number - 1], unresolved: !!records[i].cells[2] || !Object.hasOwn(services, rows[i].service)
    }));
    return { rows, issues, matches };
  }

  function resolveMatch(row, service) {
    if (row.service.toLowerCase() === "workspace" && workspaceChoices.includes(service)) {
      return model.validateRow({ ...row, service, unit: "unit" });
    }
    if (typeof service !== "string" || !Object.hasOwn(services, service)) {
      throw new Error("Choose a listed service or Custom meter.");
    }
    return model.validateRow({ ...row, service, unit: services[service][0] });
  }

  globalThis.PlanImport = Object.freeze({ csv, guess, convert, fields, roughList, resolveMatch, workspaceChoices });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanImport;
})();
