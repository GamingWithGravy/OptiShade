'use strict';

// Exact copies of an older OptiShade release's files in a game's folder: loaders, effects runtimes, frame
// generation and helpers, by SHA-256 (data/old-release-files.json, generated from the published releases by
// scripts/build-old-release-files.cjs). A copy is that release's whatever it is called now and whether or not its
// install record is still there. Reads only.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { files: OLD_FILES } = require('../data/old-release-files.json');

const DATA_DIR = 'OptiShadeData';
const HASHES = new Set(OLD_FILES.map((item) => item.sha256.toLowerCase()));
const SIZES = new Set(OLD_FILES.map((item) => item.size));
// Where its loaders and plugins were: the game's folder and the plugin folders loaders read.
const PLUGIN_FOLDERS = ['plugins', 'scripts'];
// Settings files that belong to those: its frame generation loader's, and its own list of its files.
const SETTINGS = [
  { name: /^(version|winmm|dinput8|dxgi|dbghelp|d3d11|d3d12)[.]ini$/i, says: /LoadExtraPlugins\s*=\s*RTX(40)?MFG[.]asi/i },
  { name: /^files[.]json$/i, says: new RegExp(`"(Path|name)"\\s*:\\s*"${DATA_DIR}[\\\\/]`, 'i') },
];

async function sha256(file) {
  try {
    return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * @param {string} gameDir the folder the game's executable is in
 * @returns {Promise<{exact: string[], settings: string[]}>} paths relative to gameDir, with forward slashes.
 *   `settings` only count beside other evidence: the same loader can be installed without OptiShade.
 */
async function findOlderCopies(gameDir) {
  const found = { exact: [], settings: [] };
  for (const folder of ['', ...PLUGIN_FOLDERS]) {
    for (const entry of await fs.readdir(path.join(gameDir, folder), { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile()) continue;
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      const file = path.join(gameDir, folder, entry.name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat) continue;
      if (SIZES.has(stat.size) && HASHES.has(await sha256(file))) found.exact.push(relative);
      else if (stat.size < 256 * 1024 && SETTINGS.some((rule) => rule.name.test(entry.name))) {
        const text = await fs.readFile(file, 'utf8').catch(() => '');
        if (SETTINGS.some((rule) => rule.name.test(entry.name) && rule.says.test(text))) found.settings.push(relative);
      }
    }
  }
  return found;
}

module.exports = { findOlderCopies };
