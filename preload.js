const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopFiles', {
  onOpenFiles(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('open-files', (_event, files) => callback(files));
  },
  readFile(token) {
    return ipcRenderer.invoke('read-open-file', token);
  },
});
