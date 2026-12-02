// Exposes save.json read/write to the game (contextIsolation stays on).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('saveApi', {
  read: () => ipcRenderer.sendSync('save:read'),
  write: (json) => ipcRenderer.invoke('save:write', json),
  /** For quit: blocks until the file is written. */
  writeSync: (json) => ipcRenderer.sendSync('save:writeSync', json),
});
