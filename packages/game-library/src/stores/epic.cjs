'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_MANIFESTS = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');

/**
 * @param {{manifestDir?: string}} [options]
 */
async function findEpicGames(options = {}) {
  const manifestDir = options.manifestDir || DEFAULT_MANIFESTS;
  let files;
  try {
    files = await fs.readdir(manifestDir);
  } catch {
    return [];
  }
  const games = [];
  for (const file of files.filter((name) => name.toLowerCase().endsWith('.item'))) {
    try {
      const item = JSON.parse(await fs.readFile(path.join(manifestDir, file), 'utf8'));
      if (Array.isArray(item.AppCategories) && !item.AppCategories.includes('games')) continue;
      if (!item.InstallLocation || item.bIsIncompleteInstall) continue;
      await fs.access(item.InstallLocation);
      games.push({
        store: 'epic',
        storeId: item.AppName || item.CatalogItemId || file,
        name: item.DisplayName || item.AppName,
        installDir: path.normalize(item.InstallLocation),
        exeHints: item.LaunchExecutable ? [item.LaunchExecutable] : [],
      });
    } catch {
      // unreadable manifest or missing folder
    }
  }
  return games;
}

module.exports = { findEpicGames };
