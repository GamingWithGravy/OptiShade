'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const { applyElectronPaths, prepareLocalPaths } = require('./local-paths.cjs');
const { registerLibraryHandlers } = require('./library-ipc.cjs');
const { registerInstallHandlers } = require('./install-ipc.cjs');
const { registerSupportHandlers } = require('./support-ipc.cjs');
const { registerComponentsHandlers } = require('./components-ipc.cjs');
const { registerGalleryHandlers } = require('./gallery-ipc.cjs');
const { registerPerformanceHandlers } = require('./performance-ipc.cjs');
const { createInGameInfo } = require('./in-game-info.cjs');
const { registerUpdatesHandlers } = require('./updates-ipc.cjs');
const { spawn } = require('node:child_process');
const appSetup = require('@optishade/app-setup');
const { createPreviousRelease } = require('@optishade/previous-release');
const { registerOlderHandlers } = require('./older-ipc.cjs');
const { readHardware } = require('@optishade/system-info');
const { createInstaller, createNvidiaSettings, neuralModel } = require('@optishade/game-installer');
const { registerNvidiaHandlers } = require('./nvidia-ipc.cjs');
const { registerCardHandlers } = require('./card-ipc.cjs');
const { registerCleanupHandlers } = require('./cleanup-ipc.cjs');
const { startLanguage } = require('./language.cjs');
const { t, tn } = require('@optishade/i18n');

const rendererPath = path.join(__dirname, '..', 'renderer', 'index.html');
const allowedRendererUrl = pathToFileURL(rendererPath).href;
// Compared as files, not address text (see packages/app-setup/src/same-page.cjs).
const isLauncherPage = require('@optishade/app-setup').samePage(rendererPath);
const projectRoot = path.resolve(__dirname, '..', '..', '..', '..');
// Built runtimes: inside the package for a tester build, the build folder when run from source.
const runtimesDir = app.isPackaged ? path.join(process.resourcesPath, 'runtimes') : path.join(projectRoot, 'delete when work is complete', 'runtime-builds');
// OptiShade.exe starts in one of three modes: the launcher, Setup (--setup,
// from "OptiShade Setup.exe") or the uninstaller (--uninstall, from Apps & features).
const mode = process.argv.includes('--setup') ? 'setup' : process.argv.includes('--uninstall') ? 'uninstall' : 'launcher';
const localPaths = prepareLocalPaths({ isPackaged: app.isPackaged, projectRoot });
applyElectronPaths(app, localPaths);
// Windows' own temp folder, kept for the uninstaller's clean-up step (OptiShade's may be removed).
const systemTempDir = process.env.TEMP || localPaths.temp;
process.env.TEMP = localPaths.temp;
process.env.TMP = localPaths.temp;
const splashPath = path.join(__dirname, '..', 'splash', 'index.html');
// OptiShade's logo for the window, taskbar and title bar.
const appIcon = path.join(__dirname, '..', 'assets', 'optishade.ico');
const SPLASH_SCAN_LIMIT_MS = 30_000;
// Nothing in the window goes online by itself either: no dictionaries, no component or browser updates.
for (const name of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings']) app.commandLine.appendSwitch(name);
// Set while a game's files are being changed: OptiShade doesn't close halfway.
let isBusy = () => false;
let mainWindow = null;
let language = null;

function requireTrustedRenderer(event) {
  if (event.senderFrame !== event.sender.mainFrame || !isLauncherPage(event.senderFrame.url)) {
    throw new Error('Only the launcher window can do this.');
  }
}

// Gravy's donation page, opened in the user's browser from the Home page.
const SUPPORT_URL = 'https://buymeacoffee.com/GamingWithGravy';
// The OptiShade Discord's invite, fixed here: the page only asks for it to be opened.
const DISCORD_URL = 'https://discord.gg/xKRRYmZBvW';
// The FS24 Native Tonemapper's licence, shown before it is installed (its author's condition). Fixed here, never from the page.
const TONE_MAPPER_LICENCE_URL = require('../../../../components/fs24-tonemapper/component.json').licenceUrl;

const desktop = () => appSetup.createDesktop({
  shell,
  startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  desktopDir: app.getPath('desktop'),
});

function registerHandlers() {
  // Settings > Uninstall: opens OptiShade's uninstaller and closes the launcher.
  ipcMain.handle('launcher:uninstall', async (event) => {
    requireTrustedRenderer(event);
    if (isBusy()) return { ok: false, error: t('OptiShade is changing a game\'s files. Wait for it to finish.') };
    if (!app.isPackaged) return { ok: false, error: t('OptiShade is running from source, so there is nothing to uninstall.') };
    spawn(process.execPath, ['--uninstall'], { detached: true, stdio: 'ignore', cwd: path.dirname(process.execPath) }).unref();
    setTimeout(() => app.quit(), 300);
    return { ok: true };
  });
  // Only after the user asked for it (a game under Program Files): Windows shows its own administrator prompt.
  ipcMain.handle('launcher:restart-admin', async (event) => {
    requireTrustedRenderer(event);
    if (isBusy()) return { ok: false, error: t('OptiShade is changing a game\'s files. Wait for it to finish.') };
    const helper = path.join(process.resourcesPath || '', 'tools', 'OptiShade Cleanup.exe');
    if (!app.isPackaged || !fs.existsSync(helper)) return { ok: false, error: t('Close OptiShade, right-click it and choose Run as administrator.') };
    // The lock is let go first, so the new one can open.
    app.releaseSingleInstanceLock();
    const code = await new Promise((resolve) => { const child = spawn(helper, ['--admin'], { stdio: 'ignore', windowsHide: true }); child.on('exit', resolve); child.on('error', () => resolve(1)); });
    if (code !== 0) { app.requestSingleInstanceLock(); return { ok: false, error: t('OptiShade didn\'t restart as administrator. The prompt was declined or closed.') }; }
    setTimeout(() => app.quit(), 200);
    return { ok: true };
  });
  ipcMain.handle('launcher:open-support', async (event) => {
    requireTrustedRenderer(event);
    await shell.openExternal(SUPPORT_URL);
    return { ok: true };
  });
  ipcMain.handle('launcher:open-tonemapper-licence', async (event) => {
    requireTrustedRenderer(event);
    await shell.openExternal(TONE_MAPPER_LICENCE_URL);
    return { ok: true };
  });
  ipcMain.handle('launcher:open-discord', async (event) => {
    requireTrustedRenderer(event);
    await shell.openExternal(DISCORD_URL);
    return { ok: true };
  });
  ipcMain.handle('launcher:get-environment', (event) => {
    requireTrustedRenderer(event);
    return Object.freeze({
      appName: 'OptiShade',
      appVersion: app.getVersion(),
      buildId: require('./build-mark.cjs').buildMark(),
      mode: 'local-testing',
      network: 'disabled',
      dataRoot: localPaths.root,
      tour: !app.isPackaged && process.argv.some((arg) => arg.startsWith('--tour=') || arg.startsWith('--walk=')),
    });
  });
}

// Never bigger than the screen it opens on, less the taskbar: on a small or highly scaled screen (1366x768, 1080p at
// 150%) a fixed size put buttons off screen.
function fitToScreen(width, height, minWidth, minHeight) {
  const { screen } = require('electron');
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  return {
    width: Math.min(width, area.width),
    height: Math.min(height, area.height),
    minWidth: Math.min(minWidth, area.width),
    minHeight: Math.min(minHeight, area.height),
  };
}

function createWindow() {
  const window = new BrowserWindow({
    icon: appIcon,
    ...fitToScreen(1440, 940, 1080, 700),
    show: false,
    backgroundColor: '#16111e',
    title: 'OptiShade',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWindow = window;
  window.on('close', (event) => {
    if (!isBusy()) return;
    event.preventDefault();
    if (!window.webContents.isDestroyed()) window.webContents.send('launcher:busy');
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isLauncherPage(url)) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  // Developer-only, from source only: the page tour (a screenshot of every page) or the walk (a first-time
  // user's clicks, with frames caught mid-animation).
  const tour = process.argv.find((arg) => arg.startsWith('--tour='));
  const walk = process.argv.find((arg) => arg.startsWith('--walk='));
  if ((tour || walk) && !app.isPackaged) {
    window.once('ready-to-show', () => {
      const run = tour ? require('./tour.cjs').runTour(window, tour.slice('--tour='.length)) : require('./tour.cjs').runWalk(window, walk.slice('--walk='.length));
      run.then((count) => { console.log(`${tour ? 'tour' : 'walk'}: ${count} screenshots`); app.quit(); })
        .catch((error) => { console.error(`${tour ? 'tour' : 'walk'} failed: ${error.message}`); app.quit(); });
    });
  }
  window.on('closed', () => {
    // No resident controller or tray process is created by this launcher.
  });

  void window.loadFile(rendererPath);
  return window;
}

// Splash check: OptiShade's own program files are all there, at the right size.
// Uses Setup's install record, or the download's install list when run from it.
async function checkOwnFiles() {
  if (!app.isPackaged) return { state: 'note', detail: t('running from source') };
  const dir = path.dirname(process.execPath);
  const read = (name) => fsp.readFile(path.join(dir, name), 'utf8').then(JSON.parse).catch(() => null);
  const list = (await read('app-install.json')) || (await read('install-manifest.json'));
  if (!list?.files) return { state: 'note', detail: t('no file list') };
  let missing = 0;
  for (const file of list.files) {
    const stat = await fsp.stat(path.join(dir, ...file.path.split('/'))).catch(() => null);
    if (!stat || stat.size !== file.size) missing += 1;
  }
  return missing ? { state: 'problem', detail: tn('{count} file missing, run Setup again', '{count} files missing, run Setup again', missing) } : { state: 'done', detail: tn('{count} files', '{count} files', list.files.length) };
}

// Splash shown while the library scan runs, before the launcher window opens.
function createSplash() {
  const splash = new BrowserWindow({
    icon: appIcon,
    width: 460,
    height: 340,
    frame: false,
    resizable: false,
    movable: true,
    show: false,
    transparent: false,
    backgroundColor: '#16111e',
    title: 'OptiShade',
    // Its script only shows checklist updates sent from here; it can't send anything back.
    webPreferences: { preload: path.join(__dirname, '..', 'splash', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splash.webContents.on('will-navigate', (event) => event.preventDefault());
  splash.once('ready-to-show', () => splash.show());
  void splash.loadFile(splashPath);
  return splash;
}

async function startLauncher() {
  registerHandlers();
  neuralModel.setBundledModels(path.join(runtimesDir, 'neural-model'));
  const updateStateFile = path.join(localPaths.userData, 'addon-updates.json');
  // Game installs: receipts, journals and backups live in OptiShade's data folder.
  const installer = createInstaller({ dataDir: localPaths.userData });
  // Anything a crash or power cut left half done is put back before games are scanned.
  await installer.recoverInterrupted().catch(() => {});
  const olderPaths = {
    localAppData: process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'),
    desktopDir: app.getPath('desktop'),
    startMenuDir: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    root: localPaths.root,
  };
  const older = createPreviousRelease({ ...olderPaths, shell });
  await older.recover().catch(() => {});
  if (app.isPackaged) await appSetup.refreshInstall({ targetDir: path.dirname(process.execPath), desktop: desktop() }).catch(() => {});
  const library = registerLibraryHandlers({ dataDir: localPaths.userData, requireTrustedRenderer, headsetView: fs.existsSync(path.join(runtimesDir, 'headset-view', 'OptiShadeView.asi')), readReceipt: installer.readReceipt, tempDir: localPaths.temp, logsDir: localPaths.logs, launcherSettings: language.settings });
  const nvidia = createNvidiaSettings({ helperPath: app.isPackaged ? path.join(process.resourcesPath, 'tools', 'OptiShade NVIDIA Settings.exe') : path.join(projectRoot, 'delete when work is complete', 'native-build', 'setup-starter', 'Release', 'OptiShade NVIDIA Settings.exe'), recordFile: path.join(localPaths.userData, 'nvidia-settings.json'), tempDir: localPaths.temp });
  registerNvidiaHandlers({ nvidia, library, requireTrustedRenderer });
  const settings = language.settings;
  // A language change: plans are made again in it and the in-game menus follow it.
  language.onChange(async (code) => { library.forgetPlans(); await library.setMenuLanguage(code); });
  const installs = registerInstallHandlers({ installer, older, nvidia, runtimesDir, fetchedPacksDir: path.join(localPaths.root, 'effect-packs'), fetchedRuntimesDir: path.join(localPaths.root, 'runtimes'), updateStateFile, library, requireTrustedRenderer });
  registerOlderHandlers({ older, olderPaths, library, guarded: installs.guarded, requireTrustedRenderer });
  isBusy = installs.isBusy;
  registerSupportHandlers({ installer, library, reportsDir: path.join(localPaths.root, 'reports'), libraryDir: path.join(localPaths.root, 'Effects Library'), launcherLogsDir: localPaths.logs, hardwareFile: path.join(localPaths.userData, 'hardware.json'), gamesBehind: installs.gamesBehind, updateStateFile, requireTrustedRenderer });
  registerGalleryHandlers({ installer, library, requireTrustedRenderer });
  registerPerformanceHandlers({ installer, library, requireTrustedRenderer });
  registerCardHandlers({ installer, library, requireTrustedRenderer });
  registerCleanupHandlers({ library, logsDir: localPaths.logs, requireTrustedRenderer });
  const forGames = createInGameInfo({ dataRoot: localPaths.root, version: app.getVersion(), settings, gamesBehind: installs.gamesBehind });
  installs.onChanged(() => { void forGames.refresh(); });
  registerUpdatesHandlers({ updateStateFile, dataRoot: localPaths.root, settings, language, gamesBehind: installs.gamesBehind, library, forGames, requireTrustedRenderer });
  registerComponentsHandlers({ library, installer, updateStateFile, runtimesDir, fetchedRuntimesDir: path.join(localPaths.root, 'runtimes'), guarded: installs.guarded, requireTrustedRenderer });

  // The splash's checklist runs before the launcher opens: the library scan first,
  // so the launcher opens with your games listed.
  const splash = createSplash();
  const loaded = new Promise((resolve) => splash.webContents.once('did-finish-load', resolve));
  const step = async (id, state, detail = '') => {
    await loaded;
    if (!splash.isDestroyed()) splash.webContents.send('splash:step', { id, state, detail });
  };
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // The hardware check first: the library's install plans depend on the card it finds.
  await step('hardware', 'working');
  const hardware = await readHardware().catch(() => null);
  if (hardware) {
    const { screen } = require('electron');
    hardware.displays = screen.getAllDisplays().map((display) => ({
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
      refresh: Math.round(display.displayFrequency || 0) || null,
      primary: display.id === screen.getPrimaryDisplay().id,
    }));
    library.setHardware(hardware);
    await fsp.writeFile(path.join(localPaths.userData, 'hardware.json'), `${JSON.stringify(hardware, null, 2)}\n`).catch(() => {});
    const gpu = hardware.primaryGpu;
    await step('hardware', hardware.capabilities.driverOld ? 'note' : 'done', gpu ? `${gpu.name.replace(/^NVIDIA GeForce |^AMD |^Intel\(R\) /, '')}${gpu.nvidiaDriver ? ` · ${hardware.capabilities.driverOld ? t('driver {version} (update it for DLSS 4)', { version: gpu.nvidiaDriver }) : t('driver {version}', { version: gpu.nvidiaDriver })}` : ''}` : t('no graphics card found'));
  } else {
    await step('hardware', 'problem', t('couldn\'t read it'));
  }

  await step('library', 'working');
  const scanned = await Promise.race([
    library.refresh().catch(() => null),
    pause(SPLASH_SCAN_LIMIT_MS).then(() => 'slow'),
  ]);
  if (scanned === 'slow') await step('library', 'note', t('still scanning'));
  else if (!scanned) await step('library', 'problem', t('couldn\'t finish'));
  else await step('library', 'done', tn('{count} game', '{count} games', scanned.games.length));

  await step('files', 'working');
  const files = await checkOwnFiles();
  await step('files', files.state, files.detail);

  // The window asks once whether updates are out (Settings can turn that off); nothing else goes online.
  await pause(700);
  const window = createWindow();
  window.once('ready-to-show', () => { if (!splash.isDestroyed()) splash.close(); });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

// One OptiShade at a time: two changing the same game would undo each other's work. Setup and the
// uninstaller wait for an open launcher to close; a second launcher brings the first to the front.
async function takeLock(attempts) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (app.requestSingleInstanceLock({ mode })) return true;
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

app.on('second-instance', (_event, _argv, _cwd, data) => {
  // The uninstaller (or Setup) was started: the launcher makes way, unless it's in the middle of changing a game.
  if (mode === 'launcher' && ['uninstall', 'setup'].includes(data?.mode) && !isBusy()) { app.quit(); return; }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  // No window ever downloads anything.
  session.defaultSession.on('will-download', (event) => event.preventDefault());
  // The language every window is drawn in (the launcher's settings; Setup can change it on its first screen). Read
  // before the lock, so the message below is in it too.
  const isOwnPage = require('@optishade/app-setup').samePage(rendererPath, splashPath,
    path.join(__dirname, '..', '..', '..', 'setup', 'src', 'renderer', 'index.html'),
    path.join(__dirname, '..', '..', '..', 'uninstaller', 'src', 'renderer', 'index.html'));
  language = startLanguage({
    ipcMain, settingsFile: path.join(localPaths.userData, 'launcher-settings.json'), isPackaged: app.isPackaged, argv: process.argv,
    isTrusted: (event) => event.senderFrame === event.sender.mainFrame && isOwnPage(event.senderFrame.url),
  });
  if (!(await takeLock(mode === 'launcher' ? 4 : 20))) {
    if (mode !== 'launcher') {
      const { dialog } = require('electron');
      dialog.showErrorBox(t('OptiShade is open'), t('OptiShade is open and busy with a game. Let it finish, close it and try again.'));
    }
    app.quit();
    return;
  }
  if (mode === 'setup') {
    require('../../../setup/src/main.cjs').startSetup({ app, sourceDir: path.dirname(process.execPath), localPaths, language });
  } else if (mode === 'uninstall') {
    require('../../../uninstaller/src/main.cjs').startUninstaller({ app, installDir: path.dirname(process.execPath), localPaths, systemTempDir, language });
  } else {
    void startLauncher();
  }
});

// Developer-only, from source: --capture=<file> saves Setup's or the uninstaller's first screen and quits (with
// --language=<code>, to see it in a language). Never in a packaged OptiShade, and nothing is clicked.
{
  const capture = !app.isPackaged && mode !== 'launcher' ? process.argv.find((arg) => arg.startsWith('--capture='))?.slice('--capture='.length) : null;
  if (capture) {
    app.on('browser-window-created', (_event, created) => {
      created.once('ready-to-show', () => setTimeout(async () => {
        const image = await created.webContents.capturePage().catch(() => null);
        if (image) await fsp.writeFile(capture, image.toPNG()).catch(() => {});
        app.quit();
      }, 3000));
    });
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
