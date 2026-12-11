// Windows low-level keyboard hook (WH_KEYBOARD_LL).
//
// While you control another PC, Windows would normally act on shortcuts itself
// (Win+R, Alt+Tab, the Win key, Ctrl+Esc...) and apps like Discord grab their global
// hotkeys first. A low-level hook sees every key before all of that, so while it's
// on we block the key here and send it to the remote PC instead.
// Ctrl+Alt+Del can't be hooked; Windows always handles that one itself.

const { SCAN } = require('./win-raw');

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x100, WM_SYSKEYDOWN = 0x104;
const LLKHF_EXTENDED = 0x01, LLKHF_INJECTED = 0x10;

// scan code + extended flag -> KeyboardEvent.code
const REV = new Map(Object.entries(SCAN).map(([code, [sc, ext]]) => [`${sc}:${ext ? 1 : 0}`, code]));

function create(onKey, { allowInjected = false } = {}) {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const KBD = koffi.struct('KBDLLHOOKSTRUCT', { vkCode: 'uint32', scanCode: 'uint32', flags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
  const HookProc = koffi.proto('intptr_t __stdcall NovaKeyboardProc(int nCode, uintptr_t wParam, void *lParam)');
  const SetWindowsHookExW = user32.func('void * __stdcall SetWindowsHookExW(int idHook, NovaKeyboardProc *lpfn, void *hmod, uint32 dwThreadId)');
  const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)');
  const CallNextHookEx = user32.func('intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, void *lParam)');
  const GetModuleHandleW = kernel32.func('void * __stdcall GetModuleHandleW(str16 name)');
  const ToUnicodeEx = user32.func('int __stdcall ToUnicodeEx(uint32 wVirtKey, uint32 wScanCode, uint8 *lpKeyState, uint16 *pwszBuff, int cchBuff, uint32 wFlags, void *dwhkl)');
  const GetKeyboardLayout = user32.func('void * __stdcall GetKeyboardLayout(uint32 idThread)');
  const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()');
  const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(void *hWnd, void *lpdwProcessId)');
  const GetKeyState = user32.func('int16 __stdcall GetKeyState(int nVirtKey)');

  let hook = null;
  let cb = null;
  const held = new Set();
  let caps = false;
  let dead = '';

  // The character this key makes with *this* PC's keyboard layout (so a German or French
  // keyboard types the right letters on a remote PC set to English, and the other way round).
  // Returns { ch, base }: ch with the modifiers held now, base with none (for Ctrl shortcuts).
  const COMBINE = { '´': '\u0301', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '¨': '\u0308', '"': '\u0308', '¸': '\u0327', 'ˇ': '\u030c', '°': '\u030a', '˘': '\u0306', '˝': '\u030b', '˛': '\u0328', '΄': '\u0301', '΅': '\u0344' };
  function charFor(vk, scan) {
    try {
      const hkl = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), null));
      const state = new Uint8Array(256);
      const has = (...c) => c.some((x) => held.has(x));
      const shift = has('ShiftLeft', 'ShiftRight'), ctrl = has('ControlLeft', 'ControlRight'), alt = has('AltLeft', 'AltRight');
      if (shift) state[0x10] = state[0xa0] = 0x80;
      if (ctrl) state[0x11] = state[0xa2] = 0x80;
      if (alt) state[0x12] = state[0xa5] = 0x80;
      if (caps) state[0x14] = 0x01;
      const out = new Uint16Array(8);
      // flag 4: don't touch Windows' own dead-key state (Windows 10 1607+)
      const n = ToUnicodeEx(vk, scan, state, out, 8, 4, hkl);
      const plain = new Uint8Array(256);
      const outB = new Uint16Array(8);
      const nb = ToUnicodeEx(vk, scan, plain, outB, 8, 4, hkl);
      const base = nb > 0 ? String.fromCharCode(...outB.slice(0, nb)) : '';
      if (n < 0) return { dead: String.fromCharCode(out[0]), base };
      return { ch: n > 0 ? String.fromCharCode(...out.slice(0, n)) : '', base };
    } catch { return { ch: '', base: '' }; }
  }
  // Dead keys (´ then e = é): combine them ourselves, like Windows does
  function compose(ch) {
    if (!dead) return ch;
    const d = dead;
    dead = '';
    if (ch === ' ') return d;
    const mark = COMBINE[d];
    if (mark) {
      const c = (ch + mark).normalize('NFC');
      if ([...c].length === 1) return c;
    }
    return d + ch;
  }

  function proc(nCode, wParam, lParam) {
    try {
      if (nCode >= 0 && lParam) {
        const k = koffi.decode(lParam, KBD);
        // Input injected by software (e.g. our own helper when this PC is being controlled) passes through.
        if (allowInjected || !(k.flags & LLKHF_INJECTED)) {
          const code = REV.get(`${k.scanCode}:${k.flags & LLKHF_EXTENDED ? 1 : 0}`);
          if (code) {
            const down = wParam === WM_KEYDOWN || wParam === WM_SYSKEYDOWN;
            const repeat = down && held.has(code);
            let info = null;
            if (down) {
              if (code === 'CapsLock' && !repeat) caps = !caps;
              info = charFor(k.vkCode, k.scanCode);
              if (info.dead) { dead = info.dead; info = { ch: '', base: info.base, deadKey: true }; }
              else if (info.ch && info.ch.charCodeAt(0) >= 0x20) info.ch = compose(info.ch);
            }
            if (down) held.add(code); else held.delete(code);
            onKey(code, down, repeat, info);
            return 1; // swallow it here: it goes to the remote PC instead
          }
        }
      }
    } catch { /* never break the user's keyboard */ }
    return CallNextHookEx(null, nCode, wParam, lParam);
  }

  return {
    get active() { return !!hook; },
    start() {
      if (hook) return true;
      try { caps = (GetKeyState(0x14) & 1) === 1; } catch {}
      dead = '';
      cb = koffi.register(proc, koffi.pointer(HookProc));
      hook = SetWindowsHookExW(WH_KEYBOARD_LL, cb, GetModuleHandleW(null), 0);
      if (!hook) { koffi.unregister(cb); cb = null; return false; }
      return true;
    },
    stop() {
      if (!hook) return;
      UnhookWindowsHookEx(hook);
      koffi.unregister(cb);
      hook = null;
      cb = null;
      // Let go of anything still held on the remote side.
      for (const code of held) { try { onKey(code, false, false); } catch {} }
      held.clear();
    },
  };
}

module.exports = { create, REV };
