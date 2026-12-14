const assert = require('assert');
const C = require('../calc.js'), S = require('../csv.js');
let id = 0;
const F = (date, odometer, gallons, full = true, extra = {}) => ({ id: 'f' + (++id), date, odometer, gallons, ppg: 3, total: +(gallons * 3).toFixed(2), full, ...extra });
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, a + ' vs ' + b);

// basic: first fill is baseline, no mpg
let a = C.analyze([F('2026-01-01', 1000, 10), F('2026-01-10', 1300, 10), F('2026-01-20', 1640, 10)]);
assert.equal(a.segments.length, 2); near(a.segments[0].mpg, 30); near(a.segments[1].mpg, 34);
assert(a.byId.f1.baseline);

// partial fills: gallons are summed up to the next full fill
a = C.analyze([F('2026-02-01', 2000, 10), F('2026-02-05', 2100, 4, false), F('2026-02-10', 2300, 6)]);
assert.equal(a.segments.length, 1); near(a.segments[0].mpg, 300 / 10); near(a.segments[0].gallons, 10);

// missed fill-up breaks the chain
a = C.analyze([F('2026-03-01', 3000, 10), F('2026-03-09', 3600, 10, true, { missed: true }), F('2026-03-20', 3900, 10)]);
assert.equal(a.segments.length, 1); near(a.segments[0].mpg, 30);

// partial before first full is ignored
a = C.analyze([F('2026-04-01', 100, 3, false), F('2026-04-02', 200, 10), F('2026-04-10', 500, 10)]);
assert.equal(a.segments.length, 1); near(a.segments[0].mpg, 30);

// out of order entry is sorted by odometer
a = C.analyze([F('2026-05-10', 700, 10), F('2026-05-01', 400, 10), F('2026-05-20', 1000, 10)]);
assert.equal(a.segments.length, 2);

// stats
const fills = [F('2026-11-01', 1000, 10), F('2026-11-10', 1300, 10), F('2026-12-01', 1500, 10)];
let st = C.stats(fills, '2026-12-14');
near(st.avg, 500 / 20); near(st.best.mpg, 30); near(st.worst.mpg, 20);
near(st.costPerMile, 60 / 500); near(st.thisMonth, 30); assert.equal(st.months.length, 12);
near(st.avgMonthly, 60);

// reconcile
assert.deepEqual(C.reconcile(10, 3.5, 0, 'ppg'), { ppg: 3.5, total: 35 });
assert.deepEqual(C.reconcile(8, 0, 30, 'total'), { ppg: 3.75, total: 30 });

assert.equal(C.solve(0, 3.5, 35, 'gal'), 10); assert.equal(C.solve(10, 0, 35, 'ppg'), 3.5); assert.equal(C.solve(10, 3.5, 0, 'total'), 35);
// csv
let p = S.parseCSV('fuelup_date,odometer,gallons,price,city,notes,missed_fuelup,partial_fuelup\r\n2024-01-05,"12,000",10.5,$3.299,"Town, ST","a ""q""",0,0\r\n1/15/24,12300,9,3.1,,,0,1\r\n');
assert.equal(p.rows.length, 3);
let map = S.mapColumns(p.rows[0]);
assert.equal(map.date, 0); assert.equal(map.ppg, 3); assert.equal(map.partial, 7); assert.equal(map.missed, 6);
let r = S.rowsToFills(p.rows.slice(1), map);
assert.equal(r.errors.length, 0); assert.equal(r.fills[0].odometer, 12000); near(r.fills[0].total, 34.64);
assert.equal(r.fills[0].note, 'a "q"'); assert.equal(r.fills[1].full, false); assert.equal(r.fills[1].date, '2024-01-15');
assert.equal(S.parseDate('45000'), '2023-03-15'); assert.equal(S.parseDate('15/1/2024'), '2024-01-15');
assert.equal(S.parseDate('Jan 5, 2024'), '2024-01-05'); assert.equal(S.parseNum('1.234,56'), 1234.56);
p = S.parseCSV('Date;Odometer;Gallons;Total Cost\n05.01.2024;1000;10;35,50'); assert.equal(p.delimiter, ';');
r = S.rowsToFills(p.rows.slice(1), S.mapColumns(p.rows[0])); near(r.fills[0].total, 35.5); near(r.fills[0].ppg, 3.55);
console.log('all tests passed');
