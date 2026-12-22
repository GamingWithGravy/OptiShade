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
];
// Settings the parts write themselves: kept when the user keeps settings.
const OWN_SETTINGS = [/^dlss5-feed\.cfg$/i];
// Beside the game EXE, only where OptiMFG was installed.
const OPTIMFG_FILES = (OPTIMFG.runFiles || []).map((pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.]/g, '[.]')).join('.*')}$`, 'i'));
// Folders only OptiShade makes, removed when empty (deepest first).
const FOLDERS = ['Resources/plugins/OptiShadeXPlane/64', 'Resources/plugins/OptiShadeXPlane', 'OptiShade/XPlane', 'OptiShade/Plugins/View', 'OptiShade/Plugins/dlssg_sm86/logs', 'OptiShade/Plugins/dlssg_sm86/jit', 'OptiShade/Plugins/dlssg_sm86', 'OptiShade/Plugins', 'OptiShade/NVIDIA', 'OptiShade/Upscalers', 'OptiShade/D3D12', 'OptiShade/Shaders/OptiShade', 'OptiShade/Shaders', 'OptiShade/Textures', 'OptiShade/Looks', 'OptiShade/Snapshots', 'OptiShade'];

async function filesIn(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

/**
 * The run-time files in one game, relative to the game's folder.
 * @param {{exeDir: string, parts: {core?: boolean, optimfg?: boolean, compat?: boolean, feed?: boolean}, keepSettings?: boolean}} options
 */
async function findLeftovers({ exeDir, parts, keepSettings = false }) {
  const found = [];
  if (parts.core || parts.feed) {
    for (const name of await filesIn(path.join(exeDir, OPTISHADE_DIR))) {
      const feed = /^dlss5-feed/i.test(name);
      if (feed ? !parts.feed : !parts.core) continue;
      if (OWN.some((pattern) => pattern.test(name)) || (!keepSettings && OWN_SETTINGS.some((pattern) => pattern.test(name)))) found.push(`${OPTISHADE_DIR}/${name}`);
    }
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

async function removeEmptyFolders(exeDir) {
  for (const folder of FOLDERS) await fs.rmdir(path.join(exeDir, ...folder.split('/'))).catch(() => {});
}

/** Which parts a receipt's files belong to. */
function partsOf(files) {
  const roles = new Set((files || []).map((file) => file.role));
  return { core: roles.has('loader'), optimfg: roles.has('optimfg'), compat: roles.has('dlssg-compat'), feed: roles.has('neural-feed') };
}

module.exports = { findLeftovers, removeLeftovers, removeEmptyFolders, partsOf };
