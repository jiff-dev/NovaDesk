// NovaDesk ID + signaling server.
// - Hands out 9-digit IDs and remembers which device owns each one (by a secret key hash).
// - Relays connection setup messages between two devices. It never sees screen
//   data or the session password (auth is a challenge/response done end to end).
// Run: PORT=8080 node server.js   (put it behind TLS / wss:// for internet use)

const http = require('http');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8080);
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'ids.json');
const MAX_MSG = 64 * 1024;

let owners = {}; // id -> sha256(deviceKey)
// ---- usage stats (for the private /stats page): first/last seen per device + daily session counts
const META_FILE = path.join(path.dirname(DB_FILE), 'stats.json');
let meta = { devices: {}, sessions: {} }; // devices: id -> {f: firstSeen, l: lastSeen}; sessions: 'YYYY-MM-DD' -> count
try { meta = { devices: {}, sessions: {}, ...JSON.parse(fs.readFileSync(META_FILE, 'utf8')) }; } catch { /* first run */ }
let metaTimer = null;
const saveMeta = () => {
  if (metaTimer) return;
  metaTimer = setTimeout(() => { metaTimer = null; fs.writeFile(META_FILE, JSON.stringify(meta), () => {}); }, 5000);
};
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
function seen(id) {
  const now = Date.now();
  const d = meta.devices[id] || (meta.devices[id] = { f: now, l: now });
  d.l = now;
  saveMeta();
}
try { owners = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { /* first run */ }
// Write at most every 2 s, no matter how many registrations come in.
let saveTimer = null;
const saveOwners = () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; fs.writeFile(DB_FILE, JSON.stringify(owners), () => {}); }, 2000);
};

const online = new Map(); // id -> ws
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function newId() {
  let id;
  do { id = String(crypto.randomInt(100000000, 1000000000)); } while (owners[id] || online.has(id));
  return id;
}

// ---- abuse protection
// Token bucket: `rate` actions per second, bursts up to `burst`.
function bucket(rate, burst) {
  let tokens = burst, last = Date.now();
  return (cost = 1) => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
    last = now;
    if (tokens < cost) return false;
    tokens -= cost;
    return true;
  };
}
// Per-key limiters that clean themselves up.
function limiter(rate, burst) {
  const map = new Map();
  setInterval(() => { if (map.size > 50000) map.clear(); }, 10 * 60 * 1000).unref();
  return (key, cost = 1) => {
    let b = map.get(key);
    if (!b) { b = bucket(rate, burst); map.set(key, b); }
    return b(cost);
  };
}
const LIMITS = {
  socketsPerIp: 120,                      // many PCs can share one IP (schools, offices)
  connectPerIp: limiter(2, 60),           // new WebSocket connections: 2/s, burst 60
  newIdPerIp: limiter(30 / 3600, 30),     // brand-new IDs: 30 per hour per IP
  helloPerSender: limiter(10 / 60, 10),   // connection requests a device can send: 10/min
  helloPerTarget: limiter(30 / 60, 20),   // requests a device can receive: 30/min (stops popup spam)
  httpPerIp: limiter(5, 60),              // website / downloads: 5/s, burst 60
};
const socketsByIp = new Map();
function clientIp(req) {
  // Railway's edge proxy sets X-Real-IP / X-Forwarded-For; fall back to the socket address.
  const real = req.headers['x-real-ip'];
  if (real) return String(real).trim();
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : req.socket.remoteAddress || '?';
}

const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };

// ---- auto-update feed
// The app checks <server>/update/latest.yml. We answer from the newest GitHub Release.
// For a private repo set GITHUB_TOKEN (read-only "Contents" access) in the server's environment;
// the token stays here and is never shipped inside the app.
const GH_REPO = process.env.GITHUB_REPO || 'jiff-dev/NovaDesk';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
let releaseCache = { t: 0, data: null };

function ghHeaders(accept = 'application/vnd.github+json') {
  const h = { accept, 'user-agent': 'novadesk-server', 'x-github-api-version': '2022-11-28' };
  if (GH_TOKEN) h.authorization = `Bearer ${GH_TOKEN}`;
  return h;
}

async function latestRelease() {
  if (releaseCache.data && Date.now() - releaseCache.t < 60000) return releaseCache.data;
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/latest`, { headers: ghHeaders() });
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  releaseCache = { t: Date.now(), data: await r.json() };
  return releaseCache.data;
}

async function serveUpdate(name, res) {
  const rel = await latestRelease();
  if (name === 'download' || name === 'portable') {
    const re = name === 'download' ? /setup\.exe$/i : /portable\.exe$/i;
    const asset = rel.assets.find((a) => re.test(a.name));
    if (!asset) throw Object.assign(new Error('no installer in latest release'), { code: 404 });
    name = asset.name;
  }
  const asset = rel.assets.find((a) => a.name === name);
  if (!asset) { res.writeHead(404); return res.end('not found\n'); }
  const r = await fetch(asset.url, { headers: ghHeaders('application/octet-stream'), redirect: 'manual' });
  if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
    if (/\.ya?ml$/i.test(name)) {
      // Small file: return it directly so it's never cached stale.
      const body = await (await fetch(r.headers.get('location'))).text();
      res.writeHead(200, { 'content-type': 'text/yaml', 'cache-control': 'no-store' });
      return res.end(body);
    }
    res.writeHead(302, { location: r.headers.get('location'), 'cache-control': 'no-store' });
    return res.end();
  }
  if (r.ok) {
    res.writeHead(200, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'no-store' });
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  throw new Error(`asset fetch ${r.status}`);
}

// ---- website (server/site): the download page
const SITE = path.join(__dirname, 'site');
const TYPES = { '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css', '.js': 'text/javascript', '.ico': 'image/x-icon' };
// Every /assets/... link in the HTML gets ?v=<file hash>, so when an image changes
// browsers fetch the new one right away, while unchanged files stay cached.
const fileHash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
function versionedHtml(file) {
  return fs.readFileSync(file, 'utf8').replace(/(["'(])\/assets\/([\w\-./]+?\.[a-z0-9]+)(["')])/gi, (m, a, name, b) => {
    try { return `${a}/assets/${name}?v=${fileHash(path.join(SITE, 'assets', name))}${b}`; } catch { return m; }
  });
}
function serveStatic(rel, res, req) {
  if (!/^[\w\-]+(\/[\w\-]+)*\.[a-z0-9]+$/i.test(rel)) return false; // no traversal, no odd names
  const file = path.join(SITE, rel);
  let data;
  try { data = rel.endsWith('.html') ? Buffer.from(versionedHtml(file)) : fs.readFileSync(file); } catch { return false; }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"';
  const headers = {
    'content-type': type,
    etag,
    // HTML: always check for a new version. Assets: links carry ?v=hash, so they can be cached long.
    'cache-control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  };
  if (req?.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true; }
  res.writeHead(200, headers);
  res.end(data);
  return true;
}

async function latestInfo(res) {
  const rel = await latestRelease();
  const setup = rel.assets.find((a) => /setup\.exe$/i.test(a.name));
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
  res.end(JSON.stringify({ version: String(rel.tag_name || '').replace(/^v/, ''), published: rel.published_at, size: setup?.size || null }));
}

// ---- private stats page: https://<server>/stats?key=<STATS_KEY>
const STATS_KEY = process.env.STATS_KEY || '';
let dlCache = { t: 0, n: null };
async function downloadCount() {
  if (Date.now() - dlCache.t < 10 * 60 * 1000) return dlCache.n;
  try {
    let n = 0;
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases?per_page=100&page=${page}`, { headers: ghHeaders() });
      if (!r.ok) break;
      const list = await r.json();
      for (const rel of list) for (const a of rel.assets || []) if (/\.exe$/i.test(a.name)) n += a.download_count || 0;
      if (list.length < 100) break;
    }
    dlCache = { t: Date.now(), n };
  } catch {}
  return dlCache.n;
}
async function serveStats(url, res) {
  const a = Buffer.from(String(url.searchParams.get('key') || ''));
  const b = Buffer.from(STATS_KEY);
  if (!STATS_KEY || a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found\n'); }
  const now = Date.now(), H = 3600e3, D = 24 * H;
  const devs = Object.values(meta.devices);
  const active = (ms) => devs.filter((d) => now - d.l < ms).length;
  const fresh = (ms) => devs.filter((d) => now - d.f < ms).length;
  const sess = (days) => { let n = 0; for (let i = 0; i < days; i++) n += meta.sessions[day(now - i * D)] || 0; return n; };
  const onlineNow = [...online.keys()].filter((k) => !k.includes('#')).length;
  const stats = {
    'Online now': onlineNow,
    'Devices ever': Object.keys(owners).length,
    'Active today': active(D), 'Active this week': active(7 * D), 'Active this month': active(30 * D),
    'New today': fresh(D), 'New this week': fresh(7 * D),
    'Sessions today': sess(1), 'Sessions this week': sess(7), 'Sessions this month': sess(30),
    'Downloads (incl. updates)': await downloadCount(),
  };
  if (url.searchParams.get('format') === 'json') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(stats)); }
  const last14 = [...Array(14)].map((_, i) => day(now - (13 - i) * D));
  const maxS = Math.max(1, ...last14.map((d) => meta.sessions[d] || 0));
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="30"><title>NovaDesk stats</title>
<style>body{margin:0;background:#0b0d12;color:#eef0f5;font:15px/1.5 "Segoe UI",system-ui,sans-serif;padding:32px}h1{margin:0 0 4px;font-size:24px}p{color:#949bad;margin:0 0 24px}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px;max-width:1000px}.c{background:#12151d;border:1px solid #252a37;border-radius:14px;padding:16px 18px}
.c b{display:block;font-size:30px;font-weight:800;letter-spacing:-.02em}.c span{color:#949bad;font-size:13px}.c.hl b{color:#7aa2ff}
.chart{max-width:1000px;margin-top:22px;background:#12151d;border:1px solid #252a37;border-radius:14px;padding:16px 18px}.bars{display:flex;align-items:flex-end;gap:6px;height:120px;margin-top:10px}
.bar{flex:1;background:linear-gradient(#7aa2ff,#8a63ff);border-radius:4px 4px 0 0;min-height:2px;position:relative}.bar i{position:absolute;top:-18px;left:0;right:0;text-align:center;font-style:normal;font-size:11px;color:#949bad}
.days{display:flex;gap:6px;font-size:10.5px;color:#949bad;margin-top:6px}.days span{flex:1;text-align:center}</style></head><body>
<h1>NovaDesk stats</h1><p>Updated ${new Date().toUTCString()} · refreshes every 30 s</p>
<div class="g">${Object.entries(stats).map(([k, v], i) => `<div class="c${i < 2 ? ' hl' : ''}"><b>${v ?? '–'}</b><span>${k}</span></div>`).join('')}</div>
<div class="chart"><span style="color:#949bad">Sessions per day (last 14 days)</span><div class="bars">${last14.map((d) => `<div class="bar" style="height:${Math.round(((meta.sessions[d] || 0) / maxS) * 100)}%"><i>${meta.sessions[d] || 0}</i></div>`).join('')}</div>
<div class="days">${last14.map((d) => `<span>${d.slice(5)}</span>`).join('')}</div></div></body></html>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  res.end(html);
}

// Plain HTTP: website, health check, update feed, /download (newest installer), /download/portable.
// WebSocket upgrades go to the signaling server.
const httpServer = http.createServer((req, res) => {
  if (!LIMITS.httpPerIp(clientIp(req))) { res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '10' }); return res.end('Too many requests\n'); }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (p === '/stats') return serveStats(url, res);
    if (p === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`NovaDesk ID server OK - ${online.size} online\n`); }
    // Public live number for the website (just a count, nothing else)
    if (p === '/api/live') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ online: [...online.keys()].filter((k) => !k.includes('#')).length })); }
    if (p === '/api/latest') return latestInfo(res).catch(() => { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{}'); });
    if (p === '/' && serveStatic('index.html', res, req)) return;
    if ((p === '/robots.txt' || p === '/sitemap.xml') && serveStatic(p.slice(1), res, req)) return;
    if (p.startsWith('/assets/') && serveStatic(p.slice(1), res, req)) return;
  }
  let m;
  if (p === '/download') m = [null, 'download'];
  else if (p === '/download/portable') m = [null, 'portable'];
  else m = /^\/update\/([\w.\-]+)$/.exec(p);
  if (m && req.method === 'GET') {
    return serveUpdate(m[1], res).catch((e) => {
      console.warn('update feed:', e.message);
      if (!res.headersSent) res.writeHead(e.code === 404 ? 404 : 502, { 'content-type': 'text/plain' });
      res.end('update feed unavailable: ' + e.message + '\n');
    });
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found\n');
});
const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_MSG });

wss.on('connection', (ws, req) => {
  const ip = clientIp(req);
  const count = socketsByIp.get(ip) || 0;
  if (count >= LIMITS.socketsPerIp || !LIMITS.connectPerIp(ip)) return ws.close(1008, 'rate limit');
  socketsByIp.set(ip, count + 1);
  ws.id = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const msgBudget = bucket(40, 400); // ICE candidates arrive in bursts; normal use is far below this
  let strikes = 0;

  ws.on('message', (raw) => {
    if (!msgBudget()) {
      if (++strikes > 50) ws.close(1008, 'rate limit');
      return;
    }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'register') {
      if (ws.id) return;
      const key = typeof msg.key === 'string' && msg.key.length >= 32 ? msg.key : null;
      if (!key) return send(ws, { type: 'error', error: 'bad-key' });
      // Extra connection for a session tab: "<id>#<tab>", only for the device that owns <id>.
      if (msg.tab != null) {
        const base = typeof msg.id === 'string' && /^\d{9}$/.test(msg.id) ? msg.id : null;
        const tab = String(msg.tab);
        if (!base || !/^[a-z0-9]{1,16}$/.test(tab) || owners[base] !== sha(key)) return send(ws, { type: 'error', error: 'bad-tab' });
        const addr = `${base}#${tab}`;
        const prev = online.get(addr);
        if (prev && prev !== ws) prev.close();
        ws.id = addr;
        online.set(addr, ws);
        return send(ws, { type: 'registered', id: addr });
      }
      let id = typeof msg.id === 'string' && /^\d{9}$/.test(msg.id) ? msg.id : null;
      // Keep the requested ID only if this device owns it (or nobody does yet).
      if (!id || (owners[id] && owners[id] !== sha(key))) {
        if (!LIMITS.newIdPerIp(ip)) return ws.close(1008, 'too many new IDs');
        id = newId();
      }
      // Same device reconnecting: kick the stale socket.
      const old = online.get(id);
      if (old && old !== ws) { send(old, { type: 'error', error: 'replaced' }); old.close(); }
      owners[id] = sha(key);
      seen(id);
      saveOwners();
      ws.id = id;
      online.set(id, ws);
      send(ws, { type: 'registered', id });
      console.log(`[+] ${id} online (${online.size} total)`);
      return;
    }

    if (!ws.id) return;

    // Which of these desk IDs are online right now (for the green dots on recent sessions).
    if (msg.type === 'presence') {
      if (!ws.presenceBudget) ws.presenceBudget = bucket(0.5, 3);
      if (!ws.presenceBudget()) return;
      const ids = Array.isArray(msg.ids) ? msg.ids.slice(0, 100).map(String).filter((x) => /^\d{9}$/.test(x)) : [];
      const result = {};
      for (const x of ids) result[x] = online.has(x);
      return send(ws, { type: 'presence', online: result });
    }

    if (msg.type === 'relay') {
      const to = String(msg.to || '').slice(0, 40);
      const target = online.get(to);
      if (!target) return send(ws, { type: 'relay-failed', to, error: 'offline' });
      // A new connection request: limit how often one device can ask, and how often one can be asked.
      if (msg.data?.kind === 'hello') {
        meta.sessions[day()] = (meta.sessions[day()] || 0) + 1;
        saveMeta();
        if (!LIMITS.helloPerSender(ws.id.split('#')[0]) || !LIMITS.helloPerTarget(to)) {
          return send(ws, { type: 'relay-failed', to, error: 'rate-limited' });
        }
      }
      send(target, { type: 'relay', from: ws.id, data: msg.data });
    }
  });

  ws.on('close', () => {
    const n = (socketsByIp.get(ip) || 1) - 1;
    if (n > 0) socketsByIp.set(ip, n); else socketsByIp.delete(ip);
    if (ws.id && online.get(ws.id) === ws) {
      online.delete(ws.id);
      if (!ws.id.includes('#')) console.log(`[-] ${ws.id} offline (${online.size} total)`);
    }
  });
});

// Drop dead connections so IDs show as offline quickly.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

httpServer.listen(PORT, '0.0.0.0', () => console.log(`NovaDesk server listening on port ${PORT}`));
