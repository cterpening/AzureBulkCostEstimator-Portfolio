// Local inventory import. Both delimited text and worksheet readers supply
// records with a physical row number and an array of string cells.
(() => {
  "use strict";

  const model = globalThis.PlanModel || require("./plan-model.js");
  const { services, match } = globalThis.PlanServices || require("./plan-services.js");
  const regions = globalThis.PlanRegions || require("./plan-regions.js");
  const maxBytes = 16 * 1024 * 1024;
  const maxColumns = 150;
  const maxRecords = 10_050;
  const maxRows = 10_000;
  const fields = Object.freeze({
    name: "Resource name", service: "Service", region: "Region", sku: "SKU / tier",
    quantity: "Quantity", unit: "Billing unit", usage: "Monthly usage", usageBasis: "Usage basis",
    included: "Included units", rate: "USD unit price", source: "Rate source", meterId: "Retail meter ID",
    scope: "Pricing group", bands: "Additional tiers", quoteRef: "Quote reference",
    quoteUntil: "Quote expires UTC", manualAt: "Manual entry UTC",
    subscription: "Subscription", month: "Billing month"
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

  function isReport(header) {
    return header[0]==="Project" && header[1]==="Record" && header[2]==="ID" &&
      (header.includes("KnownMonthlyUSD") || header.includes("KnownPlanUSD"));
  }
  function csv(text,inventoryOnly=false) {
    const records=[];
    let report=false;
    visitCsv(text,(cells,number)=>{
      // A full report may also contain thousands of removed baseline
      // rows and month subtotals. Never import those as new charges.
      if (!records.length) report=inventoryOnly===true && isReport(cells);
      else if (report && cells[1]!=="Item") return;
      if (records.length >= maxRecords) throw new RangeError("Import at most 10050 CSV records.");
      records.push({number,cells});
    });
    return records;
  }

  // The FOCUS reader retains only selected dimensions while scanning a
  // longer history. Ordinary editable sheets keep their existing limits.
  function visitCsv(text,visit,history=false) {
    if (typeof text !== "string") throw new TypeError("Expected CSV text.");
    const limit=history ? 96*1024*1024 : maxBytes;
    if (text.length > limit || new TextEncoder().encode(text).length > limit) {
      throw new RangeError(history?"Use a FOCUS file up to 96 MiB uncompressed.":"CSV files must be at most 16 MiB.");
    }
    if (text.includes("\0")) throw new Error("Unexpected null character. Save the file as UTF-8 text.");
    text = text.replace(/^\uFEFF/, "");
    const delimiter = separator(text);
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
      visit(cells,number);
    }
  }

  const readings = ["usage", "monthlyusage", "hours", "monthlyhours"];
  const eachHeaders = readings.flatMap(key => [key + "each", key + "perresource", key + "perinstance"]);
  const combinedHeaders = readings.flatMap(key => ["total" + key, "combined" + key, key + "total", key + "combined"]);

  // Prefer explicit usage headings, unit prices and ARM identifiers.
  // Never infer a unit price from a total cost column.
  const headers = {
    name: ["resourcename", "name", "resource", "vmname", "servername", "hostname", "charge"],
    service: ["service", "servicename", "resourcetype", "type", "serviceid"],
    region: ["armregionname", "armregion", "region", "regionname", "resourcelocation", "location"],
    sku: ["armskuname", "armsku", "sku", "skutier", "skuname", "vmsize", "size", "tier"],
    quantity: ["quantity", "qty", "instancecount", "resourcecount", "vmcount", "count", "instances"],
    unit: ["billingunit", "unit", "unitofmeasure", "meterunit"],
    usage: [...eachHeaders, ...combinedHeaders, ...readings, "hourspermonth", "usagequantity"],
    usageBasis: ["usagebasis"],
    included: ["includedunits", "included", "includedusage", "freeunits", "allowance"],
    rate: ["usdunitprice", "unitpriceusd", "usdperunit", "rateusd", "usdprice", "priceusd", "unitprice",
      "unitrate", "retailprice", "hourlyrate", "rate", "price"],
    source: ["ratesource", "pricesource", "source"],
    meterId: ["retailmeterid", "meterid"], scope: ["pricinggroup"], bands: ["additionaltiers"],
    quoteRef: ["quotereference","quoteref","quoteid"], quoteUntil: ["quoteexpiresutc","quoteuntilutc","quoteexpiryutc","offerendsutc"],
    manualAt: ["manualentryutc","pricecheckedutc"],
    subscription: ["subscription", "subscriptionid", "subscriptionname"], month: ["billingmonth", "forecastmonth"]
  };

  // Keep the headings alongside automated guesses without making them
  // selectable data fields. A manually remapped sheet supplies options.header.
  const guessedHeaders = new WeakMap();
  const heading = value => String(value ?? "").trim().toLowerCase().replace(/[ _./()-]/g, "");
  // Editable inventory keeps the lookup deadline separate from manual
  // quotes. Reuse the mapped importer’s aliases for quote terms and the
  // subscription and month to which returned prices apply.
  function evidenceField(label) {
    const key=heading(label);
    if (key==="primarymeterregion") return "primaryRegion";
    if (key==="offerendsutc") return "validUntil";
    return ["quoteRef","quoteUntil","manualAt","subscription","month"].find(field=>headers[field].includes(key));
  }
  const currencyColumns = new Set(["currency","currencycode","billingcurrency","billingcurrencycode",
    "pricingcurrency","pricingcurrencycode","pricecurrency","pricecurrencycode","ratecurrency","ratecurrencycode",
    "unitpricecurrency","unitpricecurrencycode","quotecurrency","quotecurrencycode"]);
  const currencies = new Set(Intl.supportedValuesOf?.("currency") || ["USD","EUR","GBP","CAD","JPY","AUD","INR","CNY"]);

  function rateHeader(value) {
    const raw = String(value ?? "").toUpperCase().replace(/\b(US|CA|AU|NZ|HK|SG)\$/g, "$1D");
    const text = heading(raw.replace(/\bIN\b/g, "")).replace(/\p{Sc}/gu, "");
    // Recognize "Price EUR", "cadRate" and "(GBP) per unit", even when
    // someone explicitly maps such a column to USD unit price.
    const first = text.slice(0,3).toUpperCase(), last = text.slice(-3).toUpperCase();
    const code = currencies.has(first) ? first : currencies.has(last) ? last : "";
    const label = !code ? text : code === first ? text.slice(3) : text.slice(0,-3);
    const foreign = !!(code && code !== "USD") || /\p{Sc}/u.test(raw.replaceAll("$","")) ||
      (raw.match(/\b[A-Z]{3}\b/g) || []).some(token => token !== "USD" && currencies.has(token));
    const recognized = /^(?:unitprice|unitrate|retailprice|hourlyrate|hourlyprice|(?:price|rate)(?:per(?:hour|unit))?)$/.test(label)
      || (!!code || /\p{Sc}/u.test(raw)) && /^(?:perunit|perhour|unit|hour|hr)$/.test(label);
    return {foreign, recognized, hourly: /hourly|perhour/.test(text) || /^(?:hour|hr)$/.test(label)};
  }

  // A USD price heading alone cannot override a conflicting currency on
  // the same row. Check every currency column, including repeated headings.
  function priceColumns(header, rateIndex) {
    const indices = header.flatMap((name,i) => currencyColumns.has(heading(name)) ? [i] : []);
    const { foreign, hourly } = rateHeader(header[rateIndex]);
    const usd = cells => !foreign && indices.every(i => String(cells[i] ?? "").trim().toUpperCase() === "USD");
    return { hourly, usd };
  }

  function guess(cells) {
    if (!Array.isArray(cells) || cells.length > maxColumns) throw new Error("Choose a header of up to 150 columns.");
    const names = cells.map(heading);
    const mapping = {};
    for (const [key, choices] of Object.entries(headers)) {
      const match = choices.find(choice => names.includes(choice));
      // Optional forecast dimensions do not change the mapping for legacy sheets.
      if (!match && (key === "subscription" || key === "month")) continue;
      const index = names.indexOf(match);
      // Duplicated headers need the user's choice of column.
      mapping[key] = index === names.lastIndexOf(match) ? index : -1;
    }
    if (mapping.rate < 0) {
      const prices = cells.map((c,i) => rateHeader(c).recognized ? i : -1).filter(i => i >= 0);
      if (prices.length === 1) mapping.rate = prices[0];
    }
    guessedHeaders.set(mapping, cells.slice());
    return mapping;
  }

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
    return convertRows(records, mapping, options, false);
  }

  function convertRows(records, mapping, options, list) {
    if (!Array.isArray(records) || !records.length || records.length > maxRows) {
      throw new RangeError("Import between 1 and 10000 data rows.");
    }
    const selected = columns(mapping);
    const head = options.header ?? guessedHeaders.get(mapping) ?? [];
    if (!Array.isArray(head) || head.length > maxColumns) throw new Error("Choose a header of up to 150 columns.");
    const names = head.map(heading);
    const price = priceColumns(head, mapping.rate);
    for (const key of ["subscription","month"]) {
      const labels=headers[key];
      if ((mapping[key] ?? -1)<0 && labels.some(label=>names.includes(label) && names.indexOf(label)!==names.lastIndexOf(label))) {
        throw new Error("Duplicate "+fields[key]+" columns. Choose the correct column before importing.");
      }
    }
    const evidence = ["quoteUntil","manualAt","quoteRef","bands"].flatMap(field=>
      names.flatMap((name,i)=>headers[field].includes(name) && i!==mapping[field] ? [{field,i}] : []));
    const lookupOnly = names.flatMap((name,i) => ["matchedmeterid","lookupcheckedutc","primarymeterregion"].includes(name) ? [i] : []);
    const now = Date.now();
    const usageHeading = names[mapping.usage];
    const explicitBasis = eachHeaders.includes(usageHeading) ? "each" :
      combinedHeaders.includes(usageHeading) ? "combined" : "";
    const hours = usageHeading?.includes("hours");
    const choice = options.usageBasis ?? "";
    if (!["", "each", "combined"].includes(choice)) throw Error("Choose each or combined for the usage basis.");
    let usageReview;
    const countsResources = ["instancecount","resourcecount","vmcount","count","instances"].includes(names[mapping.quantity]);
    // Components load after this file in the browser. A rough list has
    // its own match and count review in PlanSheet before any rows are added.
    const review = !list && (globalThis.PlanReview || require("./plan-review.js"));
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
        if (model.numericSyntax(field,value)) {
          const n = Number(value);
          if (n >= (whole ? 1 : 0) && n <= max) return n;
        }
        const range = whole ? "a whole number from 1 to " + max :
          "a number from 0 to " + max + " with up to " + (field === "rate" ? "nine" : "six") + " decimal places";
        const message = `${fields[field]} must be ${range}.`;
        if (field === "included") throw new Error(`Row ${number}. ${message}`);
        issues.push({ number, field, message });
        return null;
      }

      const label = values.service || fallbackService;
      const guide = match(label);
      const account = !list && guide === "Blob Storage" && !/blob/i.test(label);
      const service = account ? label : guide || label;
      const defaultUnit = !account && guide && guide !== "Custom meter" ? services[guide][0] : "";
      const unit = values.unit || defaultUnit || (list ? "unit" : "");
      let quantity = onePerRow ? 1 : numeric("quantity", 1_000_000);
      let usage = numeric("usage", 1_000_000_000);
      const included = numeric("included", 1_000_000_000);
      const rate = numeric("rate", 1_000_000);
      const source = values.source?.toLowerCase() || "manual";
      if (!["manual", "sample", "lookup", "missing"].includes(source) || (source === "missing" && rate !== null)) {
        throw new Error(`Row ${number}. Rate source must be manual, sample or lookup for a price, or missing for a blank price.`);
      }
      const issue = (field, message) => issues.push({number, field, message});
      const notUSD = rate !== null && !price.usd(cells);
      // A foreign amount must never reappear in a USD previous-price field.
      if (notUSD) issue("rate", "Price omitted. Confirm a USD price in the source file and use USD in every currency column.");
      if (account && !unit) {
        issue("unit", "A storage account can have several meters. Choose a service and confirm the billing unit.");
      } else if (!unit && (rate !== null || usage !== null || included)) {
        issue("unit", "Confirm the billing unit on the quote. No service guide identified this meter.");
      }
      const hourly = /(?:^|[- ])(?:hours?|hrs?|h)$/i.test(unit);
      const wrongUsage = hours && usage !== null && !hourly;
      if (wrongUsage) {
        issue("usage", "The source value of " + usage + " hours does not match the billing unit. Enter usage in the quoted unit.");
        usage = null;
      }
      const suppliedBasis = values.usageBasis?.toLowerCase() || "";
      if (suppliedBasis && !["each", "combined"].includes(suppliedBasis)) {
        throw Error(`Row ${number}. Usage basis must be each or combined.`);
      }
      if (explicitBasis && suppliedBasis && explicitBasis !== suppliedBasis) {
        throw Error(`Row ${number}. Usage basis conflicts with the usage column heading. Use Monthly usage for mixed readings.`);
      }
      const basis = suppliedBasis || explicitBasis || choice;
      const hourlyMismatch = price.hourly && !hourly;
      if (!notUSD && rate !== null && hourlyMismatch) {
        issue("rate", "An hourly price requires an hourly billing unit. Check the quoted rate.");
      }
      const countCheck = review && quantity !== null && (onePerRow || countsResources || !values.unit)
        && review.countCheck({service, unit});
      if (countCheck) {
        const origin = onePerRow ? "One per row may not apply." : "Review source count " + quantity + ".";
        issue("quantity", origin + " " + countCheck);
        quantity = null;
      }
      // A sheet-wide answer applies only to readings that lack their own basis.
      // Keep an ambiguous draft unpriced until the original data is re-read
      // with a selection, even when the first ambiguous row is far down a file.
      if (!explicitBasis && !suppliedBasis && quantity !== 1 && usage !== null) {
        usageReview ??= {count: 0, number, quantity, usage, unit, required: !choice};
        usageReview.count++;
        if (!choice) usage = null;
      }
      try {
        let row = {
          id: "row-" + number, name: values.name || "Resource",
          service, region: regions.canonical(values.region || ""), sku: values.sku || "", unit,
          ...(basis === "combined" ? {usageBasis: basis} : {}),
          subscription: values.subscription, month: values.month,
          meterId: values.meterId, scope: values.scope || undefined, bands: !notUSD && values.bands || undefined, quantity, usage, included, rate: notUSD ? null : rate,
          source: notUSD || rate === null ? "missing" : source
        };
        // A conflicting, duplicated or unmapped deadline must never silently
        // turn a dated quote into a perpetual rate. A manually mapped column
        // can still use a vendor-specific heading.
        if (row.source === "manual") {
          if (values.quoteRef) row.quoteRef = values.quoteRef;
          if (values.quoteUntil) row.quoteUntil = values.quoteUntil;
          if (values.manualAt) row.checkedAt = values.manualAt;
          for (const {field,i} of evidence) {
            const extra=String(cells[i] ?? "").trim();
            if (extra && extra !== values[field]) {
              if (field==="quoteUntil") throw Error("Check the mapped quote expiry and remove conflicting deadlines.");
              throw Error("Check the mapped "+fields[field]+" and remove conflicting quote columns.");
            }
          }
          if (lookupOnly.some(i => String(cells[i] ?? "").trim())) {
            throw Error("Clear the copied lookup evidence before supplying a manual quote.");
          }
        } else if (row.rate !== null && (values.quoteRef ||
            (values.quoteUntil && names[mapping.quoteUntil] !== "offerendsutc"))) {
          throw Error("Only manual rates can include quote terms.");
        }
        if (row.source === "lookup" || !unit || hourlyMismatch || (wrongUsage && !values.unit)) {
          row = model.holdPrice(row, "imported");
        }
        row = model.validateRow(row);
        if (row.source === "manual") {
          row = model.reviewPrices({rows:[row]}, now).rows[0];
          if (row.previousRate) issue("rate", row.previousRate.reason === "expired"
            ? "Quote expired. Verify a replacement rate and deadline." : "Manual entry time is in the future. Check this quote.");
        }
        // Derive names only after validation so a bad service is identified
        // by its original field, even when no name column was supplied.
        rows.push(values.name ? row : model.validateRow({ ...row, name: row.service + " " + number }));
      } catch (cause) {
        throw new Error(`Row ${number}. ${cause.message}`, { cause });
      }
    }
    return usageReview ? { rows, issues, usageReview } : { rows, issues };
  }

  // Workspace is ambiguous. These choices label custom meters. They do not
  // assert a particular billing unit, rate or charge.
  const workspaceChoices = Object.freeze(["API Center workspace", "API Management workspace", "Virtual Desktop workspace"]);

  function roughList(text, detailed = false) {
    const lines = text.split(/\r\n|\r|\n/);
    const records = [];
    for (const [i, raw] of lines.entries()) {
      if (!raw.trim()) continue;
      const parts = raw.trim().replace(/^[-*•]\s+/, "").split("|").map(value => value.trim());
      const [line, region = "", sku = "", unit = "", meterId = "", scope = "", subscription = "", month = ""] = parts;
      if (!line || parts.length > 8 || /[\t;]/.test(raw) || (parts.length === 1 && raw.includes(","))) {
        throw Error("Line " + (i+1) + ". Use count and service | region | SKU | billing unit | meter ID | pricing group | subscription | YYYY-MM, or switch to spreadsheet mode.");
      }
      const match = /^(\d+)(?:\s*[x×]\s+|\s+)(.+)$/i.exec(line);
      const service = match ? match[2].trim() : line;
      if (/^\d+(?![\d\p{L}])/u.test(service)) {
        throw Error("Line " + (i+1) + ". Use a service name with an optional count, or switch to spreadsheet mode.");
      }
      // A display label may be longer than a service key. Preserve it as
      // the resource name so it can be corrected without losing its neighbors.
      const long = service.length > 64;
      records.push({ number: i + 1, cells: [long ? "Custom meter" : service, match ? match[1] : "", long ? service : "", region, sku, unit, meterId, scope, subscription, month] });
    }
    const { rows, issues } = convertRows(records, { service: 0, quantity: 1, name: 2, region: 3, sku: 4, unit: 5, meterId: 6, scope: 7, subscription: 8, month: 9 }, {}, true);
    // Check the canonical services after alias matching. Keep preview metadata
    // separate so only validated plan fields make it into a saved row.
    const matches = records.map(({ number }, i) => ({
      ...(detailed ? { label: records[i].cells[2] || records[i].cells[0], suppliedUnit: records[i].cells[5] } : {}),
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

  globalThis.PlanImport = Object.freeze({ csv, isReport, visitCsv, guess, convert, fields, roughList, resolveMatch, workspaceChoices, priceColumns, evidenceField });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanImport;
})();
