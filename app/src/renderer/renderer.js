'use strict';
// NovaDesk renderer: talks to the ID server, runs the WebRTC session as host or viewer.

const $ = (id) => document.getElementById(id);
const fmtId = (id) => String(id || '').replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
const cleanId = (s) => String(s || '').replace(/\D/g, '');
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

function genPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(8));
  return [...r].map((b) => abc[b % abc.length]).join('');
}

async function hmac(password, nonce) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(nonce)));
}

// ---------------------------------------------------------------- state
let cfg = null;
let myId = null;
let sessionPassword = genPassword();
let ws = null;
let wsRetry = 0;
let inputSupported = false;

// one session at a time
let S = null; // { role: 'viewer'|'host', peer, pc, ... }
const failed = { count: 0, until: 0 }; // brute-force lockout on the host side

// ---------------------------------------------------------------- server link
function setStatus(state, text) {
  $('dot').className = 'dot ' + (state === 'on' ? 'on' : state === 'off' ? 'off' : '');
  $('statusText').textContent = text;
}

function connectServer() {
  try { ws?.close(); } catch {}
  setStatus('wait', 'Connecting to server…');
  let sock;
  try { sock = new WebSocket(cfg.serverUrl); } catch (e) {
    setStatus('off', 'Bad server address: ' + cfg.serverUrl);
    return;
  }
  ws = sock;
  sock.onopen = () => {
    wsRetry = 0;
    sock.send(JSON.stringify({ type: 'register', id: cfg.id || null, key: cfg.deviceKey }));
  };
  sock.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'registered') {
      myId = m.id;
      $('myId').textContent = fmtId(myId);
      setStatus('on', 'Ready');
      if (cfg.id !== myId) window.nova.setConfig({ id: myId }).then((c) => (cfg = c));
    } else if (m.type === 'relay') {
      onSignal(m.from, m.data);
    } else if (m.type === 'relay-failed') {
      if (S && S.peer === m.to && S.role === 'viewer') endSession('That ID is offline.');
    } else if (m.type === 'error' && m.error === 'replaced') {
      setStatus('off', 'This ID was opened somewhere else');
      wsRetry = -1;
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    if (wsRetry < 0) return;
    setStatus('off', 'Server offline, retrying…');
    const delay = Math.min(15000, 1000 * 2 ** wsRetry++);
    setTimeout(() => { if (ws === sock) connectServer(); }, delay);
  };
}

function signal(to, data) {
  if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'relay', to, data }));
}

// ---------------------------------------------------------------- signaling protocol
// viewer -> hello
// host   -> challenge {nonce} | busy
// viewer -> auth {mac|null}            (null = ask the host's user)
// host   -> waiting | auth-fail {reason} | (offer)
// both   -> offer/answer/ice, bye
async function onSignal(from, d) {
  if (!d || typeof d !== 'object') return;

  // ---- host side
  if (d.kind === 'hello') {
    if (S) return signal(from, { kind: 'busy' });
    const nonce = randHex(16);
    S = { role: 'host', peer: from, nonce, stage: 'auth', pc: null, iceQueue: [] };
    S.timer = setTimeout(() => { if (S?.stage === 'auth') endSession(); }, 30000);
    return signal(from, { kind: 'challenge', nonce });
  }
  if (!S || S.peer !== from) return; // ignore strangers mid-session

  if (S.role === 'host') {
    if (d.kind === 'auth' && S.stage === 'auth') {
      if (Date.now() < failed.until) {
        signal(from, { kind: 'auth-fail', reason: 'locked' });
        return endSession();
      }
      if (d.mac) {
        const ok = [sessionPassword, cfg.permanentPassword].filter(Boolean);
        for (const p of ok) if ((await hmac(p, S.nonce)) === d.mac) return startHosting();
        if (++failed.count >= 5) { failed.until = Date.now() + 60000; failed.count = 0; }
        signal(from, { kind: 'auth-fail', reason: 'wrong-password' });
        return endSession();
      }
      S.stage = 'ask';
      signal(from, { kind: 'waiting' });
      return askUser(from);
    }
    if (d.kind === 'answer' && S.pc) {
      await S.pc.setRemoteDescription(d.sdp);
      for (const c of S.iceQueue.splice(0)) await S.pc.addIceCandidate(c).catch(() => {});
      return;
    }
  }

  // ---- viewer side
  if (S.role === 'viewer') {
    if (d.kind === 'busy') return endSession('The remote PC is already in a session.');
    if (d.kind === 'challenge') {
      const mac = S.password ? await hmac(S.password, d.nonce) : null;
      setViewerMsg(mac ? 'Checking password…' : 'Waiting for the remote user to accept…');
      return signal(from, { kind: 'auth', mac });
    }
    if (d.kind === 'waiting') return setViewerMsg('Waiting for the remote user to accept…');
    if (d.kind === 'auth-fail') {
      const why = { 'wrong-password': 'Wrong password.', denied: 'The remote user denied the request.', locked: 'Too many wrong passwords. Try again in a minute.' };
      return endSession(why[d.reason] || 'Connection refused.');
    }
    if (d.kind === 'offer') return viewerAnswer(d.sdp);
  }

  if (d.kind === 'ice' && d.candidate) {
    if (S.pc && S.pc.remoteDescription) await S.pc.addIceCandidate(d.candidate).catch(() => {});
    else S.iceQueue.push(d.candidate);
  }
  if (d.kind === 'bye') endSession(S.role === 'viewer' ? 'The remote PC ended the session.' : null);
}

// ---------------------------------------------------------------- incoming prompt
function askUser(from) {
  $('askFrom').textContent = fmtId(from);
  $('askDlg').classList.remove('hidden');
  window.nova.attention();
  clearTimeout(S.timer);
  S.timer = setTimeout(() => answerAsk(false), 30000);
}
function answerAsk(accept) {
  $('askDlg').classList.add('hidden');
  if (!S || S.role !== 'host' || S.stage !== 'ask') return;
  clearTimeout(S.timer);
  if (accept) startHosting();
  else { signal(S.peer, { kind: 'auth-fail', reason: 'denied' }); endSession(); }
}

// ---------------------------------------------------------------- WebRTC common
function newPeer() {
  const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
  const peer = S.peer;
  pc.onicecandidate = (e) => { if (e.candidate) signal(peer, { kind: 'ice', candidate: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    if (!S || S.pc !== pc) return;
    if (pc.connectionState === 'failed') endSession('Connection lost. If this keeps happening, add a TURN server in Settings.');
    if (pc.connectionState === 'disconnected') {
      clearTimeout(S.dropTimer);
      S.dropTimer = setTimeout(() => { if (S?.pc === pc && pc.connectionState !== 'connected') endSession('Connection lost.'); }, 8000);
    }
  };
  return pc;
}

const QUALITY = {
  balanced: { maxBitrate: 8_000_000, degradationPreference: 'balanced', hint: 'detail' },
  smooth: { maxBitrate: 6_000_000, degradationPreference: 'maintain-framerate', hint: 'motion' },
  sharp: { maxBitrate: 20_000_000, degradationPreference: 'maintain-resolution', hint: 'text' },
};

async function applyQuality(name) {
  const q = QUALITY[name] || QUALITY.balanced;
  if (!S?.videoSender) return;
  const track = S.videoSender.track;
  if (track) track.contentHint = q.hint;
  const p = S.videoSender.getParameters();
  if (!p.encodings?.length) p.encodings = [{}];
  p.encodings[0].maxBitrate = q.maxBitrate;
  p.encodings[0].maxFramerate = 60;
  p.degradationPreference = q.degradationPreference;
  await S.videoSender.setParameters(p).catch((e) => console.warn('setParameters', e));
}

// ---------------------------------------------------------------- HOST
async function startHosting() {
  clearTimeout(S.timer);
  S.stage = 'live';
  const peer = S.peer;
  let stream;
  try {
    const opts = { video: { frameRate: { ideal: 60, max: 60 } } };
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ ...opts, audio: window.nova.platform === 'win32' });
    } catch {
      stream = await navigator.mediaDevices.getDisplayMedia(opts);
    }
  } catch (e) {
    signal(peer, { kind: 'auth-fail', reason: 'capture' });
    return endSession();
  }
  if (!S || S.peer !== peer) { stream.getTracks().forEach((t) => t.stop()); return; }
  S.stream = stream;

  const pc = (S.pc = newPeer());
  const vtrack = stream.getVideoTracks()[0];
  vtrack.contentHint = 'detail';
  const vt = pc.addTransceiver(vtrack, { direction: 'sendonly', streams: [stream] });
  S.videoSender = vt.sender;
  // Prefer H.264 (hardware encoders on most GPUs), then VP9/VP8.
  try {
    const caps = RTCRtpSender.getCapabilities('video').codecs;
    const rank = (c) => (/h264/i.test(c.mimeType) ? 0 : /vp9/i.test(c.mimeType) ? 1 : /vp8/i.test(c.mimeType) ? 2 : 3);
    vt.setCodecPreferences([...caps].sort((a, b) => rank(a) - rank(b)));
  } catch {}
  for (const at of stream.getAudioTracks()) pc.addTransceiver(at, { direction: 'sendonly', streams: [stream] });

  const inputCh = pc.createDataChannel('input', { ordered: true });
  inputCh.onmessage = (e) => {
    if (!$('allowInput').checked) return;
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    window.nova.sendInput(ev);
  };
  const ctl = (S.ctl = pc.createDataChannel('ctl', { ordered: true }));
  ctl.onmessage = (e) => onCtl(e.data);
  ctl.onopen = () => startClipboardSync();

  await applyQuality('balanced');
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  signal(peer, { kind: 'offer', sdp: pc.localDescription.toJSON() });

  // show the "being controlled" screen
  $('hostPeer').textContent = fmtId(peer);
  showScreen('hosting');
  window.nova.attention();
  startStats();
}

// ---------------------------------------------------------------- VIEWER
function connectTo(idRaw, password) {
  const id = cleanId(idRaw);
  $('homeMsg').textContent = '';
  if (!/^\d{9}$/.test(id)) return ($('homeMsg').textContent = 'Enter a 9-digit ID.');
  if (id === myId) return ($('homeMsg').textContent = "That's this PC's own ID.");
  if (ws?.readyState !== 1 || !myId) return ($('homeMsg').textContent = 'Not connected to the ID server.');
  if (S) return ($('homeMsg').textContent = 'A session is already active.');

  S = { role: 'viewer', peer: id, password, pc: null, iceQueue: [], pressed: new Set() };
  S.timer = setTimeout(() => { if (S?.role === 'viewer' && !S.connected && S.stage !== 'waiting') endSession('No answer from the remote PC.'); }, 20000);
  $('tbId').textContent = fmtId(id);
  $('stats').textContent = '—';
  $('viewerOverlay').classList.remove('hidden');
  setViewerMsg('Connecting to ' + fmtId(id) + '…');
  showScreen('viewer');
  signal(id, { kind: 'hello' });
  saveRecent(id);
}

function setViewerMsg(t) {
  $('viewerMsg').textContent = t;
  if (S?.role === 'viewer' && /accept/.test(t)) { S.stage = 'waiting'; clearTimeout(S.timer); }
}

async function viewerAnswer(sdp) {
  clearTimeout(S.timer);
  setViewerMsg('Starting stream…');
  const pc = (S.pc = newPeer());
  const video = $('video');
  pc.ontrack = (e) => {
    if (video.srcObject !== e.streams[0]) video.srcObject = e.streams[0];
  };
  pc.ondatachannel = (e) => {
    if (e.channel.label === 'input') S.input = e.channel;
    if (e.channel.label === 'ctl') {
      S.ctl = e.channel;
      e.channel.onmessage = (m) => onCtl(m.data);
      e.channel.onopen = () => { startClipboardSync(); sendCtl({ t: 'quality', v: $('quality').value }); };
    }
  };
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected' && S?.pc === pc) {
      S.connected = true;
      $('viewerOverlay').classList.add('hidden');
      $('stage').focus();
      startStats();
    }
  });
  await pc.setRemoteDescription(sdp);
  for (const c of S.iceQueue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  signal(S.peer, { kind: 'answer', sdp: pc.localDescription.toJSON() });
}

// ---- input capture (viewer)
function sendInput(ev) {
  if (S?.input?.readyState === 'open') S.input.send(JSON.stringify(ev));
}

function videoPoint(e) {
  // Map a mouse position on the letterboxed <video> to 0..1 on the remote screen.
  const v = $('video');
  const r = v.getBoundingClientRect();
  const vw = v.videoWidth, vh = v.videoHeight;
  if (!vw || !vh) return null;
  const scale = Math.min(r.width / vw, r.height / vh);
  const w = vw * scale, h = vh * scale;
  const ox = r.left + (r.width - w) / 2, oy = r.top + (r.height - h) / 2;
  const x = (e.clientX - ox) / w, y = (e.clientY - oy) / h;
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  return { x: +x.toFixed(5), y: +y.toFixed(5) };
}

let pendingMove = null;
function flushMove() {
  if (pendingMove) sendInput({ t: 'mm', ...pendingMove });
  pendingMove = null;
}

function initViewerInput() {
  const stage = $('stage');
  const BTN = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 };
  stage.addEventListener('pointermove', (e) => {
    if (!S?.connected) return;
    const p = videoPoint(e);
    if (!p) return;
    if (!pendingMove) requestAnimationFrame(flushMove);
    pendingMove = p;
  });
  stage.addEventListener('pointerdown', (e) => {
    if (!S?.connected) return;
    stage.focus();
    const p = videoPoint(e);
    if (!p || !(e.button in BTN)) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    S.pressed.add('b' + e.button);
    sendInput({ t: 'md', b: BTN[e.button], ...p });
  });
  stage.addEventListener('pointerup', (e) => {
    if (!S?.connected || !(e.button in BTN)) return;
    e.preventDefault();
    const p = videoPoint(e) || {};
    S.pressed.delete('b' + e.button);
    sendInput({ t: 'mu', b: BTN[e.button], ...p });
  });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('auxclick', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    if (!S?.connected) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    sendInput({ t: 'wh', dx: e.deltaX * k, dy: e.deltaY * k });
  }, { passive: false });

  const onKey = (down) => (e) => {
    if (!S?.connected || S.role !== 'viewer' || $('viewer').classList.contains('hidden')) return;
    if (document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    e.preventDefault();
    if (!e.code || e.code === 'Unidentified') return;
    if (down) { if (e.repeat && !S.pressed.has('k' + e.code)) return; S.pressed.add('k' + e.code); }
    else S.pressed.delete('k' + e.code);
    sendInput({ t: down ? 'kd' : 'ku', code: e.code });
  };
  window.addEventListener('keydown', onKey(true), true);
  window.addEventListener('keyup', onKey(false), true);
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

// ---------------------------------------------------------------- control channel (clipboard, quality)
function sendCtl(obj) {
  if (S?.ctl?.readyState === 'open') S.ctl.send(JSON.stringify(obj));
}
function onCtl(raw) {
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (m.t === 'clip' && typeof m.v === 'string' && S) {
    S.lastClip = m.v;
    window.nova.writeClipboard(m.v);
  } else if (m.t === 'paused' && S?.role === 'viewer') {
    $('pausedBanner').classList.toggle('hidden', !m.v);
    if (m.v) releaseRemote();
  } else if (m.t === 'quality' && S?.role === 'host') {
    applyQuality(m.v);
  }
}
function startClipboardSync() {
  if (!S || S.clipTimer) return;
  const sess = S;
  window.nova.readClipboard().then((t) => { sess.lastClip = t; });
  sess.clipTimer = setInterval(async () => {
    if (S !== sess) return clearInterval(sess.clipTimer);
    const t = await window.nova.readClipboard();
    if (t && t !== sess.lastClip && t.length < 200000) {
      sess.lastClip = t;
      sendCtl({ t: 'clip', v: t });
    }
  }, 1000);
}

// ---------------------------------------------------------------- stats
function startStats() {
  const sess = S;
  let last = null;
  clearInterval(sess.statsTimer);
  sess.statsTimer = setInterval(async () => {
    if (S !== sess || !sess.pc) return clearInterval(sess.statsTimer);
    const r = await sess.pc.getStats();
    let fps = 0, bytes = 0, rtt = null, w = 0, h = 0, codec = '';
    const codecs = {};
    r.forEach((s) => { if (s.type === 'codec') codecs[s.id] = s.mimeType; });
    r.forEach((s) => {
      if (s.kind === 'video' && (s.type === 'inbound-rtp' || s.type === 'outbound-rtp')) {
        fps = s.framesPerSecond || 0;
        bytes = s.type === 'inbound-rtp' ? s.bytesReceived : s.bytesSent;
        w = s.frameWidth || 0; h = s.frameHeight || 0;
        codec = (codecs[s.codecId] || '').replace('video/', '');
      }
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime;
    });
    const now = performance.now();
    const mbps = last ? ((bytes - last.bytes) * 8) / ((now - last.t) * 1000) : 0;
    last = { bytes, t: now };
    const txt = `${w}x${h} · ${Math.round(fps)} fps · ${mbps < 1 ? Math.round(mbps * 1000) + " kbps" : mbps.toFixed(1) + " Mbps"}${rtt != null ? ` · ${Math.round(rtt * 1000)} ms` : ''}${codec ? ' · ' + codec : ''}`;
    if (sess.role === 'viewer') $('stats').textContent = txt;
    else $('hostStats').textContent = txt;
  }, 1000);
}

// ---------------------------------------------------------------- teardown
function endSession(message, notifyPeer = true) {
  if (!S) return;
  const s = S;
  S = null;
  if (notifyPeer && s.peer) signal(s.peer, { kind: 'bye' });
  clearTimeout(s.timer); clearTimeout(s.dropTimer);
  clearInterval(s.statsTimer); clearInterval(s.clipTimer);
  if (s.role === 'viewer') {
    S = s; releaseRemote(); S = null;
  }
  try { s.pc?.close(); } catch {}
  s.stream?.getTracks().forEach((t) => t.stop());
  if (s.role === 'host') { window.nova.releaseAll(); window.nova.sessionEnded(); }
  $('pausedBanner').classList.add('hidden');
  $('hostPaused').classList.add('hidden');
  $('video').srcObject = null;
  $('askDlg').classList.add('hidden');
  $('hostStats').textContent = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  showScreen('home');
  $('homeMsg').textContent = message || '';
}

// ---------------------------------------------------------------- UI
function showScreen(name) {
  for (const id of ['home', 'viewer', 'hosting']) $(id).classList.toggle('hidden', id !== name);
}

function renderPassword() {
  $('myPass').textContent = $('showPass').dataset.on ? sessionPassword : '••••••••';
}

function loadRecent() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('recent') || '[]'); } catch {}
  $('recentWrap').classList.toggle('hidden', !list.length);
  $('recent').replaceChildren(...list.map((id) => {
    const b = document.createElement('button');
    b.className = 'ghost';
    b.textContent = fmtId(id);
    b.onclick = () => { $('remoteId').value = fmtId(id); $('remotePass').focus(); };
    return b;
  }));
}
function saveRecent(id) {
  try {
    let list = JSON.parse(localStorage.getItem('recent') || '[]').filter((x) => x !== id);
    list.unshift(id);
    localStorage.setItem('recent', JSON.stringify(list.slice(0, 6)));
  } catch {}
  loadRecent();
}

async function openSettings() {
  $('serverUrl').value = cfg.serverUrl;
  $('iceServers').value = JSON.stringify(cfg.iceServers, null, 2);
  $('permPass').value = cfg.permanentPassword || '';
  $('settingsMsg').textContent = '';
  const displays = await window.nova.listDisplays();
  $('monitor').replaceChildren(...displays.map((d) => {
    const o = document.createElement('option');
    o.value = d.id; o.textContent = d.label;
    return o;
  }));
  if (cfg.monitorId) $('monitor').value = cfg.monitorId;
  $('settingsDlg').classList.remove('hidden');
}

async function saveSettings() {
  let ice;
  try {
    ice = JSON.parse($('iceServers').value);
    if (!Array.isArray(ice)) throw 0;
  } catch { return ($('settingsMsg').textContent = 'STUN/TURN list must be a JSON array.'); }
  const url = $('serverUrl').value.trim();
  if (!/^wss?:\/\/.+/.test(url)) return ($('settingsMsg').textContent = 'Server must start with ws:// or wss://');
  const perm = $('permPass').value;
  if (perm && perm.length < 8) return ($('settingsMsg').textContent = 'Unattended password needs at least 8 characters.');
  const serverChanged = url !== cfg.serverUrl;
  cfg = await window.nova.setConfig({ serverUrl: url, iceServers: ice, permanentPassword: perm || null });
  const mon = Number($('monitor').value);
  if (mon) { await window.nova.selectDisplay(mon); localStorage.setItem('monitor', String(mon)); cfg.monitorId = mon; }
  $('unattended').classList.toggle('hidden', !cfg.permanentPassword);
  $('settingsDlg').classList.add('hidden');
  if (serverChanged) { wsRetry = 0; connectServer(); }
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}

async function init() {
  cfg = await window.nova.getConfig();
  inputSupported = await window.nova.inputSupported();
  $('inputNote').classList.toggle('hidden', inputSupported);
  $('unattended').classList.toggle('hidden', !cfg.permanentPassword);
  const mon = Number(localStorage.getItem('monitor'));
  if (mon) { cfg.monitorId = mon; window.nova.selectDisplay(mon); }
  if (cfg.id) $('myId').textContent = fmtId(cfg.id);
  renderPassword();
  loadRecent();

  $('copyId').onclick = () => myId && navigator.clipboard.writeText(myId);
  $('showPass').onclick = (e) => {
    const b = e.currentTarget;
    if (b.dataset.on) delete b.dataset.on; else b.dataset.on = '1';
    b.textContent = b.dataset.on ? 'Hide' : 'Show';
    renderPassword();
  };
  $('newPass').onclick = () => { sessionPassword = genPassword(); renderPassword(); };
  $('remoteId').addEventListener('input', (e) => {
    const v = cleanId(e.target.value).slice(0, 9);
    e.target.value = fmtId(v);
  });
  const go = () => connectTo($('remoteId').value, $('remotePass').value);
  $('connectBtn').onclick = go;
  $('remotePass').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('remoteId').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

  $('hangup').onclick = () => endSession();
  $('cancelBtn').onclick = () => endSession();
  $('hostHangup').onclick = () => endSession();
  $('acceptBtn').onclick = () => answerAsk(true);
  $('denyBtn').onclick = () => answerAsk(false);
  $('quality').onchange = (e) => { sendCtl({ t: 'quality', v: e.target.value }); $('stage').focus(); };
  $('sendCad').onclick = () => tapCombo(['ControlLeft', 'ShiftLeft', 'Escape']);
  $('sendWin').onclick = () => tapCombo(['MetaLeft']);
  $('fsBtn').onclick = toggleFullscreen;
  $('localPriority').onchange = (e) => window.nova.setLocalPriority(e.target.checked);
  window.nova.onPaused((on) => {
    if (S?.role !== 'host') return;
    $('hostPaused').classList.toggle('hidden', !on);
    sendCtl({ t: 'paused', v: on });
  });
  $('allowInput').onchange = (e) => { if (!e.target.checked) window.nova.releaseAll(); };
  document.addEventListener('fullscreenchange', () => document.body.classList.toggle('fullscreen', !!document.fullscreenElement));
  // Peek the toolbar when the mouse touches the top edge in fullscreen.
  document.addEventListener('mousemove', (e) => $('toolbar').classList.toggle('peek', document.body.classList.contains('fullscreen') && e.clientY < 6));

  $('settingsBtn').onclick = openSettings;
  $('settingsCancel').onclick = () => $('settingsDlg').classList.add('hidden');
  $('settingsSave').onclick = saveSettings;

  initViewerInput();
  connectServer();
}

init();
