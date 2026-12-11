// Raw Windows input calls (user32 via koffi). Used by the app itself and by the
// elevated input helper (helper.js), which is what lets remote control reach
// admin windows such as Task Manager.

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

let cached = null;

function create() {
  if (cached) return cached;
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
  const CURSORINFO = koffi.struct('CURSORINFO', { cbSize: 'uint32', flags: 'uint32', hCursor: 'void *', ptScreenPos: POINT });
  const GetCursorInfo = user32.func('bool __stdcall GetCursorInfo(_Inout_ CURSORINFO *pci)');
  const LoadCursorW = user32.func('void * __stdcall LoadCursorW(void *hInstance, uintptr_t lpCursorName)');
  // Standard Windows cursors -> CSS cursor names, so the viewer's own pointer can take the same shape.
  const SHAPES = new Map();
  for (const [idc, css] of [[32512, 'default'], [32513, 'text'], [32514, 'wait'], [32515, 'crosshair'], [32516, 'default'],
    [32642, 'nwse-resize'], [32643, 'nesw-resize'], [32644, 'ew-resize'], [32645, 'ns-resize'], [32646, 'move'],
    [32648, 'not-allowed'], [32649, 'pointer'], [32650, 'progress'], [32651, 'help']]) {
    const h = LoadCursorW(null, idc);
    if (h) SHAPES.set(koffi.address(h), css);
  }
  const CI_SIZE = koffi.sizeof(CURSORINFO);
  // Real pixels, not DPI-virtualized ones.
  try { user32.func('bool __stdcall SetProcessDPIAware()')(); } catch { /* already aware */ }
  const SIZE = koffi.sizeof(INPUT);

  const M = { MOVE: 0x1, LDOWN: 0x2, LUP: 0x4, RDOWN: 0x8, RUP: 0x10, MDOWN: 0x20, MUP: 0x40, XDOWN: 0x80, XUP: 0x100, WHEEL: 0x800, HWHEEL: 0x1000, VIRTUALDESK: 0x4000, ABSOLUTE: 0x8000 };
  const K = { EXTENDED: 0x1, KEYUP: 0x2, SCANCODE: 0x8 };
  const BTN = [[M.LDOWN, M.LUP, 0], [M.MDOWN, M.MUP, 0], [M.RDOWN, M.RUP, 0], [M.XDOWN, M.XUP, 1], [M.XDOWN, M.XUP, 2]];

  const mouse = (flags, dx = 0, dy = 0, data = 0) =>
    SendInput(1, { type: 0, u: { mi: { dx, dy, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }, SIZE);

  cached = {
    cursor() {
      const p = {};
      return GetCursorPos(p) ? { x: p.x, y: p.y } : null;
    },
    // CSS name of the current cursor shape ('none' when hidden, e.g. in games or videos)
    cursorShape() {
      const ci = { cbSize: CI_SIZE, flags: 0, hCursor: null, ptScreenPos: { x: 0, y: 0 } };
      if (!GetCursorInfo(ci)) return 'default';
      if (!(ci.flags & 1)) return 'none';
      return (ci.hCursor && SHAPES.get(koffi.address(ci.hCursor))) || 'default';
    },
    // px, py: physical screen pixels
    moveTo(px, py) {
      const vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
      const vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
      const ax = Math.round(((px - vx) * 65535) / Math.max(1, vw - 1));
      const ay = Math.round(((py - vy) * 65535) / Math.max(1, vh - 1));
      mouse(M.MOVE | M.ABSOLUTE | M.VIRTUALDESK, ax, ay);
    },
    button(b, down) {
      const def = BTN[b];
      if (def) mouse(down ? def[0] : def[1], 0, 0, def[2]);
    },
    wheel(dx, dy) {
      if (dy) mouse(M.WHEEL, 0, 0, Math.round((-dy * 120) / 100) || -Math.sign(dy));
      if (dx) mouse(M.HWHEEL, 0, 0, Math.round((dx * 120) / 100) || Math.sign(dx));
    },
    // Types text as characters (KEYEVENTF_UNICODE), whatever this PC's keyboard layout is
    text(s) {
      for (const unit of String(s).slice(0, 32)) {
        for (let i = 0; i < unit.length; i++) {
          const c = unit.charCodeAt(i);
          SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: c, dwFlags: 0x4, time: 0, dwExtraInfo: 0 } } }, SIZE);
          SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: c, dwFlags: 0x4 | K.KEYUP, time: 0, dwExtraInfo: 0 } } }, SIZE);
        }
      }
    },
    key(code, down) {
      const sc = SCAN[code];
      if (!sc) return;
      const flags = K.SCANCODE | (down ? 0 : K.KEYUP) | (sc[1] ? K.EXTENDED : 0);
      SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: sc[0], dwFlags: flags, time: 0, dwExtraInfo: 0 } } }, SIZE);
    },
  };
  return cached;
}

// Apply one helper-protocol op: {o:'m',x,y} {o:'b',b,d} {o:'w',dx,dy} {o:'k',c,d} {o:'t',s}
function apply(raw, op) {
  switch (op?.o) {
    case 'm': return raw.moveTo(Number(op.x) || 0, Number(op.y) || 0);
    case 'b': return raw.button(op.b | 0, !!op.d);
    case 'w': return raw.wheel(Number(op.dx) || 0, Number(op.dy) || 0);
    case 'k': return raw.key(String(op.c), !!op.d);
    case 't': return raw.text(String(op.s || ''));
  }
}

module.exports = { create, apply, SCAN };
