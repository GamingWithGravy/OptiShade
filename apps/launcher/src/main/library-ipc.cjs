'use strict';

// IPC for the game library. The renderer only ever sends game ids; any file
// path comes from a native file dialog opened here in the main process.

const path = require('node:path');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } = require('electron');
const { createGameLibrary, findArt, playTarget } = require('@optishade/game-library');
const { readSystemInfo, readHardware } = require('@optishade/system-info');
const { planGame, isMsfs2024 } = require('@optishade/fusion-planner');
const { applyReceiptOwnership, gameProcesses, isGameRunning, runningImages, createStartWithout, readLastSession, startNotice, shortcuts, toneMapper } = require('@optishade/game-installer');
const i18n = require('@optishade/i18n');

const { t } = i18n;

// How long a game gets to appear after Play. Many start through a launcher first (Steam's, the publisher's own, a
// screen with its own Play button), which can take minutes: a game is only said not to have started after this.
const START_WAIT_MS = 180_000;

// Is OptiShade itself running as administrator? Only for the play log.
function elevated() {
  return new Promise((resolve) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/groups', '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout).includes('S-1-16-12288'))));
}

// NVIDIA Smooth Motion runs through the driver's present layer, NvPresent64.dll. Loaded in a game OptiShade is in, it
// was behind most black screens with the sound still playing (RTX 40 and 50 cards). Windows' own tasklist says.
function smoothMotionIn(exePath) {
  const image = path.win32.basename(exePath);
  return new Promise((resolve) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/m', 'NvPresent64.dll', '/fi', `IMAGENAME eq ${image}`, '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 10_000 }, (error, stdout) => resolve(!error && String(stdout).toLowerCase().includes(`"${image.toLowerCase()}"`))));
}

// What the home page shows: names and numbers only, no registry paths.
function publicHardware(info) {
  const gb = (bytes) => (bytes ? Math.round(bytes / 1024 ** 3) : null);
  return {
    gpu: info.primaryGpu ? { name: info.primaryGpu.name, vendor: info.primaryGpu.vendor, series: info.primaryGpu.rtxSeries, vramGb: gb(info.primaryGpu.vramBytes), driver: info.primaryGpu.nvidiaDriver || info.primaryGpu.driverVersion } : null,
    otherGpus: info.gpus.filter((gpu) => gpu !== info.primaryGpu).map((gpu) => ({ name: gpu.name, integrated: gpu.integrated })),
    capabilities: info.capabilities,
    cpu: info.cpu,
    // Windows reports usable memory (a little under what's fitted): shown as the fitted size.
    memoryGb: info.memoryBytes ? Math.ceil(info.memoryBytes / 1024 ** 3 / 2) * 2 : null,
    windows: info.windows,
    displays: info.displays || [],
    checkedAt: info.checkedAt,
  };
}

function registerLibraryHandlers({ dataDir, requireTrustedRenderer, readReceipt, tempDir = null, logsDir = null, headsetView = false, launcherSettings = null }) {
  // "Start with neural rendering on": a game with no choice of its own takes the launcher's (after an install or
  // update, and at Play). A game's own choice, from its in-game Settings, is never overwritten.
  async function fillNeuralAtStart(exeDir) {
    if (!launcherSettings || (await shortcuts.readNeuralAtStart(exeDir)) !== null) return;
    await shortcuts.writeNeuralAtStart(exeDir, (await launcherSettings.read()).neuralAtStart);
  }
  const library = createGameLibrary({ dataFile: path.join(dataDir, 'game-library.json') });
  let scanning = null;
  let systemInfo = null;
  let hardware = null;
  let planned = null;

  // Attach receipts and the Fusion planner's install decision to every game.
  const withPlans = async (snapshot) => {
    if (!systemInfo) systemInfo = await readSystemInfo().catch(() => ({ gpus: [], hasNvidiaRtx: false, bestRtxSeries: null, vendors: [] }));
    const games = [];
    for (const game of snapshot.games) {
      const owned = applyReceiptOwnership(game, await readReceipt(game.installKey).catch(() => null));
      games.push({ ...owned, plan: planGame(owned, { ...systemInfo, headsetView }) });
    }
    planned = { ...snapshot, system: { gpus: systemInfo.gpus.map((gpu) => gpu.name), hardware: hardware ? publicHardware(hardware) : null }, games };
    return planned;
  };

  // A game started once without OptiShade gets it back before anything looks at the game again.
  const startWithout = createStartWithout({ stateFile: path.join(dataDir, 'started-without.json'), isRunning: isGameRunning });
  const putBack = async () => {
    const { back } = await startWithout.restore().catch(() => ({ back: [] }));
    for (const item of back) await playLog(`${item.name}: OptiShade is back after a start without it`);
  };

  // What has been said before a start, for each game, so it is said once.
  const noticesFile = path.join(dataDir, 'start-notices.json');
  const readNotices = () => fsp.readFile(noticesFile, 'utf8').then(JSON.parse).catch(() => ({}));
  const writeNotices = (all) => fsp.writeFile(noticesFile, JSON.stringify(all, null, 2)).catch(() => {});
  async function noticeFor(game) {
    const receipt = await readReceipt(game.installKey).catch(() => null);
    if (!receipt) return null;
    const all = await readNotices();
    const seen = all[game.id] || {};
    const last = await readLastSession(receipt.exeDir || path.dirname(game.exePath)).catch(() => null);
    const usesFrameGeneration = (receipt.files || []).some((file) => ['optimfg', 'dlssg-compat'].includes(file.role));
    const notice = startNotice({ name: game.name, last, seen: seen.at || null, installedAt: receipt.installedAt || null, hags: hardware?.hags || null, usesFrameGeneration, hagsSeen: seen.hags === true, smoothSeen: seen.smooth === true, installedApi: receipt.api || null });
    if (!notice) return null;
    const said = (id) => notice.lines.some((line) => line.id === id);
    all[game.id] = { at: new Date().toISOString(), hags: seen.hags === true || said('hags-off'), smooth: seen.smooth === true || said('smooth-motion') || said('stalled-smooth-motion') };
    await writeNotices(all);
    await playLog(`${game.name}: told before the start: ${notice.lines.map((line) => line.id).join(', ')}`);
    return notice;
  }

  // fresh: every game looked at again (the Library's button); at start, games whose files haven't changed are reused.
  const scan = ({ fresh = false } = {}) => {
    if (!scanning) scanning = putBack().then(() => library.scan({ fresh })).finally(() => { scanning = null; });
    return scanning;
  };

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, library: await withPlans(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message, library: await withPlans(library.getLastScan()) };
      }
    });
  };

  handle('library:get', () => library.getLastScan());
  handle('library:scan', (payload) => scan({ fresh: payload.fresh === true }));

  handle('library:add-game', async () => {
    const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose the game\'s .exe file'),
      filters: [{ name: t('Game .exe'), extensions: ['exe'] }],
      properties: ['openFile', 'dontAddToRecent'],
    });
    if (result.canceled || !result.filePaths[0]) return library.getLastScan();
    return library.addManualGame(result.filePaths[0]);
  });

  handle('library:choose-exe', async ({ installKey }) => {
    const game = library.getLastScan().games.find((item) => item.installKey === String(installKey));
    if (!game) throw new Error(t('Game not found. Refresh the library and try again.'));
    const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose the .exe file for {game}', { game: game.name }),
      defaultPath: game.installDir,
      filters: [{ name: t('Game .exe'), extensions: ['exe'] }],
      properties: ['openFile', 'dontAddToRecent'],
    });
    if (result.canceled || !result.filePaths[0]) return library.getLastScan();
    return library.setExecutable(game.installKey, result.filePaths[0]);
  });

  // The EXE chooser: ranked options for one game. The renderer sees relative paths
  // and answers with an index into the list it was given, never a path.
  const exeChoices = new Map();
  ipcMain.handle('library:exe-options', async (event, payload) => {
    requireTrustedRenderer(event);
    try {
      const installKey = String(payload?.installKey);
      const options = await library.exeOptions(installKey);
      exeChoices.set(installKey, options.map((item) => item.path));
      return { ok: true, options: options.map(({ path: _full, ...rest }) => rest) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  handle('library:set-exe', async ({ installKey, index }) => {
    const paths = exeChoices.get(String(installKey));
    const chosen = Number.isInteger(index) && paths ? paths[index] : null;
    if (!chosen) throw new Error(t('That choice is out of date. Open the list again.'));
    return library.setExecutable(String(installKey), chosen);
  });

  // The user says which graphics API a game uses (asked when its files don't show it).
  handle('library:set-api', ({ installKey, api, bitness }) => library.setApi(String(installKey), api === null ? null : String(api), Number(bitness) || null));

  // Pictures for the cards, from what the stores keep on this PC. The renderer gets small pictures as data, never paths.
  const art = new Map();
  ipcMain.handle('library:art', async (event, payload) => {
    requireTrustedRenderer(event);
    const id = String(payload?.gameId);
    const size = payload?.hero ? 'hero' : 'banner';
    const key = `${id}|${size}`;
    if (art.has(key)) return { ok: true, ...art.get(key) };
    const game = library.getLastScan().games.find((item) => item.id === id);
    if (!game) return { ok: false, error: t('Game not found.') };
    const found = await findArt(game).catch(() => ({ banner: null, hero: null }));
    const image = found[size] ? nativeImage.createFromPath(found[size]) : null;
    let result = { picture: null, icon: null };
    if (image && !image.isEmpty()) result = { picture: image.resize({ width: Math.min(size === 'hero' ? 1200 : 460, image.getSize().width), quality: 'good' }).toDataURL(), icon: null };
    else if (game.exePath) {
      const icon = await app.getFileIcon(game.exePath, { size: 'large' }).catch(() => null);
      if (icon && !icon.isEmpty()) result = { picture: null, icon: icon.toDataURL() };
    }
    if (art.size > 400) art.clear();
    art.set(key, result);
    return { ok: true, ...result };
  });

  async function playLog(text) {
    if (logsDir) await fsp.mkdir(logsDir, { recursive: true }).then(() => fsp.appendFile(path.join(logsDir, 'play.log'), `${new Date().toISOString()} ${text}\n`)).catch(() => {});
  }

  // A file's SHA-256, or null when it can't be read.
  const hashOf = (file) => new Promise((resolve) => {
    const hash = crypto.createHash('sha256');
    require('node:fs').createReadStream(file).on('error', () => resolve(null)).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
  });

  // Starts a game the way its store does, only when the user presses Play.
  // What was running when Play was pressed, by game: a game already open then didn't start "instead".
  const runningAtPlay = new Map();
  ipcMain.handle('library:play', async (event, payload) => {
    requireTrustedRenderer(event);
    try {
      const game = library.getLastScan().games.find((item) => item.id === String(payload?.gameId));
      if (!game) throw new Error(t('Game not found. Rescan the library and try again.'));
      // Offline only by its maker's launch option (GTA V's -nobattleye): the game must start with it, or its anti-cheat
      // runs with OptiShade's files in the game. Where it can't be passed, Play says so rather than start it without.
      const known = game.antiCheatKnown;
      const offlineReceipt = known?.offlineArg || known?.offlineExe ? await readReceipt(game.installKey).catch(() => null) : null;
      const launchArgs = offlineReceipt?.offlineOnly && known.offlineArg ? [known.offlineArg] : [];
      // Offline only by swapping the anti-cheat's launcher for a copy of the game: the game starts the usual way, as
      // long as that copy is still there and still the game's current EXE. Otherwise Repair first (Fusion Engine loads
      // nothing in the game until then either).
      const asideReceipt = !offlineReceipt && known?.offlineAside?.length ? await readReceipt(game.installKey).catch(() => null) : offlineReceipt;
      if (asideReceipt?.offlineOnly && known.offlineAside?.length) {
        const back = [];
        for (const file of known.offlineAside) if (await fsp.stat(path.join(asideReceipt.exeDir, file)).catch(() => null)) back.push(file);
        if (back.length) throw new Error(t('{files} is back in {game} (a game update or Steam\'s Verify files put it there), so its anti-cheat could run. Press Repair on the game\'s page to make it offline only again. OptiShade stays off in the game until then.', { files: back.join(', '), game: game.name }));
      }
      const swapped = offlineReceipt?.offlineOnly ? (offlineReceipt.files || []).find((file) => file.role === 'offline-launcher') : null;
      if (swapped) {
        const launcherNow = await hashOf(path.join(offlineReceipt.exeDir, swapped.path));
        const exeNow = await hashOf(game.exePath);
        if (launcherNow !== swapped.sha256 && launcherNow !== exeNow) throw new Error(t('{launcher} is back in {game} (a game update or Steam\'s Verify files put it there), so its anti-cheat would start. Press Repair on the game\'s page to make it offline only again. OptiShade stays off in the game until then.', { launcher: swapped.path, game: game.name }));
        if (launcherNow !== exeNow) throw new Error(t('{game} has been updated since OptiShade set it up for offline play. Press Repair on the game\'s page first. OptiShade stays off in the game until then.', { game: game.name }));
      }
      // Offline only by its own EXE (no launcher to swap, an older install): that EXE, started directly. Through its
      // store it would start the protected launcher, and the anti-cheat with it.
      const offlineExe = !swapped && offlineReceipt?.offlineOnly && known.offlineExe && offlineReceipt.exeDir ? path.join(offlineReceipt.exeDir, path.basename(known.offlineExe)) : null;
      if (offlineExe && !(await fsp.stat(offlineExe).catch(() => null))?.isFile()) throw new Error(t('{file} isn\'t in the game\'s folder, so OptiShade can\'t start {game} without its anti-cheat.', { file: path.basename(offlineExe), game: game.name }));
      const target = offlineExe ? { kind: 'exe', target: offlineExe, ...(launchArgs.length ? { args: launchArgs } : {}) } : await playTarget(game, { args: launchArgs });
      if (offlineExe) await playLog(`${game.name}: started ${path.basename(offlineExe)} directly (offline only)`);
      if (!target) throw new Error(t('OptiShade doesn\'t know how to start this game. Start it from its store.'));
      if (launchArgs.length && !target.args) throw new Error(t("OptiShade can't start {game} with {arg} from here. Set {arg} as the game's launch option in its launcher, or turn its anti-cheat off there, then start it from the launcher.", { game: game.name, arg: launchArgs.join(' ') }));
      if (launchArgs.length) await playLog(`${game.name}: started with ${launchArgs.join(' ')} (offline only)`);
      const there = game.exePath ? [...await gameProcesses(game.exePath), ...(swapped ? await gameProcesses(path.join(offlineReceipt.exeDir, swapped.path)) : [])] : [];
      // What Windows lists is kept in the play log, so a game that "is running" when it isn't can be understood.
      if (there.length) await playLog(`${game.name}: ${there.map((item) => `process ${item.pid}, ${item.kb} KB${item.ended ? ', ended' : ''}`).join('; ')}`);
      if (there.some((item) => !item.ended) && payload?.anyway !== true) return { ok: true, already: true };
      // FS24 Native Tonemapper OptiShade installed: after a sim update its shaders are prepared again before the sim
      // starts, as its author's tools do it. Without that it adapts them while the sim loads, which makes loading crawl.
      if (game.exePath && isMsfs2024(game)) {
        const tone = await toneMapper.toneMapperState(path.dirname(game.exePath)).catch(() => null);
        if (tone?.stale) {
          if (!event.sender.isDestroyed()) event.sender.send('library:play-status', { title: t('Preparing FS24 Native Tonemapper\'s shaders'), text: t('The sim has been updated since they were prepared. This takes one to three minutes, then the sim starts.') });
          const prepared = await toneMapper.prepareShaders({ exeDir: path.dirname(game.exePath) }).then(() => null, (error) => error.message);
          await playLog(`${game.name}: FS24 Native Tonemapper shaders ${prepared ? `not prepared (${prepared})` : 'prepared for the updated sim'}`);
          if (prepared && !event.sender.isDestroyed()) event.sender.send('library:play-status', { title: t('FS24 Native Tonemapper\'s shaders weren\'t prepared'), text: prepared });
        }
      }
      // What went wrong last time (a start with no picture, a lost graphics card, Smooth Motion) is said before
      // the next start, once, with what to do. Starting anyway is always one click.
      if (payload?.checked !== true && payload?.without !== true) {
        const notice = await noticeFor(game);
        if (notice) return { ok: true, notice };
      }
      await putBack();
      // The in-game menu in the launcher's language (it was running, or a folder was busy, when the language changed).
      {
        const receipt = await readReceipt(game.installKey).catch(() => null);
        if (receipt?.exeDir && (await shortcuts.readMenuLanguage(receipt.exeDir).catch(() => null)) !== i18n.currentLanguage()) {
          await shortcuts.writeMenuLanguage(receipt.exeDir, i18n.currentLanguage()).catch(() => {});
        }
      }
      // "Start with neural rendering on": a game with no choice of its own yet takes the launcher's. A game's own
      // choice (its in-game Settings) is never overwritten here.
      {
        const receipt = await readReceipt(game.installKey).catch(() => null);
        if (receipt?.exeDir) await fillNeuralAtStart(receipt.exeDir).catch(() => {});
      }
      if (payload?.without === true) {
        // Once without OptiShade, to tell its part from the game's: its loader is back the next time OptiShade looks.
        const receipt = await readReceipt(game.installKey).catch(() => null);
        await startWithout.pause({ name: game.name, exePath: game.exePath, exeDir: receipt?.exeDir || path.dirname(game.exePath), loader: receipt?.loader || null });
        await playLog(`${game.name}: started once without OptiShade (${receipt.loader} set aside)`);
      }
      runningAtPlay.set(game.id, await runningImages().catch(() => new Set()));
      if (target.kind === 'url') await shell.openExternal(target.target);
      else {
        // Windows' own shell starts it, as a double-click on a desktop shortcut does: in the game's folder, with the
        // user's own rights (even when OptiShade runs as administrator) and none of OptiShade's surroundings.
        let open = target.target;
        if (target.kind === 'exe') {
          const folder = path.join(tempDir || app.getPath('temp'), 'play');
          await fsp.mkdir(folder, { recursive: true });
          open = path.join(folder, `${crypto.createHash('sha256').update(target.target.toLowerCase()).digest('hex').slice(0, 16)}.lnk`);
          if (!shell.writeShortcutLink(open, (await fsp.stat(open).catch(() => null)) ? 'replace' : 'create', { target: target.target, cwd: path.dirname(target.target), ...(target.args ? { args: target.args.join(' ') } : {}) })) throw new Error(t('OptiShade couldn\'t start this game. Start it from its own shortcut.'));
        }
        await new Promise((resolve, reject) => {
          const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [open], { detached: true, stdio: 'ignore' });
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Did it appear? Asked for after Play; what happened is kept in the launcher's play log for reports.
  ipcMain.handle('library:play-check', async (event, payload) => {
    requireTrustedRenderer(event);
    const game = library.getLastScan().games.find((item) => item.id === String(payload?.gameId));
    if (!game?.exePath) return { ok: true, started: null };
    const until = Date.now() + START_WAIT_MS;
    let started = false;
    while (!started && Date.now() < until) {
      started = await isGameRunning(game.exePath);
      if (!started) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    // Still there a moment later: a game that closes itself straight away didn't start either.
    let stayed = started;
    if (started) {
      await new Promise((resolve) => setTimeout(resolve, 8000));
      stayed = await isGameRunning(game.exePath);
    }
    const installed = stayed && Boolean(await readReceipt(game.installKey).catch(() => null));
    const smoothMotion = installed && await smoothMotionIn(game.exePath);
    // Not there: another game of the library may have started instead (two editions with nearly the same name, such
    // as Microsoft Flight Simulator and Microsoft Flight Simulator 2024). One look at what is running.
    let instead = null;
    if (!started) {
      const running = await runningImages().catch(() => new Set());
      const before = runningAtPlay.get(game.id) || new Set();
      const other = library.getLastScan().games.find((item) => {
        const image = item.exePath ? path.win32.basename(item.exePath).toLowerCase() : '';
        return item.id !== game.id && image && running.has(image) && !before.has(image);
      });
      if (other) instead = { id: other.id, name: other.name, installed: Boolean(await readReceipt(other.installKey).catch(() => null)) };
    }
    await playLog(`${game.name} (${game.store}) ${path.win32.basename(game.exePath)}: ${stayed ? 'started' : started ? 'started, then closed' : 'did not appear'}${instead ? `; ${instead.name} runs instead (OptiShade ${instead.installed ? 'is' : 'isn\'t'} in it)` : ''}; OptiShade as administrator: ${await elevated()}${smoothMotion ? '; NVIDIA Smooth Motion is on in it' : ''}`);
    // Said once for each game: a player who uses Smooth Motion without trouble isn't told at every start.
    let tellSmooth = false;
    if (smoothMotion) {
      const all = await readNotices();
      tellSmooth = all[game.id]?.smooth !== true;
      if (tellSmooth) { all[game.id] = { ...(all[game.id] || {}), smooth: true }; await writeNotices(all); }
    }
    runningAtPlay.delete(game.id);
    return { ok: true, started: stayed, closed: started && !stayed, store: game.store, smoothMotion: tellSmooth, instead };
  });

  handle('library:hide', ({ gameId }) => library.hideGame(String(gameId)));
  handle('library:show', ({ gameId }) => library.showGame(String(gameId)));

  // Check again from the home page: same check as the splash.
  ipcMain.handle('system:recheck', async (event) => {
    requireTrustedRenderer(event);
    try {
      const { screen } = require('electron');
      const info = await readHardware();
      info.displays = screen.getAllDisplays().map((display) => ({
        width: Math.round(display.size.width * display.scaleFactor),
        height: Math.round(display.size.height * display.scaleFactor),
        refresh: Math.round(display.displayFrequency || 0) || null,
        primary: display.id === screen.getPrimaryDisplay().id,
      }));
      hardware = info;
      systemInfo = info;
      return { ok: true, library: await withPlans(library.getLastScan()) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  return {
    /** The splash's hardware check: the planner uses its chosen card from then on. */
    setHardware: (info) => {
      hardware = info;
      systemInfo = info;
      planned = null;
    },
    /** After a language change: plans are made again, in the new language. */
    forgetPlans: () => { planned = null; },
    /** The in-game menus of every game OptiShade is in, in this language; a running game gets it when Play starts it. */
    async setMenuLanguage(code) {
      for (const game of library.getLastScan().games) {
        const receipt = await readReceipt(game.installKey).catch(() => null);
        if (!receipt?.exeDir) continue;
        if (game.exePath && (await isGameRunning(game.exePath).catch(() => false))) continue;
        await shortcuts.writeMenuLanguage(receipt.exeDir, code).catch(() => {});
      }
    },
    fillNeuralAtStart,
    /** "Start with neural rendering on" set from the launcher: every game OptiShade is in takes it, except one that is running (it gets it at its next Play only if it has no choice of its own). */
    async setNeuralAtStart(on) {
      const skipped = [];
      for (const game of library.getLastScan().games) {
        const receipt = await readReceipt(game.installKey).catch(() => null);
        if (!receipt?.exeDir) continue;
        if (game.exePath && (await isGameRunning(game.exePath).catch(() => false))) { skipped.push(game.name); continue; }
        await shortcuts.writeNeuralAtStart(receipt.exeDir, on).catch(() => {});
      }
      return { skipped };
    },
    getHardware: () => (hardware ? publicHardware(hardware) : null),
    /** Rescan after an install change and return the planned snapshot. */
    refresh: async () => withPlans(await scan()),
    /** The planned entry for one game, planning the last scan if needed. */
    /** Re-plan one game with the user's choices (e.g. keep their effects mod). */
    planWithChoices: async (gameId, choices = {}) => {
      if (!planned) await withPlans(library.getLastScan());
      const game = planned.games.find((item) => item.id === gameId);
      return game ? { ...game, plan: planGame(game, { ...systemInfo, headsetView }, choices) } : null;
    },
    /** What the graphics cards are, once read. */
    getSystem: () => systemInfo,
    /** The planned library (the last scan), planning it if needed. */
    getPlanned: async () => planned || withPlans(library.getLastScan()),
    /**
     * For the Troubleshooter: the games after the scan in progress, or after a first scan if none has finished, so a
     * report made early in a launch doesn't find no games and leave out every game's logs.
     */
    getPlannedScanned: async () => {
      if (scanning) await scanning.catch(() => {});
      if (!library.getLastScan().scannedAt) await scan().catch(() => {});
      return withPlans(library.getLastScan());
    },
    getPlannedGame: async (gameId) => {
      if (!planned) await withPlans(library.getLastScan());
      return planned.games.find((game) => game.id === gameId) || null;
    },
  };
}

module.exports = { registerLibraryHandlers };
