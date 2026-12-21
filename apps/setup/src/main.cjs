'use strict';

// OptiShade Setup: OptiShade.exe started with --setup (by "OptiShade Setup.exe").
// Installs the app from the folder it's running in to a per-user folder,
// with shortcuts and an Apps & features entry. An older OptiShade on this PC is
// found first and, if the user agrees, replaced before anything is installed.
// The window only sends choices; every path is chosen and checked here.

const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { BrowserWindow, dialog, ipcMain, shell, utilityProcess } = require('electron');
const setup = require('@optishade/app-setup');
const appUpdate = require('@optishade/app-update');
const { queryValue } = require('@optishade/win-registry');
const { createPreviousRelease, findInOwnProcess, listOf } = require('@optishade/previous-release');
const { t } = require('@optishade/i18n');

// Marks text written into a table; it is translated where it's sent, with t().
const N_ = (text) => text;

const rendererPath = path.join(__dirname, 'renderer', 'index.html');
const rendererUrl = pathToFileURL(rendererPath).href;
const isSetupPage = setup.samePage(rendererPath);

const ACTION_TEXT = { remove: N_('Remove'), restore: N_('Put back the original'), look: N_('Keep (look)'), effect: N_('Keep (effects library)'), snapshot: N_('Keep (snapshot)'), leave: N_('Leave alone') };

function startSetup({ app, sourceDir, localPaths, language = null }) {
  const desktop = setup.createDesktop({
    shell,
    startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    desktopDir: app.getPath('desktop'),
  });
  const older = createPreviousRelease({
    localAppData: process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'),
    desktopDir: app.getPath('desktop'),
    startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    root: localPaths.root,
    shell,
  });
  const state = { targetDir: null, installing: false, installedExe: null, older: null, replaced: null };
  let window = null;

  // Setup.log in OptiShade's logs folder: every step with how long it took, so a Setup that seems stuck can be
  // looked at (the Troubleshooter sends that folder). Kept short: only this run and the one before.
  const logsDir = localPaths.logs || path.join(localPaths.root, 'logs');
  const logFile = path.join(logsDir, 'Setup.log');
  try {
    require('node:fs').mkdirSync(logsDir, { recursive: true });
    if (require('node:fs').existsSync(logFile)) require('node:fs').renameSync(logFile, `${logFile}.previous`);
  } catch { /* the log is a help, never a reason to stop */ }
  const log = (text) => { try { require('node:fs').appendFileSync(logFile, `${new Date().toISOString()} ${text}\r\n`); } catch { /* as above */ } };
  log(`Setup ${app.getVersion()} started from ${sourceDir}`);
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      if (event.senderFrame !== event.sender.mainFrame || !isSetupPage(event.senderFrame.url)) throw new Error('Not allowed.');
      const started = Date.now();
      log(`${channel} ...`);
      try {
        const result = { ok: true, ...(await handler(payload || {})) };
        log(`${channel} done in ${Date.now() - started} ms`);
        return result;
      } catch (error) {
        log(`${channel} failed after ${Date.now() - started} ms: ${error.message}`);
        return { ok: false, error: error.message };
      }
    });
  };

  async function currentInstall() {
    const location = await queryValue(setup.UNINSTALL_KEY, 'InstallLocation').catch(() => null);
    const dir = location || setup.defaultInstallDir();
    const install = await setup.readInstall(dir);
    return install ? { dir, version: install.version } : null;
  }

  // Developer-only, from source: --preview shows the first screens (to see them in a language) with no files to install;
  // Install is refused as it would be without them.
  const preview = !app.isPackaged && process.argv.includes('--preview');
  handle('setup:info', async () => {
    if (preview) return { version: app.getVersion(), files: 0, sizeMb: 0, targetDir: setup.defaultInstallDir(), existing: null, problem: null };
    const manifest = await setup.readManifest(sourceDir);
    const existing = await currentInstall();
    state.targetDir = existing?.dir || setup.defaultInstallDir();
    return { version: manifest.version, files: manifest.files.length, sizeMb: Math.round(manifest.files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024), targetDir: state.targetDir, existing, problem: await setup.checkInstallDir(state.targetDir, { sourceDir }) };
  });

  // The look for an older OptiShade runs in a process of its own: a game folder on a drive that's gone or asleep can
  // hang it, and that must never stop Setup (see findInOwnProcess).
  const findOlderApart = () => findInOwnProcess({
    utilityProcess,
    paths: { localAppData: process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), desktopDir: app.getPath('desktop'), startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'), root: localPaths.root },
    onGame: (name) => window?.webContents.send('setup:scan-progress', { name }),
    log,
  });

  // The older OptiShade on this PC, with the exact list of what replacing it changes in each game.
  async function scanOlder() {
    state.older = await findOlderApart();
    for (const game of state.older.games.filter((item) => item.state !== 'found')) log(`older: ${game.name} ${game.state} (${game.gameDir})`);
    return {
      found: state.older.found,
      incomplete: Boolean(state.older.incomplete),
      app: state.older.app ? { version: state.older.app.version, installed: Boolean(state.older.app.exe) } : null,
      games: state.older.games.map((game) => ({
        id: game.id,
        name: game.name,
        folder: game.gameDir,
        state: game.state,
        counts: game.plan?.counts || null,
        files: (game.plan?.actions || []).slice(0, 4000).map((item) => ({ path: item.path, what: ACTION_TEXT[item.action] ? t(ACTION_TEXT[item.action]) : item.action, note: item.reason || '' })),
      })),
      open: state.older.found ? await older.openPrograms() : [],
    };
  }

  handle('setup:older', async () => ({ older: await scanOlder() }));
  // The old release's programs, closed for the user when they ask (its tray helpers start with Windows and are easy to
  // miss). Then everything is looked at again.
  handle('setup:close-older', async () => {
    const still = await older.closeOpen({ helperPath: path.join(process.resourcesPath || '', 'tools', 'OptiShade Cleanup.exe') });
    const scanned = await scanOlder();
    return { older: { ...scanned, open: scanned.open.filter((name) => still.includes(name)) } };
  });
  // The language: saved for the launcher too; the window then loads again in it.
  handle('setup:set-language', async ({ code }) => {
    if (!language || typeof code !== 'string') throw new Error('Not allowed.');
    return { language: await language.change(code) };
  });

  // Replaces the older OptiShade: every game in the list shown, then its launcher.
  handle('setup:replace-older', async () => {
    if (!state.older?.found) throw new Error(t('There\'s no older OptiShade to replace.'));
    if (state.installing) throw new Error(t('Setup is already working.'));
    state.installing = true;
    try {
      const open = await older.openPrograms();
      if (open.length) throw new Error(t('Close the old OptiShade first ({programs}). Look for it in the tray by the clock, right-click it and choose Exit.', { programs: open.join(', ') }));
      const games = [];
      const list = state.older.games.filter((game) => game.state === 'found');
      for (const [index, game] of list.entries()) {
        window?.webContents.send('setup:replacing', { done: index, total: list.length, name: game.name });
        const result = await older.replaceGame(game.gameDir, { expected: listOf(game.plan) }).catch((error) => ({ status: 'failed', error: error.message }));
        games.push({ name: game.name, folder: game.gameDir, status: result.status, error: result.error || null, needsAdmin: Boolean(result.needsAdmin), looks: result.looks?.length || 0, snapshots: result.snapshots || 0, effects: result.effects || 0, restored: result.restored?.length || 0, left: result.left || [] });
      }
      for (const game of state.older.games.filter((item) => item.state === 'drive-missing')) games.push({ name: game.name, folder: game.gameDir, status: 'drive-missing', error: t('Its drive isn\'t connected.'), looks: 0, snapshots: 0, effects: 0, restored: 0, left: [] });
      for (const game of state.older.games.filter((item) => item.state === 'slow')) games.push({ name: game.name, folder: game.gameDir, status: 'slow', error: t('Its folder took too long to answer. Replace the older OptiShade there later from OptiShade.'), looks: 0, snapshots: 0, effects: 0, restored: 0, left: [] });
      window?.webContents.send('setup:replacing', { done: list.length, total: list.length, name: t('the old launcher') });
      // Games still to be replaced later are known from the look above: their drives aren't touched again here.
      const launcher = await older.removeApp({ waiting: state.older.incomplete ? ['all'] : state.older.games.filter((game) => game.state !== 'found').map((game) => game.id).concat(games.filter((game) => !['replaced', 'nothing'].includes(game.status)).map((game) => state.older.games.find((item) => item.gameDir === game.folder)?.id).filter(Boolean)) }).catch((error) => ({ status: 'failed', error: error.message, left: [] }));
      state.replaced = { games, launcher: { status: launcher.status, error: launcher.error || null, left: launcher.left || [] } };
      return { replaced: state.replaced };
    } finally {
      state.installing = false;
    }
  });

  handle('setup:choose-folder', async () => {
    const result = await dialog.showOpenDialog(window, { title: t('Choose where to install OptiShade'), defaultPath: state.targetDir, properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] });
    if (result.canceled || !result.filePaths[0]) return { targetDir: state.targetDir, problem: await setup.checkInstallDir(state.targetDir, { sourceDir }) };
    // A folder named "OptiShade 1.0" is used as is; otherwise one is made inside the folder picked.
    const picked = result.filePaths[0];
    const folderName = setup.PRODUCT.folderName;
    const target = path.basename(picked).toLowerCase() === folderName.toLowerCase() ? picked : path.join(picked, folderName);
    const problem = await setup.checkInstallDir(target, { sourceDir });
    if (!problem) state.targetDir = target;
    return { targetDir: problem ? state.targetDir : target, problem, picked: target };
  });

  handle('setup:install', async ({ startMenu, desktop: onDesktop, agreed }) => {
    if (agreed !== true) throw new Error(t('Tick the box to agree first.'));
    if (preview) throw new Error(t('This is a preview from source: nothing can be installed.'));
    if (state.installing) throw new Error(t('Setup is already installing.'));
    state.installing = true;
    try {
      // The version installed before (none: a fresh install), for the launcher's patch notes at its first start.
      const before = await currentInstall().catch(() => null);
      // The newest released OptiShade when it is newer than this Setup's own, so an older Setup still installs the
      // latest (checked against GitHub's published SHA-256, as updates are). Anything wrong: this Setup's own version.
      let from = sourceDir;
      const work = path.join(localPaths.temp || path.join(localPaths.root, 'temp'), 'setup-newest');
      try {
        const found = await appUpdate.checkForAppUpdate({ currentVersion: app.getVersion() });
        if (found?.newer && found.latest) {
          log(`Version ${found.latest.version} is released: getting it instead of ${app.getVersion()}`);
          let shown = -1;
          const zip = await appUpdate.downloadAppUpdate({
            latest: found.latest,
            dir: work,
            onBytes: (got, total) => {
              const percent = Math.floor((got / total) * 100);
              if (percent === shown) return;
              shown = percent;
              window?.webContents.send('setup:progress', { phase: 'download', done: got, total, version: found.latest.version });
            },
          });
          from = await appUpdate.unpackAppUpdate({ zipPath: zip, into: path.join(work, 'files') });
          log(`Version ${found.latest.version} downloaded and checked`);
        }
      } catch (error) {
        log(`The newest version couldn't be got (${error.message}): installing ${app.getVersion()}`);
        from = sourceDir;
      }
      const result = await setup.installApp({
        sourceDir: from,
        targetDir: state.targetDir,
        shortcuts: { startMenu: Boolean(startMenu), desktop: Boolean(onDesktop) },
        desktop,
        onProgress: (progress) => window?.webContents.send('setup:progress', progress),
      });
      state.installedExe = path.join(state.targetDir, 'OptiShade.exe');
      await require('node:fs/promises').rm(work, { recursive: true, force: true }).catch(() => {});
      // Over an older version: the launcher shows what's new once. A fresh install: nothing to show.
      await language?.settings?.write({ lastVersion: before?.version || result.version || app.getVersion() }).catch(() => {});
      return { result: { ...result, targetDir: state.targetDir } };
    } finally {
      state.installing = false;
    }
  });

  // Opens the installed OptiShade and closes Setup.
  handle('setup:launch', async () => {
    if (!state.installedExe) throw new Error(t('OptiShade isn\'t installed yet.'));
    spawn(state.installedExe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(state.installedExe) }).unref();
    setTimeout(() => app.quit(), 300);
    return {};
  });

  handle('setup:close', async () => {
    setTimeout(() => app.quit(), 100);
    return {};
  });

  window = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'launcher', 'src', 'assets', 'optishade.ico'),
    // Never taller or wider than the screen less the taskbar (a small or highly scaled screen); the page scrolls.
    width: Math.min(720, require('electron').screen.getPrimaryDisplay().workAreaSize.width),
    height: Math.min(640, require('electron').screen.getPrimaryDisplay().workAreaSize.height),
    resizable: false,
    maximizable: false,
    show: false,
    frame: false,
    backgroundColor: '#17121f',
    title: t('OptiShade Setup'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!isSetupPage(url)) event.preventDefault(); });
  window.once('ready-to-show', () => window.show());
  void window.loadFile(rendererPath);
  return window;
}

module.exports = { startSetup };
