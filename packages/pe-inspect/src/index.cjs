'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { readPeFile, PeFormatError } = require('./pe-reader.cjs');
const { classifyGraphicsApi, API_LABEL } = require('./graphics-api.cjs');
const { scanLoaderSlots, LOADER_SLOTS } = require('./loader-scan.cjs');
const { inspectFolder } = require('./folder-signals.cjs');
const { detectGameFeatures, knownAntiCheat } = require('./game-features.cjs');
const { detectEffectsInstalls } = require('./effects-detect.cjs');
const { readVersionInfo } = require('./version-info.cjs');
const { findOlderCopies } = require('./older-copies.cjs');
const { isOptiShadeFile } = require('./optishade-file.cjs');

// Engine runtime DLLs that hold the renderer imports instead of the EXE.
const ENGINE_MODULES = Object.freeze(['UnityPlayer.dll']);
// Errors Windows returns for executables it won't let us open (Xbox app games).
const PROTECTED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function readEngineModules(folder) {
  const modules = [];
  const sources = [];
  for (const engineModule of ENGINE_MODULES) {
    const candidate = path.join(folder, engineModule);
    try {
      await fs.access(candidate);
      const engine = await readPeFile(candidate);
      modules.push(...engine.imports, ...engine.delayImports);
      sources.push(engineModule);
    } catch {
      // Not present or not readable.
    }
  }
  return { modules, sources };
}

/**
 * Inspect a game executable: bitness, graphics API candidates, and the mods
 * already sitting in its folder. Read-only. If the EXE is protected or its
 * imports don't name an API, the rest of the game folder is used instead.
 * @param {string} exePath
 * @param {{installDir?: string}} [options] game install root, for anti-cheat checks
 */
async function inspectGame(exePath, { installDir } = {}) {
  const folder = path.dirname(exePath);
  const loaders = await scanLoaderSlots(folder);

  let pe = null;
  let exeProtected = false;
  try {
    pe = await readPeFile(exePath);
  } catch (error) {
    if (!PROTECTED_CODES.has(error.code)) throw error;
    exeProtected = true;
  }

  const modules = pe ? [...pe.imports, ...pe.delayImports] : [];
  const sources = pe ? [path.basename(exePath)] : [];
  const engine = await readEngineModules(folder);
  modules.push(...engine.modules);
  sources.push(...engine.sources);

  let api = { ...classifyGraphicsApi(modules), method: 'imports' };
  let bitness = pe?.bitness ?? null;

  if (api.confidence !== 'high' || api.primary === 'unknown') {
    const fromFolder = await inspectFolder(folder, { loaderNames: loaders.slots.map((slot) => slot.file) });
    bitness = bitness ?? fromFolder.bitness;
    const folderIsBetter = fromFolder.primary !== 'unknown'
      && (api.primary === 'unknown' || api.primary === 'dxgi-unknown' || fromFolder.confidence === 'high');
    if (folderIsBetter) {
      api = {
        primary: fromFolder.primary,
        candidates: fromFolder.candidates,
        usesDxgi: api.usesDxgi,
        confidence: fromFolder.confidence,
        method: 'game-files',
        evidence: fromFolder.evidence.map((item) => item.file),
      };
      sources.push('game folder');
    }
  }

  return {
    exePath,
    exeProtected,
    machine: pe?.machine ?? (bitness === 64 ? 'x64' : bitness === 32 ? 'x86' : 'unknown'),
    bitness,
    api: { ...api, label: API_LABEL[api.primary], sources },
    loaders: { ...loaders, imported: pe ? pe.imports.map((name) => name.toLowerCase()).filter((name) => LOADER_SLOTS.includes(name)) : [] },
    features: await detectGameFeatures(folder, installDir || folder),
    effects: await detectEffectsInstalls(folder, loaders),
  };
}

module.exports = {
  inspectGame,
  inspectFolder,
  detectGameFeatures,
  knownAntiCheat,
  detectEffectsInstalls,
  readVersionInfo,
  readStringValue: require('./version-info.cjs').readStringValue,
  readPeFile,
  classifyGraphicsApi,
  scanLoaderSlots,
  findOlderCopies,
  isOptiShadeFile,
  PeFormatError,
  API_LABEL,
  LOADER_SLOTS,
};
