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
try { owners = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { /* first run */ }
const saveOwners = () => fs.writeFile(DB_FILE, JSON.stringify(owners), () => {});

const online = new Map(); // id -> ws
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function newId() {
  let id;
  do { id = String(crypto.randomInt(100000000, 1000000000)); } while (owners[id] || online.has(id));
  return id;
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
  if (name === 'download') {
    const setup = rel.assets.find((a) => /setup\.exe$/i.test(a.name));
    if (!setup) throw Object.assign(new Error('no installer in latest release'), { code: 404 });
    name = setup.name;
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

// Plain HTTP: health check, update feed, and /download for the newest installer.
// WebSocket upgrades go to the signaling server.
const httpServer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let m;
  if (url.pathname === '/download') m = [null, 'download'];
  else m = /^\/update\/([\w.\-]+)$/.exec(url.pathname);
  if (m && req.method === 'GET') {
    return serveUpdate(m[1], res).catch((e) => {
      console.warn('update feed:', e.message);
      if (!res.headersSent) res.writeHead(e.code === 404 ? 404 : 502, { 'content-type': 'text/plain' });
      res.end('update feed unavailable: ' + e.message + '\n');
    });
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end(`NovaDesk ID server OK - ${online.size} online\n`);
});
const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_MSG });

wss.on('connection', (ws, req) => {
  ws.id = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'register') {
      if (ws.id) return;
      const key = typeof msg.key === 'string' && msg.key.length >= 32 ? msg.key : null;
      if (!key) return send(ws, { type: 'error', error: 'bad-key' });
      let id = typeof msg.id === 'string' && /^\d{9}$/.test(msg.id) ? msg.id : null;
      // Keep the requested ID only if this device owns it (or nobody does yet).
      if (!id || (owners[id] && owners[id] !== sha(key))) id = newId();
      // Same device reconnecting: kick the stale socket.
      const old = online.get(id);
      if (old && old !== ws) { send(old, { type: 'error', error: 'replaced' }); old.close(); }
      owners[id] = sha(key);
      saveOwners();
      ws.id = id;
      online.set(id, ws);
      send(ws, { type: 'registered', id });
      console.log(`[+] ${id} online (${online.size} total)`);
      return;
    }

    if (!ws.id) return;

    if (msg.type === 'relay') {
      const to = String(msg.to || '');
      const target = online.get(to);
      if (!target) return send(ws, { type: 'relay-failed', to, error: 'offline' });
      send(target, { type: 'relay', from: ws.id, data: msg.data });
    }
  });

  ws.on('close', () => {
    if (ws.id && online.get(ws.id) === ws) {
      online.delete(ws.id);
      console.log(`[-] ${ws.id} offline (${online.size} total)`);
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
