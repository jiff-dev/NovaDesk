// NovaDesk main process: window, tray, screen capture source, settings, input, files.
const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, session, desktopCapturer, screen, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const input = require('./input');
const files = require('./files');

// NOVADESK_PROFILE=<dir> lets you run several copies side by side (or a portable profile).
if (process.env.NOVADESK_PROFILE) app.setPath('userData', path.resolve(process.env.NOVADESK_PROFILE));

// One copy per profile: opening it again just focuses the running window.
// Low-latency streaming: never throttle timers/rendering, prefer the fast GPU.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('force_high_performance_gpu');

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWindow());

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
  // Use the built-in server unless the user picked their own (an old localhost setting gets upgraded).
  if (!cfg.serverUrl || /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(cfg.serverUrl)) cfg.serverUrl = def;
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

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 580,
    backgroundColor: '#0d0f14',
    title: 'NovaDesk',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    autoHideMenuBar: true,
    // Our own dark title bar; Windows still draws the real min/max/close buttons on top.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0d0f14', symbolColor: '#c9ced8', height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep streaming when minimized
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!startHidden) win.show(); });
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

app.whenReady().then(() => {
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
    for (const k of ['serverUrl', 'iceServers', 'id', 'permanentPassword', 'alias']) if (k in patch) cfg[k] = patch[k];
    saveConfig(cfg);
    return cfg;
  });
  ipcMain.handle('displays:list', () =>
    screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      n: i + 1,
      primary: d.id === screen.getPrimaryDisplay().id,
      width: Math.round(d.size.width * d.scaleFactor),
      height: Math.round(d.size.height * d.scaleFactor),
      label: `Monitor ${i + 1} (${Math.round(d.size.width * d.scaleFactor)}x${Math.round(d.size.height * d.scaleFactor)})${d.id === screen.getPrimaryDisplay().id ? ' - primary' : ''}`,
    }))
  );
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
  ipcMain.on('window:attention', () => {
    if (!win) return;
    if (!win.isVisible()) win.show();
    if (!win.isFocused()) win.flashFrame(true);
  });

  // ---- elevated input helper (Windows): lets remote control reach admin windows
  ipcMain.on('input:prepare', () => input.startHelper());
  ipcMain.handle('input:helperStatus', () => input.helperStatus());

  // ---- files
  ipcMain.handle('files:expand', (_e, paths) => files.expand(paths.filter((p) => typeof p === 'string' && p)));
  ipcMain.handle('files:openRead', (_e, p) => files.openRead(p));
  ipcMain.handle('files:read', (_e, id, n) => files.read(id, Math.min(Number(n) || 65536, 1 << 20)));
  ipcMain.handle('files:closeRead', (_e, id) => files.closeRead(id));
  ipcMain.handle('files:beginBatch', (_e, purpose) => files.beginBatch(purpose, app.getPath('desktop')));
  ipcMain.handle('files:mkdir', (_e, b, rel) => files.makeDir(b, rel));
  ipcMain.handle('files:openWrite', (_e, b, rel) => files.openWrite(b, rel));
  ipcMain.handle('files:write', (_e, id, buf) => files.write(id, buf));
  ipcMain.handle('files:closeWrite', (_e, id) => files.closeWrite(id));
  ipcMain.handle('files:endBatch', (_e, b) => files.endBatch(b));
  ipcMain.handle('files:abortBatch', (_e, b) => files.abortBatch(b));
  ipcMain.handle('files:clipGet', () => files.getClipboardFiles());
  ipcMain.handle('files:clipSet', (_e, paths) => files.setClipboardFiles(paths));
  ipcMain.handle('files:clipSig', () => files.clipboardFileSignature(clipboard));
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
  setupUpdater();
  if (process.platform === 'win32') input.startHelper();
  // Start with Windows (hidden, in the tray) like other remote desktop apps.
  if (isInstalled) app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
});

app.on('before-quit', () => { quitting = true; });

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
  try {
    updater = require('electron-updater').autoUpdater;
  } catch (e) {
    return sendUpdate({ state: 'error', error: e.message });
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  updater.on('update-not-available', () => sendUpdate({ state: 'latest' }));
  updater.on('update-available', (i) => sendUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  updater.on('download-progress', (p) => sendUpdate({ ...lastUpdateState, state: 'downloading', percent: Math.round(p.percent) }));
  updater.on('update-downloaded', (i) => sendUpdate({ state: 'ready', version: i.version }));
  updater.on('error', (e) => sendUpdate({ state: 'error', error: String(e?.message || e).split('\n')[0] }));
  win.webContents.once('did-finish-load', () => sendUpdate(lastUpdateState));
  checkForUpdates();
  setInterval(checkForUpdates, 30 * 60 * 1000);
}
function checkForUpdates() {
  if (!updater) return lastUpdateState;
  if (lastUpdateState.state === 'downloading' || lastUpdateState.state === 'ready') return lastUpdateState;
  updater.checkForUpdates().catch(() => {});
  return lastUpdateState;
}

app.on('window-all-closed', () => {
  input.releaseAll();
  if (!tray) app.quit();
});
