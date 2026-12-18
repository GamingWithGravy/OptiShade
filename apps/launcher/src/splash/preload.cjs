'use strict';

// The splash window only receives checklist updates; it can't send anything.
const { contextBridge, ipcRenderer } = require('electron');

const STATES = new Set(['working', 'done', 'note', 'problem']);

contextBridge.exposeInMainWorld('optishadeSplash', Object.freeze({
  onStep: (callback) => {
    ipcRenderer.on('splash:step', (event, step) => {
      if (!STATES.has(step?.state)) return;
      callback({ id: String(step.id), state: step.state, detail: String(step.detail || '').slice(0, 200) });
    });
  },
}));

// The window's language and its strings, asked once before the page draws (see apps/launcher/src/main/language.cjs).
contextBridge.exposeInMainWorld('optishadeI18n', Object.freeze((() => { try { return ipcRenderer.sendSync('i18n:strings') || {}; } catch { return {}; } })()));
