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
  fs.renameSync(tmp, file);
}

ipcMain.on('save:read', (e) => {
  try {
    e.returnValue = fs.readFileSync(saveFile(), 'utf8');
  } catch {
    e.returnValue = null;
  }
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
