// Entry point. `NovaDesk.exe --input-helper` runs the elevated input helper (started by a
// scheduled task on Windows), `--run-fix <id> <log>` runs one fix after a UAC prompt;
// anything else runs the app.
const path = require('path');

if (process.argv.includes('--input-helper')) {
  const { app } = require('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(app.getPath('appData'), 'NovaDesk-helper'));
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => require('./helper').run(app));
} else if (process.argv.includes('--run-fix')) {
  // Elevated copy started through a UAC prompt (portable version, no helper): runs ONE fix from the
  // fixed list in fixes.js, writing to its log, then quits.
  const { app } = require('electron');
  const i = process.argv.indexOf('--run-fix');
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(app.getPath('appData'), 'NovaDesk-helper'));
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => require('./fixes').runFix(String(process.argv[i + 1]), String(process.argv[i + 2]), { onDone: () => app.exit(0) }));
} else {
  require('./app-main');
}
