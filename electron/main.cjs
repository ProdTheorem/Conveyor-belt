const { app, BrowserWindow } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    useContentSize: true,
    resizable: true,
    backgroundColor: '#0d0f14',
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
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
