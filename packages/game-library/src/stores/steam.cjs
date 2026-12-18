'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { parseVdf } = require('../vdf.cjs');
const registry = require('@optishade/win-registry');
const { readSteamLaunchEntries } = require('./steam-appinfo.cjs');

// Steam runtimes and tools that show up as installed "apps".
const SKIPPED_APP_IDS = new Set(['228980', '1070560', '1391110', '1628350', '250820']);
const SKIPPED_NAME = /^(proton|steam linux runtime|steamworks common|steamvr)/i;

async function findSteamRoot() {
  const fromRegistry = await registry.queryValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  const candidates = [fromRegistry && path.normalize(fromRegistry), 'C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  for (const candidate of candidates.filter(Boolean)) {
    try {
      await fs.access(path.join(candidate, 'steamapps'));
      return candidate;
    } catch {
      // try the next one
    }
  }
  return null;
}

async function readLibraryPaths(steamRoot) {
  const paths = new Set([path.normalize(steamRoot)]);
  try {
    const vdf = parseVdf(await fs.readFile(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    for (const entry of Object.values(vdf.libraryfolders || {})) {
      if (entry && typeof entry === 'object' && entry.path) paths.add(path.normalize(entry.path));
    }
  } catch {
    // Only the main library is available.
  }
  return [...paths];
}

/**
 * @param {{steamRoot?: string|null}} [options]
 * @returns {Promise<Array<{store: 'steam', storeId: string, name: string, installDir: string}>>}
 */
async function findSteamGames(options = {}) {
  const steamRoot = options.steamRoot ?? (await findSteamRoot());
  if (!steamRoot) return [];
  const games = [];
  for (const library of await readLibraryPaths(steamRoot)) {
    const appsDir = path.join(library, 'steamapps');
    let files;
    try {
      files = await fs.readdir(appsDir);
    } catch {
      continue;
    }
    for (const file of files.filter((name) => /^appmanifest_\d+\.acf$/i.test(name))) {
      try {
        const state = parseVdf(await fs.readFile(path.join(appsDir, file), 'utf8')).appstate || {};
        if (!state.appid || !state.installdir || SKIPPED_APP_IDS.has(state.appid) || SKIPPED_NAME.test(state.name || '')) continue;
        const installDir = path.join(appsDir, 'common', state.installdir);
        await fs.access(installDir);
        games.push({ store: 'steam', storeId: state.appid, name: state.name || state.installdir, installDir });
      } catch {
        // Unreadable manifest or game folder missing: skip it.
      }
    }
  }
  // Attach the executables Steam itself launches for each game.
  const launch = await readSteamLaunchEntries(steamRoot, new Set(games.map((game) => game.storeId)));
  for (const game of games) game.exeHints = (launch.get(game.storeId) || []).map((entry) => entry.executable);
  return games;
}

module.exports = { findSteamGames, findSteamRoot };
