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
const auth = require('./auth'); // optional Discord / Google sign-in for technicians
const turn = require('./turn'); // optional relay for PCs that can't connect directly

const PORT = Number(process.env.PORT || 8080);
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'ids.json');
const MAX_MSG = 64 * 1024;

let owners = {}; // id -> sha256(deviceKey)
// ---- usage stats (for the private /stats page): first/last seen per device + daily session counts
const META_FILE = path.join(path.dirname(DB_FILE), 'stats.json');
// devices: id -> {f: firstSeen, l: lastSeen, v: app version}; sessions: 'YYYY-MM-DD' -> count
// downloads: 'YYYY-MM-DD' -> {i: installer clicks, p: portable clicks, u: unique visitors who downloaded}
let meta = { devices: {}, sessions: {}, downloads: {} };
try { meta = { devices: {}, sessions: {}, downloads: {}, ...JSON.parse(fs.readFileSync(META_FILE, 'utf8')) }; } catch { /* first run */ }
let metaTimer = null;
const saveMeta = () => {
  if (metaTimer) return;
  metaTimer = setTimeout(() => { metaTimer = null; fs.writeFile(META_FILE, JSON.stringify(meta), () => {}); }, 5000);
};
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
function seen(id, version) {
  const now = Date.now();
  const d = meta.devices[id] || (meta.devices[id] = { f: now, l: now });
  d.l = now;
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) d.v = version;
  saveMeta();
}
// Website downloads, counted here (GitHub's own counter also includes auto-updates).
// Link-preview bots (Discord, WhatsApp...) are not counted. Unique = one per visitor per day (salted IP hash, kept in memory only).
const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|discord|slack|whatsapp|telegram|curl|wget|python|headless/i;
const DL_SALT = crypto.randomBytes(16).toString('hex');
let dlSeen = { day: '', set: new Set() };
function countDownload(kind, req) {
  if (BOT_UA.test(String(req.headers['user-agent'] || ''))) return;
  const today = day();
  const rec = meta.downloads[today] || (meta.downloads[today] = { i: 0, p: 0, u: 0 });
  rec[kind === 'portable' ? 'p' : 'i']++;
  if (dlSeen.day !== today) dlSeen = { day: today, set: new Set() };
  const who = sha(DL_SALT + clientIp(req));
  if (!dlSeen.set.has(who)) { dlSeen.set.add(who); rec.u++; }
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
// Relay logins go out with every 'registered', and to everyone online whenever a fresh one is made
const iceInfo = () => { const ice = turn.servers(); return ice.length ? { ice } : {}; };
turn.start((ice) => { const msg = JSON.stringify({ type: 'ice', ice }); for (const ws of online.values()) if (ws.readyState === 1) ws.send(msg); });

// ---- auto-update feed
// The app checks <server>/update/latest.yml. We answer from the newest GitHub Release.
// For a private repo set GITHUB_TOKEN (read-only "Contents" access) in the server's environment;
// the token stays here and is never shipped inside the app.
const GH_REPO = process.env.GITHUB_REPO || 'jiff-dev/NovaDesk';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
let releaseCache = { t: 0, data: null };

// The repository is public, so GitHub works without a token too (a token only raises the API rate
// limit). If GitHub rejects the token (expired or deleted: 401/403), stop sending it instead of
// failing every download.
let tokenRejected = false;
function ghHeaders(accept = 'application/vnd.github+json') {
  const h = { accept, 'user-agent': 'novadesk-server', 'x-github-api-version': '2022-11-28' };
  if (GH_TOKEN && !tokenRejected) h.authorization = `Bearer ${GH_TOKEN}`;
  return h;
}
async function ghFetch(url, accept) {
  let r = await fetch(url, { headers: ghHeaders(accept), signal: AbortSignal.timeout(10000) });
  if ((r.status === 401 || r.status === 403) && GH_TOKEN && !tokenRejected) {
    tokenRejected = true;
    console.warn(`GitHub rejected GITHUB_TOKEN (${r.status}): continuing without it. Replace or remove GITHUB_TOKEN in the server settings.`);
    r = await fetch(url, { headers: ghHeaders(accept), signal: AbortSignal.timeout(10000) });
  }
  return r;
}

// Newest release, cached for a minute. If GitHub can't be reached, the last one we had keeps
// downloads and updates working (an old installer beats an error page).
async function latestRelease() {
  if (releaseCache.data && Date.now() - releaseCache.t < 60000) return releaseCache.data;
  try {
    const r = await ghFetch(`https://api.github.com/repos/${GH_REPO}/releases/latest`);
    if (!r.ok) throw new Error(`GitHub said ${r.status}`);
    releaseCache = { t: Date.now(), data: await r.json() };
  } catch (e) {
    if (!releaseCache.data) throw e;
    console.warn('update feed: using the last known release,', e.message);
    releaseCache.t = Date.now() - 30000; // try GitHub again in 30 s
  }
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
  // Public download link: no API call, no token, no rate limit
  const link = asset.browser_download_url;
  if (/\.ya?ml$/i.test(name)) {
    // Small file: return it directly so it's never cached stale.
    const r = await fetch(link, { headers: { 'user-agent': 'novadesk-server' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`asset fetch ${r.status}`);
    res.writeHead(200, { 'content-type': 'text/yaml', 'cache-control': 'no-store' });
    return res.end(await r.text());
  }
  res.writeHead(302, { location: link, 'cache-control': 'no-store' });
  return res.end();
}

// ---- website (server/site): the download page
const SITE = path.join(__dirname, 'site');
const TYPES = { '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css', '.js': 'text/javascript', '.ico': 'image/x-icon' };
// Every /assets/... link in the HTML gets ?v=<file hash>, so when an image changes
// browsers fetch the new one right away, while unchanged files stay cached.
const fileHash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
// The website uses the app's own colour icons: <i data-ic="name"></i> becomes the icon's SVG
// (add data-mono for a plain one, e.g. on a coloured button), and the colours are inlined.
const APP_UI = path.join(__dirname, '..', 'app', 'src', 'renderer');
let iconCache = null;
function loadIcons() {
  const stamp = ['icons.js', 'icons.css'].map((f) => { try { return fs.statSync(path.join(APP_UI, f)).mtimeMs; } catch { return 0; } }).join();
  if (iconCache?.stamp === stamp) return iconCache;
  let set = {}, line = {}, css = '';
  try { [set, line] = require('vm').runInNewContext(fs.readFileSync(path.join(APP_UI, 'icons.js'), 'utf8') + ';[ICON_SET, typeof LINE_SET === "object" ? LINE_SET : {}]', {}); } catch (e) { console.warn('icons', e.message); }
  try { css = fs.readFileSync(path.join(APP_UI, 'icons.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim(); } catch {}
  return (iconCache = { stamp, set, line, css });
}
// The site now uses the same thin line icons as the app; the colour set is the fallback.
function iconSvg(name, mono) {
  const ln = loadIcons().line[name];
  if (ln) return `<svg class="ln" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ln}</svg>`;
  const body = loadIcons().set[name];
  if (!body) return '';
  return `<svg class="ic${mono ? ' ic-mono' : ''}" viewBox="0 0 256 256" aria-hidden="true">${body}${mono ? '' : `<g class="R" clip-path="url(#icR)">${body}</g>`}</svg>`;
}
const ICON_DEFS = '<svg class="icon-defs" width="0" height="0" aria-hidden="true"><defs><clipPath id="icR" clipPathUnits="userSpaceOnUse"><rect x="128" y="-40" width="200" height="336"/></clipPath></defs></svg>';
function withIcons(html) {
  html = html.replace(/<i data-ic="([\w-]+)"( data-mono)?><\/i>/g, (m, name, mono) => iconSvg(name, !!mono) || m);
  if (!html.includes('<svg class="ic')) return html;
  return html
    .replace('</head>', `<style>${loadIcons().css}</style></head>`)
    .replace(/<body([^>]*)>/, (m) => m + ICON_DEFS);
}
function versionedHtml(file) {
  return withIcons(fs.readFileSync(file, 'utf8')).replace(/(["'(])\/assets\/([\w\-./]+?\.[a-z0-9]+)(["')])/gi, (m, a, name, b) => {
    try { return `${a}/assets/${name}?v=${fileHash(path.join(SITE, 'assets', name))}${b}`; } catch { return m; }
  });
}
// Files are kept in memory and only read again when they change on disk. The home page used to
// re-read and re-hash every image it links to on each visit, which blocked the connection server.
const staticCache = new Map(); // rel -> { stamp, data, etag }
function siteStamp(file) {
  const own = fs.statSync(file).mtimeMs;
  if (!file.endsWith('.html')) return String(own);
  // a page's links carry its assets' hashes, so the page is rebuilt when any asset or icon changes
  let latest = 0;
  for (const dir of [path.join(SITE, 'assets'), APP_UI]) {
    try { for (const f of fs.readdirSync(dir)) latest = Math.max(latest, fs.statSync(path.join(dir, f)).mtimeMs); } catch {}
  }
  return own + ':' + latest;
}
function cachedFile(rel, file) {
  const hit = staticCache.get(rel);
  if (hit && Date.now() - hit.checked < 2000) return hit;
  const stamp = siteStamp(file);
  if (hit && hit.stamp === stamp) { hit.checked = Date.now(); return hit; }
  const data = rel.endsWith('.html') ? Buffer.from(versionedHtml(file)) : fs.readFileSync(file);
  const entry = { stamp, data, etag: '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"', checked: Date.now() };
  if (staticCache.size > 200) staticCache.clear();
  staticCache.set(rel, entry);
  return entry;
}
function serveStatic(rel, res, req) {
  if (!/^[\w\-]+(\/[\w\-]+)*\.[a-z0-9]+$/i.test(rel)) return false; // no traversal, no odd names
  const file = path.join(SITE, rel);
  let data, etag;
  try { ({ data, etag } = cachedFile(rel, file)); } catch { return false; }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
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

// ---- public changelog: /changelog (page) and /api/changelog (JSON)
// Same notes the app shows in its "What's new" popup: app/src/renderer/changelog.js
function loadChangelog() {
  try {
    const file = require.resolve('../app/src/renderer/changelog.js');
    delete require.cache[file];
    const list = require(file);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
const CHANGELOG_ICONS = { activity: '⚡', chat: '🌍', terminal: '⌨️', clock: '🕒', download: '⬇️', check: '✅', search: '🔎', monitor: '🖥️', mouse: '🖱️', star: '⭐' };
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function agoText(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!isFinite(s)) return '';
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : d + ' days ago';
}
async function serveChangelog(res, json) {
  const list = loadChangelog();
  let latest = null;
  try { const r = await latestRelease(); latest = { version: String(r.tag_name || '').replace(/^v/, ''), published: r.published_at }; } catch {}
  if (json) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
    return res.end(JSON.stringify({ latest, entries: list }));
  }
  const fmtDate = (d) => { const t = new Date(d + 'T12:00:00Z'); return isNaN(t) ? '' : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  const entries = list.map((e, i) => `
    <article class="entry${i === 0 ? ' newest' : ''}">
      <div class="when"><span class="ver">v${escHtml(e.version)}</span>${i === 0 ? '<span class="new">Latest notes</span>' : ''}<time datetime="${escHtml(e.date)}">${escHtml(fmtDate(e.date))}</time></div>
      <div class="body">
        <h2>${escHtml(e.title)}</h2>${e.intro ? `
        <p class="intro">${escHtml(e.intro)}</p>` : ''}
        <ul>${(e.items || []).map((it) => `<li><span class="cl-ic">${iconSvg(it.icon) || CHANGELOG_ICONS[it.icon] || '•'}</span><div><b>${escHtml(it.title)}</b><p>${escHtml(it.text)}</p></div></li>`).join('')}</ul>
      </div>
    </article>`).join('');
  const badge = latest ? `<span class="badge"><span class="live"></span>Latest version <b>v${escHtml(latest.version)}</b> · updated ${escHtml(agoText(latest.published))}</span>` : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Changelog · NovaDesk</title>
<meta name="description" content="Every NovaDesk update and what changed: new features, speed-ups and fixes for the free remote desktop for Windows.">
<link rel="canonical" href="https://novadesk.download/changelog">
<meta property="og:title" content="NovaDesk changelog"><meta property="og:description" content="Every NovaDesk update and what changed."><meta property="og:image" content="https://novadesk.download/assets/og-card.png?v=3">
<link rel="icon" type="image/svg+xml" href="/assets/icon.svg"><meta name="theme-color" content="#111214">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
:root{--bg:#111214;--surface:#16171a;--surface-2:#1c1d21;--line:#2a2c31;--line-2:#36383e;--text:#ececee;--muted:#8e9098;--accent:#3d7cf2;--ok:#2fb67a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 Inter,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line)}
.wrap{max-width:860px;margin:0 auto;padding:0 24px}
nav .wrap{display:flex;align-items:center;gap:22px;height:60px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:16px}.brand img{width:26px;height:26px}
nav .sp{flex:1}nav .lk{color:var(--muted);font-size:14.5px}nav .lk:hover{color:var(--text)}
.btn{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:6px;font-weight:600;font-size:14px;background:var(--accent);color:#fff}
header{padding:64px 0 28px}
h1{font-size:44px;letter-spacing:-.03em;line-height:1.1;margin:0 0 12px;font-weight:700}
.lead{color:var(--muted);font-size:17px;margin:0 0 18px;max-width:560px}
.badge{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:var(--muted)}
.badge b{color:var(--text);font-weight:600}
.live{width:7px;height:7px;border-radius:50%;background:var(--ok)}
main{padding-bottom:80px}
.entry{display:grid;grid-template-columns:150px 1fr;gap:28px;padding:32px 0;border-top:1px solid var(--line)}
.when{display:flex;flex-direction:column;align-items:flex-start;gap:6px;position:sticky;top:84px;align-self:start}
.ver{font:500 14px/1 "JetBrains Mono",ui-monospace,monospace;padding:6px 9px;border-radius:5px;border:1px solid var(--line-2)}
.newest .ver{border-color:var(--accent);color:#fff}
.new{font-size:12.5px;color:var(--muted)}
time{color:var(--muted);font-size:14px}
h2{margin:0 0 14px;font-size:22px;letter-spacing:-.015em;font-weight:600}
.intro{margin:-4px 0 16px;color:var(--muted);font-size:16px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;gap:14px;padding:14px 0;border-top:1px solid var(--line)}
li:first-child{border-top:0;padding-top:4px}
.cl-ic{flex:none;width:22px;height:22px;margin-top:2px;color:var(--muted);font-size:16px;line-height:22px;text-align:center}.cl-ic svg{width:20px;height:20px}
li b{display:block;font-size:15.5px;font-weight:600}li p{margin:2px 0 0;color:var(--muted);font-size:15px;line-height:1.55}
footer{border-top:1px solid var(--line);padding:26px 0 40px;color:var(--muted);font-size:14px}
footer .wrap{display:flex;gap:20px;align-items:center}footer .sp{flex:1}footer a:hover{color:var(--text)}
@media (max-width:700px){.entry{grid-template-columns:1fr;gap:12px}.when{position:static;flex-direction:row;align-items:center}h1{font-size:36px}}
</style></head>
<body>
<nav><div class="wrap"><a class="brand" href="/"><img src="/assets/icon.svg" alt="">NovaDesk</a><span class="sp"></span><a class="lk" href="/">Home</a><a class="lk" href="https://discord.gg/z6YEMq3CGC" target="_blank" rel="noopener">Discord</a><a class="btn" href="/download">Download</a></div></nav>
<header><div class="wrap"><h1>Changelog</h1><p class="lead">Every NovaDesk update and what changed. The app updates itself, so you always have the newest version.</p>${badge}</div></header>
<main><div class="wrap">${entries || '<p class="lead">No notes yet.</p>'}</div></main>
<footer><div class="wrap"><span>© NovaDesk · Free remote desktop for Windows</span><span class="sp"></span><a href="/">novadesk.download</a></div></footer>
</body></html>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' });
  res.end(withIcons(html));
}

// ---- private stats page: https://<server>/stats?key=<STATS_KEY>
const STATS_KEY = process.env.STATS_KEY || '';
let dlCache = { t: 0, n: null };
async function downloadCount() {
  if (Date.now() - dlCache.t < 10 * 60 * 1000) return dlCache.n;
  try {
    let n = 0;
    for (let page = 1; page <= 10; page++) {
      const r = await ghFetch(`https://api.github.com/repos/${GH_REPO}/releases?per_page=100&page=${page}`);
      if (!r.ok) break;
      const list = await r.json();
      for (const rel of list) for (const a of rel.assets || []) if (/\.exe$/i.test(a.name)) n += a.download_count || 0;
      if (list.length < 100) break;
    }
    dlCache = { t: Date.now(), n };
  } catch {}
  return dlCache.n;
}
const ADMIN_COOKIE = 'nd_admin';
const adminToken = () => sha('novadesk-admin:' + STATS_KEY);
const loginLimit = limiter(5 / 300, 5);
function isAdmin(url, req) {
  if (!STATS_KEY) return false;
  const q = String(url.searchParams.get('key') || '');
  if (q) {
    const a = Buffer.from(q), b = Buffer.from(STATS_KEY);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  const c = /(?:^|;\s*)nd_admin=([a-f0-9]{64})/.exec(String(req.headers.cookie || ''));
  return !!c && crypto.timingSafeEqual(Buffer.from(c[1]), Buffer.from(adminToken()));
}
const ADMIN_CSS = `*{box-sizing:border-box}body{margin:0;background:#07080d;color:#eef0f5;font:15px/1.5 "Segoe UI",Inter,system-ui,sans-serif;padding:34px 38px 60px}
a{color:#9fb8ff}h1{margin:0;font-size:26px;letter-spacing:-.02em;display:flex;align-items:center;gap:12px}h1 img{width:34px;height:34px}
.top{display:flex;align-items:center;gap:16px;margin-bottom:6px}.top .sp{flex:1}.sub{color:#949bad;margin:0 0 26px;font-size:13.5px}
h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#9fb8ff;margin:30px 0 12px;font-weight:700}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;max-width:1240px}
.c{background:#11141c;border:1px solid #232838;border-radius:16px;padding:18px 20px}.c b{display:block;font-size:34px;font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.c span{color:#949bad;font-size:13px}.c small{display:block;color:#6f7690;font-size:12px;margin-top:2px}
.c.hl{background:linear-gradient(160deg,rgba(91,140,255,.16),rgba(138,99,255,.08));border-color:#3a4370}.c.hl b{background:linear-gradient(180deg,#fff,#b7c3ff);-webkit-background-clip:text;color:transparent}
.c.ok b{color:#4be39a}.chart{max-width:1240px;margin-top:12px;background:#11141c;border:1px solid #232838;border-radius:16px;padding:18px 20px}
.chart .t{display:flex;gap:18px;align-items:center;color:#949bad;font-size:13px}.chart .t b{color:#eef0f5;font-size:14px}.k{display:inline-flex;align-items:center;gap:6px}.k i{width:10px;height:10px;border-radius:3px;display:inline-block}
.bars{display:flex;align-items:flex-end;gap:5px;height:150px;margin-top:22px}.col{flex:1;display:flex;flex-direction:column-reverse;height:100%;position:relative}
.col em{position:absolute;top:-17px;left:-4px;right:-4px;text-align:center;font-style:normal;font-size:10.5px;color:#949bad}
.s{border-radius:3px 3px 0 0;min-height:0}.s.a{background:linear-gradient(#7aa2ff,#5b8cff)}.s.b{background:#c07bff}.s.c2{background:linear-gradient(#4be39a,#1aa86a)}.s.d{background:linear-gradient(#ffc86b,#ff9a3d)}
.days{display:flex;gap:5px;font-size:10px;color:#6f7690;margin-top:6px}.days span{flex:1;text-align:center}
table{border-collapse:collapse;width:100%;max-width:620px;background:#11141c;border:1px solid #232838;border-radius:16px;overflow:hidden}
td,th{padding:11px 18px;text-align:left;border-bottom:1px solid #1d2130;font-variant-numeric:tabular-nums}th{color:#949bad;font-weight:600;font-size:13px}
.barcell{width:45%}.mini{height:8px;border-radius:4px;background:linear-gradient(90deg,#5b8cff,#8a63ff)}.tag{font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(75,227,154,.15);color:#4be39a;margin-left:8px}
.login{max-width:360px;margin:12vh auto;background:#11141c;border:1px solid #232838;border-radius:20px;padding:30px}
.login input{width:100%;padding:13px 14px;border-radius:12px;border:1px solid #2e3547;background:#07080d;color:#fff;font-size:15px;margin:14px 0}
.login button,.btn{width:100%;padding:13px;border:0;border-radius:12px;background:linear-gradient(135deg,#5b8cff,#8a63ff);color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.btn{width:auto;padding:8px 16px;font-size:13px;text-decoration:none;background:#1b2030;border:1px solid #2e3547}.err{color:#ff6b7a;font-size:13px}`;
function adminLogin(res, msg = '') {
  res.writeHead(msg ? 401 : 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'x-frame-options': 'DENY' });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>NovaDesk admin</title><style>${ADMIN_CSS}</style></head><body>
<form class="login" method="post" action="/admin"><h1><img src="/assets/icon.svg" alt="">Admin</h1><input type="password" name="key" placeholder="Admin key" autofocus autocomplete="current-password">
${msg ? `<div class="err">${msg}</div>` : ''}<button>Log in</button></form></body></html>`);
}
async function adminPost(req, res) {
  const ip = clientIp(req);
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 2000) return res.writeHead(413).end(); }
  const key = new URLSearchParams(body).get('key') || '';
  if (!loginLimit(ip)) return adminLogin(res, 'Too many tries. Wait a few minutes.');
  const a = Buffer.from(key), b = Buffer.from(STATS_KEY);
  if (!STATS_KEY || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return adminLogin(res, 'Wrong key.');
  res.writeHead(303, { location: '/admin', 'set-cookie': `${ADMIN_COOKIE}=${adminToken()}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`, 'cache-control': 'no-store' });
  res.end();
}
async function serveStats(url, res, req) {
  if (url.searchParams.get('logout') != null) {
    res.writeHead(303, { location: '/admin', 'set-cookie': `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    return res.end();
  }
  if (!isAdmin(url, req)) {
    if (url.pathname === '/admin' && STATS_KEY) return adminLogin(res);
    res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found\n');
  }
  const now = Date.now(), H = 3600e3, D = 24 * H;
  const devs = Object.values(meta.devices);
  const active = (ms) => devs.filter((d) => now - d.l < ms).length;
  const fresh = (ms) => devs.filter((d) => now - d.f < ms).length;
  const sumDays = (obj, days, f) => { let n = 0; for (let i = 0; i < days; i++) { const v = obj[day(now - i * D)]; n += v ? f(v) : 0; } return n; };
  const dlTotal = (v) => (v.i || 0) + (v.p || 0);
  const sess = (days) => sumDays(meta.sessions, days, (v) => v);
  const dl = (days) => sumDays(meta.downloads, days, dlTotal);
  const dlDays = Object.keys(meta.downloads).sort();
  const dlAll = Object.values(meta.downloads).reduce((a, v) => a + dlTotal(v), 0);
  const instAll = Object.values(meta.downloads).reduce((a, v) => a + (v.i || 0), 0);
  const portAll = Object.values(meta.downloads).reduce((a, v) => a + (v.p || 0), 0);
  const onlineNow = [...online.keys()].filter((k) => !k.includes('#')).length;
  const gh = await downloadCount();
  let latest = '';
  try { latest = String((await latestRelease()).tag_name || '').replace(/^v/, ''); } catch {}
  const stats = {
    downloadsToday: dl(1), downloadsWeek: dl(7), downloadsMonth: dl(30), downloadsAll: dlAll, uniqueToday: meta.downloads[day()]?.u || 0,
    installer: instAll, portable: portAll, countingSince: dlDays[0] || day(),
    onlineNow, devicesEver: Object.keys(owners).length, activeToday: active(D), activeWeek: active(7 * D), activeMonth: active(30 * D),
    newToday: fresh(D), newWeek: fresh(7 * D), sessionsToday: sess(1), sessionsWeek: sess(7), sessionsMonth: sess(30), githubDownloadsInclUpdates: gh, latest,
  };
  if (url.searchParams.get('format') === 'json') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(stats)); }

  const N = 30, days = [...Array(N)].map((_, i) => day(now - (N - 1 - i) * D));
  const newPerDay = {};
  for (const d of devs) { const k = day(d.f); newPerDay[k] = (newPerDay[k] || 0) + 1; }
  const chart = (title, legend, series) => {
    const tot = (d) => series.reduce((a, s) => a + (s.get(d) || 0), 0);
    const max = Math.max(1, ...days.map(tot));
    return `<div class="chart"><div class="t"><b>${title}</b>${legend}</div><div class="bars">${days.map((d) => `<div class="col">${series.map((s) => `<div class="s ${s.cls}" style="height:${((s.get(d) || 0) / max) * 100}%"></div>`).join('')}${tot(d) ? `<em style="bottom:${(tot(d) / max) * 100}%;top:auto;margin-bottom:3px">${tot(d)}</em>` : ''}</div>`).join('')}</div>
<div class="days">${days.map((d, i) => `<span>${i % 3 === 0 ? d.slice(5) : ''}</span>`).join('')}</div></div>`;
  };
  const vers = {};
  for (const d of devs) if (now - d.l < 7 * D) { const v = d.v || 'older'; vers[v] = (vers[v] || 0) + 1; }
  const vlist = Object.entries(vers).sort((a, b) => (b[0] === 'older' ? -1 : a[0] === 'older' ? 1 : b[0].localeCompare(a[0], undefined, { numeric: true })));
  const vmax = Math.max(1, ...Object.values(vers));
  const card = (v, label, sub = '', cls = '') => `<div class="c ${cls}"><b>${v ?? '–'}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const pct = stats.downloadsAll ? Math.round((stats.newWeek && stats.downloadsWeek ? Math.min(100, (stats.newWeek / stats.downloadsWeek) * 100) : 0)) : 0;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="30"><title>NovaDesk admin</title><style>${ADMIN_CSS}</style></head><body>
<div class="top"><h1><img src="/assets/icon.svg" alt="">NovaDesk admin</h1><div class="sp"></div><a class="btn" href="/admin?format=json">JSON</a><a class="btn" href="/admin?logout">Log out</a></div>
<p class="sub">Updated ${new Date().toUTCString()} · refreshes every 30 s${latest ? ` · latest version <b>${latest}</b>` : ''}</p>
<h2>Downloads</h2><div class="g">
${card(stats.downloadsToday, 'Downloads today', `${stats.uniqueToday} unique people`, 'hl')}${card(stats.downloadsWeek, 'This week', '', 'hl')}${card(stats.downloadsMonth, 'This month', '', 'hl')}${card(stats.downloadsAll, 'All time', `counting since ${stats.countingSince}`, 'hl')}
${card(stats.installer, 'Installer', 'all time')}${card(stats.portable, 'Portable', 'all time')}${card(gh, 'GitHub total', 'includes auto-updates')}
</div>
${chart('Downloads per day', '<span class="k"><i style="background:#5b8cff"></i>Installer</span><span class="k"><i style="background:#c07bff"></i>Portable</span>', [{ cls: 'a', get: (d) => meta.downloads[d]?.i }, { cls: 'b', get: (d) => meta.downloads[d]?.p }])}
<h2>Users</h2><div class="g">
${card(onlineNow, 'Online right now', '', 'ok')}${card(stats.devicesEver, 'Installed & opened', 'all PCs ever')}${card(stats.newToday, 'New PCs today')}${card(stats.newWeek, 'New PCs this week', pct ? `${pct}% of this week's downloads` : '')}
${card(stats.activeToday, 'Active today')}${card(stats.activeWeek, 'Active this week')}${card(stats.activeMonth, 'Active this month')}
</div>
${chart('New PCs per day', '', [{ cls: 'c2', get: (d) => newPerDay[d] }])}
<h2>Sessions</h2><div class="g">${card(stats.sessionsToday, 'Sessions today')}${card(stats.sessionsWeek, 'This week')}${card(stats.sessionsMonth, 'This month')}</div>
${chart('Sessions per day', '', [{ cls: 'd', get: (d) => meta.sessions[d] }])}
<h2>Versions in use (active this week)</h2>
<table><tr><th>Version</th><th>PCs</th><th></th></tr>${vlist.map(([v, n]) => `<tr><td>${v === 'older' ? 'Older (before version reporting)' : v}${v === latest ? '<span class="tag">latest</span>' : ''}</td><td>${n}</td><td class="barcell"><div class="mini" style="width:${(n / vmax) * 100}%"></div></td></tr>`).join('') || '<tr><td colspan="3">No data yet</td></tr>'}</table>
</body></html>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'x-frame-options': 'DENY' });
  res.end(html);
}

// Plain HTTP: website, health check, update feed, /download (newest installer), /download/portable.
// WebSocket upgrades go to the signaling server.
const httpServer = http.createServer((req, res) => {
  if (!LIMITS.httpPerIp(clientIp(req))) { res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '10' }); return res.end('Too many requests\n'); }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (auth.handle(url, req, res)) return;
  if (req.method === 'POST' && p === '/admin') return adminPost(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (p === '/stats' || p === '/admin') return serveStats(url, res, req);
    if (p === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`NovaDesk ID server OK - ${online.size} online\n`); }
    // Public live number for the website (just a count, nothing else)
    if (p === '/api/live') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ online: [...online.keys()].filter((k) => !k.includes('#')).length })); }
    if (p === '/api/latest') return latestInfo(res).catch(() => { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{}'); });
    if (p === '/' && serveStatic('index.html', res, req)) return;
    if (p === '/changelog' || p === '/changelog/') return serveChangelog(res, false).catch(() => { res.writeHead(500); res.end(); });
    if (p === '/api/changelog') return serveChangelog(res, true).catch(() => { res.writeHead(500); res.end(); });
    if ((p === '/privacy' || p === '/privacy/') && serveStatic('privacy.html', res, req)) return;
    if ((p === '/robots.txt' || p === '/sitemap.xml') && serveStatic(p.slice(1), res, req)) return;
    if (p.startsWith('/assets/') && serveStatic(p.slice(1), res, req)) return;
  }
  let m;
  if (p === '/download') { m = [null, 'download']; if (req.method === 'GET') countDownload('installer', req); }
  else if (p === '/download/portable') { m = [null, 'portable']; if (req.method === 'GET') countDownload('portable', req); }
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
      // Signed in (optional): the checked name goes along with this device's connection requests
      ws.who = msg.auth ? auth.readToken(msg.auth) : null;
      const authInfo = msg.auth ? { who: ws.who, authBad: !ws.who } : {};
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
        return send(ws, { type: 'registered', id: addr, ...authInfo, ...iceInfo() });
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
      seen(id, msg.v);
      saveOwners();
      ws.id = id;
      online.set(id, ws);
      send(ws, { type: 'registered', id, ...authInfo, ...iceInfo() });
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
        if (!LIMITS.helloPerSender(ws.id.split('#')[0]) || !LIMITS.helloPerTarget(to)) {
          return send(ws, { type: 'relay-failed', to, error: 'rate-limited' });
        }
        // counted only when it goes through, so blocked spam doesn't inflate the stats
        meta.sessions[day()] = (meta.sessions[day()] || 0) + 1;
        saveMeta();
      }
      // The checked sign-in rides along with the connection request, set here by the server (never by the app)
      send(target, msg.data?.kind === 'hello' && ws.who ? { type: 'relay', from: ws.id, data: msg.data, who: { ...ws.who, uid: undefined } } : { type: 'relay', from: ws.id, data: msg.data });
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

// ---- Discord: announce each new release in the changelog channel (DISCORD_WEBHOOK in the environment)
const DISCORD_WEBHOOK = process.env.DISCORD_WEBHOOK || '';
async function announceRelease() {
  if (!DISCORD_WEBHOOK) return;
  let rel;
  try { rel = await latestRelease(); } catch { return; }
  const version = String(rel.tag_name || '').replace(/^v/, '');
  if (!version || rel.draft || meta.discordPosted === version) return;
  // first run: start from the current release, so only new updates get posted
  if (!meta.discordPosted) { meta.discordPosted = version; saveMeta(); return; }
  // the notes for this version, or the newest notes written since the last post (build numbers can skip)
  const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  const notes = loadChangelog();
  const entry = notes.find((e) => e.version === version) || (notes[0] && newer(notes[0].version, meta.discordPosted) ? notes[0] : null);
  const embed = {
    title: `NovaDesk ${version}${entry ? ': ' + entry.title : ' is out'}`,
    url: 'https://novadesk.download/changelog',
    color: 0x6a4dff,
    description: (entry?.intro ? entry.intro + '\n\n' : '') + 'Installed apps update by themselves. New here? Download it at https://novadesk.download',
    fields: entry ? entry.items.slice(0, 12).map((i) => ({ name: String(i.title).slice(0, 256), value: String(i.text).slice(0, 1024) })) : [],
    footer: { text: 'NovaDesk Updates' },
    timestamp: rel.published_at || new Date().toISOString(),
  };
  try {
    const r = await fetch(DISCORD_WEBHOOK + (DISCORD_WEBHOOK.includes('?') ? '&' : '?') + 'wait=true', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'NovaDesk Updates', embeds: [embed], allowed_mentions: { parse: [] } }),
    });
    if (!r.ok) { console.log(`[discord] post for ${version} failed: ${r.status} ${(await r.text()).slice(0, 200)}`); return; }
    meta.discordPosted = version;
    saveMeta();
    console.log(`[discord] announced ${version}`);
  } catch (e) { console.log('[discord] post failed:', e.message); }
}
setTimeout(announceRelease, 15000).unref();
setInterval(announceRelease, 2 * 60 * 1000).unref();

// Drop dead connections so IDs show as offline quickly.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

httpServer.listen(PORT, '0.0.0.0', () => console.log(`NovaDesk server listening on port ${PORT}`));
