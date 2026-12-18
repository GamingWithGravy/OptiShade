'use strict';

// How a game is started: through its own store, so it opens as it does from there (sign-in,
// overlay, cloud saves), or its EXE for games the user added.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseGameConfig } = require('./stores/xbox.cjs');

const BASE32 = '0123456789abcdefghjkmnpqrstvwxyz';

/** Windows' id for a package's publisher: the first 8 bytes of its SHA-256 (UTF-16), in base 32. */
function publisherId(publisher) {
  const bytes = crypto.createHash('sha256').update(Buffer.from(publisher, 'utf16le')).digest().subarray(0, 8);
  let bits = [...bytes].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  bits = bits.padEnd(65, '0');
  return bits.match(/.{5}/g).map((five) => BASE32[parseInt(five, 2)]).join('');
}

/**
 * @param {{store: string, storeId: string, installDir: string, exePath: string|null}} game
 * @param {{args?: string[]}} [options] launch options the game must start with (an anti-cheat's offline switch). Only
 *   Steam and a game's own EXE can take them; elsewhere `args` comes back unset, so the caller can say so.
 * @returns {Promise<{kind: 'url'|'app'|'exe', target: string, args?: string[]}|null>}
 */
async function playTarget(game, { args = [] } = {}) {
  const safe = args.filter((arg) => /^-[A-Za-z0-9_-]+$/.test(arg));
  if (game.store === 'steam' && /^[0-9]+$/.test(String(game.storeId))) {
    // Steam's own form for a start with launch options (Steam asks the player once).
    return safe.length ? { kind: 'url', target: `steam://run/${game.storeId}//${safe.join(' ')}/`, args: safe } : { kind: 'url', target: `steam://rungameid/${game.storeId}` };
  }
  if (game.store === 'epic' && /^[A-Za-z0-9_-]+$/.test(String(game.storeId))) return { kind: 'url', target: `com.epicgames.launcher://apps/${game.storeId}?action=launch&silent=true` };
  if (game.store === 'xbox') {
    const config = await fs.readFile(path.join(game.installDir, 'MicrosoftGame.config'), 'utf8').then(parseGameConfig).catch(() => null);
    if (!config?.identity || !config.publisher || !config.appId) return null;
    if (!/^[A-Za-z0-9.-]+$/.test(config.identity) || !/^[A-Za-z0-9._-]+$/.test(config.appId)) return null;
    return { kind: 'app', target: `shell:AppsFolder\\${config.identity}_${publisherId(config.publisher)}!${config.appId}` };
  }
  return game.exePath ? { kind: 'exe', target: game.exePath, ...(safe.length ? { args: safe } : {}) } : null;
}

module.exports = { playTarget, publisherId };
