'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const registry = require('@optishade/win-registry');

const GOG_KEY = 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games';

/**
 * @param {{tree?: Record<string, Record<string, string>>}} [options] pre-parsed registry (tests)
 */
async function findGogGames(options = {}) {
  const tree = options.tree || (await registry.queryTree(GOG_KEY));
  const games = [];
  for (const values of Object.values(tree)) {
    const installDir = values.path;
    if (!installDir || !values.gamename) continue;
    try {
      await fs.access(installDir);
    } catch {
      continue;
    }
    const exe = values.exe ? path.relative(installDir, values.exe) : null;
    games.push({
      store: 'gog',
      storeId: values.gameid || values.gamename,
      name: values.gamename,
      installDir: path.normalize(installDir),
      exeHints: exe && !exe.startsWith('..') ? [exe] : [],
    });
  }
  return games;
}

module.exports = { findGogGames };
