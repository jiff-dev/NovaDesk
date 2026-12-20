'use strict';
// Optional sign-in for technicians with Discord or Google.
//
// What it's for: the Accept window on the customer's PC can show "Signed in with Discord: <name>",
// a name the server checked, so scammers can't just type someone else's name. It never replaces
// Accept and customers never need an account.
//
// How: the app opens /auth/start?p=<provider>&s=<random state> in the normal browser. After the
// person signs in, the provider sends them back to /auth/callback/<provider>. The server reads only
// the account's ID, name and picture, and makes a signed token. The app picks it up from
// /auth/poll?s=<state> and sends it when it connects to the ID server. Nothing is stored on the
// server: the token is signed with AUTH_SECRET (changing it signs everyone out).
//
// Environment: AUTH_SECRET, PUBLIC_URL (e.g. https://novadesk.download), DISCORD_CLIENT_ID,
// DISCORD_CLIENT_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. AUTH_DEV=1 adds a fake "dev"
// provider for local tests (never set it on the real server).
//
// Badges: BADGES="discord:123456=owner,google:987=staff+partner" gives those accounts badges. Only
// the server can hand them out (they come from this list, never from the token or the app), so
// changing the list takes effect the next time the app connects. AUTH_DEV=1 also reads
// "dev:<code>" entries for tests.

const crypto = require('crypto');

const SECRET = process.env.AUTH_SECRET || '';
const PUBLIC_URL = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const TOKEN_DAYS = 180;

const PROVIDERS = {
  discord: {
    id: process.env.DISCORD_CLIENT_ID, secret: process.env.DISCORD_CLIENT_SECRET,
    authorize: (cid, redirect, state) => 'https://discord.com/oauth2/authorize?' + new URLSearchParams({ client_id: cid, response_type: 'code', redirect_uri: redirect, scope: 'identify', state, prompt: 'none' }),
    token: 'https://discord.com/api/oauth2/token',
    async profile(access) {
      const r = await fetch('https://discord.com/api/users/@me', { headers: { authorization: 'Bearer ' + access } });
      if (!r.ok) throw new Error('discord profile ' + r.status);
      const u = await r.json();
      return {
        uid: 'discord:' + u.id,
        name: u.global_name || u.username,
        handle: /^[\w.]{2,32}$/.test(u.username || '') ? '@' + u.username : '', // unique on Discord, unlike the display name
        avatar: u.avatar && /^\w+$/.test(u.avatar) && /^\d+$/.test(u.id) ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : '',
      };
    },
  },
  google: {
    id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET,
    authorize: (cid, redirect, state) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: cid, response_type: 'code', redirect_uri: redirect, scope: 'openid profile', state, prompt: 'select_account' }),
    token: 'https://oauth2.googleapis.com/token',
    async profile(access) {
      const r = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: 'Bearer ' + access } });
      if (!r.ok) throw new Error('google profile ' + r.status);
      const u = await r.json();
      return { uid: 'google:' + u.sub, name: u.name || u.given_name || 'Google user', avatar: /^https:\/\/lh\d\.googleusercontent\.com\//.test(u.picture || '') ? u.picture : '' };
    },
  },
};
if (process.env.AUTH_DEV === '1') PROVIDERS.dev = { id: 'dev', secret: 'dev', dev: true };

const BADGE_KINDS = ['owner', 'staff', 'partner', 'supporter', 'beta'];
const BADGES = new Map();
for (const part of String(process.env.BADGES || '').split(/[,;\s]+/)) {
  const m = /^(\w+:[\w.-]{1,64})=([\w+|]+)$/.exec(part.trim());
  if (!m) continue;
  const list = m[2].toLowerCase().split(/[+|]/).filter((b) => BADGE_KINDS.includes(b));
  if (list.length) BADGES.set(m[1], [...new Set(list)].sort((a, b) => BADGE_KINDS.indexOf(a) - BADGE_KINDS.indexOf(b)));
}
const badgesFor = (uid) => BADGES.get(uid) || [];

const enabled = (p) => !!(SECRET && PUBLIC_URL && PROVIDERS[p]?.id && PROVIDERS[p]?.secret);
const providers = () => Object.keys(PROVIDERS).filter(enabled);

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const sign = (data) => b64(crypto.createHmac('sha256', SECRET).update(data).digest());
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 40) || 'NovaDesk user';

function makeToken(user, via) {
  const body = b64(JSON.stringify({ u: user.uid, n: cleanName(user.name), h: user.handle || '', a: user.avatar || '', v: via, t: Date.now() }));
  return 'v1.' + body + '.' + sign('v1.' + body);
}
// The checked identity in a token, or null (bad signature, too old, login turned off)
function readToken(token) {
  if (!SECRET || typeof token !== 'string' || token.length > 2000) return null;
  const m = /^v1\.([\w-]+)\.([\w-]+)$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign('v1.' + m[1])), got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let d; try { d = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return null; }
  if (!d || typeof d.u !== 'string' || !PROVIDERS[d.v] || Date.now() - d.t > TOKEN_DAYS * 86400000) return null;
  return { name: cleanName(d.n), handle: typeof d.h === 'string' && /^@[\w.]{2,32}$/.test(d.h) ? d.h : '', avatar: typeof d.a === 'string' ? d.a : '', via: d.v, uid: d.u, badges: badgesFor(d.u) };
}

// state -> { p, t, result }: sign-ins in progress (10 minutes to finish)
const pending = new Map();
const tidy = () => { const old = Date.now() - 600000; for (const [k, v] of pending) if (v.t < old) pending.delete(k); };
const goodState = (s) => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);

const page = (title, text, ok) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NovaDesk</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaf0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:420px;padding:32px;border:1px solid #262a33;border-radius:14px;background:#161920;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#9aa1ad}.mark{width:44px;height:44px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;font-size:22px;background:${ok ? '#173a2a' : '#3a1a1f'};color:${ok ? '#4ade80' : '#f87171'}}</style></head>
<body><main><div class="mark">${ok ? '✓' : '!'}</div><h1>${title}</h1><p>${text}</p></main></body></html>`;
const html = (res, code, title, text, ok) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(page(title, text, ok)); };
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function exchange(p, code) {
  const prov = PROVIDERS[p];
  if (prov.dev) return { uid: 'dev:tester', name: 'Dev Tester', handle: '@devtester', avatar: '' };
  const r = await fetch(prov.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: prov.id, client_secret: prov.secret, grant_type: 'authorization_code', code, redirect_uri: `${PUBLIC_URL}/auth/callback/${p}` }),
  });
  if (!r.ok) throw new Error(p + ' token ' + r.status);
  const t = await r.json();
  if (!t.access_token) throw new Error(p + ' no access token');
  return prov.profile(t.access_token);
}

// HTTP routes. True if handled.
function handle(url, req, res) {
  const p = url.pathname;
  if (!p.startsWith('/auth/') && p !== '/api/auth') return false;
  if (req.method !== 'GET') { res.writeHead(405); res.end(); return true; }
  if (p === '/api/auth') { json(res, 200, { providers: providers() }); return true; }
  if (p === '/auth/start') {
    const prov = url.searchParams.get('p'), state = url.searchParams.get('s');
    if (!enabled(prov) || !goodState(state)) { html(res, 400, 'Sign-in not available', 'This sign-in option is not set up on the server.', false); return true; }
    tidy();
    if (pending.size > 5000) { html(res, 503, 'Busy', 'Too many sign-ins right now. Try again in a minute.', false); return true; }
    pending.set(state, { p: prov, t: Date.now(), result: null });
    const redirect = `${PUBLIC_URL}/auth/callback/${prov}`;
    const to = PROVIDERS[prov].dev ? `${redirect}?code=${state.slice(0, 8)}&state=${state}` : PROVIDERS[prov].authorize(PROVIDERS[prov].id, redirect, state);
    res.writeHead(302, { location: to, 'cache-control': 'no-store' });
    res.end();
    return true;
  }
  let m;
  if ((m = /^\/auth\/callback\/(\w+)$/.exec(p))) {
    const prov = m[1], state = url.searchParams.get('state'), code = url.searchParams.get('code');
    const entry = goodState(state) && pending.get(state);
    if (!entry || entry.p !== prov || entry.result) { html(res, 400, 'Sign-in expired', 'Go back to NovaDesk and click Sign in again.', false); return true; }
    if (!code || code.length > 2000) { pending.delete(state); html(res, 400, 'Sign-in cancelled', 'Nothing was changed. You can close this tab.', false); return true; }
    exchange(prov, code).then((user) => {
      entry.result = { token: makeToken(user, prov), name: cleanName(user.name), handle: user.handle || '', avatar: user.avatar || '', via: prov, uid: user.uid, badges: badgesFor(user.uid) };
      html(res, 200, 'Signed in', 'Go back to NovaDesk. You can close this tab.', true);
    }).catch((e) => {
      console.warn('sign-in failed:', e.message);
      pending.delete(state);
      html(res, 502, 'Sign-in failed', 'Go back to NovaDesk and try again.', false);
    });
    return true;
  }
  if (p === '/auth/poll') {
    const state = url.searchParams.get('s');
    const entry = goodState(state) && pending.get(state);
    if (!entry) { json(res, 404, { error: 'unknown' }); return true; }
    if (!entry.result) { json(res, 202, { pending: true }); return true; }
    pending.delete(state); // picked up once
    json(res, 200, entry.result);
    return true;
  }
  res.writeHead(404); res.end();
  return true;
}

module.exports = { handle, readToken, providers };
