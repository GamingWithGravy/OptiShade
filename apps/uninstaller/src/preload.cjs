'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('optishadeUninstall', Object.freeze({
  info: () => ipcRenderer.invoke('uninstall:info'),
  run: (choices) => ipcRenderer.invoke('uninstall:run', { keepSettings: Boolean(choices?.keepSettings), removeData: Boolean(choices?.removeData), leaveUnfinished: choices?.leaveUnfinished === true }),
  close: () => ipcRenderer.invoke('uninstall:close'),
}));

// The window's language and its strings, asked once before the page draws (see apps/launcher/src/main/language.cjs).
contextBridge.exposeInMainWorld('optishadeI18n', Object.freeze((() => { try { return ipcRenderer.sendSync('i18n:strings') || {}; } catch { return {}; } })()));
