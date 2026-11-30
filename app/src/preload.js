const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nova', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  listDisplays: () => ipcRenderer.invoke('displays:list'),
  selectDisplay: (id) => ipcRenderer.invoke('displays:select', id),
  inputSupported: () => ipcRenderer.invoke('input:supported'),
  sendInput: (ev) => ipcRenderer.send('input:event', ev),
  releaseAll: () => ipcRenderer.send('input:releaseAll'),
  sessionEnded: () => ipcRenderer.send('input:sessionEnded'),
  setLocalPriority: (on) => ipcRenderer.send('input:localPriority', on),
  onPaused: (cb) => ipcRenderer.on('input:paused', (_e, on) => cb(on)),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.send('clipboard:write', text),
  attention: () => ipcRenderer.send('window:attention'),
  platform: process.platform,
  version: () => ipcRenderer.invoke('app:version'),
  updateState: () => ipcRenderer.invoke('update:state'),
  checkUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdate: (cb) => ipcRenderer.on('update:status', (_e, st) => cb(st)),
});
