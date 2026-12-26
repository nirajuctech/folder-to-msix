const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 520, height: 260, autoHideMenuBar: true });
  await win.loadFile('index.html');
  // The check on Windows looks for this file. windowsStore is true when the app runs from an installed package.
  fs.writeFileSync(path.join(app.getPath('userData'), 'started.json'), JSON.stringify({ packaged: !!process.windowsStore, version: app.getVersion() }));
});
app.on('window-all-closed', () => app.quit());
