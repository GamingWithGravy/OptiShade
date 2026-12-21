'use strict';

// DLSS files another tool swapped in a game (DLSS Swapper keeps the game's own copy as "<file>.dlsss" beside the one it
// put there). Two tools managing the same DLSS files leave versions that don't match: with the user's agreement, the
// install sets the swapped file and its backup aside (put back when OptiShade is removed, like another mod's loader)
// and the game's own file goes back under its name, recorded as part of the install. OptiShade's own folder is left
// out: an update puts OptiShade's own files back by itself.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const DEPTH = 4;
const ENTRIES = 20000;
const ROLE = 'game-dlss-original';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * The swapped DLSS files in a game folder: each one with its backup beside it, when the two differ.
 * @returns {Promise<Array<{path: string, backup: string}>>} paths relative to the game folder, with forward slashes
 */
async function findSwappedDlss(exeDir) {
  const found = [];
  let read = 0;
  async function walk(dir, depth) {
    if (depth > DEPTH || read > ENTRIES) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    read += entries.length;
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(exeDir, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (depth === 0 && entry.name.toLowerCase() === 'optishade') continue;
        await walk(full, depth + 1);
      } else if (entry.isFile() && /^(nvngx_dlss[a-z]*|nvngx)\.dll\.dlsss$/i.test(entry.name)) {
        const swapped = full.slice(0, -'.dlsss'.length);
        const [now, before] = await Promise.all([fs.readFile(swapped).catch(() => null), fs.readFile(full).catch(() => null)]);
        if (now && before && sha256(now) !== sha256(before)) found.push({ path: rel.slice(0, -'.dlsss'.length), backup: rel });
      }
    }
  }
  await walk(exeDir, 0);
  return found;
}

/**
 * The game's own copies, saved in OptiShade's data folder (the install copies them from there, after the swapped files
 * and their backups are set aside), as entries of the install's file list.
 */
async function originalsToRestore(exeDir, swaps, storeDir) {
  await fs.mkdir(storeDir, { recursive: true });
  const files = [];
  for (const swap of swaps) {
    const bytes = await fs.readFile(path.join(exeDir, ...swap.backup.split('/')));
    const hash = sha256(bytes);
    const source = path.join(storeDir, `${hash}.dll`);
    await fs.writeFile(source, bytes);
    files.push({ path: swap.path, kind: 'runtime', role: ROLE, source, size: bytes.length, sha256: hash });
  }
  return files;
}

module.exports = { findSwappedDlss, originalsToRestore, DLSS_ORIGINAL_ROLE: ROLE };
