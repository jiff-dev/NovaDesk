'use strict';
// NovaDesk renderer: UI + ID-server link + WebRTC session (as host or viewer).

const $ = (id) => document.getElementById(id);
const fmtId = (id) => String(id || '').split('#')[0].replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
// Tab mode: this page runs one remote session inside a tab (see app-main.js openTab).
const PARAMS = new URLSearchParams(location.search);
const TAB = PARAMS.get('tab');
let TAB_PEER = PARAMS.get('peer'); // empty for the pre-loaded spare tab until it's assigned
const cleanId = (s) => String(s || '').replace(/\D/g, '');
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- icons
const ICONS = {
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  windows: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  speaker: '<path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5L6 9H2v6h4l5 4z"/><path d="M22 9l-6 6M16 9l6 6"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  power: '<path d="M18.4 6.6a9 9 0 1 1-12.8 0"/><path d="M12 2v10"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  arrowIn: '<path d="M19 5L5 19M5 9v10h10"/>',
  arrowOut: '<path d="M5 19L19 5M9 5h10v10"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  actual: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 9v6M8 9l-1.5 1.5M16 9v6M16 9l-1.5 1.5M12 10.5v.01M12 14v.01"/>',
  discord: '<path d="M8.5 15.5c2.3 1 4.7 1 7 0M8 7.5c2.6-1 5.4-1 8 0M7 17l-1.5 2.5C3.5 18.6 2 16 2 13c0-3 1-6 3-8.5C6.3 4 7.7 3.6 9 3.5l.6 1.5M17 17l1.5 2.5C20.5 18.6 22 16 22 13c0-3-1-6-3-8.5-1.3-.5-2.7-.9-4-1l-.6 1.5"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  files: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
};
// Line icons (Lucide, icons.js) first; the older colour set and the first line icons are fallbacks.
const svg = (name) => {
  if (name === 'discord') return `<svg class="brand-ic" viewBox="0 0 24 24"><path d="${DISCORD_PATH}"/></svg>`;
  if (typeof LINE_SET !== 'undefined' && LINE_SET[name]) return `<svg class="ln" viewBox="0 0 24 24">${LINE_SET[name]}</svg>`;
  if (typeof ICON_SET !== 'undefined' && ICON_SET[name]) return `<svg class="ic" viewBox="0 0 256 256">${ICON_SET[name]}<g class="R" clip-path="url(#icR)">${ICON_SET[name]}</g></svg>`;
  return `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
};
const icon = (name) => `<i data-icon="${name}">${svg(name)}</i>`;
function paintIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach((el) => { if (!el.firstChild) el.innerHTML = svg(el.dataset.icon); });
}
function setIcon(el, name) { const i = el.querySelector('i[data-icon]'); i.dataset.icon = name; i.innerHTML = svg(name); }

// ---------------------------------------------------------------- helpers
function toast(msg, kind = '', action = null) {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = icon(kind === 'bad' ? 'alert' : 'check') + `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn ghost xs';
    b.textContent = action.label;
    b.onclick = () => { action.run(); t.remove(); };
    t.append(b);
  }
  $('toasts').append(t);
  while ($('toasts').children.length > 4) $('toasts').firstElementChild.remove();
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, action ? 7000 : 3800);
}
function initials(name, id) {
  // "Alex · IT support" -> "AI": separators like · or | are not words
  const w = String(name || '').trim().split(/[\s\-_.]+/).filter((x) => /^[\p{L}\p{N}]/u.test(x));
  if (w.length >= 2) return (w[0][0] + w[1][0]).toUpperCase();
  if (w.length === 1) return w[0].slice(0, 2).toUpperCase();
  return String(id || '').slice(0, 2);
}
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + ' d ago';
  const d = new Date(t), lang = document.documentElement.lang || undefined;
  return d.toLocaleDateString(lang, d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}
async function hmac(password, nonce) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(nonce)));
}
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// Settings with their defaults. Pages read them with setting('key'); the Settings page saves them
// as you change them (data-set="key" fields).
const SETTING_DEFAULTS = {
  accent: 'blue', uiZoom: 100, compact: false, reduceMotion: false, showThumbs: true,
  defQuality: 'smooth', startFullscreen: false, actualSize: false, sound: true, showStats: true, netWarn: true,
  confirmEnd: false, shotFormat: 'png', chatSound: true, clipText: true, cpuDecode: false,
  askTimeout: 30, askSound: true, askFocus: true, cpuEncode: false, uploadCap: 0,
  saveThumbs: true, keepHistory: 0, theme: 'dark',
};
const setting = (k) => store.get(k, SETTING_DEFAULTS[k]);
// One flat colour each (the second value is kept for older styles that blend two; same colour = no gradient)
const ACCENTS = { blue: ['#3d7cf2', '#3d7cf2'], purple: ['#7b5ce6', '#7b5ce6'], green: ['#1f9b6a', '#1f9b6a'], orange: ['#e0672c', '#e0672c'], pink: ['#d04a86', '#d04a86'], teal: ['#14938a', '#14938a'] };
// Look & feel settings, applied to every NovaDesk window (they share storage).
function applyLook() {
  const [a1, a2] = ACCENTS[setting('accent')] || ACCENTS.blue;
  const root = document.documentElement.style;
  root.setProperty('--accent', a1);
  root.setProperty('--accent-2', a2);
  // Text size: the main window's pages only. Not the title bar (session tabs sit right under it
  // at a fixed height) and not remote-screen tabs (they need exact pixel positions for the mouse).
  if (!TAB) root.setProperty('--ui-zoom', String((Number(setting('uiZoom')) || 100) / 100));
  document.body.classList.toggle('compact', !!setting('compact'));
  document.body.classList.toggle('reduce-motion', !!setting('reduceMotion'));
  document.body.classList.toggle('hide-stats', !setting('showStats'));
  const th = setting('theme');
  const mode = th === 'light' || (th === 'system' && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
  document.documentElement.dataset.theme = mode;
  // the window's own title bar buttons and background follow (main window only)
  if (!TAB && appliedTheme !== mode) { appliedTheme = mode; window.nova.setTheme(mode); }
}
let appliedTheme = null;
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyLook());
// A short, soft two-note chime (no sound files needed).
let audioCtx = null;
function chime(high = false) {
  try {
    audioCtx ||= new AudioContext();
    const t0 = audioCtx.currentTime;
    for (const [i, f] of (high ? [988, 1319] : [784, 1047]).entries()) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.12); g.gain.linearRampToValueAtTime(0.12, t0 + i * 0.12 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.12 + 0.35);
      o.connect(g).connect(audioCtx.destination); o.start(t0 + i * 0.12); o.stop(t0 + i * 0.12 + 0.4);
    }
  } catch {}
}
function pruneHistory() {
  const days = Number(setting('keepHistory')) || 0;
  if (!days) return;
  const cut = Date.now() - days * 86400e3;
  const h = store.get('history', []), keep = h.filter((x) => (x.end || x.start || 0) >= cut);
  if (keep.length !== h.length) store.set('history', keep);
  const tr = store.get('transfers', []), keepT = tr.filter((x) => (x.t || 0) >= cut);
  if (keepT.length !== tr.length) store.set('transfers', keepT);
}

// ---------------------------------------------------------------- state
let cfg = null;
let APP_VERSION = '';
let myId = null;
let ws = null;
let wsRetry = 0;
let S = null; // current session
let serverIce = []; // relay (TURN) servers from the NovaDesk server, for PCs that can't connect directly
let tabStarted = false;
let presence = {}; // desk id -> online?
const failed = { count: 0, until: 0 };

// ---------------------------------------------------------------- recent sessions
// Kept in memory: the list holds thumbnails, so re-reading it from storage every time is slow.
let sessCache = null;
const sessions = () => (sessCache ??= store.get('sessions', [])).slice();
window.addEventListener('storage', (e) => { if (e.key === 'sessions' || e.key === null) sessCache = null; });
// Favorites and PCs with tags or notes are never pushed out by newer sessions; other PCs: the 24
// newest. Screenshots are kept for the 24 newest only (storage is limited).
function saveSessions(list) {
  let n = 0;
  sessCache = list.filter((s) => s.fav || tagsOf(s).length || s.notes || n++ < 24).slice(0, 200)
    .map((s, i) => { if (i < 24 || !s.thumb) return s; const { thumb, ...rest } = s; return rest; });
  store.set('sessions', sessCache);
  renderSessions();
}
function upsertSession(id, patch) {
  const list = sessions();
  const i = list.findIndex((x) => x.id === id);
  const cur = i >= 0 ? list.splice(i, 1)[0] : { id };
  list.unshift({ ...cur, ...patch, last: patch.last ?? cur.last ?? Date.now() });
  saveSessions(list);
}
function editSession(id, patch) {
  const list = sessions();
  const s = list.find((x) => x.id === id);
  if (s) Object.assign(s, patch);
  saveSessions(list);
}
const passwords = { get: (id) => store.get('pw', {})[id], set(id, pw) { const m = store.get('pw', {}); if (pw) m[id] = pw; else delete m[id]; store.set('pw', m); } };

// Tags: short labels the technician gives PCs ("Family", "Work") to filter the home screen.
const tagsOf = (s) => (Array.isArray(s?.tags) ? s.tags : []);
// Each tag gets a colour the first time it shows up (the least used of six) and keeps it,
// so two tags only share a colour once there are more than six.
let tagToneMap = null;
function tagTone(t) {
  const m = (tagToneMap ??= store.get('tagTones', {}));
  const k = String(t).toLowerCase();
  if (m[k] == null) {
    const live = new Set(sessions().flatMap((s) => tagsOf(s).map((x) => x.toLowerCase())));
    for (const x of Object.keys(m)) if (!live.has(x)) delete m[x];
    const used = [0, 0, 0, 0, 0, 0];
    for (const v of Object.values(m)) used[v]++;
    m[k] = used.indexOf(Math.min(...used));
    store.set('tagTones', m);
  }
  return m[k];
}
function parseTags(v) {
  const out = [];
  for (const x of String(v || '').split(',')) {
    const t = x.trim().replace(/\s+/g, ' ').slice(0, 20);
    if (t && !out.some((y) => y.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 6);
}
function allTags(list = sessions()) {
  const m = new Map();
  for (const s of list) for (const t of tagsOf(s)) { const k = t.toLowerCase(); const c = m.get(k); if (c) c.n++; else m.set(k, { t, n: 1 }); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.t.localeCompare(b.t));
}
const sameTag = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// When each saved PC was last seen online. Kept apart from the PC list: that one holds screenshots
// and is too slow to rewrite on every presence check (every 10 s).
let seenMap = null;
const seen = () => (seenMap ??= store.get('seen', {}));
function noteSeen() {
  const m = seen(), now = Date.now();
  let dirty = false;
  for (const [id, on] of Object.entries(presence)) if (on && now - (m[id] || 0) > 60e3) { m[id] = now; dirty = true; }
  if (dirty) store.set('seen', m);
}

// "Tell me when it's online": a one-time alert for a PC that is off right now.
const watching = () => store.get('watch', []);
function toggleWatch(id) {
  const w = watching(), i = w.indexOf(id);
  if (i >= 0) w.splice(i, 1); else w.push(id);
  store.set('watch', w);
  renderSessions(true);
  toast(i >= 0 ? 'Alert turned off' : 'You will get an alert when it is online', 'ok');
}
function checkWatch() {
  const w = watching(), hit = w.filter((id) => presence[id]);
  if (!hit.length) return;
  store.set('watch', w.filter((id) => !presence[id]));
  for (const id of hit) {
    const s = sessions().find((x) => x.id === id);
    const name = s?.alias || s?.name || fmtId(id);
    chime(true);
    toast(`${name} is online`, 'ok', { label: 'Connect', run: () => connectTo(id) });
    window.nova.attention();
    if (document.hasFocus() || typeof Notification !== 'function') continue;
    try {
      const n = new Notification(T(`${name} is online`), { body: T('Click to connect.'), silent: true, icon: '../assets/icon.png' });
      n.onclick = () => { window.focus(); connectTo(id); };
    } catch {}
  }
}

function sessionCard(s) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.id = s.id;
  el.style.setProperty('--hue', String(hueOf(s.id)));
  const title = s.alias || s.name || fmtId(s.id);
  const on = presence[s.id];
  const seenAt = on === false ? seen()[s.id] : 0;
  const waiting = on === false && watching().includes(s.id);
  const tags = tagsOf(s);
  el.innerHTML = `
    <div class="thumb">${s.thumb && setting('showThumbs') ? `<img src="${esc(s.thumb)}" alt="" decoding="async" loading="lazy">` : `<div class="thumb-ph"><span>${esc(initials(s.alias || s.name, s.id))}</span></div>`}
      <div class="go"><span>${icon('arrow')} Connect</span></div></div>
    ${s.fav ? `<div class="fav-badge">${icon('star')}</div>` : ''}
    ${waiting ? `<div class="watch-badge" title="You will get an alert when it is online">${icon('bell')}</div>` : ''}
    <div class="card-body">
      <div class="card-text"><div class="card-title">${esc(title)}</div><div class="card-sub">${on != null ? `<span class="presence ${on ? 'on' : ''}" title="${on ? 'Online' : 'Offline'}"></span>` : ''}${fmtId(s.id)} · <span data-t="${s.last}">${ago(s.last)}</span></div>
        ${seenAt ? `<div class="card-seen">Last online <span data-t="${seenAt}">${ago(seenAt)}</span></div>` : ''}
        ${tags.length ? `<div class="card-tags">${tags.map((t) => `<button class="ctag c${tagTone(t)} no-tr" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
        ${s.specs ? `<div class="card-specs no-tr" title="${esc(s.specs)}">${esc(s.specs)}</div>` : ''}
        ${s.notes ? `<div class="card-notes" title="${esc(s.notes.slice(0, 400))}">${icon('note')}<span>${esc(s.notes.split('\n')[0].slice(0, 120))}</span></div>` : ''}</div>
      <div class="card-actions">
        ${on === false ? `<button class="icon-btn ${waiting ? 'on' : ''}" data-act="watch" title="${waiting ? 'Turn off the alert' : 'Alert me when it is online'}">${icon('bell')}</button>` : ''}
        <button class="icon-btn ${s.fav ? 'on' : ''}" data-act="fav" title="${s.fav ? 'Remove from favorites' : 'Add to favorites'}">${icon('star')}</button>
        <button class="icon-btn" data-act="rename" title="Name and tags">${icon('edit')}</button>
        <button class="icon-btn" data-act="remove" title="Remove">${icon('trash')}</button>
      </div>
    </div>`;
  el.addEventListener('click', (e) => {
    const tag = e.target.closest('[data-tag]')?.dataset.tag;
    if (tag) return setHomeTag(tag);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'watch') return toggleWatch(s.id);
    if (act === 'fav') return editSession(s.id, { fav: !s.fav });
    if (act === 'rename') return openRename(s);
    if (act === 'remove') { passwords.set(s.id, null); return saveSessions(sessions().filter((x) => x.id !== s.id)); }
    connectTo(s.id);
  });
  return el;
}
const HUES = [212, 232, 258, 284, 318, 340, 188, 166, 24, 200];
const hueOf = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
// Rebuilding the cards (with their screenshots) is the slowest thing on the home screen,
// so it only happens when something on them actually changed. "5 min ago" texts are
// updated in place once a minute (refreshAgo) instead.
let sessDrawn = '';
let prevOnline = null; // PCs online at the last render (null until the first presence answer)
let homeTag = ''; // home screen filter: '' everything, '*on' online now, or a tag
const sortMode = () => store.get('homeSort', 'recent');
function sortPCs(list, mode = sortMode()) {
  const name = (s) => String(s.alias || s.name || fmtId(s.id));
  if (mode === 'name') return list.sort((a, b) => name(a).localeCompare(name(b), undefined, { sensitivity: 'base', numeric: true }));
  if (mode === 'online') return list.sort((a, b) => (presence[b.id] ? 1 : 0) - (presence[a.id] ? 1 : 0)); // stable: recent order inside each group
  return list;
}
function setHomeTag(t) { homeTag = t && !sameTag(t, homeTag) ? t : ''; showPage('home'); renderSessions(true); }
function refreshAgo() { document.querySelectorAll('.card [data-t]').forEach((el) => { const v = ago(+el.dataset.t); if (el.textContent !== v) el.textContent = v; }); }
function renderSessions(force) {
  if (TAB) return;
  const list = sessions();
  const tags = allTags(list);
  const onN = list.filter((s) => presence[s.id]).length;
  if (homeTag === '*on' ? !onN : homeTag && !tags.some((x) => sameTag(x.t, homeTag))) homeTag = '';
  const q = ($('recentSearch')?.value || '').trim().toLowerCase();
  const mode = sortMode(), watch = watching(), seenM = seen();
  const key = JSON.stringify([q, homeTag, mode, watch, setting('showThumbs'), list.map((s) => [s.id, s.last, s.fav, s.alias, s.name, s.thumb?.length, presence[s.id], presence[s.id] === false ? seenM[s.id] : 0, s.specs, s.notes, s.tags])]);
  if (!force && key === sessDrawn) return;
  sessDrawn = key;
  let shown = sortPCs(list.slice(), mode);
  if (homeTag === '*on') shown = shown.filter((s) => presence[s.id]);
  else if (homeTag) shown = shown.filter((s) => tagsOf(s).some((t) => sameTag(t, homeTag)));
  if (q) {
    const needle = q.replace(/\s+/g, q.match(/^\d[\d\s]*$/) ? '' : ' ');
    shown = shown.filter((s) => [s.alias, s.name, s.id, fmtId(s.id), s.notes, ...tagsOf(s)].some((v) => v && String(v).toLowerCase().includes(needle)));
  }
  const stagger = (c, i) => { c.style.setProperty('--i', String(i)); return c; };
  $('recentGrid').replaceChildren(...shown.map(sessionCard).map(stagger));
  $('recentNoMatch').classList.toggle('hidden', !(q || homeTag) || shown.length > 0);
  $('recentSearchBox').classList.toggle('hidden', list.length < 2);
  $('recentEmpty').classList.toggle('hidden', list.length > 0);
  $('recentCount').textContent = list.length ? String(list.length) : '';
  // filter chips (everything, online now, each tag) and the sort switch
  $('recentBar').classList.toggle('hidden', list.length < 2);
  const chip = (val, label, n, dot) => `<button class="fchip${val === homeTag || (val && sameTag(val, homeTag)) ? ' on' : ''}" data-f="${esc(val)}">${dot}<span class="${dot.includes('tdot') ? 'no-tr' : ''}">${esc(label)}</span><span class="fchip-n">${n}</span></button>`;
  $('recentChips').innerHTML = chip('', 'All', list.length, '')
    + (onN ? chip('*on', 'Online now', onN, '<span class="presence on"></span>') : '')
    + tags.map((x) => chip(x.t, x.t, x.n, `<span class="tdot c${tagTone(x.t)}"></span>`)).join('');
  document.querySelectorAll('#recentSort button').forEach((b) => b.classList.toggle('on', b.dataset.sort === mode));
  const favs = sortPCs(list.filter((s) => s.fav), mode);
  $('favGrid').replaceChildren(...favs.map(sessionCard).map(stagger));
  // a PC that just came online: its card lights up once
  const nowOn = new Set(list.filter((s) => presence[s.id]).map((s) => s.id));
  if (prevOnline) for (const id of nowOn) if (!prevOnline.has(id)) document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"]`).forEach((c) => c.classList.add('came-on'));
  if (Object.keys(presence).length) prevOnline = nowOn;
  $('favEmpty').classList.toggle('hidden', favs.length > 0);
  setBadge('favCountBadge', favs.length);
  renderOnline();
}
let renaming = null;
function openRename(s) {
  renaming = s.id;
  $('renameInput').value = s.alias || s.name || '';
  $('tagsInput').value = tagsOf(s).join(', ');
  renderTagPick();
  $('renameDlg').classList.remove('hidden');
  $('renameInput').select();
}
// Tags used on other PCs, one click to add
function renderTagPick() {
  const have = parseTags($('tagsInput').value);
  const rest = allTags().filter((x) => !have.some((t) => sameTag(t, x.t))).slice(0, 10);
  $('tagPick').innerHTML = rest.map((x) => `<button type="button" class="ctag c${tagTone(x.t)} no-tr" data-add="${esc(x.t)}">+ ${esc(x.t)}</button>`).join('');
}

// ---------------------------------------------------------------- ID server
function setConn(state, text) {
  $('connState').className = 'conn ' + state;
  $('connText').textContent = text;
  if (state !== 'on') $('connMs').textContent = '';
}
function connectServer() {
  try { ws?.close(); } catch {}
  setConn('', 'Connecting…');
  let sock;
  // Odd retries use the backup address (only when on the built-in server).
  const url = cfg.fallbackUrl && wsRetry % 2 === 1 ? cfg.fallbackUrl : cfg.serverUrl;
  try { sock = new WebSocket(url); } catch { return setConn('off', 'Bad server address'); }
  ws = sock;
  sock.onopen = () => {
    wsRetry = 0;
    const reg = { type: 'register', id: cfg.id || null, key: cfg.deviceKey, v: APP_VERSION };
    if (cfg.account?.token) reg.auth = cfg.account.token; // signed in: the server checks it and vouches for the name
    if (TAB) reg.tab = TAB + randHex(3);
    sock.send(JSON.stringify(reg));
  };
  sock.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'registered' || m.type === 'ice') setServerIce(m.ice);
    if (m.type === 'registered') {
      if (TAB) {
        myId = m.id.split('#')[0];
        if (TAB_PEER && !S && !tabStarted) { tabStarted = true; connectTo(TAB_PEER); }
        return;
      }
      myId = m.id;
      $('myId').textContent = fmtId(myId);
      // The server no longer accepts the sign-in (too old, or sign-in was reset on the server)
      if (m.who && cfg.account) window.nova.auth.who(m.who);
      if (m.authBad && cfg.account) window.nova.auth.signOut().then(() => toast('You were signed out. Sign in again in Settings.', 'bad'));
      setConn('on', 'Online');
      if (cfg.id !== myId) window.nova.setConfig({ id: myId }).then((c) => (cfg = c));
      queryPresence();
    } else if (m.type === 'presence') {
      presence = m.online || {};
      if (!TAB) { noteSeen(); checkWatch(); }
      if (presenceAt && !TAB) {
        const ms = Math.round(performance.now() - presenceAt);
        presenceAt = 0;
        $('connMs').textContent = ms + ' ms';
        $('connMs').title = T('Time to reach the NovaDesk server and back');
      }
      if (TAB && waitingFor) {
        if (!presence[waitingFor.id]) waitingFor.seenOffline = true;
        else if (waitingFor.seenOffline) resumeAfterRestart(); // gone and back = restarted
      }
      renderSessions();
    } else if (m.type === 'error' && m.error === 'bad-tab') {
      window.nova.closeTab(null, 'Could not open the session. Try again.');
    } else if (m.type === 'relay') onSignal(m.from, m.data, m.who);
    else if (m.type === 'relay-failed') {
      if (S?.role === 'viewer' && S.peer === m.to) endSession(m.error === 'rate-limited' ? 'Too many connection attempts. Wait a minute and try again.' : 'That desk is offline.');
    }
    else if (m.type === 'error' && m.error === 'replaced') { setConn('off', 'Opened elsewhere'); wsRetry = -1; }
  };
  sock.onclose = () => {
    if (ws !== sock || wsRetry < 0) return;
    setConn('off', 'Offline, retrying…');
    const delay = Math.min(15000, 500 * 2 ** Math.floor(wsRetry++ / 2));
    setTimeout(() => { if (ws === sock) connectServer(); }, delay);
  };
}
const connectFailMsg = () => (hasRelay()
  ? "Couldn't connect: a firewall on one of the PCs blocks NovaDesk."
  : "Couldn't connect: the two networks can't reach each other directly. Try again, or put one PC on another network (Wi-Fi instead of a phone hotspot).");
function setServerIce(list) {
  if (!Array.isArray(list)) return;
  serverIce = list.filter((s) => s && (typeof s.urls === 'string' || Array.isArray(s.urls))).slice(0, 4).map((s) => {
    const urls = [].concat(s.urls).filter((u) => typeof u === 'string' && /^(stun|turns?):\S{3,200}$/.test(u));
    return s.username ? { urls, username: String(s.username), credential: String(s.credential || '') } : { urls };
  }).filter((s) => s.urls.length);
}
const hasRelay = () => serverIce.some((s) => s.urls.some((u) => u.startsWith('turn'))) || (cfg?.iceServers || []).some((s) => [].concat(s?.urls).some((u) => String(u).startsWith('turn')));
function signal(to, data) { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'relay', to, data })); }

// ---------------------------------------------------------------- signaling protocol
// viewer -> hello {name}
// host   -> challenge {nonce} | busy
// viewer -> auth {mac|null}            (null = ask the host's user)
// host   -> waiting | auth-fail {reason} | offer {sdp, name}
// viewer -> answer;  both -> ice, bye
async function onSignal(from, d, who) {
  if (!d || typeof d !== 'object') return;

  if (d.kind === 'hello') {
    // The same technician back with a new connection (their app crashed or restarted, or their
    // internet dropped) while this PC still holds the old one: drop the dead session and ask again.
    // Accept is still needed. A second tab while the first one still works stays "busy".
    const sameDesk = S?.role === 'host' && String(S.peer).split('#')[0] === String(from).split('#')[0] && S.peer !== from;
    if (sameDesk && !TAB && (S.reconnecting || S.stage !== 'live' || !S.pc || S.pc.connectionState !== 'connected' || await peerSilent(S))) {
      if (S) endSession(null, false);
    }
    if (S || TAB) return signal(from, { kind: 'busy' });
    window.nova.prepareInput();
    S = { role: 'host', peer: from, peerName: String(d.name || '').slice(0, 40), nonce: randHex(16), stage: 'auth', iceQueue: [],
      fast: Array.isArray(d.caps) && d.caps.includes('fast') && FastVideo.supported(),
      peerCaps: Array.isArray(d.caps) ? d.caps.map(String).slice(0, 20) : [],
      perm: { input: true, clipboard: setting('clipText') }, // always full control; copied text only if allowed in Settings
      who: checkedWho(who) };
    S.timer = setTimeout(() => { if (S?.stage === 'auth') endSession(); }, 90000);
    S.resume = window.nova.takeResume(String(from).split('#')[0]);
    return signal(from, { kind: 'challenge', nonce: S.nonce });
  }
  if (!S || S.peer !== from) return;

  if (S.role === 'host') {
    if (d.kind === 'auth' && S.stage === 'auth') {
      // No passwords: the only ways in are the technician returning right after a restart they
      // started (one-time pass), or the person at this PC clicking Accept.
      const sess = S;
      sess.stage = 'checking'; // a repeated 'auth' must not open the Accept popup twice
      const resumed = await sess.resume;
      if (S !== sess) return; // the request was cancelled meanwhile
      if (resumed) return startHosting();
      S.stage = 'ask';
      signal(from, { kind: 'waiting' });
      return askUser();
    }
    if (d.kind === 'answer' && S.pc) {
      const sess = S;
      await sess.pc.setRemoteDescription(boostSdp(d.sdp)).catch((e) => console.warn('answer', e));
      for (const c of sess.iceQueue.splice(0)) await sess.pc.addIceCandidate(c).catch(() => {});
      return;
    }
  }

  if (S.role === 'viewer') {
    if (d.kind === 'busy') return endSession('That desk is already in a session.');
    if (d.kind === 'challenge') { clearTimeout(S.timer); S.nonce = d.nonce; return sendAuth(null); } // no passwords: just ask to be let in
    if (d.kind === 'waiting') return setViewerMsg('Waiting for the remote user to accept…');
    if (d.kind === 'auth-fail') {
      if (d.reason === 'wrong-password') {
        const id = S.peer;
        passwords.set(id, null); // forget the bad saved password; next time just ask for access
        endSession(null, false);
        return connectTo(id);
      }
      const why = { denied: 'The remote user declined.', locked: 'Too many wrong passwords. Wait a minute.', capture: 'The remote PC could not share its screen.', 'capture-admin': 'The remote PC could not share its screen because NovaDesk there was opened as admin. Ask them to close it and open it normally. For Task Manager and other admin windows, use Tools › Get admin control.' };
      return endSession(why[d.reason] || 'Connection refused.');
    }
    if (d.kind === 'reoffer' && S.pc && d.sdp) {
      const pc = S.pc;
      try {
        await pc.setRemoteDescription(boostSdp(d.sdp));
        for (const c of S.iceQueue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        await pc.setLocalDescription(await pc.createAnswer());
        signal(S.peer, { kind: 'answer', sdp: pc.localDescription.toJSON() });
      } catch (e) { console.warn('reoffer', e); }
      return;
    }
    if (d.kind === 'offer') {
      if (d.name) S.peerName = String(d.name).slice(0, 40);
      S.peerCaps = Array.isArray(d.caps) ? d.caps.map(String) : [];
      S.voiceMid = typeof d.voiceMid === 'string' ? d.voiceMid : null;
      warnIfOld(S.peerName || fmtId(S.peer), d.version);
      return viewerAnswer(d.sdp);
    }
  }

  if (d.kind === 'ice' && d.candidate) {
    if (S.pc?.remoteDescription) await S.pc.addIceCandidate(d.candidate).catch(() => {});
    else S.iceQueue.push(d.candidate);
  }
  if (d.kind === 'bye' && S.role === 'viewer' && !S.nonce) return; // leftover from a previous attempt
  if (d.kind === 'bye') endSession(S.role === 'viewer' ? 'The remote desk ended the session.' : 'Session ended.');
}

// The other PC runs an older NovaDesk: say so, since video fixes only apply once it's updated.
async function warnIfOld(name, theirs) {
  const mine = await window.nova.version();
  const older = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
  if (!theirs) toast(`${name} runs an older NovaDesk. It updates itself when nobody is connected (or update it there).`, 'bad');
  else if (older(theirs, mine)) toast(`${name} runs NovaDesk ${theirs} (you have ${mine}). It updates itself when nobody is connected.`, 'bad');
}

// ---------------------------------------------------------------- incoming request (host)
function askUser() {
  window.nova.activateTab('home');
  const name = S.peerName || 'Unknown desk';
  $('askName').textContent = name;
  $('askId').textContent = fmtId(S.peer);
  $('askAvatar').textContent = initials(S.peerName, S.peer);
  renderAskWho(S);
  $('askDlg').classList.remove('hidden');
  if (setting('askFocus')) window.nova.attention();
  if (setting('askSound')) chime(true);
  clearTimeout(S.timer);
  let left = Number(setting('askTimeout')) || 30;
  $('askCountdown').textContent = `(${left})`;
  S.askTick = setInterval(() => {
    left--;
    $('askCountdown').textContent = `(${left})`;
    if (left <= 0) answerAsk(false);
  }, 1000);
}
// ---------------------------------------------------------------- sign-in (optional, for technicians)
// The server sends a checked name with the connection request when the other side is signed in
// (see server/auth.js). Only the server can set it: what they typed as their desk name is separate.
const VIA_NAMES = { discord: 'Discord', google: 'Google', dev: 'Test' };
// The same logos as on the sign-in buttons in index.html, for the little badge on a picture
const VIA_LOGOS = { discord: "<svg class=\"brand-logo\" viewBox=\"0 0 127.14 96.36\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.6.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53s-5.05 12.69-11.44 12.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53s-5.04 12.69-11.43 12.69Z\"/></svg>", google: "<svg class=\"brand-logo\" viewBox=\"0 0 48 48\" aria-hidden=\"true\"><path fill=\"#EA4335\" d=\"M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z\"/><path fill=\"#4285F4\" d=\"M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z\"/><path fill=\"#FBBC05\" d=\"M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z\"/><path fill=\"#34A853\" d=\"M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z\"/></svg>" };
// Badges come only from the ID server (server/auth.js, BADGES), never from the other app
const BADGES = {
  owner: { label: 'Owner', ic: 'crown' },
  staff: { label: 'Staff', ic: 'shield' },
  partner: { label: 'Partner', ic: 'handshake' },
  supporter: { label: 'Supporter', ic: 'heart' },
  beta: { label: 'Beta tester', ic: 'flask' },
};
const BADGE_SVG = {
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  handshake: '<path d="M2 12l4-4 4 2 3-2 3 1 6 3"/><path d="M6 8v7l4 4 2-1 2 1 3-3 5-4"/><path d="M10 13l3 3"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 15h9"/>',
};
const cleanBadgeList = (b) => (Array.isArray(b) ? b.filter((x) => BADGES[x]).slice(0, 5) : []);
const badgePills = (list) => cleanBadgeList(list).map((b) => `<span class="badge-pill b-${b}" title="${esc(T(BADGES[b].label))}"><svg viewBox="0 0 24 24" aria-hidden="true">${BADGE_SVG[BADGES[b].ic]}</svg>${esc(T(BADGES[b].label))}</span>`).join('');
const viaBadge = (via) => (VIA_LOGOS[via] ? `<span class="via-badge ${via}">${VIA_LOGOS[via]}</span>` : '');
function checkedWho(w) {
  if (!w || typeof w.name !== 'string' || !VIA_NAMES[w.via]) return null;
  return { name: w.name.slice(0, 40), handle: typeof w.handle === 'string' && /^@[\w.]{2,32}$/.test(w.handle) ? w.handle : '', via: w.via, avatar: typeof w.avatar === 'string' ? w.avatar : '', badges: cleanBadgeList(w.badges) };
}
function renderAskWho(sess) {
  const box = $('askWho');
  const w = sess.who;
  box.classList.remove('hidden');
  box.className = 'ask-who ' + (w ? 'ok' : 'none');
  if (!w) {
    box.innerHTML = `${icon('info')}<span>${esc(T('Name not checked: they are not signed in. Only accept people you know.'))}</span>`;
    return;
  }
  box.innerHTML = `<span class="ask-who-pic"><span class="pic"></span>${viaBadge(w.via)}</span><span>${esc(T(`Signed in with ${VIA_NAMES[w.via]}`))}<b>${esc(w.name)}${w.handle ? ` <em>${esc(w.handle)}</em>` : ''}</b>${w.badges.length ? `<span class="badge-row">${badgePills(w.badges)}</span>` : ''}</span>${icon('check')}`;
  const pic = box.querySelector('.ask-who-pic .pic');
  pic.textContent = initials(w.name, '');
  if (w.avatar) window.nova.auth.avatar(w.avatar).then((src) => {
    if (!src || S !== sess) return;
    const img = new Image(); img.alt = ''; img.src = src; pic.replaceChildren(img);
  });
}
// Who's signed in, with badges, on top of the "This desk" card. A click opens the account in Settings.
function renderDeskMe() {
  const a = cfg.account, el = $('deskMe');
  el.classList.toggle('hidden', !a);
  if (!a) { el.replaceChildren(); return; }
  el.innerHTML = `<span class="ask-who-pic"><span class="pic no-tr"></span>${viaBadge(a.via)}</span><span class="desk-me-txt"><b class="no-tr">${esc(a.name)}</b><span class="badge-row">${badgePills(a.badges)}</span></span>`;
  const pic = el.querySelector('.pic');
  if (a.avatar && /^data:image\//.test(a.avatar)) { const img = new Image(); img.alt = ''; img.src = a.avatar; pic.append(img); }
  else pic.textContent = initials(a.name, '');
}
async function renderAccount() {
  if (TAB) return;
  renderDeskMe();
  const a = cfg.account;
  $('acctIn').classList.toggle('hidden', !a);
  $('acctOut').classList.toggle('hidden', !!a);
  if (a) {
    $('acctName').textContent = a.name + (a.handle ? ' · ' + a.handle : '');
    $('acctVia').textContent = T(`Signed in with ${VIA_NAMES[a.via] || a.via}`);
    $('acctBadges').innerHTML = badgePills(a.badges);
    $('acctBadges').classList.toggle('hidden', !cleanBadgeList(a.badges).length);
    $('acctIdRow').classList.toggle('hidden', !a.uid);
    $('acctUid').textContent = a.uid || '';
    const pic = document.createElement('span'); pic.className = 'pic';
    if (a.avatar && /^data:image\//.test(a.avatar)) { const img = new Image(); img.alt = ''; img.src = a.avatar; pic.append(img); }
    else pic.textContent = initials(a.name, '');
    $('acctAvatar').replaceChildren(pic);
    $('acctAvatar').insertAdjacentHTML('beforeend', viaBadge(a.via));
    return;
  }
  const { providers } = await window.nova.auth.providers().catch(() => ({ providers: [] }));
  for (const [id, p] of [['acctDiscord', 'discord'], ['acctGoogle', 'google'], ['acctDev', 'dev']]) $(id).classList.toggle('hidden', !providers.includes(p));
  $('acctMsg').textContent = providers.length ? '' : T("Sign-in isn't available right now.");
}
function initAccount() {
  if (TAB) return;
  const busy = (on) => { $('acctBtns').classList.toggle('hidden', on); $('acctWait').classList.toggle('hidden', !on); };
  for (const b of $('acctBtns').querySelectorAll('button')) b.onclick = async () => {
    $('acctMsg').textContent = '';
    busy(true);
    const r = await window.nova.auth.start(b.dataset.p).catch(() => ({ ok: false, error: 'failed' }));
    busy(false);
    if (r.ok) { toast(`Signed in as ${r.name}`, 'ok'); return; }
    const why = { offline: "Can't reach the NovaDesk server.", 'not-set-up': "Sign-in isn't available right now.", timeout: 'Sign-in took too long. Try again.', cancelled: '' }[r.error];
    $('acctMsg').textContent = T(why ?? 'Sign-in didn\'t work. Try again.');
  };
  $('acctCancel').onclick = () => window.nova.auth.cancel();
  renderDeskMe();
  $('deskMe').onclick = () => { document.querySelector('.nav-item[data-page="settings"]').click(); document.querySelector('.acct-panel').scrollIntoView({ block: 'nearest' }); };
  $('acctCopyId').onclick = () => { if (!cfg.account?.uid) return; window.nova.writeClipboard(cfg.account.uid); toast('Account ID copied', 'ok'); };
  $('acctSignOut').onclick = async () => { await window.nova.auth.signOut(); toast('Signed out', 'ok'); };
  window.nova.auth.onChanged(async () => { cfg = await window.nova.getConfig(); renderAccount(); });
}
function answerAsk(accept) {
  $('askDlg').classList.add('hidden');
  if (!S || S.role !== 'host' || S.stage !== 'ask') return;
  clearInterval(S.askTick);
  if (accept) startHosting();
  else { signal(S.peer, { kind: 'auth-fail', reason: 'denied' }); endSession(null, false); }
}

// ---------------------------------------------------------------- WebRTC common
function newPeer() {
  // Straight from PC to PC when possible; through the relay only when the networks don't allow that
  const pc = new RTCPeerConnection({ iceServers: [...(cfg.iceServers || []), ...serverIce] });
  const peer = S.peer;
  pc.onicecandidate = (e) => { if (e.candidate) signal(peer, { kind: 'ice', candidate: e.candidate.toJSON() }); };
  // Never got through at all (no path between the two networks): say so instead of "Connecting…" forever
  const sess = S;
  setTimeout(() => { if (S === sess && sess.pc === pc && !pc.everConnected && pc.connectionState !== 'connected') endSession(connectFailMsg()); }, 35000);
  pc.onconnectionstatechange = () => {
    if (!S || S.pc !== pc) return;
    const st = pc.connectionState;
    if (st === 'connected') pc.everConnected = true;
    if (st === 'connected' && S.reconnecting) {
      S.reconnecting = false;
      clearTimeout(S.dropTimer); S.dropTimer = null;
      clearInterval(S.iceRetry); S.iceRetry = null;
      toast('Reconnected', 'ok');
      if (S.role === 'viewer') sendCtl({ t: 'kf' });
      return;
    }
    if (st !== 'failed' && st !== 'disconnected') return;
    // Both sides know how: keep the session and find a new path (a network driver reinstall or a
    // Wi-Fi hiccup drops the connection for a while). Gives up after a minute.
    if (S.peerCaps?.includes('iceR') && (S.role === 'viewer' ? S.connected : S.stage === 'live')) return recoverConnection(pc);
    if (st === 'failed') return endSession(pc.everConnected ? 'Connection lost.' : connectFailMsg());
    clearTimeout(S.dropTimer);
    S.dropTimer = setTimeout(() => { if (S?.pc === pc && pc.connectionState !== 'connected') endSession('Connection lost.'); }, 8000);
  };
  return pc;
}
// Nothing at all from the other side for a few seconds (WebRTC checks the link every second or so,
// even when nobody moves the mouse): it's gone, even if the connection doesn't say so yet.
async function peerSilent(sess, waitMs = 3000) {
  const lastIn = async () => {
    try {
      const st = await sess.pc.getStats();
      let t = 0;
      st.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.lastPacketReceivedTimestamp) t = Math.max(t, r.lastPacketReceivedTimestamp); });
      return t;
    } catch { return 0; }
  };
  const end = performance.now() + waitMs;
  while (performance.now() < end) {
    const t = await lastIn();
    if (!t) return false; // can't tell: assume it's alive
    if (Date.now() - t > 2500) return true; // stats times are wall-clock ms
    if (S !== sess) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
function recoverConnection(pc) {
  const sess = S;
  if (sess.reconnecting) return;
  sess.reconnecting = true;
  toast('Connection dropped. Reconnecting…', 'bad');
  clearTimeout(sess.dropTimer);
  sess.dropTimer = setTimeout(() => { if (S === sess && pc.connectionState !== 'connected') endSession('Connection lost.'); }, 60000);
  if (sess.role !== 'host') return; // the host starts each new attempt, the viewer answers it
  const kick = () => {
    if (S !== sess || sess.pc !== pc || pc.connectionState === 'connected') return clearInterval(sess.iceRetry);
    restartIce(sess, pc);
  };
  setTimeout(kick, 1000);
  sess.iceRetry = setInterval(kick, 6000);
}
// Host: a fresh offer with new network paths, sent through the server (which reconnects on its own).
async function restartIce(sess, pc) {
  try {
    if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' });
    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(boostSdp(offer));
    signal(sess.peer, { kind: 'reoffer', sdp: pc.localDescription.toJSON() });
  } catch (e) { console.warn('ice restart', e); }
}
// fps = capture + encode rate asked for per preset. Ultra asks for 120, but sessions top out around 60
// in practice, so the app and website never promise more than 60.
const QUALITY = {
  // Smooth (the default) keeps the frame rate up: when the PC or network can't keep up it may send a
  // slightly smaller picture for a while. The others keep full resolution (sharp text) and let the
  // frame rate dip instead.
  ultra: { fps: 120, maxBitrate: 60_000_000, degradationPreference: 'maintain-resolution', hint: 'detail' },
  smooth: { fps: 60, maxBitrate: 40_000_000, degradationPreference: 'balanced', hint: 'detail' },
  balanced: { fps: 60, maxBitrate: 20_000_000, degradationPreference: 'balanced', hint: 'detail' },
  sharp: { fps: 30, maxBitrate: 50_000_000, degradationPreference: 'maintain-resolution', hint: 'text' },
};
const DEFAULT_QUALITY = 'smooth';
async function applyQuality(name) {
  const q = QUALITY[name] || QUALITY[DEFAULT_QUALITY];
  if (S?.fast) {
    S.quality = name;
    const track = S.videoTrack;
    if (track) {
      track.contentHint = 'detail';
      await track.applyConstraints({ frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
    }
    S.fastVideo?.setQuality(name);
    return;
  }
  if (!S?.videoSender) return;
  const track = S.videoSender.track;
  if (track) {
    track.contentHint = q.hint;
    await track.applyConstraints({ frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
  }
  const p = S.videoSender.getParameters();
  if (!p.encodings?.length) p.encodings = [{}];
  const capMbps = Number(setting('uploadCap')) || 0;
  p.encodings[0].maxBitrate = capMbps ? Math.min(q.maxBitrate, capMbps * 1e6) : q.maxBitrate;
  p.encodings[0].maxFramerate = q.fps;
  p.encodings[0].scaleResolutionDownBy = 1; // never send a smaller picture than the real screen
  p.encodings[0].priority = 'high';
  p.encodings[0].networkPriority = 'high';
  p.degradationPreference = q.degradationPreference;
  S.quality = name;
  await S.videoSender.setParameters(p).catch((e) => console.warn('setParameters', e));
}
// Chrome starts video at ~300 kbps and ramps up slowly (blurry, choppy first seconds).
// Tell it to start high and never drop below a sane floor.
function boostSdp(desc) {
  const lines = desc.sdp.split('\r\n');
  const pts = new Set();
  for (const l of lines) {
    const m = /^a=rtpmap:(\d+) (H264|VP8|VP9|AV1)\/90000/i.exec(l);
    if (m) pts.add(m[1]);
  }
  const extra = 'x-google-start-bitrate=15000;x-google-min-bitrate=1500;x-google-max-bitrate=60000';
  const out = [];
  const hasFmtp = new Set(lines.map((l) => /^a=fmtp:(\d+)/.exec(l)?.[1]).filter(Boolean));
  for (const l of lines) {
    const f = /^a=fmtp:(\d+) (.*)$/.exec(l);
    if (f && pts.has(f[1]) && !/x-google-start-bitrate/.test(l)) { out.push(`${l};${extra}`); continue; }
    out.push(l);
    const r = /^a=rtpmap:(\d+) /.exec(l);
    if (r && pts.has(r[1]) && !hasFmtp.has(r[1])) out.push(`a=fmtp:${r[1]} ${extra}`);
  }
  return { type: desc.type, sdp: out.join('\r\n') };
}

// Classic mode: H.264 first (High > Main > Baseline). Chrome uses the graphics card for it when it can,
// and its own software encoder otherwise. Asking mediaCapabilities first proved unreliable on real PCs.
// Can this PC's graphics card encode H.264? Without it, H.264 runs in software (OpenH264), which is
// slow on a big screen: 40 ms a frame at 2560x1440 (24 fps) where VP8 takes 15 ms (50 fps).
let hwH264 = null;
async function probeHwH264() {
  if (hwH264 !== null) return hwH264;
  try {
    const r = await VideoEncoder.isConfigSupported({ codec: 'avc1.640034', width: 1920, height: 1080, framerate: 60, bitrate: 8_000_000, hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime', avc: { format: 'annexb' } });
    hwH264 = !!r.supported;
  } catch { hwH264 = false; }
  return hwH264;
}
function classicCodecs() {
  const caps = RTCRtpSender.getCapabilities('video').codecs;
  const h264 = (c) => { const p = /profile-level-id=([0-9a-f]{2})/i.exec(c.sdpFmtpLine || '')?.[1]?.toLowerCase(); return (p === '64' ? 0 : p === '4d' ? 0.01 : 0.02) + (hwH264 ? 0 : 2); };
  const rank = (c) => { const m = c.mimeType.toLowerCase(); return m === 'video/h264' ? h264(c) : m === 'video/vp9' ? 1 : m === 'video/vp8' ? (hwH264 ? 2 : 0) : m === 'video/av1' ? 3 : 99; };
  return [...caps].sort((a, b) => rank(a) - rank(b));
}
// (old) Pick the codec this PC can encode on its graphics card (fast, no lag). Without one,
// use VP8: it's far quicker in software than H.264, which is what causes lag and freezes.
async function pickCodecs(width, height) {
  const caps = RTCRtpSender.getCapabilities('video').codecs;
  const hw = {};
  for (const mime of ['video/H264', 'video/VP9', 'video/AV1', 'video/VP8']) {
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: mime, width, height, bitrate: 15_000_000, framerate: 60 } });
      hw[mime.toLowerCase()] = info.supported && info.powerEfficient;
    } catch { hw[mime.toLowerCase()] = false; }
  }
  const h264Profile = (c) => { const p = /profile-level-id=([0-9a-f]{2})/i.exec(c.sdpFmtpLine || '')?.[1]?.toLowerCase(); return p === '64' ? 0 : p === '4d' ? 0.01 : 0.02; };
  const rank = (c) => {
    const m = c.mimeType.toLowerCase();
    if (!/h264|vp8|vp9|av1/.test(m)) return 99; // rtx, red, ulpfec stay at the end
    if (hw[m]) return { 'video/h264': 0, 'video/vp9': 1, 'video/av1': 2, 'video/vp8': 3 }[m] + (m === 'video/h264' ? h264Profile(c) : 0);
    return { 'video/vp8': 10, 'video/vp9': 11, 'video/h264': 12 + h264Profile(c), 'video/av1': 13 }[m];
  };
  console.log('hardware encoders:', JSON.stringify(hw));
  return [...caps].sort((a, b) => rank(a) - rank(b));
}

// Viewer: say once per session when the other PC has no GPU video encoder.
function warnCpuEncode(gpu) {
  if (gpu || !S || S.cpuWarned) return;
  S.cpuWarned = true;
  toast(`${S.peerName || 'The other PC'} is encoding on its CPU: no GPU video encoder found (graphics driver missing or being installed?). Expect lower fps.`, 'bad');
}
// Fast mode: the encoder was (re)configured. Without a GPU encoder, Ultra is capped at 60 fps:
// capture at 60 too.
function onEncoderConfig(sess, st) {
  if (S !== sess) return;
  if (st.cpuCapped) sess.videoTrack?.applyConstraints({ frameRate: { ideal: 60, max: 60 } }).catch(() => {});
  sendCtl({ t: 'encinfo', gpu: st.gpu, codec: st.codec, capped: st.cpuCapped });
}

// Host: Fast mode can't get frames through (lossy network): move the picture to the standby WebRTC
// video line for the rest of the session. WebRTC video copes with packet loss (resends, smaller
// frames) instead of freezing. Only when the viewer knows how to switch ('fastfb').
async function fastFallback(sess) {
  if (S !== sess || !sess.fast || !sess.videoSender || sess.role !== 'host') return;
  console.warn('fast video: network too lossy, switching to WebRTC video');
  sess.fast = false;
  sess.fastVideo?.stop();
  sess.fastVideo = null;
  const track = sess.videoTrack;
  if (!track || track.readyState === 'ended') { recapture('fast fallback'); }
  else {
    // full screen size again (Fast mode may have captured smaller for a slow CPU encoder)
    if (sess.fullSize) await track.applyConstraints({ width: { max: sess.fullSize.w }, height: { max: sess.fullSize.h } }).catch(() => {});
    await sess.videoSender.replaceTrack(track).catch((e) => console.warn('fallback track', e));
  }
  await applyQuality(sess.quality || DEFAULT_QUALITY);
  sendCtl({ t: 'engine', v: 'rtp' });
}

// Fast mode on a PC without a usable GPU encoder: capture a bit smaller when the CPU can't keep up.
async function scaleCapture(sess, k) {
  const track = sess.videoTrack;
  if (!track) return;
  const full = sess.fullSize || (sess.fullSize = (() => { const st = track.getSettings(); return { w: st.width || 1920, h: st.height || 1080 }; })());
  const c = k >= 1 ? { width: { max: full.w }, height: { max: full.h } } : { width: { max: Math.round(full.w * k) }, height: { max: Math.round(full.h * k) } };
  await track.applyConstraints({ ...c, frameRate: { ideal: (QUALITY[sess.quality] || QUALITY[DEFAULT_QUALITY]).fps } }).catch((e) => console.warn('scale', e));
}

// ---------------------------------------------------------------- HOST
function senderOptions(sess) {
  return {
    quality: sess.quality || DEFAULT_QUALITY, onScale: (k) => scaleCapture(sess, k), onConfig: (st) => onEncoderConfig(sess, st),
    onStruggle: () => fastFallback(sess),
    softwareOnly: !!setting('cpuEncode'), maxBitrate: (Number(setting('uploadCap')) || 0) * 1e6,
  };
}
async function startHosting() {
  clearTimeout(S.timer);
  S.stage = 'live';
  const peer = S.peer;
  let stream;
  const opts = { video: { frameRate: { ideal: 60, max: 120 }, cursor: 'always' } };
  // with sound, then without, then once more after a moment (capture can fail right after a
  // driver or display change)
  for (let i = 0; i < 3 && !stream; i++) {
    if (i === 2) await new Promise((r) => setTimeout(r, 1200));
    try { stream = await navigator.mediaDevices.getDisplayMedia(i === 0 ? { ...opts, audio: window.nova.platform === 'win32' } : opts); }
    catch (e) { console.warn('capture try', i, e?.name, e?.message); }
  }
  if (!stream) {
    const elevated = await window.nova.isElevated?.().catch(() => false);
    signal(peer, { kind: 'auth-fail', reason: elevated ? 'capture-admin' : 'capture' });
    return endSession(elevated ? 'Could not capture the screen. NovaDesk is running as admin: close it and open it normally.' : 'Could not capture the screen.', false);
  }
  if (!S || S.peer !== peer) { stream.getTracks().forEach((t) => t.stop()); return; }
  S.stream = stream;
  S.tracks = [...stream.getTracks()];
  S.monitor = await window.nova.currentDisplay();

  await probeHwH264(); // picks the codec for the WebRTC video line below
  if (!S || S.peer !== peer) { stream.getTracks().forEach((t) => t.stop()); return; }
  const pc = (S.pc = newPeer());
  const vtrack = stream.getVideoTracks()[0];
  vtrack.contentHint = 'detail';
  vtrack.addEventListener('ended', () => recapture('capture ended'));
  S.videoTrack = vtrack;
  if (S.fast) {
    // Fast mode: our own encoder + data channel (see fastvideo.js)
    const vch = pc.createDataChannel('video', { ordered: true });
    vch.binaryType = 'arraybuffer';
    const sess = S;
    vch.onopen = () => { if (S === sess) sess.fastVideo = FastVideo.startSender(sess.videoTrack, vch, senderOptions(sess)); };
    S.videoChannel = vch;
    // Standby: a normal WebRTC video line with no picture yet. If the network turns out to be too
    // lossy for Fast mode, the picture moves onto it (fastFallback) without reconnecting.
    if (S.peerCaps.includes('fastfb')) {
      const vt = pc.addTransceiver('video', { direction: 'sendonly', streams: [stream] });
      S.videoSender = vt.sender;
      try { vt.setCodecPreferences(classicCodecs()); } catch (e) { console.warn('codec choice', e); }
    }
  } else {
    const vt = pc.addTransceiver(vtrack, { direction: 'sendonly', streams: [stream] });
    S.videoSender = vt.sender;
    try {
      const { width, height } = vtrack.getSettings();
      vt.setCodecPreferences(classicCodecs());
    } catch (e) { console.warn('codec choice', e); }
  }
  for (const at of stream.getAudioTracks()) S.audioSender = pc.addTransceiver(at, { direction: 'sendonly', streams: [stream] }).sender;
  // Voice call line (only for viewers that know it, see call.js): silent until both agree to talk
  if (S.peerCaps.includes('voice')) {
    S.voiceTx = pc.addTransceiver('audio', { direction: 'sendrecv', streams: [new MediaStream()] });
    pc.ontrack = (e) => { if (e.transceiver === S?.voiceTx) playVoice(e.track); };
  }

  const onInput = (e) => {
    if (!S?.perm.input) return;
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    window.nova.sendInput(ev);
  };
  pc.createDataChannel('input', { ordered: true }).onmessage = onInput;
  // Mouse moves: unordered, no retransmits, so a lost packet never delays the next move.
  pc.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 }).onmessage = onInput;
  setupFileChannel(pc.createDataChannel('files', { ordered: true }));
  const ctl = (S.ctl = pc.createDataChannel('ctl', { ordered: true }));
  ctl.onmessage = (e) => onCtl(e.data);
  ctl.onopen = () => { startClipboardSync(); sendMonitors(); };

  await applyQuality(DEFAULT_QUALITY);
  await pc.setLocalDescription(boostSdp(await pc.createOffer()));
  signal(peer, { kind: 'offer', sdp: pc.localDescription.toJSON(), name: cfg.alias || '', version: await window.nova.version(), caps: ['kc', ...HELP_CAPS], voiceMid: S.voiceTx?.mid || undefined });

  $('hostPeerName').textContent = S.peerName || 'Remote desk';
  $('hostPeerId').textContent = fmtId(peer);
  $('hostAvatar').textContent = initials(S.peerName, peer);
  S.started = Date.now();
  S.clock = setInterval(() => { $('hostTimer').textContent = fmtElapsed(Date.now() - S.started); }, 1000);
  $('hostTimer').textContent = '00:00';
  S.activity = [];
  hostActivity('user', `${S.peerName || fmtId(peer)} connected`);
  $('hostRing').classList.add('hidden');
  $('hostCall').classList.add('hidden');
  showSessionTab(`Sharing with ${S.peerName || fmtId(peer)}`);
  showView('hosting');
  window.nova.sessionActive(true);
  window.nova.activateTab('home');
  window.nova.watchCursor(true);
  window.nova.attention();
  startStats();
}

// ---------------------------------------------------------------- VIEWER
function connectTo(idRaw, opts = {}) {
  const id = cleanId(idRaw);
  if (!/^\d{9}$/.test(id)) return toast('Enter a 9-digit desk ID.', 'bad');
  if (id === myId) return toast("That's this desk's own ID.", 'bad');
  if (!TAB && (ws?.readyState !== 1 || !myId)) return toast('Not connected to the ID server.', 'bad');
  if (!TAB) { $('addr').value = ''; return window.nova.openTab(id); }
  if (S) return;

  const known = sessions().find((x) => x.id === id);
  S = { role: 'viewer', peer: id, peerName: known?.name || '', password: passwords.get(id) ?? null,
    usePassword: !!opts.usePassword, promptError: opts.error || '', iceQueue: [], pressed: new Set() };
  S.timer = setTimeout(() => { if (S?.role === 'viewer' && !S.nonce) endSession('No answer from that desk.'); }, 20000);
  $('tbName').textContent = known?.alias || known?.name || 'Remote desk';
  $('tbId').textContent = fmtId(id);
  $('stats').textContent = 'connecting';
  $('pwBox').classList.add('hidden');
  $('connectingBox').classList.remove('hidden');
  $('viewerOverlay').classList.remove('hidden');
  setViewerMsg('Connecting to ' + fmtId(id) + '…');
  showSessionTab(fmtId(id));
  showView('viewer');
  $('tbAvatar').textContent = initials(known?.alias || known?.name, id);
  $('tbAvatar').style.setProperty('--hue', String(hueOf(id)));
  signal(id, { kind: 'hello', name: cfg.alias || '', caps: [...(FastVideo.supported() && store.get('engine', 'fast') === 'fast' ? ['fast'] : []), ...HELP_CAPS] });
}
function setViewerMsg(t) { $('viewerMsg').textContent = t; }
function showPasswordPrompt() {
  $('connectingBox').classList.add('hidden');
  $('pwBox').classList.remove('hidden');
  $('pwFor').textContent = fmtId(S.peer);
  $('pwError').textContent = S.promptError || '';
  $('pwInput').value = '';
  $('pwRemember').checked = !!passwords.get(S.peer) || false;
  setTimeout(() => $('pwInput').focus(), 30);
}
async function sendAuth(password) {
  $('pwBox').classList.add('hidden');
  $('connectingBox').classList.remove('hidden');
  setViewerMsg(password ? 'Checking password…' : 'Waiting for the remote user to accept…');
  const mac = password ? await hmac(password, S.nonce) : null;
  signal(S.peer, { kind: 'auth', mac });
}

async function viewerAnswer(sdp) {
  clearTimeout(S.timer);
  setViewerMsg('Starting stream…');
  if (S.password && S.remember) passwords.set(S.peer, S.password);
  const pc = (S.pc = newPeer());
  const video = $('video');
  renderSound();
  $('tbMonitors').classList.add('hidden');
  pc.ontrack = (e) => {
    // the voice call line (call.js) plays on its own, never through the screen's <video>
    if (S?.voiceMid && e.transceiver?.mid === S.voiceMid) { S.voiceTx = e.transceiver; playVoice(e.track); return; }
    // Show frames as soon as they arrive instead of buffering for smoothness.
    try { e.receiver.jitterBufferTarget = 0; } catch {}
    try { e.receiver.playoutDelayHint = 0; } catch {}
    if (video.srcObject !== e.streams[0]) video.srcObject = e.streams[0];
  };
  pc.ondatachannel = (e) => {
    if (e.channel.label === 'input') S.input = e.channel;
    if (e.channel.label === 'mouse') S.mouse = e.channel;
    if (e.channel.label === 'files') setupFileChannel(e.channel);
    if (e.channel.label === 'video') {
      S.fast = true;
      $('video').classList.add('audio-only');
      $('vcanvas').classList.remove('hidden');
      const sess = S;
      S.fastRx = FastVideo.startReceiver(e.channel, $('vcanvas'), {
        requestKey: () => { if (S === sess) sendCtl({ t: 'kf' }); },
        onResize: () => applyActualSize(),
        softwareOnly: !!setting('cpuDecode'),
      });
    }
    if (e.channel.label === 'ctl') {
      S.ctl = e.channel;
      e.channel.onmessage = (m) => onCtl(m.data);
      e.channel.onopen = () => { startClipboardSync(); if (!S.qualitySet) { S.qualitySet = true; $('quality').value = setting('defQuality'); } sendCtl({ t: 'quality', v: $('quality').value }); sendCtl({ t: 'sound', v: soundOn() }); sendCtl({ t: 'autowipe', seconds: autoWipeSeconds() }); dockStart(S); };
    }
  };
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected' && S?.pc === pc && !S.connected) {
      S.connected = true;
      S.startedAt = Date.now();
      window.nova.sessionActive(true);
      window.nova.updateTab({ state: 'live', title: (sessions().find((x) => x.id === S.peer)?.alias) || S.peerName || fmtId(S.peer) });
      $('viewerOverlay').classList.add('hidden');
      const known = sessions().find((x) => x.id === S.peer);
      $('tbName').textContent = known?.alias || S.peerName || 'Remote desk';
      showSessionTab(known?.alias || S.peerName || fmtId(S.peer));
      upsertSession(S.peer, { name: S.peerName, last: Date.now() });
      $('stage').focus();
      if (setting('startFullscreen') && !document.body.classList.contains('fullscreen')) toggleFullscreen();
      window.nova.keyboardCapture(true);
      resetViewOnlyUI();
      startSessionClock();
      if (window.nova.platform === 'win32' && !store.get('kbdHint', false)) {
        store.set('kbdHint', true);
        toast('Shortcuts like Win+R and Alt+Tab now go to the remote PC. Click outside the screen to use your own.', 'ok');
      }
      startStats();
    }
  });
  await pc.setRemoteDescription(boostSdp(sdp));
  for (const c of S.iceQueue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  if (S.voiceMid) {
    S.voiceTx ||= pc.getTransceivers().find((t) => t.mid === S.voiceMid) || null;
    if (S.voiceTx) S.voiceTx.direction = 'sendrecv'; // so a microphone can be added later without renegotiating
  }
  await pc.setLocalDescription(boostSdp(await pc.createAnswer()));
  signal(S.peer, { kind: 'answer', sdp: pc.localDescription.toJSON() });
}

// The element showing the remote screen: canvas in Fast mode, <video> otherwise.
function screenEl() { return S?.fast ? $('vcanvas') : $('video'); }
function screenSize(el = screenEl()) { return [el.videoWidth || (el.tagName === 'CANVAS' ? el.width : 0), el.videoHeight || (el.tagName === 'CANVAS' ? el.height : 0)]; }
function snapshot(w = 400, type = 'image/jpeg', q = 0.72) {
  const v = screenEl();
  const [svw, svh] = screenSize(v);
  if (!svw) return null;
  const c = document.createElement('canvas');
  c.width = w || svw;
  c.height = Math.round((c.width * svh) / svw);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL(type, q);
}

// ---- input capture (viewer)
function sendInput(ev) { if (S?.input?.readyState === 'open') S.input.send(JSON.stringify(ev)); }
// The video's position is read at most once per screen frame, not on every mouse event.
let rectCache = null;
function screenRect(v) {
  if (rectCache?.el === v) return rectCache.r;
  rectCache = { el: v, r: v.getBoundingClientRect() };
  requestAnimationFrame(() => (rectCache = null));
  return rectCache.r;
}
window.addEventListener('resize', () => (rectCache = null));
function videoPoint(e) {
  const v = screenEl();
  const r = screenRect(v);
  const [vw, vh] = screenSize(v);
  if (!vw || !vh) return null;
  const scale = Math.min(r.width / vw, r.height / vh);
  const w = vw * scale, h = vh * scale;
  const x = (e.clientX - (r.left + (r.width - w) / 2)) / w, y = (e.clientY - (r.top + (r.height - h) / 2)) / h;
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  return { x: +x.toFixed(5), y: +y.toFixed(5) };
}
let pendingMove = null;
function flushMove() {
  if (pendingMove) {
    const msg = JSON.stringify({ t: 'mm', ...pendingMove });
    if (S?.mouse?.readyState === 'open') S.mouse.send(msg);
    else if (S?.input?.readyState === 'open') S.input.send(msg);
  }
  pendingMove = null;
}
function initViewerInput() {
  const stage = $('stage');
  const live = () => S?.role === 'viewer' && S.connected && !S.viewOnly;
  // pointerrawupdate fires as soon as the mouse moves (before the next frame), so it's the fastest.
  const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
  stage.addEventListener(moveEvent, (e) => {
    if (!live() || S.drawing) return;
    const p = videoPoint(e);
    if (!p) return;
    const now = performance.now();
    pendingMove = p;
    if (now - (S.lastMoveAt || 0) >= 4) { S.lastMoveAt = now; flushMove(); }
    else if (!S.moveTimer) S.moveTimer = setTimeout(() => { S && (S.moveTimer = null, S.lastMoveAt = performance.now()); flushMove(); }, 4);
  });
  stage.addEventListener('pointerdown', (e) => {
    if (!live() || S.drawing) return;
    stage.focus();
    const p = videoPoint(e);
    if (!p || e.button > 4) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    S.pressed.add('b' + e.button);
    sendInput({ t: 'md', b: e.button, ...p });
  });
  stage.addEventListener('pointerup', (e) => {
    if (!live() || e.button > 4 || S.drawing) return;
    e.preventDefault();
    S.pressed.delete('b' + e.button);
    sendInput({ t: 'mu', b: e.button, ...(videoPoint(e) || {}) });
  });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('auxclick', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    if (!live() || S.drawing) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    sendInput({ t: 'wh', dx: e.deltaX * k, dy: e.deltaY * k });
  }, { passive: false });
  // Keyboard layouts: the other PC may use a different keyboard language. In "match" mode letters,
  // symbols and accents are sent as the characters this PC's layout makes, and typed as such there.
  // Shortcuts (Ctrl/Alt/Win + key), arrows, F-keys etc. still go as keys. Needs a host that knows 'kc'.
  const layoutMode = () => S?.peerCaps?.includes('kc') && store.get('kbdMode', 'layout') === 'layout';
  const charOrKey = (code, down, info) => {
    S.charKeys ||= new Set();
    S.remap ||= new Map();
    if (!down) {
      if (S.charKeys.delete(code)) return null;
      const r = S.remap.get(code);
      if (r) { S.remap.delete(code); return r; }
      return code;
    }
    if (!info) return code;
    if (info.deadKey) { S.charKeys.add(code); return null; } // waits for the next key (´ + e = é)
    const has = (c) => S.pressed.has('k' + c);
    const ctrl = has('ControlLeft') || has('ControlRight'), alt = has('AltLeft'), altGr = has('AltRight') || (ctrl && alt);
    const meta = has('MetaLeft') || has('MetaRight');
    const ch = info.ch || '';
    if (ch && ch.charCodeAt(0) >= 0x20 && ch !== '\x7f' && code !== 'Space' && !meta && (altGr || (!ctrl && !alt))) {
      S.charKeys.add(code);
      sendInput({ t: 'kc', ch });
      return null;
    }
    // Shortcut: use the letter this layout puts on the key (Ctrl+Z on a German keyboard is Ctrl+Z, not Ctrl+Y)
    const b = (info.base || '').toLowerCase();
    let mapped = code;
    if (/^Key[A-Z]$/.test(code) || /^Digit\d$/.test(code)) {
      if (/^[a-z]$/.test(b)) mapped = 'Key' + b.toUpperCase();
      else if (/^\d$/.test(b)) mapped = 'Digit' + b;
    }
    if (mapped !== code) S.remap.set(code, mapped);
    return mapped;
  };
  // One path for every key, whether it came from a normal key event or the Windows keyboard hook.
  const handleKey = (code, down, repeat, info) => {
    if (!live() || !code || code === 'Unidentified') return;
    if (layoutMode()) {
      code = charOrKey(code, down, info);
      if (!code) return;
    }
    // Ctrl+V: if files are on this PC's clipboard, send them first, then paste on the remote PC.
    if (code === 'KeyV') {
      if (down && !repeat && ctrlHeld()) { S.pressed.add('kKeyV'); pasteWithFiles(); return; }
      if (!down && S.vHold) { S.pressed.delete('kKeyV'); S.vUp = true; return; }
      if (down && S.vHold) return;
    }
    if (down) S.pressed.add('k' + code); else S.pressed.delete('k' + code);
    sendInput({ t: down ? 'kd' : 'ku', code });
  };
  const onKey = (down) => (e) => {
    if (!live()) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    // the help-desk panel and menus keep their own keys (Files: arrows, Enter, F2, Delete...)
    if (document.activeElement?.closest?.('#dock, .menu, .tools-menu, .modal')) return;
    if (drawKey(e, down)) { e.preventDefault(); return; }
    e.preventDefault();
    const k = e.key || '';
    const info = down ? (k === 'Dead' ? { deadKey: true } : { ch: [...k].length === 1 ? k : '', base: [...k].length === 1 ? k : '' }) : null;
    handleKey(e.code, down, e.repeat, info);
  };
  window.addEventListener('keydown', onKey(true), true);
  window.addEventListener('keyup', onKey(false), true);
  // Windows: while the remote screen has focus, the app grabs every key system-wide
  // (Win+R, Alt+Tab, Discord hotkeys...) and sends it to the remote PC.
  window.nova.onCapturedKey((code, down, repeat, info) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (S?.drawing && down && code === 'Escape') return setDrawing(false);
    handleKey(code, down, repeat, info);
  });
  const setCapture = (on) => { if (TAB) window.nova.keyboardCapture(on && live()); };
  stage.addEventListener('focus', () => setCapture(true));
  stage.addEventListener('blur', () => setCapture(false));
  window.addEventListener('focus', () => { if (document.activeElement === stage) setCapture(true); });
  window.addEventListener('blur', releaseRemote);
}
function releaseRemote() {
  if (!S?.pressed) return;
  for (const k of S.pressed) {
    if (k[0] === 'k') sendInput({ t: 'ku', code: k.slice(1) });
    else sendInput({ t: 'mu', b: +k.slice(1) });
  }
  S.pressed.clear();
}
function tapCombo(codes) {
  for (const c of codes) sendInput({ t: 'kd', code: c });
  for (const c of [...codes].reverse()) sendInput({ t: 'ku', code: c });
  $('stage').focus();
}

// ---------------------------------------------------------------- file transfer
// One ordered 'files' channel per session. Messages (JSON strings) and raw chunks (binary):
//   {t:'batch', id, purpose, count, total}  then per item {t:'dir', rel} | {t:'file', rel, size} + chunks + {t:'eof'}
//   {t:'done', id}   receiver -> {t:'saved', id, purpose, where}  (and 'paste-ready' for pastes)
// purpose: 'drop' (dragged onto the remote screen -> its Desktop), 'paste' (Ctrl+V), 'clip' (copied on the host)
// Files are read 1 MB at a time (the next read runs while the current one goes out) and sent as
// 256 KB messages; the other side writes them to disk 1 MB at a time. Few round trips through the
// page matter: during a session it is busy drawing the picture, and each trip had to wait its turn.
const READ_SIZE = 1 << 20;
const CHUNK = 256 * 1024;
const WRITE_SIZE = 1 << 20;
// Diagnostics for tests / bug reports: last transfer steps
window.__nd = { log: [] };
const ndLog = (m) => { window.__nd.log.push(m); if (window.__nd.log.length > 50) window.__nd.log.shift(); console.log('[files] ' + m); };
const fx = window.nova.files;
const fmtBytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
const ctrlHeld = () => S?.pressed?.has('kControlLeft') || S?.pressed?.has('kControlRight');

function setupFileChannel(ch) {
  ch.binaryType = 'arraybuffer';
  const sess = S;
  // The host also sends the picture: keep its file queue small so the picture stays smooth.
  // The viewer sends files the other way, so it can keep much more in flight (faster on long lines).
  sess.fileBuf = sess.role === 'host' ? 4 << 20 : 12 << 20;
  ch.bufferedAmountLowThreshold = sess.fileBuf >> 2;
  sess.files = ch;
  sess.sendChain = Promise.resolve();
  sess.rxChain = Promise.resolve();
  sess.pasteWaiters = new Map();
  ch.onmessage = (e) => { sess.rxChain = sess.rxChain.then(() => onFileMessage(sess, e.data)).catch((err) => console.warn('rx', err)); };
  ch.onopen = () => startFileClipWatch(sess);
}

// Files share the connection with the picture: limit how much is queued, so a big copy
// can't hold the picture back.
function waitForRoom(ch) {
  if (ch.bufferedAmount < (S?.fileBuf || 4 << 20)) return Promise.resolve();
  return new Promise((r) => ch.addEventListener('bufferedamountlow', r, { once: true }));
}

// items: [{rel, size, path?} | {rel, file} | {rel, dir:true}]
function sendFiles(purpose, items, extra = {}) {
  const sess = S;
  const ch = sess?.files;
  if (!ch || ch.readyState !== 'open') return Promise.reject(new Error('no file channel'));
  const files = items.filter((f) => !f.dir);
  const total = files.reduce((a, f) => a + (f.size || 0), 0);
  const id = randHex(6);
  const job = async () => {
    const x = showXfer('send', purpose, files.length, total);
    try {
      ch.send(JSON.stringify({ t: 'batch', id, purpose, count: files.length, total, ...extra }));
      for (const it of items) {
        if (S !== sess) throw new Error('session ended');
        if (it.dir) { ch.send(JSON.stringify({ t: 'dir', rel: it.rel })); continue; }
        ch.send(JSON.stringify({ t: 'file', rel: it.rel, size: it.size }));
        if (it.path) {
          const rid = await fx.openRead(it.path);
          let next = fx.read(rid, READ_SIZE);
          try {
            for (;;) {
              const buf = await next;
              if (!buf) break;
              next = fx.read(rid, READ_SIZE); // read ahead while this block goes out
              await sendBlock(ch, sess, buf, x);
            }
          } finally { await next.catch(() => {}); await fx.closeRead(rid); }
        } else if (it.file) {
          for (let off = 0; off < it.file.size; off += READ_SIZE) {
            const buf = new Uint8Array(await it.file.slice(off, off + READ_SIZE).arrayBuffer());
            await sendBlock(ch, sess, buf, x);
          }
        }
        ch.send(JSON.stringify({ t: 'eof' }));
      }
      ch.send(JSON.stringify({ t: 'done', id }));
      x.finish();
      logTransfer({ dir: 'sent', purpose, count: files.length, bytes: total, peer: sess.peerName || fmtId(sess.peer), names: files.slice(0, 3).map((f) => f.rel.split('/').pop()) });
      return id;
    } catch (e) {
      x.fail();
      throw e;
    }
  };
  const p = sess.sendChain.then(job, job);
  sess.sendChain = p.catch(() => {});
  return p;
}

async function sendBlock(ch, sess, buf, x) {
  for (let o = 0; o < buf.byteLength; o += CHUNK) {
    if (S !== sess) throw new Error('session ended');
    const part = buf.subarray(o, o + CHUNK);
    await waitForRoom(ch);
    ch.send(part);
    x.add(part.byteLength);
  }
}
// Received file data is collected and written 1 MB at a time.
async function flushWrite(rx) {
  if (!rx.pend?.length) return;
  const parts = rx.pend, n = rx.pendN;
  rx.pend = []; rx.pendN = 0;
  let data;
  if (parts.length === 1) data = parts[0];
  else { data = new Uint8Array(n); let o = 0; for (const p of parts) { data.set(new Uint8Array(p), o); o += p.byteLength; } }
  await fx.write(rx.writeId, data);
}

async function onFileMessage(sess, data) {
  if (S !== sess) return;
  const rx = sess.rx;
  if (typeof data !== 'string') {
    if (rx?.writeId) {
      (rx.pend ||= []).push(data);
      rx.pendN = (rx.pendN || 0) + data.byteLength;
      rx.x.add(data.byteLength);
      if (rx.pendN >= WRITE_SIZE) await flushWrite(rx);
    }
    return;
  }
  let m; try { m = JSON.parse(data); } catch { return; }
  switch (m.t) {
    case 'batch': {
      // upload: into a folder picked in the file browser (only to the PC being helped);
      // download: only what this side asked for (pull id)
      // drop / paste / upload only ever go technician -> helped PC: the PC being helped can't put files
      // on the technician's Desktop. Copied files ('clip') go both ways, into a temp folder.
      const allowed = m.purpose === 'clip' || (['drop', 'paste', 'upload'].includes(m.purpose) && sess.role === 'host')
        || (m.purpose === 'download' && sess.role === 'viewer' && !!sess.pulls?.delete(String(m.pull)));
      if (!allowed) { sess.rx = { id: m.id, skip: true, purpose: m.purpose }; return; }
      let batch;
      try { batch = await fx.beginBatch(m.purpose, m.purpose === 'upload' ? String(m.dest || '') : undefined); }
      catch { sess.rx = { id: m.id, skip: true, purpose: m.purpose }; return; }
      ndLog(`receiving ${m.purpose}: ${m.count} file(s)`);
      sess.rx = { id: m.id, purpose: m.purpose, total: m.total, batch, writeId: null, x: showXfer('recv', m.purpose, m.count, m.total) };
      return;
    }
    case 'dir': if (rx && !rx.skip) await fx.mkdir(rx.batch, m.rel); return;
    case 'file': if (rx && !rx.skip) rx.writeId = await fx.openWrite(rx.batch, m.rel); return;
    case 'eof': if (rx?.writeId) { await flushWrite(rx); await fx.closeWrite(rx.writeId); rx.writeId = null; } return;
    case 'done': {
      if (!rx || rx.id !== m.id) return;
      sess.rx = null;
      if (rx.skip) { if (rx.purpose === 'upload') sendFileCtl(sess, { t: 'saved', id: m.id, purpose: 'upload', error: 'gone' }); return; }
      const res = await fx.endBatch(rx.batch);
      rx.x.finish();
      logTransfer({ dir: 'received', purpose: rx.purpose, count: res.items.length, bytes: rx.total || 0, peer: sess.peerName || fmtId(sess.peer), paths: res.items.slice(0, 20), names: res.items.slice(0, 3).map((p) => p.split(/[\\/]/).pop()) });
      ndLog(`received ${rx.purpose}: ${res.items.join(', ')}`);
      const n = res.items.length, names = res.items.slice(0, 3).map((p) => p.split(/[\\/]/).pop()).join(', ') + (n > 3 ? ` +${n - 3}` : '');
      if (rx.purpose === 'drop') {
        sendFileCtl(sess, { t: 'saved', id: m.id, where: 'Desktop' });
        toast(`Received ${n} item${n === 1 ? '' : 's'} on your Desktop`, 'ok');
        hostActivity('upload', `Sent you ${names} (on your Desktop)`);
      } else if (rx.purpose === 'upload') {
        sendFileCtl(sess, { t: 'saved', id: m.id, purpose: 'upload', where: res.dir });
        toast(`Received ${n} item${n === 1 ? '' : 's'} in ${folderName(res.dir)}`, 'ok');
        hostActivity('upload', `Sent you ${names} (in ${folderName(res.dir)})`, '', res.dir);
      } else if (rx.purpose === 'download') {
        sendFileCtl(sess, { t: 'saved', id: m.id, purpose: 'download' });
        if (sess.report) sess.report.downloaded += n;
        toast(`Downloaded ${n} item${n === 1 ? '' : 's'} to Downloads`, 'ok', { label: 'Show', run: () => fx.show(res.items[0]) });
      } else {
        const ok = await fx.clipSet(res.items);
        const sig = await fx.clipSig();
        ndLog(`clipboard set to received files: ${ok}`);
        if (!ok) toast('Could not put the files on the clipboard', 'bad');
        if (rx.purpose === 'paste') { sess.pastedSig = sig; sendFileCtl(sess, { t: 'paste-ready', id: m.id, ok }); }
        else {
          sess.clipFromPeerSig = sig;
          sendFileCtl(sess, { t: 'clip-ready', id: m.id, ok });
          if (ok) toast(sess.role === 'viewer' ? 'Files copied on the remote PC are ready. Paste anywhere with Ctrl+V.' : 'Files copied on the other PC are on this clipboard.', 'ok');
        }
      }
      return;
    }
    case 'paste-ready': {
      ndLog(`paste-ready ${m.ok}`); const w = sess.pasteWaiters.get(m.id); if (w) { sess.pasteWaiters.delete(m.id); w(m.ok !== false); } return; }
    case 'saved':
      if (m.purpose === 'download') return;
      if (m.purpose === 'upload') {
        if (m.error) return toast('Upload failed: that folder is gone', 'bad');
        toast(`Uploaded to ${folderName(m.where)}`, 'ok');
        if (dockTab === 'files' && FS.path === m.where) fsGo(FS.path, false);
        return;
      }
      toast('Sent to the remote Desktop', 'ok');
      return;
    case 'clip-ready': if (m.id === sess.sentClipId) { sess.clipReady = true; ndLog('copied files are on the other clipboard'); } return;
  }
}
function sendFileCtl(sess, obj) { if (sess.files?.readyState === 'open') sess.files.send(JSON.stringify(obj)); }

async function expandPaths(paths) {
  return (await fx.expand(paths)).map((f) => (f.dir ? { dir: true, rel: f.rel } : { rel: f.rel, size: f.size, path: f.path }));
}

// Viewer: Ctrl+V. If the clipboard holds files, copy them over first, then let the paste through.
async function pasteWithFiles() {
  const sess = S;
  sess.vHold = true;
  sess.vUp = false;
  try {
    const sig = await fx.clipSig();
    ndLog(`Ctrl+V: clipboard files signature "${sig}"`);
    // Ctrl+V handles these files now; the background sync must not send them again
    if (sig && !sess.clipBusy && sig !== sess.sentClipSig) sess.lastLocalSig = sig;
    if (sig && sess.clipBusy) { ndLog('Ctrl+V: waiting for copied files to finish sending'); while (sess.clipBusy && S === sess) await new Promise((r) => setTimeout(r, 100)); }
    if (sig && sig === sess.clipFromPeerSig) ndLog('Ctrl+V: these files came from the other PC');
    else if (sig && sig === sess.sentClipSig) {
      // sent ahead: wait (briefly) until the other PC has them on its clipboard
      for (let i = 0; i < 150 && !sess.clipReady && S === sess; i++) await new Promise((r) => setTimeout(r, 100));
      ndLog(`Ctrl+V: files already on the other PC (${sess.clipReady ? 'ready' : 'not confirmed'})`);
    }
    else if (sig) {
      const paths = await fx.clipGet();
      ndLog(`Ctrl+V: files on clipboard: ${paths.join(', ') || 'none'}`);
      if (!paths.length) toast('Could not read the copied files', 'bad');
      if (paths.length) {
        const items = await expandPaths(paths);
        if (items.some((f) => !f.dir)) {
          sess.lastLocalSig = sig; // don't also send them ahead
          const id = await sendFiles('paste', items);
          await new Promise((resolve) => {
            sess.pasteWaiters.set(id, resolve);
            setTimeout(() => { sess.pasteWaiters.delete(id); resolve(false); }, 120000);
          });
        }
      }
    }
  } catch (e) {
    console.warn('paste', e);
  }
  if (S !== sess) return;
  // Now press V on the remote PC (with Ctrl, even if it was let go meanwhile).
  const tempCtrl = !ctrlHeld();
  if (tempCtrl) sendInput({ t: 'kd', code: 'ControlLeft' });
  sendInput({ t: 'kd', code: 'KeyV' });
  if (sess.vUp || !sess.pressed.has('kKeyV')) sendInput({ t: 'ku', code: 'KeyV' });
  if (tempCtrl) sendInput({ t: 'ku', code: 'ControlLeft' });
  sess.vHold = false;
}

// Both sides: when files are copied during a session, send them over right away (like AnyDesk),
// so Ctrl+V or right-click > Paste on the other PC works. Over 1 GB waits for Ctrl+V instead.
const EAGER_LIMIT = 1024 * 1048576;
function startFileClipWatch(sess) {
  if (window.nova.platform !== 'win32' || sess.fileClipTimer) return;
  fx.clipSig().then((sig) => { sess.lastLocalSig = sig; });
  sess.fileClipTimer = setInterval(async () => {
    if (S !== sess) return clearInterval(sess.fileClipTimer);
    if (sess.clipBusy) return;
    const sig = await fx.clipSig();
    if (!sig || sig === sess.lastLocalSig) return;
    sess.lastLocalSig = sig;
    // files we just put there ourselves (received from the other PC) don't go back
    if (sig === sess.pastedSig || sig === sess.clipFromPeerSig) return;
    sess.clipBusy = true;
    try {
      const paths = await fx.clipGet();
      // files NovaDesk itself received sit in its temp folder: never bounce those back
      const tmp = (sess.tempRoot ||= (await fx.tempRoot()).toLowerCase());
      if (paths.length && paths.every((p) => p.toLowerCase().startsWith(tmp))) return;
      const items = await expandPaths(paths);
      const total = items.reduce((a, f) => a + (f.size || 0), 0);
      if (!items.some((f) => !f.dir)) return;
      if (total > EAGER_LIMIT) { ndLog(`copied ${fmtBytes(total)}: too big to send ahead, Ctrl+V sends it`); return; }
      ndLog(`copied files: sending ahead (${fmtBytes(total)})`);
      sess.clipReady = false;
      sess.sentClipSig = sig;
      sess.sentClipId = await sendFiles('clip', items);
    } catch (e) {
      console.warn('clip watch', e);
    } finally {
      sess.clipBusy = false;
    }
  }, 700);
}

// ---- transfer progress panel
let xferSeq = 0;
function showXfer(dir, purpose, count, total) {
  const my = ++xferSeq;
  const start = performance.now();
  let done = 0;
  const verb = dir === 'send' ? 'Sending' : 'Receiving';
  $('xfer').classList.remove('hidden', 'ok', 'bad');
  $('xferTitle').textContent = `${verb} ${count} file${count === 1 ? '' : 's'}`;
  $('xferBar').style.width = '0%';
  $('xferInfo').textContent = fmtBytes(total);
  let raf = 0;
  const paint = () => {
    raf = 0;
    if (my !== xferSeq) return;
    const pct = total ? Math.min(100, (done / total) * 100) : 100;
    const secs = (performance.now() - start) / 1000;
    $('xferBar').style.width = pct.toFixed(1) + '%';
    $('xferInfo').textContent = `${fmtBytes(done)} of ${fmtBytes(total)} · ${secs > 0.3 ? fmtBytes(done / secs) + '/s' : ''}`;
  };
  return {
    add(n) { done += n; if (!raf) raf = requestAnimationFrame(paint); },
    finish() {
      if (my !== xferSeq) return;
      paint();
      $('xfer').classList.add('ok');
      $('xferTitle').textContent = `${dir === 'send' ? 'Sent' : 'Received'} ${count} file${count === 1 ? '' : 's'}`;
      $('xferBar').style.width = '100%';
      setTimeout(() => { if (my === xferSeq) hideXfer(); }, 2500);
    },
    fail() {
      if (my !== xferSeq) return;
      $('xfer').classList.add('bad');
      $('xferTitle').textContent = 'Transfer stopped';
      setTimeout(() => { if (my === xferSeq) hideXfer(); }, 3000);
    },
  };
}
function hideXfer(now) { if (now) xferSeq++; $('xfer').classList.add('hidden'); }

// ---- drag & drop onto the remote screen (viewer)
function initDropAndPick() {
  const stage = $('stage');
  let depth = 0;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  stage.addEventListener('dragenter', (e) => {
    if (!S?.connected || !isFiles(e)) return;
    e.preventDefault();
    depth++;
    $('dropName').textContent = $('tbName').textContent || 'the remote PC';
    $('dropZone').classList.remove('hidden');
  });
  stage.addEventListener('dragover', (e) => { if (S?.connected && isFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  stage.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('dropZone').classList.add('hidden'); } });
  stage.addEventListener('drop', async (e) => {
    depth = 0;
    $('dropZone').classList.add('hidden');
    if (!S?.connected || !isFiles(e)) return;
    e.preventDefault();
    await sendPicked([...e.dataTransfer.files]);
  });
  $('tbSend').onclick = () => $('filePick').click();
  $('tbWipe').onclick = async () => {
    if (!S || S.role !== 'viewer') return;
    const secs = store.get('autoWipe', true) ? store.get('autoWipeSec', 120) : 3600;
    sendCtl({ t: 'wipe', seconds: secs });
    toast('Deleting the files you sent…');
    $('stage').focus();
  };
  $('filePick').onchange = async (e) => { const list = [...e.target.files]; e.target.value = ''; await sendPicked(list); $('stage').focus(); };
}
async function sendPicked(list) {
  if (!list.length || !S?.connected) return;
  const paths = list.map((f) => window.nova.pathForFile(f));
  const items = paths.every(Boolean) ? await expandPaths(paths) : list.map((f) => ({ rel: f.name, size: f.size, file: f }));
  if (!items.some((f) => !f.dir)) return toast('Nothing to send', 'bad');
  if (S.report) S.report.sent += items.filter((f) => !f.dir).length;
  sendFiles('drop', items).catch((err) => toast('Sending failed: ' + err.message, 'bad'));
}

// ---------------------------------------------------------------- monitors + sound
// Host: tell the viewer which monitors exist and which one is shown.
async function sendMonitors() {
  if (S?.role !== 'host') return;
  const list = await window.nova.listDisplays();
  sendCtl({ t: 'monitors', current: S.monitor, list: list.map((d) => ({ id: d.id, n: d.n, primary: d.primary, width: d.width, height: d.height })) });
}
// Host: show another monitor (keeps the call, just swaps the video).
async function switchMonitor(id) {
  return swapCapture(id, false);
}
async function swapCapture(id, force) {
  const sess = S;
  if (!(sess?.videoSender || sess?.fast) || sess.switching || !id || (id === sess.monitor && !force)) return false;
  sess.switching = true;
  let ok = false;
  try {
    window.nova.releaseAll();
    await window.nova.selectDisplay(id);
    const ns = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 120 }, cursor: 'always' }, audio: false });
    const nt = ns.getVideoTracks()[0];
    if (S !== sess) { nt.stop(); return false; }
    nt.contentHint = 'detail';
    nt.addEventListener('ended', () => recapture('capture ended'));
    const old = sess.videoTrack;
    if (sess.fast) {
      sess.fastVideo?.stop();
      sess.videoTrack = nt;
      sess.fastVideo = FastVideo.startSender(nt, sess.videoChannel, senderOptions(sess));
    } else {
      await sess.videoSender.replaceTrack(nt);
      sess.videoTrack = nt;
    }
    old?.stop();
    sess.tracks = sess.tracks.filter((t) => t !== old).concat(nt);
    sess.monitor = await window.nova.currentDisplay();
    await applyQuality(sess.quality || DEFAULT_QUALITY);
    ok = true;
  } catch (e) {
    console.warn('monitor switch failed', e);
  } finally {
    sess.switching = false;
    if (S === sess) sendMonitors();
  }
  return ok;
}
// Host: capture the screen again, the same monitor if it still exists, else the main one. A graphics
// driver reinstall, a resolution change or a GPU crash ends or freezes the old capture, and it also
// moves the screen area that mouse clicks map to. Before, the picture stayed frozen until restarting.
function recapture(why) {
  const sess = S;
  if (!sess || sess.role !== 'host' || sess.stage !== 'live') return;
  clearTimeout(sess.recapTimer);
  sess.recapTimer = setTimeout(async () => {
    if (S !== sess) return;
    if (sess.switching) return recapture(why);
    const list = await window.nova.listDisplays().catch(() => []);
    const id = list.some((d) => d.id === sess.monitor) ? sess.monitor : (list.find((d) => d.primary) || list[0])?.id;
    console.warn('capturing the screen again:', why);
    const ok = await swapCapture(id, true);
    if (S !== sess) return;
    if (ok) sess.recapFails = 0; // swapCapture already sent the viewer the new monitor list
    else if ((sess.recapFails = (sess.recapFails || 0) + 1) < 8) recapture(why); // the driver may still be installing
  }, 1200);
}
window.nova.onDisplayChanged?.(() => recapture('displays changed'));
window.nova.onGpuReset?.(() => { recapture('graphics restarted'); if (S?.fastRx) sendCtl({ t: 'kf' }); });
// Viewer: monitor buttons in the toolbar.
function renderMonitors(list, current) {
  const box = $('tbMonitors');
  if (!Array.isArray(list) || list.length < 2) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.replaceChildren(...list.map((d) => {
    const b = document.createElement('button');
    b.className = 'mon-btn' + (d.id === current ? ' active' : '');
    b.textContent = String(d.n);
    b.title = `Monitor ${d.n} · ${d.width}×${d.height}${d.primary ? ' · main' : ''}`;
    b.onclick = () => {
      if (d.id === current) return;
      box.querySelectorAll('.mon-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active', 'busy');
      sendCtl({ t: 'monitor', id: d.id });
      $('stage').focus();
    };
    return b;
  }));
}
// Viewer: sound on/off (also stops the other PC from sending it).
function soundOn() { return store.get('sound', true) !== false; }
function autoWipeSeconds() { return store.get('autoWipe', true) ? Math.min(store.get('autoWipeSec', 120), 3600) : 0; }
function renderSound() {
  const on = soundOn();
  $('video').muted = !on;
  setIcon($('tbMute'), on ? 'speaker' : 'mute');
  $('tbMuteText').textContent = on ? 'Sound on' : 'Sound off';
  $('tbMute').classList.toggle('off', !on);
}
function toggleSound() {
  store.set('sound', !soundOn());
  renderSound();
  sendCtl({ t: 'sound', v: soundOn() });
  $('stage').focus();
}

// ---------------------------------------------------------------- tabs (main window)
let openTabs = 0;
function renderTabs(info) {
  const strip = $('tabStrip');
  const list = info?.tabs || [];
  openTabs = list.length;
  strip.classList.toggle('hidden', !list.length);
  const mk = (id, label, live, closable) => {
    const b = document.createElement('div');
    b.className = 'tab' + (info.active === id ? ' active' : '');
    b.innerHTML = (id === 'home' ? icon('home') : `<span class="tab-dot ${live ? 'live' : ''}"></span>`) + `<span class="tab-label${id === 'home' ? ' tr-ok' : ''}">${esc(label)}</span>`;
    b.onclick = () => window.nova.activateTab(id);
    if (closable) {
      const x = document.createElement('button');
      x.className = 'tab-x';
      x.title = 'Close session';
      x.innerHTML = icon('x');
      x.onclick = (e) => { e.stopPropagation(); window.nova.closeTab(id, ''); };
      b.append(x);
    }
    return b;
  };
  strip.replaceChildren(mk('home', 'Home', false, false), ...list.map((t) => mk(t.id, t.title, t.state === 'live', true)));
}

// ---------------------------------------------------------------- online status (recent sessions)
let presenceAt = 0;
function queryPresence() {
  if (TAB || document.hidden || ws?.readyState !== 1 || !myId) return;
  const ids = sessions().map((x) => x.id);
  presenceAt = performance.now();
  ws.send(JSON.stringify({ type: 'presence', ids })); // also with no PCs: the answer times the server
}

// ---------------------------------------------------------------- cursor shape
const CURSORS = new Set(['default', 'text', 'wait', 'crosshair', 'nwse-resize', 'nesw-resize', 'ew-resize', 'ns-resize', 'move', 'not-allowed', 'pointer', 'progress', 'help', 'none']);

// ---------------------------------------------------------------- chat
// Viewer: panel on the right of the remote screen. Host: part of the "sharing" card.
let chatUnread = 0;
function chatBox() { return S?.role === 'host' ? $('hostChatLog') : $('chatLog'); }
function addChat(text, mine) {
  const log = chatBox();
  const row = document.createElement('div');
  row.className = 'msg ' + (mine ? 'mine' : 'theirs');
  row.innerHTML = `<div class="bubble">${esc(text)}</div><span class="time">${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>`;
  log.append(row);
  log.scrollTop = log.scrollHeight;
  if (S?.role === 'host') $('hostChatEmpty').classList.add('hidden');
  else $('chatEmpty').classList.add('hidden');
  if (!mine) {
    $(S?.role === 'host' ? 'hostChatTyping' : 'chatTyping').classList.add('hidden');
    if (S?.role === 'viewer' && dockTab !== 'chat') {
      chatUnread++;
      $('chatBadge').textContent = String(chatUnread);
      $('chatBadge').classList.remove('hidden');
      toast('Message: ' + text.slice(0, 80));
    }
    if (setting('chatSound')) chime();
    if (S?.role === 'host') window.nova.attention();
  }
}
function sendChat(input) {
  const text = input.value.trim();
  if (!text || !S) return;
  sendCtl({ t: 'chat', text: text.slice(0, 2000) });
  S.typingSent = 0; // the next message they start gets its own "is typing…"
  addChat(text, true);
  input.value = '';
}
function toggleChat(open) {
  const show = open ?? dockTab !== 'chat';
  if (show) openDock('chat', true);
  else if (dockTab === 'chat') closeDock();
}
function resetChat() {
  $('chatLog').replaceChildren();
  $('hostChatLog').replaceChildren();
  $('chatEmpty').classList.remove('hidden');
  $('hostChatEmpty').classList.remove('hidden');
  $('chatBadge').classList.add('hidden');
  $('chatTyping').classList.add('hidden');
  $('hostChatTyping').classList.add('hidden');
  chatUnread = 0;
  if (dockTab) closeDock();
}
function initChat() {
  $('chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatInput')); });
  $('hostChatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('hostChatInput')); });
  $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleChat(false); });
  // "Alex is typing…" on the other side, at most one message every 2.5 s
  for (const id of ['chatInput', 'hostChatInput']) {
    $(id).addEventListener('input', (e) => {
      if (!S || !e.target.value.trim() || Date.now() - (S.typingSent || 0) < 2500) return;
      S.typingSent = Date.now();
      sendCtl({ t: 'typing' });
    });
  }
}
function showTyping() {
  const el = $(S.role === 'host' ? 'hostChatTyping' : 'chatTyping');
  const who = S.role === 'host' ? S.peerName || fmtId(S.peer) : $('tbName').textContent || fmtId(S.peer);
  el.lastElementChild.textContent = `${who} is typing…`;
  el.classList.remove('hidden');
  const log = chatBox();
  log.scrollTop = log.scrollHeight;
  clearTimeout(S.typingT);
  S.typingT = setTimeout(() => el.classList.add('hidden'), 4000);
}

// ---------------------------------------------------------------- session clock, view only, type text (viewer)
const fmtElapsed = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
};
function startSessionClock() {
  const sess = S, el = $('tbTime');
  el.classList.remove('hidden');
  const tick = () => {
    if (S !== sess || !sess.connected) { clearInterval(iv); el.classList.add('hidden'); return; }
    el.lastElementChild.textContent = fmtElapsed(Date.now() - sess.startedAt);
  };
  const iv = setInterval(tick, 1000);
  tick();
}
// View only: watch their screen without your mouse and keyboard going there (drawing still works).
function setViewOnly(on) {
  if (S?.role !== 'viewer') return;
  S.viewOnly = !!on;
  if (on) { releaseRemote(); window.nova.keyboardCapture(false); }
  else if (document.activeElement === $('stage')) window.nova.keyboardCapture(true);
  $('tbViewOnly').classList.toggle('on', S.viewOnly);
  $('viewOnlyPill').classList.toggle('hidden', !S.viewOnly);
  $('stage').classList.toggle('view-only', S.viewOnly);
  toast(on ? 'View only: your mouse and keyboard stay on this PC' : 'Your mouse and keyboard work on their PC again', 'ok');
}
function resetViewOnlyUI() {
  $('tbViewOnly').classList.remove('on');
  $('viewOnlyPill').classList.add('hidden');
  $('stage').classList.remove('view-only');
}
// Type text: for things that are slow to type by hand on a remote screen (a link, a licence key).
// It goes as characters, like keys in "match my keyboard layout" mode, so it comes out right
// whatever keyboard language either PC uses. Enter and Tab go as keys.
function openTypeText() {
  if (S?.role !== 'viewer' || !S.connected) return;
  if (!S.peerCaps?.includes('kc')) return toast('Needs the newest NovaDesk on their PC', 'bad');
  $('typeDlg').classList.remove('hidden');
  $('typeTextIn').focus();
  $('typeTextIn').select();
  typeCount();
}
function typeCount() { const n = [...$('typeTextIn').value].length; $('typeCount').textContent = n ? `${n} / 4000` : ''; }
async function typeText(text, enter) {
  const sess = S;
  if (sess.viewOnly) setViewOnly(false);
  releaseRemote();
  let n = 0, msgs = 0;
  for (const part of text.replace(/\r\n?/g, '\n').match(/\n|\t|[^\n\t]+/g) || []) {
    if (S !== sess || !sess.connected) return;
    if (part === '\n' || part === '\t') { tapCombo([part === '\n' ? 'Enter' : 'Tab']); n++; continue; }
    const cps = [...part].filter((c) => c.codePointAt(0) >= 0x20 && c !== '\x7f');
    for (let i = 0; i < cps.length; i += 4) {
      if (S !== sess || !sess.connected) return;
      sendInput({ t: 'kc', ch: cps.slice(i, i + 4).join('') });
      n += Math.min(4, cps.length - i);
      if (++msgs % 8 === 0) await new Promise((r) => setTimeout(r, 30)); // about 1000 characters a second
    }
  }
  if (enter) tapCombo(['Enter']);
  toast(`Typed ${n} characters`, 'ok');
}
function initSessionExtras() {
  $('tbViewOnly').onclick = () => { closeMenus(); setViewOnly(!S?.viewOnly); };
  $('viewOnlyPill').onclick = () => setViewOnly(false);
  $('tbType').onclick = () => { closeMenus(); openTypeText(); };
  $('typeTextIn').addEventListener('input', typeCount);
  $('typeTextIn').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('typeForm').requestSubmit(); }
    if (e.key === 'Escape') { e.preventDefault(); $('typeDlg').classList.add('hidden'); $('stage').focus(); }
  });
  $('typeCancel').onclick = () => { $('typeDlg').classList.add('hidden'); $('stage').focus(); };
  $('typeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('typeTextIn').value;
    $('typeDlg').classList.add('hidden');
    $('stage').focus();
    if (text) typeText(text.slice(0, 4000), $('typeEnter').checked);
  });
}

// ---------------------------------------------------------------- history, transfers, online list
const fmtDur = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${x}s` : `${x}s`; };
// "Today · 2:45 PM", "Yesterday · 9:10 AM", "Dec 4 · 7:14 PM" (the year only when it isn't this year)
const fmtWhen = (t) => {
  const d = new Date(t), now = new Date(), lang = document.documentElement.lang || undefined;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday'
    : d.toLocaleDateString(lang, d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
  return day + ' · ' + d.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });
};
function setBadge(id, n) {
  const el = $(id);
  if (!el) return;
  const v = n > 99 ? '99+' : String(n);
  if (el.textContent !== v && el.textContent !== '' && n) bump(el);
  el.textContent = v;
  el.classList.toggle('hidden', !n);
}

function logHistory(entry) {
  pruneHistory();
  const list = store.get('history', []);
  list.unshift(entry);
  // reports and activity lists are kept for the newest 40 sessions (storage is limited)
  for (const h of list.slice(40)) { delete h.report; delete h.activity; }
  store.set('history', list.slice(0, 300));
  if (!TAB) { renderHistory(); refreshBadges(); }
}
function logTransfer(entry) {
  const list = store.get('transfers', []);
  list.unshift({ ...entry, t: Date.now() });
  store.set('transfers', list.slice(0, 300));
  if (!TAB) { renderTransfers(); refreshBadges(); }
}
function refreshBadges() {
  const week = Date.now() - 7 * 86400e3;
  setBadge('histCountBadge', store.get('history', []).filter((h) => h.end > week).length);
  setBadge('xferCountBadge', store.get('transfers', []).filter((x) => x.t > week).length);
  renderHome();
}

// ---------------------------------------------------------------- home: greeting and this month in numbers
const fmtHM = (ms) => { const t = Math.round(Math.max(0, ms) / 60000), h = Math.floor(t / 60); return h ? `${h}h ${t % 60}m` : `${t}m`; };
const statVals = new Map(); // tile -> number shown, so only a changed number counts up
function renderHome() {
  if (TAB) return;
  const now = new Date(), hr = now.getHours();
  $('homeGreet').textContent = hr < 5 ? 'Working late?' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  $('homeDate').textContent = now.toLocaleDateString(document.documentElement.lang || 'en', { weekday: 'long', day: 'numeric', month: 'long' });
  const hist = store.get('history', []), xfers = store.get('transfers', []);
  renderQuick();
  renderFeed(hist, xfers);
  $('homeStart').classList.add('hidden'); // the invite card shows the same three steps
  $('homeStats').classList.toggle('hidden', !hist.length);
  if (!hist.length) return;
  // six month buckets, oldest first; the last one is this month
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1).getTime());
  const bucket = (list, f) => {
    const out = new Array(6).fill(0);
    for (const x of list) {
      const t = x.start ?? x.t ?? 0;
      if (t < months[0]) continue;
      let k = 5; while (k > 0 && t < months[k]) k--;
      out[k] += f(x);
    }
    return out;
  };
  const tiles = [
    { ic: 'monitor', tone: 'blue', label: 'Sessions this month', list: hist, f: () => 1, fmt: String },
    { ic: 'clock', tone: 'violet', label: 'Time helping', list: hist, f: (x) => (x.dir === 'out' ? (x.end || 0) - (x.start || 0) : 0), norm: (ms) => Math.round(ms / 60000), fmt: (m) => fmtHM(m * 60000) },
    { ic: 'bolt', tone: 'amber', label: 'Fixes run', list: hist, f: (x) => x.fixes || 0, fmt: String },
    { ic: 'files', tone: 'green', label: 'Files moved', list: xfers, f: (x) => x.count || 0, fmt: String },
  ];
  const firstStats = !statVals.size;
  $('homeStats').replaceChildren(...tiles.map((d) => {
    const norm = d.norm || ((v) => v);
    const series = bucket(d.list, d.f).map(norm);
    const cur = series[5], prev = series[4], diff = cur - prev, max = Math.max(...series, 1);
    const el = document.createElement('div');
    el.className = 'stat ' + d.tone;
    el.innerHTML = `<div class="stat-top"><span class="stat-ic">${icon(d.ic)}</span><span class="stat-label"></span></div>
      <div class="stat-main"><div><div class="stat-val"></div><div class="stat-delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}"></div></div>
      <div class="mspark" aria-hidden="true">${series.map((v, i) => `<span class="${i === 5 ? 'now' : ''}"></span>`).join('')}</div></div>`;
    el.querySelectorAll('.mspark span').forEach((x, i) => { x.style.height = Math.max(8, Math.round((series[i] / max) * 100)) + '%'; }); // set from code: the page blocks inline style attributes
    el.querySelector('.stat-label').textContent = d.label;
    const was = statVals.get(d.label);
    statVals.set(d.label, cur);
    countUp(el.querySelector('.stat-val'), was ?? 0, cur, d.fmt);
    if (firstStats && !reducedMotion()) { el.classList.add('fresh'); el.querySelectorAll('.mspark span').forEach((x, i) => x.style.setProperty('--i', String(i))); }
    el.querySelector('.stat-delta').textContent = !prev && !cur ? 'Nothing yet' : !diff ? 'Same as last month' : `${diff > 0 ? '+' : '−'}${d.fmt(Math.abs(diff))} vs last month`;
    el.title = months.map((m, i) => `${new Date(m).toLocaleDateString(document.documentElement.lang || undefined, { month: 'short' })}: ${d.fmt(series[i])}`).join('\n');
    return el;
  }));
}
// Quick connect: favorites first, then the most recent, as one-click chips
function renderQuick() {
  const list = sessions().slice().sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (b.last || 0) - (a.last || 0)).slice(0, 6);
  $('quickEmpty').classList.toggle('hidden', list.length > 0);
  $('quickList').replaceChildren(...list.map((s) => {
    const b = document.createElement('button');
    b.className = 'quick-item';
    b.style.setProperty('--hue', String(hueOf(s.id)));
    const name = s.alias || s.name || fmtId(s.id);
    const on = presence[s.id];
    b.title = `${name} · ${fmtId(s.id)}`;
    b.innerHTML = `<span class="quick-av">${esc(initials(s.alias || s.name, s.id))}${on != null ? `<span class="presence ${on ? 'on' : ''}"></span>` : ''}</span>
      <span class="quick-text"><b class="no-tr">${esc(name)}</b><span class="no-tr">${fmtId(s.id)}</span></span>${s.fav ? `<span class="quick-fav">${icon('star')}</span>` : ''}<span class="quick-go">${icon('arrow')}</span>`;
    b.onclick = () => connectTo(s.id);
    return b;
  }));
}
// Activity: the newest sessions and transfers in one timeline
function renderFeed(hist, xfers) {
  const alias = new Map(sessions().filter((x) => x.alias).map((x) => [x.id, x.alias]));
  const items = [
    ...hist.slice(0, 8).map((h) => ({ t: h.end || h.start || 0, kind: h.dir === 'out' ? 'out' : 'in', who: alias.get(h.id) || h.name || fmtId(h.id), dur: (h.end || 0) - (h.start || 0), fixes: h.fixes || 0 })),
    ...xfers.slice(0, 8).map((x) => ({ t: x.t || 0, kind: x.dir === 'sent' ? 'sent' : 'got', who: x.peer || '', count: x.count || 0, bytes: x.bytes || 0 })),
  ].sort((a, b) => b.t - a.t).slice(0, 7);
  $('homeFeed').classList.toggle('hidden', !items.length);
  $('feedList').replaceChildren(...items.map((it) => {
    const el = document.createElement('div');
    el.className = 'feed-item ' + it.kind;
    const ic = { out: 'arrowOut', in: 'arrowIn', sent: 'upload', got: 'download' }[it.kind];
    const who = `<b class="no-tr">${esc(it.who)}</b>`;
    const n = it.count, files = n === 1 ? '1 file' : `${n} files`;
    const title = it.kind === 'out' ? `You controlled ${who}` : it.kind === 'in' ? `${who} controlled this PC` : it.kind === 'sent' ? `Sent ${files} to ${who}` : `Received ${files} from ${who}`;
    const meta = it.kind === 'out' || it.kind === 'in' ? `<span class="no-tr">${fmtDur(it.dur)}</span>${it.fixes ? ` · <span class="feed-fix no-tr" title="Fixes run">${icon('bolt')}${it.fixes}</span>` : ''}` : `<span class="no-tr">${fmtBytes(it.bytes)}</span>`;
    el.innerHTML = `<span class="feed-ic">${icon(ic)}</span><div class="feed-text"><div class="feed-title">${title}</div><div class="feed-sub"><span>${ago(it.t)}</span> · ${meta}</div></div>`;
    return el;
  }));
}
// A message to send someone who doesn't have NovaDesk yet (in the app's language)
function copyInvite() {
  const t = window.i18n?.t || ((x) => x);
  const text = [t("Hi! I'd like to help you with your PC."), t('1. Download NovaDesk (free): {0}').replace('{0}', 'https://novadesk.download'), t('2. Open it and send me the 9-digit ID it shows.'), t('3. When I connect, click Accept.')].join('\n');
  navigator.clipboard.writeText(text);
  toast('Invite copied: paste it in a message', 'ok');
}

function row(iconName, tone, title, sub, actions = []) {
  const el = document.createElement('div');
  el.className = 'list-row';
  el.innerHTML = `<div class="row-icon ${tone}">${icon(iconName)}</div><div class="row-text"><div class="row-title">${title}</div><div class="row-sub">${sub}</div></div><div class="row-actions"></div>`;
  for (const a of actions) el.querySelector('.row-actions').append(a);
  return el;
}
function actionBtn(iconName, label, onClick) {
  const b = document.createElement('button');
  b.className = 'btn ghost sm';
  b.innerHTML = icon(iconName) + `<span>${esc(label)}</span>`;
  b.onclick = onClick;
  return b;
}

function renderHistory() {
  const list = store.get('history', []);
  $('histEmpty').classList.toggle('hidden', list.length > 0);
  $('histClear').classList.toggle('hidden', !list.length);
  const alias = new Map(sessions().filter((x) => x.alias).map((x) => [x.id, x.alias])); // a name given later applies to old sessions too
  $('histList').replaceChildren(...list.map((h) => {
    const out = h.dir === 'out';
    const who = esc(alias.get(h.id) || h.name || 'Unknown desk');
    const title = out ? `You controlled <b>${who}</b>` : `<b>${who}</b> controlled this PC`;
    const sub = `${fmtId(h.id)} · ${fmtWhen(h.start)} · ${fmtDur(h.end - h.start)}`;
    const acts = [];
    if (h.report) acts.push(actionBtn('report', 'Report', () => showReport(h.report, `${alias.get(h.id) || h.name || fmtId(h.id)} · ${new Date(h.start).toLocaleDateString(document.documentElement.lang || undefined)}`)));
    if (h.activity?.length) acts.push(actionBtn('activity', 'What they did', () => showReport(h.activity.slice().reverse().map((a) => `${clock(a.t)}  ${a.text}`).join('\n'), `${alias.get(h.id) || h.name || fmtId(h.id)} · ${new Date(h.start).toLocaleDateString(document.documentElement.lang || undefined)}`)));
    if (out && /^\d{9}$/.test(h.id)) acts.push(actionBtn('arrow', 'Connect', () => connectTo(h.id)));
    return row(out ? 'arrowOut' : 'arrowIn', out ? 'blue' : 'amber', title, sub, acts);
  }));
}
function renderTransfers() {
  const list = store.get('transfers', []);
  $('xferEmpty').classList.toggle('hidden', list.length > 0);
  $('xferClear').classList.toggle('hidden', !list.length);
  $('xferList').replaceChildren(...list.map((x) => {
    const sent = x.dir === 'sent';
    const what = (x.names || []).map(esc).join(', ') + (x.count > (x.names || []).length ? ` +${x.count - x.names.length} more` : '');
    const how = { drop: 'dragged', paste: 'pasted', clip: 'copied', upload: 'file browser', download: 'file browser' }[x.purpose] || '';
    const title = `${sent ? 'Sent' : 'Received'} ${x.count} file${x.count === 1 ? '' : 's'} ${sent ? 'to' : 'from'} <b>${esc(x.peer || '')}</b>`;
    const sub = `${what || '—'} · ${fmtBytes(x.bytes || 0)}${how ? ' · ' + how : ''} · ${fmtWhen(x.t)}`;
    const acts = !sent && x.paths?.length ? [actionBtn('folder', 'Show', () => fx.show(x.paths[0]))] : [];
    return row(sent ? 'upload' : 'download', sent ? 'blue' : 'green', title, sub, acts);
  }));
}

// Sidebar: recent desks that are online right now (one click to connect)
function renderOnline() {
  if (TAB) return;
  const on = sessions().filter((x) => presence[x.id]).slice(0, 6);
  $('onlineBox').classList.toggle('hidden', !on.length);
  const oc = on.length ? String(on.length) : '';
  if ($('onlineCount').textContent !== oc && oc) bump($('onlineCount'));
  $('onlineCount').textContent = oc;
  $('onlineList').replaceChildren(...on.map((x) => {
    const b = document.createElement('button');
    b.className = 'online-item';
    b.title = 'Connect to ' + fmtId(x.id);
    b.innerHTML = `<span class="presence on"></span><span class="online-name">${esc(x.alias || x.name || fmtId(x.id))}</span><i data-icon="arrow">${svg('arrow')}</i>`;
    b.onclick = () => connectTo(x.id);
    return b;
  }));
}

function closeMenus() {
  $('moreMenu').classList.add('hidden');
  $('tbMore').classList.remove('on');
  $('toolsMenu').classList.add('hidden');
  $('tbTools').classList.remove('on');
}

// ---------------------------------------------------------------- tools menu + restart (viewer)
const TOOL_NAMES = {
  taskmgr: 'Task Manager', services: 'Services', devmgmt: 'Device Manager', diskmgmt: 'Disk Management', eventvwr: 'Event Viewer',
  regedit: 'Registry Editor', msconfig: 'System Configuration', control: 'Control Panel', appwiz: 'Programs and Features',
  powercfg: 'Power Options', resmon: 'Resource Monitor', msinfo: 'System Information', powershell: 'PowerShell', cmd: 'Command Prompt',
  settings: 'Windows Settings', winupdate: 'Windows Update', security: 'Windows Security', netconn: 'Network Connections', firewall: 'Firewall',
  printers: 'Printers', sysprops: 'System Properties', taskschd: 'Task Scheduler', lock: 'Lock the PC',
};
const TOOL_ICONS = {
  taskmgr: 'activity', services: 'services', devmgmt: 'cpu', diskmgmt: 'disk', eventvwr: 'alert', regedit: 'folder', msconfig: 'settings',
  control: 'settings', appwiz: 'files', powercfg: 'power', resmon: 'activity', msinfo: 'monitor', powershell: 'terminal', cmd: 'terminal',
  settings: 'settings', winupdate: 'download', security: 'shield', netconn: 'network', firewall: 'shield', printers: 'printer', sysprops: 'cpu',
  taskschd: 'clock', lock: 'lock',
};
function initTools() {
  const menu = $('toolsMenu');
  const grid = $('toolsGrid');
  grid.replaceChildren(...Object.keys(TOOL_NAMES).filter((k) => k !== 'lock').map((k) => {
    const b = document.createElement('button');
    b.className = 'tool-item';
    b.innerHTML = icon(TOOL_ICONS[k]) + `<span>${esc(TOOL_NAMES[k])}</span>`;
    b.onclick = () => { if (S?.role === 'viewer') sendCtl({ t: 'tool', what: k }); closeTools(); };
    return b;
  }));
  const closeTools = () => { menu.classList.add('hidden'); $('tbTools').classList.remove('on'); $('stage').focus(); };
  $('tbTools').onclick = (e) => { e.stopPropagation(); const show = menu.classList.contains('hidden'); menu.classList.toggle('hidden', !show); $('tbTools').classList.toggle('on', show); resetConfirm(); if (show) refreshAdminHint(); };
  $('toolsAdminBtn').onclick = () => askAdminControl();
  // Only when the Tools menu is actually open; otherwise clicks elsewhere (e.g. the quality list) are left alone
  document.addEventListener('click', (e) => {
    if (menu.classList.contains('hidden')) return;
    if (!menu.contains(e.target) && !$('tbTools').contains(e.target)) closeTools();
  });
  // Restart / shut down need a second click, so a slip of the mouse doesn't reboot someone's PC
  let armed = null, armTimer = null;
  const resetConfirm = () => { armed = null; clearTimeout(armTimer); for (const id of ['pwrRestart', 'pwrShutdown']) $(id).classList.remove('armed'); $('pwrRestart').querySelector('span').textContent = 'Restart'; $('pwrShutdown').querySelector('span').textContent = 'Shut down'; };
  const arm = (id, action, label) => {
    if (armed !== action) {
      resetConfirm();
      armed = action;
      $(id).classList.add('armed');
      $(id).querySelector('span').textContent = label;
      armTimer = setTimeout(resetConfirm, 4000);
      return;
    }
    resetConfirm();
    closeTools();
    if (!S || S.role !== 'viewer') return;
    if (action === 'restart') S.expectRestart = true;
    sendCtl({ t: 'power', action });
  };
  $('pwrRestart').onclick = (e) => { e.stopPropagation(); arm('pwrRestart', 'restart', 'Click again to restart'); };
  $('pwrShutdown').onclick = (e) => { e.stopPropagation(); arm('pwrShutdown', 'shutdown', 'Click again to shut down'); };
}

// The other PC is restarting: keep this tab, wait for it to come back online, then reconnect.
let waitingFor = null;
function waitForRestart(id, name) {
  waitingFor = { id: String(id).split('#')[0], name, since: Date.now() };
  $('viewerOverlay').classList.remove('hidden');
  $('pwBox').classList.add('hidden');
  $('connectingBox').classList.remove('hidden');
  setViewerMsg(`${name || 'The other PC'} is restarting… NovaDesk reconnects when it's back.`);
  $('stats').textContent = 'restarting';
  window.nova.updateTab({ state: 'connecting' });
  const tick = () => {
    if (!waitingFor) return;
    const mins = (Date.now() - waitingFor.since) / 60000;
    if (mins > 10) { const n = waitingFor.name; waitingFor = null; window.nova.closeTab(null, `${n || 'The other PC'} didn't come back within 10 minutes. Is someone logged in?`); return; }
    if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'presence', ids: [waitingFor.id] }));
    setTimeout(tick, 3000);
  };
  setTimeout(tick, 3000);
}
function resumeAfterRestart() {
  const id = waitingFor.id;
  waitingFor = null;
  setTimeout(() => connectTo(id), 4000); // let NovaDesk finish starting on the other side
}

// ---------------------------------------------------------------- control channel
function sendCtl(obj) { if (S?.ctl?.readyState === 'open') S.ctl.send(JSON.stringify(obj)); }
function onCtl(raw) {
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (m.t === 'clip' && typeof m.v === 'string' && S) {
    if (S.role === 'host' ? !S.perm.clipboard : !setting('clipText')) return;
    S.lastClip = m.v;
    window.nova.writeClipboard(m.v);
  } else if (m.t === 'paused' && S?.role === 'viewer') {
    $('pausedBanner').classList.toggle('hidden', !m.v);
    if (m.v) releaseRemote();
  } else if (m.t === 'quality' && S?.role === 'host') applyQuality(m.v);
  else if (m.t === 'monitor' && S?.role === 'host') switchMonitor(Number(m.id));
  else if (m.t === 'kf' && S?.role === 'host') S.fastVideo?.forceKey();
  else if (m.t === 'engine' && m.v === 'rtp' && S?.role === 'viewer' && S.fast) {
    S.fastRx?.stop();
    S.fastRx = null;
    S.fast = false;
    $('video').classList.remove('audio-only');
    $('vcanvas').classList.add('hidden');
    applyActualSize();
    toast('Unstable connection: switched to steady video', 'ok');
  }
  else if (m.t === 'sound' && S?.role === 'host') { S.soundWanted = !!m.v; if (S.audioSender?.track) S.audioSender.track.enabled = !!m.v && !S.call?.on; }
  // 1.0 help-desk tools (dock.js) and talk / draw (call.js)
  else if (m.t === 'q' && S?.role === 'host') onHostAsk(m);
  else if (m.t === 're' && S?.role === 'viewer') onAnswer(m);
  else if (m.t === 'live' && S?.role === 'viewer') onLive(m);
  else if (m.t === 'fix-ev' && S?.role === 'viewer') onFixEvent(m);
  else if (m.t === 'call' && S) onCallMsg(m);
  else if (m.t === 'draw' && S?.role === 'host') onDrawMsg(m);
  else if (m.t === 'monitors' && S?.role === 'viewer') renderMonitors(m.list, m.current);
  else if (m.t === 'enc' && S?.role === 'viewer') {
    S.remoteEnc = { gpu: !!m.gpu, impl: String(m.impl || '').slice(0, 60), limit: String(m.limit || 'none').slice(0, 20), encMs: Number.isFinite(m.encMs) ? m.encMs : null };
    warnCpuEncode(!!m.gpu);
  }
  else if (m.t === 'chat' && S && typeof m.text === 'string') addChat(m.text.slice(0, 2000), false);
  else if (m.t === 'typing' && S) showTyping();
  else if (m.t === 'cursor' && S?.role === 'viewer' && CURSORS.has(m.v)) $('stage').style.cursor = m.v;
  else if (m.t === 'encinfo' && S?.role === 'viewer') warnCpuEncode(!!m.gpu);
  // Remote-support tools and restart (host runs them; viewer gets the result)
  else if (m.t === 'tool' && S?.role === 'host') {
    if (TOOL_NAMES[m.what]) hostActivity(TOOL_ICONS[m.what] || 'wrench', m.what === 'lock' ? 'Locked this PC' : `Opened ${TOOL_NAMES[m.what]}`);
    window.nova.runTool(String(m.what)).then((r) => sendCtl({ t: 'tool-ok', what: m.what, ...r }));
  } else if (m.t === 'tool-ok' && S?.role === 'viewer') {
    const name = TOOL_NAMES[m.what] || m.what;
    if (m.ok && m.admin === false && S.peerHelper !== 'on') {
      // opened, but as a normal app can't click into admin windows (Task Manager etc.)
      toast(`Opened ${name} on ${S.peerName || 'the other PC'}. If it ignores your clicks, get admin control.`, 'ok', { label: 'Get admin control', run: () => askAdminControl() });
    } else toast(m.ok ? `Opened ${name}${m.admin ? ' as admin' : ''} on ${S.peerName || 'the other PC'}` : `Couldn't open ${name}`, m.ok ? 'ok' : 'bad');
  } else if (m.t === 'power' && S?.role === 'host') {
    hostActivity(m.action === 'restart' ? 'restart' : 'power', m.action === 'restart' ? 'Is restarting this PC' : 'Is shutting down this PC');
    window.nova.power(String(m.action), m.action === 'restart' ? String(S.peer).split('#')[0] : null).then((r) => sendCtl({ t: 'power-ok', action: m.action, ...r }));
  } else if (m.t === 'power-ok' && S?.role === 'viewer') {
    if (!m.ok) { S.expectRestart = false; toast("The other PC couldn't " + (m.action === 'restart' ? 'restart' : 'shut down'), 'bad'); }
    else toast(m.action === 'restart' ? 'Restarting. NovaDesk reconnects when it\'s back.' : 'Shutting down the other PC', 'ok');
  }
  // The other side asks us to auto-delete files it sent, if the session drops (set when it connects).
  else if (m.t === 'autowipe' && S) S.autoWipe = Math.min(Math.max(0, Number(m.seconds) || 0), 3600);
  // ...or to wipe them right now.
  else if (m.t === 'wipe' && S) {
    if (S.role === 'host') hostActivity('trash', 'Deleted the files they sent to this PC');
    window.nova.files.wipe(Math.min(Number(m.seconds) || 0, 3600)).then((r) => sendCtl({ t: 'wiped', ...r }));
  } else if (m.t === 'wiped' && S?.role === 'viewer') {
    toast(r0(m.deleted) + ' deleted on the other PC' + (m.failed ? `, ${m.failed} couldn't be` : ''), m.failed ? 'bad' : 'ok');
  }
}
const r0 = (n) => (n === 1 ? '1 item' : `${n | 0} items`);
function startClipboardSync() {
  if (!S || S.clipTimer) return;
  const sess = S;
  window.nova.readClipboard().then((t) => { sess.lastClip = t; });
  sess.clipTimer = setInterval(async () => {
    if (S !== sess) return clearInterval(sess.clipTimer);
    if (sess.role === 'host' ? !sess.perm.clipboard : !setting('clipText')) return;
    const t = await window.nova.readClipboard();
    if (t && t !== sess.lastClip && t.length < 200000) { sess.lastClip = t; sendCtl({ t: 'clip', v: t }); }
  }, 1000);
}

// ---------------------------------------------------------------- stats
function startStats() {
  const sess = S;
  let last = null;
  clearInterval(sess.statsTimer);
  sess.encTick = 0;
  sess.statsTimer = setInterval(async () => {
    if (S !== sess || !sess.pc) return clearInterval(sess.statsTimer);
    const r = await sess.pc.getStats();
    let fps = 0, bytes = 0, rtt = null, w = 0, h = 0, codec = '', enc = null, relayed = false;
    const codecs = {};
    r.forEach((s) => { if (s.type === 'codec') codecs[s.id] = s.mimeType; });
    r.forEach((s) => {
      if (s.kind === 'video' && (s.type === 'inbound-rtp' || s.type === 'outbound-rtp')) {
        fps = s.framesPerSecond || 0;
        bytes = s.type === 'inbound-rtp' ? s.bytesReceived : s.bytesSent;
        w = s.frameWidth || 0; h = s.frameHeight || 0;
        codec = (codecs[s.codecId] || '').replace('video/', '');
        if (s.type === 'outbound-rtp') {
          // average encode time per frame over the last second
          const de = (s.totalEncodeTime || 0) - (sess.lastEnc?.time || 0), dn = (s.framesEncoded || 0) - (sess.lastEnc?.frames || 0);
          sess.lastEnc = { time: s.totalEncodeTime || 0, frames: s.framesEncoded || 0 };
          enc = { gpu: !!s.powerEfficientEncoder, impl: s.encoderImplementation || '', limit: s.qualityLimitationReason || 'none', encMs: dn > 0 ? Math.round((de / dn) * 1000) : null };
        }
        if (s.type === 'inbound-rtp') {
          // time frames wait in the jitter buffer + decode time, averaged over the last second
          const L = sess.lastIn || {};
          const dj = (s.jitterBufferDelay || 0) - (L.jb || 0), dje = (s.jitterBufferEmittedCount || 0) - (L.jbn || 0);
          const dd = (s.totalDecodeTime || 0) - (L.dec || 0), ddn = (s.framesDecoded || 0) - (L.decn || 0);
          sess.lastIn = { jb: s.jitterBufferDelay || 0, jbn: s.jitterBufferEmittedCount || 0, dec: s.totalDecodeTime || 0, decn: s.framesDecoded || 0 };
          sess.recv = { bufMs: dje > 0 ? Math.round((dj / dje) * 1000) : null, decMs: ddn > 0 ? Math.round((dd / ddn) * 1000) : null, dropped: s.framesDropped || 0, freezes: s.freezeCount || 0 };
        }
      }
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) { rtt = s.currentRoundTripTime; relayed = r.get(s.localCandidateId)?.candidateType === 'relay' || r.get(s.remoteCandidateId)?.candidateType === 'relay'; }
    });
    // Fast mode: numbers come from our own encoder / decoder
    if (sess.fastVideo) {
      const f = sess.fastVideo.stats;
      fps = f.frames; bytes = (sess.fastBytes = (sess.fastBytes || 0) + f.sentBytes); w = f.width; h = f.height;
      codec = f.codec.startsWith('avc') ? 'H264' : f.codec.startsWith('vp09') ? 'VP9' : f.codec.toUpperCase();
      enc = { capped: !!f.cpuCapped, gpu: f.gpu, impl: `NovaDesk Fast · ${f.codec}${f.scale < 1 ? ` · ${Math.round(f.scale * 100)}% size (CPU busy)` : ''}`, encMs: Math.round(f.encMs), limit: f.droppedNet > 2 ? 'bandwidth' : f.droppedEnc > 2 ? 'cpu' : 'none' };
      f.frames = 0; f.sentBytes = 0; f.droppedNet = 0; f.droppedEnc = 0;
    }
    if (sess.fastRx) {
      const f = sess.fastRx.stats;
      fps = f.frames; bytes = (sess.fastBytes = (sess.fastBytes || 0) + f.bytes); w = f.width; h = f.height;
      codec = f.codec.startsWith('avc') ? 'H264' : f.codec.startsWith('vp09') ? 'VP9' : f.codec.toUpperCase();
      sess.recv = { bufMs: 0, decMs: Math.round(f.decMs), dropped: 0, freezes: f.errors + f.stalls };
      f.frames = 0; f.bytes = 0;
    }
    const now = performance.now();
    const mbps = last ? ((bytes - last.bytes) * 8) / ((now - last.t) * 1000) : 0;
    last = { bytes, t: now };
    const rate = mbps < 1 ? Math.round(mbps * 1000) + ' kbps' : mbps.toFixed(1) + ' Mbps';
    // Host: share how it's encoding, so the viewer can see if the other PC is the bottleneck.
    if (enc) { sess.enc = enc; if (++sess.encTick % 2 === 0) sendCtl({ t: 'enc', ...enc }); }
    const e = sess.role === 'viewer' ? sess.remoteEnc : sess.enc;
    const encTxt = e ? ` · ${e.gpu ? 'GPU' : 'CPU'} encode${e.limit && e.limit !== 'none' ? ` · slowed by ${e.limit === 'cpu' ? 'CPU' : e.limit}` : ''}` : '';
    // Rough end-to-end delay: encode (other PC) + half the round trip + buffering + decode (this PC)
    let delayTxt = '';
    if (sess.role === 'viewer' && sess.recv && rtt != null) {
      const parts = { encode: e?.encMs ?? 0, network: Math.round((rtt * 1000) / 2), buffer: sess.recv.bufMs ?? 0, decode: sess.recv.decMs ?? 0 };
      const total = Object.values(parts).reduce((x, y) => x + y, 0);
      delayTxt = ` · ≈${total} ms delay`;
      sess.delayParts = parts;
    }
    if (sess.role === 'viewer') qualityCheck(sess, { rtt: rtt != null ? rtt * 1000 : null, limit: e?.limit || 'none', freezes: sess.recv?.freezes || 0 });
    const txt = `${sess.fast ? '⚡ ' : ''}${w}×${h} · ${Math.round(fps)} fps · ${rate}${rtt != null ? ` · ${Math.round(rtt * 1000)} ms ping` : ''}${relayed ? ' · ' + T('relayed') : ''}${delayTxt}${codec ? ' · ' + codec : ''}${encTxt}`;
    const el = $(sess.role === 'viewer' ? 'stats' : 'hostStats');
    el.textContent = txt;
    const dp = sess.delayParts;
    el.title = [e ? `Encoder on the other PC: ${e.impl || 'unknown'}` : '',
      dp ? `Delay: encode ${dp.encode} ms + network ${dp.network} ms + buffer ${dp.buffer} ms + decode ${dp.decode} ms` : '',
      sess.recv ? `Dropped frames: ${sess.recv.dropped} · freezes: ${sess.recv.freezes}` : ''].filter(Boolean).join('\n');
  }, 1000);
}

// ---------------------------------------------------------------- connection quality warning
// Shown after ~3 bad seconds in a row, hidden again after ~8 good ones (so it doesn't flicker).
function qualityCheck(sess, q) {
  if (!setting('netWarn')) { $('netWarn').classList.add('hidden'); return; }
  const froze = q.freezes > (sess.qFreezes ?? q.freezes);
  sess.qFreezes = q.freezes;
  let reason = '', tip = '';
  if (q.rtt != null && q.rtt > 200) { reason = `Slow connection · ${Math.round(q.rtt)} ms ping`; tip = 'The internet between the two PCs is slow, so everything reacts later. Wi-Fi far from the router or a busy network are the usual causes.'; }
  else if (q.limit === 'bandwidth') { reason = 'Slow connection · picture quality lowered'; tip = 'The other PC can\'t upload the picture fast enough, so NovaDesk lowers quality to keep up. Closing big downloads or streams there helps.'; }
  else if (froze) { reason = 'Connection hiccup · picture froze'; tip = 'Some of the picture got lost on the way. It catches up on its own.'; }
  else if (q.limit === 'cpu') { reason = 'Other PC is busy · picture slowed down'; tip = 'The other PC\'s processor is maxed out, so it makes fewer frames. Closing heavy programs there helps.'; }
  sess.qBad = reason ? (sess.qBad || 0) + 1 : 0;
  sess.qGood = reason ? 0 : (sess.qGood || 0) + 1;
  if (reason) sess.qReason = { reason, tip };
  if (!sess.qShown && sess.qBad >= 3) {
    sess.qShown = true;
    if (!sess.qToasted) { sess.qToasted = true; toast(sess.qReason.reason + '. Things may lag a bit.', 'bad'); }
  } else if (sess.qShown && sess.qGood >= 8) sess.qShown = false;
  const el = $('netWarn');
  el.classList.toggle('hidden', !sess.qShown);
  if (sess.qShown) { $('netWarnText').textContent = sess.qReason.reason; el.title = sess.qReason.tip; }
}

// ---------------------------------------------------------------- teardown
function endSession(message, notifyPeer = true) {
  if (!S) return;
  const s = S;
  clearInterval(s.iceRetry); clearTimeout(s.recapTimer); clearTimeout(s.dropTimer);
  $('netWarn').classList.add('hidden');
  if (s.role === 'viewer') {
    releaseRemote();
    if (s.connected) {
      const thumb = setting('saveThumbs') ? snapshot(400) : null;
      upsertSession(s.peer, { name: s.peerName, last: Date.now(), ...(thumb ? { thumb } : {}) });
    }
  }
  let report = null;
  try { if (s.role === 'viewer' && s.connected && s.report) report = reportText(s, Date.now()); } catch (e) { console.warn('report', e); }
  S = null;
  dockEnd(s);
  callEnd(s);
  window.nova.sessionActive(false);
  const began = s.role === 'viewer' ? s.startedAt : s.started;
  if (began) {
    logHistory({ dir: s.role === 'viewer' ? 'out' : 'in', id: String(s.peer || '').split('#')[0], name: s.peerName || '', start: began, end: Date.now(),
      ...(report ? { report } : {}),
      ...(s.report?.fixes?.length ? { fixes: s.report.fixes.length } : {}),
      ...(s.role === 'host' && s.activity?.length ? { activity: s.activity.slice(0, 80).map((a) => ({ t: a.t, text: a.text })) } : {}) });
  }
  if (notifyPeer && s.peer) signal(s.peer, { kind: 'bye' });
  clearTimeout(s.timer); clearTimeout(s.dropTimer);
  clearInterval(s.statsTimer); clearInterval(s.clipTimer); clearInterval(s.clock); clearInterval(s.askTick); clearTimeout(s.moveTimer);
  clearInterval(s.fileClipTimer);
  if (s.rx?.batch) window.nova.files.abortBatch(s.rx.batch);
  for (const w of s.pasteWaiters?.values() || []) w(false);
  hideXfer(true);
  $('dropZone').classList.add('hidden');
  try { s.pc?.close(); } catch {}
  s.fastVideo?.stop();
  s.fastRx?.stop();
  (s.tracks || s.stream?.getTracks() || []).forEach((t) => t.stop());
  s.videoTrack?.stop();
  if (s.role === 'host') {
    window.nova.releaseAll(); window.nova.sessionEnded(); window.nova.watchCursor(false);
    // The other side asked us to auto-delete what it sent in the last N seconds, even on an accidental drop.
    if (s.autoWipe > 0) window.nova.files.wipe(s.autoWipe).then((r) => { if (r.deleted) console.log('[files] auto-wiped', r.deleted, 'received item(s)'); });
  }
  window.nova.files.clearLog();
  if (TAB && s.role === 'viewer' && s.expectRestart) { waitForRestart(s.peer, s.peerName); return; }
  if (TAB) { window.nova.closeTab(null, message || ''); return; }
  $('video').srcObject = null;
  $('askDlg').classList.add('hidden');
  $('pausedBanner').classList.add('hidden');
  $('hostPaused').classList.add('hidden');
  $('hostStats').textContent = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  resetChat();
  hideSessionTab();
  showView(null);
  if (message) toast(message, /ended|declined/.test(message) ? '' : 'bad');
}

// ---------------------------------------------------------------- views
function showView(name) {
  $('viewer').classList.toggle('hidden', name !== 'viewer');
  $('hosting').classList.toggle('hidden', name !== 'hosting');
  $('addrForm').classList.toggle('hidden', !!name);
}
function showSessionTab(text) { $('sessionTabText').textContent = text; $('sessionTab').classList.remove('hidden'); }
function hideSessionTab() { $('sessionTab').classList.add('hidden'); }
// Entrance: the page fades in and its cards and rows rise one after another (style.css: .page.enter).
// The class is dropped afterwards so a re-render (a PC coming online) doesn't replay it.
const reducedMotion = () => document.body.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
function playEnter(el) {
  el.classList.remove('enter');
  void el.offsetWidth;
  el.classList.add('enter');
  clearTimeout(el.enterT);
  el.enterT = setTimeout(() => el.classList.remove('enter'), 900);
}
// Numbers that change count up to the new value instead of jumping.
function countUp(el, from, to, fmt, ms = 650) {
  if (reducedMotion() || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// A count that changed gets a small bump, so a new number catches the eye.
function bump(el) {
  if (!el || reducedMotion()) return;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}
function showPage(name) {
  for (const p of ['home', 'favorites', 'history', 'transfers', 'settings']) {
    const el = $('page-' + p);
    const was = el.classList.contains('hidden');
    el.classList.toggle('hidden', p !== name);
    if (p === name && was) playEnter(el);
  }
  if (name === 'home') renderHome();
  if (name === 'history') renderHistory();
  if (name === 'transfers') renderTransfers();
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  if (name === 'settings') fillSettings();
  if (name !== 'settings') renderSessions();
}


// ---------------------------------------------------------------- command bar (Ctrl+K)
// One box to reach everything: saved PCs, pages and actions. Type to filter; arrows and Enter run.
let cmdItems = [], cmdSel = 0;
function cmdCommands(q) {
  const L = [];
  const id = cleanId(q);
  if (/^[\d\s]+$/.test(q) && id.length === 9) L.push({ g: 'Connect', ic: 'arrow', t: `Connect to ${fmtId(id)}`, run: () => connectTo(id) });
  const pcs = sortPCs(sessions(), 'online');
  for (const s of q ? pcs : pcs.slice(0, 6)) {
    L.push({ g: 'Your PCs', ic: 'monitor', pc: true, t: s.alias || s.name || fmtId(s.id), sub: fmtId(s.id), on: presence[s.id],
      k: [s.id, s.name, s.alias, s.notes, ...tagsOf(s)].join(' '), run: () => connectTo(s.id) });
  }
  for (const [p, ic, t] of [['home', 'home', 'Home'], ['favorites', 'star', 'Favorites'], ['history', 'clock', 'History'], ['transfers', 'files', 'Transfers'], ['settings', 'settings', 'Settings']]) {
    L.push({ g: 'Go to', ic, t, run: () => showPage(p) });
  }
  const light = document.documentElement.dataset.theme === 'light';
  L.push(
    { g: 'Actions', ic: 'copy', t: 'Copy my ID', run: () => $('copyId').click() },
    { g: 'Actions', ic: 'mail', t: 'Copy invite', run: copyInvite },
    { g: 'Actions', ic: 'palette', t: light ? 'Switch to dark theme' : 'Switch to light theme', run: flipTheme },
    { g: 'Actions', ic: 'save', t: 'Back up your PCs and settings', run: backupData },
    { g: 'Actions', ic: 'history', t: 'Restore from a backup', run: restoreData },
    { g: 'Actions', ic: 'sheet', t: 'Export history as a spreadsheet', run: exportHistory },
    { g: 'Actions', ic: 'command', t: 'Keyboard shortcuts', run: openKeys },
    { g: 'Actions', ic: 'refresh', t: 'Check for updates', run: () => { showPage('settings'); $('checkUpdates').click(); } },
    { g: 'Actions', ic: 'discord', t: 'Join our Discord', run: () => window.nova.openLink('discord') },
  );
  return L;
}
function renderCmd() {
  const q = $('cmdkInput').value.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  cmdItems = cmdCommands(q).filter((c) => {
    if (!words.length || c.g === 'Connect') return true;
    const hay = `${c.t} ${T(c.t)} ${c.sub || ''} ${c.k || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  cmdSel = Math.min(cmdSel, Math.max(0, cmdItems.length - 1));
  const out = [];
  let g = '';
  cmdItems.forEach((c, i) => {
    if (c.g !== g) { g = c.g; const h = document.createElement('div'); h.className = 'cmdk-group'; h.textContent = g; out.push(h); }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cmdk-item' + (i === cmdSel ? ' sel' : '');
    b.dataset.i = i;
    b.innerHTML = `${icon(c.ic)}<span class="cmdk-t${c.pc ? ' no-tr' : ''}">${esc(c.t)}</span>${c.sub ? `<span class="cmdk-sub no-tr">${esc(c.sub)}</span>` : ''}${c.on != null ? `<span class="presence ${c.on ? 'on' : ''}"></span>` : ''}`;
    out.push(b);
  });
  if (!cmdItems.length) {
    const e = document.createElement('div');
    e.className = 'cmdk-empty';
    e.textContent = 'Nothing found. Type a 9-digit ID to connect.';
    out.push(e);
  }
  $('cmdkList').replaceChildren(...out);
}
function moveCmd(to) {
  if (!cmdItems.length) return;
  cmdSel = (to + cmdItems.length) % cmdItems.length;
  $('cmdkList').querySelectorAll('.cmdk-item').forEach((b) => b.classList.toggle('sel', +b.dataset.i === cmdSel));
  $('cmdkList').querySelector('.cmdk-item.sel')?.scrollIntoView({ block: 'nearest' });
}
function runCmd(i) { const c = cmdItems[i]; if (!c) return; closeCmd(); c.run(); }
// Closing the command bar or the shortcuts sheet gives focus back to what had it before, so the
// hidden input does not keep swallowing keys ("?" after Esc did nothing).
let popBack = null;
function giveFocusBack() {
  const el = popBack;
  popBack = null;
  if (el && el.isConnected && el !== document.body && el.offsetParent !== null) el.focus();
  else document.activeElement?.blur?.();
}
function openCmd() {
  if (TAB || S?.connected) return;
  if ($('cmdk').classList.contains('hidden') && !popBack) popBack = document.activeElement;
  $('cmdkInput').value = '';
  cmdSel = 0;
  renderCmd();
  $('cmdk').classList.remove('hidden');
  $('cmdkInput').focus();
}
function closeCmd() {
  if ($('cmdk').classList.contains('hidden')) return;
  $('cmdk').classList.add('hidden');
  if ($('cmdk').contains(document.activeElement)) giveFocusBack();
}
function initCmd() {
  $('cmdBtn').onclick = openCmd;
  $('cmdkInput').addEventListener('input', () => { cmdSel = 0; renderCmd(); });
  $('cmdkInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveCmd(cmdSel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveCmd(cmdSel - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); runCmd(cmdSel); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
  });
  $('cmdkList').addEventListener('click', (e) => { const b = e.target.closest('.cmdk-item'); if (b) runCmd(+b.dataset.i); });
  $('cmdkList').addEventListener('mousemove', (e) => { const b = e.target.closest('.cmdk-item'); if (b && +b.dataset.i !== cmdSel) moveCmd(+b.dataset.i); });
  $('cmdk').addEventListener('mousedown', (e) => { if (e.target === $('cmdk')) closeCmd(); });
  $('keysClose').onclick = closeKeys;
  $('keysDlg').addEventListener('mousedown', (e) => { if (e.target === $('keysDlg')) closeKeys(); });
}
function openKeys() {
  if ($('keysDlg').classList.contains('hidden') && !popBack) popBack = document.activeElement;
  $('keysDlg').classList.remove('hidden');
  $('keysClose').focus();
}
function closeKeys() {
  if ($('keysDlg').classList.contains('hidden')) return;
  $('keysDlg').classList.add('hidden');
  if ($('keysDlg').contains(document.activeElement)) giveFocusBack();
}
function flipTheme() {
  store.set('theme', document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  applyLook();
  fillSettingFields();
}

// ---------------------------------------------------------------- backup, restore, history export
// The address book and settings in one file, to move to a new PC or keep safe.
// No screenshots and no passwords go in it.
const BACKUP_PC_KEYS = ['id', 'alias', 'name', 'fav', 'tags', 'notes', 'specs', 'last'];
async function backupData() {
  const pcs = sessions().map((s) => Object.fromEntries(BACKUP_PC_KEYS.filter((k) => s[k] != null && s[k] !== '').map((k) => [k, s[k]])));
  const settings = {};
  for (const k of [...Object.keys(SETTING_DEFAULTS), 'homeSort']) { const v = store.get(k, undefined); if (v !== undefined) settings[k] = v; }
  const data = { app: 'NovaDesk', kind: 'backup', v: 1, made: new Date().toISOString(), version: APP_VERSION, pcs, settings };
  const r = await window.nova.saveData('NovaDesk backup ' + new Date().toISOString().slice(0, 10), JSON.stringify(data, null, 2), 'json');
  if (r?.ok) toast(`Saved ${pcs.length} PCs and your settings`, 'ok');
}
async function restoreData() {
  const r = await window.nova.openData();
  if (!r?.ok) { if (r?.error) toast('Could not read that file', 'bad'); return; }
  let d;
  try { d = JSON.parse(r.text); } catch { d = null; }
  if (d?.app !== 'NovaDesk' || d.kind !== 'backup' || !Array.isArray(d.pcs)) return toast('That is not a NovaDesk backup', 'bad');
  const list = sessions();
  let added = 0;
  for (const x of d.pcs.slice(0, 200)) {
    if (!x || typeof x.id !== 'string' || !/^[\w#-]{1,40}$/.test(x.id)) continue;
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const inc = { alias: str(x.alias, 40), name: str(x.name, 80), notes: str(x.notes, 4000), specs: str(x.specs, 200), tags: parseTags(Array.isArray(x.tags) ? x.tags.join(',') : ''), fav: x.fav === true, last: Number(x.last) || 0 };
    const cur = list.find((s) => s.id === x.id);
    if (!cur) { list.push({ id: x.id, ...Object.fromEntries(Object.entries(inc).filter(([, v]) => v !== '' && v !== false)) }); added++; continue; }
    // a PC that is already here keeps what it has; the backup only fills the gaps
    for (const k of ['alias', 'name', 'notes', 'specs']) if (!cur[k] && inc[k]) cur[k] = inc[k];
    cur.tags = parseTags([...tagsOf(cur), ...inc.tags].join(','));
    cur.fav = cur.fav || inc.fav;
    cur.last = Math.max(cur.last || 0, inc.last);
  }
  list.sort((a, b) => (b.last || 0) - (a.last || 0));
  saveSessions(list);
  let nSet = 0;
  for (const [k, v] of Object.entries(d.settings || {})) {
    const def = k === 'homeSort' ? 'recent' : SETTING_DEFAULTS[k];
    if (def !== undefined && typeof v === typeof def) { store.set(k, v); nSet++; }
  }
  if (nSet) { applyLook(); fillSettingFields(); renderSessions(true); }
  toast(added ? `Restored: ${added} PCs added` : 'Restored: your PCs were already here', 'ok');
}
// History as a spreadsheet (CSV that Excel opens). Excel in countries that write 1,5 expects ";".
async function exportHistory() {
  const list = store.get('history', []);
  if (!list.length) return toast('No sessions to export yet');
  const sep = (1.5).toLocaleString(document.documentElement.lang || undefined).includes(',') ? ';' : ',';
  const cell = (v) => { const x = String(v ?? ''); return /[",;\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const alias = new Map(sessions().filter((x) => x.alias).map((x) => [x.id, x.alias]));
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const rows = [[T('Date'), T('Direction'), T('Name'), 'ID', T('Minutes'), T('Fixes run')]];
  for (const h of list) {
    rows.push([stamp(h.start), h.dir === 'out' ? T('Outgoing') : T('Incoming'), alias.get(h.id) || h.name || '', fmtId(h.id),
      Math.max(0, Math.round(((h.end || h.start) - h.start) / 60000)), h.fixes ?? '']);
  }
  const r = await window.nova.saveData('NovaDesk history ' + new Date().toISOString().slice(0, 10), rows.map((x) => x.map(cell).join(sep)).join('\r\n'), 'csv');
  if (r?.ok) toast(`Exported ${list.length} sessions`, 'ok');
}

// ---------------------------------------------------------------- settings
// Fields with data-set="key" save the moment they change (no Save button needed).
function readSettingField(el) {
  if (el.type === 'checkbox') return el.checked;
  const d = SETTING_DEFAULTS[el.dataset.set];
  return typeof d === 'number' ? Number(el.value) : el.value;
}
function fillSettingFields() {
  document.querySelectorAll('[data-set]').forEach((el) => {
    const v = setting(el.dataset.set);
    if (el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
  });
}
// Buttons that need a second click within 3 s (for things that can't be undone).
function twoStep(btn, armedText, run) {
  const label = btn.textContent;
  btn.onclick = () => {
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); btn.textContent = armedText;
      btn.armT = setTimeout(() => { btn.classList.remove('armed'); btn.textContent = label; }, 3000);
      return;
    }
    clearTimeout(btn.armT); btn.classList.remove('armed'); btn.textContent = label;
    run();
  };
}
function bindSettings() {
  document.querySelectorAll('[data-set]').forEach((el) => el.addEventListener('change', () => {
    const k = el.dataset.set;
    store.set(k, readSettingField(el));
    applyLook();
    if (k === 'showThumbs') renderSessions(true);
    if (k === 'keepHistory') { pruneHistory(); renderHistory(); renderTransfers(); refreshBadges(); }
    if (k === 'saveThumbs' && !el.checked) saveSessions(sessions().map(({ thumb, ...s }) => s));
  }));
  twoStep($('setResetAll'), 'Click again to reset', () => {
    for (const k of Object.keys(SETTING_DEFAULTS)) { try { localStorage.removeItem(k); } catch {} }
    applyLook(); fillSettingFields(); renderSessions(true);
    toast('Settings reset to default', 'ok');
  });
  twoStep($('setClearData'), 'Click again to clear', () => {
    store.set('history', []); store.set('transfers', []);
    saveSessions(sessions().filter((s) => s.fav).map(({ thumb, ...s }) => s));
    renderHistory(); renderTransfers(); refreshBadges();
    toast('History cleared', 'ok');
  });
}
async function fillSettings() {
  fillSettingFields();
  renderAccount();
  $('setAlias').value = cfg.alias || '';
  $('setEngine').value = store.get('engine', 'fast');
  $('setKbd').value = store.get('kbdMode', 'layout');
  const L = window.i18n;
  if (L && !$('setLang').options.length) {
    $('setLang').replaceChildren(
      Object.assign(document.createElement('option'), { value: 'auto', textContent: L.t('Automatic (Windows language)') }),
      ...L.LANGS.map((c) => Object.assign(document.createElement('option'), { value: c, textContent: L.NAMES[c] })));
  }
  if (L) $('setLang').value = L.saved;
  $('setAutoWipe').checked = store.get('autoWipe', true);
  $('setAutoWipeMin').value = String(store.get('autoWipeSec', 120));
  $('setServer').value = cfg.serverUrl;
  $('setIce').value = JSON.stringify(cfg.iceServers, null, 2);
  $('settingsMsg').textContent = '';
  const displays = await window.nova.listDisplays();
  $('setMonitor').replaceChildren(...displays.map((d) => Object.assign(document.createElement('option'), { value: d.id, textContent: d.label })));
  const mon = store.get('monitor', null);
  if (mon) $('setMonitor').value = mon;
}
async function saveSettings() {
  let ice;
  try { ice = JSON.parse($('setIce').value); if (!Array.isArray(ice)) throw 0; }
  catch { return ($('settingsMsg').textContent = 'STUN/TURN list must be a JSON array.'); }
  const url = $('setServer').value.trim();
  if (!/^wss?:\/\/.+/.test(url)) return ($('settingsMsg').textContent = 'ID server must start with ws:// or wss://');
  const serverChanged = url !== cfg.serverUrl;
  cfg = await window.nova.setConfig({
    alias: $('setAlias').value.trim().slice(0, 40), serverUrl: url, iceServers: ice,
    permanentPassword: null, // passwords are gone: Accept is the only way in
  });
  store.set('engine', $('setEngine').value === 'classic' ? 'classic' : 'fast');
  store.set('kbdMode', $('setKbd').value === 'physical' ? 'physical' : 'layout');
  store.set('autoWipe', $('setAutoWipe').checked);
  store.set('autoWipeSec', Number($('setAutoWipeMin').value) || 120);
  const mon = Number($('setMonitor').value);
  if (mon) { await window.nova.selectDisplay(mon); store.set('monitor', mon); }
  renderDesk();
  $('settingsMsg').textContent = '';
  const lang = $('setLang').value;
  const langChanged = !!window.i18n && lang !== window.i18n.saved;
  if (langChanged) { try { if (lang === 'auto') localStorage.removeItem('lang'); else localStorage.setItem('lang', lang); } catch {} }
  if (langChanged && !S && !openTabs) return location.reload();
  toast(langChanged ? 'Language changes after the session ends.' : 'Settings saved', 'ok');
  if (langChanged) relocalizeLater();
  if (serverChanged) { wsRetry = 0; connectServer(); }
}
let relocalizing = false;
function relocalizeLater() {
  if (relocalizing) return;
  relocalizing = true;
  const t = setInterval(() => { if (!S && !openTabs) { clearInterval(t); location.reload(); } }, 2000);
}
function renderDesk() {
  $('deskName').textContent = cfg.alias || '';
}

// ---------------------------------------------------------------- updates
function renderUpdate(st) {
  const box = $('updateBox');
  box.className = 'update';
  let text = '';
  switch (st?.state) {
    case 'checking': text = 'Checking for updates…'; break;
    case 'latest': text = '✓ Up to date'; break;
    case 'downloading':
      box.innerHTML = `Downloading ${esc(st.version || 'update')}… ${st.percent || 0}%<div class="progress"><div></div></div>`;
      box.querySelector('.progress div').style.width = (st.percent || 0) + '%'; // set in JS: the page's security rules block inline styles
      $('aboutUpdate').textContent = `Downloading version ${st.version || ''}`;
      return;
    case 'ready':
      box.className = 'update ready';
      box.innerHTML = `<b>Update ready</b><div class="muted tiny">Version ${esc(st.version)} is downloaded.</div><button class="btn primary sm" id="installBtn">${icon('download')} Restart to update</button>`;
      $('installBtn').onclick = () => window.nova.installUpdate();
      $('aboutUpdate').textContent = `Version ${st.version} is ready. Restart to install.`;
      return;
    case 'portable': text = 'Portable version: no auto-update'; break;
    case 'store': text = 'Updates through the Microsoft Store'; break;
    case 'dev': text = 'Dev build: updates off'; break;
    case 'error': text = 'Update check failed'; break;
    default: text = '';
  }
  box.textContent = text;
  $('aboutUpdate').textContent = st?.state === 'error' ? 'Update check failed: ' + (st.error || '') : text;
}

// Actual size: show the remote screen pixel-for-pixel (sharpest text); scroll if it's bigger than the window.
function applyActualSize() {
  const on = store.get('actualSize', false);
  const el = screenEl();
  const [w, h] = screenSize(el);
  $('stage').classList.toggle('actual', on);
  $('tbActual').classList.toggle('on', on);
  for (const x of [$('video'), $('vcanvas')]) { x.style.width = ''; x.style.height = ''; }
  if (on && w) { el.style.width = w / devicePixelRatio + 'px'; el.style.height = h / devicePixelRatio + 'px'; }
}

function toggleFullscreen() {
  if (TAB) {
    const on = !document.body.classList.contains('fullscreen');
    document.body.classList.toggle('fullscreen', on);
    window.nova.tabFullscreen(on);
    return;
  }
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}

// ---------------------------------------------------------------- init
async function init() {
  applyLook();
  window.addEventListener('storage', (e) => { if (e.key in SETTING_DEFAULTS) applyLook(); });
  paintIcons();
  cfg = await window.nova.getConfig();
  const version = await window.nova.version();
  APP_VERSION = version;
  $('version').textContent = 'NovaDesk ' + version;
  $('aboutVersion').textContent = 'NovaDesk ' + version;
  $('inputNote').classList.toggle('hidden', await window.nova.inputSupported());
  renderUpdate(await window.nova.updateState());
  window.nova.onUpdate(renderUpdate);
  const mon = store.get('monitor', null);
  if (mon && !TAB) window.nova.selectDisplay(mon);
  if (TAB) {
    document.body.classList.add('tab-mode');
    // Show "Connecting…" right away, before the page has even reached the ID server
    const showConnecting = (peer) => {
      $('tbName').textContent = 'Remote desk';
      $('tbId').textContent = fmtId(peer);
      $('stats').textContent = 'connecting';
      $('pwBox').classList.add('hidden');
      $('connectingBox').classList.remove('hidden');
      $('viewerOverlay').classList.remove('hidden');
      setViewerMsg('Connecting to ' + fmtId(peer) + '…');
      showView('viewer');
    };
    if (TAB_PEER) showConnecting(TAB_PEER);
    window.nova.onTabAssign((peer) => {
      TAB_PEER = String(peer);
      showConnecting(TAB_PEER);
      if (myId && !S && !tabStarted) { tabStarted = true; connectTo(TAB_PEER); }
    });
    window.nova.onTabFullscreen((on) => document.body.classList.toggle('fullscreen', on));
    window.nova.onTabEnd(() => { if (S) endSession(); else window.nova.closeTab(null, ''); });
  } else {
    window.nova.onTabs(renderTabs);
    window.nova.onToast((m) => m && toast(m, /ended|declined/.test(m) ? '' : 'bad'));
    window.addEventListener('storage', (e) => {
      if (e.key === 'sessions') renderSessions();
      if (e.key === 'history') { renderHistory(); refreshBadges(); }
      if (e.key === 'transfers') { renderTransfers(); refreshBadges(); }
    });
    pruneHistory();
    bindSettings();
    $('histClear').onclick = () => { store.set('history', []); renderHistory(); refreshBadges(); };
    $('xferClear').onclick = () => { store.set('transfers', []); renderTransfers(); refreshBadges(); };
    refreshBadges();
    setInterval(queryPresence, 10000);
    window.nova.onCursor((v) => { if (S?.role === 'host') sendCtl({ t: 'cursor', v }); });
  }
  if (cfg.id) $('myId').textContent = fmtId(cfg.id);
  renderDesk();
  if (!TAB) playEnter($('page-home'));
  renderSessions();
  setInterval(() => { if (!$('page-home').classList.contains('hidden')) { refreshAgo(); renderHome(); } else if (!$('page-favorites').classList.contains('hidden')) refreshAgo(); }, 60000);
  $('homeInvite').onclick = copyInvite;
  $('feedAll').onclick = () => showPage('history');

  // sidebar
  $('copyId').onclick = () => { if (myId) { navigator.clipboard.writeText(myId); toast('ID copied', 'ok'); } };
  document.querySelectorAll('.nav-item').forEach((b) => (b.onclick = () => showPage(b.dataset.page)));

  // address bar
  const addrState = () => $('addrForm').classList.toggle('ready', cleanId($('addr').value).length === 9);
  $('addr').addEventListener('input', (e) => { e.target.value = fmtId(cleanId(e.target.value).slice(0, 9)); addrState(); });
  // Pasting a full ID connects straight away
  $('addr').addEventListener('paste', () => setTimeout(() => { addrState(); if (cleanId($('addr').value).length === 9 && !S) connectTo($('addr').value); }, 0));
  $('addrForm').addEventListener('submit', (e) => { e.preventDefault(); connectTo($('addr').value); });

  // password prompt
  $('pwBox').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!S || S.role !== 'viewer') return;
    const pw = $('pwInput').value;
    if (!pw) return ($('pwError').textContent = 'Type the password, or click Request access.');
    S.password = pw;
    S.remember = $('pwRemember').checked;
    if (!S.remember) passwords.set(S.peer, null);
    sendAuth(pw);
  });
  $('pwAsk').onclick = () => { if (S?.role === 'viewer') { S.password = null; sendAuth(null); } };
  $('pwCancel').onclick = () => { if (S?.role === 'viewer') { const id = S.peer; endSession(null, false); connectTo(id); } };
  $('cancelBtn').onclick = () => endSession();

  // viewer toolbar
  $('tbEnd').onclick = () => {
    if (setting('confirmEnd') && !$('tbEnd').classList.contains('armed')) {
      $('tbEnd').classList.add('armed');
      toast('Click again to disconnect');
      clearTimeout(S?.endArm);
      if (S) S.endArm = setTimeout(() => $('tbEnd').classList.remove('armed'), 3000);
      return;
    }
    $('tbEnd').classList.remove('armed');
    endSession();
  };
  $('quality').onchange = (e) => { sendCtl({ t: 'quality', v: e.target.value }); $('stage').focus(); };
  $('tbTask').onclick = () => { closeMenus(); tapCombo(['ControlLeft', 'ShiftLeft', 'Escape']); };
  $('tbWin').onclick = () => { closeMenus(); tapCombo(['MetaLeft']); };
  $('tbLock').onclick = () => { closeMenus(); if (S?.role === 'viewer') sendCtl({ t: 'tool', what: 'lock' }); };
  $('tbMore').onclick = (e) => { e.stopPropagation(); const show = $('moreMenu').classList.contains('hidden'); closeMenus(); $('moreMenu').classList.toggle('hidden', !show); $('tbMore').classList.toggle('on', show); };
  $('moreMenu').addEventListener('click', (e) => { if (e.target.closest('.menu-item')) closeMenus(); });
  document.addEventListener('click', (e) => { if (!$('moreMenu').classList.contains('hidden') && !e.target.closest('#moreMenu, #tbMore')) closeMenus(); });
  $('tbFull').onclick = toggleFullscreen;
  // Actual size: show the remote screen pixel-for-pixel (sharpest text); scroll if it's bigger than the window.
  $('tbActual').onclick = () => { store.set('actualSize', !store.get('actualSize', false)); applyActualSize(); $('stage').focus(); };
  $('video').addEventListener('resize', applyActualSize);
  $('video').addEventListener('loadedmetadata', applyActualSize);
  $('tbMute').onclick = toggleSound;
  $('tbShot').onclick = () => {
    const jpg = setting('shotFormat') === 'jpg';
    const url = snapshot(0, jpg ? 'image/jpeg' : 'image/png', 0.92);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `NovaDesk-${S?.peer || 'screen'}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${jpg ? 'jpg' : 'png'}`;
    a.click();
    toast('Screenshot saved to Downloads', 'ok');
  };
  document.addEventListener('fullscreenchange', () => document.body.classList.toggle('fullscreen', !!document.fullscreenElement));
  document.addEventListener('mousemove', (e) => $('toolbar').classList.toggle('peek', document.body.classList.contains('fullscreen') && e.clientY < 8));

  // host controls
  $('hostEnd').onclick = () => endSession();
  window.nova.onPaused((on) => {
    if (S?.role !== 'host') return;
    $('hostPaused').classList.toggle('hidden', !on);
    sendCtl({ t: 'paused', v: on });
  });
  $('acceptBtn').onclick = () => answerAsk(true);
  $('denyBtn').onclick = () => answerAsk(false);

  // rename
  $('renameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (renaming) editSession(renaming, { alias: $('renameInput').value.trim().slice(0, 40), tags: parseTags($('tagsInput').value) });
    $('renameDlg').classList.add('hidden');
  });
  $('renameCancel').onclick = () => $('renameDlg').classList.add('hidden');
  $('tagsInput').addEventListener('input', renderTagPick);
  $('tagPick').addEventListener('click', (e) => {
    const t = e.target.closest('[data-add]')?.dataset.add;
    if (!t) return;
    $('tagsInput').value = [...parseTags($('tagsInput').value), t].join(', ');
    renderTagPick();
    $('tagsInput').focus();
  });
  $('recentChips').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) setHomeTag(b.dataset.f); });
  $('recentSort').addEventListener('click', (e) => { const b = e.target.closest('[data-sort]'); if (b) { store.set('homeSort', b.dataset.sort); renderSessions(true); } });

  // settings
  $('settingsSave').onclick = saveSettings;
  $('helpLink').onclick = () => window.nova.openLink('discord');
  document.querySelectorAll('.partner[data-link]').forEach((b) => { b.onclick = () => window.nova.openLink(b.dataset.link); });
  $('reportBug').onclick = async () => {
    const d = await window.nova.diagnostics();
    const text = ['**NovaDesk bug report**', 'What happened: ', 'What I expected: ', '',
      '```', ...Object.entries(d).map(([k, v]) => `${k}: ${v}`), '```'].join('\n');
    navigator.clipboard.writeText(text);
    toast('App details copied. Paste them in our Discord.', 'ok');
    window.nova.openLink('discord');
  };
  $('checkUpdates').onclick = async () => renderUpdate(await window.nova.checkUpdates());

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('renameDlg').classList.contains('hidden')) $('renameDlg').classList.add('hidden');
    if (TAB || S?.connected) return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    // Ctrl+K: command bar. Ctrl+L: the ID bar. "/": search your PCs. "?": shortcuts. Ctrl+1..5: pages
    if (e.key === 'Escape' && !$('cmdk').classList.contains('hidden')) { closeCmd(); return; }
    if (e.key === 'Escape' && !$('keysDlg').classList.contains('hidden')) { closeKeys(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('cmdk').classList.contains('hidden')) openCmd(); else closeCmd(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') { e.preventDefault(); closeCmd(); $('addr').focus(); $('addr').select(); }
    else if (e.key === '?' && !typing) { e.preventDefault(); openKeys(); }
    else if (e.key === '/' && !typing && !$('recentSearchBox').classList.contains('hidden')) { e.preventDefault(); showPage('home'); $('recentSearch').focus(); }
    else if ((e.ctrlKey || e.metaKey) && /^[1-5]$/.test(e.key)) { e.preventDefault(); showPage(['home', 'favorites', 'history', 'transfers', 'settings'][+e.key - 1]); }
    else if (e.key === 'Escape' && document.activeElement === $('recentSearch')) { $('recentSearch').value = ''; renderSessions(); $('recentSearch').blur(); }
  });
  $('recentSearch').addEventListener('input', () => renderSessions());
  $('recentSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = $('recentGrid').querySelector('.card');
    if (first) first.click();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !TAB) queryPresence(); });

  initCmd();
  initSessionExtras();
  $('backupBtn').onclick = backupData;
  $('restoreBtn').onclick = restoreData;
  $('histCsvBtn').onclick = exportHistory;
  $('histExport').onclick = exportHistory;
  initDock();
  initCall();
  initChat();
  initTools();
  initAccount();
  initViewerInput();
  initDropAndPick();
  connectServer();
}

init();
