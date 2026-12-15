// Local CSV interchange for the fleet estimator. No file or network access.
(function () {
  "use strict";

  const COLUMNS = ["Name", "Servers", "Hours", "DiskGB", "OutboundGB"];
  const MAX_ROWS = 500;
  const MAX_BYTES = 1024 * 1024;
  const CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

  function formulaLike(value) {
    return /^[=+@-]/.test(value.normalize("NFKC").trimStart());
  }

  function fields(line, number) {
    if (CONTROL.test(line)) {
      throw new Error(`Line ${number} contains a control character.`);
    }
    // A quoted field can contain commas and doubled quotes. The sticky
    // match must consume the next field and its separator without gaps.
    const field = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
    const values = [];
    while (true) {
      const match = field.exec(line);
      if (!match) {
        throw new Error(`Line ${number} has invalid CSV quoting. Keep each workload on one line.`);
      }
      const value = match[1] === undefined ? match[2] : match[1].replace(/""/g, '"');
      values.push(value.trim());
      if (match[3] === "") return values;
      if (values.length === COLUMNS.length) {
        throw new Error(`Line ${number} has too many columns. Expected ${COLUMNS.length}.`);
      }
    }
  }

  function integer(value, line, label, min, max) {
    const n = Number(value);
    if (!/^[0-9]+$/.test(value) || n < min || n > max) {
      throw new Error(`Line ${line} needs a whole number from ${min} to ${max} for ${label}.`);
    }
    return n;
  }

  function parse(text) {
    if (typeof text !== "string") throw new TypeError("Expected CSV text.");
    if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
      throw new RangeError("CSV files must be at most 1 MB.");
    }
    // Line breaks are forbidden in all input fields, including quoted names.
    // Bound the split even for a file made entirely of newlines.
    const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/, MAX_ROWS + 3);
    if (lines.at(-1) === "") lines.pop();
    if (lines.length > MAX_ROWS + 1) throw new RangeError(`Import at most ${MAX_ROWS} workloads.`);
    if (!lines.length) throw new Error("The CSV file is empty.");

    const header = fields(lines[0], 1).map(value => value.toLowerCase());
    if (new Set(header).size !== header.length) throw new Error("Duplicate CSV column names.");
    const positions = COLUMNS.map(label => {
      const index = header.indexOf(label.toLowerCase());
      if (index < 0) throw new Error(`Missing CSV column ${label}.`);
      return index;
    });
    if (lines.length === 1) throw new Error("Add at least one workload below the header.");

    const names = new Set();
    return lines.slice(1).map((line, i) => {
      const number = i + 2;
      const cells = fields(line, number);
      if (cells.length !== COLUMNS.length) {
        throw new Error(`Line ${number} needs ${COLUMNS.length} columns.`);
      }
      const [name, servers, hours, disk, data] = positions.map(index => cells[index]);
      if (!/^.{1,80}$/u.test(name) || formulaLike(name)) {
        throw new Error(`Line ${number} needs a name of 1–80 characters that does not start with =, +, - or @.`);
      }
      const key = name.toLowerCase();
      if (names.has(key)) throw new Error(`Line ${number} repeats a workload name.`);
      names.add(key);
      return {
        name,
        servers: integer(servers, number, "Servers", 1, 10000),
        hours: integer(hours, number, "Hours", 0, 744),
        disk: integer(disk, number, "DiskGB", 0, 100000),
        data: integer(data, number, "OutboundGB", 0, 1000000000)
      };
    });
  }

  function template() {
    return [
      COLUMNS.join(","),
      "Storefront web,6,730,128,1200",
      "Invoice workers,12,176,64,90",
      "Reporting database,2,730,1024,240",
      ""
    ].join("\r\n");
  }

  function cell(value) {
    if (typeof value === "number") return String(value);
    // The report can also be generated from manually entered workloads.
    const text = String(value).replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " ");
    const safe = formulaLike(text) ? "'" + text : text;
    return /[",]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  }

  // Format the integer digits directly, preserving cents even at large totals.
  function usd(cents) {
    const digits = String(cents).padStart(3, "0");
    return digits.slice(0, -2) + "." + digits.slice(-2);
  }

  function exportReport(result, rates, status = "Unchecked", source = "") {
    const rows = [[
      ...COLUMNS, "ServerHours", "TotalDiskGB", "USDPerServerHour",
      "USDPerDiskGBMonth", "USDPerBilledGB", "FleetAllowanceGB",
      "AllowanceUsedGB", "BilledGB", "ComputeUSD", "StorageUSD",
      "TransferUSD", "MonthlyUSD", "AnnualUSD", "RateStatus", "ComputeSource"
    ]];
    const prices = [
      rates.compute.toFixed(6), rates.storage.toFixed(6), rates.transfer.toFixed(6), rates.included
    ];
    function amounts(line, outbound) {
      return [
        ...prices, outbound - line.billedGB, line.billedGB,
        usd(line.compute), usd(line.storage), usd(line.transfer), usd(line.total), usd(line.annual),
        status, source
      ];
    }
    for (const line of result.lines) {
      rows.push([
        line.name, line.servers, line.hours, line.disk, line.data,
        line.servers * line.hours, line.servers * line.disk, ...amounts(line, line.data)
      ]);
    }
    // Per-server hours and disk sizes have no additive fleet total.
    rows.push([
      "TOTAL", result.serverCount, "", "", result.dataGB,
      result.serverHours, result.diskGB, ...amounts(result, result.dataGB)
    ]);
    return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  globalThis.FleetCSV = Object.freeze({ parse, exportReport, template });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.FleetCSV;
})();
