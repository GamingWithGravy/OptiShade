'use strict';

// Files OptiShade's parts write while a game runs: logs, crash dumps and status
// files. They aren't in the install receipt, so without this an uninstall would
// leave them behind. Only these exact names, and only for parts the receipt says
// OptiShade installed here. Looks, snapshots and effects the user added are never
// in this list.

const fs = require('node:fs/promises');
const path = require('node:path');
const { remove } = require('./steady-fs.cjs');
const { integration: OPTIMFG } = require('../../../components/framegen-runtime/component.json');
const { t } = require('@optishade/i18n');

const OPTISHADE_DIR = 'OptiShade';
// In the game's OptiShade folder.
const OWN = [
  /^Fusion(\.\d+)?\.log$/i, /^Fusion[-_.\w]*\.dmp$/i,
  /^OptiShadeEffects\d*\.log\d*$/i, /^OptiShadeMenu(\.\d+)?\.log$/i, /^OptiShade(Menu|Effects)?[-_.\w]*\.(dmp|tmp)$/i,
  /^dlss5-feed(-crash)?\.(log|dmp)$/i, /^XPlane\.log$/i, /^View\.(log|running|looks|frames)$/i, /^OptiShadeEffectsVR\d*\.ini$/i,
  /^GPU crash\.log$/i, /^OptiShadeBenchmark\.json$/i, /^OptiShadeMeasurements\.txt$/i,
];
// The glass cockpit add-on's, only where OptiShade installed it: glass-cockpit-dlss-fix.log, .old.log, -<number>.log.
const GLASS = /^glass-cockpit-dlss-fix(-\d+)?(\.old)?\.log$/i;
const GLASS_SETTINGS = /^glass-cockpit-dlss-fix\.ini$/i;
// A file an install was still copying when it was cut off (transaction.cjs names them so; nothing else does).
const UNFINISHED = /\.__optishade-tx-[\w-]+\.tmp$/i;
// Settings the parts write themselves: kept when the user keeps settings.
const OWN_SETTINGS = [/^dlss5-feed\.cfg$/i];
// Beside the game EXE, only where OptiMFG was installed.
const OPTIMFG_FILES = (OPTIMFG.runFiles || []).map((pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.]/g, '[.]')).join('.*')}$`, 'i'));
// Folders only OptiShade makes, removed when empty (deepest first).
const FOLDERS = ['Resources/plugins/OptiShadeXPlane/64', 'Resources/plugins/OptiShadeXPlane', 'OptiShade/XPlane', 'OptiShade/Plugins/View', 'OptiShade/Plugins/dlssg_sm86/backend', 'OptiShade/Plugins/dlssg_sm86/kernels', 'OptiShade/Plugins/dlssg_sm86/runtime', 'OptiShade/Plugins/dlssg_sm86/logs', 'OptiShade/Plugins/dlssg_sm86/jit', 'OptiShade/Plugins/dlssg_sm86', 'OptiShade/Plugins', 'OptiShade/NVIDIA', 'OptiShade/Upscalers', 'OptiShade/D3D12', 'OptiShade/Shaders/OptiShade', 'OptiShade/Shaders', 'OptiShade/Textures', 'OptiShade/Looks', 'OptiShade/Snapshots', 'OptiShade'];

// Folders of parts that can be taken out on their own: removed when empty while OptiShade stays in the game.
const PART_FOLDERS = ['OptiShade/Plugins/dlssg_sm86/backend', 'OptiShade/Plugins/dlssg_sm86/kernels', 'OptiShade/Plugins/dlssg_sm86/runtime', 'OptiShade/Plugins/dlssg_sm86/logs', 'OptiShade/Plugins/dlssg_sm86/jit', 'OptiShade/Plugins/dlssg_sm86', 'OptiShade/NVIDIA', 'OptiShade/Upscalers', 'OptiShade/D3D12', 'OptiShade/Shaders/OptiShade'];

async function filesIn(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

/** Half-copied files of a cut-off install: beside the game EXE and in OptiShade's folder (never the player's snapshots). */
async function findUnfinished(exeDir) {
  const found = (await filesIn(exeDir)).filter((name) => UNFINISHED.test(name));
  const walk = async (relative) => {
    for (const entry of await fs.readdir(path.join(exeDir, ...relative.split('/')), { withFileTypes: true }).catch(() => [])) {
      const here = `${relative}/${entry.name}`;
      if (entry.isDirectory()) { if (here !== `${OPTISHADE_DIR}/Snapshots`) await walk(here); } else if (entry.isFile() && UNFINISHED.test(entry.name)) found.push(here);
    }
  };
  await walk(OPTISHADE_DIR);
  return found;
}

/**
 * The run-time files in one game, relative to the game's folder.
 * @param {{exeDir: string, parts: {core?: boolean, optimfg?: boolean, compat?: boolean, feed?: boolean, glass?: boolean}, had?: object, keepSettings?: boolean}} options
 *   had: parts taken out earlier, of which only the settings are left (anything else there since is the player's)
 */
async function findLeftovers({ exeDir, parts, had = {}, keepSettings = false }) {
  const found = [];
  if (parts.core || parts.feed || had.feed) {
    for (const name of await filesIn(path.join(exeDir, OPTISHADE_DIR))) {
      const feed = /^dlss5-feed/i.test(name);
      const settings = !keepSettings && OWN_SETTINGS.some((pattern) => pattern.test(name));
      if (feed ? !(parts.feed || (had.feed && settings)) : !parts.core) continue;
      if (settings || OWN.some((pattern) => pattern.test(name))) found.push(`${OPTISHADE_DIR}/${name}`);
    }
  }
  // Not where the player has put that add-on in themselves (OptiShade's own copy is gone by now).
  if ((parts.glass || had.glass) && !(await filesIn(path.join(exeDir, OPTISHADE_DIR))).some((name) => /^glass-cockpit-dlss-fix\.addon64$/i.test(name))) {
    for (const name of await filesIn(path.join(exeDir, OPTISHADE_DIR))) if ((parts.glass && GLASS.test(name)) || (!keepSettings && GLASS_SETTINGS.test(name))) found.push(`${OPTISHADE_DIR}/${name}`);
  }
  // The pictures of X-Plane's depth that its check saves.
  if (parts.core) {
    for (const name of await filesIn(path.join(exeDir, OPTISHADE_DIR, 'XPlane'))) if (/^depth-\d+-\d+\.bmp$/i.test(name)) found.push(`${OPTISHADE_DIR}/XPlane/${name}`);
  }
  if (parts.optimfg) {
    for (const name of await filesIn(exeDir)) if (OPTIMFG_FILES.some((pattern) => pattern.test(name))) found.push(name);
  }
  if (parts.compat) {
    const logs = `${OPTISHADE_DIR}/Plugins/dlssg_sm86/logs`;
    for (const name of await filesIn(path.join(exeDir, ...logs.split('/')))) if (/\.log$/i.test(name)) found.push(`${logs}/${name}`);
    // Since 0.4.3 the package keeps its compiled kernels for this game beside itself.
    const jit = `${OPTISHADE_DIR}/Plugins/dlssg_sm86/jit`;
    for (const name of await filesIn(path.join(exeDir, ...jit.split('/')))) found.push(`${jit}/${name}`);
  }
  found.push(...(await findUnfinished(exeDir)));
  return found;
}

/** Removes them; one that can't be removed (open in a viewer) is left and reported. */
async function removeLeftovers(options) {
  const removed = [];
  const kept = [];
  for (const relative of await findLeftovers(options)) {
    try {
      await remove(path.join(options.exeDir, ...relative.split('/')), { force: true });
      removed.push(relative);
    } catch {
      kept.push({ path: relative, reason: t('in use') });
    }
  }
  return { removed, kept };
}

async function removeEmptyFolders(exeDir, { partsOnly = false } = {}) {
  for (const folder of partsOnly ? PART_FOLDERS : FOLDERS) await fs.rmdir(path.join(exeDir, ...folder.split('/'))).catch(() => {});
}

/** Which parts a receipt's files belong to. */
function partsOf(files) {
  const roles = new Set((files || []).map((file) => file.role));
  return { core: roles.has('loader'), optimfg: roles.has('optimfg'), compat: roles.has('dlssg-compat'), feed: roles.has('neural-feed'), glass: roles.has('glass-cockpit-fix') };
}

/** Those, and the parts an earlier update took out: their settings were left in case they came back. */
function partsEver(receipt) {
  const parts = partsOf(receipt?.files);
  for (const part of receipt?.hadParts || []) if (part in parts) parts[part] = true;
  return parts;
}

module.exports = { partsEver, findLeftovers, removeLeftovers, removeEmptyFolders, partsOf };
