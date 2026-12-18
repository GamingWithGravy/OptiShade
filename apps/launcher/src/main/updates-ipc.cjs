'use strict';

// Updates: OptiShade's own updates (installed in place, see @optishade/app-update),
// add-on updates from their authors' GitHub releases, and games whose parts are older than
// this OptiShade's. Looked for once when the launcher opens (Settings turns that off) and
// when the user presses Check; never in the background and never from a game. The renderer never sends a
// path: update files are picked in Windows' own dialog here, and the install folder is
// where this OptiShade.exe runs from.

const path = require('node:path');
const { addonUpdates } = require('@optishade/game-installer');
const appUpdate = require('@optishade/app-update');
const { readInstall } = require('@optishade/app-setup');
const { t } = require('@optishade/i18n');

// A launcher opened again soon doesn't ask again.
const RECHECK_MS = 3 * 60 * 60 * 1000;

function registerUpdatesHandlers({ updateStateFile, dataRoot, settings, language, gamesBehind, library, requireTrustedRenderer }) {
  const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
  const installDir = path.dirname(process.execPath);
  const workDir = path.join(dataRoot, 'updates');
  const helperPath = path.join(process.resourcesPath || '', 'tools', 'OptiShade Cleanup.exe');
  let staged = null;
  let lastCheck = null;
  let openChecked = false;
  // The message from the OptiShade team on Home (see @optishade/app-update's message.cjs).
  const messages = appUpdate.launcherMessage.createLauncherMessages({ cacheFile: path.join(dataRoot, 'launcher-message.json'), currentVersion: app.getVersion() });
  let messageAsked = null;

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {}, event)) };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    });
  };

  // OptiShade can update itself only where Setup installed it (not when run from source).
  async function canUpdate() {
    if (!app.isPackaged) return t('OptiShade is running from source, so it can\'t update itself here.');
    if (!(await readInstall(installDir))) return t('This copy of OptiShade wasn\'t installed with Setup, so it can\'t update itself. Run OptiShade Setup once to fix that.');
    return null;
  }

  const summary = (result) => ({ version: result.version, changed: result.changed, removed: result.removed });

  handle('updates:status', async () => {
    const state = await addonUpdates.readUpdateState(updateStateFile).catch(() => null);
    return {
      app: { version: app.getVersion(), configured: Boolean(appUpdate.UPDATE_SOURCE.repository), blocked: await canUpdate(), lastCheck, staged: staged ? summary(staged) : null },
      addons: state || null,
    };
  });

  // What can be updated right now, from what is already known.
  async function found() {
    const games = await gamesBehind().catch(() => []);
    return { app: Boolean(staged || lastCheck?.newer), games, count: games.length + (staged || lastCheck?.newer ? 1 : 0) };
  }

  // Asks OptiShade's GitHub release (once its repository is set) and the authors of add-ons that are in a game.
  async function check({ onlyIfOld }) {
    lastCheck = { at: new Date().toISOString(), ...(await appUpdate.checkForAppUpdate({ currentVersion: app.getVersion() })) };
    const addonsUsed = ((await library.getPlanned())?.games || []).some((game) => game.installed?.glassFix || game.installed?.atmosphere);
    const before = await addonUpdates.readUpdateState(updateStateFile).catch(() => null);
    const recent = before?.checkedAt && Date.now() - Date.parse(before.checkedAt) < RECHECK_MS;
    if (onlyIfOld ? addonsUsed && !recent : true) await addonUpdates.checkAddonUpdates({ stateFile: updateStateFile });
  }

  // The kept message straight away; then, once a launch and only when updates are looked for on opening, GitHub's.
  handle('message:kept', async () => ({ messages: await messages.readKept() }));
  handle('message:refresh', async () => {
    if (!messageAsked) {
      messageAsked = (await settings.read()).checkUpdates
        ? messages.refresh().catch(() => messages.shown())
        : Promise.resolve(messages.shown());
    }
    return { messages: await messageAsked };
  });
  handle('message:open-link', async ({ id }) => {
    const url = typeof id === 'string' ? messages.linkFor(id) : null;
    if (!url) throw new Error(t('That link is no longer there.'));
    await shell.openExternal(url);
    return {};
  });

  handle('updates:found', async () => found());

  // A newer OptiShade found when it opened: downloaded, checked and made ready by itself, in the background. It goes
  // in when the user restarts from the notice, or when OptiShade closes. Nobody downloads Setup again.
  let preparing = null;
  function prepareInBackground() {
    if (preparing || staged || !lastCheck?.newer || !lastCheck.latest) return;
    preparing = (async () => {
      if (await canUpdate()) return;
      const zipPath = await appUpdate.downloadAppUpdate({ latest: lastCheck.latest, dir: path.join(workDir, 'downloads') });
      staged = await appUpdate.stageAppUpdate({ zipPath, workDir: path.join(workDir, 'staging'), installDir, currentVersion: app.getVersion(), pid: process.pid });
      for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('updates:ready', summary(staged));
    })().catch(() => {}).finally(() => { preparing = null; });
  }
  // Closing OptiShade with an update ready: the helper puts it in once OptiShade has gone (it isn't started again).
  let closingWithUpdate = false;
  let applying = false;
  app.on('before-quit', (event) => {
    if (!staged || closingWithUpdate || applying) return;
    closingWithUpdate = true;
    event.preventDefault();
    appUpdate.applyAppUpdate({ planFile: staged.planFile, helperPath, tempDir: app.getPath('temp'), restart: false })
      .catch(() => {})
      .finally(() => app.quit());
  });

  // Once, when the launcher's window has opened.
  handle('updates:check-on-open', async () => {
    if ((await settings.read()).checkUpdates && !openChecked) {
      openChecked = true;
      await check({ onlyIfOld: true }).catch(() => {});
      prepareInBackground();
    }
    return found();
  });
  handle('updates:check', async () => {
    await check({ onlyIfOld: false });
    return { check: lastCheck, ...(await found()) };
  });
  handle('settings:read', async () => ({ settings: await settings.read() }));
  handle('settings:write', async (change) => {
    // A new language: saved, then every window loads again in it (the launcher's page does that itself).
    if (typeof change.language === 'string' && language && change.language !== language.current()) await language.change(change.language);
    const before = await settings.read();
    const next = await settings.write({ checkUpdates: change.checkUpdates, neuralAtStart: change.neuralAtStart });
    // "Start with neural rendering on" changed here: every game OptiShade is in takes it (a running one is left alone).
    let skipped = [];
    if (typeof change.neuralAtStart === 'boolean' && change.neuralAtStart !== before.neuralAtStart && library?.setNeuralAtStart) {
      ({ skipped } = await library.setNeuralAtStart(change.neuralAtStart).catch(() => ({ skipped: [] })));
    }
    return { settings: next, ...(skipped.length ? { skipped } : {}) };
  });

  handle('updates:download-app', async (_payload, event) => {
    const blocked = await canUpdate();
    if (blocked) throw new Error(blocked);
    if (!lastCheck?.newer || !lastCheck.latest) throw new Error(t('Check for updates first.'));
    const zipPath = await appUpdate.downloadAppUpdate({
      latest: lastCheck.latest,
      dir: path.join(workDir, 'downloads'),
      onBytes: (got, total) => { if (!event.sender.isDestroyed()) event.sender.send('updates:progress', { got, total }); },
    });
    staged = await appUpdate.stageAppUpdate({ zipPath, workDir: path.join(workDir, 'staging'), installDir, currentVersion: app.getVersion(), pid: process.pid });
    return { staged: summary(staged) };
  });

  // An update file the user has (a tester build, before releases are published).
  handle('updates:pick-file', async () => {
    const blocked = await canUpdate();
    if (blocked) throw new Error(blocked);
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose an OptiShade Setup or update file'),
      filters: [{ name: t('OptiShade Setup or update'), extensions: ['exe', 'zip'] }],
      properties: ['openFile', 'dontAddToRecent'],
    });
    if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
    // A Setup someone downloaded: its update is the zip at its end, checked as it's taken out.
    const zipPath = /\.exe$/i.test(picked.filePaths[0]) ? await appUpdate.zipFromSetup(picked.filePaths[0], path.join(workDir, 'downloads', 'picked-update.zip')) : picked.filePaths[0];
    staged = await appUpdate.stageAppUpdate({ zipPath, workDir: path.join(workDir, 'staging'), installDir, currentVersion: app.getVersion(), pid: process.pid });
    return { staged: summary(staged) };
  });

  // Hands the swap to the helper and closes OptiShade; the helper opens it again.
  handle('updates:apply-app', async () => {
    if (!staged) throw new Error(t('No update is ready yet.'));
    applying = true;
    await appUpdate.applyAppUpdate({ planFile: staged.planFile, helperPath, tempDir: app.getPath('temp') });
    setTimeout(() => app.quit(), 300);
    return {};
  });
}

module.exports = { registerUpdatesHandlers };
