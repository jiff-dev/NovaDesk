'use strict';
// NovaDesk 1.0 help-desk tools during a session.
// Viewer (the technician): a panel beside the remote screen with four tabs
//   PC     health checks, specs, live CPU and memory, running apps (end task), startup apps, notes
//   Fixes  one-click Windows fixes with live output (fixes.js on the other PC)
//   Files  the other PC's folders: download, upload, new folder, rename, delete, open
//   Chat   messages and quick replies
// Host (the PC being helped): answers over the session's 'ctl' channel and lists every action in
// "What they're doing", so the person being helped always sees what happens on their PC.
// Protocol: viewer {t:'q', id, op, ...} -> host {t:'re', id, ok, ...} (long lists come in parts
// with more:true); the host pushes {t:'live'} while the PC tab is open and {t:'fix-ev'} while a
// fix runs. Peers older than 1.0 don't list these caps: the panel says to update them instead.

// fix2: knows the fixes marked since: 2 · tweaks: the Tweaks tab · diag: network, apps, events, devices, security checks
const HELP_CAPS = ['sys', 'fs', 'voice', 'draw', 'fix2', 'tweaks', 'diag', 'iceR', 'fastfb'];
const peerHas = (cap) => !!S?.peerCaps?.includes(cap);
const T = (s) => (window.i18n?.t ? window.i18n.t(s) : s);
const gb = (n) => {
  if (!n) return '';
  const g = n / 1073741824;
  return (g >= 100 ? Math.round(g) : g >= 10 ? Math.round(g) : g.toFixed(1)) + ' GB';
};
const clock = (t) => new Date(t).toLocaleTimeString(document.documentElement.lang || undefined, { hour: 'numeric', minute: '2-digit' }); // same style as chat times

// ---------------------------------------------------------------- requests (viewer -> host)
let qSeq = 0;
function ask(op, args = {}, timeout = 30000) {
  const sess = S;
  return new Promise((resolve, reject) => {
    if (sess?.ctl?.readyState !== 'open') return reject(new Error('offline'));
    const id = 'q' + (++qSeq);
    sess.asks ||= new Map();
    const timer = setTimeout(() => { sess.asks.delete(id); reject(new Error('timeout')); }, timeout);
    sess.asks.set(id, { resolve, reject, timer, items: [] });
    sendCtl({ t: 'q', id, op, ...args });
  });
}
function onAnswer(m) {
  const a = S?.asks?.get(m.id);
  if (!a) return;
  if (Array.isArray(m.items)) a.items.push(...m.items);
  if (m.more) return;
  clearTimeout(a.timer);
  S.asks.delete(m.id);
  if (m.ok === false) a.reject(Object.assign(new Error(m.error || 'failed'), { code: m.error }));
  else a.resolve({ ...m, items: a.items });
}
function dropAsks(sess) {
  for (const a of sess?.asks?.values() || []) { clearTimeout(a.timer); a.reject(new Error('session ended')); }
  sess?.asks?.clear();
}

// ---------------------------------------------------------------- admin control (viewer)
// Windows blocks input from a normal app into admin windows (Task Manager, installers, regedit).
// The installed version has a helper for that; the portable one (or a helper that didn't start)
// needs one Yes on a Windows prompt at that PC. The person there sees it and decides.
function adminHintShown(helper) {
  const sess = S;
  const show = sess?.role === 'viewer' && sess.peerPlatform === 'win32' && helper && helper !== 'on' && helper !== 'n/a';
  $('toolsAdmin')?.classList.toggle('hidden', !show);
}
async function refreshAdminHint() {
  const sess = S;
  if (!sess || sess.role !== 'viewer') return;
  adminHintShown(sess.peerHelper);
  try {
    const r = await ask('helper', {}, 8000);
    if (S !== sess) return;
    sess.peerHelper = r.helper; sess.peerPlatform = r.platform;
    adminHintShown(r.helper);
  } catch { /* older NovaDesk there: no hint */ }
}
async function askAdminControl() {
  const sess = S;
  if (!sess || sess.role !== 'viewer' || sess.adminAsking) return;
  sess.adminAsking = true;
  const btn = $('toolsAdminBtn');
  btn.disabled = true; btn.textContent = 'Waiting for Yes…';
  toast(`Asked ${sess.peerName || 'the other PC'} for admin control. Someone there has to click Yes on the Windows prompt.`);
  try {
    const r = await ask('admin', {}, 135000);
    if (S !== sess) return;
    sess.peerHelper = r.helper;
    adminHintShown(r.helper);
    if (r.result === 'on') toast('Admin control is on. Admin windows take your clicks now.', 'ok');
    else if (r.result === 'declined') toast('They clicked No on the Windows prompt. Admin windows still won\'t take clicks.', 'bad');
    else toast('Admin control didn\'t start on that PC.', 'bad');
    if (dockTab === 'fixes') renderFixes();
  } catch (e) {
    if (S === sess) toast(e.code === 'unknown' ? 'That PC needs the latest NovaDesk for admin control.' : 'No answer from that PC.', 'bad');
  } finally {
    if (S === sess) sess.adminAsking = false;
    btn.disabled = false; btn.textContent = 'Get admin control';
  }
}

// ---------------------------------------------------------------- host: answering
const PART = 600;
async function onHostAsk(m) {
  const sess = S;
  if (sess?.role !== 'host' || typeof m.op !== 'string') return;
  const reply = (o) => { if (S === sess) sendCtl({ t: 're', id: m.id, ...o }); };
  try {
    const fn = HOST_ASK[m.op];
    if (!fn) return reply({ ok: false, error: 'unknown' });
    const r = (await fn(m, sess)) || {};
    if (Array.isArray(r.items) && r.items.length > PART) {
      const all = r.items;
      for (let i = 0; i + PART < all.length; i += PART) reply({ more: true, items: all.slice(i, i + PART) });
      r.items = all.slice(Math.floor((all.length - 1) / PART) * PART);
    }
    reply({ ok: true, ...r });
  } catch (e) {
    reply({ ok: false, error: String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '').slice(0, 160) });
  }
}

const HOST_ASK = {
  async specs(m) {
    const specs = await window.nova.sys.specs(!!m.fresh);
    return { specs, helper: await window.nova.helperStatus(), platform: window.nova.platform };
  },
  async helper() { return { helper: await window.nova.helperStatus(), platform: window.nova.platform }; },
  async admin(m, sess) {
    hostActivity('shield', 'Asked for admin control, so they can use admin windows like Task Manager. Windows shows a prompt: click Yes to allow it, or No.');
    const result = await window.nova.elevateHelper();
    if (S === sess) hostActivity('shield', result === 'on' ? 'Admin control is on until NovaDesk closes' : 'Admin control was not allowed');
    return { result, helper: await window.nova.helperStatus() };
  },
  seen() { hostActivity('pulse', 'Looked at the health and specs of this PC', 'specs'); return {}; },
  live(m, sess) {
    sess.liveUntil = Date.now() + 9000;
    startLive(sess);
    return {};
  },
  async startup() { return { items: await window.nova.sys.startup() }; },
  async 'startup-set'(m) {
    const r = await window.nova.sys.startupSet(String(m.scope), String(m.name), !!m.on);
    if (!r.ok) throw new Error(r.error || 'failed');
    hostActivity('gauge', `${m.on ? 'Turned on' : 'Turned off'} a startup app: ${String(m.name).slice(0, 80)}`);
    return {};
  },
  async kill(m) {
    const r = await window.nova.sys.endTask(String(m.name));
    if (!r.ok) throw new Error(r.error || 'failed');
    hostActivity('x', `Closed an app: ${String(m.name).slice(0, 80)}`);
    return { killed: r.killed, failed: r.failed };
  },
  async fix(m, sess) {
    const r = await window.nova.sys.fix(String(m.fix));
    if (!r.ok) throw new Error(r.error || 'failed');
    (sess.fixRuns ||= new Map()).set(r.run, String(m.fix));
    if (tweakOf(m.fix)) hostActivity('sliders', fixTitle(m.fix));
    else hostActivity('bolt', `Started a fix: ${fixTitle(m.fix)}`);
    return { run: r.run, mode: r.mode };
  },
  async net() { hostActivity('network', 'Looked at the network settings', 'diag-net'); return { v: await window.nova.sys.net() }; },
  async nettest() { hostActivity('signal', 'Tested the internet connection', 'diag-test'); return { v: await window.nova.sys.netTest() }; },
  async security() { hostActivity('shield', 'Looked at the security settings', 'diag-sec'); return { v: await window.nova.sys.security() }; },
  async problems() { hostActivity('alert', 'Looked at recent crashes and errors', 'diag-prob'); return { v: await window.nova.sys.problems() }; },
  async apps(m) { if (!m.quiet) hostActivity('package', 'Looked at the installed programs', 'diag-apps'); return { items: await window.nova.sys.apps() }; },
  async uninstall(m) {
    const r = await window.nova.sys.uninstall(String(m.app));
    if (!r.ok) throw new Error(r.error || 'failed');
    hostActivity('trash', `Started uninstalling: ${r.name}`);
    return { name: r.name };
  },
  async tweaks(m, sess) {
    const r = await window.nova.sys.tweaks();
    if (!sess.tweaksLogged) { sess.tweaksLogged = true; hostActivity('sliders', 'Is looking at the Windows settings of this PC'); }
    return { ...r, platform: window.nova.platform };
  },
  async 'fix-stop'(m) { await window.nova.sys.fixStop(String(m.run)); return {}; },
  async ls(m, sess) {
    const r = await window.nova.fs.list(String(m.path || ''));
    if (r.path && sess.lastBrowse !== r.path) {
      sess.lastBrowse = r.path;
      hostActivity('folder', `Is browsing ${folderName(r.path)}`, 'browse', r.path);
    }
    return r;
  },
  async mkdir(m) {
    const p = await window.nova.fs.mkdir(String(m.path), String(m.name));
    hostActivity('newFolder', `Created the folder ${folderName(p)} in ${folderName(m.path)}`, '', p);
    return { path: p };
  },
  async rename(m) {
    const p = await window.nova.fs.rename(String(m.path), String(m.name), String(m.to));
    hostActivity('edit', `Renamed ${String(m.name)} to ${String(m.to)}`, '', String(m.path));
    return { path: p };
  },
  async trash(m) {
    const names = Array.isArray(m.names) ? m.names.map(String) : [];
    const r = await window.nova.fs.trash(String(m.path), names);
    if (r.ok) hostActivity('trash', `Moved to the Recycle Bin: ${listNames(names)}`, '', String(m.path));
    if (!r.ok && r.failed) throw new Error('failed');
    return r;
  },
  async open(m) {
    const r = await window.nova.fs.open(String(m.path), String(m.name));
    if (!r.ok) throw new Error(r.error || 'failed');
    hostActivity('external', `Opened ${String(m.name)}`, '', String(m.path));
    return {};
  },
  async pull(m, sess) {
    const names = Array.isArray(m.names) ? m.names.map(String) : [];
    const paths = await window.nova.fs.paths(String(m.path), names);
    if (!paths.length) throw new Error('nothing');
    const items = await expandPaths(paths);
    const files = items.filter((f) => !f.dir);
    const total = files.reduce((a, f) => a + (f.size || 0), 0);
    hostActivity('download', `Copied to their PC: ${listNames(names)} (${fmtBytes(total)})`, '', String(m.path));
    // after this answer, so the other side knows the download is coming
    setTimeout(() => { if (S === sess) sendFiles('download', items, { pull: String(m.pull).slice(0, 20) }).catch((e) => console.warn('pull', e)); }, 0);
    return { count: files.length, total };
  },
};
const listNames = (names) => names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
// "C:\Users\Maria\Documents" -> "Documents" (the whole path is in the tooltip)
const folderName = (p) => { const s = String(p || '').replace(/[\\/]+$/, ''); return s.split(/[\\/]/).pop() || s || String(p || ''); };

// Host: CPU / memory / apps every 2 s while the PC tab is open on the other side.
function startLive(sess) {
  if (sess.liveTimer) return;
  if (!sess.liveLogged) { sess.liveLogged = true; hostActivity('activity', 'Is looking at the apps running on this PC'); }
  const tick = async () => {
    if (S !== sess || Date.now() > sess.liveUntil) {
      clearInterval(sess.liveTimer);
      sess.liveTimer = null;
      window.nova.sys.idle();
      return;
    }
    if (sess.liveBusy) return;
    sess.liveBusy = true;
    try {
      const lv = await window.nova.sys.live();
      if (S === sess) {
        sendCtl({ t: 'live', cpu: lv.cpu, ram: lv.ram, up: lv.uptime,
          procs: lv.procs.map((p) => ({ n: p.name, k: p.count, c: p.cpu, m: p.mem, w: p.title, p: p.protected ? 1 : 0 })) });
      }
    } catch (e) { console.warn('live', e); }
    sess.liveBusy = false;
  };
  sess.liveTimer = setInterval(tick, 2000);
  tick();
}

// Host: a fix's output goes to the other side as it comes.
function initHostFixEvents() {
  if (TAB) return;
  window.nova.sys.onFix((ev) => {
    const sess = S;
    if (sess?.role !== 'host') return;
    sendCtl({ t: 'fix-ev', run: ev.run, lines: ev.lines, progress: ev.progress, done: ev.done, code: ev.code });
    if (ev.done) {
      const id = sess.fixRuns?.get(ev.run);
      const how = ev.code === 0 ? 'finished' : ev.code === -1 ? 'stopped' : ev.code === 1223 ? 'not allowed on this PC' : 'did not finish';
      const tw = tweakOf(id);
      if (tw) { if (ev.code !== 0) hostActivity('alert', `Not changed: ${tw.d.title}`); }
      else hostActivity(ev.code === 0 ? 'check' : 'alert', `${fixTitle(id)}: ${how}`);
    }
  });
}

// ---------------------------------------------------------------- host: "What they're doing"
function hostActivity(iconName, text, merge, title) {
  const sess = S;
  if (sess?.role !== 'host') return;
  sess.activity ||= [];
  const now = Date.now();
  const last = sess.activity[0];
  // the same kind of thing again within a minute (e.g. browsing folders): update instead of adding
  if (merge && last?.merge === merge && now - last.t < 60000) Object.assign(last, { text, t: now, title });
  else sess.activity.unshift({ t: now, icon: iconName, text, merge, title });
  sess.activity.length = Math.min(sess.activity.length, 200);
  renderActivity();
}
function renderActivity() {
  const list = S?.role === 'host' ? S.activity || [] : [];
  $('hostActivityEmpty').classList.toggle('hidden', list.length > 0);
  $('hostActivity').replaceChildren(...list.slice(0, 60).map((a) => {
    const el = document.createElement('div');
    el.className = 'act';
    el.innerHTML = `<span class="act-ic">${icon(a.icon)}</span><span class="act-text"></span><span class="act-time">${clock(a.t)}</span>`;
    el.querySelector('.act-text').textContent = a.text;
    if (a.title) el.title = a.title;
    return el;
  }));
}

// ---------------------------------------------------------------- viewer: the panel
const DOCK = {
  pc: { icon: 'pulse', title: 'PC', cap: 'sys' },
  fixes: { icon: 'bolt', title: 'Fixes', cap: 'sys' },
  tweaks: { icon: 'sliders', title: 'Tweaks', cap: 'tweaks' },
  files: { icon: 'folder', title: 'Files', cap: 'fs' },
  chat: { icon: 'chat', title: 'Chat' },
};
let dockTab = null;
function openDock(tab, keep) {
  if (!DOCK[tab]) return;
  if (dockTab === tab && !keep) return closeDock();
  dockTab = tab;
  $('dock').classList.remove('hidden');
  for (const k of Object.keys(DOCK)) {
    $('dock-' + k).classList.toggle('hidden', k !== tab);
    document.querySelector(`.tb-seg [data-dock="${k}"]`)?.classList.toggle('on', k === tab);
  }
  setIcon($('dock').querySelector('.dock-title'), DOCK[tab].icon);
  $('dockTitle').textContent = DOCK[tab].title;
  const old = !!DOCK[tab].cap && !!S?.connected && !peerHas(DOCK[tab].cap);
  $('dockOld').classList.toggle('hidden', !old);
  if (old) $('dock-' + tab).classList.add('hidden');
  dockSub();
  rectCache = null;
  if (!old) {
    if (tab === 'pc') showPC();
    if (tab === 'fixes') renderFixes();
    if (tab === 'tweaks') loadTweaks(false);
    if (tab === 'files') { if (FS.path == null) fsGo(''); else renderFS(); setTimeout(() => $('fsList').focus(), 30); }
    if (tab === 'chat') {
      chatUnread = 0;
      $('chatBadge').classList.add('hidden');
      setTimeout(() => $('chatInput').focus(), 30);
    }
  }
  keepLive();
}
function closeDock() {
  dockTab = null;
  $('dock').classList.add('hidden');
  document.querySelectorAll('.tb-seg [data-dock]').forEach((b) => b.classList.remove('on'));
  rectCache = null;
  keepLive();
  $('stage').focus();
}
function dockSub() {
  const name = S?.peerName || $('tbName').textContent || '';
  const sp = S?.specs;
  const sub = { pc: sp ? [sp.host, sp.os?.name].filter(Boolean).join(' · ') : name, fixes: name, tweaks: name, files: FS.path || 'This PC', chat: name }[dockTab] || '';
  $('dockSub').textContent = sub;
}
// While the PC tab is open, ask the other PC to keep sending CPU / memory / apps.
function keepLive() {
  const sess = S;
  clearInterval(sess?.liveKeep);
  if (!sess || dockTab !== 'pc' || !peerHas('sys')) return;
  const ping = () => { if (S === sess && dockTab === 'pc') sendCtl({ t: 'q', id: 'live', op: 'live' }); };
  ping();
  sess.liveKeep = setInterval(ping, 4000);
}

// ---------------------------------------------------------------- PC tab
const PC = { sort: 'cpu', cpu: [], ram: [] };
async function loadSpecs(fresh) {
  const sess = S;
  if (!peerHas('sys') || sess.specsLoading) return sess.specsLoading;
  sess.specsLoading = ask('specs', { fresh: !!fresh }, 90000).then((r) => {
    if (S !== sess) return;
    sess.specs = r.specs || {};
    sess.peerHelper = r.helper;
    sess.peerPlatform = r.platform;
    sess.findings = findings(sess.specs, null);
    if (!sess.report.health) sess.report.health = sess.findings.map((f) => f.text);
    // remembered on the card in Recent sessions
    editSession(sess.peer, { specs: specsLine(sess.specs) });
    if (dockTab === 'pc') renderPC();
    if (dockTab === 'fixes') renderFixes();
    dockSub();
  }).catch((e) => {
    if (S === sess) sess.specsLoading = null;
    throw e;
  });
  return sess.specsLoading;
}
async function showPC() {
  const sess = S;
  if (!sess) return;
  if (!sess.specsSeen) { sess.specsSeen = true; sendCtl({ t: 'q', id: 'seen', op: 'seen' }); }
  if (!sess.specs) {
    $('pcLoading').innerHTML = `<span class="spinner"></span> Reading this PC…`;
    $('pcLoading').classList.remove('hidden');
    $('pcBody').classList.add('hidden');
    try { await loadSpecs(); } catch (e) {
      if (S === sess) $('pcLoading').innerHTML = `${icon('alert')} <span>Couldn't read that PC (${esc(e.message)}).</span>`;
      return;
    }
    if (S !== sess || dockTab !== 'pc') return;
  }
  renderPC();
  if (!sess.startup) loadStartup();
  diagStart();
}
function specsLine(sp) {
  const os = String(sp.os?.name || '').replace(/^Microsoft /, '');
  const cpu = String(sp.cpu?.name || '').replace(/\(R\)|\(TM\)|CPU|Processor|@.*$|\d+-Core/gi, '').replace(/\s+/g, ' ').trim();
  return [os, cpu, gb(sp.pc?.ram)].filter(Boolean).join(' · ').slice(0, 120);
}
const MEMTYPE = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 27: 'LPDDR', 28: 'LPDDR2', 29: 'LPDDR3', 30: 'LPDDR4', 34: 'DDR5', 35: 'LPDDR5' };

// Things worth a look, worst first. fix: one-click fix that helps, act: other action.
// "2026-11-12" -> "Nov 12, 2026" in the app's language (a plain date, so no time zone shift)
function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(iso);
  return isNaN(d) ? String(iso || '') : d.toLocaleDateString(document.documentElement.lang || undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
function findings(sp, lv) {
  const out = [];
  const days = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400e3 : 0);
  for (const v of sp.volumes || []) {
    if (!v.size) continue;
    const pct = v.free / v.size;
    if (pct < 0.1 || v.free < 10 * 1073741824) out.push({ sev: pct < 0.05 || v.free < 4 * 1073741824 ? 'bad' : 'warn', text: `${v.drive} is almost full · ${gb(v.free)} free`, fix: 'temp' });
  }
  for (const d of sp.disks || []) if (d.health && !/^healthy$/i.test(d.health)) out.push({ sev: 'bad', text: `Disk health: ${d.health} · ${d.name}`, fix: 'chkdsk' });
  if ((sp.av || []).length && !sp.av.some((a) => a.on)) out.push({ sev: 'bad', text: 'Antivirus is turned off', fix: 'defender' });
  else if ((sp.av || []).some((a) => a.on && !a.current)) out.push({ sev: 'warn', text: 'Antivirus is out of date', fix: 'defender' });
  if (sp.rebootPending) out.push({ sev: 'warn', text: 'Restart needed to finish updates', act: 'restart' });
  const up = days(sp.os?.boot);
  if (up >= 7 && !sp.rebootPending) out.push({ sev: 'warn', text: `Not restarted for ${Math.floor(up)} days`, act: 'restart' }); // one Restart button is enough
  const upd = days(sp.lastUpdate);
  if (upd > 60) out.push({ sev: 'warn', text: `No Windows update for ${Math.floor(upd)} days`, fix: 'wupdate' });
  if (sp.battery?.health && sp.battery.health < 70) out.push({ sev: 'warn', text: `Battery holds ${sp.battery.health}% of its original charge` });
  for (const n of sp.net || []) if (n.wifi && n.signal && n.signal < 45) out.push({ sev: 'warn', text: `Weak Wi-Fi signal · ${n.signal}%` });
  if (sp.pc?.ram && sp.pc.ram < 7.5 * 1073741824) out.push({ sev: 'info', text: `Only ${gb(sp.pc.ram)} of memory` });
  if (lv?.ram?.total && lv.ram.used / lv.ram.total > 0.9) out.push({ sev: 'warn', text: `Memory is ${Math.round((lv.ram.used / lv.ram.total) * 100)}% full`, act: 'procs' });
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
}

function renderPC() {
  const sess = S;
  const sp = sess?.specs;
  if (!sp) return;
  $('pcLoading').classList.add('hidden');
  $('pcBody').classList.remove('hidden');
  const os = sp.os || {};
  $('pcOs').textContent = String(os.name || 'Unknown system').replace(/^Microsoft /, '');
  $('pcOsSub').textContent = [os.version, os.build && 'build ' + os.build, os.arch, sp.host].filter(Boolean).join(' · ');
  setIcon($('pcOsIcon').parentElement, sess.peerPlatform === 'win32' || /windows/i.test(os.name || '') ? 'windows' : 'monitor');
  const chips = [];
  const up = os.boot ? (Date.now() - Date.parse(os.boot)) / 1000 : 0;
  if (up) chips.push([up > 7 * 86400 ? 'warn' : '', 'clock', 'Up ' + upText(up)]);
  if (sp.lastUpdate) chips.push(['', 'download', 'Updated ' + shortDate(sp.lastUpdate)]);
  if (sp.rebootPending) chips.push(['warn', 'restart', 'Restart pending']);
  if (sess.peerHelper === 'on') chips.push(['ok', 'shield', 'Admin ready']);
  $('pcChips').innerHTML = chips.map(([tone, ic, txt]) => `<span class="chip-s ${tone}">${icon(ic)}<span>${esc(txt)}</span></span>`).join('');
  renderHealth();
  renderSpecs(sp);
  renderMeters();
  renderProcs();
  renderStartup();
  const notes = sessions().find((x) => x.id === sess.peer)?.notes || '';
  if (document.activeElement !== $('pcNotes')) $('pcNotes').value = notes;
}
function upText(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
function renderHealth() {
  const sess = S;
  const list = findings(sess.specs || {}, sess.live);
  sess.findings = list;
  const box = $('pcHealth');
  const bad = list.filter((f) => f.sev !== 'info').length;
  const head = bad
    ? `<div class="health-head warn">${icon('alert')}<b>${bad === 1 ? '1 thing to look at' : `${bad} things to look at`}</b></div>`
    : `<div class="health-head ok">${icon('check')}<b>Looks healthy</b><span class="muted tiny">No problems found</span></div>`;
  box.innerHTML = head + list.map((f, i) => `<div class="finding ${f.sev}"><span class="sev"></span><span class="finding-text"></span>${
    f.fix ? `<button class="btn ghost xs" data-i="${i}">${icon(FIX_DEFS.find((d) => d.id === f.fix)?.icon || 'bolt')} ${esc(fixTitle(f.fix))}</button>`
      : f.act === 'restart' ? `<button class="btn ghost xs" data-i="${i}">${icon('restart')} Restart</button>`
        : f.act === 'procs' ? `<button class="btn ghost xs" data-i="${i}">${icon('activity')} See apps</button>` : ''}</div>`).join('');
  box.querySelectorAll('.finding-text').forEach((el, i) => { el.textContent = list[i].text; });
  box.querySelectorAll('button[data-i]').forEach((b) => {
    const f = list[+b.dataset.i];
    b.onclick = () => {
      if (f.fix) { openDock('fixes', true); runFixUI(f.fix); }
      else if (f.act === 'restart') armBtn(b, 'Click again to restart', () => { S.expectRestart = true; sendCtl({ t: 'power', action: 'restart' }); });
      else if (f.act === 'procs') { PC.sort = 'mem'; syncSort(); renderProcs(); $('procList').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    };
  });
}
// Buttons that do something big need a second click within 3 seconds.
function armBtn(b, label, run) {
  if (b.classList.contains('armed')) { b.classList.remove('armed'); clearTimeout(b._arm); b.innerHTML = b._was; run(); return; }
  b._was = b.innerHTML;
  b.classList.add('armed');
  b.textContent = label;
  b._arm = setTimeout(() => { b.classList.remove('armed'); b.innerHTML = b._was; }, 3000);
}

function specRows(sp) {
  const rows = [];
  const add = (ic, label, value, sub, bar, tv) => value && rows.push({ ic, label, value: String(value), sub: sub || '', bar, tv });
  const c = sp.cpu || {};
  add('cpu', 'Processor', String(c.name || '').replace(/\s+/g, ' '), [c.cores && `${c.cores} cores`, c.threads && `${c.threads} threads`, c.mhz && `${(c.mhz / 1000).toFixed(1)} GHz`].filter(Boolean).join(' · '));
  const sticks = (sp.ram || []).filter((r) => r.size);
  const type = MEMTYPE[sticks[0]?.type] || '';
  const speed = sticks[0]?.speed;
  add('memory', 'Memory', gb(sp.pc?.ram), sticks.length ? [`${sticks.length} × ${gb(sticks[0].size)}${type ? ' ' + type : ''}`, speed && `${speed} MT/s`].filter(Boolean).join(' · ') : '');
  for (const g of sp.gpus || []) add('monitor', 'Graphics', g.name, [g.vram > 0 && gb(g.vram), g.date && `driver ${g.date}`].filter(Boolean).join(' · '));
  for (const v of sp.volumes || []) {
    if (!v.size) continue;
    add('disk', v.label ? `${v.drive} ${v.label}` : v.drive, `${gb(v.free)} free of ${gb(v.size)}`, v.fs || '', { pct: 1 - v.free / v.size, tone: v.free / v.size < 0.1 ? 'bad' : v.free / v.size < 0.2 ? 'warn' : '' }, true);
  }
  for (const d of sp.disks || []) add('disk', 'Disk', d.name, [d.media && d.media !== 'Unspecified' && d.media, d.bus, gb(d.size), d.health].filter(Boolean).join(' · '));
  if (sp.battery) add('battery', 'Battery', `${sp.battery.percent}%${sp.battery.plugged ? ' · plugged in' : ''}`, sp.battery.health ? `holds ${sp.battery.health}% of its original charge` : '', null, true);
  for (const n of sp.net || []) {
    add('network', n.wifi ? 'Wi-Fi' : 'Network', n.wifi && n.ssid ? `${n.ssid}${n.signal ? ` · ${n.signal}% signal` : ''}` : (n.desc || n.name), [n.speed, n.ip].filter(Boolean).join(' · '));
  }
  for (const a of sp.av || []) add('shield', 'Antivirus', a.name, [a.on ? 'on' : 'off', a.current ? 'up to date' : 'out of date'].join(' · '));
  if (sp.displays?.length) add('monitor', sp.displays.length === 1 ? 'Screen' : 'Screens', sp.displays.map((d) => `${d.width}×${d.height}`).join(', '), '');
  const model = [sp.pc?.maker, sp.pc?.model].filter((x) => x && !/to be filled|system product|default string/i.test(x)).join(' ');
  add('grid', 'Model', model, sp.pc?.board || '');
  if (sp.os?.installed) add('windows', 'Installed', String(sp.os.installed).slice(0, 10), '');
  if (sp.pc?.user) add('user', 'Signed in', sp.pc.user, '');
  return rows;
}
function renderSpecs(sp) {
  const rows = specRows(sp);
  $('pcSpecs').replaceChildren(...rows.map((r) => {
    const el = document.createElement('div');
    el.className = 'spec';
    el.innerHTML = `<span class="spec-ic">${icon(r.ic)}</span><div class="spec-text"><span class="spec-label">${esc(r.label)}</span><b class="spec-val no-tr${r.tv ? ' tr-ok' : ''}"></b><span class="spec-sub muted tiny"></span>${r.bar ? `<div class="bar ${r.bar.tone}"><div></div></div>` : ''}</div>`;
    el.querySelector('.spec-val').textContent = r.value;
    el.querySelector('.spec-sub').textContent = r.sub;
    if (r.bar) el.querySelector('.bar > div').style.width = Math.round(Math.min(1, Math.max(0, r.bar.pct)) * 100) + '%';
    return el;
  }));
}
function specsText(sess) {
  const sp = sess.specs || {};
  const os = sp.os || {};
  const lines = [`${sp.host || sess.peerName || fmtId(sess.peer)} (${fmtId(sess.peer)})`, [[os.name, os.version].filter(Boolean).join(' '), os.build && 'build ' + os.build, os.arch].filter(Boolean).join(' · ')];
  for (const r of specRows(sp)) lines.push(`${T(r.label)}: ${r.tv ? T(r.value) : r.value}${r.sub ? ' · ' + T(r.sub) : ''}`);
  return lines.join('\n');
}

// Live numbers
function onLive(m) {
  const sess = S;
  if (sess?.role !== 'viewer') return;
  sess.live = { cpu: Number(m.cpu) || 0, ram: m.ram || {}, procs: Array.isArray(m.procs) ? m.procs.slice(0, 80) : [] };
  PC.cpu.push(sess.live.cpu); if (PC.cpu.length > 60) PC.cpu.shift();
  const rp = sess.live.ram.total ? (sess.live.ram.used / sess.live.ram.total) * 100 : 0;
  PC.ram.push(rp); if (PC.ram.length > 60) PC.ram.shift();
  if (dockTab === 'pc' && sess.specs) { renderMeters(); renderProcs(); if (!sess.healthLive) { sess.healthLive = true; renderHealth(); } }
}
function renderMeters() {
  const lv = S?.live;
  $('cpuVal').textContent = lv ? lv.cpu + '%' : '–';
  $('ramVal').textContent = lv?.ram?.total ? Math.round((lv.ram.used / lv.ram.total) * 100) + '%' : '–';
  const top = lv?.procs?.reduce((x, p) => (!x || p.c > x.c ? p : x), null);
  $('cpuSub').textContent = top && top.c >= 1 ? `${top.n} ${Math.round(top.c)}%` : '';
  $('ramSub').textContent = lv?.ram?.total ? `${gb(lv.ram.used)} of ${gb(lv.ram.total)}` : '';
  // The newest sample sits at the right edge; a fresh session draws a short line, not a jump up from zero
  const draw = (svg, arr) => {
    const off = 60 - arr.length;
    const p = arr.map((v, i) => `${(((i + off) * 120) / 59).toFixed(1)},${(32 - (Math.min(100, v) / 100) * 30 - 1).toFixed(1)}`);
    svg.querySelector('polyline').setAttribute('points', p.join(' '));
    svg.querySelector('polygon')?.setAttribute('points', p.length > 1 ? `${p[0].split(',')[0]},32 ${p.join(' ')} 120,32` : '');
  };
  draw($('cpuSpark'), PC.cpu);
  draw($('ramSpark'), PC.ram);
}
function syncSort() { document.querySelectorAll('.seg-mini [data-sort]').forEach((b) => b.classList.toggle('on', b.dataset.sort === PC.sort)); }
function renderProcs() {
  const lv = S?.live;
  const box = $('procList');
  if (!lv) { if (!box.children.length) box.innerHTML = `<div class="dock-loading slim"><span class="spinner"></span> Loading apps…</div>`; return; }
  const q = $('procSearch').value.trim().toLowerCase();
  let list = lv.procs.filter((p) => !q || p.n.toLowerCase().includes(q) || String(p.w || '').toLowerCase().includes(q));
  list.sort(PC.sort === 'mem' ? (a, b) => b.m - a.m : (a, b) => b.c - a.c || b.m - a.m);
  list = list.slice(0, 40);
  const have = new Map([...box.querySelectorAll('.proc')].map((el) => [el.dataset.n, el]));
  const maxMem = Math.max(...list.map((p) => p.m), 1);
  box.replaceChildren(...list.map((p) => {
    let el = have.get(p.n);
    if (!el) {
      el = document.createElement('div');
      el.className = 'proc';
      el.dataset.n = p.n;
      el.innerHTML = `<span class="proc-ic"></span><div class="proc-text"><b></b><span class="muted tiny"></span></div><span class="proc-num proc-cpu"></span><span class="proc-num proc-mem"></span><button class="icon-btn proc-end" title="End task">${icon('x')}</button>`;
      el.querySelector('.proc-ic').textContent = (p.n[0] || '?').toUpperCase();
      el.querySelector('.proc-ic').style.setProperty('--hue', String(hueOf(p.n)));
      el.querySelector('.proc-text b').textContent = p.n + (p.k > 1 ? ` ×${p.k}` : '');
      el.querySelector('.proc-end').onclick = (e) => { e.stopPropagation(); endTaskUI(el, p.n); };
    }
    el.querySelector('.proc-text b').textContent = p.n + (p.k > 1 ? ` ×${p.k}` : '');
    el.querySelector('.proc-text span').textContent = p.w || '';
    el.querySelector('.proc-cpu').textContent = (p.c >= 10 ? Math.round(p.c) : p.c.toFixed(1)) + '%';
    el.querySelector('.proc-mem').textContent = p.m >= 1073741824 ? (p.m / 1073741824).toFixed(1) + ' GB' : Math.round(p.m / 1048576) + ' MB';
    el.classList.toggle('hot', p.c >= 25);
    el.classList.toggle('locked', !!p.p);
    el.style.setProperty('--load', String(PC.sort === 'mem' ? p.m / maxMem : Math.min(1, p.c / 100)));
    el.querySelector('.proc-end').title = p.p ? 'Part of Windows or NovaDesk: can\'t be ended' : 'End task';
    return el;
  }));
}
function endTaskUI(el, name) {
  const b = el.querySelector('.proc-end');
  if (el.classList.contains('locked')) return toast(`${name} is part of Windows or NovaDesk`, 'bad');
  if (!el.classList.contains('arm')) {
    el.classList.add('arm');
    b.title = 'Click again to end ' + name;
    clearTimeout(el._arm);
    el._arm = setTimeout(() => el.classList.remove('arm'), 3000);
    return;
  }
  el.classList.remove('arm');
  const sess = S;
  ask('kill', { name }).then((r) => {
    if (S !== sess) return;
    sess.report.ended.push(name);
    toast(`Closed ${name}${r.failed ? ` (${r.failed} part${r.failed === 1 ? '' : 's'} couldn't be closed)` : ''}`, r.failed ? 'bad' : 'ok');
  }).catch((e) => toast(e.code === 'protected' ? `${name} is part of Windows or NovaDesk` : e.code === 'gone' ? `${name} already closed` : `Couldn't close ${name}`, 'bad'));
}

// Startup apps
async function loadStartup() {
  const sess = S;
  try {
    const r = await ask('startup', {}, 45000);
    if (S !== sess) return;
    sess.startup = r.items;
    renderStartup();
  } catch { if (S === sess) $('startupList').innerHTML = `<div class="hint">Couldn't read the startup apps.</div>`; }
}
const SCOPE_TXT = { user: 'This user', machine: 'All users', machine32: 'All users', userFolder: 'Startup folder', machineFolder: 'Startup folder (all users)' };
function renderStartup() {
  const list = S?.startup;
  if (!list) { $('startupList').innerHTML = `<div class="dock-loading slim"><span class="spinner"></span> Loading…</div>`; return; }
  $('startupCount').textContent = list.length ? `${list.filter((x) => x.on).length} of ${list.length} on` : '';
  if (!list.length) { $('startupList').innerHTML = `<div class="hint">No startup apps.</div>`; return; }
  $('startupList').replaceChildren(...list.map((x) => {
    const el = document.createElement('label');
    el.className = 'st-row';
    el.innerHTML = `<div class="st-text"><b class="no-tr"></b><span class="muted tiny"><span class="st-scope"></span> · <span class="no-tr st-cmd"></span></span></div><input type="checkbox" class="switch">`;
    el.querySelector('b').textContent = x.name.replace(/\.lnk$/i, '');
    el.querySelector('.st-scope').textContent = SCOPE_TXT[x.scope] || x.scope;
    el.querySelector('.st-cmd').textContent = x.cmd;
    el.title = x.cmd;
    const sw = el.querySelector('input');
    sw.checked = x.on;
    sw.onchange = async () => {
      const on = sw.checked;
      sw.disabled = true;
      try {
        await ask('startup-set', { scope: x.scope, name: x.name, on }, 20000);
        x.on = on;
        S?.report.startup.push(`${on ? 'Turned on' : 'Turned off'}: ${x.name}`);
        $('startupCount').textContent = `${list.filter((y) => y.on).length} of ${list.length} on`;
      } catch (e) {
        sw.checked = !on;
        toast(e.code === 'admin' ? 'That one is for all users: it needs the installed NovaDesk (admin) on that PC' : `Couldn't change ${x.name}`, 'bad');
      }
      sw.disabled = false;
    };
    return el;
  }));
}

// ---------------------------------------------------------------- PC tab: diagnostics
// Network, security, problems and installed programs. Each is read when its section scrolls into
// view, so opening the PC tab stays quick.
const DIAG = { q: '', sort: 'name', shown: 60 };
let diagObs = null;
function diagStart() {
  const has = !!S && peerHas('diag');
  document.querySelectorAll('#dock-pc .diag').forEach((el) => el.classList.toggle('hidden', !has));
  diagObs?.disconnect();
  if (!has) return;
  diagObs = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) loadDiag(e.target.dataset.diag); }, { root: $('dock-pc'), rootMargin: '160px 0px' });
  document.querySelectorAll('#dock-pc .diag').forEach((el) => diagObs.observe(el));
  for (const k of ['net', 'security', 'problems', 'apps']) renderDiag(k);
}
async function loadDiag(k, fresh, quiet) {
  const sess = S;
  if (!sess || !peerHas('diag')) return;
  sess.diag ||= {};
  const d = (sess.diag[k] ||= {});
  if (d.loading || (d.v && !fresh)) return;
  d.loading = true;
  d.err = null;
  if (!quiet) renderDiag(k);
  try {
    const r = await ask(k, quiet ? { quiet: 1 } : {}, 90000);
    if (S !== sess) return;
    d.v = k === 'apps' ? r.items || [] : r.v || {};
    d.t = Date.now();
  } catch (e) { if (S === sess) d.err = e.message || 'failed'; }
  if (S !== sess) return;
  d.loading = false;
  renderDiag(k);
}
const DIAG_BOX = { net: 'netList', security: 'secList', problems: 'probList', apps: 'appsList' };
function renderDiag(k) {
  const d = S?.diag?.[k] || {};
  const box = $(DIAG_BOX[k]);
  if (!box) return;
  if (!d.v && (d.loading || !d.err)) {
    box.innerHTML = '<div class="skel"><i></i><i></i><i></i></div>';
    return;
  }
  if (!d.v) {
    box.innerHTML = `<div class="diag-err">${icon('alert')}<span>Couldn't read this on that PC.</span><button class="btn ghost xs">${icon('refresh')} Try again</button></div>`;
    box.querySelector('button').onclick = () => loadDiag(k, true);
    return;
  }
  if (k === 'net') renderNet(d.v);
  if (k === 'security') renderSecurity(d.v);
  if (k === 'problems') renderProblems(d.v);
  if (k === 'apps') renderApps();
}
// a row: coloured icon, title, details, and something on the right
function diagRow(tone, ic, title, sub, right) {
  const el = document.createElement('div');
  el.className = 'diag-item' + (tone ? ' t-' + tone : '');
  el.innerHTML = `<span class="diag-ic">${icon(ic)}</span><div class="diag-text"><b></b><span class="muted tiny"></span></div>${right || ''}`;
  el.querySelector('b').textContent = title;
  el.querySelector('.tiny').textContent = sub || '';
  if (!sub) el.querySelector('.tiny').remove();
  return el;
}
const copyVal = (el) => { el.title = T('Click to copy'); el.onclick = () => { navigator.clipboard.writeText(el.textContent); toast('Copied', 'ok'); }; };

function renderNet(list) {
  const shown = list.filter((a) => a.up && !a.virtual).concat(list.filter((a) => a.up && a.virtual), list.filter((a) => !a.up));
  $('netList').replaceChildren(...shown.slice(0, 8).map((a) => {
    const w = a.w || {};
    const title = a.wifi && w.ssid ? `${a.name} · ${w.ssid}` : a.name;
    const sub = [a.desc !== a.name && a.desc, a.speed && a.speed !== '0 bps' && a.speed].filter(Boolean).join(' · ');
    const el = diagRow(a.up ? (a.virtual ? 'dim' : 'ok') : 'off', a.wifi ? 'wifi' : a.virtual ? 'layers' : 'cable', title, sub,
      `<span class="chip-s ${a.up ? 'ok' : ''}"><span>${a.up ? 'Connected' : 'Not connected'}</span></span>`);
    el.querySelector('.diag-text b').classList.add('no-tr');
    el.querySelector('.diag-text .tiny')?.classList.add('no-tr');
    if (a.up) {
      const kv = document.createElement('div');
      kv.className = 'kv';
      const pairs = [['IPv4', (a.ipv4 || []).join(', ')], ['IPv6', (a.ipv6 || []).join(', ')], ['Gateway', a.gateway], ['DNS', (a.dns || []).join(', ')], ['MAC', a.mac], ['Address from', a.ipv4?.length ? (a.dhcp ? 'the router (DHCP)' : 'set by hand (static)') : '']];
      if (a.wifi) pairs.push(['Wi-Fi', [w.radio, w.band, w.channel && T('Channel {0}').replace('{0}', w.channel), w.rx && `${w.rx} Mbps`, w.auth].filter(Boolean).join(' · ')]);
      for (const [k, v] of pairs) {
        if (!v) continue;
        const kk = document.createElement('span');
        kk.textContent = k;
        const vv = document.createElement('b');
        vv.textContent = v;
        if (k !== 'Address from') { vv.className = 'no-tr'; copyVal(vv); }
        kv.append(kk, vv);
      }
      el.append(kv);
      if (a.wifi && w.signal) {
        const pct = Math.max(0, Math.min(100, Number(w.signal) || 0));
        const sig = document.createElement('div');
        sig.className = 'sig t-' + (pct >= 70 ? 'ok' : pct >= 45 ? 'warn' : 'bad');
        sig.innerHTML = `<span class="sig-bars">${[25, 50, 75, 90].map((x) => `<i class="${pct >= x ? 'on' : ''}"></i>`).join('')}</span><span>Signal ${pct}%</span>`;
        el.append(sig);
      }
    }
    return el;
  }));
  if (!shown.length) $('netList').replaceChildren(diagRow('warn', 'alert', 'No network adapters found'));
}

// Ping the router, the internet, DNS and a web page; then say in plain words where it breaks.
async function netTest() {
  const sess = S;
  if (!sess || !peerHas('diag') || sess.netTesting) return;
  sess.netTesting = true;
  const out = $('netTestOut');
  out.classList.remove('hidden');
  const tile = (label, v, sub, tone) => `<div class="nt t-${tone || 'none'}"><span>${label}</span><b>${v}</b><small class="no-tr">${esc(sub || '')}</small></div>`;
  out.innerHTML = `<div class="nt-row">${['Router', 'Internet', 'DNS', 'Web'].map((l) => tile(l, '<span class="dots"><i></i><i></i><i></i></span>', '', 'wait')).join('')}</div>`;
  $('netTest').disabled = true;
  let r = null;
  try { r = (await ask('nettest', {}, 60000)).v || {}; } catch {}
  if (S !== sess) return;
  sess.netTesting = false;
  $('netTest').disabled = false;
  if (!r) { out.innerHTML = `<div class="diag-err">${icon('alert')}<span>The test did not finish.</span></div>`; return; }
  // Some networks (offices, hotels, VPNs, some routers) don't answer pings. When websites load,
  // a ping with no answer is not a fault: that tile stays grey and the verdict says so.
  const web = !!r.web?.ok;
  const ms = (x, good, ok, ping) => (!x ? ['–', ping && web ? 'none' : 'bad'] : !x.ok ? (ping && web ? ['No ping', 'none'] : ['No answer', 'bad'])
    : [x.ms != null ? `${x.ms} ms` : 'OK', x.ms == null || x.ms < good ? (x.lost ? 'warn' : 'ok') : x.ms < ok ? 'warn' : 'bad']);
  const g = ms(r.gateway, 10, 60, true), i = ms(r.internet, 60, 160, true), d = ms(r.dns, 120, 500), w = r.web ? (web ? [`${r.web.ms} ms`, r.web.ms < 800 ? 'ok' : 'warn'] : ['Blocked', 'bad']) : ['–', 'bad'];
  let say;
  if (!web && !r.gateway?.ok && !r.internet?.ok) say = ['bad', 'This PC can\'t reach its router. Check the cable or the Wi-Fi connection.'];
  else if (!web && !r.internet?.ok) say = ['bad', 'The router answers, but the internet doesn\'t. Restart the router, or call the internet provider.'];
  else if (!r.dns?.ok) say = ['bad', 'The internet works, but names don\'t: a DNS problem. Try Flush DNS or Reset network.'];
  else if (!web) say = ['warn', 'Websites don\'t load: something blocks them, or a Wi-Fi sign-in page is in the way.'];
  else if (!r.gateway?.ok || !r.internet?.ok) say = ['ok', 'The internet works. Pings are blocked on this network, so some times are missing.'];
  else if (r.gateway?.lost || r.internet?.lost) say = ['warn', 'Some pings were lost: often a weak Wi-Fi signal or a loose cable.'];
  else if (i[1] !== 'ok' || g[1] !== 'ok') say = ['warn', 'Everything answers, but slowly. Something may be using the connection.'];
  else say = ['ok', 'The connection looks good.'];
  out.innerHTML = `<div class="nt-row">${tile('Router', g[0], r.gateway?.to, g[1])}${tile('Internet', i[0], r.internet?.to, i[1])}${tile('DNS', d[0], '', d[1])}${tile('Web', w[0], '', w[1])}</div>
    <div class="nt-say t-${say[0]}">${icon(say[0] === 'ok' ? 'check' : 'alert')}<span></span></div>`;
  out.querySelector('.nt-say span').textContent = say[1];
}

const BITLOCKER = { 1: ['ok', 'On'], 2: ['', 'Off'], 3: ['ok', 'Encrypting…'], 4: ['', 'Decrypting…'], 5: ['warn', 'Paused'], 6: ['ok', 'On'] };
function renderSecurity(v) {
  const rows = [];
  const add = (tone, ic, title, sub) => rows.push(diagRow(tone, ic, title, sub));
  const av = S?.specs?.av || [];
  for (const a of av) add(a.on ? (a.current ? 'ok' : 'warn') : 'bad', 'shield', a.name, a.on ? (a.current ? 'On · up to date' : 'On · out of date') : 'Turned off');
  if (!av.length) add('warn', 'shield', 'Antivirus', 'Windows did not report one');
  const df = v.defender;
  if (df && /normal/i.test(df.mode || '') && !df.realtime) add('bad', 'shieldAlert', 'Real-time protection', 'Off: Microsoft Defender only scans when asked');
  if (df && /normal/i.test(df.mode || '') && df.age > 7) add('warn', 'download', 'Virus definitions', `${df.age} days old`);
  const fw = v.firewall || [];
  const off = fw.filter((f) => !f.on).map((f) => f.name);
  if (fw.length) add(off.length ? 'bad' : 'ok', 'shield', 'Firewall', off.length ? `Off for: ${off.join(', ')}` : 'On');
  if (v.secureBoot != null) add(v.secureBoot ? 'ok' : 'warn', 'lock', 'Secure Boot', v.secureBoot ? 'On' : 'Off');
  else if (v.uefi === false) add('', 'lock', 'Secure Boot', 'Not available: this PC starts in old BIOS mode');
  add(v.tpm ? (v.tpm.ok ? 'ok' : 'warn') : 'warn', 'cpuChip', 'TPM security chip', v.tpm ? String(v.tpm.name).replace(/^Trusted Platform Module/i, 'TPM') + (v.tpm.ok ? '' : ' · has a problem') : 'Not found, or turned off in the BIOS');
  if (BITLOCKER[v.bitlocker]) add(BITLOCKER[v.bitlocker][0], 'keyRound', 'Drive encryption (BitLocker)', BITLOCKER[v.bitlocker][1]);
  if (v.uac) add(!v.uac.on ? 'bad' : v.uac.level === 0 ? 'warn' : 'ok', 'shieldAlert', 'User Account Control', !v.uac.on ? 'Off' : v.uac.level === 0 ? 'Never notifies' : v.uac.level === 2 ? 'Always notifies' : 'On');
  if (v.activated != null) add(v.activated ? 'ok' : 'warn', 'badgeCheck', 'Windows activation', v.activated ? 'Activated' : 'Not activated');
  if (v.rdp != null) add(v.rdp ? 'warn' : 'ok', 'monitor', 'Remote Desktop', v.rdp ? 'On: other PCs can sign in to this one' : 'Off');
  const remote = [...new Set([...(v.remote || []), ...(v.remoteRunning || [])])];
  if (remote.length) {
    const row = diagRow('warn', 'alert', 'Other remote access apps', remote.join(', '));
    const hint = document.createElement('span');
    hint.className = 'muted tiny';
    hint.textContent = (v.remoteRunning || []).length ? `Running now: ${v.remoteRunning.join(', ')}. Remove what nobody here uses: scammers often install these.` : 'Remove what nobody here uses: scammers often install these.';
    row.querySelector('.diag-text').append(hint);
    row.querySelector('.diag-text .tiny').classList.add('no-tr');
    rows.push(row);
  } else add('ok', 'check', 'Other remote access apps', 'None found');
  $('secList').replaceChildren(...rows);
  const n = rows.filter((r) => r.classList.contains('t-bad') || r.classList.contains('t-warn')).length;
  $('secSum').textContent = n ? (n === 1 ? '1 to check' : `${n} to check`) : 'All good';
  $('secSum').className = 'tiny ' + (n ? 'warn-text' : 'ok-text');
}

const DEVICE_PROBLEM = { 1: 'Not set up correctly', 3: 'Driver may be damaged', 10: 'Can\'t start', 12: 'Not enough free resources', 14: 'Needs a restart', 18: 'Needs to be reinstalled', 19: 'Settings are damaged', 21: 'Being removed', 22: 'Turned off', 24: 'Not present or not working', 28: 'No driver installed', 31: 'Driver problem', 39: 'Driver missing or damaged', 43: 'Stopped: it reported a problem', 45: 'Not connected', 52: 'Driver not signed' };
function renderProblems(v) {
  const sum = (l) => (l || []).reduce((a, x) => a + (x.count || 0), 0);
  const crashes = sum(v.crashes), hangs = sum(v.hangs), bsod = (v.bsod || []).length, devs = (v.devices || []).filter((d) => d.code !== 22 && d.code !== 45);
  const tile = (n, label, tone) => `<div class="pt t-${n ? tone : 'ok'}"><b>${n}</b><span>${label}</span></div>`;
  const head = document.createElement('div');
  head.className = 'pt-row';
  head.innerHTML = tile(bsod, 'Blue screens <small>30 days</small>', 'bad') + tile(v.shutdowns || 0, 'Sudden power-offs', 'warn') + tile(crashes + hangs, 'App crashes', 'warn') + tile(devs.length, 'Device problems', 'warn');
  const rows = [head];
  const label = (t) => { const h = document.createElement('div'); h.className = 'diag-sub'; h.textContent = t; rows.push(h); };
  if (v.crashes?.length || v.hangs?.length) {
    label('Apps that crashed or froze');
    for (const c of v.crashes || []) rows.push(diagRow('warn', 'app', c.app, c.count === 1 ? 'Crashed once' : `Crashed ${c.count} times`));
    for (const c of v.hangs || []) rows.push(diagRow('warn', 'timer', c.app, c.count === 1 ? 'Stopped responding once' : `Stopped responding ${c.count} times`));
    rows.forEach((r) => r.querySelector?.('.diag-text b')?.classList.add('no-tr'));
  }
  if ((v.devices || []).length) {
    label('Devices');
    for (const d of v.devices) {
      const r = diagRow(d.code === 22 || d.code === 45 ? '' : 'warn', 'plug', d.name, DEVICE_PROBLEM[d.code] || `Problem code ${d.code}`);
      r.querySelector('.diag-text b').classList.add('no-tr');
      rows.push(r);
    }
  }
  if ((v.errors || []).length) {
    label('Windows errors');
    for (const e of v.errors) {
      const r = diagRow('', 'alert', `${e.source.replace(/^Microsoft-Windows-/, '')} · ${e.id}`, e.msg);
      r.classList.add('err');
      r.querySelector('.diag-text b').classList.add('no-tr');
      r.querySelector('.diag-text .tiny')?.classList.add('no-tr');
      const meta = document.createElement('span');
      meta.className = 'diag-meta muted tiny';
      meta.textContent = `${e.count === 1 ? 'once' : `${e.count} times`} · ${ago(Date.parse(e.last))}`;
      r.append(meta);
      rows.push(r);
    }
  }
  if (rows.length === 1) rows.push(diagRow('ok', 'check', 'Nothing worth a look', 'No crashes, device problems or repeated errors.'));
  $('probList').replaceChildren(...rows);
}

function renderApps() {
  const d = S?.diag?.apps;
  if (!d?.v) return renderDiag('apps');
  const q = DIAG.q.trim().toLowerCase();
  const sorter = { name: (a, b) => a.name.localeCompare(b.name), size: (a, b) => b.size - a.size, date: (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name) }[DIAG.sort];
  const list = d.v.filter((a) => !q || (a.name + ' ' + a.pub).toLowerCase().includes(q)).sort(sorter);
  const instDate = (s) => (/^\d{8}$/.test(s) ? shortDate(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`) : '');
  const rows = list.slice(0, DIAG.shown).map((a) => {
    const el = document.createElement('div');
    el.className = 'app-row';
    el.innerHTML = `<span class="app-av"></span><div class="app-text no-tr"><b></b><span class="muted tiny"></span></div><button class="btn ghost xs danger-text">Uninstall</button>`;
    const av = el.querySelector('.app-av');
    av.textContent = (a.name.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
    av.style.setProperty('--hue', String(hueOf(a.pub || a.name)));
    el.querySelector('b').textContent = a.name;
    const size = a.size >= 1048576 && fmtBytes(a.size), date = instDate(a.date);
    el.querySelector('.tiny').textContent = (DIAG.sort === 'size' ? [size, a.pub, a.ver, date] : DIAG.sort === 'date' ? [date, a.pub, a.ver, size] : [a.pub, a.ver, size, date]).filter(Boolean).join(' · ');
    const b = el.querySelector('button');
    if (S?.uninstalling?.has(a.id)) { b.disabled = true; b.textContent = T('Uninstalling…'); }
    b.onclick = () => armBtn(b, T('Click again'), () => uninstallApp(a, b));
    return el;
  });
  if (list.length > DIAG.shown) {
    const more = document.createElement('button');
    more.className = 'btn ghost xs more-btn';
    more.textContent = `Show ${Math.min(100, list.length - DIAG.shown)} more`;
    more.onclick = () => { DIAG.shown += 100; renderApps(); };
    rows.push(more);
  }
  if (!list.length) rows.push(diagRow('', 'search', q ? 'No program matches' : 'No programs found'));
  $('appsList').replaceChildren(...rows);
}
async function uninstallApp(a, b) {
  const sess = S;
  if (!sess) return;
  b.disabled = true;
  try {
    const r = await ask('uninstall', { app: a.id }, 30000);
    if (S !== sess) return;
    (sess.uninstalling ||= new Set()).add(a.id);
    const rec = { name: r.name || a.name, gone: false };
    sess.report.uninstalled.push(rec);
    toast(`The uninstaller for ${rec.name} opened on that PC. If Windows asks, someone there clicks Yes.`, 'ok');
    renderApps();
    // read the list again a few times: when the program is gone, say so
    for (const wait of [15000, 30000, 60000, 120000]) {
      await new Promise((res) => setTimeout(res, wait));
      if (S !== sess) return;
      await loadDiag('apps', true, true);
      if (!sess.diag.apps?.v?.some((x) => x.id === a.id)) {
        rec.gone = true;
        sess.uninstalling.delete(a.id);
        toast(`${rec.name} was uninstalled`, 'ok');
        return renderApps();
      }
    }
    sess.uninstalling.delete(a.id);
    renderApps();
  } catch (e) {
    if (S !== sess) return;
    b.disabled = false;
    toast(e.code === 'gone' ? `${a.name} is not installed any more` : `Couldn't start the uninstaller for ${a.name}`, 'bad');
    if (e.code === 'gone') loadDiag('apps', true, true);
  }
}

// ---------------------------------------------------------------- Fixes tab
// The same list as fixes.js on the other PC (ids must match). admin: needs admin there.
const FIX_DEFS = [
  { id: 'temp', group: 'Quick fixes', icon: 'broom', title: 'Clean temp files', desc: 'Deletes temporary files, browser cache and crash dumps to free up space.', time: '1 min' },
  { id: 'recycle', group: 'Quick fixes', icon: 'trash', title: 'Empty Recycle Bin', desc: 'Permanently deletes what is in the Recycle Bin.', time: 'seconds', confirm: true },
  { id: 'dns', group: 'Quick fixes', icon: 'globe', title: 'Flush DNS', desc: 'Fixes websites that don\'t load or open the wrong page.', time: 'seconds' },
  { id: 'explorer', group: 'Quick fixes', icon: 'folder', title: 'Restart Explorer', desc: 'Fixes a frozen taskbar, Start menu or desktop. The screen blinks once.', time: 'seconds' },
  { id: 'audio', group: 'Quick fixes', icon: 'speaker', title: 'Fix sound', desc: 'Restarts the Windows Audio services when there is no sound at all.', time: 'seconds', admin: true, since: 2 },
  { id: 'search', group: 'Quick fixes', icon: 'search', title: 'Fix Windows Search', desc: 'Restarts search when the Start menu search is blank or finds nothing.', time: 'seconds', admin: true, since: 2 },
  { id: 'iconcache', group: 'Quick fixes', icon: 'image', title: 'Rebuild icon cache', desc: 'Fixes blank or wrong icons and thumbnails. The screen blinks once.', time: 'seconds', since: 2 },
  { id: 'power', group: 'Quick fixes', icon: 'gauge', title: 'High performance mode', desc: 'Switches Windows to the High performance power plan.', time: 'seconds' },
  { id: 'winget', group: 'Apps', icon: 'refresh', title: 'Update all apps', desc: 'Updates every app winget knows, quietly, one after another.', time: '2–10 min', since: 2 },
  { id: 'browsers', group: 'Apps', icon: 'globe', title: 'Clear browser cache', desc: 'Chrome, Edge, Brave, Opera and Firefox. Passwords, cookies and history stay.', time: '1 min', since: 2 },
  { id: 'store', group: 'Apps', icon: 'store', title: 'Reset Microsoft Store', desc: 'Clears the Store cache when apps won\'t download or update.', time: '1 min', since: 2 },
  { id: 'teams', group: 'Apps', icon: 'users', title: 'Fix Microsoft Teams', desc: 'Closes Teams and clears its cache. Fixes most loading and sign-in loops.', time: 'seconds', confirm: true, since: 2 },
  { id: 'onedrive', group: 'Apps', icon: 'cloud', title: 'Reset OneDrive', desc: 'Fixes stuck syncing. Files stay put; OneDrive checks them all again.', time: '1 min', confirm: true, since: 2 },
  { id: 'restorepoint', group: 'Repair Windows', icon: 'restore', title: 'Create a restore point', desc: 'A safety net first: today\'s changes can be undone from System Restore.', time: '1 min', admin: true },
  { id: 'sfc', group: 'Repair Windows', icon: 'shield', title: 'Repair system files (SFC)', desc: 'Finds and repairs damaged Windows files.', time: '10–20 min', admin: true },
  { id: 'dism', group: 'Repair Windows', icon: 'package', title: 'Repair Windows image (DISM)', desc: 'Repairs the files SFC repairs from. Run it when SFC can\'t fix something.', time: '10–30 min', admin: true },
  { id: 'chkdsk', group: 'Repair Windows', icon: 'disk', title: 'Check the disk for errors', desc: 'Scans drive C: while Windows keeps running.', time: '2–10 min', admin: true },
  { id: 'optimize', group: 'Repair Windows', icon: 'hardDrive', title: 'Optimize drive C:', desc: 'TRIM for SSDs, defragment for hard drives. Safe to run any time.', time: '2–10 min', admin: true, since: 2 },
  { id: 'wucheck', group: 'Windows Update', icon: 'list', title: 'Check for updates', desc: 'Lists the Windows updates waiting to install, with their size.', time: '1–5 min', since: 2 },
  { id: 'wupdate', group: 'Windows Update', icon: 'download', title: 'Fix Windows Update', desc: 'Clears the update download cache and restarts the update services.', time: '1 min', admin: true },
  { id: 'winsxs', group: 'Windows Update', icon: 'archive', title: 'Clean up old updates', desc: 'Removes old copies of updated Windows files. Frees space safely.', time: '5–15 min', admin: true, since: 2 },
  { id: 'docache', group: 'Windows Update', icon: 'layers', title: 'Clear Delivery Optimization', desc: 'Deletes update pieces Windows keeps to share with other PCs.', time: 'seconds', admin: true, since: 2 },
  { id: 'network', group: 'Network & printing', icon: 'network', title: 'Reset network', desc: 'Resets Winsock and TCP/IP when nothing connects. Needs a restart after.', time: 'seconds', admin: true, confirm: true },
  { id: 'spooler', group: 'Network & printing', icon: 'printer', title: 'Fix printing', desc: 'Clears stuck print jobs and restarts the print service.', time: 'seconds', admin: true },
  { id: 'time', group: 'Network & printing', icon: 'clock', title: 'Sync the clock', desc: 'Sets the time from the internet. A wrong clock breaks websites and sign-ins.', time: 'seconds', admin: true },
  { id: 'defender', group: 'Security', icon: 'shield', title: 'Virus scan (quick)', desc: 'Runs a Microsoft Defender quick scan.', time: '2–10 min', admin: true },
];
// since: 2 = added in the release that also brought tweaks; an older NovaDesk on that PC doesn't know it
const fixKnown = (d) => !d.since || peerHas('fix2');
const GROUP_TONE = { 'Quick fixes': 'blue', Apps: 'violet', 'Repair Windows': 'amber', 'Windows Update': 'teal', 'Network & printing': 'green', Security: 'rose',
  'File Explorer': 'amber', 'Taskbar & Start': 'blue', Look: 'violet', 'Privacy & ads': 'rose', 'Mouse & keyboard': 'teal', 'Gaming & speed': 'green', Power: 'amber' };
// tw-<id>-on / tw-<id>-off: a tweak, run as a fix
const tweakOf = (id) => { const m = /^tw-([a-z0-9]+)-(on|off)$/.exec(String(id || '')); const d = m && TWEAK_DEFS.find((x) => x.id === m[1]); return d ? { d, on: m[2] === 'on' } : null; };
const fixTitle = (id) => { const tw = tweakOf(id); return tw ? `${tw.on ? 'Turned on' : 'Turned off'}: ${tw.d.title}` : FIX_DEFS.find((d) => d.id === id)?.title || String(id || 'Fix'); };

function renderFixes() {
  const sess = S;
  const win = sess?.peerPlatform ? sess.peerPlatform === 'win32' : true;
  const helper = sess?.peerHelper;
  $('fixMode').innerHTML = !win
    ? `${icon('alert')}<span>Fixes are for Windows PCs.</span>`
    : helper === 'on'
      ? `${icon('shield')}<span><b>Admin ready.</b> Fixes run as admin without bothering the person at that PC.</span>`
      : `${icon('alert')}<span><b>Fixes marked Admin</b> show a Windows prompt on that PC: the person there clicks Yes.</span>`;
  $('fixMode').className = 'fix-mode ' + (!win ? 'bad' : helper === 'on' ? 'ok' : 'warn');
  const groups = [...new Set(FIX_DEFS.map((d) => d.group))];
  const running = sess?.fixRun;
  $('fixList').replaceChildren(...groups.map((g) => {
    const box = document.createElement('div');
    box.className = 'fix-group';
    box.dataset.tone = GROUP_TONE[g] || 'blue';
    box.innerHTML = `<div class="fix-group-head">${esc(g)}</div>`;
    for (const d of FIX_DEFS.filter((x) => x.group === g)) {
      const el = document.createElement('div');
      const known = !sess || fixKnown(d);
      el.className = 'fix' + (running?.id === d.id ? ' running' : '') + (known ? '' : ' old');
      el.innerHTML = `<span class="fix-ic">${icon(d.icon)}</span><div class="fix-text"><b>${esc(d.title)}</b><span class="muted tiny">${esc(d.desc)}</span>
        <span class="fix-meta"><span>${icon('clock')}${esc(d.time)}</span>${d.admin ? `<span class="tag">${icon('shield')}Admin</span>` : ''}${known ? '' : `<span class="tag">${icon('download')}Needs the newest NovaDesk there</span>`}</span></div>
        <button class="btn ghost xs fix-go"${running || !win || !known ? ' disabled' : ''}>${icon('play')} Run</button>`;
      el.querySelector('.fix-go').onclick = (e) => runFixUI(d.id, e.currentTarget);
      box.append(el);
    }
    return box;
  }));
  renderFixRun();
  renderFixDone();
}
async function runFixUI(id, btn) {
  const sess = S;
  const d = FIX_DEFS.find((x) => x.id === id);
  if (!sess || !d) return;
  if (!peerHas('sys')) return openDock('fixes', true);
  if (sess.fixRun) return toast('Another fix is still running', 'bad');
  if (d.confirm && btn && !btn.classList.contains('armed')) return armBtn(btn, 'Click again', () => runFixUI(id));
  sess.fixRun = { id, run: null, lines: [], prog: 'Starting…', t0: Date.now() };
  if (dockTab !== 'fixes') openDock('fixes', true);
  renderFixes();
  $('fixRun').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // started from low in the list: show its progress
  try {
    const r = await ask('fix', { fix: id }, 20000);
    if (S !== sess || !sess.fixRun) return;
    sess.fixRun.run ||= r.run;
    sess.fixRun.mode = r.mode;
    if (r.mode === 'uac' && sess.fixRun.prog === 'Starting…') sess.fixRun.prog = 'Waiting for someone at that PC to click Yes on the Windows prompt…';
    renderFixRun();
  } catch (e) {
    if (S !== sess) return;
    sess.fixRun = null;
    renderFixes();
    toast(e.code === 'windows-only' ? 'Fixes are for Windows PCs' : `Couldn't start ${d.title}`, 'bad');
  }
}
function onFixEvent(m) {
  const sess = S;
  const fr = sess?.fixRun;
  if (!fr || (fr.run && fr.run !== m.run)) return;
  fr.run = m.run;
  if (Array.isArray(m.lines) && m.lines.length) {
    fr.lines.push(...m.lines.map((l) => String(l).slice(0, 500)));
    if (fr.lines.length > 400) fr.lines.splice(0, fr.lines.length - 400);
    if (fr.mode === 'uac' && /^Waiting/.test(fr.prog)) fr.prog = '';
  }
  if (m.progress) fr.prog = String(m.progress).slice(0, 200);
  else if (fr.prog === 'Starting…' && fr.lines.length) fr.prog = '';
  if (m.done) {
    const code = Number(m.code) || 0;
    const last = [...fr.lines].reverse().find((l) => l.trim() && !/^Stopped\.$/.test(l)) || '';
    if (fr.tweak) return tweakDone(sess, fr, code, code === 1223 ? 'Nobody clicked Yes on that PC' : last);
    const res = { id: fr.id, code, ms: Date.now() - fr.t0, summary: code === 1223 ? 'Nobody clicked Yes on that PC' : last, lines: fr.lines.slice(-200), t: Date.now() };
    sess.report.fixes.push(res);
    sess.fixRun = null;
    const ok = code === 0;
    toast(`${fixTitle(res.id)}: ${ok ? 'done' : code === -1 ? 'stopped' : 'did not finish'}`, ok ? 'ok' : 'bad');
    if (res.id === 'temp' || res.id === 'recycle') { sess.specsLoading = null; loadSpecs(true).catch(() => {}); }
    renderFixes();
    return;
  }
  renderFixRun();
}
function renderFixRun() {
  const fr = S?.fixRun;
  $('fixRun').classList.toggle('hidden', !fr);
  if (!fr) return;
  $('fixRunTitle').textContent = fixTitle(fr.id);
  $('fixRunProg').textContent = fr.prog || `${fmtDur(Date.now() - fr.t0)} · running`;
  const out = $('fixOut');
  const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 8;
  out.textContent = fr.lines.slice(-200).join('\n');
  out.classList.toggle('hidden', !fr.lines.length); // no empty black box before the first line arrives
  if (atEnd) out.scrollTop = out.scrollHeight;
  clearTimeout(renderFixRun.t);
  renderFixRun.t = setTimeout(() => { if (S?.fixRun === fr && !fr.prog) renderFixRun(); }, 1000);
}
function renderFixDone() {
  const list = S?.report?.fixes || [];
  $('fixDone').classList.toggle('hidden', !list.length);
  $('fixDone').innerHTML = list.length ? `<div class="fix-group-head">This session</div>` : '';
  for (const r of [...list].reverse()) {
    const ok = r.code === 0;
    const el = document.createElement('details');
    el.className = 'fix-res ' + (ok ? 'ok' : 'bad');
    el.innerHTML = `<summary>${icon(ok ? 'check' : 'alert')}<div><b>${esc(fixTitle(r.id))}</b><span class="muted tiny no-tr"></span></div><span class="muted tiny">${fmtDur(r.ms)}</span></summary><pre class="fix-out no-tr"></pre>`;
    el.querySelector('summary .no-tr').textContent = r.summary && r.code !== 1223 ? r.summary : T(r.summary || (ok ? 'Done' : `Exit code ${r.code}`));
    el.querySelector('pre').textContent = r.lines.join('\n');
    $('fixDone').append(el);
  }
}

// ---------------------------------------------------------------- Tweaks tab
// Windows settings on the other PC, read live and switched with fixed on/off fixes (tw-<id>-on|off
// in fixes.js). def: the Windows default, so "Changed" shows what someone changed.
const TWEAK_DEFS = [
  { id: 'ext', group: 'File Explorer', icon: 'file', title: 'File name extensions', desc: 'Shows .exe, .pdf and .docx at the end of names. Fake files are easy to spot.', def: false, explorer: true },
  { id: 'hidden', group: 'File Explorer', icon: 'eye', title: 'Hidden files and folders', desc: 'Shows what Windows hides, like the AppData folder.', def: false, explorer: true },
  { id: 'launchto', group: 'File Explorer', icon: 'monitor', title: 'Open File Explorer to This PC', desc: 'Drives and folders first, instead of Home.', def: false, explorer: true },
  { id: 'compact', group: 'File Explorer', icon: 'list', title: 'Compact view', desc: 'Less space between files, so more fit on the screen.', def: false, explorer: true, win11: true },
  { id: 'classicmenu', group: 'File Explorer', icon: 'more', title: 'Classic right-click menu', desc: 'The full menu right away, without "Show more options".', def: false, explorer: true, win11: true },
  { id: 'taskleft', group: 'Taskbar & Start', icon: 'windows', title: 'Taskbar icons on the left', desc: 'Start button in the corner, like Windows 10.', def: false, explorer: true, win11: true },
  { id: 'taskview', group: 'Taskbar & Start', icon: 'layers', title: 'Task View button', desc: 'The taskbar button that shows every open window.', def: true, explorer: true },
  { id: 'seconds', group: 'Taskbar & Start', icon: 'timer', title: 'Seconds on the taskbar clock', desc: 'Handy when timing something. Uses a little more power.', def: false, explorer: true },
  { id: 'endtask', group: 'Taskbar & Start', icon: 'stop', title: 'End task on right-click', desc: 'Right-click an app on the taskbar to close it, even when it hangs.', def: false, explorer: true, win11: true },
  { id: 'bing', group: 'Taskbar & Start', icon: 'search', title: 'Web results in Start search', desc: 'Bing results while searching the Start menu. Off keeps search on this PC.', def: true },
  { id: 'dark', group: 'Look', icon: 'moon', title: 'Dark mode', desc: 'Windows and apps in dark colours.', def: false },
  { id: 'transparency', group: 'Look', icon: 'palette', title: 'Transparency effects', desc: 'See-through taskbar and menus. Off is a little faster on old PCs.', def: true },
  { id: 'tips', group: 'Privacy & ads', icon: 'bell', title: 'Tips, suggestions and ads', desc: 'Suggested apps in Start, lock screen tips, "finish setting up" reminders, OneDrive ads.', def: true, explorer: true },
  { id: 'adid', group: 'Privacy & ads', icon: 'tag', title: 'Personalised ads in apps', desc: 'The advertising ID apps use to show ads based on what you do.', def: true },
  { id: 'recent', group: 'Privacy & ads', icon: 'history', title: 'Recent files in File Explorer', desc: 'Recently opened files and frequent folders on Home.', def: true, explorer: true },
  { id: 'mouseaccel', group: 'Mouse & keyboard', icon: 'mouse', title: 'Enhance pointer precision', desc: 'Mouse acceleration. Gamers and designers usually turn it off.', def: true },
  { id: 'stickykeys', group: 'Mouse & keyboard', icon: 'keyboard', title: 'Sticky Keys shortcut', desc: 'Pressing Shift five times opens Sticky Keys. Off stops that pop-up in games.', def: true },
  { id: 'gamemode', group: 'Gaming & speed', icon: 'gamepad', title: 'Game Mode', desc: 'Windows puts the game first while you play.', def: true },
  { id: 'gamedvr', group: 'Gaming & speed', icon: 'record', title: 'Background game recording', desc: 'Xbox Game Bar records clips while you play. Off can give more FPS.', def: true },
  { id: 'startupdelay', group: 'Gaming & speed', icon: 'rocket', title: 'Startup app delay', desc: 'Windows waits a few seconds before starting startup apps. Off: they start at once.', def: true },
  { id: 'hibernate', group: 'Power', icon: 'battery', title: 'Hibernation', desc: 'Off frees the space of hiberfil.sys (often several GB) and turns off Fast startup too.', def: true, admin: true },
  { id: 'faststartup', group: 'Power', icon: 'zap', title: 'Fast startup', desc: 'Off makes Shut down a real restart of Windows. Fixes many "only a restart helps" problems.', def: true, admin: true },
];
const TW = { q: '' };

async function loadTweaks(fresh) {
  const sess = S;
  if (!sess || !peerHas('tweaks')) return renderTweaks();
  if (sess.tweaks && !fresh) return renderTweaks();
  if (!sess.tweaksLoading) {
    sess.tweaksErr = false;
    sess.tweaksLoading = ask('tweaks', {}, 45000).then((r) => {
      if (S !== sess) return;
      if (r.platform) sess.peerPlatform ||= r.platform;
      sess.tweaks = { states: r.states || {}, na: Array.isArray(r.na) ? r.na : [], build: Number(r.build) || 0, t: Date.now() };
    }).catch(() => { if (S === sess) sess.tweaksErr = true; }).finally(() => {
      if (S !== sess) return;
      sess.tweaksLoading = null;
      if (dockTab === 'tweaks') renderTweaks();
    });
  }
  renderTweaks();
  return sess.tweaksLoading;
}

function renderTweaks() {
  const sess = S;
  const win = sess?.peerPlatform ? sess.peerPlatform === 'win32' : true;
  const tw = sess?.tweaks;
  const helper = sess?.peerHelper;
  $('twMode').className = 'fix-mode ' + (!win ? 'bad' : 'ok');
  $('twMode').innerHTML = !win
    ? `${icon('alert')}<span>Tweaks are for Windows PCs.</span>`
    // one sentence per text node, so each translates on its own
    : `${icon('sliders')}<span><b>Changes apply right away.</b> <span>Each one shows on that PC, in the list of what you're doing.</span> ${icon('refresh')} <span>Restarts File Explorer: the taskbar blinks once.</span>${helper === 'on' ? '' : ' <span>Settings marked Admin show a Windows prompt there.</span>'}</span>`;
  $('twLoading').classList.toggle('hidden', !(sess?.tweaksLoading && !tw));
  $('twRefresh').disabled = !!sess?.tweaksLoading || !win;
  const q = TW.q.trim().toLowerCase();
  const running = sess?.fixRun;
  const list = TWEAK_DEFS.filter((d) => !q || [d.title, d.desc, d.group, T(d.title), T(d.desc), T(d.group)].join(' ').toLowerCase().includes(q));
  const groups = [...new Set(list.map((d) => d.group))];
  if (sess?.tweaksErr && !tw) {
    const err = document.createElement('div');
    err.className = 'fs-empty';
    err.innerHTML = `${icon('alert')}<b>Couldn't read the settings on that PC</b><button class="btn ghost xs">${icon('refresh')} Try again</button>`;
    err.querySelector('button').onclick = () => loadTweaks(true);
    return $('twList').replaceChildren(err);
  }
  if (!list.length) {
    const none = document.createElement('div');
    none.className = 'fs-empty';
    none.innerHTML = `${icon('search')}<b>No setting matches</b>`;
    return $('twList').replaceChildren(none);
  }
  $('twList').replaceChildren(...groups.map((g) => {
    const box = document.createElement('div');
    box.className = 'fix-group';
    box.dataset.tone = GROUP_TONE[g] || 'blue';
    box.innerHTML = `<div class="fix-group-head">${esc(g)}</div>`;
    for (const d of list.filter((x) => x.group === g)) {
      const state = tw?.states?.[d.id];
      const na = !!tw?.na?.includes(d.id);
      const busy = running?.tweak === d.id;
      const changed = typeof state === 'boolean' && !na && state !== d.def;
      const el = document.createElement('div');
      el.className = 'fix tw' + (busy ? ' running' : '') + (na ? ' old' : '') + (changed ? ' changed' : '');
      const tags = [
        na ? `<span class="tag">${icon('info')}${d.win11 ? 'Not on this Windows version' : 'Not on this PC'}</span>` : '',
        d.admin ? `<span class="tag">${icon('shield')}Admin</span>` : '',
        d.explorer ? `<span class="tw-exp" title="Restarts File Explorer: the taskbar blinks once">${icon('refresh')}</span>` : '',
        changed ? '<span class="tw-changed">Changed from the Windows default</span>' : '',
      ].join('');
      el.innerHTML = `<span class="fix-ic">${icon(d.icon)}</span><div class="fix-text"><b>${esc(d.title)}</b><span class="muted tiny">${esc(d.desc)}</span>${tags ? `<span class="fix-meta">${tags}</span>` : ''}</div>
        ${busy ? '<span class="spinner"></span>' : ''}<input type="checkbox" class="switch">`;
      const sw = el.querySelector('input');
      sw.checked = state === true;
      sw.indeterminate = typeof state !== 'boolean';
      sw.disabled = !win || !tw || na || typeof state !== 'boolean' || !!running;
      sw.setAttribute('aria-label', d.title);
      sw.onchange = () => { const want = sw.checked; sw.checked = state === true; runTweak(d.id, want); };
      box.append(el);
    }
    return box;
  }));
}

async function runTweak(id, on) {
  const sess = S;
  const d = TWEAK_DEFS.find((x) => x.id === id);
  if (!sess || !d) return;
  if (!peerHas('tweaks')) return openDock('tweaks', true);
  if (sess.fixRun) return toast('Another fix is still running', 'bad');
  sess.fixRun = { id: `tw-${id}-${on ? 'on' : 'off'}`, tweak: id, on, run: null, lines: [], prog: 'Starting…', t0: Date.now() };
  renderTweaks();
  try {
    const r = await ask('fix', { fix: sess.fixRun.id }, 20000);
    if (S !== sess || !sess.fixRun) return;
    sess.fixRun.run ||= r.run;
    sess.fixRun.mode = r.mode;
    if (r.mode === 'uac') toast('Waiting for someone at that PC to click Yes on the Windows prompt…');
  } catch (e) {
    if (S !== sess) return;
    sess.fixRun = null;
    renderTweaks();
    toast(`Couldn't change ${d.title}`, 'bad');
  }
}

function tweakDone(sess, fr, code, summary) {
  sess.fixRun = null;
  sess.report.tweaks.push({ id: fr.id, code, summary, t: Date.now() });
  const d = TWEAK_DEFS.find((x) => x.id === fr.tweak);
  if (code === 0 && sess.tweaks) sess.tweaks.states[fr.tweak] = fr.on; // shown at once; read back below
  if (code === 0) toast(fixTitle(fr.id), 'ok');
  else toast(code === 1223 ? 'Nobody clicked Yes on that PC' : `${d?.title || 'Setting'}: did not finish`, 'bad');
  if (code !== 0 && summary && code !== 1223) console.warn('tweak', fr.id, summary);
  loadTweaks(true);
  if (dockTab === 'fixes') renderFixes();
}

// ---------------------------------------------------------------- Files tab
const FS = { path: null, parent: null, items: [], sel: new Set(), back: [], anchor: -1, places: null, sep: '\\', shown: 600 };
const EXT_ICON = [
  [/\.(png|jpe?g|gif|bmp|webp|heic|ico|svg|tiff?)$/i, 'image'],
  [/\.(mp4|mkv|avi|mov|wmv|webm|m4v)$/i, 'video'],
  [/\.(mp3|wav|flac|m4a|aac|ogg|wma)$/i, 'music'],
  [/\.(zip|rar|7z|tar|gz|bz2|xz|cab|iso)$/i, 'archive'],
  [/\.(exe|msi|bat|cmd|ps1|lnk|appx|msix)$/i, 'app'],
  [/\.(txt|log|md|docx?|pdf|rtf|odt|xlsx?|csv|pptx?|ini|cfg|json|xml)$/i, 'doc'],
];
const fileIcon = (it) => (it.d ? 'folder' : EXT_ICON.find(([re]) => re.test(it.n))?.[1] || 'file');
async function fsGo(path, push = true) {
  const sess = S;
  if (!peerHas('fs')) return;
  $('fsStatus').textContent = 'Loading…';
  $('dock-files').classList.add('loading');
  try {
    const r = await ask('ls', { path }, 45000);
    if (S !== sess) return;
    if (push && FS.path != null && FS.path !== r.path) FS.back.push(FS.path);
    if (FS.back.length > 50) FS.back.shift();
    Object.assign(FS, { path: r.path, parent: r.parent, items: r.items || [], places: r.path ? null : r, sep: r.sep || FS.sep, shown: 600, anchor: -1 });
    if (r.sep) FS.sep = r.sep;
    FS.sel.clear();
    renderFS();
  } catch (e) {
    if (S !== sess) return;
    $('fsStatus').textContent = '';
    toast(`Couldn't open ${path || 'This PC'}${e.message && !/timeout|offline/.test(e.message) ? ': ' + e.message : ''}`, 'bad');
  } finally { $('dock-files').classList.remove('loading'); }
}
function crumbs(p) {
  const out = [{ label: 'This PC', p: '' }];
  if (!p) return out;
  if (FS.sep === '\\') {
    const unc = p.startsWith('\\\\');
    const parts = p.split('\\').filter(Boolean);
    let acc = '';
    parts.forEach((x, i) => {
      if (unc) acc = i === 0 ? '\\\\' + x : acc + '\\' + x;
      else acc = i === 0 ? x + '\\' : acc.replace(/\\$/, '') + '\\' + x;
      out.push({ label: x, p: acc });
    });
  } else {
    out.push({ label: '/', p: '/' });
    let acc = '';
    for (const x of p.split('/').filter(Boolean)) { acc += '/' + x; out.push({ label: x, p: acc }); }
  }
  return out;
}
const PLACE_ICON = { desktop: 'monitor', documents: 'doc', downloads: 'download', pictures: 'image', music: 'music', videos: 'video' };
const PLACE_NAME = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads', pictures: 'Pictures', music: 'Music', videos: 'Videos' };
// The path bar. When the path is too long for it, the first folders after "This PC" fold into
// one "…" crumb (like Explorer), so the folder you're in always shows in full.
function renderCrumbs() {
  const box = $('fsCrumbs');
  const cr = crumbs(FS.path);
  const kids = cr.map((c, i) => {
    const b = document.createElement('button');
    b.className = 'crumb' + (i === cr.length - 1 ? ' here' : '');
    b.textContent = c.label;
    b.title = c.p || 'This PC';
    b.onclick = () => fsGo(c.p);
    return b;
  });
  box.replaceChildren(...kids);
  box.classList.add('measure');
  if (kids.length > 2 && box.scrollWidth > box.clientWidth + 1) {
    const more = document.createElement('button');
    more.className = 'crumb more';
    more.textContent = '…';
    box.insertBefore(more, kids[1]);
    let i = 1;
    while (i < kids.length - 1 && box.scrollWidth > box.clientWidth + 1) kids[i++].remove();
    const to = cr[i - 1].p;
    more.title = to;
    more.onclick = () => fsGo(to);
  }
  box.classList.remove('measure');
  box.scrollLeft = 1e6;
}
let crumbsWidth = 0;
new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w && w !== crumbsWidth) { crumbsWidth = w; renderCrumbs(); }
}).observe(document.getElementById('fsCrumbs'));
function renderFS() {
  dockSub();
  renderCrumbs();
  $('fsUp').disabled = FS.path === '' || FS.path == null;
  $('fsBack').disabled = !FS.back.length;
  const list = $('fsList');
  if (FS.places) {
    list.classList.add('places');
    const pl = FS.places;
    list.innerHTML = `<div class="fs-group">Folders</div><div class="fs-places"></div><div class="fs-group">Drives</div><div class="fs-drives"></div>`;
    list.querySelector('.fs-places').replaceChildren(...(pl.places || []).map((x) => {
      const b = document.createElement('button');
      b.className = 'fs-place';
      b.innerHTML = `${icon(PLACE_ICON[x.k] || 'folder')}<span class="tr-ok">${esc(PLACE_NAME[x.k] || x.k)}</span>`;
      b.title = x.p;
      b.onclick = () => fsGo(x.p);
      return b;
    }));
    list.querySelector('.fs-drives').replaceChildren(...(pl.drives || []).map((d) => {
      const b = document.createElement('button');
      b.className = 'fs-drive';
      const pct = d.size ? 1 - d.free / d.size : 0;
      b.innerHTML = `${icon('disk')}<div><b>${esc(d.p.replace(/\\$/, '') || d.p)}</b><div class="bar ${d.free / d.size < 0.1 ? 'bad' : ''}"><div></div></div><span class="muted tiny">${esc(gb(d.free))} free of ${esc(gb(d.size))}</span></div>`;
      b.querySelector('.bar > div').style.width = Math.round(pct * 100) + '%';
      b.onclick = () => fsGo(d.p);
      return b;
    }));
    $('fsStatus').textContent = '';
    fsButtons();
    return;
  }
  list.classList.remove('places');
  const items = FS.items;
  const shown = items.slice(0, FS.shown);
  const frag = document.createDocumentFragment();
  shown.forEach((it, i) => {
    const el = document.createElement('div');
    el.className = 'fs-row' + (FS.sel.has(i) ? ' sel' : '') + (/^[.$]/.test(it.n) ? ' dim' : '');
    el.dataset.i = String(i);
    el.innerHTML = `${icon(fileIcon(it))}<span class="fs-name"></span><span class="fs-size">${it.d ? '' : fmtBytes(it.s)}</span><span class="fs-date">${it.m ? fmtDate(it.m) : ''}</span>`;
    el.querySelector('.fs-name').textContent = it.n;
    el.title = it.n;
    frag.append(el);
  });
  if (items.length > FS.shown) {
    const more = document.createElement('button');
    more.className = 'fs-more';
    more.textContent = `Show ${items.length - FS.shown} more`;
    more.onclick = () => { FS.shown += 2000; renderFS(); };
    frag.append(more);
  }
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'fs-empty tr-ok';
    e.textContent = 'This folder is empty';
    frag.append(e);
  }
  list.replaceChildren(frag);
  fsStatus();
  fsButtons();
}
const fmtDate = (t) => {
  const d = new Date(t), now = new Date(), lang = document.documentElement.lang || 'en';
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString(lang, d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
};
function fsStatus() {
  const n = FS.items.length, sel = [...FS.sel].map((i) => FS.items[i]).filter(Boolean);
  const bytes = sel.reduce((a, x) => a + (x.d ? 0 : x.s), 0);
  $('fsStatus').textContent = sel.length ? `${sel.length} selected${bytes ? ' · ' + fmtBytes(bytes) : ''}` : `${n} item${n === 1 ? '' : 's'}`;
}
function fsButtons() {
  const n = FS.sel.size, inDir = !!FS.path;
  $('fsDownload').disabled = !n;
  $('fsRename').disabled = n !== 1;
  $('fsOpen').disabled = n !== 1;
  $('fsDelete').disabled = !n;
  $('fsUpload').disabled = !inDir;
  $('fsNew').disabled = !inDir;
}
function fsSelect(i, e) {
  if (e?.shiftKey && FS.anchor >= 0) {
    if (!e.ctrlKey) FS.sel.clear();
    const [a, b] = [Math.min(FS.anchor, i), Math.max(FS.anchor, i)];
    for (let k = a; k <= b; k++) FS.sel.add(k);
  } else if (e?.ctrlKey || e?.metaKey) {
    if (FS.sel.has(i)) FS.sel.delete(i); else FS.sel.add(i);
    FS.anchor = i;
  } else {
    FS.sel.clear();
    FS.sel.add(i);
    FS.anchor = i;
  }
  $('fsList').querySelectorAll('.fs-row').forEach((el) => el.classList.toggle('sel', FS.sel.has(+el.dataset.i)));
  fsStatus();
  fsButtons();
}
const selNames = () => [...FS.sel].sort((a, b) => a - b).map((i) => FS.items[i]?.n).filter(Boolean);
function fsOpenItem(i) {
  const it = FS.items[i];
  if (!it) return;
  if (it.d) fsGo(joinPath(FS.path, it.n));
  else fsDownload([it.n]);
}
const joinPath = (dir, name) => (dir.endsWith(FS.sep) ? dir + name : dir + FS.sep + name);
async function fsDownload(names = selNames()) {
  const sess = S;
  if (!names.length || !FS.path) return;
  const pull = randHex(6);
  (sess.pulls ||= new Set()).add(pull);
  try {
    const r = await ask('pull', { path: FS.path, names, pull }, 120000);
    if (S !== sess) return;
    if (!r.count) { sess.pulls.delete(pull); toast('Nothing to download: those folders are empty', 'bad'); }
  } catch (e) {
    sess.pulls?.delete(pull);
    toast(`Couldn't download${e.message && e.message !== 'timeout' ? ': ' + e.message : ''}`, 'bad');
  }
}
async function fsUpload(list, dest = FS.path) {
  if (!list.length || !S?.connected || !dest) return;
  const paths = list.map((f) => window.nova.pathForFile(f));
  const items = paths.every(Boolean) ? await expandPaths(paths) : list.map((f) => ({ rel: f.name, size: f.size, file: f }));
  if (!items.some((f) => !f.dir)) return toast('Nothing to send', 'bad');
  S.report.uploaded += items.filter((f) => !f.dir).length;
  sendFiles('upload', items, { dest }).catch((err) => toast('Upload failed: ' + err.message, 'bad'));
}
function fsRenameUI() {
  const [i] = [...FS.sel];
  const it = FS.items[i];
  const row = $('fsList').querySelector(`.fs-row[data-i="${i}"]`);
  if (!it || !row) return;
  const span = row.querySelector('.fs-name');
  const input = document.createElement('input');
  input.className = 'fs-edit';
  input.value = it.n;
  span.replaceWith(input);
  const dot = it.d ? -1 : it.n.lastIndexOf('.');
  input.focus();
  input.setSelectionRange(0, dot > 0 ? dot : it.n.length);
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const to = input.value.trim();
    if (!save || !to || to === it.n) { input.replaceWith(span); $('fsList').focus(); return; }
    try { await ask('rename', { path: FS.path, name: it.n, to }); await fsGo(FS.path, false); }
    catch (e) { toast(e.message === 'exists' ? `${to} already exists` : `Couldn't rename ${it.n}`, 'bad'); input.replaceWith(span); }
    $('fsList').focus();
  };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
}
function fsNewFolderUI() {
  if (!FS.path) return;
  const row = document.createElement('div');
  row.className = 'fs-row sel';
  row.innerHTML = `${icon('folder')}<input class="fs-edit" value="New folder">`;
  $('fsList').prepend(row);
  $('fsList').scrollTop = 0;
  const input = row.querySelector('input');
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    row.remove();
    if (!save || !name) return;
    try { await ask('mkdir', { path: FS.path, name }); await fsGo(FS.path, false); const i = FS.items.findIndex((x) => x.n === name); if (i >= 0) fsSelect(i); }
    catch (e) { toast(`Couldn't create ${name}${e.message === 'bad name' ? ': that name isn\'t allowed' : ''}`, 'bad'); }
    $('fsList').focus();
  };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
}
async function fsDelete() {
  const names = selNames();
  if (!names.length) return;
  try {
    const r = await ask('trash', { path: FS.path, names }, 60000);
    toast(`Moved ${r.ok} item${r.ok === 1 ? '' : 's'} to the Recycle Bin on that PC${r.failed ? `, ${r.failed} couldn't be` : ''}`, r.failed ? 'bad' : 'ok');
  } catch { toast(`Couldn't delete ${listNames(names)}`, 'bad'); }
  fsGo(FS.path, false);
}
async function fsOpenRemote() {
  const [n] = selNames();
  if (!n) return;
  try { await ask('open', { path: FS.path, name: n }); toast(`Opened ${n} on that PC`, 'ok'); closeDock(); }
  catch { toast(`Couldn't open ${n}`, 'bad'); }
}
function initFiles() {
  const list = $('fsList');
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.fs-row[data-i]');
    if (row) fsSelect(+row.dataset.i, e);
    else if (e.target === list) { FS.sel.clear(); renderFS(); }
  });
  list.addEventListener('dblclick', (e) => { const row = e.target.closest('.fs-row[data-i]'); if (row) fsOpenItem(+row.dataset.i); });
  list.addEventListener('keydown', (e) => {
    if (e.target !== list || FS.places) return;
    const n = Math.min(FS.items.length, FS.shown);
    const cur = FS.anchor;
    const move = (to) => { e.preventDefault(); if (n) { fsSelect(Math.max(0, Math.min(n - 1, to)), e.shiftKey ? e : null); list.querySelector(`.fs-row[data-i="${FS.anchor}"]`)?.scrollIntoView({ block: 'nearest' }); } };
    if (e.key === 'ArrowDown') move(cur + 1);
    else if (e.key === 'ArrowUp') move(cur < 0 ? 0 : cur - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(n - 1);
    else if (e.key === 'Enter' && FS.sel.size === 1) { e.preventDefault(); fsOpenItem([...FS.sel][0]); }
    else if (e.key === 'Enter' && FS.sel.size > 1) { e.preventDefault(); fsDownload(); }
    else if (e.key === 'Backspace') { e.preventDefault(); if (FS.parent != null) fsGo(FS.parent || ''); }
    else if (e.key === 'F2' && FS.sel.size === 1) { e.preventDefault(); fsRenameUI(); }
    else if (e.key === 'Delete' && FS.sel.size) { e.preventDefault(); armBtn($('fsDelete'), 'Delete?', fsDelete); }
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); FS.sel = new Set(FS.items.map((_x, i) => i).slice(0, n)); renderFS(); }
  });
  $('fsBack').onclick = () => { const p = FS.back.pop(); if (p != null) fsGo(p, false); };
  $('fsUp').onclick = () => { if (FS.path) fsGo(FS.parent || '', true); };
  $('fsRefresh').onclick = () => fsGo(FS.path ?? '', false);
  $('fsDownload').onclick = () => fsDownload();
  $('fsUpload').onclick = () => $('fsPick').click();
  $('fsPick').onchange = (e) => { const l = [...e.target.files]; e.target.value = ''; fsUpload(l); };
  $('fsNew').onclick = fsNewFolderUI;
  $('fsRename').onclick = fsRenameUI;
  $('fsOpen').onclick = fsOpenRemote;
  $('fsDelete').onclick = (e) => armBtn(e.currentTarget, `Delete ${FS.sel.size}?`, fsDelete);
  // drag files from this PC onto the list: upload into the open folder
  const pane = $('dock-files');
  let depth = 0;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  pane.addEventListener('dragenter', (e) => { if (!isFiles(e) || !FS.path) return; e.preventDefault(); depth++; $('fsDrop').classList.remove('hidden'); });
  pane.addEventListener('dragover', (e) => { if (isFiles(e) && FS.path) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  pane.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('fsDrop').classList.add('hidden'); } });
  pane.addEventListener('drop', (e) => {
    depth = 0;
    $('fsDrop').classList.add('hidden');
    if (!isFiles(e) || !FS.path) return;
    e.preventDefault();
    fsUpload([...e.dataTransfer.files]);
  });
}

// ---------------------------------------------------------------- session report
function reportText(sess, endT) {
  const L = [];
  const end = endT || Date.now();
  const start = sess.startedAt || sess.started || end;
  const name = sessions().find((x) => x.id === sess.peer)?.alias || sess.peerName || T('Remote desk');
  const lang = document.documentElement.lang || undefined;
  L.push(T('NovaDesk session report'), `${name} · ${fmtId(sess.peer)}`, `${new Date(start).toLocaleString(lang)} · ${fmtDur(end - start)}`, '');
  if (sess.specs) { L.push(T('PC'), specsText(sess), ''); }
  const r = sess.report;
  if (r.health?.length) L.push(T('Found when connecting'), ...r.health.map((x) => `- ${T(x)}`), '');
  if (r.fixes.length) {
    L.push(T('Fixes'));
    for (const f of r.fixes) L.push(`- ${T(fixTitle(f.id))}: ${T(f.code === 0 ? 'done' : f.code === -1 ? 'stopped' : 'did not finish')} (${fmtDur(f.ms)})${f.summary ? ' · ' + (f.code === 1223 ? T(f.summary) : f.summary) : ''}`);
    L.push('');
  }
  if (r.tweaks?.length) L.push(T('Windows settings'), ...r.tweaks.map((x) => `- ${T(fixTitle(x.id))}${x.code === 0 ? '' : ' · ' + T('did not finish')}`), '');
  if (r.uninstalled?.length) L.push(T('Programs uninstalled'), ...r.uninstalled.map((x) => `- ${x.name} · ${T(x.gone ? 'removed' : 'uninstaller opened')}`), '');
  if (r.ended.length) L.push(T('Apps closed'), ...[...new Set(r.ended)].map((x) => `- ${x}`), '');
  if (r.startup.length) L.push(T('Startup apps'), ...r.startup.map((x) => `- ${T(x)}`), '');
  if (r.downloaded || r.uploaded || r.sent) L.push(T('Files'), ...[r.sent && T(`- Sent to the Desktop: ${r.sent}`), r.uploaded && T(`- Uploaded: ${r.uploaded}`), r.downloaded && T(`- Downloaded: ${r.downloaded}`)].filter(Boolean), '');
  const talk = r.calls + (sess.call?.on ? end - sess.call.on : 0);
  if (talk) L.push(T(`Voice call: ${fmtDur(talk)}`), '');
  const notes = sessions().find((x) => x.id === sess.peer)?.notes;
  if (notes) L.push(T('Notes'), notes, '');
  const me = T('Me');
  const chat = [...$('chatLog').querySelectorAll('.msg')].map((m) => `${m.classList.contains('mine') ? me : name}: ${m.querySelector('.bubble')?.textContent || ''}`);
  if (chat.length) L.push(T('Chat'), ...chat.slice(-100), '');
  return L.join('\n').trim().slice(0, 30000);
}
function showReport(text, title) {
  $('reportText').textContent = text;
  $('reportTitle').textContent = title || 'Session report';
  $('reportDlg').classList.remove('hidden');
  $('reportCopy').onclick = () => { navigator.clipboard.writeText(text); toast('Report copied', 'ok'); };
  $('reportSave').onclick = async () => {
    const r = await window.nova.saveReport((title || 'NovaDesk report') + ' ' + new Date().toISOString().slice(0, 10), text);
    if (r?.ok) toast('Report saved', 'ok');
  };
}

// ---------------------------------------------------------------- session start / end
// Viewer: once the control channel is open.
function dockStart(sess) {
  sess.report = { fixes: [], tweaks: [], uninstalled: [], ended: [], startup: [], health: null, downloaded: 0, uploaded: 0, sent: 0, calls: 0 };
  sess.diag = {};
  Object.assign(FS, { path: null, parent: null, items: [], back: [], places: null });
  FS.sel.clear();
  PC.cpu = []; PC.ram = [];
  // Read the other PC's specs in the background: the PC tab then opens instantly
  if (peerHas('sys')) setTimeout(() => { if (S === sess) loadSpecs(false).catch(() => {}); }, 1500);
  for (const k of ['pc', 'fixes', 'tweaks', 'files']) document.querySelector(`.tb-seg [data-dock="${k}"]`)?.classList.toggle('old', !peerHas(DOCK[k].cap));
  if (dockTab) openDock(dockTab, true);
}
function dockEnd(sess) {
  dropAsks(sess);
  clearInterval(sess.liveKeep);
  clearInterval(sess.liveTimer);
  if (sess.role === 'host') {
    window.nova.sys.idle();
    if (sess.fixRuns) for (const run of sess.fixRuns.keys()) window.nova.sys.fixStop(run);
  }
}

function initDock() {
  document.querySelectorAll('.tb-seg [data-dock]').forEach((b) => (b.onclick = () => openDock(b.dataset.dock)));
  $('dockClose').onclick = closeDock;
  $('procSearch').addEventListener('input', renderProcs);
  document.querySelectorAll('.seg-mini [data-sort]').forEach((b) => (b.onclick = () => { PC.sort = b.dataset.sort; syncSort(); renderProcs(); }));
  $('pcCopy').onclick = () => { if (S?.specs) { navigator.clipboard.writeText(specsText(S)); toast('Specs copied', 'ok'); } };
  let notesT = null;
  $('pcNotes').addEventListener('input', () => {
    clearTimeout(notesT);
    $('notesSaved').textContent = '';
    const sess = S;
    notesT = setTimeout(() => {
      if (!sess) return;
      const v = $('pcNotes').value.slice(0, 4000);
      if (sessions().some((x) => x.id === sess.peer)) editSession(sess.peer, { notes: v });
      else upsertSession(sess.peer, { name: sess.peerName, notes: v });
      $('notesSaved').textContent = 'Saved';
    }, 500);
  });
  $('twSearch').addEventListener('input', () => { TW.q = $('twSearch').value; renderTweaks(); });
  $('netTest').onclick = () => netTest();
  $('appsSearch').addEventListener('input', () => { DIAG.q = $('appsSearch').value; DIAG.shown = 60; renderApps(); });
  document.querySelectorAll('#appsSort [data-asort]').forEach((b) => (b.onclick = () => {
    DIAG.sort = b.dataset.asort;
    document.querySelectorAll('#appsSort [data-asort]').forEach((x) => x.classList.toggle('on', x === b));
    renderApps();
  }));
  $('twRefresh').onclick = () => loadTweaks(true);
  $('fixStop').onclick = () => { const fr = S?.fixRun; if (fr?.run) { sendCtl({ t: 'q', id: 'stop', op: 'fix-stop', run: fr.run }); fr.prog = 'Stopping…'; renderFixRun(); } };
  document.querySelectorAll('#quickReplies .chip').forEach((c) => (c.onclick = () => { $('chatInput').value = c.textContent; sendChat($('chatInput')); }));
  $('tbReport').onclick = () => { if (S?.role === 'viewer' && S.report) showReport(reportText(S), (sessions().find((x) => x.id === S.peer)?.alias || S.peerName || fmtId(S.peer)) + ' · ' + new Date().toLocaleDateString(document.documentElement.lang || undefined)); };
  $('reportClose').onclick = () => $('reportDlg').classList.add('hidden');
  initFiles();
  initHostFixEvents();
}
