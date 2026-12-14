// Imports a real Fuelly export and compares our MPG with Fuelly's own MPG column.
const fs = require('fs'), C = require('../calc.js'), S = require('../csv.js');
const text = fs.readFileSync(process.argv[2], 'utf8');
const p = S.parseCSV(text), map = S.mapColumns(p.rows[0]), body = p.rows.slice(1);
console.log('map', map, 'vehicles', S.listVehicles(body, map));
for (const v of S.listVehicles(body, map)) {
  const r = S.rowsToFills(body, map, { vehicle: v });
  const fills = r.fills.map((f, i) => ({ ...f, id: 'x' + i, created: i }));
  const a = C.analyze(fills);
  const col = p.rows[0].indexOf('MPG'), dcol = map.date, ocol = map.odometer, vcol = map.vehicle;
  const ref = {}; body.filter(r => r[vcol] === v).forEach(r => ref[S.parseDate(r[dcol]) + '|' + S.parseNum(r[ocol])] = +r[col]);
  let diffs = 0, n = 0, maxd = 0;
  a.sorted.forEach(f => { const i = a.byId[f.id], k = f.date + '|' + f.odometer, fm = ref[k];
    if (i.mpg != null) { n++; const d = Math.abs(i.mpg - fm); maxd = Math.max(maxd, d); if (d > 0.06) { diffs++; console.log('  diff', k, i.mpg.toFixed(2), 'vs fuelly', fm, f.full ? '' : 'partial'); } }
    else if (fm > 0) console.log('  fuelly has MPG, we do not:', k, fm); });
  console.log(v, 'fills', fills.length, 'errors', r.errors.length, 'mpg points', n, 'mismatches', diffs, 'max diff', maxd.toFixed(3));
}
