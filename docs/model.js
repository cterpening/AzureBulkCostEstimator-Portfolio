(() => {
  'use strict';

  const presets = Object.freeze({
    pilot: Object.freeze({ servers: 3, hours: 180, disk: 100, data: 350 }),
    production: Object.freeze({ servers: 12, hours: 600, disk: 250, data: 4800 }),
    peak: Object.freeze({ servers: 48, hours: 744, disk: 1000, data: 24000 }),
  });

  // Fictional USD rates per server-hour, GB-month of disk and GB transferred.
  // One monthly transfer allowance in GB applies to the entire estimate.
  const rates = Object.freeze({
    compute: 0.24,
    storage: 0.04,
    transfer: 0.06,
    included: 500,
  });

  function requireObject(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError(`${label} must be an object.`);
    }
  }

  function fieldValue(object, field) {
    return Object.prototype.hasOwnProperty.call(object, field) ? object[field] : undefined;
  }

  function integer(object, field, min, max, label) {
    const value = fieldValue(object, field);
    if (!Number.isInteger(value)) {
      throw new TypeError(`${label} ${field} must be an integer.`);
    }
    if (value < min || value > max) {
      throw new RangeError(`${label} ${field} must be between ${min} and ${max}.`);
    }
    return value;
  }

  function readUsage(inputs, label) {
    requireObject(inputs, label);
    return {
      servers: integer(inputs, 'servers', 1, 10000, label),
      hours: integer(inputs, 'hours', 0, 744, label),
      disk: integer(inputs, 'disk', 0, 100000, label),
      data: integer(inputs, 'data', 0, 1000000000, label),
    };
  }

  function readRates(customRates) {
    requireObject(customRates, 'Rates');
    const price = { included: integer(customRates, 'included', 0, 1000000000, 'Rates') };
    for (const field of ['compute', 'storage', 'transfer']) {
      const value = fieldValue(customRates, field);
      if (!Number.isFinite(value)) {
        throw new TypeError(`The ${field} rate must be a finite number.`);
      }
      const micros = Math.round(value * 1000000);
      if (value < 0 || value > 1000 || micros / 1000000 !== value) {
        throw new RangeError(`The ${field} rate must be 0 to 1000 USD with up to 6 decimal places.`);
      }
      price[field] = BigInt(micros);
    }
    return price;
  }

  // Round each category on each row once, half up. A cent is 10,000 microdollars.
  function cents(units, unitMicros) {
    return Number((BigInt(units) * unitMicros + 5000n) / 10000n);
  }

  function summarize(compute, storage, transfer, billedGB) {
    const total = compute + storage + transfer;
    const annual = total * 12;
    // All charges are nonnegative, so the annual amount bounds every subtotal.
    if (!Number.isSafeInteger(annual)) {
      throw new RangeError('The estimate exceeds the safe integer range for cents.');
    }
    return { compute, storage, transfer, total, annual, billedGB };
  }

  function priceRow({ servers, hours, disk, data }, price, remaining = price.included) {
    const billedGB = Math.max(0, data - remaining);
    return summarize(
      cents(servers * hours, price.compute),
      cents(servers * disk, price.storage),
      cents(billedGB, price.transfer),
      billedGB,
    );
  }

  function calculate(inputs, customRates = rates) {
    return priceRow(readUsage(inputs, 'Workload'), readRates(customRates));
  }

  // Allocate the allowance in input order and sum rounded row charges, so the
  // displayed lines always reconcile with the fleet totals down to the cent.
  function calculateFleet(rows, customRates = rates) {
    if (!Array.isArray(rows)) {
      throw new TypeError('Expected an array of workloads.');
    }
    if (rows.length < 1 || rows.length > 500) {
      throw new RangeError('A fleet must contain 1 to 500 workloads.');
    }

    const price = readRates(customRates);
    const names = new Set();
    const lines = [];
    let remaining = price.included;
    let compute = 0, storage = 0, transfer = 0, billedGB = 0;
    let serverCount = 0, serverHours = 0, diskGB = 0, dataGB = 0;

    for (const [index, row] of rows.entries()) {
      const label = `Row ${index + 1}`;
      const usage = readUsage(row, label);
      const rawName = fieldValue(row, 'name');
      if (typeof rawName !== 'string' || !rawName.trim()) {
        throw new TypeError(`${label} needs a workload name.`);
      }
      const name = rawName.trim();
      const key = name.toLowerCase();
      if (names.has(key)) {
        throw new RangeError(`${label} has a duplicate workload name.`);
      }
      names.add(key);

      const amounts = priceRow(usage, price, remaining);
      remaining = Math.max(0, remaining - usage.data);
      lines.push({ name, ...usage, ...amounts });
      serverCount += usage.servers;
      serverHours += usage.servers * usage.hours;
      diskGB += usage.servers * usage.disk;
      dataGB += usage.data;
      compute += amounts.compute;
      storage += amounts.storage;
      transfer += amounts.transfer;
      billedGB += amounts.billedGB;
    }

    return {
      ...summarize(compute, storage, transfer, billedGB),
      lines, serverCount, serverHours, diskGB, dataGB,
    };
  }

  globalThis.CostModel = Object.freeze({ calculate, calculateFleet, presets, rates });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = globalThis.CostModel;
  }
})();
