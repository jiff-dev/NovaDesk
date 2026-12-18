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
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const raw = require('./win-raw');

// ---- silent updates (like AnyDesk's service)
// The app asks for {o:'update'} when nobody is connected. Running elevated, the helper installs the
// update without a UAC prompt, so PCs nobody sits at stay up to date. Everything comes from our own
// HTTPS server and the installer must match the SHA-512 from latest.yml before it runs. It's saved
// in ProgramData, where normal users can't change files an admin created.
const UPDATE_FEEDS = ['https://novadesk.download/update', 'https://novadesk-production.up.railway.app/update'];
const newer = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
};
let updating = false;
async function silentUpdate(app) {
  if (updating) return;
  updating = true;
  try {
    let yml = null, base = null;
    for (const b of UPDATE_FEEDS) {
      try { const r = await fetch(b + '/latest.yml', { cache: 'no-store' }); if (r.ok) { yml = await r.text(); base = b; break; } } catch {}
    }
    if (!yml) return;
    const version = /^version:\s*(\S+)/m.exec(yml)?.[1];
    const file = /^path:\s*(\S+)/m.exec(yml)?.[1];
    const sha512 = /^sha512:\s*(\S+)/m.exec(yml)?.[1];
    if (!version || !file || !sha512 || !/^[\w.\-]+\.exe$/.test(file)) return;
    if (!newer(version, app.getVersion())) return;
    const res = await fetch(`${base}/${encodeURIComponent(file)}`);
    if (!res.ok) return;
    const data = Buffer.from(await res.arrayBuffer());
    if (crypto.createHash('sha512').update(data).digest('base64') !== sha512) return;
    const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'NovaDesk', 'updates');
    fs.mkdirSync(dir, { recursive: true });
    for (const old of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, old), { force: true }); } catch {} }
    const dest = path.join(dir, file);
    fs.writeFileSync(dest, data);
    if (crypto.createHash('sha512').update(fs.readFileSync(dest)).digest('base64') !== sha512) return;
    // /S = silent. The app (not elevated) restarts itself once the installer is done.
    spawn(dest, ['/S', '--updated'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => app.exit(0), 1500);
  } catch (e) {
    console.warn('silent update failed', e.message);
  } finally {
    updating = false;
  }
}

// ---- remote-support tools (like AnyDesk/TeamViewer quick actions)
// A FIXED list of built-in Windows tools. Opened from this elevated helper, they start as admin
// without a UAC prompt the remote technician couldn't click. Nothing outside this list can run.
const SYS = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const TOOLS = {
  taskmgr: () => [path.join(SYS(), 'Taskmgr.exe'), []],
  services: () => [path.join(SYS(), 'mmc.exe'), [path.join(SYS(), 'services.msc')]],
  devmgmt: () => [path.join(SYS(), 'mmc.exe'), [path.join(SYS(), 'devmgmt.msc')]],
  diskmgmt: () => [path.join(SYS(), 'mmc.exe'), [path.join(SYS(), 'diskmgmt.msc')]],
  eventvwr: () => [path.join(SYS(), 'mmc.exe'), [path.join(SYS(), 'eventvwr.msc')]],
  regedit: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'regedit.exe'), []],
  msconfig: () => [path.join(SYS(), 'msconfig.exe'), []],
  control: () => [path.join(SYS(), 'control.exe'), []],
  appwiz: () => [path.join(SYS(), 'control.exe'), ['appwiz.cpl']],
  powercfg: () => [path.join(SYS(), 'control.exe'), ['powercfg.cpl']],
  resmon: () => [path.join(SYS(), 'resmon.exe'), []],
  msinfo: () => [path.join(SYS(), 'msinfo32.exe'), []],
  powershell: () => [path.join(SYS(), 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoExit']],
  cmd: () => [path.join(SYS(), 'cmd.exe'), ['/k']],
  settings: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), ['ms-settings:']],
  winupdate: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), ['ms-settings:windowsupdate']],
  security: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), ['windowsdefender:']],
  netconn: () => [path.join(SYS(), 'control.exe'), ['ncpa.cpl']],
  firewall: () => [path.join(SYS(), 'control.exe'), ['firewall.cpl']],
  printers: () => [path.join(SYS(), 'control.exe'), ['printers']],
  sysprops: () => [path.join(SYS(), 'SystemPropertiesAdvanced.exe'), []],
  taskschd: () => [path.join(SYS(), 'mmc.exe'), [path.join(SYS(), 'taskschd.msc')]],
  lock: () => [path.join(SYS(), 'rundll32.exe'), ['user32.dll,LockWorkStation']],
};
function launchTool(what) {
  const t = TOOLS[what];
  if (!t) return;
  const [exe, args] = t();
  try { spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(); } catch (e) { console.warn('tool', what, e.message); }
}
// Restart / shut down this PC. Fixed commands only.
function power(action) {
  const shutdownExe = path.join(SYS(), 'shutdown.exe');
  const args = action === 'restart' ? ['/r', '/t', '5', '/c', 'NovaDesk: restarting for remote support']
    : action === 'shutdown' ? ['/s', '/t', '5', '/c', 'NovaDesk: shutting down'] : null;
  if (!args) return;
  try { spawn(shutdownExe, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch (e) { console.warn('power', e.message); }
}

// End a process the app (not elevated) couldn't end. Never this helper or the app itself.
function killPid(pid) {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid || pid === process.ppid) return;
  try { process.kill(pid); } catch (e) { console.warn('kill', pid, e.message); }
}

function pipeName() {
  const user = String(os.userInfo().username || 'user').replace(/[^\w.-]/g, '_');
  return `\\\\.\\pipe\\novadesk-input-${user}`;
}

function pipeArg() {
  const i = process.argv.indexOf('--pipe');
  const v = i > 0 ? String(process.argv[i + 1] || '') : '';
  return /^\\\\\.\\pipe\\novadesk-input-[\w.-]+$/.test(v) ? v : null;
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
    pipe = CreateFileW(pipeArg() || pipeName(), GENERIC_READ, 0, null, OPEN_EXISTING, 0, null);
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
          try {
            const op = JSON.parse(line);
            if (op?.o === 'update') silentUpdate(app);
            else if (op?.o === 'tool') launchTool(String(op.what));
            else if (op?.o === 'power') power(String(op.action));
            // one-click fixes (fixed list, see fixes.js), end task, machine-wide startup apps
            else if (op?.o === 'fix') require('./fixes').runFix(String(op.id), String(op.log));
            else if (op?.o === 'kill') killPid(op.pid);
            else if (op?.o === 'startup') require('./system').startupSetDirect(String(op.scope), String(op.name), !!op.on);
            else raw.apply(input, op);
          } catch { /* ignore bad line */ }
        }
        if (pending.length > 1e6) pending = '';
        readNext();
      });
    };
    readNext();
  }

  tryOpen();
}

module.exports = { run, pipeName, TOOLS };
