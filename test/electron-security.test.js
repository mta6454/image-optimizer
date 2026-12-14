'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('Electron exposes files through one-time IPC and blocks unsafe navigation', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-optimizer-electron-'));
  const testFile = path.join(tempDir, 'sample.jpg');
  fs.writeFileSync(testFile, Buffer.from('test-image-bytes'));

  const appHandlers = new Map();
  const ipcHandlers = new Map();
  const externalUrls = [];
  let browserWindow;
  let permissionHandler;

  class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.windowHandlers = new Map();
      this.sent = [];
      this.webContents = {
        handlers: new Map(),
        session: {
          setPermissionRequestHandler: (handler) => { permissionHandler = handler; },
        },
        on: (name, handler) => this.webContents.handlers.set(name, handler),
        send: (channel, payload) => this.sent.push({ channel, payload }),
        setWindowOpenHandler: (handler) => { this.windowOpenHandler = handler; },
      };
      browserWindow = this;
    }
    loadURL(url) { this.url = url; }
    on(name, handler) { this.windowHandlers.set(name, handler); }
  }

  const electron = {
    app: {
      on: (name, handler) => appHandlers.set(name, handler),
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      dock: null,
      quit: () => {},
    },
    BrowserWindow: FakeBrowserWindow,
    ipcMain: { handle: (name, handler) => ipcHandlers.set(name, handler) },
    shell: { openExternal: (url) => { externalUrls.push(url); } },
  };

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electron;
    if (request === './server' && parent && parent.filename.endsWith(`${path.sep}main.js`)) {
      return { start: async () => ({ server: { close: () => {} }, port: 43210 }) };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    require('../main');
  } finally {
    Module._load = originalLoad;
  }

  try {
    appHandlers.get('open-file')({ preventDefault() {} }, testFile);
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(browserWindow.options.webPreferences.contextIsolation, true);
    assert.equal(browserWindow.options.webPreferences.nodeIntegration, false);
    assert.equal(browserWindow.options.webPreferences.sandbox, true);
    assert.equal(browserWindow.options.webPreferences.webviewTag, false);
    assert.equal(browserWindow.url, 'http://127.0.0.1:43210/');

    browserWindow.webContents.handlers.get('did-finish-load')();
    const sent = browserWindow.sent.at(-1);
    assert.equal(sent.channel, 'open-files');
    assert.equal(sent.payload[0].name, 'sample.jpg');
    assert.equal('path' in sent.payload[0], false);
    assert.equal('b64' in sent.payload[0], false);

    const readFile = ipcHandlers.get('read-open-file');
    const data = await readFile({ sender: browserWindow.webContents }, sent.payload[0].token);
    assert.equal(Buffer.from(data).toString(), 'test-image-bytes');
    await assert.rejects(() => readFile({ sender: browserWindow.webContents }, sent.payload[0].token));

    const navigate = browserWindow.webContents.handlers.get('will-navigate');
    let prevented = false;
    navigate({ preventDefault: () => { prevented = true; } }, 'http://127.0.0.1:43210/settings');
    assert.equal(prevented, false);

    navigate({ preventDefault: () => { prevented = true; } }, 'https://example.com/path');
    assert.equal(prevented, true);
    assert.deepEqual(externalUrls, ['https://example.com/path']);

    browserWindow.windowOpenHandler({ url: 'file:///etc/passwd' });
    assert.deepEqual(externalUrls, ['https://example.com/path']);
    assert.deepEqual(browserWindow.windowOpenHandler({ url: 'https://example.org/' }), { action: 'deny' });
    assert.deepEqual(externalUrls, ['https://example.com/path', 'https://example.org/']);

    let permissionAllowed;
    permissionHandler(null, 'camera', (allowed) => { permissionAllowed = allowed; });
    assert.equal(permissionAllowed, false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
