'use strict';

// Clean up: caches that go stale and cause stutter, crashes or slow starts, cleared on request and rebuilt by Windows,
// the graphics driver or the sim the next time they're needed (the first start afterwards is slower).
//
// Every location is made here from Windows' own folders (LOCALAPPDATA, APPDATA, ProgramData) and fixed names, or from
// a game OptiShade found (a Steam library's shadercache, MSFS's packages folder from its own UserCfg.opt). Nothing comes
// from the window. Inside a location:
// - a cache folder keeps the folder and loses its contents; a cache file is removed;
// - a link (junction or symlink) is never followed or removed;
// - MSFS WASM keeps every "work" folder (add-ons keep their settings there);
// - a file in use is skipped and counted, never forced;
// - SETTINGS ARE NEVER REMOVED: no file that holds settings (.cfg .opt .ini .xml .json, e.g. UserCfg.opt, Content.xml,
//   control and camera files) and no folder named "work" (where add-ons keep theirs), wherever it is. The one exception is
//   the .nv-gpudmp.json that describes a graphics crash dump.
// What a clear removed is written to the log by the caller.

const fs = require('node:fs/promises');
const path = require('node:path');
const { t } = require('@optishade/i18n');

const N_ = (text) => text;

// Never removed, in any location: settings files and add-ons' work folders.
const SETTINGS_FILE = /\.(cfg|opt|ini|xml|json)$/i;
const CRASH_DUMP_NOTE = /\.nv-gpudmp\.json$/i;
const isSettings = (name) => SETTINGS_FILE.test(name) && !CRASH_DUMP_NOTE.test(name);

// MSFS versions and where each keeps its own data.
const MSFS = [
  { id: 'msfs2024-store', sim: 'MSFS 2024', exe: 'FlightSimulator2024.exe', store: 'Microsoft Store / Xbox', base: (env) => path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe'), cache: 'LocalCache', state: 'LocalState' },
  { id: 'msfs2024-steam', sim: 'MSFS 2024', exe: 'FlightSimulator2024.exe', store: 'Steam', base: (env) => path.join(env.APPDATA, 'Microsoft Flight Simulator 2024'), cache: '', state: '' },
  { id: 'msfs2020-store', sim: 'MSFS 2020', exe: 'FlightSimulator.exe', store: 'Microsoft Store / Xbox', base: (env) => path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe'), cache: 'LocalCache', state: 'LocalState' },
  { id: 'msfs2020-steam', sim: 'MSFS 2020', exe: 'FlightSimulator.exe', store: 'Steam', base: (env) => path.join(env.APPDATA, 'Microsoft Flight Simulator'), cache: '', state: '' },
];

/** True when `child` is `parent` or inside it (both resolved, case-insensitive on Windows). */
function inside(parent, child) {
  const a = path.resolve(parent).toLowerCase();
  const b = path.resolve(child).toLowerCase();
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

async function lstat(target) {
  return fs.lstat(target).catch(() => null);
}

/**
 * Walks what a target holds. kind: 'contents' (a folder's contents, folder kept), 'file' (one file),
 * 'contents-keep-work' (MSFS WASM: everything but folders named "work" and what's in them).
 */
async function walk(target, kind, visit) {
  const stat = await lstat(target);
  if (!stat || stat.isSymbolicLink()) return;
  if (kind === 'file') { if (stat.isFile() && !isSettings(path.basename(target))) await visit(target, stat); return; }
  if (!stat.isDirectory()) return;
  const inner = async (folder) => {
    let entries = [];
    try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'work') continue;
        await inner(full);
        await visit(full, null, true);
      } else if (entry.isFile()) {
        if (isSettings(entry.name)) continue;
        const s = await lstat(full);
        if (s) await visit(full, s);
      }
    }
  };
  await inner(target);
}

async function measure(targets) {
  let bytes = 0;
  let files = 0;
  for (const target of targets) {
    await walk(target.path, target.kind, async (file, stat, isFolder) => {
      if (isFolder || !stat) return;
      bytes += stat.size;
      files += 1;
    });
  }
  return { bytes, files };
}

// MSFS's packages folder (where Community and the 2024 StreamedPackages are), from its UserCfg.opt.
async function packagesFolder(cfgFile) {
  const text = await fs.readFile(cfgFile, 'utf8').catch(() => '');
  const match = /^\s*InstalledPackagesPath\s+"([^"]+)"/m.exec(text);
  return match ? match[1] : null;
}

// A moved rolling cache: MSFS 2024 keeps its rolling cache path online, so the top of each drive and its first level
// of folders are looked at for ROLLINGCACHE.CCC (where people put it).
async function movedRollingCaches(drives) {
  const found = [];
  for (const drive of drives) {
    const root = /^[A-Za-z]$/.test(drive) ? `${drive}:\\` : drive; // a drive letter, or (tests) a folder
    const top = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    const candidates = [root, ...top.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !/^(\$|System Volume Information|Windows|Program Files|ProgramData|Recovery)/i.test(entry.name)).map((entry) => path.join(root, entry.name))];
    for (const folder of candidates) {
      const file = path.join(folder, 'ROLLINGCACHE.CCC');
      const stat = await lstat(file);
      if (stat?.isFile()) found.push(file);
    }
  }
  return found;
}

/**
 * Everything that can be cleared on this PC, with sizes.
 * @param {{env?: object, steamLibraries?: string[], drives?: string[], running?: (exe: string) => Promise<boolean>}} options
 * @returns {Promise<{id: string, group: string, title: string, detail: string, where: string, bytes: number, files: number, closeFirst: string[]}[]>}
 */
async function findItems({ env = process.env, steamLibraries = [], drives = [] } = {}) {
  const local = env.LOCALAPPDATA;
  const roaming = env.APPDATA;
  const localLow = local ? path.join(path.dirname(local), 'LocalLow') : null;
  const items = [];
  const add = async (item) => {
    const targets = item.targets.filter((target) => target.path);
    const size = await measure(targets);
    if (!targets.length || (!size.files && !(await Promise.all(targets.map((target) => lstat(target.path)))).some(Boolean))) return;
    items.push({ ...item, targets, ...size });
  };

  // Graphics shader caches: every game uses them; rebuilt as games run.
  if (local) {
    await add({ id: 'shaders-windows', group: 'shaders', title: N_('Windows DirectX shader cache'), detail: N_('Shaders Windows keeps for every DirectX game.'), targets: [{ path: path.join(local, 'D3DSCache'), kind: 'contents' }], closeFirst: [] });
    await add({ id: 'shaders-nvidia', group: 'shaders', title: N_('NVIDIA shader cache'), detail: N_('DirectX, OpenGL and compute shaders NVIDIA\'s driver keeps.'), targets: [
      { path: path.join(local, 'NVIDIA', 'DXCache'), kind: 'contents' },
      { path: path.join(local, 'NVIDIA', 'GLCache'), kind: 'contents' },
      roaming && { path: path.join(roaming, 'NVIDIA', 'ComputeCache'), kind: 'contents' },
      localLow && { path: path.join(localLow, 'NVIDIA', 'PerDriverVersion', 'DXCache'), kind: 'contents' },
      localLow && { path: path.join(localLow, 'NVIDIA', 'PerDriverVersion', 'GLCache'), kind: 'contents' },
    ].filter(Boolean), closeFirst: [] });
    await add({ id: 'shaders-amd', group: 'shaders', title: N_('AMD shader cache'), detail: N_('DirectX and Vulkan shaders AMD\'s driver keeps.'), targets: [
      { path: path.join(local, 'AMD', 'DxCache'), kind: 'contents' },
      { path: path.join(local, 'AMD', 'DxcCache'), kind: 'contents' },
      { path: path.join(local, 'AMD', 'VkCache'), kind: 'contents' },
    ], closeFirst: [] });
    if (localLow) await add({ id: 'shaders-intel', group: 'shaders', title: N_('Intel shader cache'), detail: N_('Shaders Intel\'s driver keeps.'), targets: [{ path: path.join(localLow, 'Intel', 'ShaderCache'), kind: 'contents' }], closeFirst: [] });
  }
  // Steam's per-game shader caches, in each Steam library a game was found in.
  const steamCaches = [...new Set(steamLibraries.map((library) => path.join(library, 'steamapps', 'shadercache')))];
  if (steamCaches.length) await add({ id: 'shaders-steam', group: 'shaders', title: N_('Steam shader caches'), detail: N_('The shaders Steam keeps for each game.'), targets: steamCaches.map((folder) => ({ path: folder, kind: 'contents' })), closeFirst: [] });

  // Microsoft Flight Simulator, each version and store it's installed from.
  for (const sim of MSFS) {
    if (!local || !roaming) break;
    const base = sim.base(env);
    if (!(await lstat(base))) continue;
    const cache = path.join(base, sim.cache);
    const state = path.join(base, sim.state);
    const group = sim.id;
    const closeFirst = [sim.exe];
    await add({ id: `${sim.id}-rolling`, group, title: N_('Rolling cache'), detail: N_('Scenery the sim saved while you flew. It\'s made again as you fly.'), targets: [{ path: path.join(cache, 'ROLLINGCACHE.CCC'), kind: 'file' }], closeFirst });
    await add({ id: `${sim.id}-scenery`, group, title: N_('Scenery indexes and cache'), detail: N_('The sim builds these again at its next start, which takes longer once.'), targets: [
      { path: path.join(cache, 'SceneryIndexes'), kind: 'contents' },
      { path: path.join(cache, 'SceneryCache'), kind: 'contents' },
      { path: path.join(state, 'cache'), kind: 'contents' },
    ], closeFirst });
    await add({ id: `${sim.id}-wasm`, group, title: N_('Add-on code cache (WASM)'), detail: N_('Compiled add-on code, made again when the add-on loads. Each add-on\'s own settings are kept.'), targets: [{ path: path.join(state, 'WASM'), kind: 'contents-keep-work' }], closeFirst });
    const dumps = [];
    for (const folder of ['AsoboReport-OldCrashes', 'MSFSReport-OldCrashes', 'RAIDumps']) dumps.push({ path: path.join(state, folder), kind: 'contents' });
    for (const entry of await fs.readdir(cache, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && /\.(nv-gpudmp|nv-gpudmp\.json|dmp)$/i.test(entry.name)) dumps.push({ path: path.join(cache, entry.name), kind: 'file' });
    }
    await add({ id: `${sim.id}-crashes`, group, title: N_('Old crash reports'), detail: N_('Crash reports and graphics dumps the sim keeps. Not needed to play.'), targets: dumps, closeFirst });
    if (sim.sim === 'MSFS 2024') {
      const packages = await packagesFolder(path.join(cache, 'UserCfg.opt'));
      if (packages) await add({ id: `${sim.id}-streamed`, group, title: N_('Streamed packages'), detail: N_('Content the sim streamed and kept. It downloads again when needed, so the next flights load slower.'), targets: [{ path: path.join(packages, 'StreamedPackages'), kind: 'contents' }], closeFirst });
    }
  }
  // A rolling cache moved to another drive.
  const moved = await movedRollingCaches(drives);
  if (moved.length) await add({ id: 'msfs-rolling-moved', group: 'msfs-other', title: N_('Rolling cache on another drive'), detail: N_('A rolling cache file the sim was told to keep elsewhere.'), targets: moved.map((file) => ({ path: file, kind: 'file' })), closeFirst: ['FlightSimulator2024.exe', 'FlightSimulator.exe'] });

  return items.map((item) => ({
    id: item.id, group: item.group, title: item.title, detail: item.detail,
    where: item.targets.map((target) => target.path).join('\n'), bytes: item.bytes, files: item.files, closeFirst: item.closeFirst,
    targets: item.targets,
  }));
}

/**
 * Clears the chosen items. The item list is made again here; ids not on it are ignored.
 * @param {{ids: string[], env?: object, steamLibraries?: string[], drives?: string[], isRunning: (exe: string) => Promise<boolean>, log?: (line: string) => Promise<void>|void}} options
 */
async function clearItems({ ids, env = process.env, steamLibraries = [], drives = [], isRunning, log = () => {} }) {
  const chosen = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  const items = (await findItems({ env, steamLibraries, drives })).filter((item) => chosen.has(item.id));
  const result = { cleared: [], blocked: [], bytes: 0, files: 0, inUse: 0 };
  for (const item of items) {
    const open = [];
    for (const exe of item.closeFirst) if (await isRunning(exe).catch(() => false)) open.push(exe);
    if (open.length) { result.blocked.push({ id: item.id, title: item.title, open }); continue; }
    let bytes = 0, files = 0, inUse = 0;
    for (const target of item.targets) {
      const root = target.kind === 'file' ? path.dirname(target.path) : target.path;
      await walk(target.path, target.kind, async (entry, stat, isFolder) => {
        if (!inside(root, entry)) return;
        if (isFolder) { await fs.rmdir(entry).catch(() => {}); return; }
        try {
          await fs.unlink(entry);
          bytes += stat.size;
          files += 1;
        } catch {
          inUse += 1;
        }
      });
    }
    await Promise.resolve(log(`Clean up: ${item.id}: removed ${files} files (${Math.round(bytes / 1048576)} MB), ${inUse} in use and left`)).catch(() => {});
    result.cleared.push({ id: item.id, title: item.title, bytes, files, inUse });
    result.bytes += bytes;
    result.files += files;
    result.inUse += inUse;
  }
  return result;
}

/** The group headings the page shows, in its language. */
function groupTitle(group) {
  return {
    shaders: t('Graphics shader caches'),
    'msfs2024-store': t('Microsoft Flight Simulator 2024 (Microsoft Store / Xbox)'),
    'msfs2024-steam': t('Microsoft Flight Simulator 2024 (Steam)'),
    'msfs2020-store': t('Microsoft Flight Simulator 2020 (Microsoft Store / Xbox)'),
    'msfs2020-steam': t('Microsoft Flight Simulator 2020 (Steam)'),
    'msfs-other': t('Microsoft Flight Simulator'),
  }[group] || group;
}

module.exports = { findItems, clearItems, groupTitle, inside, MSFS };
