const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nova', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  listDisplays: () => ipcRenderer.invoke('displays:list'),
  selectDisplay: (id) => ipcRenderer.invoke('displays:select', id),
  inputSupported: () => ipcRenderer.invoke('input:supported'),
  sendInput: (ev) => ipcRenderer.send('input:event', ev),
  releaseAll: () => ipcRenderer.send('input:releaseAll'),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.send('clipboard:write', text),
  attention: () => ipcRenderer.send('window:attention'),
  platform: process.platform,
});
