'use strict';

// A picture for a game's card, from what its store already keeps on this PC: Steam's library
// pictures, or the ones in an Xbox app game's own folder. Nothing is downloaded. Other games
// get their program's icon (the launcher asks Windows for it).

const fs = require('node:fs/promises');
const path = require('node:path');
const { findSteamRoot } = require('./stores/steam.cjs');
const { parseGameConfig } = require('./stores/xbox.cjs');

// Wide pictures first; the store's own names for them.
const BANNERS = ['library_header.jpg', 'header.jpg', 'library_hero.jpg', 'library_capsule.jpg', 'library_600x900.jpg'];
const HEROES = ['library_hero.jpg', 'library_header.jpg', 'header.jpg'];

async function steamPictures(appId, root) {
  const found = new Map();
  const walk = async (dir, depth) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) await walk(full, depth + 1);
      else if (entry.isFile() && !found.has(entry.name.toLowerCase())) found.set(entry.name.toLowerCase(), full);
    }
  };
  const cache = path.join(root, 'appcache', 'librarycache');
  await walk(path.join(cache, appId), 0);
  // Older Steam kept them all in one folder.
  for (const name of BANNERS) {
    const flat = path.join(cache, `${appId}_${name}`);
    if (!found.has(name) && await fs.stat(flat).catch(() => null)) found.set(name, flat);
  }
  return found;
}

/**
 * @param {{store: string, storeId: string, installDir: string}} game
 * @returns {Promise<{banner: string|null, hero: string|null}>} picture files, or null for the program's icon
 */
async function findArt(game, { steamRoot } = {}) {
  if (game.store === 'steam' && /^[0-9]+$/.test(String(game.storeId))) {
    const root = steamRoot ?? (await findSteamRoot());
    if (!root) return { banner: null, hero: null };
    const pictures = await steamPictures(String(game.storeId), root);
    const first = (names) => names.map((name) => pictures.get(name)).find(Boolean) || null;
    return { banner: first(BANNERS), hero: first(HEROES) };
  }
  if (game.store === 'xbox') {
    const config = await fs.readFile(path.join(game.installDir, 'MicrosoftGame.config'), 'utf8').then(parseGameConfig).catch(() => null);
    for (const name of config?.pictures || []) {
      const file = path.resolve(game.installDir, name);
      if (path.relative(game.installDir, file).startsWith('..') || !/[.](png|jpe?g)$/i.test(file)) continue;
      if ((await fs.stat(file).catch(() => null))?.isFile()) return { banner: file, hero: file };
    }
  }
  return { banner: null, hero: null };
}

module.exports = { findArt };
