'use strict';

// Detects what a game ships with: built-in upscalers, frame generation and
// anti-cheat. These decide which OptiShade components can work in the game.
// Read-only; only file and folder names are checked.
//
// Two passes:
//  - near the EXE and the install root (one level down), as most games keep
//    their libraries there;
//  - a deeper, narrow walk through engine plugin folders, where Unreal Engine
//    games keep DLSS, Streamline, FSR and XeSS (Engine\Plugins\Marketplace\...).

const fs = require('node:fs/promises');
const path = require('node:path');
const antiCheatData = require('../data/anti-cheat.json');

const RULES = Object.freeze([
  { feature: 'dlss', test: /^(nvngx_dlss\.dll|sl\.dlss\.dll)$/i },
  { feature: 'dlssFrameGeneration', test: /^(nvngx_dlssg\.dll|sl\.dlss_g\.dll)$/i },
  { feature: 'dlssRayReconstruction', test: /^nvngx_dlssd\.dll$/i },
  { feature: 'streamline', test: /^sl\.interposer\.dll$/i },
  { feature: 'reflex', test: /^sl\.reflex\.dll$/i },
  { feature: 'fsr', test: /^(amd_fidelityfx_(dx12|vk|dx11)\.dll|amd_fidelityfx_upscaler_(dx12|vk)\.dll|ffx_fsr\d.*\.dll|ffx_backend.*\.dll)$/i },
  { feature: 'fsrFrameGeneration', test: /^(amd_fidelityfx_framegeneration_(dx12|vk)\.dll|ffx_frameinterpolation.*\.dll|ffx_opticalflow.*\.dll)$/i },
  { feature: 'xess', test: /^libxess(_dx11)?\.dll$/i },
  { feature: 'xessFrameGeneration', test: /^libxess_fg\.dll$/i },
]);

// Folders worth following in the deep walk: engine and plugin structure, and
// anything named after an upscaler vendor.
const PLUGIN_PATH = /^(engine|plugins|marketplace|runtime|binaries|thirdparty|win64|x64|source|kits|signedbin|bin|lib|libs|dlls?|redist)$|dlss|streamline|nvidia|fsr|fidelity|ffx|amd|xess|intel/i;
// OptiShade's own files are never the game's: its folder, and the streamline folder it
// puts beside the EXE (NVIDIA's Streamline at the version OptiShade installs).
const OPTISHADE_FOLDER = /^optishade$/i;
const OPTISHADE_STREAMLINE_VERSION = /^2\.14\.16(\.|$)/;
const MAX_ENTRIES = 3000;
const MAX_DEEP_ENTRIES = 6000;
const DEEP_DEPTH = 8;

async function walk(root, maxDepth, follow = () => true, budget = MAX_ENTRIES, skip = () => false) {
  const names = [];
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length && names.length < budget) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && skip(full, entry.name)) continue;
      names.push({ name: entry.name, isDir: entry.isDirectory(), dir });
      if (entry.isDirectory() && depth < maxDepth && follow(entry.name, depth)) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  return names;
}

const PROVIDERS = antiCheatData.providers.filter((item) => !item.outsideGameFolder).map((provider) => ({
  ...provider,
  folderSet: new Set((provider.folders || []).map((name) => name.toLowerCase())),
  fileSet: new Set((provider.files || []).map((name) => name.toLowerCase())),
  patterns: (provider.filePatterns || []).map((pattern) => new RegExp(pattern, 'i')),
}));

function antiCheatMatch(entry) {
  const name = entry.name.toLowerCase();
  for (const provider of PROVIDERS) {
    if (entry.isDir && provider.folderSet.has(name)) return { provider, evidence: `${entry.name} folder`, folder: entry.name };
    if (!entry.isDir && (provider.fileSet.has(name) || provider.patterns.some((pattern) => pattern.test(entry.name)))) return { provider, evidence: entry.name };
  }
  return null;
}

// Folders that are OptiShade's: any folder named OptiShade, and the EXE folder's streamline
// folder when OptiShade is installed there and its Streamline is the version OptiShade puts in.
async function optishadeFolders(exeFolder) {
  const streamline = path.resolve(exeFolder, 'streamline').toLowerCase();
  let oursStreamline = false;
  try {
    const hasOptiShade = (await fs.stat(path.join(exeFolder, 'OptiShade'))).isDirectory();
    if (hasOptiShade) {
      const bytes = await fs.readFile(path.join(exeFolder, 'streamline', 'sl.interposer.dll'));
      const { readStringValue } = require('./index.cjs');
      oursStreamline = OPTISHADE_STREAMLINE_VERSION.test(String(readStringValue(bytes, 'FileVersion') || '').replace(/,\s*/g, '.'));
    }
  } catch {
    oursStreamline = false;
  }
  return (full, name) => OPTISHADE_FOLDER.test(name) || (oursStreamline && path.resolve(full).toLowerCase() === streamline);
}

/**
 * @param {string} exeFolder folder holding the game EXE
 * @param {string} [installDir] game install root (anti-cheat often lives here)
 * @returns {Promise<object>} feature flags, plus antiCheatFound: [{id, name, evidence}]
 */
async function detectGameFeatures(exeFolder, installDir = exeFolder) {
  const found = {
    dlss: false, dlssFrameGeneration: false, dlssRayReconstruction: false, streamline: false,
    reflex: false, fsr: false, fsrFrameGeneration: false, xess: false, xessFrameGeneration: false,
    antiCheat: false, antiCheatFound: [],
    // The game calls AMD's FidelityFX API through its own amd_fidelityfx_dx12.dll, beside the EXE.
    ffxApi: false,
    // The game ships NVIDIA's frame generation file (nvngx_dlssg.dll) beside its EXE (not OptiShade's copy of it), as
    // new as the one OptiShade carries or newer: that one is kept.
    dlssgBesideExe: false,
    // Microsoft Flight Simulator 2024's own EXE is in this folder (also when the game was added by hand from another EXE
    // there, such as the Xbox app's launch helper).
    msfs2024: false,
  };
  // A folder that can't be listed says nothing about what the game has.
  if (!(await fs.readdir(exeFolder).then(() => true, () => false))) found.unread = true;
  const skip = await optishadeFolders(exeFolder);
  const near = [...(await walk(exeFolder, 1, () => true, MAX_ENTRIES, skip))];
  const sameRoot = path.resolve(installDir) === path.resolve(exeFolder);
  if (!sameRoot) near.push(...(await walk(installDir, 1, () => true, MAX_ENTRIES, skip)));

  // Deep walk from the install root: any folder in the first two levels (game and
  // project folders), then only engine and plugin folders.
  const deep = await walk(installDir, DEEP_DEPTH, (name, depth) => depth < 2 || PLUGIN_PATH.test(name), MAX_DEEP_ENTRIES, skip);

  found.ffxApi = near.some((entry) => !entry.isDir && /^amd_fidelityfx_dx12\.dll$/i.test(entry.name));
  found.msfs2024 = near.some((entry) => !entry.isDir && /^flightsimulator2024\.exe$/i.test(entry.name) && path.resolve(entry.dir) === path.resolve(exeFolder));
  // NVIDIA's frame generation file beside the EXE. OptiShade's own copy there (NVIDIA's pinned file) is not the game's,
  // and an older one of the game's (or one whose version can't be read) is replaced: NVIDIA takes the newest it finds,
  // and a Steam Microsoft Flight Simulator 2024 with its own older file ended up on the driver's 310.2.1, which
  // OptiMFG's RTX 20/30 engine refuses; with OptiShade's file there the sim offered DLSS Frame Generation.
  const dlssg = near.find((entry) => !entry.isDir && /^nvngx_dlssg\.dll$/i.test(entry.name) && path.resolve(entry.dir) === path.resolve(exeFolder));
  if (dlssg) {
    const pinned = require('../../../components/nvidia-runtime/component.json').dlss.files.find((file) => file.name === 'nvngx_dlssg.dll')?.sha256;
    const hash = await fs.readFile(path.join(dlssg.dir, dlssg.name)).then((bytes) => require('node:crypto').createHash('sha256').update(bytes).digest('hex'), () => null);
    let newer = false;
    if (hash && hash !== pinned) {
      const bytes = await fs.readFile(path.join(dlssg.dir, dlssg.name)).catch(() => null);
      const { readStringValue } = require('./index.cjs');
      const version = bytes ? String(readStringValue(bytes, 'FileVersion') || '').replace(/,\s*/g, '.') : '';
      const parts = version.split('.').map(Number);
      const ours = [310, 9, 16, 0];
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        for (let i = 0; i < 4; i += 1) {
          if ((parts[i] || 0) !== ours[i]) { newer = (parts[i] || 0) > ours[i]; break; }
          if (i === 3) newer = true;
        }
      }
      found.dlssgVersion = version || null;
    }
    found.dlssgBesideExe = newer;
    // NVIDIA's very file OptiShade carries (put there by hand, or by OptiShade): nothing to offer.
    found.dlssgPinned = hash === pinned;
  }
  // The game's own Streamline beside its EXE, when it is NVIDIA's older one (before 2.4, as Microsoft Flight Simulator
  // 2020's 2.2.1): it keeps its own frame generation, 2x at most, and nothing can raise that.
  const interposer = near.find((entry) => !entry.isDir && /^sl\.interposer\.dll$/i.test(entry.name) && path.resolve(entry.dir) === path.resolve(exeFolder));
  if (interposer) {
    try {
      const { readStringValue } = require('./index.cjs');
      const bytes = await fs.readFile(path.join(interposer.dir, interposer.name));
      const version = String(readStringValue(bytes, 'FileVersion') || '').replace(/,\s*/g, '.');
      const m = /^(\d+)\.(\d+)/.exec(version);
      if (m) {
        found.streamlineVersion = version;
        found.streamlineOld = Number(m[1]) < 2 || (Number(m[1]) === 2 && Number(m[2]) < 4);
      }
    } catch {
      // unreadable: nothing said
    }
  }
  for (const entry of [...near, ...deep]) {
    if (entry.isDir) continue;
    for (const rule of RULES) if (rule.test.test(entry.name)) found[rule.feature] = true;
  }
  // Anti-cheat: near the EXE and the install root only, where it has to sit to run.
  const seen = new Set();
  for (const entry of near) {
    const match = antiCheatMatch(entry);
    if (match && !seen.has(match.provider.id)) {
      seen.add(match.provider.id);
      // evidence stays English (it is cached with the scan); folder lets the planner say it in the user's language.
      found.antiCheatFound.push({ id: match.provider.id, name: match.provider.name, evidence: match.evidence, ...(match.folder ? { folder: match.folder } : {}) });
    }
  }
  found.antiCheat = found.antiCheatFound.length > 0;
  return found;
}

/** Known games whose anti-cheat isn't in the game folder (or needs a note), by store id or EXE name. */
function knownAntiCheat({ store, storeId, exePath }) {
  const exe = exePath ? path.basename(exePath).toLowerCase() : '';
  const entry = antiCheatData.games.find((game) =>
    (store === 'steam' && game.steamAppId && game.steamAppId === String(storeId)) ||
    (game.exe && exe && game.exe.toLowerCase() === exe));
  if (!entry) return null;
  const provider = antiCheatData.providers.find((item) => item.id === entry.provider);
  return { id: entry.provider, name: provider?.name || entry.provider, game: entry.name, offlineExe: entry.offlineExe || null, steamAppId: entry.steamAppId || null, launcher: entry.launcher || null, offlineAside: Array.isArray(entry.offlineAside) ? [...entry.offlineAside] : [], offlineArg: entry.offlineArg || null, offline: entry.offline || null };
}

module.exports = { detectGameFeatures, knownAntiCheat };
