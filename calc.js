/* Pure calculation logic. Works in the browser (window.Calc) and in Node (tests). */
(function (root) {
  'use strict';

  function round(n, d) { var f = Math.pow(10, d); return Math.round((n + Number.EPSILON) * f) / f; }

  function sortFills(fills) {
    return fills.slice().sort(function (a, b) {
      return (a.odometer - b.odometer) || String(a.date).localeCompare(String(b.date)) || ((a.created || 0) - (b.created || 0));
    });
  }

  /*
   * MPG is only computed between two full-tank fills. Gallons from any partial
   * fills in between are added to the later full fill's gallons. A fill marked
   * "missed" (a previous fill-up was not logged) breaks the chain, so nothing
   * before it is used for the next segment.
   */
  function analyze(fills) {
    var sorted = sortFills(fills);
    var baseline = null, gal = 0, cost = 0, costKnown = true;
    var segments = [], byId = {};
    sorted.forEach(function (f) {
      var info = { fill: f, miles: null, mpg: null, segGallons: null, baseline: false };
      if (f.missed) { baseline = null; gal = 0; cost = 0; costKnown = true; }
      if (baseline !== null) {
        gal += f.gallons;
        if (f.total == null) costKnown = false; else cost += f.total;
      }
      if (f.full) {
        if (baseline !== null && gal > 0 && f.odometer > baseline) {
          var miles = f.odometer - baseline;
          info.miles = miles; info.segGallons = gal; info.mpg = miles / gal;
          var seg = { id: f.id, date: f.date, odometer: f.odometer, miles: miles, gallons: gal,
                      cost: costKnown ? cost : null, mpg: info.mpg };
          segments.push(seg);
        } else if (baseline === null) {
          info.baseline = true;
        }
        baseline = f.odometer; gal = 0; cost = 0; costKnown = true;
      }
      byId[f.id] = info;
    });
    return { sorted: sorted, segments: segments, byId: byId };
  }

  function monthKey(date) { return String(date).slice(0, 7); }

  function stats(fills, todayStr) {
    var a = analyze(fills), segs = a.segments;
    var out = { count: fills.length, segments: segs.length, avg: null, best: null, worst: null, last: null,
                last5: null, costPerMile: null, avgPrice: null, totalSpent: 0, totalGallons: 0, trackedMiles: 0,
                thisMonth: 0, avgMonthly: null, months: [] };
    var sm = 0, sg = 0, cm = 0, cc = 0;
    segs.forEach(function (s) {
      sm += s.miles; sg += s.gallons;
      if (s.cost != null) { cm += s.miles; cc += s.cost; }
      if (!out.best || s.mpg > out.best.mpg) out.best = s;
      if (!out.worst || s.mpg < out.worst.mpg) out.worst = s;
    });
    if (segs.length) {
      out.avg = sm / sg; out.trackedMiles = sm; out.last = segs[segs.length - 1];
      var l5 = segs.slice(-5), m5 = 0, g5 = 0;
      l5.forEach(function (s) { m5 += s.miles; g5 += s.gallons; });
      out.last5 = m5 / g5;
    }
    if (cm > 0 && cc > 0) out.costPerMile = cc / cm;
    var pg = 0, pt = 0;
    fills.forEach(function (f) {
      out.totalGallons += f.gallons;
      if (f.total != null) { out.totalSpent += f.total; pt += f.total; pg += f.gallons; }
    });
    if (pg > 0 && pt > 0) out.avgPrice = pt / pg;

    // Monthly spend: last 12 months ending with the current month.
    var today = todayStr || new Date().toISOString().slice(0, 10);
    var y = +today.slice(0, 4), m = +today.slice(5, 7), months = [];
    for (var i = 11; i >= 0; i--) {
      var mm = m - i, yy = y; while (mm <= 0) { mm += 12; yy--; }
      months.push({ key: yy + '-' + (mm < 10 ? '0' : '') + mm, spend: 0, gallons: 0 });
    }
    var idx = {}; months.forEach(function (x, i) { idx[x.key] = i; });
    var firstKey = null;
    fills.forEach(function (f) {
      var k = monthKey(f.date);
      if (!firstKey || k < firstKey) firstKey = k;
      if (idx[k] != null) { months[idx[k]].gallons += f.gallons; if (f.total != null) months[idx[k]].spend += f.total; }
    });
    out.months = months;
    out.thisMonth = months[11].spend;
    if (firstKey) {
      // average over months from first fill-up (or 12 months), counting the current partial month only if it is the first
      var active = months.filter(function (x) { return x.key >= firstKey; });
      var complete = active.filter(function (x) { return x.key < months[11].key; });
      var use = complete.length ? complete : active;
      var tot = 0; use.forEach(function (x) { tot += x.spend; });
      out.avgMonthly = tot / use.length;
    }
    return out;
  }

  /* Given gallons and one of price/total (the "source"), compute the other. */
  function reconcile(gallons, ppg, total, source) {
    if (!(gallons > 0)) return { ppg: ppg, total: total };
    if (source === 'total') {
      if (total > 0) return { ppg: round(total / gallons, 3), total: total };
    } else if (ppg > 0) {
      return { ppg: ppg, total: round(gallons * ppg, 2) };
    }
    return { ppg: ppg, total: total };
  }

  /* Any two of gallons, price per gallon, total cost give the third. target: 'gal' | 'ppg' | 'total'. */
  function solve(g, p, t, target) {
    if (target === 'gal') return p > 0 && t > 0 ? round(t / p, 3) : null;
    if (target === 'total') return g > 0 && p > 0 ? round(g * p, 2) : null;
    return g > 0 && t > 0 ? round(t / g, 3) : null;
  }

  function validate(f, allFills, editingId) {
    var errs = [];
    if (!f.date || !/^\d{4}-\d{2}-\d{2}$/.test(f.date)) errs.push('Enter a valid date.');
    if (!(f.odometer > 0)) errs.push('Enter the odometer reading.');
    if (!(f.gallons > 0)) errs.push('Enter any two of gallons, price per gallon, and total cost.');
    if (f.gallons > 200) errs.push('Gallons looks too large.');
    if (errs.length) return errs;
    var others = allFills.filter(function (x) { return x.id !== editingId; });
    if (others.some(function (x) { return x.odometer === f.odometer; })) errs.push('Another fill-up already has this odometer reading.');
    return errs;
  }

  var api = { round: round, sortFills: sortFills, analyze: analyze, stats: stats, reconcile: reconcile, solve: solve, validate: validate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Calc = api;
})(typeof self !== 'undefined' ? self : this);
