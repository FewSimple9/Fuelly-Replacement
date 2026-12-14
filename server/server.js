'use strict';
/*
 * MPG Tracker backup server. One file, no dependencies. Needs Node 18+.
 * Stores the latest backup plus a history of older copies. Protected by one shared token.
 *
 * Environment variables:
 *   TOKEN         required, a random string of 12+ characters (the app sends it as a Bearer token)
 *   PORT          default 8787
 *   DATA_DIR      default /data
 *   ALLOW_ORIGIN  default *  (set to https://yourname.github.io to only allow the app)
 *   KEEP          history copies to keep, default 60
 *   PEM_FILE      optional: one PEM file holding both certificate and key (Unraid's bundle)
 *   CERT_FILE / KEY_FILE   optional: separate certificate and key files
 * Without a certificate it serves plain HTTP, which is only useful for testing.
 */
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = +process.env.PORT || 8787;
const DATA = process.env.DATA_DIR || '/data';
const TOKEN = process.env.TOKEN || '';
const ORIGIN = process.env.ALLOW_ORIGIN || '*';
const KEEP = +process.env.KEEP || 60;
const CERT = process.env.CERT_FILE || process.env.PEM_FILE, KEY = process.env.KEY_FILE || process.env.PEM_FILE;
const MAX_BODY = 5 * 1024 * 1024;

if (TOKEN.length < 12) { console.error('Set TOKEN to a random string of at least 12 characters.'); process.exit(1); }
const HISTORY = path.join(DATA, 'history'), LATEST = path.join(DATA, 'latest.json');
fs.mkdirSync(HISTORY, { recursive: true });

function authorized(req) {
  const a = Buffer.from(req.headers.authorization || ''), b = Buffer.from('Bearer ' + TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function send(res, code, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Vary': 'Origin',
    'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600'
  });
  res.end(text);
}
function readLatest() { try { return JSON.parse(fs.readFileSync(LATEST, 'utf8')); } catch (e) { return null; } }
function fingerprint(obj) {
  const c = Object.assign({}, obj); delete c.exportedAt;
  return crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex');
}
function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-'); }
function prune() {
  const files = fs.readdirSync(HISTORY).filter(f => f.endsWith('.json')).sort();
  files.slice(0, Math.max(0, files.length - KEEP)).forEach(f => fs.unlinkSync(path.join(HISTORY, f)));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handler(req, res) {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (!authorized(req)) { await new Promise(r => setTimeout(r, 400)); return send(res, 401, { error: 'unauthorized' }); }
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health' && req.method === 'GET') {
      const l = readLatest();
      return send(res, 200, { ok: true, fills: l ? l.fills.length : 0 });
    }
    if (url.pathname === '/backup' && req.method === 'GET') {
      if (!fs.existsSync(LATEST)) return send(res, 404, { error: 'no backup yet' });
      return send(res, 200, fs.readFileSync(LATEST, 'utf8'));
    }
    if (url.pathname === '/backup' && req.method === 'PUT') {
      let obj; try { obj = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'invalid body' }); }
      if (!obj || obj.app !== 'mpg-tracker' || !Array.isArray(obj.fills)) return send(res, 400, { error: 'not an MPG Tracker backup' });
      const prev = readLatest();
      // Never let an empty phone (new install, erased data) overwrite a real backup.
      if (!obj.fills.length && prev && prev.fills.length && url.searchParams.get('force') !== '1') return send(res, 409, { error: 'refusing to replace a backup with an empty one' });
      if (prev && fingerprint(prev) === fingerprint(obj)) return send(res, 200, { ok: true, fills: obj.fills.length, changed: false });
      const tmp = LATEST + '.tmp', text = JSON.stringify(obj, null, 1);
      fs.writeFileSync(tmp, text); fs.renameSync(tmp, LATEST);
      fs.writeFileSync(path.join(HISTORY, 'mpg-' + stamp() + '.json'), text);
      prune();
      return send(res, 200, { ok: true, fills: obj.fills.length, changed: true });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { console.error(e); send(res, 500, { error: 'server error' }); }
}

function tlsOptions() { return { key: fs.readFileSync(KEY), cert: fs.readFileSync(CERT) }; }
const secure = !!(CERT && KEY);
const server = secure ? https.createServer(tlsOptions(), handler) : http.createServer(handler);
if (secure) {
  // Unraid renews its certificate on its own; pick up the new one without a restart.
  setInterval(() => { try { server.setSecureContext(tlsOptions()); } catch (e) { console.error('certificate reload failed:', e.message); } }, 6 * 3600 * 1000).unref();
}
server.listen(PORT, '0.0.0.0', () => console.log('MPG backup server on ' + (secure ? 'https' : 'http (no certificate)') + ' port ' + PORT + ', data in ' + DATA));
