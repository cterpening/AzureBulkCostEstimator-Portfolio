'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate, calculateFleet, presets, rates } = require('./docs/model.js');

const minimum = { servers: 1, hours: 0, disk: 0, data: 0 };
const maximum = { servers: 10000, hours: 744, disk: 100000, data: 1000000000 };
const maxPrices = { compute: 1000, storage: 1000, transfer: 1000, included: 0 };

test('production totals use per-server compute and disk, with all amounts in cents', () => {
  assert.deepEqual(calculate(presets.production), {
    compute: 172800,
    storage: 12000,
    transfer: 25800,
    total: 210600,
    annual: 2527200,
    billedGB: 4300,
  });
});

test('a single estimate includes 500 GB independent of server count', () => {
  for (const servers of [1, 12, 100]) {
    for (const [data, billedGB] of [[499, 0], [500, 0], [501, 1], [1001, 501]]) {
      const result = calculate({ ...presets.pilot, servers, data });
      assert.equal(result.billedGB, billedGB);
      assert.equal(result.transfer, billedGB * 6);
    }
  }
});

test('all usage and price limits are inclusive', () => {
  const zero = { compute: 0, storage: 0, transfer: 0, included: 1000000000 };
  assert.deepEqual(calculate(minimum), {
    compute: 0, storage: 0, transfer: 0, total: 0, annual: 0, billedGB: 0,
  });
  assert.deepEqual(calculate(maximum, zero), calculate(minimum));
  assert.deepEqual(calculate(maximum, maxPrices), {
    compute: 744000000000, storage: 100000000000000, transfer: 100000000000000,
    total: 200744000000000, annual: 2408928000000000, billedGB: 1000000000,
  });
});

test('custom prices round each category half up after multiplying by usage', () => {
  const unit = { servers: 1, hours: 1, disk: 1, data: 1 };
  const prices = { compute: 1.005, storage: 0.004999, transfer: 0.005001, included: 0 };
  assert.deepEqual(calculate(unit, prices), {
    compute: 101, storage: 0, transfer: 1, total: 102, annual: 1224, billedGB: 1,
  });
  const tiny = { compute: 0.000001, storage: 0.000001, transfer: 0.000001, included: 1 };
  assert.deepEqual(calculate({ ...unit, servers: 5000, data: 5000 }, tiny), {
    compute: 1, storage: 1, transfer: 0, total: 2, annual: 24, billedGB: 4999,
  });
});

test('microdollar products above the safe integer limit round exactly', () => {
  const prices = { ...rates, transfer: 999.999999, included: 0 };
  // The first product ends in 4,999 microdollars, just below a half cent.
  assert.equal(calculate({ ...minimum, data: 999995001 }, prices).transfer, 99999500000000);
  assert.equal(calculate({ ...minimum, data: 999995000 }, prices).transfer, 99999499900001);
});

test('an absent or invalid workload is rejected', () => {
  for (const value of [undefined, null, false, '1', 1, [], {}]) {
    assert.throws(() => calculate(value), TypeError);
  }
});

for (const [field, below, above] of [
  ['servers', 0, 10001],
  ['hours', -1, 745],
  ['disk', -1, 100001],
  ['data', -1, 1000000001],
]) {
  test(`${field} must be present and an integer in range`, () => {
    const incomplete = { ...presets.peak };
    delete incomplete[field];
    assert.throws(() => calculate(incomplete), TypeError);
    for (const value of [undefined, null, '2', true, 1.5, NaN, Infinity]) {
      assert.throws(() => calculate({ ...presets.peak, [field]: value }), TypeError);
    }
    for (const value of [below, above]) {
      assert.throws(() => calculate({ ...presets.peak, [field]: value }), RangeError);
    }
  });
}

test('custom rates must be complete and numeric with at most six decimal places', () => {
  for (const invalid of [null, '1', [], {}, false]) {
    assert.throws(() => calculate(minimum, invalid), TypeError);
  }
  for (const field of ['compute', 'storage', 'transfer', 'included']) {
    const incomplete = { ...rates };
    delete incomplete[field];
    assert.throws(() => calculate(minimum, incomplete), TypeError);
    for (const value of [null, undefined, true, '1', NaN, Infinity]) {
      assert.throws(() => calculate(minimum, { ...rates, [field]: value }), TypeError);
    }
    const outOfRange = field === 'included' ? [-1, 1000000001] : [-0.000001, 1000.000001, 0.1234567];
    for (const value of outOfRange) {
      assert.throws(() => calculate(minimum, { ...rates, [field]: value }), RangeError);
    }
  }
  assert.throws(() => calculate(minimum, { ...rates, included: 0.5 }), TypeError);
});

test('fleet totals include one transfer allowance allocated in input order', () => {
  const web = { name: 'Web', servers: 2, hours: 100, disk: 25, data: 400 };
  const worker = { name: 'Worker', servers: 1, hours: 10, disk: 10, data: 150 };
  const cold = { ...minimum, name: 'Cold', data: 10 };
  const rows = [Object.freeze({ ...web, name: ' Web ' }), worker, cold];
  assert.deepEqual(calculateFleet(rows), {
    compute: 5040, storage: 240, transfer: 360, billedGB: 60, total: 5640, annual: 67680,
    serverCount: 4, serverHours: 210, diskGB: 60, dataGB: 560,
    lines: [
      { ...web, compute: 4800, storage: 200, transfer: 0, billedGB: 0, total: 5000, annual: 60000 },
      { ...worker, compute: 240, storage: 40, transfer: 300, billedGB: 50, total: 580, annual: 6960 },
      { ...cold, compute: 0, storage: 0, transfer: 60, billedGB: 10, total: 60, annual: 720 },
    ],
  });
  const reordered = calculateFleet([worker, web, cold]);
  assert.deepEqual(reordered.lines.map(line => line.billedGB), [0, 50, 10]);
  assert.equal(reordered.total, 5640);
});

test('fleet totals sum individually rounded charges with custom rates', () => {
  const prices = { compute: 0.005, storage: 0.004999, transfer: 0.005, included: 1 };
  const unit = { servers: 1, hours: 1, disk: 1, data: 1 };
  const fleet = calculateFleet(['a', 'b', 'c'].map(name => ({ ...unit, name })), prices);
  assert.equal(fleet.compute, 3);
  assert.equal(fleet.storage, 0);
  assert.equal(fleet.transfer, 2);
  assert.equal(fleet.total, 5);
  assert.equal(fleet.annual, 60);
  assert.deepEqual(fleet.lines.map(line => line.total), [1, 2, 2]);
});

test('fleets require 1 to 500 rows with valid usage', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ name: String(i), ...maximum }));
  assert.equal(calculateFleet(rows).serverCount, 5000000);
  assert.equal(calculateFleet([rows[0]]).total, calculate(maximum).total);
  assert.throws(() => calculateFleet([]), RangeError);
  assert.throws(() => calculateFleet([...rows, { name: 'extra', ...minimum }]), RangeError);
  assert.throws(() => calculateFleet(null), TypeError);
  assert.throws(() => calculateFleet([rows[0]], { ...rates, compute: -1 }), RangeError);
  assert.throws(() => calculateFleet([rows[0], null]), /Row 2/);
  assert.throws(() => calculateFleet([rows[0], { ...rows[1], hours: 745 }]), /Row 2 hours/);
});

test('fleet names must be nonempty and unique after trimming and ignoring case', () => {
  assert.throws(() => calculateFleet([minimum]), TypeError);
  for (const name of [null, 1, ' ', '', false]) {
    assert.throws(() => calculateFleet([{ ...minimum, name }]), TypeError);
  }
  const duplicate = [' Web ', 'web'].map(name => ({ ...minimum, name }));
  assert.throws(() => calculateFleet(duplicate), /Row 2.*duplicate/);
});

test('an unsafe annual or monthly aggregate is rejected', () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ name: String(i), ...maximum }));
  assert.equal(calculateFleet(rows.slice(0, 3), maxPrices).annual, 7226784000000000);
  assert.throws(() => calculateFleet(rows.slice(0, 4), maxPrices), /safe integer/);
  assert.throws(() => calculateFleet(rows, maxPrices), /safe integer/);
});
