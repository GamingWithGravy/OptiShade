'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Install choices the renderer may send; anything else is dropped here.
function pickInstallOptions(options) {
  const out = {};
  if (typeof options.optimfg === 'boolean') out.optimfg = options.optimfg;
  if (typeof options.glassFix === 'boolean') out.glassFix = options.glassFix;
  if (typeof options.dlss5 === 'boolean') out.dlss5 = options.dlss5;
  if (typeof options.nvidia === 'boolean') out.nvidia = options.nvidia;
  if (typeof options.atmosphere === 'boolean') out.atmosphere = options.atmosphere;
  if (typeof options.toneMapper === 'boolean') out.toneMapper = options.toneMapper;
  if (typeof options.dlssBack === 'boolean') out.dlssBack = options.dlssBack;
  if (typeof options.upscalers === 'boolean') out.upscalers = options.upscalers;
  if (typeof options.xplane === 'boolean') out.xplane = options.xplane;
  if (options.setAside === true) out.setAside = true;
  if (options.loadBeside === true) out.loadBeside = true;
  if (typeof options.startLook === 'string') out.startLook = options.startLook.slice(0, 64);
  if (typeof options.oldLooks === 'boolean') out.oldLooks = options.oldLooks;
  if (options.offlineOnly === true) out.offlineOnly = true;
  if (typeof options.imageEffects === 'boolean') out.imageEffects = options.imageEffects;
  if (typeof options.effectsChoice === 'string') out.effectsChoice = options.effectsChoice;
  if (Array.isArray(options.effectPacks)) out.effectPacks = options.effectPacks.filter((id) => typeof id === 'string').slice(0, 64);
  if (Array.isArray(options.ownAddons)) out.ownAddons = options.ownAddons.filter((name) => typeof name === 'string').map((name) => name.slice(0, 100)).slice(0, 64);
  if (Array.isArray(options.includedLooks)) out.includedLooks = options.includedLooks.filter((id) => typeof id === 'string').slice(0, 32);
  return out;
}

contextBridge.exposeInMainWorld('optishadeBridge', Object.freeze({
  getEnvironment: () => ipcRenderer.invoke('launcher:get-environment'),
  openSupportPage: () => ipcRenderer.invoke('launcher:open-support'),
  openDiscord: () => ipcRenderer.invoke('launcher:open-discord'),
  openToneMapperLicence: () => ipcRenderer.invoke('launcher:open-tonemapper-licence'),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  scanLibrary: (options) => ipcRenderer.invoke('library:scan', { fresh: options?.fresh === true }),
  addGame: () => ipcRenderer.invoke('library:add-game'),
  chooseGameExecutable: (installKey) => ipcRenderer.invoke('library:choose-exe', { installKey }),
  getExeOptions: (installKey) => ipcRenderer.invoke('library:exe-options', { installKey }),
  setGameExecutable: (installKey, index) => ipcRenderer.invoke('library:set-exe', { installKey, index: Number(index) }),
  setGameApi: (installKey, api, bitness) => ipcRenderer.invoke('library:set-api', { installKey, api: api === null ? null : String(api), bitness: Number(bitness) || null }),
  getArt: (gameId, hero) => ipcRenderer.invoke('library:art', { gameId, hero: hero === true }),
  playGame: (gameId, anyway, without, checked) => ipcRenderer.invoke('library:play', { gameId, anyway: anyway === true, without: without === true, checked: checked === true }),
  checkPlay: (gameId) => ipcRenderer.invoke('library:play-check', { gameId }),
  listPacks: () => ipcRenderer.invoke('packs:list'),
  findEffects: (gameId) => ipcRenderer.invoke('effects:find', { gameId }),
  fetchEffects: (gameId) => ipcRenderer.invoke('effects:fetch', { gameId }),
  onEffectFetching: (callback) => { ipcRenderer.on('effects:fetching', (_event, step) => callback(String(step?.file || ''))); },
  addPack: (packId) => ipcRenderer.invoke('packs:add', { packId }),
  removePack: (packId) => ipcRenderer.invoke('packs:remove', { packId }),
  unusedEffects: () => ipcRenderer.invoke('effects:unused'),
  removeUnusedEffects: () => ipcRenderer.invoke('effects:remove-unused'),
  removeLibraryEffect: (pack, file) => ipcRenderer.invoke('effects:remove-library-file', { pack: String(pack || ''), file: String(file || '') }),
  restoreNeededEffects: (gameId) => ipcRenderer.invoke('effects:restore-needed', { gameId: String(gameId || '') }),
  removeAddedEffect: (gameId, file, folder) => ipcRenderer.invoke('effects:remove-added', { gameId: String(gameId || ''), file: String(file || ''), folder: String(folder || '') }),
  hideGame: (gameId) => ipcRenderer.invoke('library:hide', { gameId }),
  showGame: (gameId) => ipcRenderer.invoke('library:show', { gameId: String(gameId || '') }),
  // options: { optimfg, effectsChoice, imageEffects, includedLooks }
  reviewInstall: (gameId, options = {}) => ipcRenderer.invoke('install:review', { ...pickInstallOptions(options), gameId }),
  applyInstall: (gameId, fingerprint, options = {}) => ipcRenderer.invoke('install:apply', { ...pickInstallOptions(options), gameId, fingerprint }),
  verifyInstall: (gameId) => ipcRenderer.invoke('install:verify', { gameId }),
  offlineCheck: (gameId) => ipcRenderer.invoke('install:offline-check', { gameId: String(gameId || '') }),
  repairInstall: (gameId, optimfg) => ipcRenderer.invoke('install:repair', { gameId, optimfg }),
  uninstallGame: (gameId, keepSettings, nvidiaBack) => ipcRenderer.invoke('install:uninstall', { gameId, keepSettings, nvidiaBack: nvidiaBack === true }),
  reviewUninstallAll: () => ipcRenderer.invoke('install:uninstall-all-review'),
  uninstallAll: (keys, keepSettings, nvidiaBack) => ipcRenderer.invoke('install:uninstall-all', { keys: Array.isArray(keys) ? keys.map(String) : [], keepSettings: keepSettings === true, nvidiaBack: nvidiaBack === true }),
  reviewUpdates: (gameIds) => ipcRenderer.invoke('install:review-updates', { gameIds: Array.isArray(gameIds) ? gameIds.map(String) : null }),
  applyUpdates: (games) => ipcRenderer.invoke('install:apply-updates', { games: (Array.isArray(games) ? games : []).map((game) => ({ id: String(game.id), fingerprint: String(game.fingerprint) })) }),
  reviewSwap: (what) => ipcRenderer.invoke('swap:review', { what: String(what) }),
  applySwap: (what, gameIds) => ipcRenderer.invoke('swap:apply', { what: String(what), gameIds: Array.isArray(gameIds) ? gameIds.map(String) : [] }),
  listOwnAddons: () => ipcRenderer.invoke('own-addons:list'),
  addOwnAddons: () => ipcRenderer.invoke('own-addons:add'),
  // Add-on files dropped on the window. A FileList doesn't survive the bridge, so the page passes each File
  // on its own for its path, then sends the paths (checked again in the main process).
  pathForDroppedFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  addOwnAddonPaths: (paths) => ipcRenderer.invoke('own-addons:add-paths', { paths: Array.isArray(paths) ? paths.filter((item) => typeof item === 'string').slice(0, 20) : [] }),
  removeOwnAddon: (file) => ipcRenderer.invoke('own-addons:remove', { file: String(file) }),
  cardList: () => ipcRenderer.invoke('card:list'),
  cardSave: (gameId, choices) => ipcRenderer.invoke('card:save', { gameId: String(gameId), choices: { upscaler: String(choices?.upscaler), spoof: String(choices?.spoof) } }),
  nvidiaList: () => ipcRenderer.invoke('nvidia:list'),
  nvidiaRead: (gameId) => ipcRenderer.invoke('nvidia:read', { gameId }),
  nvidiaSave: (gameId, choices) => ipcRenderer.invoke('nvidia:save', { gameId, choices }),
  nvidiaPowerLimit: (index, watts) => ipcRenderer.invoke('nvidia:power-limit', { index: Number(index), watts: watts === null ? null : Number(watts) }),
  nvidiaRestore: (gameId) => ipcRenderer.invoke('nvidia:restore', { gameId }),
  nvidiaDlssGame: (gameId) => ipcRenderer.invoke('nvidia-dlss:game', { gameId }),
  nvidiaDlssApply: (gameId, picks) => ipcRenderer.invoke('nvidia-dlss:apply', { gameId, picks: picks && typeof picks === 'object' ? Object.fromEntries(Object.entries(picks).map(([name, tag]) => [String(name), String(tag)])) : {} }),
  readSettings: () => ipcRenderer.invoke('settings:read'),
  writeSettings: (change) => ipcRenderer.invoke('settings:write', { checkUpdates: change?.checkUpdates, neuralAtStart: typeof change?.neuralAtStart === 'boolean' ? change.neuralAtStart : undefined, language: typeof change?.language === 'string' ? change.language : undefined, componentsAfterUpdate: typeof change?.componentsAfterUpdate === 'boolean' ? change.componentsAfterUpdate : undefined }),
  reviewOlder: (gameId) => ipcRenderer.invoke('older:review', { gameId }),
  replaceOlder: (gameId) => ipcRenderer.invoke('older:replace', { gameId }),
  findOlderApp: () => ipcRenderer.invoke('older:find-app'),
  removeOlderApp: () => ipcRenderer.invoke('older:remove-app'),
  openUninstaller: () => ipcRenderer.invoke('launcher:uninstall'),
  restartAsAdmin: () => ipcRenderer.invoke('launcher:restart-admin'),
  onBusyClose: (callback) => { ipcRenderer.on('launcher:busy', () => callback()); },
  listIncludedLooks: () => ipcRenderer.invoke('looks:list'),
  listComponents: () => ipcRenderer.invoke('components:list'),
  downloadComponent: (id) => ipcRenderer.invoke('components:download', { id: String(id) }),
  removeComponent: (id) => ipcRenderer.invoke('components:remove', { id: String(id) }),
  onComponentProgress: (callback) => {
    const listener = (_event, step) => callback({ id: String(step?.id || ''), detail: String(step?.detail || '') });
    ipcRenderer.on('components:progress', listener);
    return () => ipcRenderer.removeListener('components:progress', listener);
  },
  dlss5Info: () => ipcRenderer.invoke('dlss5:info'),
  addDlss5File: () => ipcRenderer.invoke('dlss5:add'),
  removeDlss5File: () => ipcRenderer.invoke('dlss5:remove'),
  galleryGames: () => ipcRenderer.invoke('gallery:games'),
  galleryList: (gameId) => ipcRenderer.invoke('gallery:list', { gameId }),
  galleryView: (gameId, name) => ipcRenderer.invoke('gallery:view', { gameId, name }),
  galleryOpen: (gameId, name) => ipcRenderer.invoke('gallery:open', { gameId, name }),
  galleryCopy: (gameId, name) => ipcRenderer.invoke('gallery:copy', { gameId, name }),
  galleryShow: (gameId, name) => ipcRenderer.invoke('gallery:show', { gameId, name }),
  galleryRecycle: (gameId, name) => ipcRenderer.invoke('gallery:recycle', { gameId, name }),
  recheckSystem: () => ipcRenderer.invoke('system:recheck'),
  updatesStatus: () => ipcRenderer.invoke('updates:status'),
  updatesFound: () => ipcRenderer.invoke('updates:found'),
  checkUpdatesOnOpen: () => ipcRenderer.invoke('updates:check-on-open'),
  keptMessages: () => ipcRenderer.invoke('message:kept'),
  scanCleanup: () => ipcRenderer.invoke('cleanup:scan'),
  listPerformance: () => ipcRenderer.invoke('performance:list'),
  runCleanup: (ids) => ipcRenderer.invoke('cleanup:run', { ids: Array.isArray(ids) ? ids.filter((id) => typeof id === 'string').slice(0, 64) : [] }),
  refreshMessages: () => ipcRenderer.invoke('message:refresh'),
  openMessageLink: (id) => ipcRenderer.invoke('message:open-link', { id: typeof id === 'string' ? id : '' }),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadAppUpdate: () => ipcRenderer.invoke('updates:download-app'),
  pickUpdateFile: () => ipcRenderer.invoke('updates:pick-file'),
  applyAppUpdate: () => ipcRenderer.invoke('updates:apply-app'),
  earlierVersions: () => ipcRenderer.invoke('updates:earlier-versions'),
  patchNotes: () => ipcRenderer.invoke('notes:current'),
  hidePatchNotes: (hide) => ipcRenderer.invoke('notes:hide', { hide: hide === true }),
  patchNotesShown: () => ipcRenderer.invoke('notes:shown'),
  prepareToneMapperShaders: (gameId) => ipcRenderer.invoke('tonemapper:prepare', { gameId: String(gameId || '').slice(0, 200) }),
  goBackTo: (version) => ipcRenderer.invoke('updates:go-back', { version: String(version || '').slice(0, 20) }),
  addOwnDlssFiles: () => ipcRenderer.invoke('nvidia-own:add'),
  removeOwnDlssFile: (name) => ipcRenderer.invoke('nvidia-own:remove', { name }),
  listDlssVersions: () => ipcRenderer.invoke('dlss-versions:list'),
  useDlssVersion: (tag) => ipcRenderer.invoke('dlss-versions:use', { tag }),
  readShortcuts: (gameId) => ipcRenderer.invoke('keys:read', { gameId }),
  saveShortcuts: (gameId, keys) => ipcRenderer.invoke('keys:save', { gameId, keys }),
  // Install steps as they happen ({id, state, detail}); returns a function that stops listening.
  onInstallProgress: (callback) => {
    const listener = (_event, step) => callback({ id: String(step?.id || ''), state: String(step?.state || ''), detail: String(step?.detail || '') });
    ipcRenderer.on('install:progress', listener);
    return () => ipcRenderer.removeListener('install:progress', listener);
  },
  getEffectsInventory: (gameId) => ipcRenderer.invoke('effects:inventory', { gameId }),
  openEffectsFolder: (gameId, folder) => ipcRenderer.invoke('effects:open-folder', { gameId, folder }),
  importLooks: (gameId) => ipcRenderer.invoke('effects:import-looks', { gameId }),
  importEffects: (gameId) => ipcRenderer.invoke('effects:import-fx', { gameId }),
  createSupportReport: () => ipcRenderer.invoke('support:create-report'),
  openSupportReports: () => ipcRenderer.invoke('support:open-reports'),
  uploadLogs: () => ipcRenderer.invoke('support:upload-logs'),
  sendLogsDirect: (description, includeDumps) => ipcRenderer.invoke('support:send-direct', { description: String(description || '').slice(0, 12000), includeDumps: includeDumps === true }),
  onPlayStatus: (callback) => { ipcRenderer.on('library:play-status', (_event, status) => callback({ title: String(status?.title || ''), text: String(status?.text || '') })); },
  onUpdateReady: (callback) => { ipcRenderer.on('updates:ready', (_event, ready) => callback({ version: String(ready?.version || '') })); },
  onUploadProgress: (callback) => { ipcRenderer.on('support:upload-progress', (_event, step) => callback({ sent: Number(step?.sent) || 0, total: Number(step?.total) || 0, stage: String(step?.stage || '') })); },
  openDiscord: () => ipcRenderer.invoke('support:open-discord'),
  sendSuggestion: (text) => ipcRenderer.invoke('support:send-suggestion', { text: String(text || '').slice(0, 2000) }),
  openLookLink: (lookId, linkId) => ipcRenderer.invoke('looks:open-link', { lookId, linkId }),
}));

// The window's language and its strings, asked once before the page draws (see apps/launcher/src/main/language.cjs).
contextBridge.exposeInMainWorld('optishadeI18n', Object.freeze((() => { try { return ipcRenderer.sendSync('i18n:strings') || {}; } catch { return {}; } })()));
