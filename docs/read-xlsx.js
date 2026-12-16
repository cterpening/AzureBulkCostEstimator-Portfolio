// Read cell values from ordinary XLSX files in memory. No formula execution,
// HTML rendering, link following, filesystem extraction or network access.
(() => {
  "use strict";

  const MiB = 1024 * 1024;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let n = 0; n < 8; n++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });
  function check(ok, problem = "Invalid or unsupported XLSX file. Save it as an unencrypted .xlsx workbook.") {
    if (!ok) throw new Error(problem);
  }

  // Read the central directory, then only inflate the parts the importer uses.
  // Limit both the sizes declared in the ZIP and the actual decompressed bytes.
  function archive(buffer) {
    const size = buffer.byteLength;
    check(size <= 25 * MiB, "Use an XLSX file of at most 25 MiB.");
    const view = new DataView(buffer);
    const u16 = i => view.getUint16(i, true);
    const u32 = i => view.getUint32(i, true);
    const bytes = (i, n) => new Uint8Array(buffer, i, n);
    let end = size - 22;
    while (end >= Math.max(0, size - 65557) && u32(end) !== 0x06054b50) end--;
    check(end >= Math.max(0, size - 65557) && end + 22 + u16(end + 20) === size);
    const count = u16(end + 10), start = u32(end + 16);
    check(!u32(end + 4) && u16(end + 8) === count && count <= 1024 && start + u32(end + 12) === end);
    const parts = new Map();
    let pos = start, total = 0;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50);
      const flags = u16(pos + 8), method = u16(pos + 10), crc = u32(pos + 16);
      const compressed = u32(pos + 20), length = u32(pos + 24);
      const n = u16(pos + 28), local = u32(pos + 42);
      check(!(flags & ~0x080e) && (method === 0 || method === 8) && !u16(pos + 34));
      total += length;
      check(length <= 64 * MiB && total <= 96 * MiB, "The expanded workbook is too large.");
      check(n && n <= 512 && pos + 46 + n <= end);
      const name = decoder.decode(bytes(pos + 46, n));
      check(!parts.has(name) && !/(^\/|(^|\/)\.{1,2}(\/|$)|[\\:\x00-\x1f])/.test(name));
      check(!/(?:^|\/)(?:vbaProject\.bin|activeX|macrosheets|externalLinks|embeddings|connections\.xml)(?:\/|$)/i.test(name),
        "Remove macros, linked data and embedded content before importing.");
      check(local + 30 + n <= start && u32(local) === 0x04034b50 && u16(local + 6) === flags &&
        u16(local + 8) === method && u16(local + 26) === n && decoder.decode(bytes(local + 30, n)) === name);
      // When a data descriptor follows the body, the local sizes may be zero.
      if (!(flags & 8)) {
        check(u32(local + 14) === crc && u32(local + 18) === compressed && u32(local + 22) === length);
      }
      const offset = local + 30 + n + u16(local + 28);
      check(offset + compressed <= start && (method || compressed === length));
      parts.set(name, { offset, compressed, method, length, crc });
      pos += 46 + n + u16(pos + 30) + u16(pos + 32);
    }
    check(pos === end);

    async function xml(path, root) {
      const entry = parts.get(path);
      check(entry);
      const { offset, compressed, method, length, crc } = entry;
      let data = bytes(offset, compressed);
      if (method === 8) {
        check(typeof DecompressionStream === "function", "Use a current browser to import XLSX files.");
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        data = new Uint8Array(length);
        let written = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            check(written + value.length <= length);
            data.set(value, written);
            written += value.length;
          }
          check(written === length);
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      let sum = -1;
      for (const byte of data) sum = (sum >>> 8) ^ crcTable[(sum ^ byte) & 255];
      check((~sum >>> 0) === crc, "Corrupt XLSX file. Save a fresh copy and try again.");
      const text = decoder.decode(data);
      check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text));
      const document = new DOMParser().parseFromString(text, "application/xml");
      check(document.documentElement.localName === root && !document.getElementsByTagName("parsererror").length);
      return document.documentElement;
    }
    return { parts, xml };
  }

  function child(node, name) {
    for (const element of node.children) if (element.localName === name) return element;
  }
  function richText(node) {
    let value = "";
    for (const part of node.children) {
      if (part.localName === "t") value += part.textContent;
      if (part.localName === "r") value += child(part, "t")?.textContent || "";
    }
    return value.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  function valueOf(cell, strings) {
    if (child(cell, "f")) return "=formula"; // never use a formula's cached result
    const type = cell.getAttribute("t") || "n";
    if (type === "e") return "#ERROR";
    const text = child(cell, "v")?.textContent || "";
    if (type === "inlineStr") {
      const inline = child(cell, "is");
      return inline ? richText(inline) : "";
    }
    if (!text) return "";
    if (type === "s") {
      check(/^\d+$/.test(text) && Number(text) < strings.length, "Invalid shared string index.");
      return strings[Number(text)];
    }
    if (type === "b") return text === "1" ? "TRUE" : "FALSE";
    check(["n", "str", "d"].includes(type), "Unsupported cell type.");
    // Some writers serialize 0.07 as 0.07000000000000001. Accept only
    // floating-point noise within an ulp, never round genuine extra precision.
    if (type === "n" && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
      const n = Number(text), candidate = Number(n.toFixed(9));
      if (n > 0 && n <= 1e9 && Math.abs(n - candidate) <= Math.min(Number.EPSILON * n, 1e-10)) {
        return candidate < 0.000001 ? candidate.toFixed(9).replace(/0+$/, "") : String(candidate);
      }
    }
    // Excel often stores tiny rates such as 0.000001 in exponential notation.
    if (type === "n" && /e/i.test(text) && Number.isFinite(Number(text)) && Number(text) !== 0) {
      return String(Number(text));
    }
    return text;
  }
  function records(sheet, strings) {
    const data = child(sheet, "sheetData"), rows = [];
    check(data, "Missing worksheet data.");
    let previous = 0;
    for (const row of data.children) {
      if (row.localName !== "row") continue;
      const number = row.hasAttribute("r") ? Number(row.getAttribute("r")) : previous + 1;
      check(Number.isInteger(number) && number > previous && number <= 1048576, "Invalid worksheet row order.");
      previous = number;
      const cells = [];
      let column = 0;
      for (const cell of row.children) {
        if (cell.localName !== "c") continue;
        if (cell.hasAttribute("r")) {
          const ref = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(cell.getAttribute("r"));
          check(ref && Number(ref[2]) === number, "Invalid worksheet cell reference.");
          let next = 0;
          for (const letter of ref[1]) next = next * 26 + letter.charCodeAt(0) - 64;
          check(next > column && next <= 16384, "Invalid worksheet column order.");
          column = next;
        } else column++;
        const value = valueOf(cell, strings);
        check(value.length <= 32767, "A worksheet cell exceeds the Excel text limit.");
        if (!value.trim()) continue;
        check(number <= 10050 && column <= 150, "Keep the data within the first 10,050 rows and 150 columns.");
        while (cells.length < column - 1) cells.push("");
        cells.push(value);
      }
      if (cells.length) rows.push({ number, cells });
    }
    return rows;
  }

  async function open(buffer) {
    const { parts, xml } = archive(buffer);
    const types = await xml("[Content_Types].xml", "Types");
    const ordinary = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    check(Array.from(types.children).some(n => n.getAttribute("PartName") === "/xl/workbook.xml" &&
      n.getAttribute("ContentType") === ordinary), "Use an ordinary .xlsx workbook without macros.");
    const paths = new Map();
    for (const name of parts.keys()) {
      if (!name.endsWith(".rels")) continue;
      const links = await xml(name, "Relationships");
      for (const link of links.children) {
        const target = link.getAttribute("Target") || "";
        check((link.getAttribute("TargetMode") || "Internal") === "Internal" && !/^(?:[a-z]+:|\/\/)|\\/i.test(target),
          "Remove external links from the workbook before importing.");
        if (name !== "xl/_rels/workbook.xml.rels" || !link.getAttribute("Type")?.endsWith("/worksheet")) continue;
        const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
        const id = link.getAttribute("Id");
        check(/^xl\/worksheets\/[^/]+\.xml$/.test(path) && parts.has(path) && id && !paths.has(id));
        paths.set(id, path);
      }
    }
    const workbook = await xml("xl/workbook.xml", "workbook");
    const list = child(workbook, "sheets"), sheets = new Map();
    check(list);
    for (const sheet of list.children) {
      const id = Array.from(sheet.attributes).find(a => a.localName === "id")?.value;
      const name = sheet.getAttribute("name");
      if (!paths.has(id)) continue; // skip chart sheets
      check(name && !sheets.has(name));
      sheets.set(name, paths.get(id));
    }
    check(sheets.size, "No worksheets found.");
    const strings = [];
    if (parts.has("xl/sharedStrings.xml")) {
      const table = await xml("xl/sharedStrings.xml", "sst");
      for (const item of table.children) if (item.localName === "si") strings.push(richText(item));
    }
    async function read(name) {
      check(sheets.has(name), "Select a worksheet from this workbook.");
      return records(await xml(sheets.get(name), "worksheet"), strings);
    }
    return { sheets: [...sheets.keys()], read };
  }
  globalThis.ReadXlsx = Object.freeze({ open });
})();
