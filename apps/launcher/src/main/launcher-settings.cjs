'use strict';

// The launcher's own choices that the main process needs to know. Setup writes the language here too, so a save keeps
// every key it doesn't know about rather than dropping it.

const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { normaliseLanguage } = require('@optishade/i18n');

// neuralAtStart: "Start with neural rendering on", the choice the launcher gives every game (each game's in-game
// Settings can change it for that game).
// notesHiddenFor: the version whose patch notes the user chose not to see again (they show again with the next one).
// lastVersion: the version that ran last (a newer one at start means an update, however it was installed);
// notesShownFor: the version whose patch notes already opened by themselves (once, at its first start).
// componentsAfterUpdate: Update all updated the launcher too; its components are updated when it opens again.
const DEFAULTS = Object.freeze({ checkUpdates: true, language: 'en', neuralAtStart: false, notesHiddenFor: '', lastVersion: '', notesShownFor: '', componentsAfterUpdate: false });

function createLauncherSettings(file) {
  const clean = (saved) => (saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {});
  async function readRaw() {
    return clean(await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({})));
  }
  const shape = (saved) => ({
    checkUpdates: typeof saved.checkUpdates === 'boolean' ? saved.checkUpdates : DEFAULTS.checkUpdates,
    language: normaliseLanguage(saved.language),
    neuralAtStart: typeof saved.neuralAtStart === 'boolean' ? saved.neuralAtStart : DEFAULTS.neuralAtStart,
    notesHiddenFor: typeof saved.notesHiddenFor === 'string' ? saved.notesHiddenFor.slice(0, 20) : DEFAULTS.notesHiddenFor,
    lastVersion: typeof saved.lastVersion === 'string' ? saved.lastVersion.slice(0, 20) : DEFAULTS.lastVersion,
    notesShownFor: typeof saved.notesShownFor === 'string' ? saved.notesShownFor.slice(0, 20) : DEFAULTS.notesShownFor,
    componentsAfterUpdate: saved.componentsAfterUpdate === true,
  });
  async function read() {
    return shape(await readRaw());
  }
  /** At start, before any window opens: the language the windows are drawn in. */
  function readNow() {
    let saved = {};
    try { saved = clean(JSON.parse(fsSync.readFileSync(file, 'utf8'))); } catch { /* defaults */ }
    return shape(saved);
  }
  async function write(change) {
    const next = { ...(await readRaw()) };
    if (typeof change.checkUpdates === 'boolean') next.checkUpdates = change.checkUpdates;
    if (typeof change.language === 'string') next.language = normaliseLanguage(change.language);
    if (typeof change.neuralAtStart === 'boolean') next.neuralAtStart = change.neuralAtStart;
    if (typeof change.notesHiddenFor === 'string') next.notesHiddenFor = change.notesHiddenFor.slice(0, 20);
    if (typeof change.lastVersion === 'string') next.lastVersion = change.lastVersion.slice(0, 20);
    if (typeof change.notesShownFor === 'string') next.notesShownFor = change.notesShownFor.slice(0, 20);
    if (typeof change.componentsAfterUpdate === 'boolean') next.componentsAfterUpdate = change.componentsAfterUpdate;
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
    await fs.rename(temp, file);
    return shape(next);
  }
  return { read, readNow, write };
}

module.exports = { createLauncherSettings };
