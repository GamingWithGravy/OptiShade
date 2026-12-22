'use strict';

// Builds the launcher's game list from every store plus games the user added
// by hand. Scanning only reads store metadata and executable headers.

const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { inspectGame, API_LABEL, knownAntiCheat } = require('@optishade/pe-inspect');
const { findSteamGames } = require('./stores/steam.cjs');
const { findXboxGames } = require('./stores/xbox.cjs');
const { findEpicGames } = require('./stores/epic.cjs');
const { findGogGames } = require('./stores/gog.cjs');
const { findLaminarGames } = require('./stores/laminar.cjs');
const { resolveExecutable, findKnownGame, rankCandidates, collectExecutables } = require('./exe-resolver.cjs');
const { t } = require('@optishade/i18n');

const DEFAULT_STORES = Object.freeze({ steam: findSteamGames, xbox: findXboxGames, epic: findEpicGames, gog: findGogGames, laminar: findLaminarGames });

// What a game's files showed last time is used again while they are unchanged: the install folder, the EXE and its
// folder, and the loader DLLs beside it. A library of a thousand games on hard drives was read in full at every start
// before. The stamp changes with this package's and the EXE reader's code, so a newer OptiShade looks again.
const CODE_STAMP = (() => {
  const hash = crypto.createHash('sha256');
  for (const dir of [__dirname, path.dirname(require.resolve('@optishade/pe-inspect'))]) {
    for (const name of fsSync.readdirSync(dir).filter((item) => item.endsWith('.cjs')).sort()) hash.update(name).update(fsSync.readFileSync(path.join(dir, name)));
  }
  return hash.digest('hex').slice(0, 16);
})();

async function stamp(file) {
  try {
    const stat = await fs.stat(file);
    return `${stat.size}:${Math.round(stat.mtimeMs)}`;
  } catch {
    return null;
  }
}

function gameIdFor(exePath, installDir) {
  return crypto.createHash('sha256').update(String(exePath || installDir).toLowerCase()).digest('hex').slice(0, 16);
}

const exists = (file) => fs.access(file).then(() => true, () => false);

function emptyUserData() {
  return { version: 1, manual: [], exeOverrides: {}, apiOverrides: {}, hidden: [] };
}

const CHOOSABLE_APIS = ['dx12', 'dx11', 'vulkan', 'dx10', 'dx9', 'opengl'];

function chooseApi(inspection, known, chosen = null) {
  // What the user said the game uses, after being asked.
  if (chosen) return { ...(inspection?.api || { candidates: [chosen], confidence: 'medium' }), primary: chosen, label: API_LABEL[chosen], source: 'user' };
  if (!inspection) return known ? { primary: known.api, label: API_LABEL[known.api], candidates: [known.api], confidence: 'medium', source: 'known' } : null;
  const fromImports = inspection.api;
  // Our per-game data wins when the imports can't decide on their own. It also wins for a game known to
  // render with Vulkan: Vulkan is loaded at run time, so imports of other APIs don't show what is drawn with.
  if (known?.api && (fromImports.confidence !== 'high' || (known.api === 'vulkan' && !fromImports.candidates.includes('vulkan')))) {
    return { ...fromImports, primary: known.api, label: API_LABEL[known.api], source: 'known' };
  }
  return { ...fromImports, source: 'imports' };
}

// Windows keeps games in its WindowsApps folder locked: nothing, OptiShade included, can add files there. Said at once,
// not after the user has chosen everything.
function refuseProtected(exePath) {
  if (String(exePath).split(/[\\/]/).some((part) => part.toLowerCase() === 'windowsapps')) {
    throw new Error(t("This game is in Windows' locked WindowsApps folder, where no files can be added. In the Xbox app, move it to a folder of your own (Options > Install options), then add it again."));
  }
}

function createGameLibrary({ dataFile, stores = DEFAULT_STORES, inspect = inspectGame, cacheFile = dataFile ? path.join(path.dirname(dataFile), 'game-library-cache.json') : null } = {}) {
  if (!dataFile) throw new Error('createGameLibrary needs a dataFile for user-added games.');
  let lastScan = { scannedAt: null, games: [], hidden: [], storeErrors: {} };
  let cache = null;

  async function loadCache() {
    if (cache) return cache;
    cache = { stamp: CODE_STAMP, games: {} };
    if (!cacheFile) return cache;
    try {
      const parsed = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      if (parsed?.stamp === CODE_STAMP && parsed.games && typeof parsed.games === 'object') cache = parsed;
    } catch { /* none yet, or unreadable: look at every game */ }
    return cache;
  }

  async function saveCache(keep) {
    if (!cacheFile || !cache) return;
    const games = Object.fromEntries(Object.entries(cache.games).filter(([key]) => keep.has(key)));
    cache = { stamp: CODE_STAMP, games };
    try {
      await fs.mkdir(path.dirname(cacheFile), { recursive: true });
      const temp = `${cacheFile}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify(cache), 'utf8');
      await fs.rename(temp, cacheFile);
    } catch { /* the next start looks again */ }
  }

  // Everything the cached result depends on, read with a handful of file stats.
  async function fingerprint(entry, userExe, exePath, slots) {
    const exeDir = exePath ? path.dirname(exePath) : null;
    return JSON.stringify([
      entry.store, entry.name, userExe || null, entry.exeHints || [],
      await stamp(entry.installDir),
      exePath, exePath ? await stamp(exePath) : null, exeDir ? await stamp(exeDir) : null,
      await Promise.all((slots || []).map(async (slot) => [slot.file, exeDir ? await stamp(path.join(exeDir, slot.file)) : null])),
    ]);
  }

  async function loadUserData() {
    try {
      const parsed = JSON.parse(await fs.readFile(dataFile, 'utf8'));
      return { ...emptyUserData(), ...parsed };
    } catch {
      return emptyUserData();
    }
  }

  async function saveUserData(data) {
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
    const temp = `${dataFile}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(temp, dataFile);
  }

  // What OptiShade's own list says a game offers, added to what its files show. features.known names the added ones.
  function withKnownFeatures(features, known) {
    const added = (known?.has || []).filter((name) => features && !features[name]);
    return added.length ? { ...features, ...Object.fromEntries(added.map((name) => [name, true])), known: added } : features;
  }

  async function describe(entry, userData, { fresh = false, seenKeys = null } = {}) {
    // An EXE the user chose that is no longer there (the game was moved or reinstalled elsewhere) is not used.
    const chosenExe = userData.exeOverrides[gameIdFor(null, entry.installDir)];
    const override = chosenExe && (await exists(chosenExe)) ? chosenExe : null;
    // An EXE the user chose (override or hand-added game) is always used as-is.
    const userExe = override || (entry.store === 'manual' ? entry.exeHints[0] : null);
    const cacheKey = `${entry.store}|${String(entry.installDir).toLowerCase()}`;
    const kept = fresh ? null : cache?.games[cacheKey];
    const reused = kept && kept.print === (await fingerprint(entry, userExe, kept.resolved.exePath, kept.inspection?.loaders?.slots));
    let resolved;
    let inspection = null;
    let inspectError = null;
    if (reused) {
      resolved = { ...kept.resolved, known: findKnownGame(entry) };
      inspection = kept.inspection;
    } else {
      resolved = userExe
        ? { exePath: userExe, confirmed: true, candidates: [userExe], source: 'user', known: findKnownGame(entry) }
        : await resolveExecutable(entry);
      if (resolved.exePath) {
        try {
          inspection = await inspect(resolved.exePath, { installDir: entry.installDir });
        } catch (error) {
          inspectError = error.message;
        }
      }
      // A game that couldn't be read is looked at again next time.
      if (cache && !inspectError) {
        const { known: _known, ...plain } = resolved;
        cache.games[cacheKey] = { print: await fingerprint(entry, userExe, resolved.exePath, inspection?.loaders?.slots), resolved: plain, inspection };
      }
    }
    seenKeys?.add(cacheKey);
    const known = resolved.known;
    const installKey = gameIdFor(null, entry.installDir);
    const chosen = CHOOSABLE_APIS.includes(userData.apiOverrides[installKey]?.api) ? userData.apiOverrides[installKey] : null;
    const detected = chooseApi(inspection, known);
    return {
      id: gameIdFor(resolved.exePath, entry.installDir),
      installKey,
      name: known?.name || entry.name,
      store: entry.store,
      storeId: entry.storeId,
      installDir: entry.installDir,
      exePath: resolved.exePath,
      exeSource: resolved.source,
      exeConfirmed: resolved.confirmed,
      exeCandidates: resolved.candidates,
      knownGameId: known?.id || null,
      support: known?.support || 'general',
      bitness: inspection?.bitness ?? known?.bitness ?? chosen?.bitness ?? null,
      api: chooseApi(inspection, known, chosen?.api || null),
      apiDetected: detected?.primary || null,
      loaders: inspection?.loaders || { slots: [], companions: [] },
      features: withKnownFeatures(inspection?.features || (resolved.exePath ? { unread: true } : null), known),
      antiCheatKnown: knownAntiCheat({ store: entry.store, storeId: entry.storeId, exePath: resolved.exePath }),
      effects: inspection?.effects || { legacy: null, foreign: null },
      exeProtected: Boolean(inspection?.exeProtected),
      inspectError,
    };
  }

  /** fresh: every game is looked at again (the Library's "Look for games again"); otherwise unchanged games are reused. */
  async function scan({ fresh = false } = {}) {
    const userData = await loadUserData();
    await loadCache();
    const seenKeys = new Set();
    const storeErrors = {};
    const entries = [];
    for (const [storeName, find] of Object.entries(stores)) {
      try {
        entries.push(...(await find()));
      } catch (error) {
        storeErrors[storeName] = error.message;
      }
    }
    for (const manual of userData.manual) {
      // A game added by hand whose EXE is gone (moved to another drive, uninstalled) isn't listed at its old place;
      // it is kept in the list, so it comes back if the drive does. Adding it again from its new place is a new game.
      if (!(await exists(manual.exePath))) continue;
      entries.push({ store: 'manual', storeId: manual.exePath, name: manual.name, installDir: path.dirname(manual.exePath), exeHints: [manual.exePath] });
    }

    const seen = new Set();
    const games = [];
    const hidden = []; // what the user hid and is still on this PC: enough to show it again
    for (const entry of entries) {
      const game = await describe(entry, userData, { fresh, seenKeys });
      const key = String(game.exePath || game.installDir).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (userData.hidden.includes(game.id)) hidden.push({ id: game.id, name: game.name, store: game.store });
      else games.push(game);
    }
    // Primary-supported games first, then alphabetical.
    games.sort((a, b) => (b.support === 'primary') - (a.support === 'primary') || a.name.localeCompare(b.name));
    hidden.sort((a, b) => a.name.localeCompare(b.name));
    lastScan = { scannedAt: new Date().toISOString(), games, hidden, storeErrors };
    // Games no store lists any more are forgotten; a store that failed this time keeps its games' results.
    for (const key of Object.keys(cache.games)) if (Object.prototype.hasOwnProperty.call(storeErrors, key.split('|')[0])) seenKeys.add(key);
    await saveCache(seenKeys);
    return lastScan;
  }

  async function addManualGame(exePath, name) {
    if (!/\.exe$/i.test(exePath)) throw new Error(t("Choose the game's .exe file."));
    refuseProtected(exePath);
    await inspect(exePath); // fails early if it isn't a readable Windows program
    const userData = await loadUserData();
    if (!userData.manual.some((item) => item.exePath.toLowerCase() === exePath.toLowerCase())) {
      userData.manual.push({ exePath, name: name || path.basename(exePath, path.extname(exePath)) });
    }
    // Adding a game that was hidden shows it again.
    userData.hidden = userData.hidden.filter((id) => id !== gameIdFor(exePath));
    await saveUserData(userData);
    return scan();
  }

  async function setExecutable(installKey, exePath) {
    const game = lastScan.games.find((item) => item.installKey === installKey);
    if (!game) throw new Error(t("OptiShade can't find that game any more. Refresh the library and try again."));
    const relative = path.relative(game.installDir, exePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(t("Pick an .exe inside the game's own folder."));
    refuseProtected(exePath);
    await inspect(exePath);
    const userData = await loadUserData();
    userData.exeOverrides[installKey] = exePath;
    await saveUserData(userData);
    return scan();
  }

  /** The graphics API the user says a game uses (null: back to what was found). */
  async function setApi(installKey, api, bitness = null) {
    const game = lastScan.games.find((item) => item.installKey === installKey);
    if (!game) throw new Error(t("OptiShade can't find that game any more. Refresh the library and try again."));
    if (api !== null && !CHOOSABLE_APIS.includes(api)) throw new Error(t("That option can't be chosen. Pick DirectX, Vulkan or OpenGL."));
    const userData = await loadUserData();
    if (api === null) delete userData.apiOverrides[installKey];
    else userData.apiOverrides[installKey] = { api, ...(bitness === 32 || bitness === 64 ? { bitness } : {}) };
    await saveUserData(userData);
    return scan();
  }

  /**
   * The EXEs the user can choose from for one game, best first, with reasons and
   * at most one recommended. Includes the one in use now (marked current).
   */
  async function exeOptions(installKey) {
    const game = lastScan.games.find((item) => item.installKey === installKey);
    if (!game) throw new Error(t("OptiShade can't find that game any more. Refresh the library and try again."));
    const found = (await collectExecutables(game.installDir)).slice(0, 16);
    const paths = [...(game.exeCandidates || []), ...found, ...(game.exePath ? [game.exePath] : [])];
    const ranked = await rankCandidates({ installDir: game.installDir, name: game.name }, paths);
    const current = (game.exePath || '').toLowerCase();
    return ranked.slice(0, 12).map((item) => ({ ...item, current: item.path.toLowerCase() === current }));
  }

  async function hideGame(gameId) {
    const userData = await loadUserData();
    if (!userData.hidden.includes(gameId)) userData.hidden.push(gameId);
    // A game added by hand stays in the list of added games, so it can be shown again.
    await saveUserData(userData);
    return scan();
  }

  async function showGame(gameId) {
    const userData = await loadUserData();
    userData.hidden = userData.hidden.filter((id) => id !== gameId);
    await saveUserData(userData);
    return scan();
  }

  return {
    scan,
    addManualGame,
    setExecutable,
    setApi,
    exeOptions,
    hideGame,
    showGame,
    getLastScan: () => lastScan,
    getGame: (gameId) => lastScan.games.find((item) => item.id === gameId) || null,
  };
}

module.exports = { createGameLibrary, gameIdFor };
