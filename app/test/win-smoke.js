// Windows-only checks run in CI before building (plain Node, no Electron).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

(async () => {
  // 1. Input: move the real cursor and read it back.
  const raw = require('../src/win-raw').create();
  raw.moveTo(321, 234);
  await new Promise((r) => setTimeout(r, 150));
  const pos = raw.cursor();
  console.log('cursor after moveTo(321,234):', pos);
  assert(pos && Math.abs(pos.x - 321) <= 2 && Math.abs(pos.y - 234) <= 2, 'SendInput mouse move failed');
  raw.key('ShiftLeft', true); raw.key('ShiftLeft', false);
  const shape = raw.cursorShape();
  console.log('cursor shape:', shape);
  assert(typeof shape === 'string' && shape.length, 'cursor shape failed');
  console.log('input: OK');

  // 1b. Keyboard hook: catches keys system-wide (Win+R etc. go to the remote PC).
  {
    const koffi = require('koffi');
    const u32 = koffi.load('user32.dll');
    const MSG = koffi.struct('NOVA_MSG', { hwnd: 'void *', message: 'uint32', wParam: 'uintptr_t', lParam: 'intptr_t', time: 'uint32', x: 'long', y: 'long', priv: 'uint32' });
    const PeekMessageW = u32.func('bool __stdcall PeekMessageW(_Out_ NOVA_MSG *msg, void *hwnd, uint32 min, uint32 max, uint32 remove)');
    const got = [];
    const hook = require('../src/kbd-hook').create((code, down) => got.push(code + (down ? '+' : '-')), { allowInjected: true });
    assert(hook.start(), 'SetWindowsHookEx failed');
    // Win+R, exactly what users press
    raw.key('MetaLeft', true); raw.key('KeyR', true); raw.key('KeyR', false); raw.key('MetaLeft', false);
    const until = Date.now() + 1500;
    while (Date.now() < until && got.length < 4) { PeekMessageW({}, null, 0, 0, 1); await new Promise((r) => setTimeout(r, 5)); }
    hook.stop();
    console.log('keyboard hook saw:', got);
    assert.deepStrictEqual(got.slice(0, 4), ['MetaLeft+', 'KeyR+', 'KeyR-', 'MetaLeft-'], 'hook did not catch Win+R');
    console.log('keyboard hook: OK');
  }

  // 1c. Session boost: higher priority + no Efficiency-mode throttling for our own process
  {
    const perf = require('../src/perf');
    const r = perf.apply([process.pid], true);
    console.log('session boost applied:', r, 'priority now', require('os').getPriority(process.pid));
    assert(r.priority === 1 && r.throttling === 1, 'boost failed');
    assert.strictEqual(require('os').getPriority(process.pid), require('os').constants.priority.PRIORITY_ABOVE_NORMAL);
    const back = perf.apply([process.pid], false);
    assert(back.priority === 1 && back.throttling === 1, 'reset failed');
    console.log('session boost: OK');
  }

  // 1d. Tools menu: every tool exists on Windows; one-time startup entry for restart+reconnect
  {
    const { TOOLS } = require('../src/helper');
    const missing = [];
    for (const [name, get] of Object.entries(TOOLS)) {
      const [exe, args] = get();
      if (!fs.existsSync(exe)) missing.push(name + ' (' + exe + ')');
      for (const a of args) if (/\.msc$/i.test(a) && !fs.existsSync(a)) missing.push(name + ' (' + a + ')');
    }
    console.log('tools checked:', Object.keys(TOOLS).length, 'missing:', missing);
    assert.deepStrictEqual(missing, [], 'some tools are missing');
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
    execFileSync('reg', ['add', key, '/v', 'NovaDeskResumeTest', '/t', 'REG_SZ', '/d', '"C:\\x.exe" --hidden', '/f']);
    const q = execFileSync('reg', ['query', key, '/v', 'NovaDeskResumeTest'], { encoding: 'utf8' });
    assert(/--hidden/.test(q), 'RunOnce entry not written');
    execFileSync('reg', ['delete', key, '/v', 'NovaDeskResumeTest', '/f']);
    console.log('tools + restart startup entry: OK');
  }

  // 2. Files: expand / read / write round trip.
  const files = require('../src/files');
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-src-'));
  fs.mkdirSync(path.join(src, 'folder', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(src, 'folder', 'sub', 'b.bin'), Buffer.alloc(300000, 7));
  const items = await files.expand([path.join(src, 'a.txt'), path.join(src, 'folder')]);
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-dst-'));
  const batch = files.beginBatch('drop', dest);
  for (const it of items) {
    if (it.dir) { await files.makeDir(batch, it.rel); continue; }
    const w = await files.openWrite(batch, it.rel);
    const r = await files.openRead(it.path);
    for (let b; (b = await files.read(r, 65536)); ) await files.write(w, b);
    await files.closeRead(r); await files.closeWrite(w);
  }
  const res = files.endBatch(batch);
  assert.strictEqual(fs.readFileSync(path.join(dest, 'a.txt'), 'utf8'), 'hello');
  assert.strictEqual(fs.statSync(path.join(dest, 'folder', 'sub', 'b.bin')).size, 300000);
  console.log('file round trip: OK', res.items);

  // 3. File clipboard (what Ctrl+C / Ctrl+V of files uses).
  const ok = await files.setClipboardFiles(res.items);
  const got = await files.getClipboardFiles();
  console.log('clipboard set:', ok, 'got back:', got, 'error:', files.lastError());
  assert(ok && got.length === 2, 'file clipboard failed');
  const sig1 = files.clipboardFileSignature();
  console.log('clipboard file signature with files:', sig1);
  assert(sig1.startsWith('files:'), 'file clipboard not detected');
  execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', 'Set-Clipboard -Value "just text"']);
  const sig2 = files.clipboardFileSignature();
  console.log('clipboard file signature with text:', JSON.stringify(sig2));
  assert.strictEqual(sig2, '', 'text was mistaken for files');
  await files.setClipboardFiles(res.items);
  const sig3 = files.clipboardFileSignature();
  assert(sig3.startsWith('files:') && sig3 !== sig1, 'new copy not noticed');
  console.log('file copy detection: OK');

  // 4. Helper task registration script.
  const ps1 = path.join(__dirname, '..', 'build', 'task.ps1');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Exe', process.execPath], { encoding: 'utf8' });
  console.log('task.ps1:', out.trim() || 'registered');
  const q = execFileSync('schtasks', ['/Query', '/TN', '\\NovaDesk\\InputHelper', '/V', '/FO', 'LIST'], { encoding: 'utf8' });
  assert(/InputHelper/.test(q), 'task not registered');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Remove']);
  console.log('helper task: OK');
  console.log('ALL WINDOWS CHECKS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
