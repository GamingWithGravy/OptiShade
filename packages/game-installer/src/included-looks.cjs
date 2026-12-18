'use strict';

// Looks included with OptiShade (components/looks/<id>/). Each one is
// installed with Image Effects and can be removed per game.

const fs = require('node:fs');
const path = require('node:path');

const LOOKS_DIR = path.resolve(__dirname, '..', '..', '..', 'components', 'looks');
const SAFE_NAME = /^[A-Za-z0-9 _.()-]+\.ini$/;
let cache = null;

/** @returns {Array<{id: string, displayName: string, author: string, file: string, description: string, cover: string|null, effectPacks: string[], optionalEffects: Array<{file: string, reason: string}>, links: Array<{id: string, label: string, url: string}>, content: Buffer}>} */
function includedLooks() {
  if (cache) return cache;
  cache = fs.readdirSync(LOOKS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(LOOKS_DIR, entry.name, 'component.json')))
    .map((entry) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(LOOKS_DIR, entry.name, 'component.json'), 'utf8'));
      if (manifest.id !== entry.name) throw new Error(`Look ${entry.name}: id does not match its folder.`);
      if (!SAFE_NAME.test(manifest.file)) throw new Error(`Look ${entry.name}: unsafe file name.`);
      return {
        id: manifest.id,
        displayName: manifest.displayName,
        author: manifest.author,
        file: manifest.file,
        description: manifest.description,
        cover: manifest.cover || null,
        effectPacks: manifest.effectPacks || [],
        optionalEffects: manifest.optionalEffects || [],
        links: manifest.links || [],
        // Game EXEs the look is made for (lower case); null: every game.
        games: Array.isArray(manifest.games) ? manifest.games.map((name) => String(name).toLowerCase()) : null,
        gamesLabel: manifest.gamesLabel || null,
        content: fs.readFileSync(path.join(LOOKS_DIR, entry.name, manifest.file)),
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return cache;
}

/** The looks offered in a game: those made for it or for every game, and any it already has. */
function looksForGame(exePath, installedIds = []) {
  const exe = path.win32.basename(String(exePath || '')).toLowerCase();
  return includedLooks().filter((look) => !look.games || look.games.includes(exe) || installedIds.includes(look.id));
}

/** Included look ids recorded in a receipt as installed. */
function installedLookIds(receipt) {
  return (receipt?.files || []).filter((file) => file.role?.startsWith('included-look:')).map((file) => file.role.slice('included-look:'.length));
}

module.exports = { includedLooks, looksForGame, installedLookIds };
