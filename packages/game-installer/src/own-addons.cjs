'use strict';

// Add-on files the user brings themselves (.addon64 and .addon32), for any game with Image
// Effects. Each picked file is checked (a DLL of the bitness its name says, not one of
// OptiShade's own) and a copy is kept in OptiShade's data folder, so it can be added to any
// game, put back by a repair, and taken out again on its own. A game gets a copy through the
// same reviewed install as everything else, in its OptiShade folder, where the effects
// runtime looks for add-ons.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readPeFile, readStringValue } = require('@optishade/pe-inspect');
const { t } = require('@optishade/i18n');

const MAX_BYTES = 256 * 1024 * 1024;
const NAME = /^[A-Za-z0-9 _.()+-]{1,80}\.addon(64|32)$/i;
// Add-ons OptiShade installs itself: those have their own places in the launcher.
const RESERVED = [/^optishade/i, /^glass-cockpit-dlss-fix\./i, /^atmospheremod\./i, /^fs24nativetonemapper\./i];

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const recordFile = (dir) => path.join(dir, 'add-ons.json');

async function readRecords(dir) {
  const records = await fs.readFile(recordFile(dir), 'utf8').then(JSON.parse).catch(() => ({}));
  return records && typeof records === 'object' && !Array.isArray(records) ? records : {};
}

async function writeRecords(dir, records) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(recordFile(dir), `${JSON.stringify(records, null, 2)}\n`);
}

/** The kept add-ons that are still there and unchanged: [{file, bitness, name, version, sha256, size, path}]. */
async function listOwnAddons(dir) {
  const out = [];
  for (const [file, record] of Object.entries(await readRecords(dir))) {
    // Kept from before OptiShade installed it itself: its own component takes over.
    if (!NAME.test(file) || RESERVED.some((name) => name.test(file))) continue;
    const full = path.join(dir, file);
    const bytes = await fs.readFile(full).catch(() => null);
    if (bytes && sha256(bytes) === record.sha256) out.push({ file, bitness: record.bitness, name: record.name || null, version: record.version || null, sha256: record.sha256, size: bytes.length, addedAt: record.addedAt || null, path: full });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** Throws with a plain reason when the file can't be used as an add-on. */
async function checkAddon(source) {
  const file = path.basename(source);
  if (/\.addon$/i.test(file)) throw new Error(t("{file} doesn't say if it's for 64-bit or 32-bit games. Rename it to end in .addon64 or .addon32.", { file }));
  if (!NAME.test(file)) throw new Error(t("{file} isn't an add-on file. Add-ons end in .addon64 or .addon32.", { file }));
  if (RESERVED.some((name) => name.test(file))) throw new Error(t("OptiShade installs {file} itself. Add it from OptiShade's own list.", { file }));
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size < 1024 || stat.size > MAX_BYTES) throw new Error(t("{file} isn't an add-on file.", { file }));
  const pe = await readPeFile(source).catch(() => null);
  if (!pe || !pe.isDll) throw new Error(t("{file} isn't a working add-on file.", { file }));
  const bitness = /64$/.test(file) ? 64 : 32;
  if (pe.bitness !== bitness) throw new Error(t('{file} is really for {bits}-bit games, so rename it to end in {ending}.', { file, bits: pe.bitness, ending: `.addon${pe.bitness}` }));
  const bytes = await fs.readFile(source);
  return { file, bitness, bytes, name: readStringValue(bytes, 'FileDescription') || readStringValue(bytes, 'ProductName') || null, version: (readStringValue(bytes, 'FileVersion') || '').replace(/,\s*/g, '.') || null };
}

/** Checks and keeps the files the user picked. Returns what was added and what wasn't, with reasons. */
async function addOwnAddons(dir, sources) {
  const records = await readRecords(dir);
  const added = [];
  const refused = [];
  for (const source of sources.slice(0, 20)) {
    try {
      const { file, bitness, bytes, name, version } = await checkAddon(source);
      // One copy per name, whatever case it was written in.
      const same = Object.keys(records).find((known) => known.toLowerCase() === file.toLowerCase()) || file;
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, same), bytes);
      records[same] = { sha256: sha256(bytes), size: bytes.length, bitness, name, version, addedAt: new Date().toISOString() };
      added.push({ file: same, bitness, name, version });
    } catch (error) {
      refused.push({ file: path.basename(source), reason: error.message });
    }
  }
  await writeRecords(dir, records);
  return { added, refused };
}

/** Forgets one add-on. Games that have it keep it until it's removed there, so the caller checks first. */
async function removeOwnAddon(dir, file) {
  const records = await readRecords(dir);
  if (!NAME.test(String(file)) || !records[file]) throw new Error(t('That add-on was not found.'));
  delete records[file];
  await fs.rm(path.join(dir, file), { force: true });
  await writeRecords(dir, records);
}

/**
 * Add-on files dropped on the launcher's window: only existing .addon64/.addon32/.addon files are passed on,
 * at most 20; each is then checked exactly as a picked one. Anything else is named in `refused`.
 */
async function addDroppedAddons(dir, paths) {
  const list = Array.isArray(paths) ? paths.filter((item) => typeof item === 'string').slice(0, 20) : [];
  const usable = [];
  const refused = [];
  for (const item of list) {
    const file = path.basename(item);
    if (!path.isAbsolute(item) || !/\.(addon64|addon32|addon)$/i.test(item)) { refused.push({ file, reason: t("{file} isn't an add-on file. Add-ons end in .addon64 or .addon32.", { file }) }); continue; }
    const stat = await fs.stat(item).catch(() => null);
    if (!stat?.isFile()) { refused.push({ file, reason: t("{file} couldn't be read.", { file }) }); continue; }
    usable.push(item);
  }
  if (!usable.length) return { added: [], refused };
  const result = await addOwnAddons(dir, usable);
  return { added: result.added, refused: [...refused, ...result.refused] };
}

module.exports = { listOwnAddons, addOwnAddons, addDroppedAddons, removeOwnAddon };
