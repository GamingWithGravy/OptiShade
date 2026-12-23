'use strict';

// OptiShade uninstaller: OptiShade.exe started with --uninstall (from the Start menu's
// "Uninstall OptiShade 1.0", "Uninstall OptiShade.exe" in its folder, OptiShade's
// Settings, or Windows' Apps & features). Removes OptiShade from every game first, putting back what
// it replaced, then removes the app's own files, shortcuts and entry once it
// has closed. Files OptiShade doesn't own are never deleted.

const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BrowserWindow, ipcMain, shell } = require('electron');
const setup = require('@optishade/app-setup');
const { createInstaller, createNvidiaSettings, isGameRunning, atmosphere, toneMapper } = require('@optishade/game-installer');
const { queryValue } = require('@optishade/win-registry');
const { t } = require('@optishade/i18n');

const rendererPath = path.join(__dirname, 'renderer', 'index.html');
const rendererUrl = pathToFileURL(rendererPath).href;
const isUninstallerPage = require('@optishade/app-setup').samePage(rendererPath);

function startUninstaller({ app, installDir: startedFrom, localPaths, systemTempDir }) {
  // Started from the download folder instead of the installed one: the install is found from its Windows entry.
  let installDir = startedFrom;
  const findInstall = async () => {
    if (await setup.readInstall(startedFrom)) return startedFrom;
    const location = await queryValue(setup.UNINSTALL_KEY, 'InstallLocation').catch(() => null);
    return location && (await setup.readInstall(location)) ? location : startedFrom;
  };
  const installer = createInstaller({ dataDir: localPaths.userData });
  const nvidia = createNvidiaSettings({ helperPath: path.join(process.resourcesPath || '', 'tools', 'OptiShade NVIDIA Settings.exe'), recordFile: path.join(localPaths.userData, 'nvidia-settings.json'), tempDir: localPaths.temp });
  const desktop = setup.createDesktop({
    shell,
    startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    desktopDir: app.getPath('desktop'),
  });
  let running = false;
  let finished = false;

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      if (event.senderFrame !== event.sender.mainFrame || !isUninstallerPage(event.senderFrame.url)) throw new Error('Not allowed.');
      try {
        return { ok: true, ...(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    });
  };

  handle('uninstall:info', async () => {
    installDir = await findInstall();
    await installer.recoverInterrupted().catch(() => {});
    const install = await setup.readInstall(installDir);
    const games = await installer.listInstalled();
    return {
      installed: install ? { version: install.version, dir: installDir } : null,
      nvidia: (await nvidia.list()).map((item) => item.name),
      games: games.map((receipt) => ({ name: receipt.gameName, folder: receipt.exeDir, files: receipt.files.length })),
    };
  });

  // MSFS 2024's EFB app, which AtmosphereMod's set-up added beside the sim.
  async function dropEfbApp() {
    const file = path.join(localPaths.root, 'runtimes', 'atmosphere-mod', 'efb.json');
    const record = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (!record) return;
    await atmosphere.removeEfbApp(record);
    await fs.rm(file, { force: true });
  }

  handle('uninstall:run', async ({ keepSettings, removeData, leaveUnfinished }) => {
    if (running || finished) throw new Error(t('The uninstaller has already run.'));
    running = true;
    try {
      // 1. Every game first, each on its own: one that can't be finished doesn't hold up the others.
      const games = [];
      for (const receipt of await installer.listInstalled()) {
        const result = receipt.exeName && (await isGameRunning(path.join(receipt.exeDir, receipt.exeName)))
          ? { status: 'failed', error: t('The game is running. Close it and try again.') }
          : await installer.uninstall({ gameKey: receipt.gameKey, keepSettings: Boolean(keepSettings) });
        // FS24 Native Tonemapper OptiShade installed goes too (its settings and presets stay).
        const problems = [];
        if (!['failed', 'unavailable'].includes(result.status) && receipt.exeDir) await toneMapper.removeToneMapper({ exeDir: receipt.exeDir, appsFile: path.join(localPaths.root, 'runtimes', toneMapper.TONE_MAPPER_APPS_FILE), keepSettings: true }).catch((error) => problems.push(t('{part} couldn\'t be removed: {error}', { part: toneMapper.TONE_MAPPER_NAME, error: error.message })));
        games.push({ name: receipt.gameName, status: result.status, removed: result.removed?.length || 0, kept: (result.kept || []).map((item) => item.path), restored: result.restored || [], notPutBack: (result.notPutBack || []).map((item) => item.path), gameGone: Boolean(result.gameGone), needsAdmin: Boolean(result.needsAdmin), error: result.error || null, problems });
      }
      const unfinished = games.filter((game) => ['failed', 'unavailable'].includes(game.status));
      // The app stays, so it can be tried again, unless the user chooses to remove it anyway.
      if (unfinished.length && leaveUnfinished !== true) return { finished: false, games, problem: t('OptiShade is still in the games below, so nothing else has been removed yet.') };
      if (!unfinished.length) {
        await dropEfbApp().catch(() => {});
        // The shaders OptiShade built for AtmosphereMod (the player's own weather settings and presets stay).
        await atmosphere.removeAtmosphereBuild().catch(() => null);
      }
      // NVIDIA driver settings OptiShade changed go back to what they were.
      const driver = await nvidia.restore().then((done) => ({ restored: done.restored }), (error) => ({ error: error.message }));
      // With a game left unfinished its record is kept, so installing OptiShade again can finish removing it.
      removeData = Boolean(removeData) && !unfinished.length;
      // 2. The app itself: shortcuts and Apps & features now, files once OptiShade has closed.
      const install = await setup.readInstall(installDir);
      // A copy not installed by Setup keeps its files; its data can still go.
      const plan = install ? await setup.uninstallApp({ targetDir: installDir, desktop }) : { files: [], folders: [] };
      if (install || removeData) {
        // The windowless helper in resources/tools finishes the job after this window closes.
        await setup.scheduleRemoval({ targetDir: installDir, ...plan, dataDir: removeData ? localPaths.root : null, tempDir: systemTempDir, helperPath: path.join(process.resourcesPath, 'tools', 'OptiShade Cleanup.exe') });
      }
      finished = true;
      return { finished: true, games, driver, appRemoved: Boolean(install), dataRemoved: Boolean(removeData) };
    } finally {
      running = false;
    }
  });

  handle('uninstall:close', async () => {
    setTimeout(() => app.quit(), 100);
    return {};
  });

  const window = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'launcher', 'src', 'assets', 'optishade.ico'),
    // Never taller or wider than the screen less the taskbar (a small or highly scaled screen); the page scrolls.
    width: Math.min(720, require('electron').screen.getPrimaryDisplay().workAreaSize.width),
    height: Math.min(640, require('electron').screen.getPrimaryDisplay().workAreaSize.height),
    resizable: false,
    maximizable: false,
    show: false,
    frame: false,
    backgroundColor: '#17121f',
    title: t('Uninstall OptiShade'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!isUninstallerPage(url)) event.preventDefault(); });
  window.once('ready-to-show', () => window.show());
  void window.loadFile(rendererPath);
  return window;
}

module.exports = { startUninstaller };
