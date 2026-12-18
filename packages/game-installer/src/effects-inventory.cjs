'use strict';

// Read-only view of the effects in one game's OptiShade folder, for the
// launcher's FX tab:
//   withOptiShade — effect files OptiShade installed (from its receipt), by pack
//   usedByLooks   — every effect file the game's looks turn on, and where it comes from
//   yours         — effect files the user added themselves
//   failed        — effects that failed to compile the last time the game ran (from its log), and the looks with them
// Nothing is written. Folder walks are capped so a huge folder can't stall the launcher.

const fs = require('node:fs/promises');
const path = require('node:path');
const { OPTISHADE_DIR } = require('./file-set.cjs');
const { readLibrary, ADDED_FOLDER } = require('./effects-library.cjs');

const PACKS_DIR = path.resolve(__dirname, '..', '..', '..', 'components', 'effect-packs');
const MAX_FILES = 5000;
const MAX_LOOK_BYTES = 1024 * 1024;

async function walk(root, keep, skipDir = () => false) {
  const found = [];
  const queue = [''];
  while (queue.length && found.length < MAX_FILES) {
    const relative = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      // Links could point anywhere; only real folders and files inside the game are read.
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!skipDir(entry.name)) queue.push(child);
      } else if (entry.isFile() && keep(entry.name)) {
        found.push(child);
      }
    }
  }
  return found.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

let packNames = null;
async function names() {
  if (!packNames) {
    packNames = new Map();
    for (const dir of await fs.readdir(PACKS_DIR).catch(() => [])) {
      try {
        const manifest = JSON.parse(await fs.readFile(path.join(PACKS_DIR, dir, 'component.json'), 'utf8'));
        packNames.set(manifest.id, manifest.displayName);
      } catch {
        // A pack without a readable manifest just shows its id.
      }
    }
  }
  return packNames;
}
// The pack OptiShade's own effect files are shown under.
const OWN_EFFECTS = 'optishade';

async function packName(id) {
  if (id === OWN_EFFECTS) return 'OptiShade';
  return (await names()).get(id) || id;
}

/** The techniques a look turns on, by effect file (lower case). */
function lookTechniques(text) {
  const line = text.replace(/^\uFEFF/, '').split(/\r?\n/).find((item) => /^\s*Techniques\s*=/i.test(item));
  const found = new Map();
  for (const item of line ? line.slice(line.indexOf('=') + 1).split(',') : []) {
    const at = item.indexOf('@');
    if (at < 0) continue;
    const file = item.slice(at + 1).trim().toLowerCase();
    if (!found.has(file)) found.set(file, []);
    found.get(file).push(item.slice(0, at).trim());
  }
  return found;
}

/** Effect files a look turns on: the part after "@" in its Techniques line. */
function lookEffects(text) {
  const line = text.replace(/^﻿/, '').split(/\r?\n/).find((item) => /^\s*Techniques\s*=/i.test(item));
  if (!line) return [];
  const files = line.slice(line.indexOf('=') + 1).split(',')
    .map((item) => item.trim())
    .filter((item) => item.includes('@'))
    .map((item) => item.slice(item.indexOf('@') + 1).trim())
    .filter(Boolean);
  return [...new Set(files.map((file) => file.toLowerCase()))].map((lower) => files.find((file) => file.toLowerCase() === lower));
}

// Effects that failed the last time the game ran: the last word on each in the log. A file changed since then isn't judged.
const MAX_LOG_BYTES = 4 * 1024 * 1024;
async function readFailedEffects(exeDir) {
  const file = path.join(exeDir, OPTISHADE_DIR, 'OptiShadeEffects.log');
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > MAX_LOG_BYTES) return { at: null, failed: [] };
  const lines = (await fs.readFile(file, 'utf8').catch(() => '')).split(/\r?\n/);
  const last = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const match = /\| (?:ERROR|INFO|WARN)\s*\| (Failed to compile|Successfully compiled) '([^'\r\n]+\.(?:fx|addonfx))'/i.exec(lines[i]);
    if (!match) continue;
    const source = match[2];
    const name = source.split(/[\\/]/).pop();
    if (/^Successfully/i.test(match[1])) { last.delete(name.toLowerCase()); continue; }
    // Why: the first line after it that says error.
    let reason = '';
    for (let j = i + 1; j < Math.min(i + 12, lines.length) && !/^\d\d:\d\d:\d\d/.test(lines[j]); j += 1) {
      if (!lines[j].trim()) continue;
      if (!reason || /error/i.test(lines[j])) reason = lines[j].trim();
      if (/error/i.test(lines[j])) break;
    }
    const bracket = reason.lastIndexOf('(', reason.indexOf(': '));
    if (bracket > 0) reason = reason.slice(Math.max(reason.lastIndexOf('\\', bracket), reason.lastIndexOf('/', bracket)) + 1);
    last.set(name.toLowerCase(), { file: name, source, reason: reason.slice(0, 300) });
  }
  const failed = [];
  for (const { file: name, source, reason } of last.values()) {
    const now = path.isAbsolute(source) ? await fs.stat(source).catch(() => null) : null;
    if (now && now.mtimeMs > stat.mtimeMs) continue;
    failed.push({ file: name, reason });
  }
  return { at: stat.mtime.toISOString(), failed: failed.sort((a, b) => a.file.localeCompare(b.file, undefined, { sensitivity: 'base' })) };
}

/**
 * @param {{exeDir: string, receipt: object|null, libraryDir?: string}} input
 *   libraryDir: the shared effects library, which every game reads as well
 */
async function readEffectsInventory({ exeDir, receipt, libraryDir = null }) {
  const optishade = path.join(exeDir, OPTISHADE_DIR);
  const shadersDir = path.join(optishade, 'Shaders');
  const looksDir = path.join(optishade, 'Looks');

  // Installed by OptiShade: effect files in the receipt, grouped by pack.
  const owned = new Map();
  const installed = new Set((receipt?.files || []).map((file) => file.path.toLowerCase()));
  for (const file of receipt?.files || []) {
    if (!/\.fx$/i.test(file.path)) continue;
    // OptiShade's own effects (the neural feed) aren't in a pack, but are OptiShade's all the same.
    owned.set(file.path.toLowerCase(), file.role?.startsWith('effect-pack:') ? file.role.slice('effect-pack:'.length) : OWN_EFFECTS);
  }
  const byPack = new Map();
  for (const [lowerPath, packId] of owned) {
    const file = receipt.files.find((item) => item.path.toLowerCase() === lowerPath);
    if (!byPack.has(packId)) byPack.set(packId, []);
    byPack.get(packId).push({ file: path.posix.basename(file.path), folder: path.posix.dirname(file.path).replace(`${OPTISHADE_DIR}/Shaders`, '').replace(/^\//, '') });
  }
  // Packs in the shared library: every game has them.
  if (libraryDir) {
    const library = await readLibrary(libraryDir);
    const removedByYou = new Set(library.removed.map((item) => item.toLowerCase()));
    for (const [id, entry] of Object.entries(library.packs)) {
      if (!byPack.has(id)) byPack.set(id, []);
      if (entry.name) (await names()).set(id, entry.name);
      const list = byPack.get(id);
      for (const item of entry.files || []) {
        if (!/\.fx$/i.test(item.path) || removedByYou.has(item.path.toLowerCase())) continue;
        const name = path.posix.basename(item.path);
        if (!list.some((known) => known.file.toLowerCase() === name.toLowerCase())) list.push({ file: name, folder: path.posix.dirname(item.path).replace(/^Shaders\/?/, ''), library: true });
      }
    }
  }
  const withOptiShade = [];
  for (const [id, files] of [...byPack].sort((a, b) => a[0].localeCompare(b[0]))) {
    withOptiShade.push({ pack: id, name: await packName(id), files: files.sort((a, b) => a.file.localeCompare(b.file, undefined, { sensitivity: 'base' })) });
  }

  // Added by the user: effect files in Shaders that OptiShade's receipt doesn't list.
  const yours = (await walk(shadersDir, (name) => /\.fx$/i.test(name)))
    .filter((relative) => !installed.has(`${OPTISHADE_DIR}/Shaders/${relative}`.toLowerCase()))
    .map((relative) => ({ file: path.posix.basename(relative), folder: path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative) }));
  // Effect files the user added to the library, for every game.
  if (libraryDir) {
    const added = await walk(path.join(libraryDir, 'Shaders', ADDED_FOLDER), (name) => /\.fx$/i.test(name));
    for (const relative of added) yours.push({ file: path.posix.basename(relative), folder: `Library/${path.posix.dirname(relative) === '.' ? ADDED_FOLDER : path.posix.dirname(relative)}`, library: true });
  }

  // Effects the looks use, and where each comes from.
  const source = new Map();
  for (const pack of withOptiShade) for (const item of pack.files) source.set(item.file.toLowerCase(), { from: 'optishade', detail: pack.name });
  for (const item of yours) if (!source.has(item.file.toLowerCase())) source.set(item.file.toLowerCase(), { from: 'you', detail: item.folder || 'Shaders' });
  const compiled = await readFailedEffects(exeDir);
  const failedNames = new Set(compiled.failed.map((item) => item.file.toLowerCase()));
  const used = new Map();
  const looks = await walk(looksDir, (name) => /\.ini$/i.test(name), (name) => name.toLowerCase() === 'snapshots');
  // Looks OptiShade included (from the receipt), so the Presets tab can list the user's own.
  const includedPaths = new Map((receipt?.files || []).filter((file) => file.role?.startsWith('included-look:')).map((file) => [file.path.toLowerCase(), file.role.slice('included-look:'.length)]));
  const lookList = [];
  for (const relative of looks) {
    const full = path.join(looksDir, relative);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat || stat.size > MAX_LOOK_BYTES) continue;
    const text = await fs.readFile(full, 'utf8').catch(() => '');
    const lookName = relative.replace(/\.ini$/i, '');
    const effects = lookEffects(text);
    const techniques = lookTechniques(text);
    for (const file of effects) {
      const key = file.toLowerCase();
      if (!used.has(key)) used.set(key, { file, looks: [], techniques: [], ...(source.get(key) || { from: 'missing', detail: null }) });
      used.get(key).looks.push(lookName);
      used.get(key).techniques.push(...(techniques.get(key) || []));
    }
    lookList.push({
      name: lookName,
      effects: effects.length,
      missing: effects.filter((file) => !source.has(file.toLowerCase())),
      failed: effects.filter((file) => failedNames.has(file.toLowerCase())),
      included: includedPaths.get(`${OPTISHADE_DIR}/Looks/${relative}`.toLowerCase()) || null,
      starter: relative.toLowerCase() === 'mylook.ini',
      modified: stat.mtime.toISOString(),
    });
  }
  // Missing effects first: they're the ones that need attention.
  const usedByLooks = [...used.values()].sort((a, b) => (b.from === 'missing') - (a.from === 'missing') || a.file.localeCompare(b.file, undefined, { sensitivity: 'base' }));

  const failed = compiled.failed.map((item) => ({ ...item, looks: used.get(item.file.toLowerCase())?.looks || [] }))
    .sort((a, b) => Boolean(b.looks.length) - Boolean(a.looks.length) || a.file.localeCompare(b.file, undefined, { sensitivity: 'base' }));

  return { failed, failedAt: compiled.at, looks: looks.length, lookList, withOptiShade, usedByLooks, yours, capped: yours.length >= MAX_FILES };
}

module.exports = { readEffectsInventory, readFailedEffects, lookEffects };
