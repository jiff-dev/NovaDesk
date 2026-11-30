// Entry point. `NovaDesk.exe --input-helper` runs the elevated input helper
// (started by a scheduled task on Windows); anything else runs the app.
const path = require('path');

if (process.argv.includes('--input-helper')) {
  const { app } = require('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(app.getPath('appData'), 'NovaDesk-helper'));
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => require('./helper').run(app));
} else {
  require('./app-main');
}
