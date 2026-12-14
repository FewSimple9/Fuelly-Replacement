/* CSV parsing and fill-up import mapping. Browser (window.Csv) and Node. */
(function (root) {
  'use strict';

  function detectDelimiter(text) {
    var first = text.split(/\r?\n/).find(function (l) { return l.trim(); }) || '';
    var best = ',', bestN = -1, inQ;
    [',', ';', '\t'].forEach(function (d) {
      var n = 0; inQ = false;
      for (var i = 0; i < first.length; i++) {
        var c = first[i];
        if (c === '"') inQ = !inQ; else if (c === d && !inQ) n++;
      }
      if (n > bestN) { bestN = n; best = d; }
    });
    return best;
  }

  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    var d = detectDelimiter(text), rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === d) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
    return { rows: rows, delimiter: d };
  }

  function norm(h) { return String(h).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  var SYN = {
    date: ['date', 'fuelupdate', 'filldate', 'fillupdate', 'datefilled', 'purchasedate', 'refueldate', 'fueldate'],
    odometer: ['odometer', 'odo', 'mileage', 'odometerreading', 'odometermi', 'currentodometer', 'odometermiles'],
    gallons: ['gallons', 'gal', 'gallonsfilled', 'volume', 'quantity', 'qty', 'fuelqty', 'fuelquantity', 'fuelgallons', 'fuelvolume', 'galsfilled'],
    ppg: ['price', 'costgallon', 'pricepergallon', 'ppg', 'pricegal', 'pricegallon', 'unitprice', 'costpergallon', 'fuelprice', 'pricepergal', 'priceunit'],
    total: ['total', 'totalcost', 'totalprice', 'cost', 'amount', 'totalamount', 'fuelcost', 'totalpaid', 'paid', 'totalspent', 'totalsale'],
    full: ['full', 'filledup', 'fulltank', 'filledtofull', 'tankfull', 'isfull', 'fulltankfill', 'filltofull'],
    partial: ['partial', 'partialfuelup', 'partialfillup', 'partialfill', 'ispartial'],
    missed: ['missed', 'missedprevious', 'missedfuelup', 'missedfillup', 'missedfill'],
    vehicle: ['vehicle', 'car', 'vehiclename'],
    type: ['type', 'entrytype', 'logtype'],
    note: ['notes', 'note', 'comment', 'comments', 'memo']
  };
  var FIELDS = ['date', 'odometer', 'gallons', 'ppg', 'total', 'full', 'partial', 'missed', 'vehicle', 'type', 'note'];

  function mapColumns(headers) {
    var map = {}, used = {};
    var n = headers.map(norm);
    FIELDS.forEach(function (f) {
      map[f] = -1;
      for (var s = 0; s < SYN[f].length; s++) {
        var i = n.indexOf(SYN[f][s]);
        if (i >= 0 && !used[i]) { map[f] = i; used[i] = true; break; }
      }
    });
    return map;
  }

  function listVehicles(rows, map) {
    if (map.vehicle < 0) return [];
    var latest = {};
    rows.forEach(function (r) {
      var n = String(r[map.vehicle] || '').trim(), d = parseDate(r[map.date]) || '';
      if (n && (latest[n] == null || d > latest[n])) latest[n] = d;
    });
    return Object.keys(latest).sort(function (a, b) { return latest[b].localeCompare(latest[a]); });
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function validYMD(y, m, d) {
    if (y < 1980 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return y + '-' + pad(m) + '-' + pad(d);
  }

  function parseDate(s) {
    s = String(s == null ? '' : s).trim();
    if (!s) return null;
    var m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (m) return validYMD(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/);
    if (m) {
      var a = +m[1], b = +m[2], y = +m[3];
      if (y < 100) y += 2000;
      if (a > 12 && b <= 12) return validYMD(y, b, a);
      return validYMD(y, a, b);
    }
    if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel serial date
      var n = Math.floor(+s);
      if (n > 20000 && n < 70000) {
        var dt = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
        return validYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      }
    }
    if (/[a-z]/i.test(s)) {
      var t = new Date(s);
      if (!isNaN(t)) return validYMD(t.getFullYear(), t.getMonth() + 1, t.getDate());
    }
    return null;
  }

  function parseNum(s) {
    s = String(s == null ? '' : s).replace(/[^0-9.,\-]/g, '');
    if (!s || s === '-') return null;
    var hasD = s.indexOf('.') >= 0, hasC = s.indexOf(',') >= 0;
    if (hasD && hasC) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (hasC) {
      if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, ''); else s = s.replace(',', '.');
    }
    var v = parseFloat(s);
    return isFinite(v) ? v : null;
  }

  function truthy(s) { return /^(1|true|yes|y|x|t|full)$/i.test(String(s == null ? '' : s).trim()); }

  function round(n, d) { var f = Math.pow(10, d); return Math.round((n + Number.EPSILON) * f) / f; }

  /* rows excludes the header. map is {field: columnIndex or -1}. */
  function rowsToFills(rows, map, opts) {
    opts = opts || {};
    var fills = [], errors = [], skipped = 0;
    rows.forEach(function (r, i) {
      var line = i + 2;
      function cell(f) { return map[f] >= 0 && r[map[f]] != null ? r[map[f]] : ''; }
      if (opts.vehicle != null && map.vehicle >= 0 && String(cell('vehicle')).trim() !== opts.vehicle) return;
      if (map.type >= 0 && String(cell('type')).trim() !== '' && !/gas|fuel|fill/i.test(cell('type'))) { skipped++; return; }
      var date = parseDate(cell('date')), odo = parseNum(cell('odometer')), gal = parseNum(cell('gallons'));
      if (!date) { errors.push({ line: line, msg: 'Unreadable date "' + cell('date') + '"' }); return; }
      if (!(odo > 0)) { errors.push({ line: line, msg: 'Missing odometer' }); return; }
      if (!(gal > 0)) { errors.push({ line: line, msg: 'Missing gallons' }); return; }
      var ppg = parseNum(cell('ppg')), total = parseNum(cell('total'));
      if (ppg != null && ppg <= 0) ppg = null;
      if (total != null && total <= 0) total = null;
      if (total == null && ppg != null) total = round(gal * ppg, 2);
      else if (ppg == null && total != null) ppg = round(total / gal, 3);
      var full = true;
      var missed = map.missed >= 0 ? truthy(cell('missed')) : false;
      if (map.full >= 0 && String(cell('full')).trim() !== '') {
        // Fuelly's "Filled Up" column: Full, Partial, or Reset (a gap: fuel was added but earlier history is unknown).
        if (/^reset$/i.test(String(cell('full')).trim())) { full = true; missed = true; } else full = truthy(cell('full'));
      }
      if (map.partial >= 0 && truthy(cell('partial'))) full = false;
      fills.push({ date: date, odometer: odo, gallons: gal, ppg: ppg, total: total, full: full, missed: missed,
                   note: String(cell('note') || '').trim() });
    });
    return { fills: fills, errors: errors, skipped: skipped };
  }

  var api = { listVehicles: listVehicles, parseCSV: parseCSV, mapColumns: mapColumns, parseDate: parseDate, parseNum: parseNum,
              rowsToFills: rowsToFills, FIELDS: FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Csv = api;
})(typeof self !== 'undefined' ? self : this);
