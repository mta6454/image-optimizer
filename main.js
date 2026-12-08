const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { start } = require('./server');

let win;
let server;

// Chỉ cho mở 1 cửa sổ app
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    // Cổng 0 = tự chọn cổng trống, không đụng app khác
    const started = await start(0);
    server = started.server;

    // Icon cho chế độ dev (`npm run app`); bản đóng gói đã nhúng icon sẵn
    const iconPath = path.join(__dirname, 'build', 'icon.png');
    const hasIcon = fs.existsSync(iconPath);
    if (hasIcon && process.platform === 'darwin' && app.dock) app.dock.setIcon(iconPath);

    win = new BrowserWindow({
      width: 1000,
      height: 800,
      title: 'WebP Optimizer',
      ...(hasIcon ? { icon: iconPath } : {}),
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    win.loadURL(`http://127.0.0.1:${started.port}/`);

    // Link ngoài mở bằng trình duyệt mặc định
    win.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => server && server.close());
}
