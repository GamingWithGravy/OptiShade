'use strict';

// Finds an effects runtime that is already installed in a game folder and
// works out whose it is:
//   - an older OptiShade release that is installed (its program files in the
//     OptiShadeData folder, OptiShade-marked DLLs without the 1.0 OptiShade folder, or
//     effects settings that use that folder) — never reported as someone else's mod
//   - only looks, snapshots or effects left from one that was removed: not an install
//   - someone's own effects mod — with its file, version, add-on support and
//     the key that opens its menu, so OptiShade can install alongside it.
// OptiShade 1.0's own files are decided by its install receipt, not here.

const fs = require('node:fs/promises');
const path = require('node:path');
const { findOlderCopies } = require('./older-copies.cjs');
const { readVersionInfo } = require('./version-info.cjs');
const { effectsConfigFile } = require('../data/mod-signatures.json');

const LEGACY_DATA_DIR = 'OptiShadeData';
const CURRENT_DIR = 'OptiShade';
const DEFAULT_MENU_KEY = { vk: 36, ctrl: false, shift: false, alt: false }; // Home

// What the old release's folder holds: its own program files, or only things its uninstall keeps.
async function readLegacyData(root, relative = '', depth = 0, found = { programs: false, kept: 0 }) {
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true }).catch(() => [])) {
    if (entry.isSymbolicLink()) continue;
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) { if (depth < 6) await readLegacyData(root, name, depth + 1, found); continue; }
    if (/[.](dll|exe|asi|addon(32|64)?)$/i.test(entry.name) || /^BuildIdentity[.]json$/i.test(name)) found.programs = true;
    else if (/[.](ini|fx|fxh|png|jpe?g|bmp|dds|tga)$/i.test(entry.name)) found.kept += 1;
    if (found.programs && depth === 0) break;
  }
  return found;
}

async function isDirectory(target) {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
}

/** Parse "KeyOverlay=36,0,0,0" (virtual key, ctrl, shift, alt). */
function parseKey(value) {
  const parts = String(value).split(',').map((item) => Number(item.trim()));
  if (!Number.isInteger(parts[0]) || parts[0] <= 0 || parts[0] > 255) return null;
  return { vk: parts[0], ctrl: parts[1] === 1, shift: parts[2] === 1, alt: parts[3] === 1 };
}

async function readMenuKey(configPath) {
  try {
    const text = await fs.readFile(configPath, 'utf8');
    let section = '';
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      const header = line.match(/^\[(.+)\]$/);
      if (header) { section = header[1].toUpperCase(); continue; }
      const pair = line.match(/^KeyOverlay\s*=\s*(.+)$/i);
      if (section === 'INPUT' && pair) return parseKey(pair[1]) || DEFAULT_MENU_KEY;
    }
  } catch {
    // no config file: the runtime uses its default key
  }
  return DEFAULT_MENU_KEY;
}

function majorVersion(version) {
  const major = Number(String(version || '').split('.')[0]);
  return Number.isFinite(major) ? major : null;
}

/**
 * @param {string} exeDir folder holding the game EXE
 * @param {{slots: Array<{file: string, owner: string}>, companions: Array<{file: string, owner: string}>}} loaders
 */
async function detectEffectsInstalls(exeDir, loaders) {
  const evidence = [];
  const hasLegacyData = await isDirectory(path.join(exeDir, LEGACY_DATA_DIR));
  const hasCurrentDir = await isDirectory(path.join(exeDir, CURRENT_DIR));
  const data = hasLegacyData ? await readLegacyData(path.join(exeDir, LEGACY_DATA_DIR)) : { programs: false, kept: 0 };
  const usesData = hasLegacyData && (await fs.readFile(path.join(exeDir, effectsConfigFile), 'utf8').catch(() => '')).includes(LEGACY_DATA_DIR);
  if (data.programs || usesData) evidence.push(`${LEGACY_DATA_DIR} folder`);
  const markedSlots = loaders.slots.filter((slot) => slot.owner === 'optishade');
  if (!hasCurrentDir) for (const slot of markedSlots) evidence.push(slot.file);
  // Exact copies of an older release's files are its own, whatever they're called, even beside OptiShade 1.0.
  const copies = await findOlderCopies(exeDir);
  for (const file of copies.exact) if (!evidence.includes(file)) evidence.push(file);
  const legacy = evidence.length ? { evidence, ...(copies.exact.length ? { copies: copies.exact } : {}) } : null;

  // With an older OptiShade present, its effects files are part of it.
  let foreign = null;
  if (!legacy) {
    const proxy = loaders.slots.find((slot) => slot.owner === 'effects-injector');
    const loadedByOther = loaders.companions.find((item) => item.owner === 'effects-injector' && /\.dll$/i.test(item.file));
    const candidate = proxy || loadedByOther;
    if (candidate) {
      const info = await readVersionInfo(path.join(exeDir, candidate.file));
      const major = majorVersion(info.productVersion);
      foreign = {
        file: candidate.file,
        asLoader: Boolean(proxy),
        version: info.productVersion,
        // Add-on loading arrived in major version 5.
        supportsAddons: major !== null && major >= 5,
        menuKey: await readMenuKey(path.join(exeDir, effectsConfigFile)),
      };
    }
  }
  return { legacy, foreign, leftFromOld: !legacy && data.kept > 0 ? data.kept : 0 };
}

module.exports = { detectEffectsInstalls, parseKey, DEFAULT_MENU_KEY };
