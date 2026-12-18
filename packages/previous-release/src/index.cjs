'use strict';

// Older OptiShade releases on this PC: the old launcher (its program folder, data,
// shortcuts, Apps & features entry and start-with-Windows setting) and every game it
// was installed in. Finding reads only; replacing is done when the user has agreed to
// the exact list.
//
// Nothing here can touch OptiShade 1.0's own folders: the old release's names differ,
// and every path is checked against them before anything is removed.

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const registryDefault = require('@optishade/win-registry');
const { steadyFs: steady } = require('@optishade/game-installer');
const { planOldGame, replaceOldGame, recoverOldGames, readOldRecord } = require('./old-game.cjs');
const { app: OLD } = require('../data/old-release.json');
const { t } = require('@optishade/i18n');

const TASKLIST = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe');

async function kindOf(target) {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) return null;
  if (stat.isSymbolicLink()) return 'link';
  return stat.isDirectory() ? 'folder' : 'file';
}

function insideOf(child, parent) {
  const relative = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

const samePath = (a, b) => path.resolve(a).toLowerCase().replace(/[\\/]+$/, '') === path.resolve(b).toLowerCase().replace(/[\\/]+$/, '');

// Running programs by image name (names only; tasklist reads nothing else).
function runningImages() {
  return new Promise((resolve) => {
    execFile(TASKLIST, ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? [] : [...String(stdout).matchAll(/^"([^"]+)"/gm)].map((match) => match[1].toLowerCase()));
    });
  });
}

/**
 * @param {{localAppData: string, desktopDir?: string|null, startMenuDir?: string|null, root: string, registry?: object, shell?: object|null, images?: Function}} options
 *   root: OptiShade 1.0's data folder (copies, journals and the effects library are kept there)
 */
function createPreviousRelease({ localAppData, desktopDir = null, startMenuDir = null, root, registry = registryDefault, shell = null, images = runningImages, tempDir = require('node:os').tmpdir() }) {
  const appDir = path.join(localAppData, 'Programs', OLD.folderName);
  const dataDir = path.join(localAppData, OLD.dataFolderName);
  const gamesDir = path.join(dataDir, 'Games');
  const keptDir = path.join(root, 'Older OptiShade');
  const journalDir = path.join(keptDir, 'journals');
  const libraryDir = path.join(root, 'Effects Library');

  /** The old release's install records: which games it was put in. */
  async function records() {
    const found = [];
    for (const name of await fs.readdir(gamesDir).catch(() => [])) {
      if (!/^[0-9a-f]{16}$/i.test(name)) continue;
      const file = path.join(gamesDir, name, 'manifest.json');
      const record = await readOldRecord(file);
      if (record) found.push({ id: name, file, record, gameDir: path.resolve(record.Game) });
    }
    return found;
  }

  async function recordFor(gameDir) {
    const matches = (await records()).filter((item) => samePath(item.gameDir, gameDir));
    return matches.find((item) => item.record.Status !== 'Restored') || matches[0] || null;
  }

  /** The exact list for one game. */
  async function planGame(gameDir) {
    const record = await recordFor(gameDir);
    return planOldGame({ gameDir, recordFile: record?.file || null });
  }

  async function shortcuts() {
    const links = [
      desktopDir && path.join(desktopDir, OLD.shortcutName),
      startMenuDir && path.join(startMenuDir, OLD.startMenuFolder, OLD.shortcutName),
      startMenuDir && path.join(startMenuDir, OLD.shortcutName),
    ].filter(Boolean);
    const found = [];
    for (const link of links) {
      if ((await kindOf(link)) !== 'file') continue;
      let target = null;
      try { target = shell?.readShortcutLink(link)?.target || null; } catch { /* not a shortcut */ }
      // Only a shortcut that opens the old release.
      if (target && insideOf(target, appDir)) found.push(link);
    }
    return found;
  }

  async function findApp() {
    const exe = path.join(appDir, OLD.exe);
    const hasExe = (await kindOf(exe)) === 'file';
    const uninstall = await registry.queryValue(OLD.registryKey, 'UninstallString').catch(() => null);
    const entry = Boolean(uninstall && insideOf(String(uninstall).replace(/^"([^"]*)".*$/, '$1'), appDir));
    const startup = await registry.queryValue(OLD.startupKey, OLD.startupValue).catch(() => null);
    const hasStartup = Boolean(startup && String(startup).toLowerCase().includes(appDir.toLowerCase()));
    const links = await shortcuts();
    const data = (await kindOf(dataDir)) === 'folder';
    if (!hasExe && !entry && !hasStartup && !links.length && !data && (await kindOf(appDir)) !== 'folder') return null;
    const receipt = await fs.readFile(path.join(appDir, 'install-receipt.json'), 'utf8').then((text) => JSON.parse(text.replace(/^\uFEFF/, ''))).catch(() => null);
    return { dir: appDir, exe: hasExe ? exe : null, dataDir: data ? dataDir : null, entry, startup: hasStartup, shortcuts: links, version: [receipt?.Version, receipt?.version].find((value) => typeof value === 'string') || null };
  }

  /**
   * What's on this PC. Reads only.
   * onGame(name): each recorded game as it's looked at. A game that takes longer than perGameMs (a sleeping, slow or
   * network drive) is left as 'slow': it can be replaced later from OptiShade, and nothing waits for it.
   */
  async function find({ onGame = null, perGameMs = 20_000, plan: planFor = planOldGame } = {}) {
    const games = [];
    for (const { id, gameDir, record, file } of await records()) {
      const name = path.basename(gameDir);
      onGame?.(name);
      const look = (async () => {
        const driveThere = Boolean(await kindOf(path.parse(gameDir).root));
        if (!(await kindOf(gameDir))) return !driveThere && record.Status !== 'Restored' ? { id, name, gameDir, state: 'drive-missing', plan: null } : null;
        const plan = await planFor({ gameDir, recordFile: file });
        // Restored by its own uninstaller, with nothing left: nothing to do.
        return plan.actions.length ? { id, name, gameDir, state: 'found', plan } : null;
      })();
      let timer = null;
      const slow = new Promise((resolve) => { timer = setTimeout(() => resolve({ id, name, gameDir, state: 'slow', plan: null }), perGameMs); });
      const result = await Promise.race([look.catch(() => ({ id, name, gameDir, state: 'slow', plan: null })), slow]);
      clearTimeout(timer);
      if (result) games.push(result);
    }
    const app = await findApp();
    return { found: Boolean(app || games.length), app, games };
  }

  /** Programs of the old release that are open now and would be in the way. */
  async function openPrograms() {
    const open = new Set(await images());
    const list = OLD.helperImages.filter((name) => open.has(name.toLowerCase()));
    if (open.has(OLD.exe.toLowerCase()) && (await kindOf(path.join(appDir, OLD.exe))) === 'file') {
      // OptiShade.exe is also 1.0's name: the old one's file can't be opened for writing while it runs.
      try { await steady.checkWritable(path.join(appDir, OLD.exe)); } catch { list.unshift(OLD.exe); }
    }
    return list;
  }

  /**
   * Closes the old release's programs for the user (they asked): every program running from its program or data
   * folder, found by full path by OptiShade's own helper, never by name (1.0 is OptiShade.exe too). Each is asked
   * to close first. Returns what is still open afterwards.
   */
  async function closeOpen({ helperPath, run = execFile }) {
    let appClear = false;
    for (const folder of [appDir, dataDir]) {
      if ((await kindOf(folder)) !== 'folder') continue;
      const code = await new Promise((resolve) => run(helperPath, ['--close-in', folder], { windowsHide: true, timeout: 30_000 }, (error) => resolve(error ? (typeof error.code === 'number' ? error.code : -1) : 0)));
      if (folder === appDir) appClear = code === 0;
    }
    const open = await openPrograms();
    // The helper found nothing running from the program folder: its OptiShade.exe only can't be written for another
    // reason (read-only, a scan), which removing it deals with later, so it doesn't hold Setup up.
    return appClear ? open.filter((name) => name !== OLD.exe) : open;
  }

  /** Replaces the old release in one game. Run planGame first and show it; the plan is made again here. */
  async function replaceGame(gameDir, { expected = null } = {}) {
    const record = await recordFor(gameDir);
    const plan = await planOldGame({ gameDir, recordFile: record?.file || null });
    if (!plan.found && !plan.actions.length) return { status: 'nothing' };
    if (expected && expected !== listOf(plan)) return { status: 'changed', plan, error: t('Something in the game folder changed since the list was made. Check it again.') };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const savedDir = path.join(keptDir, 'Game settings', `${path.basename(gameDir).replace(/[^\w .()-]/g, '') || 'game'} ${stamp}`);
    const result = await replaceOldGame({ plan, recordFile: record?.file || null, savedDir, libraryDir, journalDir });
    if (result.status === 'replaced' && plan.gpuPreference) {
      // The Windows graphics preference the old release set for this game, only while it's still what it set.
      const now = await registry.queryValue(OLD.gpuPreferenceKey, plan.gpuPreference).catch(() => null);
      if (now === OLD.gpuPreferenceValue) await registry.deleteValue(OLD.gpuPreferenceKey, plan.gpuPreference).catch(() => {});
    }
    return { ...result, savedDir: result.saved ? savedDir : null };
  }

  /**
   * Removes the old launcher itself. Its records of games that couldn't be replaced yet
   * stay where they are, so those can still be replaced later.
   */
  async function removeApp({ waiting: known = null } = {}) {
    const open = await openPrograms();
    if (open.length) return { status: 'open', open, error: t('Close the old OptiShade first ({programs}). Look for it in the tray by the clock.', { programs: open.join(', ') }) };
    const left = [];
    const app = await findApp();
    if (!app) return { status: 'nothing', left };
    for (const folder of [appDir, dataDir]) if ((await kindOf(folder)) === 'link') return { status: 'failed', left: [folder], error: t('{folder} is a linked folder, so it was left alone.', { folder }) };

    const links = await shortcuts();
    if (app.startup) await registry.deleteValue(OLD.startupKey, OLD.startupValue).catch(() => left.push(t('start with Windows')));
    const gone = async (file) => steady.remove(file, { force: true }).catch(() => left.push(file));
    // The program: only files it is known to have, so anything else keeps the folder.
    for (const entry of await fs.readdir(appDir, { withFileTypes: true }).catch(() => [])) {
      const name = entry.name.toLowerCase();
      const own = OLD.files.some((file) => {
        const base = file.toLowerCase();
        return name === base || (name.startsWith(`${base}.`) && OLD.backupSuffixes.some((suffix) => name.startsWith(base + suffix)));
      });
      if (entry.isFile() && own) await gone(path.join(appDir, entry.name));
    }
    await fs.rmdir(appDir).catch(() => {});
    if (app.entry && !left.length) await registry.deleteKey(OLD.registryKey).catch(() => left.push(t('Apps & features entry')));
    for (const link of links) await gone(link);
    // Crash dumps Windows was asked to keep for games: only settings the old release marked as its own, for this user.
    const dumps = registry.queryTree ? await registry.queryTree(OLD.crashDumpsKey, { value: OLD.crashDumpsMarker }).catch(() => ({})) : {};
    for (const [key, values] of Object.entries(dumps)) {
      const own = key.replace(/^HKEY_CURRENT_USER/i, 'HKCU');
      if (values[OLD.crashDumpsMarker.toLowerCase()] === undefined || !own.toLowerCase().startsWith(`${OLD.crashDumpsKey.toLowerCase()}\\`)) continue;
      await registry.deleteKey(own).catch(() => left.push(t('crash dump setting for {program}', { program: path.win32.basename(own) })));
    }
    if (startMenuDir) await fs.rmdir(path.join(startMenuDir, OLD.startMenuFolder)).catch(() => {});
    // What its installer and updater left in the temporary folder, by their own names only.
    const tempName = (entry) => (entry.isDirectory() && /^OptiShade-installer-\d+$/i.test(entry.name)) || (entry.isFile() && /^OptiShade-launcher-[\w.-]+\.download$/i.test(entry.name));
    for (const entry of await fs.readdir(tempDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isSymbolicLink() && tempName(entry)) await fs.rm(path.join(tempDir, entry.name), { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }).catch(() => left.push(path.join(tempDir, entry.name)));
    }

    // Its data: records and backups are kept (a copy can't hurt); downloads and unpacked sessions go.
    if ((await kindOf(dataDir)) === 'folder') {
      // Records of games still to be replaced (given by Setup's look, so no game drive is read again here; or found now).
      const waiting = known ? [...known] : [];
      if (!known) {
        for (const item of await records()) {
          if (item.record.Status === 'Restored') continue;
          const there = await kindOf(item.gameDir);
          // Still to be replaced: its drive isn't connected, or it couldn't be changed this time.
          if (there || !(await kindOf(path.parse(item.gameDir).root))) waiting.push(item.id);
        }
      }
      for (const entry of await fs.readdir(dataDir, { withFileTypes: true }).catch(() => [])) {
        const full = path.join(dataDir, entry.name);
        if (entry.isSymbolicLink()) { left.push(full); continue; }
        if (entry.name.toLowerCase() === 'games' && waiting.length) continue;
        // Its records, its notes, and the only record of what it changed outside games: the NVIDIA profile values
        // it set (DriverSettings) and the files it replaced for AtmosphereMod (Backups).
        const keep = ['games', 'driversettings', 'backups'].includes(entry.name.toLowerCase()) || (entry.isFile() && /[.](json|log|txt)$/i.test(entry.name));
        if (keep) await keepCopy(full, path.join(keptDir, 'Launcher data', entry.name)).catch(() => left.push(full));
        if (!left.includes(full)) await fs.rm(full, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => left.push(full));
      }
      await fs.rmdir(dataDir).catch(() => {});
    }
    return { status: left.length ? 'partly' : 'removed', left };
  }

  async function keepCopy(from, to) {
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.rm(to, { recursive: true, force: true });
    await fs.cp(from, to, { recursive: true, errorOnExist: false, verbatimSymlinks: true });
  }

  return { find, findApp, planGame, replaceGame, removeApp, openPrograms, closeOpen, recover: () => recoverOldGames(journalDir), listOf, keptDir };
}

/** A fingerprint of a plan's list: what the user saw is what is done. */
function listOf(plan) {
  return JSON.stringify(plan.actions.map((item) => [item.path, item.action]).sort());
}

module.exports = { createPreviousRelease, findInOwnProcess, listOf };

/**
 * find(), in a process of its own (scan-process.cjs, started with Electron's utilityProcess). A game folder on a drive
 * that's gone or asleep can hang file reads, and in the caller's own process that would hold up all its file work.
 * Past timeoutMs the process is ended and only the older launcher (this PC's own folders and registry) is reported,
 * with incomplete set.
 * @param {{utilityProcess: object, paths: {localAppData: string, desktopDir?: string|null, startMenuDir?: string|null, root: string}, onGame?: Function, log?: Function, timeoutMs?: number}} options
 */
function findInOwnProcess({ utilityProcess, paths, onGame = null, log = () => {}, timeoutMs = 90_000 }) {
  return new Promise((resolve) => {
    const child = utilityProcess.fork(path.join(__dirname, 'scan-process.cjs'), [], { serviceName: 'OptiShade older check' });
    let settled = false;
    const finish = async (found, why) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* already gone */ }
      if (found) { resolve(found); return; }
      log(`older: ${why}; carrying on without the game list`);
      const app = await createPreviousRelease({ ...paths, shell: null }).findApp().catch(() => null);
      resolve({ found: Boolean(app), app, games: [], incomplete: true });
    };
    const timer = setTimeout(() => finish(null, `no answer in ${Math.round(timeoutMs / 1000)} s`), timeoutMs);
    child.on('message', (message) => {
      if (message?.type === 'game') { log(`older: looking at ${message.name}`); onGame?.(message.name); }
      else if (message?.type === 'done') finish(message.found);
      else if (message?.type === 'failed') finish(null, `failed: ${message.error}`);
    });
    child.on('exit', () => finish(null, 'the check stopped'));
    child.postMessage(paths);
  });
}
