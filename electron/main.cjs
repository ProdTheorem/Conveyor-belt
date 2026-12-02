const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// save.json in Electron's app data folder. Written as save.tmp, then renamed, so a crash never leaves half a file.
const saveFile = () => path.join(app.getPath('userData'), 'save.json');

function writeSave(json) {
  if (typeof json !== 'string') throw new Error('save must be a string');
  JSON.parse(json);
  const file = saveFile();
  const tmp = path.join(path.dirname(file), 'save.tmp');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, json);
  // Keep the previous save as save.bak, in case the new one is ever unreadable.
  // Only a file that still parses becomes the backup, so a bad save never replaces a good save.bak.
  const old = readOrNull(file);
  if (old !== null && parses(old)) fs.writeFileSync(path.join(path.dirname(file), 'save.bak'), old);
  fs.renameSync(tmp, file);
}

function parses(json) {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

ipcMain.on('save:read', (e) => {
  e.returnValue = readOrNull(saveFile());
});
ipcMain.on('save:readBackup', (e) => {
  e.returnValue = readOrNull(path.join(path.dirname(saveFile()), 'save.bak'));
});
ipcMain.on('save:keepCorrupt', (e, json) => {
  const name = 'save.corrupt.json';
  try {
    fs.writeFileSync(path.join(path.dirname(saveFile()), name), String(json));
  } catch {
    // Nothing more we can do; the notice still tells the player.
  }
  e.returnValue = name;
});
ipcMain.handle('save:write', (_e, json) => writeSave(json));
ipcMain.on('save:writeSync', (e, json) => {
  try {
    writeSave(json);
    e.returnValue = true;
  } catch {
    e.returnValue = false;
  }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    useContentSize: true,
    resizable: true,
    backgroundColor: '#0d0f14',
    webPreferences: {
      contextIsolation: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  win.setMenuBarVisibility(false);
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (process.env.FPS_TEST) {
    win.webContents.on('console-message', (e) => {
      const msg = e.message ?? '';
      if (msg.startsWith('FPSTEST')) {
        console.log(msg);
        app.quit();
      }
    });
  }
  if (devUrl) win.loadURL(process.env.FPS_TEST ? `${devUrl}?fpstest` : devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
