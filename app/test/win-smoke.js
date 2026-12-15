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

  // 5. PC health (specs, live processes, startup apps) and one-click fixes.
  {
    const system = require('../src/system');
    const { runFix } = require('../src/fixes');
    let t = Date.now();
    const sp = await system.specs([]);
    console.log('specs in', Date.now() - t, 'ms:', JSON.stringify(sp).slice(0, 1500));
    assert(/Windows/i.test(sp.os?.name || ''), 'no Windows name');
    assert(sp.cpu?.name && sp.cpu.threads > 0, 'no CPU');
    assert(sp.pc?.ram > 0 && sp.volumes.length >= 1, 'no RAM / drives');
    assert(Array.isArray(sp.gpus) && Array.isArray(sp.disks) && Array.isArray(sp.net), 'lists missing');
    t = Date.now();
    await system.live();
    await new Promise((r) => setTimeout(r, 1200));
    const lv = await system.live();
    console.log('live in', Date.now() - t, 'ms: cpu', lv.cpu, 'ram', lv.ram, 'groups', lv.procs.length, lv.procs.slice(0, 5));
    assert(lv.procs.length > 5 && lv.procs.every((p) => p.name && p.pids.length), 'process list failed');
    assert(lv.procs.some((p) => p.protected), 'nothing marked protected');
    const name = 'NovaDeskStartupTest';
    execFileSync('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', name, '/t', 'REG_SZ', '/d', '"C:\\x.exe" --test', '/f']);
    const find = async () => (await system.startupList()).find((x) => x.name === name && x.scope === 'user');
    const e1 = await find();
    console.log('startup entry:', e1);
    assert(e1 && e1.on === true && /x\.exe/.test(e1.cmd), 'startup list failed');
    assert(await system.startupSetDirect('user', name, false), 'startup off failed');
    assert.strictEqual((await find()).on, false, 'still on');
    assert(await system.startupSetDirect('user', name, true), 'startup on failed');
    assert.strictEqual((await find()).on, true, 'still off');
    execFileSync('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', name, '/f']);
    execFileSync('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run', '/v', name, '/f']);
    console.log('startup apps: OK');

    const dir = path.join(os.tmpdir(), 'NovaDesk', 'fixes');
    fs.mkdirSync(dir, { recursive: true });
    const fix = (id, stopAfter) => new Promise((resolve) => {
      const log = path.join(dir, require('crypto').randomBytes(8).toString('hex') + '.log');
      fs.writeFileSync(log, '');
      const t0 = Date.now();
      if (stopAfter) setTimeout(() => fs.writeFileSync(log + '.stop', ''), stopAfter);
      runFix(id, log, { onDone: (code) => resolve({ code, ms: Date.now() - t0, log: fs.readFileSync(log, 'utf8') }) });
    });
    const dns = await fix('dns');
    console.log('fix dns:', dns);
    assert(dns.code === 0 && /@@ND-START/.test(dns.log) && /@@ND-EXIT 0/.test(dns.log) && /DNS/i.test(dns.log), 'dns fix failed');
    const pw = await fix('power');
    console.log('fix power:', pw);
    assert(pw.code === 0 && /Power plan:/.test(pw.log), 'power fix failed');
    const { PS_PREFIX } = require('../src/fixes');
    const sizes = execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS_PREFIX + 'Format-NdSize 19695456256; Format-NdSize 45613056; Format-NdSize $null', 'utf16le').toString('base64')],
      { encoding: 'utf8' }).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.trim());
    console.log('fix sizes:', sizes);
    assert(/^18[.,]3 GB$/.test(sizes[0]) && /^43[.,]5 MB$/.test(sizes[1]) && /^0[.,]0 MB$/.test(sizes[2]), 'size format failed');
    const sfc = await fix('sfc', 6000);
    console.log('fix sfc (stopped after 6 s):', sfc);
    assert(sfc.code === -1 && /Stopped\./.test(sfc.log) && sfc.ms < 15000, 'stopping a fix failed');
    if (!/[a-z]{4}/i.test(sfc.log.replace(/@@ND-\S+|Stopped\./g, ''))) console.log('note: no sfc text before it was stopped');
    const evs = [];
    await new Promise((resolve) => {
      const r = system.startFix('dns', (ev) => { evs.push(ev); if (ev.done) resolve(); }, {});
      console.log('startFix:', r);
      assert(r.ok && r.mode === 'direct', 'startFix failed');
    });
    console.log('startFix events:', JSON.stringify(evs));
    assert(evs.some((e) => e.lines.some((l) => /DNS/i.test(l))) && evs.at(-1).code === 0, 'fix events wrong');
    system.stopAll();
    console.log('PC health + fixes: OK');
  }

  // 6. Tweaks (read them all, switch two settings and back) and the newer PC checks.
  {
    const system = require('../src/system');
    const { runFix, TWEAKS } = require('../src/fixes');
    let t = Date.now();
    const tw = await system.tweaks();
    console.log('tweaks in', Date.now() - t, 'ms: build', tw.build, 'na', tw.na, JSON.stringify(tw.states));
    assert(!tw.error && tw.build > 0, 'tweaks read failed');
    const unknown = Object.keys(TWEAKS).filter((id) => typeof tw.states[id] !== 'boolean');
    assert.deepStrictEqual(unknown, [], 'some tweaks could not be read');
    const dir = path.join(os.tmpdir(), 'NovaDesk', 'fixes');
    fs.mkdirSync(dir, { recursive: true });
    const fix = (id) => new Promise((resolve) => {
      const log = path.join(dir, require('crypto').randomBytes(8).toString('hex') + '.log');
      fs.writeFileSync(log, '');
      runFix(id, log, { onDone: (code) => resolve({ code, log: fs.readFileSync(log, 'utf8') }) });
    });
    // neither restarts File Explorer: one plain registry value, one that also calls into user32
    for (const id of ['adid', 'stickykeys']) {
      const was = tw.states[id];
      const a = await fix(`tw-${id}-${was ? 'off' : 'on'}`);
      const mid = (await system.tweaks()).states[id];
      const b = await fix(`tw-${id}-${was ? 'on' : 'off'}`);
      const end = (await system.tweaks()).states[id];
      console.log(`tweak ${id}: ${was} -> ${mid} -> ${end}`, JSON.stringify(a.log.slice(-160)), JSON.stringify(b.log.slice(-160)));
      assert(a.code === 0 && b.code === 0 && /@@ND-EXIT 0/.test(a.log) && /Done\. Turned/.test(a.log) && /Done\. Turned/.test(b.log), `tweak ${id} did not run`);
      assert(mid === !was && end === was, `tweak ${id} did not switch and back`);
    }
    console.log('tweaks: OK');

    t = Date.now();
    const nets = await system.netInfo();
    console.log('netInfo in', Date.now() - t, 'ms:', JSON.stringify(nets).slice(0, 800));
    assert(nets.some((n) => n.up && (n.ipv4 || []).length), 'no network adapter with an address');
    t = Date.now();
    const nt = await system.netTest();
    console.log('netTest in', Date.now() - t, 'ms:', JSON.stringify(nt));
    assert(nt.dns && typeof nt.dns.ok === 'boolean' && nt.web && typeof nt.web.ok === 'boolean', 'network test failed');
    t = Date.now();
    const sec = await system.security();
    console.log('security in', Date.now() - t, 'ms:', JSON.stringify(sec));
    assert(sec.firewall.length && sec.firewall.every((f) => f.name && typeof f.on === 'boolean'), 'firewall not read');
    assert(sec.uac && typeof sec.uac.on === 'boolean', 'UAC not read');
    t = Date.now();
    const pr = await system.problems();
    console.log('problems in', Date.now() - t, 'ms:', JSON.stringify(pr).slice(0, 1500));
    assert(typeof pr.shutdowns === 'number' && ['crashes', 'hangs', 'bsod', 'errors', 'devices'].every((k) => Array.isArray(pr[k])), 'problems not read');
    assert(pr.errors.every((e) => e.source && e.count > 0), 'event list wrong');
    t = Date.now();
    const progs = await system.apps();
    console.log('apps in', Date.now() - t, 'ms:', progs.length, JSON.stringify(progs.slice(0, 4)));
    assert(progs.length >= 3 && progs.every((p) => /^[umw]:./.test(p.id) && p.name), 'program list failed');
    const gone = await system.uninstall('m:NovaDesk-no-such-program');
    const bad = await system.uninstall('x:..\\..');
    console.log('uninstall (missing, bad id):', gone, bad);
    assert(gone.ok === false && gone.error === 'gone' && bad.ok === false && bad.error === 'bad', 'uninstall checks wrong');
    system.stopAll();
    console.log('network, security, problems, programs: OK');
  }

  console.log('ALL WINDOWS CHECKS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
