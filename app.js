(function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var VERSION = '1.1';  // small change: 1.1.1, medium: 1.2, big: 2.0 (also bump CACHE in sw.js)
  var TITLES = { log: 'Log fill-up', history: 'History', stats: 'Stats', data: 'Backup and data' };

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtDate(s) { return MONTHS[+s.slice(5, 7) - 1] + ' ' + (+s.slice(8, 10)) + ', ' + s.slice(0, 4); }
  function fmtDateShort(s) { return MONTHS[+s.slice(5, 7) - 1] + ' ' + (+s.slice(8, 10)) + " '" + s.slice(2, 4); }
  function num(s) { var v = parseFloat(String(s == null ? '' : s).replace(/,/g, '')); return isFinite(v) ? v : 0; }
  function n0(v) { return Math.round(v).toLocaleString('en-US'); }
  function n1(v) { return v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function money(v, d) { return '$' + v.toLocaleString('en-US', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }); }
  function uid() { return 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function stripZeros(v) { return String(Calc.round(v, 3)); }

  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // ---------- storage: IndexedDB, mirrored to localStorage ----------
  var state = null;
  function defaultState() {
    return { v: 1, vehicles: [{ id: 'v1', name: 'My car' }], vehicleId: 'v1', fills: [], meta: { lastBackup: null, changes: 0 }, sync: { url: '', token: '', dirty: false, last: null, count: null, error: null }, updatedAt: 0 };
  }
  function openDB() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no idb'));
      var r = indexedDB.open('mpg-tracker', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbGet(k) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction('kv').objectStore('kv').get(k);
        q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
      });
    });
  }
  function idbSet(k, v) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k);
        tx.oncomplete = res; tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function load() {
    var ls = null;
    try { ls = JSON.parse(localStorage.getItem('mpg-state') || 'null'); } catch (e) { }
    return idbGet('state').catch(function () { return null; }).then(function (db) {
      var best = [db, ls].filter(Boolean).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })[0];
      state = best || defaultState();
      if (!state.meta) state.meta = { lastBackup: null, changes: 0 };
      if (!state.sync) state.sync = defaultState().sync;
    });
  }
  function save() {
    state.updatedAt = Date.now();
    var snap = JSON.parse(JSON.stringify(state));
    idbSet('state', snap).catch(function () { });
    try { localStorage.setItem('mpg-state', JSON.stringify(snap)); } catch (e) { }
  }
  function changed() { state.meta.changes = (state.meta.changes || 0) + 1; if (state.sync.url) state.sync.dirty = true; save(); scheduleSync(); }

  function vehicle() { return state.vehicles.filter(function (v) { return v.id === state.vehicleId; })[0] || state.vehicles[0]; }
  function vf() { return state.fills.filter(function (f) { return f.vehicleId === state.vehicleId; }); }

  // ---------- UI state ----------
  var ui = { tab: 'log', editing: null, calcField: null, range: 25, form: null };
  function blankForm() { return { date: todayStr(), odo: '', gal: '', ppg: '', total: '', order: [], full: true, missed: false, note: '' }; }
  ui.form = blankForm();

  // ---------- backup banner ----------
  function backupBanner() {
    if (!state.fills.length) return '';
    var lb = state.meta.lastBackup, days = lb ? Math.floor((Date.now() - lb) / 86400000) : null;
    if (lb && days < 14 && (state.meta.changes || 0) < 15) return '';
    var msg = lb ? 'Last backup ' + days + ' day' + (days === 1 ? '' : 's') + ' ago.' : 'No backup yet.';
    return '<div class="banner"><span>' + msg + ' iOS can erase app data. Save a copy.</span><button data-go="data">Back up</button></div>';
  }

  // ---------- views ----------
  var main = $('main');

  function renderLog() {
    var f = ui.form, fills = vf(), last = Calc.sortFills(fills).slice(-1)[0];
    var lastInfo = last ? 'Last: ' + n0(last.odometer) + ' mi on ' + fmtDate(last.date) : 'No fill-ups yet';
    var isCalc = function (k) { return ui.calcField === k; };
    main.innerHTML = backupBanner() +
      '<div class="card">' +
      (ui.editing ? '<h2>Editing fill-up</h2>' : '<h2>' + esc(lastInfo) + '</h2>') +
      '<div id="errs"></div>' +
      '<label class="field"><span class="lab">Date</span><input type="date" id="date" value="' + esc(f.date) + '"></label>' +
      '<div class="row2">' +
      '<label class="field"><span class="lab">Odometer (mi)</span><input type="text" id="odo" inputmode="decimal" autocomplete="off" placeholder="' + (last ? n0(last.odometer) : '') + '" value="' + esc(f.odo) + '"></label>' +
      '<label class="field"><span class="lab">Gallons <span class="hint' + (isCalc('gal') ? ' on' : '') + '" id="h-gal">calculated</span></span><input type="text" id="gal" inputmode="decimal" autocomplete="off" placeholder="0.000" class="' + (isCalc('gal') ? 'calc' : '') + '" value="' + esc(f.gal) + '"></label>' +
      '</div>' +
      '<div class="row2">' +
      '<label class="field"><span class="lab">Price / gal <span class="hint' + (isCalc('ppg') ? ' on' : '') + '" id="h-ppg">calculated</span></span><input type="text" id="ppg" inputmode="decimal" autocomplete="off" placeholder="0.000" class="' + (isCalc('ppg') ? 'calc' : '') + '" value="' + esc(f.ppg) + '"></label>' +
      '<label class="field"><span class="lab">Total cost <span class="hint' + (isCalc('total') ? ' on' : '') + '" id="h-total">calculated</span></span><input type="text" id="total" inputmode="decimal" autocomplete="off" placeholder="0.00" class="' + (isCalc('total') ? 'calc' : '') + '" value="' + esc(f.total) + '"></label>' +
      '</div>' +
      '<label class="switch"><span><b>Filled to full</b><small>Turn off for a partial fill</small></span><input type="checkbox" id="full"' + (f.full ? ' checked' : '') + '></label>' +
      '<details' + ((f.missed || f.note) ? ' open' : '') + '><summary>More options</summary>' +
      '<label class="switch"><span><b>Missed a previous fill-up</b><small>Skips MPG for this fill-up</small></span><input type="checkbox" id="missed"' + (f.missed ? ' checked' : '') + '></label>' +
      '<label class="field"><span class="lab">Note</span><textarea id="note" placeholder="Station, grade, etc.">' + esc(f.note) + '</textarea></label></details>' +
      '<div class="preview" id="preview"></div>' +
      '<button class="btn" id="save">' + (ui.editing ? 'Update fill-up' : 'Save fill-up') + '</button>' +
      (ui.editing ? '<button class="btn secondary" id="cancel">Cancel</button><button class="btn danger" id="del">Delete fill-up</button>' : '') +
      '</div>';
    ['date', 'odo', 'note'].forEach(function (id) { $(id).addEventListener('input', function (e) { ui.form[id] = e.target.value; updatePreview(); }); });
    ['gal', 'ppg', 'total'].forEach(function (id) { $(id).addEventListener('input', onMoney); });
    $('full').addEventListener('change', function (e) { ui.form.full = e.target.checked; updatePreview(); });
    $('missed').addEventListener('change', function (e) { ui.form.missed = e.target.checked; updatePreview(); });
    $('save').addEventListener('click', saveFill);
    if (ui.editing) {
      $('cancel').addEventListener('click', function () { ui.editing = null; ui.form = blankForm(); ui.calcField = null; go('history'); });
      $('del').addEventListener('click', deleteFill);
    }
    updatePreview();
  }

  // Any two of gallons / price per gallon / total cost determine the third. The field that was
  // edited least recently is the one that gets calculated.
  var KEYS = ['gal', 'ppg', 'total'];

  function onMoney(e) {
    var id = e.target.id, f = ui.form;
    f[id] = e.target.value;
    f.order = f.order.filter(function (k) { return k !== id; }); f.order.push(id);
    if (ui.calcField === id) ui.calcField = null;
    recalc();
    updatePreview();
  }

  function recalc() {
    var f = ui.form, tgt = null;
    if (f.order.length >= 2) {
      var src = f.order.slice(-2);
      tgt = KEYS.filter(function (k) { return src.indexOf(k) < 0; })[0];
      var v = Calc.solve(num(f.gal), num(f.ppg), num(f.total), tgt);
      if (v != null) { f[tgt] = tgt === 'total' ? v.toFixed(2) : stripZeros(v); ui.calcField = tgt; }
      else if (ui.calcField === tgt) { f[tgt] = ''; ui.calcField = null; }
    }
    if (!tgt && ui.calcField) { f[ui.calcField] = ''; ui.calcField = null; }
    KEYS.forEach(function (k) {
      var inp = $(k); if (inp.value !== f[k]) inp.value = f[k];
      inp.classList.toggle('calc', ui.calcField === k);
      $('h-' + k).classList.toggle('on', ui.calcField === k);
    });
  }

  function currentFill() {
    var f = ui.form, g = num(f.gal), p = num(f.ppg), t = num(f.total);
    if (!(g > 0) && p > 0 && t > 0) g = Calc.solve(g, p, t, 'gal');
    if (!(p > 0) && g > 0 && t > 0) p = Calc.solve(g, p, t, 'ppg');
    if (!(t > 0) && g > 0 && p > 0) t = Calc.solve(g, p, t, 'total');
    return { date: f.date, odometer: num(f.odo), gallons: g, ppg: p > 0 ? Calc.round(p, 3) : null, total: t > 0 ? Calc.round(t, 2) : null,
      full: f.full, missed: f.missed, note: f.note.trim() };
  }

  function updatePreview() {
    var el = $('preview'); if (!el) return;
    var c = currentFill(), cls = '', html = '';
    if (c.odometer > 0) {
      var others = vf().filter(function (x) { return x.id !== ui.editing; }), prev = null, nextExists = false;
      others.forEach(function (x) {
        if (x.odometer < c.odometer && (!prev || x.odometer > prev.odometer)) prev = x;
        if (x.odometer > c.odometer) nextExists = true;
      });
      var parts = [];
      if (prev) parts.push(n1(c.odometer - prev.odometer) + ' mi since last fill-up');
      if (c.gallons > 0) {
        var tmp = { id: '__new', date: c.date, odometer: c.odometer, gallons: c.gallons, full: c.full, missed: c.missed, total: c.total, created: Infinity };
        var info = Calc.analyze(others.concat(tmp)).byId.__new;
        if (info.mpg != null) {
          html = '<span class="big">' + n1(info.mpg) + ' MPG</span>';
          if (info.mpg < 5 || info.mpg > 100) { cls = 'warn'; parts.push('This looks unusual. Check the odometer and gallons.'); }
        } else if (!c.full) parts.push('Partial fill: MPG is counted at the next full fill-up');
        else if (info.baseline) parts.push('Starting point: MPG begins at your next full fill-up');
      }
      if (nextExists) parts.push('Placed before later fill-ups');
      html += (html && parts.length ? '<br>' : '') + parts.join('<br>');
    }
    el.className = 'preview ' + cls; el.innerHTML = html;
  }

  function saveFill() {
    var c = currentFill(), errs = Calc.validate(c, vf(), ui.editing);
    var box = $('errs');
    if (errs.length) { box.innerHTML = '<p class="errors">' + errs.map(esc).join('<br>') + '</p>'; box.scrollIntoView({ block: 'nearest' }); return; }
    box.innerHTML = '';
    var mpgText = '';
    if (ui.editing) {
      var cur = state.fills.filter(function (x) { return x.id === ui.editing; })[0];
      Object.keys(c).forEach(function (k) { cur[k] = c[k]; });
    } else {
      c.id = uid(); c.vehicleId = state.vehicleId; c.created = Date.now();
      state.fills.push(c);
      var info = Calc.analyze(vf()).byId[c.id];
      if (info && info.mpg != null) mpgText = ' ' + n1(info.mpg) + ' MPG.';
    }
    changed();
    var wasEdit = !!ui.editing;
    ui.editing = null; ui.form = blankForm(); ui.calcField = null;
    toast(wasEdit ? 'Fill-up updated.' : 'Saved.' + mpgText);
    if (wasEdit) go('history'); else { renderLog(); window.scrollTo(0, 0); }
  }

  function deleteFill() {
    if (!confirm('Delete this fill-up?')) return;
    state.fills = state.fills.filter(function (x) { return x.id !== ui.editing; });
    ui.editing = null; ui.form = blankForm(); ui.calcField = null;
    changed(); toast('Deleted.'); go('history');
  }

  function openEdit(id) {
    var f = state.fills.filter(function (x) { return x.id === id; })[0]; if (!f) return;
    ui.form = { date: f.date, odo: String(f.odometer), gal: String(f.gallons), ppg: f.ppg != null ? stripZeros(f.ppg) : '',
      total: f.total != null ? f.total.toFixed(2) : '', order: ['ppg', 'gal'], full: f.full, missed: !!f.missed, note: f.note || '' };
    ui.editing = id; ui.calcField = null; go('log');
  }

  function renderHistory() {
    var an = Calc.analyze(vf()), list = an.sorted.slice().reverse();
    if (!list.length) { main.innerHTML = '<div class="empty">No fill-ups yet.<br>Add one from the Log tab, or import your history from the Backup tab.</div>'; return; }
    var html = '', curMonth = '';
    list.forEach(function (f) {
      var m = f.date.slice(0, 7);
      if (m !== curMonth) { curMonth = m; html += '<div class="month">' + MONTHS_LONG[+m.slice(5) - 1] + ' ' + m.slice(0, 4) + '</div>'; }
      var info = an.byId[f.id], right;
      if (info.mpg != null) {
        var odd = info.mpg < 5 || info.mpg > 100;
        right = '<b>' + n1(info.mpg) + '</b><span>MPG</span>' + (odd ? '<span class="tag warn">Check</span>' : '');
      } else if (!f.full) right = '<span class="tag">Partial</span>';
      else if (f.missed) right = '<span class="tag">Gap</span>';
      else if (info.baseline) right = '<span class="tag">Start</span>';
      else right = '<span class="tag">No MPG</span>';
      var cost = f.total != null ? ' &middot; ' + money(f.total) : '';
      html += '<button class="item" data-edit="' + f.id + '"><div class="l"><b>' + fmtDate(f.date) + '</b><span>' + n0(f.odometer) + ' mi &middot; ' +
        Calc.round(f.gallons, 3) + ' gal' + cost + (f.ppg ? ' &middot; ' + money(f.ppg, 3) + '/gal' : '') + '</span></div><div class="r">' + right + '</div></button>';
    });
    main.innerHTML = html;
  }

  // ---------- stats & charts ----------
  var chartData = null;

  function renderStats() {
    var fills = vf(), s = Calc.stats(fills, todayStr());
    if (!fills.length) { main.innerHTML = '<div class="empty">Stats appear after your first fill-ups.<br>MPG needs two full-tank fill-ups.</div>' + '<p class="muted" style="text-align:center;font-size:12px;margin-top:18px">Version ' + VERSION + '</p>'; return; }
    var none = '<div class="v">--</div>';
    function tile(k, v, sub, wide) { return '<div class="tile' + (wide ? ' wide' : '') + '"><div class="k">' + k + '</div>' + v + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>'; }
    var html = '<div class="tiles">';
    html += tile('Average MPG', s.avg != null ? '<div class="v">' + n1(s.avg) + '</div>' : none, s.avg != null ? 'Last 5 fills: ' + n1(s.last5) : 'Needs two full fills');
    html += tile('Last fill', s.last ? '<div class="v">' + n1(s.last.mpg) + '</div>' : none, s.last ? fmtDateShort(s.last.date) : '');
    html += tile('Best', s.best ? '<div class="v">' + n1(s.best.mpg) + '</div>' : none, s.best ? fmtDateShort(s.best.date) : '');
    html += tile('Worst', s.worst ? '<div class="v">' + n1(s.worst.mpg) + '</div>' : none, s.worst ? fmtDateShort(s.worst.date) : '');
    html += tile('Cost per mile', s.costPerMile != null ? '<div class="v">' + money(s.costPerMile, 3) + '</div>' : none, s.avgPrice != null ? 'Avg ' + money(s.avgPrice, 3) + '/gal' : '');
    html += tile('This month', '<div class="v">' + money(s.thisMonth) + '</div>', s.avgMonthly != null ? 'Monthly avg ' + money(s.avgMonthly) : '');
    html += tile('Total spent', '<div class="v">' + money(s.totalSpent) + '</div>', n1(s.totalGallons) + ' gal in ' + fills.length + ' fill-ups');
    html += tile('Miles tracked', '<div class="v">' + n0(s.trackedMiles) + '</div>', s.segments + ' MPG readings');
    html += '</div>';
    html += '<div class="card"><h2>MPG trend</h2><div class="seg" id="rng">' +
      [10, 25, 0].map(function (r) { return '<button data-r="' + r + '" class="' + (ui.range === r ? 'on' : '') + '">' + (r ? 'Last ' + r : 'All') + '</button>'; }).join('') +
      '</div><div class="readout" id="ro1">Tap the chart for details</div><div id="c1"></div>' +
      '<div class="legend"><span><i></i>MPG per fill</span><span><i class="d"></i>Rolling average (5)</span></div></div>';
    html += '<div class="card"><h2>Fuel spend by month</h2><div class="readout" id="ro2">' + MONTHS_LONG[+todayStr().slice(5, 7) - 1] + ': ' + money(s.thisMonth) + '</div><div id="c2"></div></div>';
    main.innerHTML = html + '<p class="muted" style="text-align:center;font-size:12px;margin-top:18px">Version ' + VERSION + '</p>';
    chartData = { segs: Calc.analyze(fills).segments, months: s.months };
    $('rng').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      ui.range = +b.getAttribute('data-r'); renderStats();
    });
    drawCharts();
  }

  function niceTicks(lo, hi, n) {
    var span = hi - lo || 1, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = mag;
    [1, 2, 2.5, 5, 10].some(function (m) { step = m * mag; return step >= raw; });
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
    for (var v = a; v <= b + 1e-9; v += step) t.push(v);
    return t;
  }

  function drawCharts() {
    if (!chartData) return;
    drawTrend(); drawMonths();
  }

  function drawTrend() {
    var box = $('c1'); if (!box) return;
    var all = chartData.segs, segs = ui.range ? all.slice(-ui.range) : all;
    if (!segs.length) { box.innerHTML = '<p class="muted">Not enough data yet. MPG needs two full-tank fill-ups.</p>'; return; }
    // rolling average (5 fills, distance weighted) computed on the full series so ranges stay consistent
    var roll = all.map(function (_, i) {
      var w = all.slice(Math.max(0, i - 4), i + 1), m = 0, g = 0; w.forEach(function (s) { m += s.miles; g += s.gallons; }); return m / g;
    }).slice(all.length - segs.length);
    var W = box.clientWidth || 320, H = 210, L = 34, R = 10, T = 10, B = 26;
    var vals = segs.map(function (s) { return s.mpg; }).concat(roll);
    var ticks = niceTicks(Math.min.apply(null, vals), Math.max.apply(null, vals), 4), lo = ticks[0], hi = ticks[ticks.length - 1];
    var toDay = function (d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000; };
    var d0 = toDay(segs[0].date), d1 = toDay(segs[segs.length - 1].date);
    var X = function (i) { return segs.length === 1 || d1 === d0 ? (segs.length === 1 ? (L + W - R) / 2 : L + (W - L - R) * i / (segs.length - 1)) : L + (W - L - R) * (toDay(segs[i].date) - d0) / (d1 - d0); };
    var Y = function (v) { return T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)); };
    var s = '<svg class="chart" id="svg1" viewBox="0 0 ' + W + ' ' + H + '" height="' + H + '" role="img" aria-label="MPG trend">';
    ticks.forEach(function (t) { s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '"/><text x="' + (L - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">' + Calc.round(t, 1) + '</text>'; });
    s += '<text x="' + L + '" y="' + (H - 6) + '">' + fmtDateShort(segs[0].date) + '</text>';
    if (segs.length > 1) s += '<text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">' + fmtDateShort(segs[segs.length - 1].date) + '</text>';
    if (segs.length > 1) {
      s += '<polyline class="avgline" points="' + roll.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ') + '"/>';
      s += '<polyline class="line" points="' + segs.map(function (g, i) { return X(i).toFixed(1) + ',' + Y(g.mpg).toFixed(1); }).join(' ') + '"/>';
    }
    segs.forEach(function (g, i) { s += '<circle class="pt" cx="' + X(i).toFixed(1) + '" cy="' + Y(g.mpg).toFixed(1) + '" r="' + (segs.length > 40 ? 3 : 4.5) + '"/>'; });
    s += '<line class="cross" id="cross" y1="' + T + '" y2="' + (H - B) + '" x1="-10" x2="-10"/></svg>';
    box.innerHTML = s;
    var svg = $('svg1'), ro = $('ro1');
    function pick(ev) {
      var r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) * (W / r.width), best = 0, bd = 1e9;
      segs.forEach(function (_, i) { var d = Math.abs(X(i) - x); if (d < bd) { bd = d; best = i; } });
      var g = segs[best], c = $('cross'); c.setAttribute('x1', X(best)); c.setAttribute('x2', X(best));
      ro.textContent = fmtDate(g.date) + ': ' + n1(g.mpg) + ' MPG over ' + n0(g.miles) + ' mi (rolling ' + n1(roll[best]) + ')';
    }
    svg.addEventListener('pointerdown', pick); svg.addEventListener('pointermove', function (e) { if (e.buttons || e.pointerType === 'mouse') pick(e); });
  }

  function drawMonths() {
    var box = $('c2'); if (!box) return;
    var ms = chartData.months, W = box.clientWidth || 320, H = 170, L = 38, R = 6, T = 10, B = 24;
    var max = Math.max.apply(null, ms.map(function (m) { return m.spend; }));
    var ticks = niceTicks(0, max || 1, 3), hi = ticks[ticks.length - 1];
    var bw = (W - L - R) / ms.length, Y = function (v) { return T + (H - T - B) * (1 - v / hi); };
    var s = '<svg class="chart" id="svg2" viewBox="0 0 ' + W + ' ' + H + '" height="' + H + '" role="img" aria-label="Monthly fuel spend">';
    ticks.forEach(function (t) { s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '"/><text x="' + (L - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">$' + Calc.round(t, 0) + '</text>'; });
    ms.forEach(function (m, i) {
      var x = L + i * bw + 2, w = Math.max(2, bw - 4), y = Y(m.spend), h = Math.max(0, Y(0) - y);
      if (m.spend > 0) s += '<rect class="bar' + (i < ms.length - 1 ? '' : '') + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3"/>';
      s += '<rect x="' + (L + i * bw).toFixed(1) + '" y="' + T + '" width="' + bw.toFixed(1) + '" height="' + (H - T - B) + '" fill="transparent" data-i="' + i + '"/>';
      if (i % 2 === (ms.length - 1) % 2) s += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + MONTHS[+m.key.slice(5) - 1] + '</text>';
    });
    s += '</svg>'; box.innerHTML = s;
    $('svg2').addEventListener('pointerdown', function (e) {
      var i = e.target.getAttribute && e.target.getAttribute('data-i'); if (i == null) return;
      var m = ms[+i]; $('ro2').textContent = MONTHS_LONG[+m.key.slice(5) - 1] + ' ' + m.key.slice(0, 4) + ': ' + money(m.spend) + ' for ' + n1(m.gallons) + ' gal';
    });
  }

  // ---------- backup / import / export ----------
  function renderData() {
    var v = vehicle(), lb = state.meta.lastBackup;
    var lbText = lb ? new Date(lb).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'never';
    main.innerHTML =
      '<div class="card"><h2>Vehicle</h2><label class="field"><span class="lab">Name</span><input type="text" id="vname" value="' + esc(v.name) + '"></label></div>' +
      '<div class="card"><h2>Back up</h2><p class="muted" style="margin-top:0">' + state.fills.length + ' fill-ups stored on this phone. Last backup: ' + lbText + '. ' +
      'Save the file to the Files app or iCloud Drive from the share sheet.</p>' +
      '<button class="btn" id="exp-json">Export backup (JSON)</button><button class="btn secondary" id="exp-csv">Export spreadsheet (CSV)</button></div>' +
      '<div class="card"><h2>Automatic backup to server</h2><p class="muted" style="margin-top:0">Uploads your data to your Unraid server whenever you open the app or save a fill-up and the server is reachable. If it is not (away from home, VPN on), it quietly tries again later.</p>' +
      '<label class="field"><span class="lab">Server address</span><input type="text" id="s-url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://tower.example.net:8787" value="' + esc(state.sync.url) + '"></label>' +
      '<label class="field"><span class="lab">Token</span><input type="password" id="s-tok" autocapitalize="off" autocorrect="off" autocomplete="off" value="' + esc(state.sync.token) + '"></label>' +
      '<p class="muted" id="sync-status"></p>' +
      '<button class="btn" id="s-save">Save and back up now</button><button class="btn secondary" id="s-restore">Restore from server</button>' +
      (syncConfigured() ? '<button class="btn secondary" id="s-off">Turn off</button>' : '') + '</div>' +
      '<div class="card"><h2>Import</h2><p class="muted" style="margin-top:0">Restore a JSON backup, or import fill-ups from a CSV file (for example an export from Fuelly or a spreadsheet saved as CSV).</p>' +
      '<input type="file" id="file" hidden><button class="btn" id="pick">Choose file</button>' +
      '<button class="btn secondary" id="paste">Paste spreadsheet rows</button></div>' +
      '<div class="card"><h2>Storage</h2><p class="muted" id="persist" style="margin:0">Checking...</p></div>' +
      '<div class="card"><h2>Danger zone</h2><button class="btn danger" id="wipe">Erase all data on this phone</button></div>' +
      '<p class="muted" style="text-align:center">Works offline. Version ' + VERSION + '</p>';
    $('vname').addEventListener('change', function (e) { vehicle().name = e.target.value.trim() || 'My car'; save(); setHeader(); });
    $('exp-json').addEventListener('click', exportJSON);
    $('exp-csv').addEventListener('click', exportCSV);
    $('pick').addEventListener('click', function () { $('file').value = ''; $('file').click(); });
    $('file').addEventListener('change', onFile);
    $('paste').addEventListener('click', openPaste);
    $('wipe').addEventListener('click', wipe);
    $('s-save').addEventListener('click', saveSync);
    $('s-restore').addEventListener('click', restoreFromServer);
    if ($('s-off')) $('s-off').addEventListener('click', turnOffSync);
    updateSyncStatus();
    if (navigator.storage && navigator.storage.persisted) {
      navigator.storage.persisted().then(function (p) {
        $('persist').textContent = p ? 'Protected: the browser will not clear this data automatically. Still keep backups.' :
          'Not protected: iOS may clear this data if the app goes unused for a long time. Keep backups.';
      });
    } else $('persist').textContent = 'Unknown. Keep backups.';
  }

  function stamp() { return todayStr(); }

  function saveFile(name, text, mime) {
    var file = new File([text], name, { type: mime });
    var p;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      p = navigator.share({ files: [file], title: name }).then(function () { return true; }, function (e) { if (e && e.name === 'AbortError') return false; return download(); });
    } else p = Promise.resolve(download());
    function download() {
      var url = URL.createObjectURL(file), a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 5000); return true;
    }
    return p;
  }

  function backupData() {
    return { app: 'mpg-tracker', version: 1, exportedAt: new Date().toISOString(), vehicles: state.vehicles, vehicleId: state.vehicleId, fills: state.fills };
  }

  // ---------- automatic backup to the Unraid server ----------
  var syncing = false, syncTimer;
  function syncConfigured() { return !!(state.sync && state.sync.url && state.sync.token); }
  function scheduleSync() { if (!syncConfigured()) return; clearTimeout(syncTimer); syncTimer = setTimeout(function () { syncNow(false); }, 2500); }
  function api(path, o) {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, o.timeout || 5000);
    return fetch(state.sync.url.replace(/\/+$/, '') + path, { method: o.method || 'GET', cache: 'no-store', signal: c.signal, body: o.body,
      headers: Object.assign({ Authorization: 'Bearer ' + state.sync.token }, o.body ? { 'Content-Type': 'application/json' } : {}) })
      .then(function (r) { clearTimeout(t); return r; }, function (e) { clearTimeout(t); throw e; });
  }
  function syncError(e) {
    if (e && e.name === 'AbortError') return 'server not reachable';
    if (e && /fetch|network|load failed/i.test(e.message)) return 'server not reachable';
    return (e && e.message) || 'failed';
  }
  function syncNow(manual) {
    if (!syncConfigured() || syncing) return Promise.resolve(false);
    if (!manual && !state.sync.dirty) return Promise.resolve(true);
    syncing = true;
    return api('/backup', { method: 'PUT', body: JSON.stringify(backupData()), timeout: manual ? 10000 : 5000 }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(r.status === 401 ? 'wrong token' : r.status === 409 ? 'server kept its copy because this phone has no fill-ups (use Restore from server)' : 'server error ' + r.status);
        state.sync.dirty = false; state.sync.last = Date.now(); state.sync.count = j.fills; state.sync.error = null;
        state.meta.lastBackup = Date.now(); state.meta.changes = 0; save();
        if (manual) toast('Backed up to server.');
        return true;
      });
    }).catch(function (e) {
      state.sync.error = syncError(e); save(); if (manual) toast('Backup failed: ' + state.sync.error + '.'); return false;
    }).then(function (ok) { syncing = false; updateSyncStatus(); return ok; });
  }
  function updateSyncStatus() {
    var el = $('sync-status'); if (!el) return;
    var s = state.sync;
    if (!syncConfigured()) { el.textContent = 'Not set up.'; return; }
    el.textContent = (s.last ? 'Last uploaded ' + new Date(s.last).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) +
      ' (' + s.count + ' fill-ups).' : 'Not uploaded yet.') + (s.dirty ? ' Changes waiting to upload.' : '') + (s.error ? ' Last attempt: ' + s.error + '.' : '');
  }
  function saveSync() {
    var url = $('s-url').value.trim(), tok = $('s-tok').value.trim();
    if (!url || !tok) { toast('Enter the server address and token.'); return; }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (location.protocol === 'https:' && /^http:/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(url)) {
      toast('This app is served over https, so the server address must start with https://'); return;
    }
    state.sync.url = url; state.sync.token = tok; state.sync.dirty = true; state.sync.error = null; save();
    syncNow(true).then(renderData);
  }
  function restoreFromServer() {
    if (!syncConfigured()) { toast('Set up the server first.'); return; }
    api('/backup', { timeout: 10000 }).then(function (r) {
      if (r.status === 404) { toast('The server has no backup yet.'); return; }
      if (!r.ok) { toast(r.status === 401 ? 'Wrong token.' : 'Server error ' + r.status + '.'); return; }
      return r.json().then(function (obj) { openJsonImport(obj); });
    }).catch(function (e) { toast('Could not reach the server.'); });
  }
  function turnOffSync() {
    if (!confirm('Stop automatic backups? Backups already on the server are kept.')) return;
    state.sync = defaultState().sync; save(); renderData();
  }

  function exportJSON() {
    saveFile('mpg-backup-' + stamp() + '.json', JSON.stringify(backupData(), null, 1), 'application/json').then(function (ok) {
      if (ok) { state.meta.lastBackup = Date.now(); state.meta.changes = 0; save(); toast('Backup saved.'); renderData(); }
    });
  }

  function csvCell(v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function exportCSV() {
    var an = Calc.analyze(vf()), rows = ['date,odometer,gallons,price_per_gallon,total_cost,full_tank,missed_previous,mpg,note'];
    an.sorted.forEach(function (f) {
      var i = an.byId[f.id];
      rows.push([f.date, f.odometer, f.gallons, f.ppg == null ? '' : f.ppg, f.total == null ? '' : f.total.toFixed(2), f.full ? 1 : 0, f.missed ? 1 : 0, i.mpg == null ? '' : i.mpg.toFixed(2), f.note].map(csvCell).join(','));
    });
    saveFile('mpg-fillups-' + stamp() + '.csv', rows.join('\n') + '\n', 'text/csv').then(function (ok) { if (ok) toast('CSV exported.'); });
  }

  function onFile(e) {
    var file = e.target.files && e.target.files[0]; if (!file) return;
    if (/\.(xlsx|xls|numbers|ods)$/i.test(file.name)) {
      toast('Export it as CSV first (Excel, Numbers, or Sheets: Download as CSV).'); return;
    }
    var rd = new FileReader();
    rd.onload = function () { handleText(String(rd.result), file.name); };
    rd.onerror = function () { toast('Could not read that file.'); };
    rd.readAsText(file);
  }

  function handleText(text, name) {
    var t = text.replace(/^﻿/, '').trim();
    if (!t) { toast('That file is empty.'); return; }
    if (t[0] === '{') {
      var obj; try { obj = JSON.parse(t); } catch (e) { toast('That is not a valid backup file.'); return; }
      if (!obj || obj.app !== 'mpg-tracker' || !Array.isArray(obj.fills)) { toast('That is not an MPG Tracker backup.'); return; }
      return openJsonImport(obj);
    }
    openCsvImport(t);
  }

  function openSheet(html) { var s = $('sheet'); s.innerHTML = '<div class="panel">' + html + '</div>'; s.hidden = false; }
  function closeSheet() { var s = $('sheet'); s.hidden = true; s.innerHTML = ''; }
  $('sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });

  function fillKey(f) { return f.date + '|' + f.odometer; }

  function openJsonImport(obj) {
    var n = obj.fills.length, when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'unknown date';
    openSheet('<h3>Restore backup</h3><p class="muted">Backup from ' + esc(when) + ' with ' + n + ' fill-ups. This phone currently has ' + state.fills.length + '.</p>' +
      '<button class="btn" id="j-merge">Merge (keep both, skip duplicates)</button>' +
      '<button class="btn secondary" id="j-replace">Replace everything on this phone</button>' +
      '<button class="btn secondary" id="j-cancel">Cancel</button>');
    $('j-cancel').onclick = closeSheet;
    var clean = function (f) {
      return { id: String(f.id || uid()), vehicleId: f.vehicleId || state.vehicleId, date: String(f.date), odometer: +f.odometer, gallons: +f.gallons,
        ppg: f.ppg == null ? null : +f.ppg, total: f.total == null ? null : +f.total, full: f.full !== false, missed: !!f.missed, note: String(f.note || ''), created: f.created || Date.now() };
    };
    var valid = obj.fills.filter(function (f) { return /^\d{4}-\d{2}-\d{2}$/.test(f.date) && +f.odometer > 0 && +f.gallons > 0; }).map(clean);
    $('j-merge').onclick = function () {
      var keys = {}, ids = {}; state.fills.forEach(function (f) { keys[f.vehicleId + fillKey(f)] = 1; ids[f.id] = 1; });
      var added = 0;
      valid.forEach(function (f) { if (!keys[f.vehicleId + fillKey(f)] && !ids[f.id]) { state.fills.push(f); added++; } });
      state.vehicles.forEach(function () { });
      (obj.vehicles || []).forEach(function (v) { if (!state.vehicles.some(function (x) { return x.id === v.id; })) state.vehicles.push(v); });
      changed(); closeSheet(); toast('Added ' + added + ' fill-ups.'); go('history');
    };
    $('j-replace').onclick = function () {
      if (!confirm('Replace all data on this phone with the backup?')) return;
      state.fills = valid;
      if (Array.isArray(obj.vehicles) && obj.vehicles.length) { state.vehicles = obj.vehicles; state.vehicleId = obj.vehicleId || obj.vehicles[0].id; }
      state.fills.forEach(function (f) { if (!state.vehicles.some(function (v) { return v.id === f.vehicleId; })) f.vehicleId = state.vehicleId; });
      changed(); closeSheet(); toast('Restored ' + valid.length + ' fill-ups.'); go('history');
    };
  }

  var FIELD_LABELS = { date: 'Date', odometer: 'Odometer', gallons: 'Gallons', ppg: 'Price / gal', total: 'Total cost', full: 'Full tank', partial: 'Partial fill', missed: 'Missed fill', vehicle: 'Vehicle', type: 'Entry type', note: 'Note' };

  function openCsvImport(text) {
    var parsed = Csv.parseCSV(text);
    if (parsed.rows.length < 2) { toast('No data rows found.'); return; }
    var headers = parsed.rows[0], body = parsed.rows.slice(1), map = Csv.mapColumns(headers), chosen = null;
    function draw() {
      var names = Csv.listVehicles(body, map);
      if (names.indexOf(chosen) < 0) chosen = names[0] || null;
      var res = Csv.rowsToFills(body, map, names.length ? { vehicle: chosen } : {});
      var existing = {}; vf().forEach(function (f) { existing[fillKey(f)] = 1; });
      var seen = {}, fresh = res.fills.filter(function (f) { var k = fillKey(f); if (existing[k] || seen[k]) return false; seen[k] = 1; return true; });
      var skipped = res.fills.length - fresh.length;
      var missingReq = ['date', 'odometer', 'gallons'].filter(function (k) { return map[k] < 0; });
      var rowsHtml = Csv.FIELDS.map(function (k) {
        return '<div class="maprow"><label for="m-' + k + '">' + FIELD_LABELS[k] + '</label><select id="m-' + k + '" data-f="' + k + '"><option value="-1">(not in file)</option>' +
          headers.map(function (h, i) { return '<option value="' + i + '"' + (map[k] === i ? ' selected' : '') + '>' + esc(h || 'Column ' + (i + 1)) + '</option>'; }).join('') + '</select></div>';
      }).join('');
      var pv = fresh.slice(0, 4).map(function (f) {
        return '<tr><td>' + fmtDateShort(f.date) + '</td><td>' + n0(f.odometer) + '</td><td>' + Calc.round(f.gallons, 3) + '</td><td>' + (f.total != null ? money(f.total) : '--') + '</td><td>' + (f.full ? 'Full' : 'Part') + '</td></tr>';
      }).join('');
      var vehHtml = names.length > 1 ? '<div class="card"><div class="maprow" style="grid-template-columns:1fr"><label for="m-veh">This file has ' + names.length + ' vehicles. Import which one?</label><select id="m-veh">' +
        names.map(function (n) { return '<option value="' + esc(n) + '"' + (n === chosen ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></div>' +
        (state.fills.length && chosen !== vehicle().name ? '<p class="muted" style="margin:6px 0 0">This phone already tracks "' + esc(vehicle().name) + '". Importing a different vehicle here would mix their odometers.</p>' : '') + '</div>' : '';
      openSheet('<h3>Import fill-ups</h3>' + vehHtml + '<p class="muted">Check that each field matches the right column.</p>' + rowsHtml +
        (missingReq.length ? '<p class="errors">Choose a column for: ' + missingReq.map(function (k) { return FIELD_LABELS[k]; }).join(', ') + '.</p>' : '') +
        '<div class="card"><p style="margin:0 0 8px"><b>' + fresh.length + '</b> ready to import' + (skipped ? ', ' + skipped + ' duplicates skipped' : '') +
        (res.errors.length ? ', <span style="color:var(--danger)">' + res.errors.length + ' rows have problems</span>' : '') + '.</p>' +
        (pv ? '<table class="pv"><tr><th>Date</th><th>Odometer</th><th>Gal</th><th>Total</th><th>Type</th></tr>' + pv + '</table>' : '') +
        (res.errors.length ? '<p class="muted">' + res.errors.slice(0, 4).map(function (e) { return 'Row ' + e.line + ': ' + esc(e.msg); }).join('<br>') + (res.errors.length > 4 ? '<br>...' : '') + '</p>' : '') + '</div>' +
        '<button class="btn" id="c-go"' + (fresh.length && !missingReq.length ? '' : ' disabled style="opacity:.5"') + '>Import ' + fresh.length + ' fill-ups</button>' +
        '<button class="btn secondary" id="c-cancel">Cancel</button>');
      var panel = $('sheet');
      if ($('m-veh')) $('m-veh').onchange = function (e) { chosen = e.target.value; draw(); };
      panel.querySelectorAll('select[data-f]').forEach(function (sel) { sel.onchange = function () { map[sel.getAttribute('data-f')] = +sel.value; draw(); }; });
      $('c-cancel').onclick = closeSheet;
      $('c-go').onclick = function () {
        if (!fresh.length || missingReq.length) return;
        if (chosen && !state.fills.length && /^My car$/.test(vehicle().name)) vehicle().name = chosen;
        fresh.forEach(function (f, i) { f.id = uid(); f.vehicleId = state.vehicleId; f.created = Date.now() + i; state.fills.push(f); });
        changed(); closeSheet(); toast('Imported ' + fresh.length + ' fill-ups.'); go('history');
      };
    }
    draw();
  }

  function openPaste() {
    openSheet('<h3>Paste rows</h3><p class="muted">Copy the rows from your spreadsheet, including the header row, and paste them here.</p>' +
      '<textarea id="pt" style="min-height:160px" placeholder="Date, Odometer, Gallons, Price..."></textarea>' +
      '<button class="btn" id="pt-go" style="margin-top:10px">Continue</button><button class="btn secondary" id="pt-x">Cancel</button>');
    $('pt-x').onclick = closeSheet;
    $('pt-go').onclick = function () { var t = $('pt').value.trim(); if (!t) return; closeSheet(); handleText(t, 'paste'); };
  }

  function wipe() {
    if (!confirm('Erase all fill-ups on this phone? Export a backup first if you want to keep them.')) return;
    if (!confirm('This cannot be undone. Erase everything?')) return;
    var name = vehicle().name, sy = state.sync; state = defaultState(); state.vehicles[0].name = name; state.sync = sy; state.sync.dirty = false;
    ui.form = blankForm(); ui.editing = null; ui.calcField = null; save(); toast('All data erased.'); renderData();
  }

  // ---------- routing ----------
  function setHeader() {
    $('title').textContent = ui.editing ? 'Edit fill-up' : TITLES[ui.tab];
    $('vehicle').textContent = vehicle().name;
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === ui.tab); });
  }
  function go(tab) {
    ui.tab = tab; setHeader();
    ({ log: renderLog, history: renderHistory, stats: renderStats, data: renderData })[tab]();
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('.tab'); if (t) { if (ui.editing && t.getAttribute('data-tab') !== 'log') { ui.editing = null; ui.form = blankForm(); ui.calcField = null; } return go(t.getAttribute('data-tab')); }
    var g = e.target.closest('[data-go]'); if (g) return go(g.getAttribute('data-go'));
    var ed = e.target.closest('[data-edit]'); if (ed) return openEdit(ed.getAttribute('data-edit'));
  });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') syncNow(false); });
  window.addEventListener('online', function () { syncNow(false); });
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (ui.tab === 'stats') drawCharts(); }, 150); });

  // ---------- start ----------
  load().then(function () {
    go('log'); syncNow(false);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { });
  });
  if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { }); });
})();
