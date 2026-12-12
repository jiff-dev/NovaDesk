'use strict';
// NovaDesk 1.0: talk and draw during a session.
//
// Voice call: the host adds one extra audio line to the connection when the viewer supports it
// ('voice' cap) and says which one it is (voiceMid in the offer). Nothing is sent on it until both
// people agree: the viewer calls, the person at the other PC clicks Answer, and only then do the
// microphones start. ctl messages: {t:'call', v:'ring'|'on'|'no'|'end'}. While talking, the other
// PC's own sound is paused, so the technician doesn't hear their own voice come back.
//
// Drawing: the viewer draws over the remote picture; strokes go over ctl as {t:'draw', op, ...}
// with points from 0 to 1 across the screen, and the host shows them in a see-through window on
// top of the shared monitor (see drawOverlay in app-main.js). They fade after a few seconds.

const MIC = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
const PEN_COLORS = ['#ff3b5c', '#ffc83d', '#32d583', '#4f8cff', '#ffffff'];
let ringTimer = null;

// ---------------------------------------------------------------- voice: both sides
async function micOn(sess) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(MIC);
    if (S !== sess || !sess.call) { stream.getTracks().forEach((t) => t.stop()); return false; }
    sess.call.mic = stream.getAudioTracks()[0];
    sess.call.mic.enabled = !sess.call.muted;
    await sess.voiceTx?.sender.replaceTrack(sess.call.mic);
    return true;
  } catch (e) {
    console.warn('microphone', e);
    return false;
  }
}
function callStop(sess, tell) {
  const c = sess?.call;
  if (!c) return;
  if (tell) sendCtl({ t: 'call', v: 'end' });
  c.mic?.stop();
  sess.voiceTx?.sender.replaceTrack(null).catch(() => {});
  if (c.on && sess.report) sess.report.calls += Date.now() - c.on;
  if (c.on && sess.role === 'host') hostActivity('phoneDown', `Voice call ended (${fmtDur(Date.now() - c.on)})`);
  sess.call = null;
  clearInterval(c.tick);
  clearTimeout(c.timeout);
  clearInterval(ringTimer);
  if (sess.role === 'host') {
    if (sess.audioSender?.track) sess.audioSender.track.enabled = sess.soundWanted !== false;
    $('hostRing').classList.add('hidden');
    $('hostCall').classList.add('hidden');
  }
  renderCall();
}
function callTick(sess) {
  clearInterval(sess.call.tick);
  sess.call.tick = setInterval(() => {
    if (S !== sess || !sess.call?.on) return;
    const t = fmtClock(Date.now() - sess.call.on);
    $(sess.role === 'host' ? 'hostCallTime' : 'callTime').textContent = t;
  }, 1000);
}
const fmtClock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function toggleMute(sess) {
  const c = sess?.call;
  if (!c) return;
  c.muted = !c.muted;
  if (c.mic) c.mic.enabled = !c.muted;
  renderCall();
}
function renderCall() {
  const sess = S;
  const c = sess?.call;
  if (sess?.role === 'host') {
    if (c?.on) {
      $('hostCall').classList.remove('hidden');
      setIcon($('hostMic'), c.muted ? 'micOff' : 'mic');
      $('hostMic').classList.toggle('on', !!c.muted);
      $('hostMic').title = c.muted ? 'Unmute my microphone' : 'Mute my microphone';
    }
    return;
  }
  $('tbCall').classList.toggle('live', !!c);
  $('callBar').classList.toggle('hidden', !c);
  if (!c) return;
  $('callBar').classList.toggle('ringing', !c.on);
  $('callText').textContent = c.on ? (c.noMic ? 'On a call · your microphone isn\'t working' : 'On a call') : `Calling ${S.peerName || 'the other PC'}…`;
  if (!c.on) $('callTime').textContent = '';
  setIcon($('callMic'), c.muted ? 'micOff' : 'mic');
  $('callMic').classList.toggle('on', !!c.muted);
  $('callMic').title = c.muted ? 'Unmute my microphone' : 'Mute my microphone';
  $('callMic').classList.toggle('hidden', !c.on);
}

// Viewer: Call button
function startCall() {
  const sess = S;
  if (!sess?.connected || sess.role !== 'viewer') return;
  if (sess.call) return callStop(sess, true);
  if (!peerHas('voice') || !sess.voiceTx) return toast('Update NovaDesk on the other PC to talk', 'bad');
  sess.call = { muted: false };
  sendCtl({ t: 'call', v: 'ring' });
  renderCall();
  // nobody answers within 45 s: stop ringing
  sess.call.timeout = setTimeout(() => {
    if (S === sess && sess.call && !sess.call.on) { callStop(sess, true); toast('No answer', 'bad'); }
  }, 45000);
}

function onCallMsg(m) {
  const sess = S;
  if (!sess) return;
  if (sess.role === 'host') {
    if (m.v === 'ring') {
      if (sess.call || !sess.voiceTx) return sendCtl({ t: 'call', v: 'no' });
      sess.call = { muted: false, ringing: true };
      $('hostRingName').textContent = sess.peerName || fmtId(sess.peer);
      $('hostRing').classList.remove('hidden');
      window.nova.attention();
      chime(true);
      clearInterval(ringTimer);
      ringTimer = setInterval(() => { if (S === sess && sess.call?.ringing) chime(true); else clearInterval(ringTimer); }, 2200);
      sess.call.timeout = setTimeout(() => { if (S === sess && sess.call?.ringing) { sendCtl({ t: 'call', v: 'no' }); callStop(sess, false); } }, 45000);
    } else if (m.v === 'end') callStop(sess, false);
    return;
  }
  // viewer
  if (!sess.call) return;
  if (m.v === 'on') {
    clearTimeout(sess.call.timeout);
    sess.call.on = Date.now();
    renderCall();
    micOn(sess).then((ok) => {
      if (S !== sess || !sess.call) return;
      if (!ok) { sess.call.noMic = true; toast('Your microphone isn\'t working. You can still hear them.', 'bad'); }
      renderCall();
    });
    callTick(sess);
    if (m.noMic) toast('Their microphone isn\'t working: they can hear you but you can\'t hear them', 'bad');
  } else if (m.v === 'no') { clearTimeout(sess.call.timeout); callStop(sess, false); toast('They didn\'t take the call', 'bad'); }
  else if (m.v === 'end') { callStop(sess, false); toast('Call ended'); }
}

// Host: Answer / Decline
async function answerCall(yes) {
  const sess = S;
  if (sess?.role !== 'host' || !sess.call?.ringing) return;
  clearInterval(ringTimer);
  clearTimeout(sess.call.timeout);
  $('hostRing').classList.add('hidden');
  if (!yes) { sendCtl({ t: 'call', v: 'no' }); sess.call = null; return; }
  sess.call.ringing = false;
  const ok = await micOn(sess);
  if (S !== sess || !sess.call) return;
  sess.call.on = Date.now();
  // pause this PC's own sound during the call, or they'd hear themselves through it
  if (sess.audioSender?.track) sess.audioSender.track.enabled = false;
  sendCtl({ t: 'call', v: 'on', noMic: !ok || undefined });
  if (!ok) toast('No working microphone: they can talk to you, but can\'t hear you', 'bad');
  hostActivity('phone', 'Started a voice call');
  renderCall();
  callTick(sess);
}

// The other person's voice
function playVoice(track) {
  const el = $('voiceAudio');
  el.srcObject = new MediaStream([track]);
  el.play().catch(() => {});
}

// ---------------------------------------------------------------- drawing: viewer
const DRAW = { color: PEN_COLORS[0], stroke: null, buf: [], timer: 0, ink: null, last: [] };
function inkRect() {
  const cv = $('inkLayer');
  const v = screenEl();
  const [vw, vh] = screenSize(v);
  if (!vw || !vh) return null;
  const vr = v.getBoundingClientRect(), cr = cv.getBoundingClientRect();
  const k = Math.min(vr.width / vw, vr.height / vh);
  const w = vw * k, h = vh * k;
  return { x: vr.left - cr.left + (vr.width - w) / 2, y: vr.top - cr.top + (vr.height - h) / 2, w, h };
}
function inkPoint(e) {
  const r = inkRect();
  if (!r) return null;
  const cr = $('inkLayer').getBoundingClientRect();
  return [+((e.clientX - cr.left - r.x) / r.w).toFixed(4), +((e.clientY - cr.top - r.y) / r.h).toFixed(4)];
}
function drawSend(m) {
  DRAW.ink?.handle(m);
  sendCtl({ t: 'draw', ...m });
}
function flushStroke() {
  clearTimeout(DRAW.timer);
  DRAW.timer = 0;
  const s = DRAW.stroke;
  if (!s || !DRAW.buf.length) return;
  drawSend({ op: 'pt', id: s.id, c: s.c, w: s.w, pts: DRAW.buf.splice(0) });
}
function setDrawing(on) {
  const sess = S;
  if (on && (!sess?.connected || sess.role !== 'viewer')) return;
  if (on && !peerHas('draw')) return toast('Update NovaDesk on the other PC to draw on it', 'bad');
  if (sess) sess.drawing = !!on;
  $('stage').classList.toggle('drawing', !!on);
  $('drawBar').classList.toggle('hidden', !on);
  $('tbDraw').classList.toggle('on', !!on);
  if (on) { releaseRemote(); DRAW.ink?.resize(); }
  $('stage').focus();
}
function drawKey(e, down) {
  if (!S?.drawing) return false;
  if (down && e.key === 'Escape') { setDrawing(false); return true; }
  if (down && e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) { undoStroke(); return true; }
  return false;
}
function undoStroke() {
  const id = DRAW.last.pop();
  if (id) drawSend({ op: 'undo', id });
}
function initDraw() {
  const cv = $('inkLayer');
  DRAW.ink = new Ink(cv, inkRect);
  new ResizeObserver(() => DRAW.ink.resize()).observe($('stage'));
  DRAW.ink.resize();
  $('drawColors').replaceChildren(...PEN_COLORS.map((c) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === DRAW.color ? ' on' : '');
    b.style.setProperty('--c', c);
    b.title = 'Pen colour';
    b.onclick = () => { DRAW.color = c; $('drawColors').querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x === b)); $('stage').focus(); };
    return b;
  }));
  $('tbDraw').onclick = () => setDrawing(!S?.drawing);
  $('drawDone').onclick = () => setDrawing(false);
  $('drawClear').onclick = () => { drawSend({ op: 'clear' }); DRAW.last = []; $('stage').focus(); };
  $('drawUndo').onclick = () => { undoStroke(); $('stage').focus(); };
  cv.addEventListener('pointerdown', (e) => {
    if (!S?.drawing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cv.setPointerCapture(e.pointerId);
    const p = inkPoint(e);
    if (!p) return;
    DRAW.stroke = { id: randHex(4), c: DRAW.color, w: 6, start: p, moved: 0, x: e.clientX, y: e.clientY };
    DRAW.buf = [p];
  });
  cv.addEventListener('pointermove', (e) => {
    const s = DRAW.stroke;
    if (!s || !S?.drawing) return;
    e.stopPropagation();
    s.moved = Math.max(s.moved, Math.hypot(e.clientX - s.x, e.clientY - s.y));
    if (s.moved < 4) return;
    const p = inkPoint(e);
    if (p) DRAW.buf.push(p);
    if (!DRAW.timer) DRAW.timer = setTimeout(flushStroke, 30);
  });
  const up = (e) => {
    const s = DRAW.stroke;
    if (!s) return;
    e.stopPropagation();
    DRAW.stroke = null;
    if (s.moved < 4) {
      // a click: "look here"
      DRAW.buf = [];
      drawSend({ op: 'ping', x: s.start[0], y: s.start[1], c: s.c });
      return;
    }
    DRAW.stroke = s;
    flushStroke();
    DRAW.stroke = null;
    DRAW.last.push(s.id);
    if (DRAW.last.length > 50) DRAW.last.shift();
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
}

// ---------------------------------------------------------------- drawing: host
function onDrawMsg(m) {
  const sess = S;
  if (sess?.role !== 'host' || !['pt', 'ping', 'undo', 'clear'].includes(m.op)) return;
  if (!sess.drawLogged) { sess.drawLogged = true; hostActivity('pen', 'Is drawing on your screen to show you something'); }
  window.nova.draw({ op: m.op, id: m.id, c: m.c, w: m.w, pts: m.pts, x: m.x, y: m.y });
  // the see-through window goes away when nobody has drawn for a while
  clearTimeout(sess.drawIdle);
  sess.drawIdle = setTimeout(() => { if (S === sess) window.nova.drawEnd(); }, 20000);
}

// ---------------------------------------------------------------- session hooks
function callEnd(sess) {
  callStop(sess, false);
  if (sess.role === 'host') { clearTimeout(sess.drawIdle); window.nova.drawEnd(); }
  else { setDrawing(false); DRAW.ink?.handle({ op: 'clear' }); DRAW.last = []; }
}
function initCall() {
  $('tbCall').onclick = startCall;
  $('callEnd').onclick = () => callStop(S, true);
  $('callMic').onclick = () => toggleMute(S);
  $('ringYes').onclick = () => answerCall(true);
  $('ringNo').onclick = () => answerCall(false);
  $('hostHang').onclick = () => callStop(S, true);
  $('hostMic').onclick = () => toggleMute(S);
  initDraw();
}
