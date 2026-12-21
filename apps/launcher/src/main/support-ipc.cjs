'use strict';

// IPC for the Support page's Troubleshooter. Checks every game OptiShade is
// installed in and writes a plain-text report in OptiShade's data folder.
// Nothing is uploaded unless the user asks: then the logs zip they just saved goes to the OptiShade team's private
// diagnostics service (the window never names a file; only the zip made here is sent).

const path = require('node:path');
const fs = require('node:fs/promises');
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { isGameRunning, readEffectsInventory } = require('@optishade/game-installer');
const winTar = require('@optishade/win-tar');
const { collectReport, createLogPackage, uploadLogPackage } = require('@optishade/troubleshooter-report');
const i18n = require('@optishade/i18n');

const { t } = i18n;

// OptiShade's Discord, where testers share their logs (opened only when the user asks).
const DISCORD_URL = 'https://discord.gg/xKRRYmZBvW';

// A suggestion needs a few words to be useful, and stays short enough to read.
const SUGGESTION_MIN_CHARS = 10;
const SUGGESTION_MAX_CHARS = 2000;

function registerSupportHandlers({ installer, library, reportsDir, libraryDir, launcherLogsDir = null, hardwareFile = null, requireTrustedRenderer }) {
  let running = null;
  let lastPackage = null;
  let lastSent = null; // what goes with the zip: the user's own words and the games in the report
  let uploading = null;

  // The report saved to a file (and in the logs zip) stays in English, for whoever helps; the findings shown in the
  // window are in the window's language. collectReport's second argument, { t, tn }, is the report's language.
  const english = i18n.createTranslator(i18n.DEFAULT_LANGUAGE);
  const buildReport = async (translator = english) => collectReport({
    appVersion: require('./build-mark.cjs').versionLabel(),
    library: await (library.getPlannedScanned ? library.getPlannedScanned() : library.getPlanned()),
    tools: {
      readReceipt: installer.readReceipt,
      verify: installer.verify,
      // Effects in the game and in the shared effects library every game reads.
      inventory: (args) => readEffectsInventory({ ...args, libraryDir }),
      isRunning: isGameRunning,
    },
  }, { t: translator.t, tn: translator.tn });

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    });
  };

  handle('support:create-report', async () => {
    // One report at a time; a second click waits for the first.
    if (!running) {
      running = (async () => {
        // Shown in the window only: no file is saved (people sent the text file instead of their logs). Send logs
        // makes the report again and sends it with the logs.
        const shown = await buildReport(i18n.currentLanguage() === i18n.DEFAULT_LANGUAGE ? english : { t: i18n.t, tn: i18n.tn });
        return { report: { createdAt: shown.createdAt, findings: shown.findings, games: shown.games.map((game) => ({ name: game.name, healthy: game.healthy, api: game.api })) } };
      })().finally(() => { running = null; });
    }
    return running;
  });

  // Save logs: a zip the user saves and shares themselves.
  handle('support:send-logs', async ({ description, includeDumps }) => {
    if (String(description || '').trim().length < 20) throw new Error(t('Please describe the issue first: what you were doing and what went wrong. Without it, nobody can tell what to look for in your logs.'));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', ' ').slice(0, 16);
    const picked = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Save your OptiShade logs'),
      defaultPath: path.join(app.getPath('desktop'), `OptiShade logs ${stamp}.zip`),
      filters: [{ name: t('Zip file'), extensions: ['zip'] }],
    });
    if (picked.canceled || !picked.filePath) return { cancelled: true };
    const report = await buildReport(english);
    const hardware = hardwareFile ? await fs.readFile(hardwareFile, 'utf8').then(JSON.parse).catch(() => null) : null;
    const result = await createLogPackage({
      report,
      destination: picked.filePath.toLowerCase().endsWith('.zip') ? picked.filePath : `${picked.filePath}.zip`,
      description: typeof description === 'string' ? description : '',
      includeDumps: includeDumps === true,
      exeNames: report.games.map((game) => game.exeName).filter(Boolean),
      launcherLogsDir,
      hardware,
      workDir: path.join(reportsDir, 'staging'),
    });
    lastPackage = result.file;
    lastSent = { description: typeof description === 'string' ? description : '', game: report.games.map((game) => game.name).join(', '), dumps: result.dumps };
    return { logs: { name: path.basename(result.file), size: result.size, logs: result.logs, dumps: result.dumps, dumpsSkipped: result.dumpsSkipped } };
  });

  // Logs made only to be sent: in OptiShade's data folder, deleted once the service has them (kept to try again).
  const outgoing = path.join(reportsDir, 'outgoing');
  const sendOne = async () => {
    const sender = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const result = await uploadLogPackage({
      file: lastPackage,
      description: lastSent.description,
      game: lastSent.game,
      version: require('./build-mark.cjs').versionLabel(),
      onProgress: (sent, total, stage) => sender?.webContents.send('support:upload-progress', { sent, total, stage }),
    });
    if (path.dirname(lastPackage).toLowerCase() === outgoing.toLowerCase()) {
      await fs.rm(lastPackage, { force: true });
      await fs.rm(`${lastPackage}.upload.json`, { force: true });
    }
    return result;
  };

  // Send logs straight to the OptiShade team, the user's choice in the window: no file to save.
  handle('support:send-direct', async ({ description, includeDumps }) => {
    if (uploading) throw new Error(t('Your logs are already being sent.'));
    if (String(description || '').trim().length < 20) throw new Error(t('Please describe the issue first: what you were doing and what went wrong. Without it, nobody can tell what to look for in your logs.'));
    // Try again must never send an older zip when this one couldn't be made.
    lastPackage = null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', ' ').slice(0, 16);
    await fs.mkdir(outgoing, { recursive: true });
    const report = await buildReport(english);
    const hardware = hardwareFile ? await fs.readFile(hardwareFile, 'utf8').then(JSON.parse).catch(() => null) : null;
    const made = await createLogPackage({
      report,
      destination: path.join(outgoing, `OptiShade logs ${stamp}.zip`),
      description: typeof description === 'string' ? description : '',
      includeDumps: includeDumps === true,
      exeNames: report.games.map((game) => game.exeName).filter(Boolean),
      launcherLogsDir,
      hardware,
      workDir: path.join(reportsDir, 'staging'),
    });
    lastPackage = made.file;
    lastSent = { description: typeof description === 'string' ? description : '', game: report.games.map((game) => game.name).join(', '), dumps: made.dumps };
    uploading = sendOne().finally(() => { uploading = null; });
    const result = await uploading;
    return { reportId: result.reportId, logs: { logs: made.logs, dumps: made.dumps, dumpsSkipped: made.dumpsSkipped, size: made.size } };
  });

  // A suggestion for the OptiShade team, sent on its own: the user's words and the OptiShade version, no logs.
  let suggesting = null;
  handle('support:send-suggestion', async ({ text }) => {
    const words = String(text || '').trim();
    if (words.length < SUGGESTION_MIN_CHARS) throw new Error(t('Please write a little more, so the team knows what you have in mind.'));
    if (words.length > SUGGESTION_MAX_CHARS) throw new Error(t('Please keep your suggestion under {count} characters.', { count: SUGGESTION_MAX_CHARS }));
    if (suggesting) throw new Error(t('Your suggestion is already being sent.'));
    suggesting = (async () => {
      const version = require('./build-mark.cjs').versionLabel();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', ' ').slice(0, 16);
      const stage = path.join(reportsDir, 'staging', `suggestion ${stamp}`);
      const zip = path.join(outgoing, `OptiShade suggestion ${stamp}.zip`);
      await fs.mkdir(stage, { recursive: true });
      await fs.mkdir(outgoing, { recursive: true });
      try {
        await fs.writeFile(path.join(stage, 'Suggestion.txt'), `${version}\r\n${new Date().toISOString()}\r\n\r\n${words}\r\n`, 'utf8');
        winTar.pack({ from: stage, zip });
        const result = await uploadLogPackage({ file: zip, description: words, game: 'Suggestion', version });
        return { reportId: result.reportId };
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
        await fs.rm(zip, { force: true });
        await fs.rm(`${zip}.upload.json`, { force: true });
      }
    })().finally(() => { suggesting = null; });
    return suggesting;
  });

  // Send the last logs again (after a failed send), or the zip the user saved. One send at a time.
  handle('support:upload-logs', async () => {
    if (!lastPackage || !lastSent) throw new Error(t('Save your logs first.'));
    if (!uploading) uploading = sendOne().finally(() => { uploading = null; });
    const result = await uploading;
    return { reportId: result.reportId, already: result.already };
  });

  handle('support:show-logs', async () => {
    if (!lastPackage) throw new Error(t('No logs saved yet.'));
    shell.showItemInFolder(lastPackage);
    return {};
  });

  handle('support:open-discord', async () => {
    await shell.openExternal(DISCORD_URL);
    return {};
  });

  handle('support:open-reports', async () => {
    const failure = await shell.openPath(reportsDir);
    if (failure) throw new Error(failure);
    return {};
  });
}

module.exports = { registerSupportHandlers };
