'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('optishadeSetup', Object.freeze({
  info: () => ipcRenderer.invoke('setup:info'),
  chooseFolder: () => ipcRenderer.invoke('setup:choose-folder'),
  install: (choices) => ipcRenderer.invoke('setup:install', { startMenu: Boolean(choices?.startMenu), desktop: Boolean(choices?.desktop), agreed: choices?.agreed === true }),
  older: () => ipcRenderer.invoke('setup:older'),
  closeOlder: () => ipcRenderer.invoke('setup:close-older'),
  onScanProgress: (callback) => { ipcRenderer.on('setup:scan-progress', (_event, step) => callback({ name: String(step?.name || '') })); },
  setLanguage: (code) => ipcRenderer.invoke('setup:set-language', { code: typeof code === 'string' ? code : '' }),
  replaceOlder: () => ipcRenderer.invoke('setup:replace-older'),
  onReplacing: (callback) => {
    ipcRenderer.removeAllListeners('setup:replacing');
    ipcRenderer.on('setup:replacing', (event, progress) => callback({ done: Number(progress.done), total: Number(progress.total), name: String(progress.name) }));
  },
  launch: () => ipcRenderer.invoke('setup:launch'),
  close: () => ipcRenderer.invoke('setup:close'),
  onProgress: (callback) => {
    ipcRenderer.removeAllListeners('setup:progress');
    ipcRenderer.on('setup:progress', (event, progress) => callback({ done: Number(progress.done), total: Number(progress.total), phase: progress.phase === 'download' ? 'download' : 'copy', version: String(progress.version || '').slice(0, 20) }));
  },
}));

// The window's language and its strings, asked once before the page draws (see apps/launcher/src/main/language.cjs).
contextBridge.exposeInMainWorld('optishadeI18n', Object.freeze((() => { try { return ipcRenderer.sendSync('i18n:strings') || {}; } catch { return {}; } })()));
