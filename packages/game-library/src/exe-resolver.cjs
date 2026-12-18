'use strict';

// Works out which executable in a game folder is the real game (the process
// that renders), as opposed to launchers, crash reporters and installers.
// It never guesses: a result is either confirmed by evidence or the user is
// asked to choose.
//
// Evidence, strongest first:
//   known    — OptiShade's own per-game data names the EXE
//   store    — the store's launch entry, and the EXE renders (or is protected)
//   verified — the only EXE in the folder that renders, or the only one of them named after
//              the game
//   (none)   — several or no rendering EXEs: the user must choose

const fs = require('node:fs/promises');
const path = require('node:path');
const { readPeFile, classifyGraphicsApi } = require('@optishade/pe-inspect');
const knownGames = require('../data/known-games.json');
const { t } = require('@optishade/i18n');

const SKIP_DIRS = /^(_commonredist|commonredist|redist|redistributables?|directx|vcredist|support|easyanticheat|battleye|__installer|installers?|prereq(uisites)?|dotnet|crashreport(er|client)?|extras|tools?|mono|jre|python\d*)$/i;
const SKIP_EXE = /(unins|setup|install|redist|vc_?redist|dxsetup|crash|reporter|helper|easyanticheat|eac_launcher|battleye|be_service|ue4prereq|ueprereq|dotnet|cefprocess|cefsharp|webhelper|updater|touchup|cleanup|activation|gamelaunchhelper)/i;
const ENGINE_RUNTIMES = new Set(['unityplayer.dll']);
const MAX_DEPTH = 4;
const MAX_FILES = 4000;
const MAX_CHECKED = 30;

function normalise(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findKnownGame({ storeId, store, installDir, name }) {
  return knownGames.games.find((entry) =>
    (store === 'steam' && entry.steamAppId && entry.steamAppId === storeId) ||
    normalise(entry.name) === normalise(name) ||
    normalise(entry.name) === normalise(path.basename(installDir)) ||
    // Xbox folders keep the game's name with the Content subfolder below it.
    normalise(entry.name) === normalise(path.basename(path.dirname(installDir))),
  ) || null;
}

async function exists(filePath) {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/**
 * Does this EXE render? 'yes' when it imports a graphics API or an engine
 * runtime, 'protected' when Windows won't let it be read (Xbox app games),
 * 'no' otherwise.
 */
async function rendersCheck(exePath) {
  if (/-win(64|32|gdk)-shipping\.exe$/i.test(exePath)) return 'yes'; // Unreal Engine game binary
  try {
    const pe = await readPeFile(exePath);
    // Built for ARM PCs: never the game on this one.
    if (pe.machine === 'arm64') return 'no';
    const modules = [...pe.imports, ...pe.delayImports];
    const api = classifyGraphicsApi(modules);
    if (api.candidates.length || api.usesDxgi) return 'yes';
    if (modules.some((name) => ENGINE_RUNTIMES.has(name.toLowerCase()))) return 'yes';
    return 'no';
  } catch (error) {
    return ['EPERM', 'EACCES', 'EBUSY'].includes(error.code) ? 'protected' : 'no';
  }
}

async function collectExecutables(root) {
  const found = [];
  const queue = [{ dir: root, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < MAX_FILES) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited += 1;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP_DIRS.test(entry.name)) queue.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe') && !SKIP_EXE.test(entry.name)) {
        try {
          const { size } = await fs.stat(full);
          found.push({ path: full, size });
        } catch {
          // vanished while scanning
        }
      }
    }
  }
  // Largest first so the check budget goes to the likeliest files.
  return found.sort((a, b) => b.size - a.size).map((item) => item.path);
}

function confirmed(exePath, source, known, candidates = [exePath]) {
  return { exePath, confirmed: true, source, candidates, known };
}

/**
 * @param {{store: string, storeId: string, name: string, installDir: string, exeHints?: string[]}} game
 * @returns {Promise<{exePath: string|null, confirmed: boolean, source: 'known'|'store'|'verified'|'none', candidates: string[], known: object|null}>}
 */
async function resolveExecutable(game) {
  const known = findKnownGame(game);
  if (known) {
    for (const relative of known.exeNames) {
      const full = path.join(game.installDir, relative);
      if (await exists(full)) return confirmed(full, 'known', known);
    }
  }

  // Store launch entries, in the store's order, without duplicates.
  const hints = [];
  for (const hint of game.exeHints || []) {
    const full = path.normalize(path.isAbsolute(hint) ? hint : path.join(game.installDir, hint));
    if (/\.exe$/i.test(full) && !hints.some((item) => item.toLowerCase() === full.toLowerCase()) && (await exists(full))) hints.push(full);
  }
  const hintChecks = [];
  for (const hint of hints) {
    const result = await rendersCheck(hint);
    if (result !== 'no') return confirmed(hint, 'store', known, hints);
    hintChecks.push(hint);
  }

  // Search the folder for EXEs that render.
  const searched = (await collectExecutables(game.installDir)).slice(0, MAX_CHECKED);
  const rendering = [];
  for (const candidate of searched) {
    if (hintChecks.some((item) => item.toLowerCase() === candidate.toLowerCase())) continue;
    if ((await rendersCheck(candidate)) !== 'no') rendering.push(candidate);
  }
  if (rendering.length === 1) return confirmed(rendering[0], 'verified', known, [...rendering, ...hints]);
  const shipping = rendering.filter((item) => /-win(64|32|gdk)-shipping\.exe$/i.test(item));
  if (shipping.length === 1) return confirmed(shipping[0], 'verified', known, rendering);

  // Several render (a game with a viewer or benchmark beside it), and one is the game by name.
  const gameName = normalise(game.name);
  const named = gameName.length >= 4 ? rendering.filter((item) => normalise(path.basename(item, '.exe')).startsWith(gameName) && !HELPER_WORDS.test(path.basename(item, '.exe'))) : [];
  if (named.length === 1) return confirmed(named[0], 'verified', known, [...named, ...rendering]);

  // A store entry that loads its renderer by name has no graphics imports;
  // with no rendering EXE contradicting it, the store's choice stands.
  if (rendering.length === 0 && hints.length === 1) return confirmed(hints[0], 'store', known, hints);

  const candidates = [...new Set([...rendering, ...hints, ...searched])].slice(0, 12);
  return { exePath: null, confirmed: false, source: 'none', candidates, known };
}

// Words in EXE names that mark a helper rather than the game itself.
const HELPER_WORDS = /(launcher|launch|config|settings|editor|server|benchmark|tool|_be$|_eac$|safe ?mode|repair|report)/i;

/**
 * Orders possible game EXEs for the user to choose from, best first, with the
 * reasons in plain words. The first is marked recommended only when it's clearly
 * ahead; the user still confirms it (OptiShade never picks on its own).
 * @returns {Promise<Array<{path: string, relative: string, renders: string, bitness: number|null, size: number, score: number, reasons: string[], recommended: boolean}>>}
 */
async function rankCandidates({ installDir, name }, paths) {
  const gameName = normalise(name || path.basename(installDir));
  const ranked = [];
  for (const full of [...new Set(paths.map((item) => path.normalize(item)))]) {
    let size = 0;
    try { size = (await fs.stat(full)).size; } catch { continue; }
    const renders = await rendersCheck(full);
    let bitness = null;
    try {
      const pe = await readPeFile(full);
      if (pe.machine === 'arm64') continue;
      bitness = pe.bitness;
    } catch { /* protected or unreadable */ }
    const base = path.basename(full, '.exe');
    const relative = path.relative(installDir, full) || path.basename(full);
    const folder = path.dirname(relative).toLowerCase();
    const reasons = [];
    let score = 0;
    if (renders === 'yes') { score += 50; reasons.push(t('Draws the game')); }
    else if (renders === 'protected') { score += 30; reasons.push(t('Locked by the store, like most Xbox app games')); }
    else reasons.push(t("Doesn't draw anything itself"));
    if (bitness === 64) { score += 8; reasons.push('64-bit'); }
    else if (bitness === 32) reasons.push('32-bit');
    if (/-win(64|32|gdk)-shipping$/i.test(base)) { score += 20; reasons.push(t('The main game file')); }
    if (/(^|[\\/])(x64|bin64|win64|binaries)([\\/]|$)/i.test(folder) || /x64|64$/i.test(base)) { score += 10; reasons.push(t('In the 64-bit game folder')); }
    const exeName = normalise(base);
    if (gameName && (exeName.includes(gameName) || gameName.includes(exeName))) { score += 15; reasons.push(t('Named after the game')); }
    if (HELPER_WORDS.test(base)) { score -= 35; reasons.push(t('Looks like a launcher or tool')); }
    if (/dx11|d3d11/i.test(base)) reasons.push(t('DirectX 11 version'));
    if (/dx12|d3d12/i.test(base)) reasons.push(t('DirectX 12 version'));
    score += Math.min(10, Math.round(size / (50 * 1024 * 1024)));
    ranked.push({ path: full, relative, renders, bitness, size, score, reasons, recommended: false });
  }
  ranked.sort((a, b) => b.score - a.score || b.size - a.size);
  // Recommended only with a clear lead, and only for an EXE that draws the game.
  if (ranked[0] && ranked[0].renders !== 'no' && (!ranked[1] || ranked[0].score - ranked[1].score >= 10)) ranked[0].recommended = true;
  return ranked;
}

module.exports = { resolveExecutable, findKnownGame, rendersCheck, rankCandidates, collectExecutables };
