const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  selectImage: () => ipcRenderer.invoke('select-image'),
  selectVideo: () => ipcRenderer.invoke('select-video'),
  selectDrive: () => ipcRenderer.invoke('select-drive'),
  platform: process.platform,
  backendUrl: 'http://127.0.0.1:48201'
});
