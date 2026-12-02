// Session performance boost (Windows).
//
// When someone opens a heavy program on the controlled PC, Windows favours that app and
// slows down background apps (lower priority + "Efficiency mode" / EcoQoS). NovaDesk then
// can't capture and encode fast enough and the stream drops to a few fps.
// While a session runs we raise NovaDesk's processes to "above normal" priority and opt
// them out of power throttling, like AnyDesk does. Everything goes back to normal after.

const os = require('os');

let k = null;
function api() {
  if (k !== null) return k;
  try {
    const koffi = require('koffi');
    const kernel32 = koffi.load('kernel32.dll');
    const STATE = koffi.struct('PROCESS_POWER_THROTTLING_STATE', { Version: 'uint32', ControlMask: 'uint32', StateMask: 'uint32' });
    k = {
      STATE,
      size: koffi.sizeof(STATE),
      OpenProcess: kernel32.func('void * __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(void *h)'),
      SetProcessInformation: kernel32.func('bool __stdcall SetProcessInformation(void *h, int infoClass, PROCESS_POWER_THROTTLING_STATE *info, uint32 size)'),
    };
  } catch {
    k = false;
  }
  return k;
}

// Opt a process in or out of Windows power throttling (Efficiency mode / EcoQoS).
function setThrottling(pid, allow) {
  const a = api();
  if (!a) return false;
  const PROCESS_SET_INFORMATION = 0x0200;
  const ProcessPowerThrottling = 4;
  const h = a.OpenProcess(PROCESS_SET_INFORMATION, false, pid);
  if (!h) return false;
  try {
    // ControlMask: EXECUTION_SPEED (1) | IGNORE_TIMER_RESOLUTION (4). StateMask 0 = never throttle.
    const ok = a.SetProcessInformation(h, ProcessPowerThrottling, { Version: 1, ControlMask: allow ? 0 : 1 | 4, StateMask: 0 }, a.size);
    return !!ok;
  } finally {
    a.CloseHandle(h);
  }
}

function setPriority(pid, high) {
  try {
    os.setPriority(pid, high ? os.constants.priority.PRIORITY_ABOVE_NORMAL : os.constants.priority.PRIORITY_NORMAL);
    return true;
  } catch {
    return false;
  }
}

// pids: all NovaDesk processes (main, GPU, renderers, utility)
function apply(pids, on) {
  if (process.platform !== 'win32') return { priority: 0, throttling: 0 };
  let p = 0, t = 0;
  for (const pid of pids) {
    if (setPriority(pid, on)) p++;
    if (setThrottling(pid, !on)) t++;
  }
  return { priority: p, throttling: t };
}

module.exports = { apply, setThrottling, setPriority };
