// NovaDesk main process: window, screen capture source, settings, input injection.
const { app, BrowserWindow, Menu, ipcMain, session, desktopCapturer, screen, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const input = require('./input');

// NOVADESK_PROFILE=<dir> lets you run several copies side by side (or a portable profile).
if (process.env.NOVADESK_PROFILE) app.setPath('userData', path.resolve(process.env.NOVADESK_PROFILE));

// One copy per profile: opening it again just focuses the running window.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

let win;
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
}

app.whenReady().then(() => {
  // No app menu: its shortcuts (Ctrl+R, Ctrl+W, Alt...) would steal keys meant for the remote PC.
  Menu.setApplicationMenu(null);

  // getDisplayMedia() in the renderer lands here: share the chosen monitor, no picker dialog.
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const displays = screen.getAllDisplays();
      const want = captureDisplay?.id ?? screen.getPrimaryDisplay().id;
      const source = sources.find((s) => s.display_id === String(want)) || sources[0];
      const display = displays.find((d) => String(d.id) === source.display_id) || screen.getPrimaryDisplay();
      captureDisplay = { id: display.id, rect: physicalBounds(display) };
      const res = { video: source };
      if (process.platform === 'win32') res.audio = 'loopback'; // system sound
      callback(res);
    } catch (e) {
      console.error('capture failed', e);
      callback({});
    }
  });

  const cfg = loadConfig();
  input.setLocalPriority(cfg.localPriority !== false);

  ipcMain.handle('config:get', () => cfg);
  ipcMain.handle('update:state', () => lastUpdateState);
  ipcMain.handle('config:set', (_e, patch) => {
    for (const k of ['serverUrl', 'iceServers', 'id', 'permanentPassword', 'alias', 'localPriority']) if (k in patch) cfg[k] = patch[k];
    saveConfig(cfg);
    return cfg;
  });
  ipcMain.handle('displays:list', () =>
    screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `Monitor ${i + 1} (${Math.round(d.size.width * d.scaleFactor)}x${Math.round(d.size.height * d.scaleFactor)})${d.id === screen.getPrimaryDisplay().id ? ' - primary' : ''}`,
    }))
  );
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
  ipcMain.on('input:localPriority', (_e, on) => input.setLocalPriority(on));
  input.onPause((on) => { if (win && !win.isDestroyed()) win.webContents.send('input:paused', on); });
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.on('clipboard:write', (_e, text) => { if (typeof text === 'string') clipboard.writeText(text); });
  ipcMain.on('window:attention', () => { if (win && !win.isFocused()) win.flashFrame(true); });

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:check', () => checkForUpdates());
  ipcMain.on('update:install', () => {
    input.releaseAll();
    if (updater) setImmediate(() => updater.quitAndInstall(true, true));
  });

  createWindow();
  setupUpdater();
});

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
  app.quit();
});
