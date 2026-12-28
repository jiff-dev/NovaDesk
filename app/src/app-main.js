// NovaDesk main process: window, tray, screen capture source, settings, input, files.
const { app, BrowserWindow, WebContentsView, Menu, Tray, nativeImage, ipcMain, session, desktopCapturer, screen, clipboard, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const input = require('./input');
const files = require('./files');
const system = require('./system');

// Microsoft Store version (MSIX package): the Store does the updates, not our own updater.
const isStore = !!process.windowsStore;

// CI self-test for the Store package (build-windows.yml): proves that registry and file writes from
// the packaged app (and the tools it starts, like the tweaks do) reach the real Windows, not a
// private per-app copy. Writes two harmless markers and quits.
const selftestArg = process.argv.find((a) => a.startsWith('--store-selftest='));
if (selftestArg) {
  // result goes to the folder given (outside AppData, never virtualized); the AppData marker is the check
  const dir = selftestArg.slice('--store-selftest='.length);
  const marker = path.join(os.homedir(), 'AppData', 'Local', 'NovaDeskStoreTest.txt');
  let markerOk = false;
  try { fs.writeFileSync(marker, 'yes'); markerOk = true; } catch {}
  require('child_process').execFile('reg', ['add', 'HKCU\\Software\\NovaDeskStoreTest', '/v', 'ok', '/t', 'REG_SZ', '/d', 'yes', '/f'], { windowsHide: true }, (err) => {
    try { fs.writeFileSync(path.join(dir, 'NovaDeskStoreTest.json'), JSON.stringify({ windowsStore: isStore, reg: !err, marker: markerOk, exe: process.execPath })); } catch {}
    app.exit(0);
  });
  return;
}

// NOVADESK_PROFILE=<dir> lets you run several copies side by side (or a portable profile).
if (process.env.NOVADESK_PROFILE) app.setPath('userData', path.resolve(process.env.NOVADESK_PROFILE));

// One copy per profile: opening it again just focuses the running window.
// Low-latency streaming: never throttle timers/rendering, prefer the fast GPU.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('force_high_performance_gpu');

if (!app.requestSingleInstanceLock()) app.quit();
// Windows shows desktop alerts ("Grandma's PC is online") only for an app with this ID; the
// installer gives the Start menu shortcut the same one (package.json build.appId).
if (process.platform === 'win32') app.setAppUserModelId('local.novadesk.app');
app.on('second-instance', (_e, argv) => { if (!argv.includes('--hidden')) showWindow(); });

let win;
let tray = null;
let quitting = false;
const startHidden = process.argv.includes('--hidden');
const isInstalled = app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR;

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
let captureDisplay = null; // the display currently being shared (physical-pixel rect)

const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { /* first run */ }
  if (!cfg.deviceKey) cfg.deviceKey = crypto.randomBytes(32).toString('hex');
  let def = 'ws://localhost:8080';
  try { def = require('./defaults.json').serverUrl || def; } catch { /* no baked-in default */ }
  // Use the built-in server unless the user picked their own. Old defaults (localhost, the
  // original railway.app address) move to the current one automatically.
  // (Only the old default port on localhost: a server someone runs on another port is kept.)
  const oldDefaults = /^wss?:\/\/((localhost|127\.0\.0\.1)(:8080)?|novadesk-production\.up\.railway\.app(:\d+)?)\/?$/;
  if (!cfg.serverUrl || oldDefaults.test(cfg.serverUrl)) cfg.serverUrl = def;
  // If the default server can't be reached, the app also tries this backup address.
  cfg.fallbackUrl = cfg.serverUrl === def ? 'wss://novadesk-production.up.railway.app' : null;
  if (cfg.alias == null) cfg.alias = os.hostname().slice(0, 40);
  if (!Array.isArray(cfg.iceServers)) cfg.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  saveConfig(cfg);
  return cfg;
}
function saveConfig(cfg) {
  fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
  fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2));
}

function physicalBounds(display) {
  // On Windows Electron reports DIPs; convert to real pixels for SendInput.
  if (process.platform === 'win32') return screen.dipToScreenRect(null, display.bounds);
  const s = display.scaleFactor;
  return { x: display.bounds.x * s, y: display.bounds.y * s, width: display.bounds.width * s, height: display.bounds.height * s };
}

// Title bar colours for the dark and light themes (Windows draws the min/max/close buttons)
const THEMES = { dark: { color: '#0d0f14', symbolColor: '#c9ced8' }, light: { color: '#eef1f6', symbolColor: '#3b4357' } };
function savedTheme() {
  try { return THEMES[JSON.parse(fs.readFileSync(cfgFile(), 'utf8')).theme] || THEMES.dark; } catch { return THEMES.dark; }
}
function createWindow() {
  const theme = savedTheme();
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 580,
    backgroundColor: theme.color,
    title: 'NovaDesk',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    autoHideMenuBar: true,
    // Our own dark title bar; Windows still draws the real min/max/close buttons on top.
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...theme, height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep streaming when minimized
      spellcheck: false, // skip loading spell-check dictionaries at startup
      v8CacheOptions: 'bypassHeatCheck', // cache compiled scripts right away so the next start is faster
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // The page crashed (e.g. during a graphics driver reinstall): load it again instead of a blank window
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || quitting) return;
    console.warn('main window crashed:', d.reason);
    setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.reload(); }, 1000);
  });
  win.once('ready-to-show', () => { if (!startHidden) win.show(); });
  win.on('resize', layoutTabs);
  win.on('focus', () => updateKeyboardCapture());
  win.on('blur', () => updateKeyboardCapture());
  // The page keeps running when hidden (on purpose, for sessions), so it doesn't know on its own
  // that nobody can see it: tell it, so decorations stop drawing right away.
  const seen = (v) => { if (win && !win.isDestroyed()) win.webContents.send('window:visible', v); };
  win.on('minimize', () => { updateKeyboardCapture(); seen(false); });
  win.on('hide', () => { updateKeyboardCapture(); seen(false); });
  win.on('show', () => seen(!win.isMinimized()));
  win.on('restore', () => seen(true));
  win.on('enter-full-screen', layoutTabs);
  win.on('leave-full-screen', () => {
    for (const t of tabs.values()) if (t.fullscreen) { t.fullscreen = false; t.view.webContents.send('tabs:fullscreen', false); }
    layoutTabs();
  });
  // Closing the window keeps NovaDesk running in the tray, so others can still connect.
  let toldAboutTray = false;
  win.on('close', (e) => {
    if (quitting || !tray) return;
    e.preventDefault();
    win.hide();
    if (!toldAboutTray && process.platform === 'win32') {
      toldAboutTray = true;
      tray.displayBalloon({ iconType: 'info', title: 'NovaDesk is still running', content: 'You can still be reached. Right-click the tray icon to quit.' });
    }
  });
}

// ---------------------------------------------------------------- drawing overlay
// A see-through window over the shared monitor that never takes clicks or focus. It is part of
// the captured screen, so the technician sees the same drawing the person at this PC sees.
let drawWin = null, drawReady = false, drawQueue = [];
function drawOverlay(msg) {
  if (!msg || typeof msg !== 'object') return;
  const d = screen.getAllDisplays().find((x) => x.id === captureDisplay?.id) || screen.getPrimaryDisplay();
  if (!drawWin || drawWin.isDestroyed()) {
    drawReady = false;
    drawQueue = [];
    drawWin = new BrowserWindow({
      ...d.bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
      webPreferences: { preload: path.join(__dirname, 'draw-preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    });
    drawWin.setIgnoreMouseEvents(true);
    drawWin.setAlwaysOnTop(true, 'screen-saver');
    drawWin.loadFile(path.join(__dirname, 'renderer', 'draw.html'));
    drawWin.webContents.once('did-finish-load', () => {
      drawReady = true;
      if (!drawWin || drawWin.isDestroyed()) return;
      drawWin.showInactive();
      for (const m of drawQueue.splice(0)) drawWin.webContents.send('draw', m);
    });
    drawWin.on('closed', () => { drawWin = null; });
  } else {
    const b = drawWin.getBounds();
    if (b.x !== d.bounds.x || b.y !== d.bounds.y || b.width !== d.bounds.width || b.height !== d.bounds.height) drawWin.setBounds(d.bounds);
  }
  if (drawReady) drawWin.webContents.send('draw', msg);
  else if (drawQueue.length < 500) drawQueue.push(msg);
}

// ---------------------------------------------------------------- session tabs
// Every remote session opens in its own tab: a WebContentsView under the title bar,
// running the same page in "tab mode" (?tab=<id>&peer=<desk id>).
const TITLE_H = 44;
const tabs = new Map(); // id -> { view, peer, title, state, fullscreen }
let activeTab = 'home';
let tabSeq = 0;

function layoutTabs() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  for (const [id, t] of tabs) {
    const full = t.fullscreen && win.isFullScreen();
    t.view.setBounds(full ? { x: 0, y: 0, width: w, height: h } : { x: 0, y: TITLE_H, width: w, height: Math.max(0, h - TITLE_H) });
    t.view.setVisible(id === activeTab);
  }
}
function sendTabs() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('tabs:list', {
    active: activeTab,
    tabs: [...tabs].map(([id, t]) => ({ id, peer: t.peer, title: t.title, state: t.state })),
  });
}
function activateTab(id) {
  activeTab = id === 'home' || tabs.has(id) ? id : 'home';
  layoutTabs();
  if (activeTab === 'home') win.webContents.focus();
  else tabs.get(activeTab).view.webContents.focus();
  sendTabs();
  updateKeyboardCapture();
}
// One session tab is kept ready in the background (page loaded, already on the ID server),
// so opening a session shows up instantly instead of after a few seconds.
let spare = null;
const newView = () => {
  const view = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, v8CacheOptions: 'bypassHeatCheck' },
  });
  view.setBackgroundColor('#0d0f14');
  return view;
};
function makeSpare() {
  if (spare || !win || win.isDestroyed()) return;
  const v = spare = newView();
  v.webContents.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { tab: 'spare' } });
  v.webContents.on('render-process-gone', () => { if (spare === v) { spare = null; setTimeout(makeSpare, 2000); } });
}
// The spare tab read the settings when it loaded. After a change (ID server, this desk's ID or name)
// it would still connect with the old ones, so swap it for a fresh one.
function refreshSpare() {
  const v = spare;
  if (!v) return;
  spare = null;
  try { v.webContents.close(); } catch {}
  setTimeout(makeSpare, 1500);
}
function openTab(peer) {
  peer = String(peer).replace(/\D/g, '');
  if (!/^\d{9}$/.test(peer)) return;
  for (const [id, t] of tabs) if (t.peer === peer && !t.closing) return activateTab(id);
  const id = 't' + (++tabSeq);
  let view;
  if (spare && !spare.webContents.isLoading()) {
    view = spare;
    spare = null;
    view.webContents.send('tabs:assign', peer);
  } else {
    view = newView();
    view.webContents.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { tab: id, peer } });
  }
  win.contentView.addChildView(view);
  tabs.set(id, { view, peer, title: peer.replace(/(\d{3})(?=\d)/g, '$1 '), state: 'connecting', fullscreen: false });
  view.webContents.on('render-process-gone', () => closeTab(id, 'The session tab crashed.'));
  activateTab(id);
  setTimeout(makeSpare, 1500); // get the next one ready
}
function closeTab(id, message) {
  const t = tabs.get(id);
  if (!t) return;
  tabs.delete(id);
  captureTabs.delete(id);
  updateKeyboardCapture();
  try { win.contentView.removeChildView(t.view); } catch {}
  try { t.view.webContents.close(); } catch {}
  if (t.fullscreen && win.isFullScreen()) win.setFullScreen(false);
  if (activeTab === id) activeTab = [...tabs.keys()].pop() || 'home';
  activateTab(activeTab);
  if (message) win.webContents.send('toast', message);
}
// ---- keyboard capture (Windows): Win+R, Alt+Tab, Discord hotkeys... go to the remote PC
// Only while a session tab is in front, this window is focused and that tab's remote screen has focus.
const captureTabs = new Set();
let kbdHook = null;
function updateKeyboardCapture() {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  const want = win.isFocused() && !win.isMinimized() && activeTab !== 'home' && captureTabs.has(activeTab);
  try {
    if (want && !kbdHook) {
      kbdHook = require('./kbd-hook').create((code, down, repeat, info) => {
        const t = tabs.get(activeTab);
        if (t) t.view.webContents.send('kbd:key', code, down, repeat, info || null);
      });
    }
    if (want) kbdHook.start(); else kbdHook?.stop();
  } catch (e) {
    console.warn('keyboard hook:', e.message);
  }
}

const tabOf = (sender) => [...tabs].find(([, t]) => t.view.webContents === sender)?.[0];

function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
    tray.setToolTip('NovaDesk');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open NovaDesk', click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', showWindow);
  } catch (e) {
    tray = null; // no system tray (some Linux desktops): closing the window quits
  }
}

// A graphics driver reinstall crashes Chromium's GPU process, often several times. After a few
// crashes Chromium gives up and closes the whole app ("GPU process isn't usable"): keep restarting
// it instead, and don't block 3D/canvas in pages after a crash.
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
app.disableDomainBlockingFor3DAPIs();
const tellPages = (channel) => { for (const wc of require('electron').webContents.getAllWebContents()) if (!wc.isDestroyed()) wc.send(channel); };
app.on('child-process-gone', (_e, d) => { if (d.type === 'GPU') { console.warn('GPU process gone:', d.reason); setTimeout(() => tellPages('gpu:reset'), 1500); } });

app.whenReady().then(() => {
  // Monitors added, removed or changed (a driver reinstall does all three): the host captures again.
  let dispTimer = null;
  const dispChanged = () => { clearTimeout(dispTimer); dispTimer = setTimeout(() => tellPages('display:changed'), 1500); };
  screen.on('display-added', dispChanged);
  screen.on('display-removed', dispChanged);
  screen.on('display-metrics-changed', (_e, _d, changed) => { if (changed.some((k) => k !== 'workArea')) dispChanged(); });

  // No app menu: its shortcuts (Ctrl+R, Ctrl+W, Alt...) would steal keys meant for the remote PC.
  Menu.setApplicationMenu(null);

  // getDisplayMedia() in the renderer lands here: share the chosen monitor, no picker dialog.
  session.defaultSession.setDisplayMediaRequestHandler(async (req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const displays = screen.getAllDisplays();
      const want = captureDisplay?.id ?? screen.getPrimaryDisplay().id;
      const source = sources.find((s) => s.display_id === String(want)) || sources[0];
      const display = displays.find((d) => String(d.id) === source.display_id) || screen.getPrimaryDisplay();
      captureDisplay = { id: display.id, rect: physicalBounds(display) };
      const res = { video: source };
      if (process.platform === 'win32' && req.audioRequested !== false) res.audio = 'loopback'; // system sound
      callback(res);
    } catch (e) {
      console.error('capture failed', e);
      callback({});
    }
  });

  const cfg = loadConfig();
  input.setLocalPriority(true); // always: the person at this PC wins

  ipcMain.handle('config:get', () => cfg);
  ipcMain.handle('update:state', () => lastUpdateState);
  ipcMain.handle('config:set', (_e, patch) => {
    const tabSettings = () => JSON.stringify([cfg.serverUrl, cfg.iceServers, cfg.id, cfg.alias]);
    const before = tabSettings();
    for (const k of ['serverUrl', 'iceServers', 'id', 'permanentPassword', 'alias']) if (k in patch) cfg[k] = patch[k];
    if ('serverUrl' in patch) {
      let def = null;
      try { def = require('./defaults.json').serverUrl; } catch {}
      cfg.fallbackUrl = cfg.serverUrl === def ? 'wss://novadesk-production.up.railway.app' : null;
    }
    saveConfig(cfg);
    if (tabSettings() !== before) refreshSpare();
    return cfg;
  });
  // ---- optional sign-in (Discord / Google) for technicians: see server/auth.js
  // Done here, not in the page: the page may only talk to the ID server over WebSocket.
  const httpBases = () => [cfg.serverUrl, cfg.fallbackUrl].filter(Boolean).map((u) => {
    try { const x = new URL(u); return (x.protocol === 'wss:' ? 'https://' : 'http://') + x.host; } catch { return null; }
  }).filter(Boolean);
  const getJson = async (url) => {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return { status: r.status, body: r.status === 200 ? await r.json() : null };
  };
  // Their picture, as a data: URL the page may show (only from Discord's or Google's picture servers)
  const avatars = new Map();
  async function avatarData(url) {
    if (typeof url !== 'string' || !/^https:\/\/(cdn\.discordapp\.com\/avatars|lh\d\.googleusercontent\.com)\//.test(url)) return '';
    if (avatars.has(url)) return avatars.get(url);
    let out = '';
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      const type = (r.headers.get('content-type') || '').split(';')[0];
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && /^image\/(png|jpeg|webp|gif)$/.test(type) && buf.length < 300 * 1024) out = `data:${type};base64,${buf.toString('base64')}`;
    } catch {}
    if (avatars.size > 50) avatars.clear();
    avatars.set(url, out);
    return out;
  }
  const cleanBadges = (b) => (Array.isArray(b) ? b.filter((x) => ['owner', 'staff', 'partner', 'supporter', 'beta'].includes(x)).slice(0, 5) : []);
  const cleanUid = (u) => (typeof u === 'string' && /^\w+:[\w.-]{1,64}$/.test(u) ? u : '');
  const accountChanged = () => { refreshSpare(); tellPages('auth:changed'); };
  ipcMain.handle('auth:providers', async () => {
    for (const base of httpBases()) {
      try { const r = await getJson(base + '/api/auth'); if (r.body) return { base, providers: (r.body.providers || []).filter((x) => /^\w+$/.test(x)) }; } catch {}
    }
    return { base: null, providers: [] };
  });
  let signingIn = null;
  ipcMain.handle('auth:start', async (_e, provider) => {
    if (!/^(discord|google|dev)$/.test(String(provider))) return { ok: false, error: 'unknown' };
    const { base, providers } = await (async () => {
      for (const b of httpBases()) { try { const r = await getJson(b + '/api/auth'); if (r.body) return { base: b, providers: r.body.providers || [] }; } catch {} }
      return { base: null, providers: [] };
    })();
    if (!base) return { ok: false, error: 'offline' };
    if (!providers.includes(provider)) return { ok: false, error: 'not-set-up' };
    const state = crypto.randomBytes(16).toString('hex');
    const mine = (signingIn = { state, cancelled: false });
    shell.openExternal(`${base}/auth/start?p=${provider}&s=${state}`);
    const until = Date.now() + 5 * 60000; // 5 minutes to finish in the browser
    let opened = false; // the browser reached the server (until then the server doesn't know this sign-in)
    while (Date.now() < until && !mine.cancelled) {
      await new Promise((r) => setTimeout(r, 1500));
      let r; try { r = await getJson(`${base}/auth/poll?s=${state}`); } catch { continue; }
      if (r.status === 202) opened = true;
      if (r.status === 404 && opened) return { ok: false, error: 'failed' }; // cancelled or failed in the browser
      if (r.status !== 200 || !r.body?.token) continue;
      const b = r.body;
      cfg.account = { token: String(b.token), name: String(b.name || '').slice(0, 40), handle: /^@[\w.]{2,32}$/.test(b.handle || '') ? b.handle : '', via: provider, avatar: await avatarData(b.avatar), uid: cleanUid(b.uid), badges: cleanBadges(b.badges) };
      saveConfig(cfg);
      accountChanged();
      return { ok: true, name: cfg.account.name };
    }
    return { ok: false, error: mine.cancelled ? 'cancelled' : 'timeout' };
  });
  ipcMain.on('auth:cancel', () => { if (signingIn) signingIn.cancelled = true; });
  ipcMain.handle('auth:signout', () => { if (cfg.account) { delete cfg.account; saveConfig(cfg); accountChanged(); } return true; });
  // The ID server sends the current badges each time the app connects (the list can change on the server)
  ipcMain.on('auth:who', (_e, w) => {
    if (!cfg.account || !w) return;
    const badges = cleanBadges(w.badges), uid = cleanUid(w.uid) || cfg.account.uid || '';
    if (JSON.stringify(badges) === JSON.stringify(cfg.account.badges || []) && uid === (cfg.account.uid || '')) return;
    cfg.account.badges = badges; cfg.account.uid = uid;
    saveConfig(cfg);
    accountChanged();
  });
  ipcMain.handle('auth:avatar', (_e, url) => avatarData(url));
  ipcMain.handle('displays:list', () => displayList());
  // ---- PC health + one-click fixes (this PC, for the technician connected to it)
  const asHelper = (op) => input.helperOp(op);
  ipcMain.handle('sys:specs', (_e, fresh) => system.specs(displayList().map((d) => ({ width: d.width, height: d.height, primary: d.primary })), !!fresh));
  ipcMain.handle('sys:live', () => system.live());
  ipcMain.handle('sys:startup', () => system.startupList());
  ipcMain.handle('sys:startupSet', (_e, scope, name, on) => system.startupSet(String(scope), String(name), !!on, asHelper));
  ipcMain.handle('sys:endTask', (_e, name) => system.endTask(String(name), asHelper));
  ipcMain.handle('sys:tweaks', () => system.tweaks());
  ipcMain.handle('sys:net', () => system.netInfo());
  ipcMain.handle('sys:netTest', () => system.netTest());
  ipcMain.handle('sys:security', () => system.security());
  ipcMain.handle('sys:problems', () => system.problems());
  ipcMain.handle('sys:apps', () => system.apps());
  ipcMain.handle('sys:uninstall', (_e, id) => system.uninstall(String(id)));
  ipcMain.handle('sys:fix', (e, id) => system.startFix(String(id), (ev) => { if (!e.sender.isDestroyed()) e.sender.send('sys:fix', ev); },
    { helperOp: asHelper, exePath: process.execPath, exeArgs: app.isPackaged ? [] : [app.getAppPath()] }));
  ipcMain.handle('sys:fixStop', (_e, run) => system.stopFix(String(run)));
  ipcMain.on('sys:idle', () => system.stopShell());
  // ---- drawing on this screen: the technician circles things; strokes fade by themselves
  ipcMain.on('draw:stroke', (_e, m) => drawOverlay(m));
  ipcMain.on('draw:end', () => { if (drawWin && !drawWin.isDestroyed()) drawWin.destroy(); drawWin = null; });
  const displayList = () =>
    screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      n: i + 1,
      primary: d.id === screen.getPrimaryDisplay().id,
      width: Math.round(d.size.width * d.scaleFactor),
      height: Math.round(d.size.height * d.scaleFactor),
      label: `Monitor ${i + 1} (${Math.round(d.size.width * d.scaleFactor)}x${Math.round(d.size.height * d.scaleFactor)})${d.id === screen.getPrimaryDisplay().id ? ' - primary' : ''}`,
    }));
  ipcMain.handle('displays:current', () => captureDisplay?.id ?? screen.getPrimaryDisplay().id);
  ipcMain.handle('displays:select', (_e, id) => {
    const d = screen.getAllDisplays().find((x) => x.id === id) || screen.getPrimaryDisplay();
    captureDisplay = { id: d.id, rect: physicalBounds(d) };
  });
  ipcMain.handle('input:supported', () => input.supported);
  ipcMain.on('input:event', (_e, ev) => {
    if (captureDisplay) input.handle(ev, captureDisplay.rect);
  });
  ipcMain.on('input:releaseAll', () => input.releaseAll());
  ipcMain.on('input:sessionEnded', () => input.sessionEnded());
  input.onPause((on) => { if (win && !win.isDestroyed()) win.webContents.send('input:paused', on); });
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.on('clipboard:write', (_e, text) => { if (typeof text === 'string') clipboard.writeText(text); });
  ipcMain.on('tabs:open', (_e, peer) => openTab(peer));
  ipcMain.on('tabs:activate', (_e, id) => activateTab(id));
  ipcMain.on('tabs:close', (e, id, message) => {
    const own = tabOf(e.sender);
    if (own) return closeTab(own, message); // the tab finished by itself
    // Closed from the tab bar: let the session say goodbye first, then close.
    const t = tabs.get(id);
    if (!t || t.closing) return;
    t.closing = true; // connecting to the same desk again right away opens a new tab, not this one
    t.view.webContents.send('tabs:end');
    setTimeout(() => closeTab(id), 1500);
  });
  ipcMain.on('tabs:update', (e, info) => {
    const id = tabOf(e.sender);
    const t = tabs.get(id);
    if (!t || !info) return;
    if (typeof info.title === 'string') t.title = info.title.slice(0, 40);
    if (typeof info.state === 'string') t.state = info.state;
    sendTabs();
  });
  ipcMain.on('tabs:fullscreen', (e, on) => {
    const t = tabs.get(tabOf(e.sender));
    if (!t) return;
    t.fullscreen = !!on;
    win.setFullScreen(!!on);
    layoutTabs();
  });
  ipcMain.handle('tabs:self', (e) => tabOf(e.sender) || null);
  // ---- remote-support tools + restart (Windows)
  ipcMain.handle('tools:run', (_e, what) => {
    if (process.platform !== 'win32') return { ok: false, error: 'windows-only' };
    const { TOOLS } = require('./helper');
    if (!TOOLS[what]) return { ok: false, error: 'unknown' };
    if (input.helperOp({ o: 'tool', what })) return { ok: true, admin: true };
    // no admin helper (portable build): open it normally; admin tools then show a UAC prompt on that PC
    const [exe, args] = TOOLS[what]();
    try { require('child_process').spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(); return { ok: true, admin: false }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('system:power', (_e, action, resumePeer) => {
    if (process.platform !== 'win32') return { ok: false, error: 'windows-only' };
    if (!['restart', 'shutdown'].includes(action)) return { ok: false, error: 'unknown' };
    if (action === 'restart' && /^\d{9}$/.test(String(resumePeer || ''))) {
      // One-time pass: the technician who restarted this PC may reconnect within 10 minutes without a new Accept.
      fs.writeFileSync(path.join(app.getPath('userData'), 'resume.json'), JSON.stringify({ peer: String(resumePeer), until: Date.now() + 10 * 60 * 1000 }));
      // Start NovaDesk once after the restart (RunOnce removes itself), hidden in the tray.
      const cmd = `"${process.execPath}" --hidden`;
      require('child_process').execFile('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce', '/v', 'NovaDeskResume', '/t', 'REG_SZ', '/d', cmd, '/f'], { windowsHide: true }, () => {});
    }
    // through the admin helper when possible; shutdown.exe also works for a normal user on their own PC
    setTimeout(() => {
      if (!input.helperOp({ o: 'power', action })) {
        const sd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'shutdown.exe');
        require('child_process').spawn(sd, action === 'restart' ? ['/r', '/t', '5'] : ['/s', '/t', '5'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
    }, 800);
    return { ok: true };
  });
  // After a NovaDesk restart: who may reconnect without Accept (read once, then gone).
  let resume = null;
  try {
    const f = path.join(app.getPath('userData'), 'resume.json');
    resume = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.rmSync(f, { force: true });
    if (!(resume?.until > Date.now())) resume = null;
  } catch { resume = null; }
  ipcMain.handle('resume:take', (_e, peer) => {
    const ok = !!resume && resume.peer === String(peer) && resume.until > Date.now();
    if (ok) resume = null; // single use
    return ok;
  });

  const sessionGone = (id) => {
    if (!busySessions.delete(id)) return;
    updateBoost();
    if (!busySessions.size && silentPending) setTimeout(trySilentUpdate, 30000); // give a reconnect a chance first
  };
  ipcMain.on('session:active', (e, on) => {
    const id = e.sender.id;
    if (!on) return sessionGone(id);
    if (busySessions.has(id)) return;
    busySessions.add(id);
    // A tab that crashes or is closed mid-session never says it's done: without this the session
    // boost stayed on and silent updates waited forever.
    const wc = e.sender;
    const gone = () => sessionGone(id);
    wc.once('destroyed', gone);
    wc.once('render-process-gone', gone);
    updateBoost();
  });
  ipcMain.on('kbd:capture', (e, on) => {
    const id = tabOf(e.sender);
    if (!id) return;
    if (on) captureTabs.add(id); else captureTabs.delete(id);
    updateKeyboardCapture();
  });
  ipcMain.on('window:theme', (_e, name) => {
    const th = THEMES[name];
    if (!th || !win) return;
    try { win.setTitleBarOverlay({ ...th, height: 44 }); } catch { /* not on this platform */ }
    win.setBackgroundColor(th.color);
    let c = {};
    try { c = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return; }
    if (c.theme !== name) saveConfig({ ...c, theme: name });
  });
  ipcMain.on('window:attention', () => {
    if (!win) return;
    if (!win.isVisible()) win.show();
    if (!win.isFocused()) win.flashFrame(true);
  });

  // ---- elevated input helper (Windows): lets remote control reach admin windows
  ipcMain.on('input:prepare', () => input.startHelper());
  ipcMain.on('cursor:watch', (_e, on) => input.watchCursorShape(!!on, (v) => { if (win && !win.isDestroyed()) win.webContents.send('cursor:shape', v); }));
  ipcMain.handle('input:helperStatus', () => input.helperStatus());
  // Is NovaDesk itself running as admin ("Run as administrator")? Only used to explain a failed capture.
  let elevated = null;
  ipcMain.handle('app:elevated', () => {
    if (process.platform !== 'win32') return false;
    if (elevated === null) {
      try { elevated = !!require('koffi').load('shell32.dll').func('bool __stdcall IsUserAnAdmin()')(); } catch { elevated = false; }
    }
    return elevated;
  });
  ipcMain.handle('input:elevate', () => input.elevateHelper(process.execPath, app.isPackaged ? [] : [app.getAppPath()]));

  // ---- files
  ipcMain.handle('files:expand', (_e, paths) => files.expand(paths.filter((p) => typeof p === 'string' && p)));
  ipcMain.handle('files:openRead', (_e, p) => files.openRead(p));
  ipcMain.handle('files:read', (_e, id, n) => files.read(id, Math.min(Number(n) || 65536, 1 << 20)));
  ipcMain.handle('files:closeRead', (_e, id) => files.closeRead(id));
  const PLACES = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads', pictures: 'Pictures', music: 'Music', videos: 'Videos' };
  // Linux without XDG folders reports the home folder for Documents, Downloads...: use ~/Documents etc.
  const placePath = (k) => {
    const p = app.getPath(k);
    return p === os.homedir() ? path.join(p, PLACES[k] || '') : p;
  };
  ipcMain.handle('files:beginBatch', (_e, purpose, dest) => {
    if (purpose === 'upload') {
      const dir = files.checkDir(dest);
      if (!dir) throw new Error('That folder is gone');
      return files.beginBatch('upload', null, dir);
    }
    if (purpose === 'download') return files.beginBatch('download', null, placePath('downloads'));
    return files.beginBatch(purpose, app.getPath('desktop'));
  });
  // ---- remote file browser (this PC, for the technician connected to it)
  ipcMain.handle('fs:list', async (_e, dir) => {
    if (dir) return files.listDir(String(dir));
    const places = Object.keys(PLACES).map((k) => { try { return { k, p: placePath(k) }; } catch { return null; } }).filter((x) => x && fs.existsSync(x.p));
    return { path: '', parent: null, places, drives: await files.drives(), home: os.homedir(), sep: path.sep };
  });
  ipcMain.handle('fs:mkdir', (_e, dir, name) => files.makeFolder(String(dir), String(name)));
  ipcMain.handle('fs:rename', (_e, dir, name, to) => files.renameItem(String(dir), String(name), String(to)));
  ipcMain.handle('fs:trash', async (_e, dir, names) => {
    let ok = 0, failed = 0;
    for (const p of files.itemPaths(String(dir), names)) {
      try { await shell.trashItem(p); ok++; } catch { failed++; }
    }
    return { ok, failed };
  });
  ipcMain.handle('fs:open', async (_e, dir, name) => {
    const [p] = files.itemPaths(String(dir), [String(name)]);
    if (!p) return { ok: false };
    const err = await shell.openPath(p);
    return { ok: !err, error: err || undefined };
  });
  ipcMain.handle('fs:paths', (_e, dir, names) => files.itemPaths(String(dir), names));
  ipcMain.handle('fs:downloads', () => placePath('downloads'));
  // A session report the technician wants to keep: Save as… (text file)
  ipcMain.handle('report:save', async (e, name, text) => {
    const owner = BrowserWindow.fromWebContents(e.sender) || win;
    const clean = String(name || 'NovaDesk report').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80);
    const r = await dialog.showSaveDialog(owner, { defaultPath: path.join(app.getPath('documents'), clean + '.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, String(text || '').replace(/\r?\n/g, os.EOL), 'utf8');
    return { ok: true, path: r.filePath };
  });
  // Backups and spreadsheets the technician keeps: Save as… / Open… (JSON backup, CSV history)
  ipcMain.handle('data:save', async (e, name, text, ext) => {
    const kind = { json: ['NovaDesk backup', 'json'], csv: ['Spreadsheet (CSV)', 'csv'] }[ext];
    if (!kind) return { ok: false };
    const owner = BrowserWindow.fromWebContents(e.sender) || win;
    const clean = String(name || 'NovaDesk').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80);
    const r = await dialog.showSaveDialog(owner, { defaultPath: path.join(app.getPath('documents'), clean + '.' + kind[1]), filters: [{ name: kind[0], extensions: [kind[1]] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    try {
      // CSV: a BOM so Excel reads Greek, Turkish, etc. names correctly
      fs.writeFileSync(r.filePath, (ext === 'csv' ? '\ufeff' : '') + String(text || ''), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
  ipcMain.handle('data:open', async (e) => {
    const owner = BrowserWindow.fromWebContents(e.sender) || win;
    const r = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: [{ name: 'NovaDesk backup', extensions: ['json'] }] });
    const p = r.filePaths?.[0];
    if (r.canceled || !p) return { ok: false };
    try {
      if (fs.statSync(p).size > 5 * 1048576) return { ok: false, error: 'too big' };
      return { ok: true, text: fs.readFileSync(p, 'utf8').replace(/^\ufeff/, '') };
    } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
  ipcMain.handle('files:mkdir', (_e, b, rel) => files.makeDir(b, rel));
  ipcMain.handle('files:openWrite', (_e, b, rel) => files.openWrite(b, rel));
  ipcMain.handle('files:write', (_e, id, buf) => files.write(id, buf));
  ipcMain.handle('files:closeWrite', (_e, id) => files.closeWrite(id));
  ipcMain.handle('files:endBatch', (_e, b) => files.endBatch(b));
  ipcMain.handle('files:abortBatch', (_e, b) => files.abortBatch(b));
  ipcMain.handle('files:clipGet', () => files.getClipboardFiles());
  ipcMain.handle('files:tempRoot', () => path.join(os.tmpdir(), 'NovaDesk'));
  ipcMain.handle('files:clipSet', (_e, paths) => files.setClipboardFiles(paths));
  ipcMain.handle('files:clipSig', () => files.clipboardFileSignature());
  ipcMain.handle('files:wipe', (_e, seconds) => files.wipeReceived(Math.min(Number(seconds) || 0, 3600)));
  ipcMain.on('files:clearLog', () => files.clearReceivedLog());
  // Open help links in the browser (only these addresses).
  const LINKS = { discord: 'https://discord.gg/z6YEMq3CGC', website: 'https://novadesk.download', changelog: 'https://novadesk.download/changelog', jifftweaks: 'https://jifftweaks.com', revtechx: 'https://revtechx.com' };
  ipcMain.on('app:openLink', (_e, name) => { if (LINKS[name]) shell.openExternal(LINKS[name]); });
  ipcMain.handle('app:diagnostics', () => ({
    version: app.getVersion(), windows: os.release(), arch: process.arch, electron: process.versions.electron,
    helper: input.helperStatus(), displays: screen.getAllDisplays().length, server: cfg.serverUrl,
  }));
  ipcMain.on('files:show', (_e, p) => { if (typeof p === 'string') shell.showItemInFolder(p); });

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:check', () => checkForUpdates());
  ipcMain.on('update:install', () => {
    input.releaseAll();
    quitting = true;
    if (updater) setImmediate(() => updater.quitAndInstall(true, true));
  });

  createWindow();
  createTray();
  win.webContents.once('did-finish-load', () => setTimeout(makeSpare, 2000));
  setupUpdater();
  if (process.platform === 'win32') input.startHelper();
  // Don't start with Windows (and remove the startup entry older versions added).
  if (isInstalled) app.setLoginItemSettings({ openAtLogin: false, args: ['--hidden'] });
});

app.on('before-quit', () => { quitting = true; system.stopAll(); });

// ---- silent updates through the elevated helper (no admin prompt, like AnyDesk's service)
const busySessions = new Set(); // webContents ids with a live session (hosting or viewing)

// While any session runs: higher priority, no Efficiency-mode throttling (see perf.js).
// Re-applied every 10 s so new processes (e.g. a new session tab) are covered too.
let boostTimer = null;
function updateBoost() {
  const on = busySessions.size > 0;
  const perf = require('./perf');
  const pids = () => app.getAppMetrics().map((m) => m.pid);
  if (on && !boostTimer) {
    perf.apply(pids(), true);
    boostTimer = setInterval(() => perf.apply(pids(), true), 10000);
  } else if (!on && boostTimer) {
    clearInterval(boostTimer);
    boostTimer = null;
    perf.apply(pids(), false);
  }
}
let silentPending = false;
let silentTried = 0;
function trySilentUpdate() {
  if (process.platform !== 'win32' || !isInstalled || isStore) return false;
  if (busySessions.size) { silentPending = true; return true; } // wait until nobody is connected
  if (Date.now() - silentTried < 10 * 60 * 1000) return true;   // at most every 10 minutes
  if (input.helperStatus() !== 'on') return false;
  silentTried = Date.now();
  silentPending = false;
  // Restart NovaDesk (not elevated) after the installer is done. Gives up if no installer shows up.
  const exe = process.execPath.replace(/'/g, "''");
  const waiter = `$t=0; while(-not (Get-Process -Name 'NovaDesk-*-setup' -ErrorAction SilentlyContinue)) { Start-Sleep 1; $t++; if ($t -gt 180) { exit } }
while (Get-Process -Name 'NovaDesk-*-setup' -ErrorAction SilentlyContinue) { Start-Sleep 1 }
Start-Sleep 2; Start-Process -FilePath '${exe}' -ArgumentList '--hidden'`;
  require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', waiter],
    { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  input.helperOp({ o: 'update' });
  return true;
}

// ---- auto-update (installed version only; the portable exe can't replace itself)
let updater = null;
let lastUpdateState = { state: 'idle' };
function sendUpdate(state) {
  lastUpdateState = state;
  if (win && !win.isDestroyed()) win.webContents.send('update:status', state);
}
function setupUpdater() {
  if (!app.isPackaged) return sendUpdate({ state: 'dev' });
  if (process.env.PORTABLE_EXECUTABLE_DIR) return sendUpdate({ state: 'portable' });
  if (isStore) return sendUpdate({ state: 'store' });
  try {
    updater = require('electron-updater').autoUpdater;
  } catch (e) {
    return sendUpdate({ state: 'error', error: e.message });
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  updater.on('update-not-available', () => sendUpdate({ state: 'latest' }));
  updater.on('update-available', (i) => { sendUpdate({ state: 'downloading', version: i.version, percent: 0 }); trySilentUpdate(); });
  updater.on('update-downloaded', () => trySilentUpdate());
  updater.on('download-progress', (p) => sendUpdate({ ...lastUpdateState, state: 'downloading', percent: Math.round(p.percent) }));
  updater.on('update-downloaded', (i) => sendUpdate({ state: 'ready', version: i.version }));
  updater.on('error', (e) => sendUpdate({ state: 'error', error: String(e?.message || e).split('\n')[0] }));
  win.webContents.once('did-finish-load', () => sendUpdate(lastUpdateState));
  checkForUpdates();
  setInterval(checkForUpdates, 10 * 60 * 1000);
  // Also look when the user comes back to the window, so a new version shows up within minutes
  win.on('focus', () => { if (Date.now() - lastCheck > 3 * 60 * 1000) checkForUpdates(); });
}
let lastCheck = 0;
function checkForUpdates() {
  if (!updater) return lastUpdateState;
  if (lastUpdateState.state === 'downloading' || lastUpdateState.state === 'ready') return lastUpdateState;
  lastCheck = Date.now();
  updater.checkForUpdates().catch(() => {});
  return lastUpdateState;
}

app.on('window-all-closed', () => {
  input.releaseAll();
  if (!tray) app.quit();
});
