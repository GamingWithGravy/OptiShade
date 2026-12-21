'use strict';

// Lists DLLs in a game's executable folder that sit on a name Windows will
// load in place of a system DLL (a "loader slot"), and identifies which kind
// of mod they belong to. The scan only reads files; it never changes them.

const fs = require('node:fs/promises');
const path = require('node:path');
const signatures = require('../data/mod-signatures.json');
const { readStringValue, readVersionInfo } = require('./version-info.cjs');

const LOADER_SLOTS = Object.freeze([
  'dxgi.dll', 'd3d9.dll', 'd3d10.dll', 'd3d11.dll', 'd3d12.dll', 'opengl32.dll',
  'winmm.dll', 'version.dll', 'dinput8.dll', 'wininet.dll', 'winhttp.dll', 'dbghelp.dll',
]);

// Owner ids: optishade, effects-injector, upscaler-mod, framegen-mod,
// overlay-mod, translation-layer, plugin-loader, grading-mod, unknown.
const COMPANION_FILES = Object.freeze({ ...signatures.companionFiles });
const PRODUCT_STRINGS = Object.freeze(signatures.productStrings.map((item) => ({
  owner: item.owner,
  bytes: Buffer.from(item.text, 'utf16le'), // version-resource strings are UTF-16
})));

const MAX_SIGNATURE_BYTES = 96 * 1024 * 1024;

// The mod a DLL belongs to; for one that names no known mod, who made it (a game can ship its own copy of a Windows
// file under a loader's name, which is no mod).
async function identifyDll(filePath, size) {
  if (size > MAX_SIGNATURE_BYTES) return { owner: 'unknown', company: null };
  try {
    const bytes = await fs.readFile(filePath);
    for (const signature of PRODUCT_STRINGS) {
      if (bytes.includes(signature.bytes)) return { owner: signature.owner, company: null };
    }
    return { owner: 'unknown', company: readStringValue(bytes, 'CompanyName') };
  } catch {
    return { owner: 'unknown', company: null };
  }
}

/**
 * @param {string} folder folder that contains the game executable
 * @returns {Promise<{slots: Array<{file: string, owner: string, size: number, company?: string|null}>, companions: Array<{file: string, owner: string}>}>}
 */
async function scanLoaderSlots(folder) {
  let entries;
  try {
    entries = await fs.readdir(folder, { withFileTypes: true });
  } catch {
    return { slots: [], companions: [] };
  }
  const slots = [];
  const companions = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (LOADER_SLOTS.includes(lower)) {
      const filePath = path.join(folder, entry.name);
      try {
        const { size } = await fs.stat(filePath);
        const { owner, company } = await identifyDll(filePath, size);
        slots.push({ file: entry.name, owner, size, ...(owner === 'unknown' ? { company } : {}) });
      } catch {
        slots.push({ file: entry.name, owner: 'unknown', size: 0 });
      }
    } else if (COMPANION_FILES[lower]) {
      const owner = COMPANION_FILES[lower];
      // The tone mapper's own version, shown with it (read from the file, never guessed).
      let version = null;
      if (owner === 'tone-mapper') {
        try { version = (await readVersionInfo(path.join(folder, entry.name))).productVersion || null; } catch { version = null; }
      }
      companions.push({ file: entry.name, owner, ...(version ? { version } : {}) });
    }
  }
  return { slots, companions };
}

module.exports = { scanLoaderSlots, LOADER_SLOTS };
