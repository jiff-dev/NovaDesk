// Injects remote mouse/keyboard input on this machine.
// Windows: user32 SendInput via koffi (scan codes, so it works with any keyboard layout).
// Linux (X11): xdotool, if installed. Other platforms: view-only.
//
// Events (coordinates are 0..1 across the shared monitor):
//   {t:'mm', x, y}              mouse move
//   {t:'md'|'mu', b, x, y}      button down/up  b: 0 left, 1 middle, 2 right, 3 back, 4 forward
//   {t:'wh', dx, dy}            wheel (pixels, browser convention: +dy = scroll down)
//   {t:'kd'|'ku', code}         key down/up, KeyboardEvent.code (e.g. "KeyA", "ArrowLeft")

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

// Set-1 scan codes. [scan, extended]
const SCAN = {
  Escape: [0x01], Digit1: [0x02], Digit2: [0x03], Digit3: [0x04], Digit4: [0x05], Digit5: [0x06],
  Digit6: [0x07], Digit7: [0x08], Digit8: [0x09], Digit9: [0x0a], Digit0: [0x0b], Minus: [0x0c],
  Equal: [0x0d], Backspace: [0x0e], Tab: [0x0f], KeyQ: [0x10], KeyW: [0x11], KeyE: [0x12],
  KeyR: [0x13], KeyT: [0x14], KeyY: [0x15], KeyU: [0x16], KeyI: [0x17], KeyO: [0x18], KeyP: [0x19],
  BracketLeft: [0x1a], BracketRight: [0x1b], Enter: [0x1c], ControlLeft: [0x1d], KeyA: [0x1e],
  KeyS: [0x1f], KeyD: [0x20], KeyF: [0x21], KeyG: [0x22], KeyH: [0x23], KeyJ: [0x24], KeyK: [0x25],
  KeyL: [0x26], Semicolon: [0x27], Quote: [0x28], Backquote: [0x29], ShiftLeft: [0x2a],
  Backslash: [0x2b], KeyZ: [0x2c], KeyX: [0x2d], KeyC: [0x2e], KeyV: [0x2f], KeyB: [0x30],
  KeyN: [0x31], KeyM: [0x32], Comma: [0x33], Period: [0x34], Slash: [0x35], ShiftRight: [0x36],
  NumpadMultiply: [0x37], AltLeft: [0x38], Space: [0x39], CapsLock: [0x3a], F1: [0x3b], F2: [0x3c],
  F3: [0x3d], F4: [0x3e], F5: [0x3f], F6: [0x40], F7: [0x41], F8: [0x42], F9: [0x43], F10: [0x44],
  NumLock: [0x45], ScrollLock: [0x46], Numpad7: [0x47], Numpad8: [0x48], Numpad9: [0x49],
  NumpadSubtract: [0x4a], Numpad4: [0x4b], Numpad5: [0x4c], Numpad6: [0x4d], NumpadAdd: [0x4e],
  Numpad1: [0x4f], Numpad2: [0x50], Numpad3: [0x51], Numpad0: [0x52], NumpadDecimal: [0x53],
  IntlBackslash: [0x56], F11: [0x57], F12: [0x58],
  NumpadEnter: [0x1c, 1], ControlRight: [0x1d, 1], NumpadDivide: [0x35, 1], PrintScreen: [0x37, 1],
  AltRight: [0x38, 1], Home: [0x47, 1], ArrowUp: [0x48, 1], PageUp: [0x49, 1], ArrowLeft: [0x4b, 1],
  ArrowRight: [0x4d, 1], End: [0x4f, 1], ArrowDown: [0x50, 1], PageDown: [0x51, 1], Insert: [0x52, 1],
  Delete: [0x53, 1], MetaLeft: [0x5b, 1], MetaRight: [0x5c, 1], ContextMenu: [0x5d, 1],
};

// ---- local user priority
// If the person sitting at this PC moves the mouse, remote input is ignored until
// they've left it alone for PAUSE_MS. Detected by watching for cursor moves we didn't make.
const PAUSE_MS = 2000;
let injectedAt = null;       // last place we put the cursor {x, y, t}
let recent = [];             // our recent cursor targets (injection can lag a little)
let lastSeen = null;         // last cursor position we observed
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
const pressedButtons = new Set();

function makeWindows() {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
    dx: 'long', dy: 'long', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
  });
  const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
    wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
  });
  const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
  const INPUT_U = koffi.union('INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
  const INPUT = koffi.struct('INPUT', { type: 'uint32', u: INPUT_U });
  const SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)');
  const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');
  const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });
  const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *lpPoint)');
  // Make sure coordinates are real pixels, not DPI-virtualized.
  try { user32.func('bool __stdcall SetProcessDPIAware()')(); } catch { /* already aware */ }
  const SIZE = koffi.sizeof(INPUT);

  const M = { MOVE: 0x1, LDOWN: 0x2, LUP: 0x4, RDOWN: 0x8, RUP: 0x10, MDOWN: 0x20, MUP: 0x40, XDOWN: 0x80, XUP: 0x100, WHEEL: 0x800, HWHEEL: 0x1000, VIRTUALDESK: 0x4000, ABSOLUTE: 0x8000 };
  const K = { EXTENDED: 0x1, KEYUP: 0x2, SCANCODE: 0x8 };

  const mouse = (flags, dx = 0, dy = 0, data = 0) =>
    SendInput(1, { type: 0, u: { mi: { dx, dy, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }, SIZE);

  function absolute(x, y, rect) {
    // Map 0..1 on the shared monitor -> 0..65535 across the whole virtual desktop.
    const vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
    const vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    const px = rect.x + clamp01(x) * (rect.width - 1);
    const py = rect.y + clamp01(y) * (rect.height - 1);
    injectedAt = { x: Math.round(px), y: Math.round(py), t: Date.now() };
    remember(injectedAt);
    return [Math.round(((px - vx) * 65535) / Math.max(1, vw - 1)), Math.round(((py - vy) * 65535) / Math.max(1, vh - 1))];
  }

  const BTN = [
    [M.LDOWN, M.LUP, 0], [M.MDOWN, M.MUP, 0], [M.RDOWN, M.RUP, 0], [M.XDOWN, M.XUP, 1], [M.XDOWN, M.XUP, 2],
  ];

  return {
    cursor(cb) {
      const p = {};
      cb(GetCursorPos(p) ? { x: p.x, y: p.y } : null);
    },
    move(x, y, rect) {
      const [ax, ay] = absolute(x, y, rect);
      mouse(M.MOVE | M.ABSOLUTE | M.VIRTUALDESK, ax, ay);
    },
    button(b, down) {
      const def = BTN[b];
      if (def) mouse(down ? def[0] : def[1], 0, 0, def[2]);
    },
    wheel(dx, dy) {
      if (dy) mouse(M.WHEEL, 0, 0, Math.round(-dy * 120 / 100) || -Math.sign(dy));
      if (dx) mouse(M.HWHEEL, 0, 0, Math.round(dx * 120 / 100) || Math.sign(dx));
    },
    key(code, down) {
      const sc = SCAN[code];
      if (!sc) return;
      let flags = K.SCANCODE | (down ? 0 : K.KEYUP) | (sc[1] ? K.EXTENDED : 0);
      SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: sc[0], dwFlags: flags, time: 0, dwExtraInfo: 0 } } }, SIZE);
    },
  };
}

function makeXdotool() {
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
  // One long-lived xdotool reading commands from stdin keeps latency low.
  let proc = null;
  const run = (line) => {
    if (!proc || proc.exitCode !== null) {
      proc = spawn('xdotool', ['-'], { stdio: ['pipe', 'ignore', 'ignore'] });
      proc.on('error', () => { proc = null; });
    }
    proc.stdin.write(line + '\n');
  };
  const XBTN = [1, 2, 3, 8, 9];
  const { execFile } = require('child_process');
  return {
    cursor(cb) {
      execFile('xdotool', ['getmouselocation'], { timeout: 500 }, (err, out) => {
        const m = !err && /x:(-?\d+) y:(-?\d+)/.exec(out);
        cb(m ? { x: +m[1], y: +m[2] } : null);
      });
    },
    move(x, y, rect) {
      injectedAt = { x: Math.round(rect.x + clamp01(x) * (rect.width - 1)), y: Math.round(rect.y + clamp01(y) * (rect.height - 1)), t: Date.now() };
      remember(injectedAt);
      run(`mousemove ${Math.round(rect.x + clamp01(x) * (rect.width - 1))} ${Math.round(rect.y + clamp01(y) * (rect.height - 1))}`);
    },
    button(b, down) { if (XBTN[b]) run(`${down ? 'mousedown' : 'mouseup'} ${XBTN[b]}`); },
    wheel(dx, dy) {
      const n = (v) => Math.min(10, Math.max(1, Math.round(Math.abs(v) / 100)));
      if (dy) run(`click --repeat ${n(dy)} ${dy > 0 ? 5 : 4}`);
      if (dx) run(`click --repeat ${n(dx)} ${dx > 0 ? 7 : 6}`);
    },
    key(code, down) { const k = xkey(code); if (k) run(`${down ? 'keydown' : 'keyup'} ${k}`); },
  };
}

let backend = null;
try {
  if (process.platform === 'win32') backend = makeWindows();
  else if (process.platform === 'linux') backend = makeXdotool();
} catch (e) {
  console.warn('Input injection unavailable:', e.message);
}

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
      // Moved since last check, not to where we put it, and not right after our own move.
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

function handle(ev, rect) {
  if (!backend || !ev || typeof ev !== 'object') return;
  if (paused) return; // local user has the mouse
  try {
    switch (ev.t) {
      case 'mm': backend.move(ev.x, ev.y, rect); break;
      case 'md':
      case 'mu': {
        const down = ev.t === 'md';
        if ('x' in ev) backend.move(ev.x, ev.y, rect);
        const b = ev.b | 0;
        if (down) pressedButtons.add(b); else pressedButtons.delete(b);
        backend.button(b, down);
        break;
      }
      case 'wh': backend.wheel(Number(ev.dx) || 0, Number(ev.dy) || 0); break;
      case 'kd':
      case 'ku': {
        const code = String(ev.code);
        const down = ev.t === 'kd';
        if (down) pressedKeys.add(code); else pressedKeys.delete(code);
        backend.key(code, down);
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
  for (const code of pressedKeys) try { backend.key(code, false); } catch {}
  for (const b of pressedButtons) try { backend.button(b, false); } catch {}
  pressedKeys.clear();
  pressedButtons.clear();
}

watchLocal();

module.exports = {
  handle,
  releaseAll,
  supported: !!backend,
  onPause(cb) { onPauseChange = cb; },
  setLocalPriority(on) { localPriority = !!on; if (!on) setPaused(false); },
  sessionEnded() { injectedAt = null; lastSeen = null; recent = []; setPaused(false); },
};
