'use strict';
// Relay (TURN) servers for PCs that can't reach each other directly.
//
// Normally the two PCs connect straight to each other. Behind some networks (phone hotspots,
// carrier-grade NAT, strict company firewalls) that's impossible and the session fails with
// "Connection lost". A TURN server relays the (still end-to-end encrypted) traffic for those cases.
// The app always tries the direct path first and only uses the relay when there is no other way.
//
// The server hands the app short-lived relay logins when it connects, so no TURN password is ever
// built into the app. Set ONE of these on the server:
//   Cloudflare (recommended, has a free monthly allowance):
//     CF_TURN_KEY_ID, CF_TURN_API_TOKEN   (Cloudflare dashboard: Realtime → TURN Server → Create)
//   Your own coturn with use-auth-secret:
//     TURN_URLS="turn:turn.example.com:3478,turns:turn.example.com:443?transport=tcp", TURN_SECRET
//   Any TURN service with a fixed login:
//     TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL

const crypto = require('crypto');

const CF_ID = process.env.CF_TURN_KEY_ID || '';
const CF_TOKEN = process.env.CF_TURN_API_TOKEN || '';
const CF_API = (process.env.CF_TURN_API || 'https://rtc.live.cloudflare.com/v1').replace(/\/+$/, '');
const URLS = String(process.env.TURN_URLS || '').split(/[,\s]+/).filter((u) => /^turns?:[^\s]+$/.test(u));
const SECRET = process.env.TURN_SECRET || '';
const USER = process.env.TURN_USERNAME || '';
const PASS = process.env.TURN_CREDENTIAL || '';

const TTL = 24 * 3600; // a login lasts a day...
const ROTATE = 6 * 3600 * 1000; // ...and a fresh one is made every 6 hours, so a session never runs into the end

const mode = CF_ID && CF_TOKEN ? 'cloudflare' : URLS.length && SECRET ? 'secret' : URLS.length && USER && PASS ? 'static' : '';

// Only what a browser can use: stun/turn/turns addresses, a login, at most a handful
function clean(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : [list]) {
    if (!s || typeof s !== 'object') continue;
    // Port 53 (DNS) addresses get blocked by many networks and slow down connecting
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => typeof u === 'string' && /^(stun|turns?):[^\s]{3,200}$/.test(u) && !/:53(\?|$)/.test(u));
    if (!urls.length) continue;
    const turn = urls.some((u) => u.startsWith('turn'));
    if (turn && (typeof s.username !== 'string' || typeof s.credential !== 'string')) continue;
    out.push(turn ? { urls, username: s.username, credential: s.credential } : { urls });
    if (out.length >= 4) break;
  }
  return out;
}

// Newer API answers {iceServers: [...]}, the older one {iceServers: {urls, username, credential}};
// clean() takes either. If the newer address isn't there, the older one is tried.
async function cloudflare() {
  let last = '';
  for (const path of ['generate-ice-servers', 'generate']) {
    const r = await fetch(`${CF_API}/turn/keys/${encodeURIComponent(CF_ID)}/credentials/${path}`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + CF_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 404) { last = '404'; continue; }
    if (!r.ok) throw new Error('cloudflare turn ' + r.status + (r.status === 401 || r.status === 403 ? ' (check CF_TURN_KEY_ID and CF_TURN_API_TOKEN)' : ''));
    return clean((await r.json()).iceServers);
  }
  throw new Error('cloudflare turn ' + last);
}

// coturn "use-auth-secret": user = expiry time, password = HMAC of it
function fromSecret() {
  const username = `${Math.floor(Date.now() / 1000) + TTL}:novadesk`;
  const credential = crypto.createHmac('sha1', SECRET).update(username).digest('base64');
  return clean([{ urls: URLS, username, credential }]);
}

let current = [];
let timer = null;
let failures = 0;
let onChange = null;

async function refresh() {
  clearTimeout(timer);
  try {
    const next = mode === 'cloudflare' ? await cloudflare() : mode === 'secret' ? fromSecret() : clean([{ urls: URLS, username: USER, credential: PASS }]);
    if (!next.some((s) => s.urls.some((u) => u.startsWith('turn')))) throw new Error('no relay address in the answer');
    current = next;
    failures = 0;
    onChange?.(current);
    if (mode !== 'static') timer = setTimeout(refresh, ROTATE);
  } catch (e) {
    // keep the old login (it's valid for a day) and try again soon
    console.warn('relay (TURN) login failed:', e.message);
    timer = setTimeout(refresh, Math.min(30 * 60000, 15000 * 2 ** failures++));
  }
  if (timer?.unref) timer.unref();
}

module.exports = {
  mode,
  // The relay servers to give the app now ([] when none is set up)
  servers: () => current,
  // start fetching; cb(list) runs each time a new login is ready
  start(cb) { onChange = cb; if (mode) { console.log('relay (TURN):', mode); refresh(); } },
};
