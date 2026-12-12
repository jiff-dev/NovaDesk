// Windows end-to-end test: two real NovaDesk apps on one Windows machine.
// Checks connecting, Fast mode video, copy & paste of files (viewer Ctrl+V -> host), and the 1.0
// help desk panel: PC health, a one-click fix, the file browser (download, upload, new folder),
// voice call, drawing on the other screen and the session report.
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
  const errors = [];
  const watch = (name, p) => p.on('pageerror', (e) => { errors.push(`${name}: ${e.message}`); console.log(`${name} PAGE ERROR:`, e.message); });
  try {
    const a = await A.firstWindow(), b = await B.firstWindow();
    watch('host', a);
    watch('viewer', b);
    for (const [p, alias] of [[a, 'Host'], [b, 'Viewer']]) {
      p.on('console', (m) => { if (/\[files\]|error/i.test(m.text())) console.log(alias + ':', m.text()); });
      await p.evaluate((al) => window.nova.setConfig({ serverUrl: 'ws://localhost:8095', alias: al }), alias);
      await p.reload();
      await p.waitForFunction(() => document.getElementById('connText').textContent === 'Online', null, { timeout: 20000 });
    }
    const id = (await a.textContent('#myId')).replace(/\D/g, '');
    await b.fill('#addr', id);
    await b.press('#addr', 'Enter');
    // The session opens in a new tab (URL has peer=<id>) or, more often, in the pre-loaded spare
    // tab (URL "?tab=spare"), which gets the peer afterwards through tabs:assign.
    const tabPeer = (x) => x.evaluate(() => (typeof TAB_PEER === 'undefined' ? null : TAB_PEER)).catch(() => null);
    let t;
    for (let i = 0; i < 60 && !t; i++) {
      for (const x of B.context().pages()) {
        if (x === b || !x.url().includes('tab=')) continue;
        if (x.url().includes('peer=' + id) || (await tabPeer(x)) === id) { t = x; break; }
      }
      if (!t) await sleep(250);
    }
    assert(t, 'session tab did not open');
    console.log('session tab:', t.url().includes('peer=') ? 'new tab' : 'pre-loaded spare tab');
    t.on('console', (m) => { if (/\[files\]|error/i.test(m.text())) console.log('Viewer tab:', m.text()); });
    watch('viewer tab', t);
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
    await t.click('#tbMore');
    await t.click('#tbWipe');
    for (let i = 0; i < 40 && fs.existsSync(recvPath); i++) await sleep(250);
    assert(!fs.existsSync(recvPath), 'wipe did not delete the sent file');
    console.log('WIPE SENT FILES: OK');

    // ---------------------------------------------------------------- 1.0 help desk panel
    // PC: health and specs of the other PC
    await t.click('#tbPC');
    await t.waitForSelector('#pcBody:not(.hidden)', { timeout: 60000 });
    const osName = await t.textContent('#pcOs');
    console.log('PC tab:', osName, '|', await t.textContent('#pcOsSub'));
    assert(/windows/i.test(osName), 'PC tab does not show Windows');
    await t.waitForFunction(() => document.querySelectorAll('#procList .proc').length > 5, null, { timeout: 20000 });
    console.log('health:', (await t.textContent('#pcHealth')).slice(0, 300));
    console.log('apps listed:', await t.evaluate(() => document.querySelectorAll('#procList .proc').length));
    console.log('PC TAB: OK');

    // Fixes: Flush DNS (no admin needed) from the panel
    await t.click('#tbFixes');
    await t.click('#fixList .fix:has-text("Flush DNS") .fix-go');
    await t.waitForSelector('#fixDone .fix-res', { timeout: 60000 });
    const fixRes = await t.textContent('#fixDone .fix-res');
    console.log('fix result:', fixRes);
    assert(await t.$('#fixDone .fix-res.ok'), 'Flush DNS did not finish');
    console.log('FIX FROM THE PANEL: OK');

    // Files: open a folder on the other PC, download a file, upload one, make a folder
    const browse = path.join(TMP, 'browse');
    fs.mkdirSync(browse, { recursive: true });
    fs.writeFileSync(path.join(browse, 'nd-download-test.txt'), 'downloaded through NovaDesk');
    await t.click('#tbFiles');
    await t.waitForSelector('#fsList .fs-place, #fsList .fs-drive', { timeout: 20000 });
    await t.evaluate((p) => fsGo(p), browse);
    await t.click('#fsList .fs-row:has-text("nd-download-test.txt")', { timeout: 20000 });
    const downloads = await B.evaluate(({ app }) => app.getPath('downloads'));
    const got = path.join(downloads, 'nd-download-test.txt');
    fs.rmSync(got, { force: true });
    await t.click('#fsDownload');
    for (let i = 0; i < 80 && !fs.existsSync(got); i++) await sleep(250);
    assert.strictEqual(fs.readFileSync(got, 'utf8'), 'downloaded through NovaDesk');
    fs.rmSync(got, { force: true });
    console.log('DOWNLOAD FROM THE OTHER PC: OK');
    const up = path.join(TMP, 'nd-upload-test.txt');
    fs.writeFileSync(up, 'uploaded through NovaDesk');
    await t.setInputFiles('#fsPick', up);
    for (let i = 0; i < 80 && !fs.existsSync(path.join(browse, 'nd-upload-test.txt')); i++) await sleep(250);
    assert.strictEqual(fs.readFileSync(path.join(browse, 'nd-upload-test.txt'), 'utf8'), 'uploaded through NovaDesk');
    console.log('UPLOAD TO THE OTHER PC: OK');
    await t.click('#fsNew');
    await t.keyboard.type('nd folder');
    await t.keyboard.press('Enter');
    for (let i = 0; i < 40 && !fs.existsSync(path.join(browse, 'nd folder')); i++) await sleep(250);
    assert(fs.existsSync(path.join(browse, 'nd folder')), 'new folder was not made');
    console.log('NEW FOLDER ON THE OTHER PC: OK');

    // Voice call: ring, answer (the test machine may have no microphone: the call still connects)
    await t.click('#tbCall');
    await a.waitForSelector('#hostRing:not(.hidden)', { timeout: 15000 });
    await a.click('#ringYes');
    await t.waitForFunction(() => !!S?.call?.on, null, { timeout: 20000 });
    await a.waitForFunction(() => !!S?.call?.on, null, { timeout: 20000 });
    await sleep(1500);
    console.log('VOICE CALL: OK');

    // Drawing: a stroke on the viewer shows up in a see-through window on the host
    await t.click('#tbDraw');
    const box = await t.locator('#inkLayer').boundingBox();
    await t.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await t.mouse.down();
    for (let k = 1; k <= 20; k++) await t.mouse.move(box.x + box.width * (0.4 + k * 0.01), box.y + box.height * 0.45);
    await t.mouse.up();
    let drawWin = false;
    for (let i = 0; i < 40 && !drawWin; i++) { drawWin = await A.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => /draw\.html/.test(w.webContents.getURL()) && w.isVisible())); if (!drawWin) await sleep(250); }
    assert(drawWin, 'the drawing window did not open on the host');
    await t.keyboard.press('Escape');
    console.log('DRAW ON THE OTHER SCREEN: OK');

    // Session report
    await t.click('#tbMore');
    await t.click('#tbReport');
    const report = await t.textContent('#reportText');
    console.log(report);
    assert(/Flush DNS/.test(report) && /Downloaded: 1/.test(report), 'report is missing what happened');
    await t.click('#reportClose');
    await t.click('#callEnd');
    console.log('SESSION REPORT: OK');
    assert.deepStrictEqual(errors, [], 'page errors');
  } finally {
    await A.close().catch(() => {});
    await B.close().catch(() => {});
    server.kill();
  }
}

main().then(() => process.exit(0), (e) => { console.error('E2E FAILED:', e); process.exit(1); });
