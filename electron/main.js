'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const SOURCE_FILTERS = [
  { name: 'Z80 source', extensions: ['asm', 's', 'z80', 'txt', 'inc'] },
  { name: 'All files', extensions: ['*'] }
];

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f4f2ec',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    title: 'Z80 Simulator',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Keep the app on its own page: any web link goes to the browser instead.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (/^https?:/i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('file:open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Z80 source',
    properties: ['openFile'],
    filters: SOURCE_FILTERS
  });
  if (result.canceled || !result.filePaths.length) return { canceled: true };

  const filePath = result.filePaths[0];
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return { ok: true, name: path.basename(filePath), path: filePath, text };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('file:save', async (_event, payload) => {
  if (!payload || typeof payload.text !== 'string') return { error: 'Nothing to save' };

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Z80 source',
    defaultPath: payload.path || payload.name || 'program.asm',
    filters: SOURCE_FILTERS
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  try {
    await fs.writeFile(result.filePath, payload.text, 'utf8');
    return { ok: true, name: path.basename(result.filePath), path: result.filePath };
  } catch (err) {
    return { error: err.message };
  }
});
