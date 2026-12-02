// Windows end-to-end test: two real NovaDesk apps on one Windows machine.
// Checks connecting, Fast mode video, and copy & paste of files (viewer Ctrl+V -> host).
// Run from app/: node test/win-e2e.js   (needs: playwright, the ID server deps at repo root)
const { _electron: electron } = require('playwright');
const { spawn } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..');
const ELECTRON = require('electron'); // path to electron.exe
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-e2e-'));

async function main() {
  const server = spawn(process.execPath, [path.join(APP, '..', 'server', 'server.js')], {
    env: { ...process.env, PORT: '8095', DB_FILE: path.join(TMP, 'ids.json') }, stdio: 'inherit',
  });
  await sleep(1500);
  // Diagnostic: run Electron directly for a few seconds and show what it prints
  await new Promise((resolve) => {
    const p = spawn(ELECTRON, [APP, '--enable-logging'], { env: { ...process.env, NOVADESK_PROFILE: path.join(TMP, 'p-diag'), ELECTRON_ENABLE_LOGGING: '1' } });
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => { p.kill(); }, 6000);
    p.on('exit', (code) => { clearTimeout(t); console.log('direct Electron run exit code:', code, '\n' + out.slice(-2000)); resolve(); });
  });
  const launch = (n) => electron.launch({ executablePath: ELECTRON, args: [APP], env: { ...process.env, NOVADESK_PROFILE: path.join(TMP, 'p-' + n) } });
  const A = await launch('host'), B = await launch('viewer');
  try {
    const a = await A.firstWindow(), b = await B.firstWindow();
    for (const [p, alias] of [[a, 'Host'], [b, 'Viewer']]) {
      p.on('console', (m) => { if (/\[files\]|error/i.test(m.text())) console.log(alias + ':', m.text()); });
      await p.evaluate((al) => window.nova.setConfig({ serverUrl: 'ws://localhost:8095', alias: al }), alias);
      await p.reload();
      await p.waitForFunction(() => document.getElementById('connText').textContent === 'Online', null, { timeout: 20000 });
    }
    const id = (await a.textContent('#myId')).replace(/\D/g, '');
    await b.fill('#addr', id);
    await b.press('#addr', 'Enter');
    let t;
    for (let i = 0; i < 60 && !t; i++) { t = B.context().pages().find((x) => x.url().includes('peer=' + id)); await sleep(250); }
    assert(t, 'session tab did not open');
    t.on('console', (m) => { if (/\[files\]|error/i.test(m.text())) console.log('Viewer tab:', m.text()); });
    // No passwords: the other PC gets an Accept / Deny popup
    await a.waitForSelector('#askDlg:not(.hidden)', { timeout: 20000 });
    await a.click('#acceptBtn');
    await t.waitForFunction(() => / [1-9]\d* fps/.test(document.getElementById('stats').textContent), null, { timeout: 30000 });
    await sleep(2000);
    console.log('stats:', await t.textContent('#stats'));
    console.log('fast mode:', await t.evaluate(() => !!S?.fast));

    // Both apps share this machine's clipboard; on two real PCs they don't. So the host
    // must not treat the viewer's copy as its own: switch off the host's clipboard watcher.
    await a.evaluate(() => { clearInterval(S.fileClipTimer); S.fileClipTimer = -1; });
    // --- copy files on the viewer side, Ctrl+V into the remote screen
    const src = path.join(TMP, 'copy-src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'nd-paste-test.txt'), 'pasted through NovaDesk');
    const files = require('../src/files');
    assert(await files.setClipboardFiles([path.join(src, 'nd-paste-test.txt')]), 'could not put test file on clipboard');
    await t.click('#stage');
    await t.keyboard.down('Control');
    await t.keyboard.press('KeyV');
    await t.keyboard.up('Control');
    // Either Ctrl+V sent them (paste-ready) or they were already sent ahead when copied (ready)
    await t.waitForFunction(() => window.__nd.log.some((l) => l === 'paste-ready true' || l.includes('already on the other PC (ready)')), null, { timeout: 30000 });
    const hostLog = await a.evaluate(() => window.__nd.log);
    const viewerLog = await t.evaluate(() => window.__nd.log);
    console.log('viewer steps:', viewerLog);
    console.log('host steps:', hostLog);
    const received = hostLog.find((l) => l.startsWith('received paste:') || l.startsWith('received clip:'));
    assert(received, 'host never received the pasted file');
    const recvPath = received.replace(/^received (paste|clip): /, '').split(', ')[0];
    assert.strictEqual(fs.readFileSync(recvPath, 'utf8'), 'pasted through NovaDesk');
    assert(hostLog.some((l) => l === 'clipboard set to received files: true'), 'host could not put the file on its clipboard');
    assert(viewerLog.some((l) => l === 'paste-ready true' || l.includes('(ready)')), 'viewer did not get confirmation');
    // no ping-pong: the host must not send the same file back
    await sleep(3000);
    const bounced = (await t.evaluate(() => window.__nd.log)).filter((l) => l.startsWith('receiving clip')).length;
    console.log('files bounced back to viewer:', bounced);
    assert(bounced === 0, 'files bounced back and forth');
    console.log('COPY & PASTE OF FILES (viewer -> host): OK');

    // --- wipe button: the files the viewer sent get deleted on the host
    assert(fs.existsSync(recvPath), 'received file missing before wipe');
    await t.click('#tbWipe');
    for (let i = 0; i < 40 && fs.existsSync(recvPath); i++) await sleep(250);
    assert(!fs.existsSync(recvPath), 'wipe did not delete the sent file');
    console.log('WIPE SENT FILES: OK');
  } finally {
    await A.close().catch(() => {});
    await B.close().catch(() => {});
    server.kill();
  }
}

main().then(() => process.exit(0), (e) => { console.error('E2E FAILED:', e); process.exit(1); });
