const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kioskCapture', {
  capture: () => ipcRenderer.invoke('capture-display'),
});
