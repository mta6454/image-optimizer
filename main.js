const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { start } = require('./server');

let win;
let server;
let pageReady = false;
let pending = [];
let flushTimer = null;

// Mở file từ icon app (kéo thả lên Dock/taskbar, "Open With", dòng lệnh)
const OPENABLE = /\.(jpe?g|png|webp|gif|tiff?|avif|bmp|svg|pdf)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', pdf: 'application/pdf' };

function openPaths(paths) {
  pending.push(...paths.filter((p) => OPENABLE.test(p) && fs.existsSync(p)));
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 150); // gom nhiều file đến liên tiếp
}

function flush() {
  if (!win || !pageReady || !pending.length) return;
  const list = pending.splice(0).map((p) => ({
    name: path.basename(p),
    mime: MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream',
    b64: fs.readFileSync(p).toString('base64'),
  }));
  win.webContents.executeJavaScript(`window.openFiles && window.openFiles(${JSON.stringify(list)})`).catch(() => {});
}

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
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    win.webContents.on('did-finish-load', () => { pageReady = true; flush(); });
    win.loadURL(`http://127.0.0.1:${started.port}/`);
    openPaths(process.argv.slice(1)); // Windows/Linux: file truyền qua đối số khi khởi động

    // Link ngoài mở bằng trình duyệt mặc định
    win.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => server && server.close());
}
