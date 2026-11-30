// Elevated input helper (Windows only).
//
// Windows won't let a normal app send mouse/keyboard input into admin windows
// (Task Manager, regedit, admin terminals...). The installer registers a scheduled
// task "\NovaDesk\InputHelper" that runs `NovaDesk.exe --input-helper` with the
// highest privileges, without a UAC prompt each time. The app starts that task;
// this process then connects to the app's named pipe and replays input it receives.
//
// The helper connects to the app (not the other way round) and checks that the
// pipe really belongs to this same NovaDesk.exe before trusting it, so another
// program can't use the elevated helper to type into admin windows.

const os = require('os');
const raw = require('./win-raw');

function pipeName() {
  const user = String(os.userInfo().username || 'user').replace(/[^\w.-]/g, '_');
  return `\\\\.\\pipe\\novadesk-input-${user}`;
}

function run(app) {
  const koffi = require('koffi');
  const k32 = koffi.load('kernel32.dll');
  const CreateFileW = k32.func('void * __stdcall CreateFileW(str16 name, uint32 access, uint32 share, void *sa, uint32 disp, uint32 flags, void *tmpl)');
  const ReadFile = k32.func('bool __stdcall ReadFile(void *h, _Out_ uint8_t *buf, uint32 n, _Out_ uint32 *read, void *ov)');
  const CloseHandle = k32.func('bool __stdcall CloseHandle(void *h)');
  const GetNamedPipeServerProcessId = k32.func('bool __stdcall GetNamedPipeServerProcessId(void *h, _Out_ uint32 *pid)');
  const OpenProcess = k32.func('void * __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
  const QueryFullProcessImageNameW = k32.func('bool __stdcall QueryFullProcessImageNameW(void *h, uint32 flags, _Out_ uint8_t *buf, _Inout_ uint32 *size)');

  const quit = (code = 0) => { try { app.exit(code); } catch { process.exit(code); } };
  const isInvalid = (h) => !h || koffi.address(h) === 0xffffffffffffffffn || koffi.address(h) === 0n;

  // Connect (retry briefly: the app may still be creating the pipe).
  const GENERIC_READ = 0x80000000, OPEN_EXISTING = 3;
  let pipe = null;
  const deadline = Date.now() + 10000;
  const tryOpen = () => {
    pipe = CreateFileW(pipeName(), GENERIC_READ, 0, null, OPEN_EXISTING, 0, null);
    if (!isInvalid(pipe)) return start();
    if (Date.now() > deadline) return quit(1);
    setTimeout(tryOpen, 200);
  };

  function serverIsNovaDesk() {
    const pid = [0];
    if (!GetNamedPipeServerProcessId(pipe, pid)) return false;
    const proc = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid[0]);
    if (isInvalid(proc)) return false;
    const buf = Buffer.alloc(32768 * 2);
    const size = [32768];
    const ok = QueryFullProcessImageNameW(proc, 0, buf, size);
    CloseHandle(proc);
    if (!ok) return false;
    const exe = buf.toString('utf16le', 0, size[0] * 2);
    return exe.toLowerCase() === process.execPath.toLowerCase();
  }

  function start() {
    if (!serverIsNovaDesk()) { CloseHandle(pipe); return quit(2); }
    const input = raw.create();
    const buf = Buffer.alloc(65536);
    let pending = '';
    const readNext = () => {
      const n = [0];
      ReadFile.async(pipe, buf, buf.length, n, null, (err, ok) => {
        if (err || !ok || n[0] === 0) { CloseHandle(pipe); return quit(0); } // app went away
        pending += buf.toString('utf8', 0, n[0]);
        let nl;
        while ((nl = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, nl);
          pending = pending.slice(nl + 1);
          try { raw.apply(input, JSON.parse(line)); } catch { /* ignore bad line */ }
        }
        if (pending.length > 1e6) pending = '';
        readNext();
      });
    };
    readNext();
  }

  tryOpen();
}

module.exports = { run, pipeName };
