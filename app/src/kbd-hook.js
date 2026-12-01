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

  let hook = null;
  let cb = null;
  const held = new Set();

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
            if (down) held.add(code); else held.delete(code);
            onKey(code, down, repeat);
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
