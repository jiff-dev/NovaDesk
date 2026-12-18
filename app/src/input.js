// Injects remote mouse/keyboard input on this machine.
// Windows: SendInput, through the elevated helper when it's running (so admin windows
//          like Task Manager can be controlled), otherwise directly from this process.
// Linux (X11): xdotool, if installed. Other platforms: view-only.
//
// Events (coordinates are 0..1 across the shared monitor):
//   {t:'mm', x, y}              mouse move
//   {t:'md'|'mu', b, x, y}      button down/up  b: 0 left, 1 middle, 2 right, 3 back, 4 forward
//   {t:'wh', dx, dy}            wheel (pixels, browser convention: +dy = scroll down)
//   {t:'kd'|'ku', code}         key down/up, KeyboardEvent.code (e.g. "KeyA", "ArrowLeft")
//   {t:'kc', ch}                type a character as the viewer's keyboard layout made it

const net = require('net');
const { execFile } = require('child_process');

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const isWin = process.platform === 'win32';

// ---- local user priority
// If the person at this PC moves the mouse, remote input is ignored until they've
// left it alone for PAUSE_MS. Detected by watching for cursor moves we didn't make.
const PAUSE_MS = 2000;
let injectedAt = null;
let recent = [];
let lastSeen = null;
let pausedUntil = 0;
let paused = false;
let localPriority = true;
let onPauseChange = () => {};
function remember(p) {
  recent.push(p);
  const cutoff = p.t - 1000;
  while (recent.length > 64 || (recent.length && recent[0].t < cutoff)) recent.shift();
}

const pressedKeys = new Set();
const MODS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight']);
const pressedButtons = new Set();

// ---------------------------------------------------------------- Windows
let winRaw = null;          // in-process SendInput (fallback + cursor reads)
let helperSock = null;      // connection from the elevated helper
let helperServer = null;
let helperTaskMissing = false;

function initWindows() {
  const raw = require('./win-raw');
  winRaw = raw.create();
  const { pipeName } = require('./helper');
  helperServer = net.createServer((sock) => {
    if (helperSock) helperSock.destroy();
    helperSock = sock;
    sock.setNoDelay?.(true);
    sock.on('error', () => {});
    sock.on('close', () => { if (helperSock === sock) helperSock = null; });
  });
  helperServer.on('error', (e) => console.warn('helper pipe:', e.message));
  helperServer.listen(pipeName());
  return {
    cursor(cb) { cb(winRaw.cursor()); },
    send(op) {
      if (helperSock && !helperSock.destroyed) helperSock.write(JSON.stringify(op) + '\n');
      else raw.apply(winRaw, op);
    },
  };
}

function startHelper() {
  if (!isWin || helperSock || helperTaskMissing) return;
  execFile('schtasks', ['/Run', '/TN', '\\NovaDesk\\InputHelper'], { windowsHide: true }, (err) => {
    if (err) helperTaskMissing = true; // portable / dev build: no task, use in-process input
  });
}

// No helper (portable build, or its task didn't start): start it once through a Windows admin
// prompt. The person at this PC sees the prompt and decides; nothing happens unless they click Yes.
// The pipe name is passed along: if they type another admin account's password, the helper runs
// as that account and would otherwise look for that account's pipe.
let elevating = null;
function elevateHelper(exePath, exeArgs = []) {
  if (!isWin) return Promise.resolve('n/a');
  if (helperSock && !helperSock.destroyed) return Promise.resolve('on');
  if (elevating) return elevating;
  const { pipeName } = require('./helper');
  const args = [...exeArgs, '--input-helper', '--pipe', pipeName()].map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ');
  const ps = require('path').join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  elevating = new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; clearInterval(poll); clearTimeout(limit); elevating = null; resolve(v); };
    const poll = setInterval(() => { if (helperSock && !helperSock.destroyed) finish('on'); }, 250);
    const limit = setTimeout(() => finish('timeout'), 120000);
    execFile(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:ND_EXE -ArgumentList $env:ND_ARGS -Verb RunAs -WindowStyle Hidden'],
      { windowsHide: true, env: { ...process.env, ND_EXE: exePath, ND_ARGS: args } }, (err) => {
        if (err) return finish('declined'); // clicked No (or closed the prompt)
        setTimeout(() => finish(helperSock ? 'on' : 'failed'), 12000); // started but never connected
      });
  });
  return elevating;
}

// ---------------------------------------------------------------- Linux
function initXdotool() {
  const { execFileSync, spawn } = require('child_process');
  execFileSync('xdotool', ['version'], { stdio: 'ignore' }); // throws if missing
  const XKEY = {
    Escape: 'Escape', Backspace: 'BackSpace', Tab: 'Tab', Enter: 'Return', NumpadEnter: 'KP_Enter',
    ControlLeft: 'Control_L', ControlRight: 'Control_R', ShiftLeft: 'Shift_L', ShiftRight: 'Shift_R',
    AltLeft: 'Alt_L', AltRight: 'Alt_R', MetaLeft: 'Super_L', MetaRight: 'Super_R', Space: 'space',
    CapsLock: 'Caps_Lock', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Home: 'Home', End: 'End', PageUp: 'Prior', PageDown: 'Next', Insert: 'Insert', Delete: 'Delete',
    Minus: 'minus', Equal: 'equal', BracketLeft: 'bracketleft', BracketRight: 'bracketright',
    Semicolon: 'semicolon', Quote: 'apostrophe', Backquote: 'grave', Backslash: 'backslash',
    Comma: 'comma', Period: 'period', Slash: 'slash', ContextMenu: 'Menu', PrintScreen: 'Print',
  };
  const xkey = (code) => {
    if (XKEY[code]) return XKEY[code];
    let m;
    if ((m = /^Key([A-Z])$/.exec(code))) return m[1].toLowerCase();
    if ((m = /^Digit(\d)$/.exec(code))) return m[1];
    if ((m = /^(F\d{1,2})$/.exec(code))) return m[1];
    if ((m = /^Numpad(\d)$/.exec(code))) return 'KP_' + m[1];
    return null;
  };
  let proc = null;
  const run = (line) => {
    if (!proc || proc.exitCode !== null) {
      proc = spawn('xdotool', ['-'], { stdio: ['pipe', 'ignore', 'ignore'] });
      proc.on('error', () => { proc = null; });
    }
    proc.stdin.write(line + '\n');
  };
  const XBTN = [1, 2, 3, 8, 9];
  const n = (v) => Math.min(10, Math.max(1, Math.round(Math.abs(v) / 100)));
  return {
    cursor(cb) {
      execFile('xdotool', ['getmouselocation'], { timeout: 500 }, (err, out) => {
        const m = !err && /x:(-?\d+) y:(-?\d+)/.exec(out);
        cb(m ? { x: +m[1], y: +m[2] } : null);
      });
    },
    send(op) {
      switch (op.o) {
        case 'm': return run(`mousemove ${Math.round(op.x)} ${Math.round(op.y)}`);
        case 'b': if (XBTN[op.b]) run(`${op.d ? 'mousedown' : 'mouseup'} ${XBTN[op.b]}`); return;
        case 'w':
          if (op.dy) run(`click --repeat ${n(op.dy)} ${op.dy > 0 ? 5 : 4}`);
          if (op.dx) run(`click --repeat ${n(op.dx)} ${op.dx > 0 ? 7 : 6}`);
          return;
        case 'k': { const k = xkey(op.c); if (k) run(`${op.d ? 'keydown' : 'keyup'} ${k}`); return; }
        case 't': execFile('xdotool', ['type', '--delay', '0', '--', String(op.s)], () => {}); return;
      }
    },
  };
}

let backend = null;
try {
  if (isWin) backend = initWindows();
  else if (process.platform === 'linux') backend = initXdotool();
} catch (e) {
  console.warn('Input injection unavailable:', e.message);
}

// ---------------------------------------------------------------- local priority watcher
function setPaused(on) {
  if (on === paused) return;
  paused = on;
  onPauseChange(on);
}
function watchLocal() {
  if (!backend?.cursor) return;
  setInterval(() => {
    if (!localPriority || !injectedAt) { lastSeen = null; if (paused) setPaused(false); return; }
    backend.cursor((pos) => {
      if (!pos) return;
      const now = Date.now();
      const near = (a, b) => a && Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3;
      const moved = lastSeen && !near(lastSeen, pos);
      if (moved && !recent.some((r) => near(r, pos)) && !near(injectedAt, pos)) {
        if (!paused) releaseAll();
        pausedUntil = now + PAUSE_MS;
        setPaused(true);
      }
      lastSeen = pos;
      if (paused && now > pausedUntil) setPaused(false);
    });
  }, 50);
}

// ---------------------------------------------------------------- event handling
function moveTo(x, y, rect) {
  const px = Math.round(rect.x + clamp01(x) * (rect.width - 1));
  const py = Math.round(rect.y + clamp01(y) * (rect.height - 1));
  injectedAt = { x: px, y: py, t: Date.now() };
  remember(injectedAt);
  backend.send({ o: 'm', x: px, y: py });
}

function handle(ev, rect) {
  if (!backend || !ev || typeof ev !== 'object') return;
  if (paused) return; // local user has the mouse
  try {
    switch (ev.t) {
      case 'mm': moveTo(ev.x, ev.y, rect); break;
      case 'md':
      case 'mu': {
        const down = ev.t === 'md';
        if ('x' in ev) moveTo(ev.x, ev.y, rect);
        const b = ev.b | 0;
        if (down) pressedButtons.add(b); else pressedButtons.delete(b);
        backend.send({ o: 'b', b, d: down });
        break;
      }
      case 'wh': backend.send({ o: 'w', dx: Number(ev.dx) || 0, dy: Number(ev.dy) || 0 }); break;
      case 'kd':
      case 'ku': {
        const code = String(ev.code);
        const down = ev.t === 'kd';
        if (down) pressedKeys.add(code); else pressedKeys.delete(code);
        backend.send({ o: 'k', c: code, d: down });
        break;
      }
      case 'kc': {
        const ch = [...String(ev.ch || '')].slice(0, 4).join('');
        if (!ch || ch.charCodeAt(0) < 0x20) break;
        // Shift / AltGr held on the viewer's side would change or block the character here, so let go
        // of them just for this character.
        const mods = [...pressedKeys].filter((c) => MODS.has(c));
        for (const c of mods) backend.send({ o: 'k', c, d: false });
        backend.send({ o: 't', s: ch });
        for (const c of mods) backend.send({ o: 'k', c, d: true });
        break;
      }
    }
  } catch (e) {
    console.warn('input error', e.message);
  }
}

// Never leave a key or button stuck down when a session ends.
function releaseAll() {
  if (!backend) return;
  for (const c of pressedKeys) try { backend.send({ o: 'k', c, d: false }); } catch {}
  for (const b of pressedButtons) try { backend.send({ o: 'b', b, d: false }); } catch {}
  pressedKeys.clear();
  pressedButtons.clear();
}

watchLocal();

// Cursor shape (Windows): tell the viewer when it changes, e.g. arrow -> text I-beam -> hand.
let shapeTimer = null;
function watchCursorShape(on, cb) {
  clearInterval(shapeTimer);
  shapeTimer = null;
  if (!on || !winRaw?.cursorShape) return;
  let last = '';
  shapeTimer = setInterval(() => {
    let v = 'default';
    try { v = winRaw.cursorShape(); } catch {}
    if (v !== last) { last = v; cb(v); }
  }, 40);
}

// Send a non-input request to the elevated helper (e.g. silent update). True if it was sent.
function helperOp(op) {
  if (!helperSock || helperSock.destroyed) return false;
  helperSock.write(JSON.stringify(op) + '\n');
  return true;
}

module.exports = {
  helperOp,
  handle,
  releaseAll,
  supported: !!backend,
  startHelper,
  elevateHelper,
  watchCursorShape,
  helperStatus: () => (!isWin ? 'n/a' : helperSock ? 'on' : helperTaskMissing ? 'missing' : 'off'),
  onPause(cb) { onPauseChange = cb; },
  setLocalPriority(on) { localPriority = !!on; if (!on) setPaused(false); },
  sessionEnded() { injectedAt = null; lastSeen = null; recent = []; setPaused(false); },
};
