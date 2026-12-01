'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('z80Desktop', {
  isDesktop: true,
  platform: process.platform,
  openFile: () => ipcRenderer.invoke('file:open'),
  saveFile: (name, text, filePath) => ipcRenderer.invoke('file:save', { name, text, path: filePath })
});
