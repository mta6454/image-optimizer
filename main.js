const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { start } = require('./server');

let win;
let server;
let pageReady = false;
let pending = [];
let flushTimer = null;
const openFileTokens = new Map();

// Mở file từ icon app (kéo thả lên Dock/taskbar, "Open With", dòng lệnh)
const OPENABLE = /\.(jpe?g|png|webp|gif|tiff?|avif|bmp|svg|pdf)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', pdf: 'application/pdf' };

function openExternalUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      Promise.resolve(shell.openExternal(parsed.href)).catch(() => {});
    }
  } catch (error) {}
}

function openPaths(paths) {
  pending.push(...paths.filter((p) => OPENABLE.test(p) && fs.existsSync(p)));
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 150); // gom nhiều file đến liên tiếp
}

function flush() {
  if (!win || !pageReady || !pending.length) return;
  const files = pending.splice(0).map((filePath) => {
    const token = crypto.randomUUID();
    openFileTokens.set(token, filePath);
    return {
      token,
      name: path.basename(filePath),
      mime: MIME[path.extname(filePath).slice(1).toLowerCase()] || 'application/octet-stream',
    };
  });
  win.webContents.send('open-files', files);
}

// Renderer chỉ đọc được các file đã được main process duyệt và cấp token một lần.
ipcMain.handle('read-open-file', async (event, token) => {
  if (!win || event.sender !== win.webContents || typeof token !== 'string') {
    throw new Error('Invalid file request');
  }
  const filePath = openFileTokens.get(token);
  if (!filePath) throw new Error('File token is invalid or already used');
  openFileTokens.delete(token);
  return fs.promises.readFile(filePath);
});

// macOS: kéo file vào icon Dock / double-click bằng "Open With" (có thể đến trước khi app sẵn sàng)
app.on('open-file', (e, p) => { e.preventDefault(); openPaths([p]); });

// Chỉ cho mở 1 cửa sổ app
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    openPaths(argv.slice(1)); // Windows/Linux: kéo file lên icon .exe khi app đang mở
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
      title: 'Image Optimizer',
      ...(hasIcon ? { icon: iconPath } : {}),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    });
    const appOrigin = `http://127.0.0.1:${started.port}`;
    win.webContents.on('did-finish-load', () => { pageReady = true; flush(); });
    win.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === appOrigin) return;
      } catch (error) {}
      event.preventDefault();
      openExternalUrl(url);
    });
    win.webContents.on('will-attach-webview', (event) => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    win.on('closed', () => { pageReady = false; openFileTokens.clear(); win = null; });
    win.loadURL(`${appOrigin}/`);
    openPaths(process.argv.slice(1)); // Windows/Linux: file truyền qua đối số khi khởi động

    // Chỉ mở link HTTP(S) bên ngoài bằng trình duyệt mặc định.
    win.webContents.setWindowOpenHandler(({ url }) => {
      openExternalUrl(url);
      return { action: 'deny' };
    });
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => server && server.close());
}
