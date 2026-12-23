'use strict';

const { atmosphereSettings, atmosphereValues } = require('./atmosphere.cjs');

// Turns a Fusion plan into the exact files OptiShade will write into one
// game. Paths are relative to the folder that holds the game EXE.
//
// Layout:
//   <loader>.dll                          the only file beside the game EXE
//   OptiShade\OptiShadeEffects64.dll      effects runtime (full installs)
//   OptiShade\Fusion.ini                  upscaling runtime settings
//   OptiShade\OptiShadeEffects.ini        effects runtime settings
//   OptiShade\OptiShade.ini               in-game menu settings from the installer
//   OptiShade\OptiShadePrefs.ini          the user's own menu choices (kept on update)
//   OptiShade\Shaders, Textures           effect packs (Image Effects)
//   OptiShade\Plugins\OptiShadeView.asi   the headset view (only when chosen)
//   Resources\plugins\OptiShadeXPlane    X-Plane 12's camera plugin (only when chosen there)
//   OptiShade\Looks\MyLook.ini            the user's own look, empty and active at first (kind 'look')
//   OptiShade\Looks\<included looks>      looks included with OptiShade, removable per game (kind 'look')
//   OptiShade\Plugins\OptiMFG.asi         frame generation runtime (OptiMFG)
//   <OptiMFG settings file>               OptiMFG settings (name from its component manifest)
//
// File kinds:
//   runtime — OptiShade binary, verified by hash; removed only if unchanged
//   config  — settings OptiShade created. Managed ones are rewritten on
//             update; the rest belong to the runtimes once written

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { librarySearchPaths } = require('./effects-library.cjs');
const { dlssgCompatFiles, dlssgCompatSettings } = require('./dlssg-compat.cjs');
const NVIDIA = require('../../../components/nvidia-runtime/component.json');

const OPTISHADE_DIR = 'OptiShade';
// The frame generation runtime's own settings and status file names.
const { integration: OPTIMFG_FILES } = require('../../../components/framegen-runtime/component.json');
// Ctrl+Shift+P takes a snapshot in a new install; the user's own choice in an earlier one is kept.
const SNAPSHOT_KEY = '80,1,1,0';
const INSERT = { vk: 45, ctrl: false, shift: false, alt: false };
// The look that is active after install: an empty look for the user to build.
const STARTING_LOOK = 'MyLook';
const { includedLooks } = require('./included-looks.cjs');
const { listUpdate } = require('./ini-settings.cjs');
const { t } = require('@optishade/i18n');

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function runtimeFile(relativePath, sourcePath, role) {
  if (!fs.existsSync(sourcePath)) throw new Error(`Runtime file not built yet: ${path.basename(sourcePath)}. Run scripts/build-runtimes.cjs.`);
  const bytes = fs.readFileSync(sourcePath);
  return { path: relativePath, kind: 'runtime', role, source: sourcePath, size: bytes.length, sha256: sha256(bytes) };
}

// A file downloaded during the install itself (NVIDIA's files): listed by its pinned
// size and hash, and checked again when the install stages it.
function pinnedFile(relativePath, sourcePath, { bytes, sha256: hash }, role) {
  return { path: relativePath, kind: 'runtime', role, source: sourcePath, size: bytes, sha256: hash };
}

// managed: OptiShade rewrites it on every install/update (its own settings).
// Otherwise the runtimes own later changes and an update keeps the file.
// utf16: Windows INI functions keep non-English text (like look paths) only in
// UTF-16 files, so files the menu writes to are created that way.
// settings: keys OptiShade keeps up to date in a file the user otherwise owns (see ini-settings.cjs).
function configFile(relativePath, text, role, { managed = false, utf16 = false, settings = null } = {}) {
  const crlf = text.replace(/\n/g, '\r\n');
  const bytes = utf16 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(crlf, 'utf16le')]) : Buffer.from(crlf, 'utf8');
  return { path: relativePath, kind: 'config', role, managed, content: bytes, size: bytes.length, sha256: sha256(bytes), ...(settings ? { settings } : {}) };
}

// What an existing effects settings file must have: the shared library's search paths, and the
// neural rendering feed's motion estimator only while the feed is installed.
function effectsSettings(library, neuralFeed, { startFile = null, looks = null, atmosphere = null, gameFolderAddons = null, addonsOnly = false } = {}) {
  const feedDefinition = 'DLSS5_MV_PROVIDER=5';
  const own = (file) => `.\\Looks\\${file}`;
  const nameOf = (value) => String(value || '').split(/[\\/]/).pop().toLowerCase();
  return [
    // The active look: the one chosen for this install, in place of the empty starter; and back to the
    // starter when the active one is an included look that is being removed. Otherwise it's the user's.
    { section: 'GENERAL', key: 'PresetPath', update: (current) => {
      const now = nameOf(current);
      if (startFile && (!now || now === `${STARTING_LOOK}.ini`.toLowerCase())) return own(startFile);
      if (looks && includedLooks().some((look) => look.file.toLowerCase() === now) && !looks.some((file) => file.toLowerCase() === now)) return own(`${STARTING_LOOK}.ini`);
      return current;
    } },
    ...(library ? [
      { section: 'GENERAL', key: 'EffectSearchPaths', update: listUpdate({ add: [library.shaders] }) },
      { section: 'GENERAL', key: 'TextureSearchPaths', update: listUpdate({ add: [library.textures] }) },
    ] : []),
    // With the feed, its value replaces any other global one; without it, only OptiShade's own value goes.
    { section: 'GENERAL', key: 'PreprocessorDefinitions', update: listUpdate(neuralFeed
      ? { add: [feedDefinition], drop: (item) => /^DLSS5_MV_PROVIDER\s*=/i.test(item) && item !== feedDefinition }
      : { drop: (item) => item === feedDefinition }) },
    // AtmosphereMod's own section, so it reaches a game whose settings file was there before the mod: without it the
    // add-on looks for its shaders beside itself, finds none and does nothing. OptiShade's values, set each update.
    ...(atmosphere ? atmosphereValues(atmosphere).reverse().map(([key, value]) => ({ section: 'ATMOSPHEREMOD', key, update: () => value })) : []),
    // Add-ons the user installed beside the game EXE that the effects runtime loads from there (the tone mapper).
    ...(gameFolderAddons?.length ? [{ section: 'ADDON', key: 'GameFolderAddons', update: listUpdate({ add: gameFolderAddons }) }] : []),
    // Add-ons only: Image Effects is out of this game, so no effect is looked for or compiled; add-ons still run.
    { section: 'OPTISHADE', key: 'AddonsOnly', update: (current) => (addonsOnly ? '1' : current === null ? null : '0') },
  ];
}

// The effects runtime's sections for add-ons beside the game EXE, and add-ons only.
function gameFolderSection(gameFolderAddons, addonsOnly) {
  const lines = [];
  if (gameFolderAddons?.length) lines.push('', '[ADDON]', `GameFolderAddons=${gameFolderAddons.join(',')}`);
  if (addonsOnly) lines.push('', '[OPTISHADE]', 'AddonsOnly=1');
  return lines.length ? `${lines.join('\n')}\n` : '';
}

function keyValue(key) {
  return `${key.vk},${key.ctrl ? 1 : 0},${key.shift ? 1 : 0},${key.alt ? 1 : 0}`;
}

function fusionConfig({ optimfgRoute, vulkanPresent = false, ownEffects, nvidia = false, upscalers = false, gpuVendor = null, xplane = false, feedStandsBy = false, headset = false, gameFfxApi = false, ownStreamline = false }) {
  const lines = [
    '; OptiShade Fusion Engine settings. Managed by OptiShade.',
    '[Plugins]',
    // With the user's own effects mod kept, Fusion Engine must not load a second one.
    `LoadReShade=${ownEffects ? 'true' : 'false'}`,
    `LoadAsiPlugins=${optimfgRoute || headset ? 'true' : 'false'}`,
    `Path=${OPTISHADE_DIR}\\Plugins`,
    '',
    // Fusion Engine draws OptiShade's menu (OptiShadeMenu.dll), opened with
    // OptiShade's own key, so its own shortcut is unbound. Its FPS overlay keys
    // (Page Up / Page Down) are unbound too so games keep them.
    '[Menu]',
    'ShortcutKey=-1',
    'FpsShortcutKey=-1',
    'FpsCycleShortcutKey=-1',
    // No start-up banner or pop-up notices from Fusion Engine in game.
    'DisableSplash=true',
    '',
    // Warnings and errors only, in the OptiShade folder (trace level wrote 300,000+ lines).
    '[Log]',
    'LogToFile=true',
    'LogLevel=3',
    'SingleFile=true',
    `LogFileName=${OPTISHADE_DIR}\\Fusion.log`,
    '',
  ];
  // XeSS frame generation from the upscaler's inputs. Off until the user turns it on in the menu.
  if (optimfgRoute === 'route:xemfg' || optimfgRoute === 'route:xemfg-dx11' || optimfgRoute === 'route:xemfg-feed') lines.push('[FrameGen]', 'FGInput=upscaler', 'FGOutput=XeFG', '');
  // Vulkan games without an upscaler (X-Plane 12): shown through DirectX 12, where neural rendering and
  // frame generation run. Frame generation is off until turned on.
  if (optimfgRoute === 'route:xemfg-vulkan' || vulkanPresent) lines.push('[FrameGen]', 'VulkanPresent=true', 'FGInput=upscaler', 'FGOutput=XeFG', '');
  // OptiMFG is the one frame generation unlock: Fusion Engine's own stays off.
  if (optimfgRoute === 'route:dlss-mfg' || optimfgRoute === 'route:dlss-mfg-vulkan') lines.push('[DLSSG]', 'AdaMfgUnlock=false', '');
  // A game with NVIDIA's older Streamline (MSFS 2020): its frame generation is made by NVIDIA's newer one in Fusion
  // Engine's streamline folder, from the game's own inputs. On from the start, at 2x as the game had it, while the game
  // has it on; the multiplier is picked in the menu. Only with that folder in the install: without it the game keeps
  // its own.
  if (ownStreamline && /^route:dlssg-own/.test(optimfgRoute || '')) {
    lines.push('[FrameGen]', 'Enabled=true', 'FGInput=dlssg', 'FGOutput=dlssg', '');
    if (optimfgRoute === 'route:dlssg-own-ada') lines.push('[DLSSG]', 'AdaMfgUnlock=true', '');
  }
  // HDR games: the picture's brightness is fitted to the neural model automatically (SDR games aren't affected).
  // A game with an upscaler of its own: the neural feed is there for when it is set to TAA.
  // Neural rendering starts off, as the install says, until the player turns it on (the menu saves that, and "Start
  // with neural rendering on" turns it on at each start). Written out because the neural feed add-on fills in
  // Enabled=true when the key is missing, which turned it on from the second start in games without DLSS.
  // Power: Balanced (75% of the card's own limit) while neural rendering runs, until the player picks another level in
  // the menu or keeps a Best settings result (both are kept on update, like Enabled).
  lines.push('[DlssNr]', 'WhitePointSource=3', 'Enabled=false', 'CoolTarget=75', ...(feedStandsBy ? ['FeedStandsBy=true'] : []), '');
  // X-Plane 12's own depth and camera, ready; its depth and motion in use only once the player turns them on (with frame
  // generation, fast camera moves tore the aircraft's edges). The menu's switch keeps the player's choice.
  if (xplane) lines.push('[XPlane]', 'Depth=true', 'Feed=false', '');
  // No online version check from inside the game: OptiShade checks for updates itself.
  lines.push('[Hotfix]', 'CheckForUpdate=false', '');
  const libraries = [];
  // NVIDIA's own DLSS files in OptiShade\NVIDIA, found before the game's (the game's are left alone).
  if (nvidia) libraries.push(`NvngxFeaturePath=${OPTISHADE_DIR}\\NVIDIA`);
  // Intel's XeSS and AMD's FidelityFX files (upscaling and frame generation) in OptiShade\Upscalers.
  if (upscalers) {
    const folder = `${OPTISHADE_DIR}\\Upscalers`;
    // A game with its own FidelityFX API DLL keeps its frame generation and loader on it: sent to OptiShade's newer
    // ones, the game's own FSR frame generation crashed MSFS 2024 at start (most players who had it on, against
    // hardly any without OptiShade's files). Its upscaling, ray reconstruction and radiance cache still can use them.
    const own = gameFfxApi ? new Set(['FfxDx12Path', 'FfxDx12FGPath']) : new Set();
    for (const key of ['XeSSPath', 'XeFGPath', 'XeLLPath', 'XeSSDx11Path', 'FfxDx12Path', 'FfxDx12SRPath', 'FfxDx12FGPath', 'FfxDx12RRPath', 'FfxDx12RCPath', 'FfxVkPath']) if (!own.has(key)) libraries.push(`${key}=${folder}`);
  }
  if (libraries.length) lines.push('[Libraries]', ...libraries, '');
  // See fusionSettings: a new install has no upscaler saved by mistake.
  lines.push('[OptiShade]', 'UpscalerChecked=1', '');
  // FSR 4 needs the newer DirectX 12 Agility SDK (OptiShade\\D3D12); only AMD's newest cards run it.
  if (upscalers && gpuVendor === 'amd') lines.push('[FSR]', 'FsrAgilitySDKUpgrade=true', '');
  return lines.join('\n');
}

// Keys OptiShade sets in some installs only: in the others they go back to Fusion Engine's default.
const FUSION_OPTIONAL = [
  ['FrameGen', 'VulkanPresent'], ['FrameGen', 'Enabled'], ['FrameGen', 'FGInput'], ['FrameGen', 'FGOutput'], ['DLSSG', 'AdaMfgUnlock'], ['FSR', 'FsrAgilitySDKUpgrade'], ['DlssNr', 'FeedStandsBy'], ['XPlane', 'Depth'], ['XPlane', 'Feed'], ['XPlane', 'Jitter'], ['XPlane', 'Fsr'],
  ...['NvngxFeaturePath', 'XeSSPath', 'XeFGPath', 'XeLLPath', 'XeSSDx11Path', 'FfxDx12Path', 'FfxDx12SRPath', 'FfxDx12FGPath', 'FfxDx12RRPath', 'FfxDx12RCPath', 'FfxVkPath'].map((key) => ['Libraries', key]),
];
// The user's once they have changed it in the menu.
const FUSION_USERS = new Set(['DlssNr.WhitePointSource', 'DlssNr.Enabled', 'FrameGen.Enabled', 'XPlane.Feed', 'DlssNr.CoolTarget']);

// An update keeps what the user set in the menu (neural rendering's look and strength, the upscaler, frame generation)
// and brings only OptiShade's own keys up to date.
function fusionSettings(text) {
  const wanted = new Map();
  let section = '';
  for (const line of text.split('\n')) {
    const header = /^\[(.+)\]$/.exec(line.trim());
    if (header) { section = header[1]; continue; }
    const pair = /^([^=;]+)=(.*)$/.exec(line);
    if (pair && section) wanted.set(`${section}.${pair[1].trim()}`, pair[2].trim());
  }
  const set = [...wanted].map(([name, value]) => {
    const [own, key] = name.split('.');
    const users = FUSION_USERS.has(name);
    return { section: own, key, update: (current) => (users && current !== null && current !== '' && current !== 'auto' ? current : value) };
  });
  const reset = FUSION_OPTIONAL.filter(([own, key]) => !wanted.has(`${own}.${key}`) && !(own === 'XPlane' && (key === 'Feed' || key === 'Jitter' || key === 'Fsr') && wanted.has('XPlane.Depth')))
    .map(([own, key]) => ({ section: own, key, update: (current) => (current === null ? null : 'auto') }));
  // Before 1.0.155 Fusion Engine saved the upscaler it had fallen back to (XeSS, when the game's DLSS failed), and DLSS was
  // never tried again. OptiShade offers no other upscaler on an NVIDIA card with DLSS, so a saved one goes back to
  // automatic, once: one written there by hand afterwards is kept. (AMD and Intel cards have their own setting.)
  const withDlss = wanted.has('Libraries.NvngxFeaturePath');
  let checked = true;
  const savedByMistake = [
    { section: 'OptiShade', key: 'UpscalerChecked', update: (current) => { checked = current !== null; return '1'; } },
    ...['Dx12Upscaler', 'Dx11Upscaler', 'VulkanUpscaler'].map((key) => ({ section: 'Upscalers', key, update: (current) => (withDlss && !checked && current !== null && !/^(auto|dlss)/i.test(current) ? 'auto' : current) })),
  ];
  return [...savedByMistake, ...set, ...reset];
}

// library: the shared effects library's search paths (see effects-library.cjs). The
// game's own Shaders and Textures folders stay first, for effects added to one game.
function effectsConfig(menuKey, extraSections = '', library = null, neuralFeed = false, startFile = null) {
  return [
    '; OptiShade effects settings. Managed by OptiShade.',
    '[GENERAL]',
    `EffectSearchPaths=.\\Shaders\\**${library ? `,${library.shaders}` : ''}`,
    `TextureSearchPaths=.\\Textures\\**${library ? `,${library.textures}` : ''}`,
    `PresetPath=.\\Looks\\${startFile || `${STARTING_LOOK}.ini`}`,
    // The neural rendering feed (games without DLSS) uses its own motion estimator.
    ...(neuralFeed ? ['PreprocessorDefinitions=DLSS5_MV_PROVIDER=5'] : []),
    'CheckForUpdates=0',
    '',
    '[INPUT]',
    `KeyOverlay=${keyValue(menuKey)}`,
    // OptiShade's snapshot key replaces the runtime's own Print Screen screenshots.
    'KeyScreenshot=0,0,0,0',
    '',
    '[OVERLAY]',
    'TutorialProgress=4',
    // No start-up banner from the runtime: OptiShade's menu shows its own notice.
    'HideSplash=1',
    // OptiShade shows its own snapshot notice.
    'ShowScreenshotMessage=0',
    '',
    // Snapshots: PNG pictures in OptiShade\Snapshots.
    '[SCREENSHOT]',
    'SavePath=.\\Snapshots',
    'FileFormat=1',
    'ClearAlpha=1',
    '',
    // A clean UI font that every Windows PC has, at a readable size.
    '[STYLE]',
    `Font=${path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', 'segoeui.ttf')}`,
    'FontSize=17',
    '',
  ].join('\n') + extraSections;
}

// OptiShade in-game menu settings, read by the OptiShade add-on.
function menuConfig(plan, gameMark = '') {
  return [
    '; OptiShade in-game menu. Managed by OptiShade.',
    '[Menu]',
    `Key=${keyValue(plan.menuKey || INSERT)}`,
    `SharedEffects=${plan.sharedEffects ? 1 : 0}`,
    '',
    '[Install]',
    `Loader=${plan.loader?.file || ''}`,
    `Mode=${plan.mode || ''}`,
    // So the menu doesn't ask for a file that can't be used in this game.
    `Neural=${plan.components?.neural?.state === 'unavailable' ? 0 : 1}`,
    // The PC's dedicated card: the menu shows that maker's options.
    `Card=${plan.gpuVendor || ''}`,
    // Which game this is in the launcher's note for the menu (older files, see the launcher's in-game-info.cjs).
    `Game=${gameMark}`,
    '',
    '[OptiMFG]',
    `ControlFile=${OPTIMFG_FILES.controlFile}`,
    `StatusFile=${OPTIMFG_FILES.statusFile}`,
    '',
  ].join('\n');
}

// MyLook: empty and ready for the user's own effects.
function startingLook() {
  return 'Techniques=\nTechniqueSorting=\n';
}

// Shaders and textures from the pinned effect packs, staged by
// scripts/fetch-effect-packs.cjs into <runtimesDir>/effect-packs/<id>/.
// A pack fetched from its author has only its file list in the package; its
// files come from `fetchedPacksDir` (see fetched-packs.cjs).
function effectPackFiles(runtimesDir, fetchedPacksDir, selected = null) {
  const packsDir = path.join(runtimesDir, 'effect-packs');
  if (!fs.existsSync(packsDir)) throw new Error('Effect packs not staged yet. Run scripts/fetch-effect-packs.cjs.');
  const files = [];
  const seen = new Map();
  for (const id of fs.readdirSync(packsDir).sort()) {
    if (selected && !selected.includes(id)) continue;
    const listFile = path.join(packsDir, id, 'files.json');
    if (!fs.existsSync(listFile)) continue;
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    for (const item of list.files) {
      const target = `${OPTISHADE_DIR}/${item.path}`;
      const key = target.toLowerCase();
      if (seen.has(key)) throw new Error(`Effect packs ${seen.get(key)} and ${id} both contain ${item.path}.`);
      seen.set(key, id);
      let source = path.join(packsDir, id, item.path);
      if (!fs.existsSync(source) && list.fetchFrom && fetchedPacksDir) source = path.join(fetchedPacksDir, id, item.path);
      if (!fs.existsSync(source) && list.fetchFrom) throw new Error(t("The {pack} effects haven't been downloaded yet. Open the install again to download them.", { pack: id }));
      const file = runtimeFile(target, source, `effect-pack:${id}`);
      if (file.sha256 !== item.sha256) throw new Error(`Effect pack file changed since it was staged: ${item.path}`);
      files.push(file);
    }
  }
  return files;
}

function optimfgSettings(route) {
  // "rtxmfg": OptiMFG takes its frame generation choice from this file, which
  // OptiShade's menu writes. ("optiscaler" would hand control to the upscaler's own
  // menu tab and keep Follow game whatever OptiShade asks.)
  // Its own DLSS 5 stage stays off: Fusion Engine provides DLSS 5, never both.
  // On the XeSS routes Fusion Engine owns the switch and the multiplier, so it draws and hooks nothing.
  return `${JSON.stringify({ optiScalerUi: /^route:(xemfg|dlssg-own)/.test(route || '') ? 'optiscaler' : 'rtxmfg', dlss5: false, followGame: true, mode: 'follow', multiplier: 2, dynamicTargetFrameRate: 0, version: 13 }, null, 2)}\n`;
}

// OptiMFG's own menu stays out of the way: its first-launch menu counts as shown and
// its open key is F24 (Backspace by default), so only OptiShade's menu appears.
function optimfgMenuSettings() {
  return ['; OptiMFG menu settings. Managed by OptiShade.', '[Overlay]', 'ToggleKey=135', 'FirstLaunchMenuShown=1', ''].join('\r\n');
}

/**
 * @param {object} plan Fusion plan for the game (status ready or installed)
 * @param {{runtimesDir: string, fetchedPacksDir?: string, framegenPath?: string, components?: {optimfg?: boolean, imageEffects?: boolean, includedLooks?: string[], removedLooks?: string[], glassFix?: boolean}, cockpitAddonPath?: string}} options
 *   atmosphere: add AtmosphereMod by tomwhoca (atmosphere: {addonPath, dataDir, tunables, registerSpace} from atmosphere.cjs)
 *   atmosphereBeside: the settings of an AtmosphereMod its own installer put beside the game EXE
 *   glassFix: add GlassFix by IFreemz (cockpitAddonPath: the copy fetched by ensureCockpitAddon)
 *   effectPacks: ids of the effect packs to install (all when not given)
 *   imageEffects: false leaves Image Effects out of a Fusion Engine install (DLSS 5 only)
 *   includedLooks: ids of the looks included with OptiShade that the user chose to add
 *   framegenPath: OptiMFG as fetched by ensureFramegenRuntime (framegen-runtime.cjs)
 */
function buildFileSet(plan, { gameMark = '', runtimesDir, fetchedPacksDir, framegenPath, cockpitAddonPath, atmosphere = null, atmosphereBeside = null, dlss5Path = null, neural = null, upscalerFiles = null, fetchedRuntimesDir = null, effectsLibraryDir = null, ownAddons = [], nvidiaDir = null, nvidiaOwn = {}, components = {} } = {}) {
  const library = effectsLibraryDir ? librarySearchPaths(effectsLibraryDir) : null;
  if (!plan || !['ready', 'installed'].includes(plan.status) || !plan.loader) {
    throw new Error(plan?.headline || t("This game isn't ready to install yet."));
  }
  const bits = plan.bitness === 32 ? 32 : 64;
  const files = [];
  // Offline only by its own EXE: steam_appid.txt beside it, so Steam doesn't start the game again with its anti-cheat.
  if (plan.antiCheat?.offlineAllowed && plan.antiCheat.steamAppId) files.push(configFile('steam_appid.txt', plan.antiCheat.steamAppId, 'offline-steam-id', { managed: true }));
  // Offline only by swapping the anti-cheat's launcher: a copy of the game's EXE in its place (the original is set aside,
  // see the planner), and the launcher's name for Fusion Engine, which loads nothing when that file isn't this copy.
  const swap = plan.antiCheat?.offlineAllowed ? plan.antiCheat.swap : null;
  // Or the anti-cheat's own files set aside: listed as "absent:" lines, and Fusion Engine loads nothing while one is back.
  if (swap?.launcher) {
    files.push(runtimeFile(swap.launcher, swap.exePath, 'offline-launcher'));
    files.push(configFile(`${OPTISHADE_DIR}/offline-only.txt`, `${swap.launcher}\n`, 'offline-marker', { managed: true }));
  } else if (swap?.aside?.length) {
    files.push(configFile(`${OPTISHADE_DIR}/offline-only.txt`, swap.aside.map((file) => `absent:${file}\n`).join(''), 'offline-marker', { managed: true }));
  }
  const effects64 = path.join(runtimesDir, 'effects-runtime', '64', 'OptiShadeEffects64.dll');
  const effects32 = path.join(runtimesDir, 'effects-runtime', '32', 'OptiShadeEffects32.dll');
  // Image Effects can be left out of Fusion Engine installs (DLSS 5 only). Effects-only
  // installs always have it: the effects runtime is what loads OptiShade there.
  // Not where they arrive later (Vulkan games).
  const withEffects = plan.mode !== 'full' || (components.imageEffects !== false && plan.components?.imageEffects?.state !== 'later');
  // Image Effects out, but an add-on the user installed needs the effects runtime (the tone mapper): it stays, add-ons only.
  const addonsOnly = plan.mode === 'full' && !withEffects && !plan.sharedEffects && Boolean(plan.toneMapper);
  const gameFolderAddons = plan.sharedEffects ? null : plan.gameFolderAddons || null;

  if (plan.mode === 'full') {
    const optimfg = components.optimfg && plan.components.optimfg?.state === 'available';
    const route = optimfg ? plan.components.optimfg.detail : null;
    const vulkanPresent = Boolean(plan.vulkanPresent && components.neuralFeed && plan.components.neuralFeed?.state === 'available' && withEffects && !plan.sharedEffects);
    const xplane = components.xplane === true && plan.components?.xplane?.state === 'available';
    const headset = components.headset === true && plan.components?.headset?.state === 'available';
    files.push({ ...runtimeFile(plan.loader.file, path.join(runtimesDir, 'upscaling-runtime', '64', 'OptiShadeFusion.dll'), 'loader'), ...(plan.loader.adopt ? { adopt: true } : {}) });
    if (!plan.sharedEffects && (withEffects || addonsOnly)) files.push(runtimeFile(`${OPTISHADE_DIR}/OptiShadeEffects64.dll`, effects64, 'effects-runtime'));
    // NVIDIA's Streamline in Fusion Engine's folder (RTX 40 and 50 installs with NVIDIA's files), for the older-Streamline route.
    const ownStreamline = Boolean(components.nvidia && nvidiaDir && plan.components?.nvidia?.detail !== 'without-frame-generation' && components.nvidiaStreamline !== false);
    const fusionText = fusionConfig({ ownStreamline, optimfgRoute: route, vulkanPresent, ownEffects: !plan.sharedEffects && (withEffects || addonsOnly), nvidia: Boolean(components.nvidia && nvidiaDir), upscalers: Boolean(upscalerFiles?.length), gpuVendor: plan.gpuVendor || null, gameFfxApi: Boolean(plan.gameFfxApi), xplane, headset, feedStandsBy: Boolean(components.neuralFeed && withEffects && plan.components.neuralFeed?.state === 'available' && plan.components.neuralFeed.detail === 'stands-by') });
    files.push(configFile(`${OPTISHADE_DIR}/Fusion.ini`, fusionText, 'fusion-settings', { settings: fusionSettings(fusionText) }));
    // The headset view: a Fusion Engine plugin and the file the VR loader finds it by.
    if (headset) {
      files.push(runtimeFile(`${OPTISHADE_DIR}/Plugins/OptiShadeView.asi`, path.join(runtimesDir, 'headset-view', 'OptiShadeView.asi'), 'headset-view'));
      files.push(runtimeFile(`${OPTISHADE_DIR}/Plugins/View/view.json`, path.join(runtimesDir, 'headset-view', 'view.json'), 'headset-view'));
      // Its settings: the look in the headset (Looks=0 leaves it out), and once a VR session, a few seconds of checking that eye pictures can be copied. Eyes=0 leaves it out.
      files.push(configFile(`${OPTISHADE_DIR}/View.ini`, '[Headset]\nLooks=1\nFrames=0\n[Check]\nEyes=1\nSeconds=10\n', 'headset-settings'));
    }
    // X-Plane 12's camera plugin, in X-Plane's own plugin folder.
    if (xplane) files.push(runtimeFile('Resources/plugins/OptiShadeXPlane/64/win.xpl', path.join(runtimesDir, 'xplane', 'win.xpl'), 'xplane-camera'));
    // Intel's XeSS and AMD's FidelityFX files, listed by their pinned hashes (downloaded during the install).
    for (const file of upscalerFiles || []) files.push(pinnedFile(`${OPTISHADE_DIR}/${file.folder || 'Upscalers'}/${file.name}`, file.path, file, 'upscaler-library'));
    // The neural rendering model beside the game EXE: the user's own file, or the one
    // downloaded for this card (listed by its pinned hash, downloaded during the install).
    if (components.dlss5 && dlss5Path) files.push(runtimeFile('nvngx_dlssnr.dll', dlss5Path, 'dlss5-file'));
    else if (components.dlss5 && neural) files.push(pinnedFile('nvngx_dlssnr.dll', neural.path, neural.model, 'dlss5-file'));
    // NVIDIA's DLSS files (OptiShade\NVIDIA) and Streamline (the streamline folder Fusion Engine reads beside itself).
    if (components.nvidia && nvidiaDir) {
      const withFg = plan.components?.nvidia?.detail !== 'without-frame-generation';
      // RTX 20 and 30 with OptiMFG: NVIDIA's newer frame generation file too (not its Streamline). Without it the game
      // was given the driver's own older one, which OptiMFG's RTX 20/30 engine refuses ("generation A"), and the game
      // offered no DLSS Frame Generation (an RTX 3080 Ti, driver 621.47, the driver store's 310.2.1).
      const fgFile = withFg || (optimfg && route === 'route:dlssg-compat');
      // The user's own copy of a DLSS file, when they added one, in place of NVIDIA's pinned one.
      for (const file of NVIDIA.dlss.files.filter((item) => fgFile || item.name !== 'nvngx_dlssg.dll')) {
        const target = `${OPTISHADE_DIR}/NVIDIA/${file.name}`;
        files.push(nvidiaOwn[file.name] ? runtimeFile(target, nvidiaOwn[file.name], 'nvidia-dlss') : pinnedFile(target, path.join(nvidiaDir, file.name), file, 'nvidia-dlss'));
      }
      // RTX 20 and 30 with OptiMFG, unless the game's own NVIDIA frame generation file beside the EXE is as new or newer:
      // NVIDIA's newer one goes there (the game's older one is backed up like any replaced file). Without it the game got
      // the driver's own older one, which OptiMFG's RTX 20/30 engine refuses, so the game offered no DLSS Frame
      // Generation (RTX 3080 Ti, Steam Microsoft Flight Simulator 2024, the driver store's 310.2.1); with it, it did.
      if (optimfg && route === 'route:dlssg-compat' && !plan.gameDlssg) {
        const file = NVIDIA.dlss.files.find((item) => item.name === 'nvngx_dlssg.dll');
        files.push(nvidiaOwn[file.name] ? runtimeFile(file.name, nvidiaOwn[file.name], 'game-dlssg') : pinnedFile(file.name, path.join(nvidiaDir, file.name), file, 'game-dlssg'));
      }
      if (withFg && components.nvidiaStreamline !== false) {
        for (const file of NVIDIA.streamlineFiles.files) files.push(pinnedFile(`streamline/${file.name}`, path.join(nvidiaDir, 'streamline', file.name), file, 'nvidia-streamline'));
      }
    }
    // OptiShade's menu, drawn by Fusion Engine.
    files.push(runtimeFile(`${OPTISHADE_DIR}/OptiShadeMenu.dll`, path.join(runtimesDir, 'ingame-ui', '64', 'OptiShadeMenu.dll'), 'menu'));
    if (optimfg && route === 'route:dlssg-compat') {
      // RTX 20 and 30: the community frame generation package as a Fusion Engine plugin
      // (listed by its pinned hashes, downloaded during the install), with its settings.
      if (!fetchedRuntimesDir) throw new Error(t('OptiMFG for RTX 20 and 30 needs its download folder.'));
      for (const file of dlssgCompatFiles(fetchedRuntimesDir)) files.push(pinnedFile(`${OPTISHADE_DIR}/Plugins/${file.install}`, file.path, file, 'dlssg-compat'));
      files.push(configFile(`${OPTISHADE_DIR}/Plugins/dlssg_sm86.ini`, dlssgCompatSettings(3), 'dlssg-compat-settings'));
    } else if (optimfg && /^route:dlssg-own/.test(route)) {
      // Fusion Engine makes the frames: OptiMFG's settings file only, so the menu shows the frame generation card.
      if (ownStreamline) files.push(configFile(OPTIMFG_FILES.controlFile, optimfgSettings(route), 'optimfg-settings'));
    } else if (optimfg) {
      files.push(runtimeFile(`${OPTISHADE_DIR}/Plugins/OptiMFG.asi`, framegenPath || path.join(runtimesDir, 'framegen-runtime', '64', 'OptiMFG.asi'), 'optimfg'));
      files.push(configFile(OPTIMFG_FILES.controlFile, optimfgSettings(route), 'optimfg-settings'));
      files.push(configFile(OPTIMFG_FILES.menuFile, optimfgMenuSettings(), 'optimfg-menu-settings'));
    }
  } else {
    files.push({ ...runtimeFile(plan.loader.file, bits === 32 ? effects32 : effects64, 'loader'), ...(plan.loader.adopt ? { adopt: true } : {}) });
  }
  // Games without DLSS: OptiShade's neural rendering feed (an effects add-on and its effect).
  const neuralFeed = plan.mode === 'full' && !plan.sharedEffects && withEffects && Boolean(components.neuralFeed) && plan.components?.neuralFeed?.state === 'available';
  if (neuralFeed) {
    files.push(runtimeFile(`${OPTISHADE_DIR}/OptiShadeNeuralFeed.addon64`, path.join(runtimesDir, 'nr-feeder', 'OptiShadeNeuralFeed.addon64'), 'neural-feed'));
    files.push(runtimeFile(`${OPTISHADE_DIR}/Shaders/OptiShade/DLSS5_Feed.fx`, path.join(runtimesDir, 'nr-feeder', 'DLSS5_Feed.fx'), 'neural-feed'));
  }
  // Looks in HDR10: OptiShade's own effect, run around the look by the menu (empty on SDR pictures).
  if (!plan.sharedEffects && withEffects && fs.existsSync(path.join(runtimesDir, 'ingame-ui', 'OptiShade_HDR10.fx'))) {
    files.push(runtimeFile(`${OPTISHADE_DIR}/Shaders/OptiShade/OptiShade_HDR10.fx`, path.join(runtimesDir, 'ingame-ui', 'OptiShade_HDR10.fx'), 'hdr10-steps'));
  }
  if (!plan.sharedEffects && withEffects) {
    // AtmosphereMod by tomwhoca (MSFS 2024): its add-on beside OptiShade's, and the settings it reads.
    const withAtmosphere = Boolean(components.atmosphere && plan.components?.atmosphere?.state === 'available');
    if (withAtmosphere && !atmosphere?.addonPath) throw new Error(t("AtmosphereMod was chosen but isn't set up yet."));
    // One its own installer put beside the game EXE reads its settings from here too.
    const atmosphereKeys = withAtmosphere ? atmosphere : atmosphereBeside;
    const wantedLooks = includedLooks().filter((entry) => (components.includedLooks || []).includes(entry.id) && !(components.removedLooks || []).includes(entry.id));
    // activeFile: the look that was on before Image Effects was taken out, when it goes back in.
    const startFile = wantedLooks.find((entry) => entry.id === components.startLook)?.file || (/^[^\\/:*?"<>|]+[.]ini$/i.test(components.activeFile || '') ? components.activeFile : null);
    files.push(configFile(`${OPTISHADE_DIR}/OptiShadeEffects.ini`, effectsConfig(plan.menuKey || INSERT, `${atmosphereKeys ? `\n${atmosphereSettings(atmosphereKeys)}` : ''}${gameFolderSection(gameFolderAddons, false)}`, library, neuralFeed, startFile), 'effects-settings', { settings: effectsSettings(library, neuralFeed, { startFile, looks: wantedLooks.map((entry) => entry.file), atmosphere: atmosphereKeys, gameFolderAddons }) }));
    if (withAtmosphere) files.push(runtimeFile(`${OPTISHADE_DIR}/AtmosphereMod.addon64`, atmosphere.addonPath, 'atmosphere-mod'));
    // GlassFix by IFreemz (MSFS 2024), the official add-on, beside OptiShade's add-on.
    if (components.glassFix && plan.components?.glassFix?.state === 'available') {
      if (!cockpitAddonPath) throw new Error(t("GlassFix was chosen but isn't downloaded yet."));
      files.push(runtimeFile(`${OPTISHADE_DIR}/glass-cockpit-dlss-fix.addon64`, cockpitAddonPath, 'glass-cockpit-fix'));
    }
    // Add-on files the user added themselves (own-addons.cjs), for this game's bitness.
    for (const addon of ownAddons.filter((item) => item.bitness === (plan.mode === 'full' ? 64 : bits))) files.push(runtimeFile(`${OPTISHADE_DIR}/${addon.file}`, addon.path, 'own-addon'));
    // Image Effects: the effect packs and a starting look.
    {
      // With the shared library the packs are read from there; otherwise copied into the game.
      if (!library) files.push(...effectPackFiles(runtimesDir, fetchedPacksDir, Array.isArray(components.effectPacks) ? components.effectPacks : null));
      const look = configFile(`${OPTISHADE_DIR}/Looks/${STARTING_LOOK}.ini`, startingLook(), 'starting-look');
      files.push({ ...look, kind: 'look' });
      // Looks included with OptiShade: only the ones the user ticked, and never one
      // they removed from this game.
      const chosen = new Set(components.includedLooks || []);
      const removed = new Set(components.removedLooks || []);
      for (const item of includedLooks().filter((entry) => chosen.has(entry.id) && !removed.has(entry.id))) {
        files.push({ path: `${OPTISHADE_DIR}/Looks/${item.file}`, kind: 'look', role: `included-look:${item.id}`, managed: false, content: item.content, size: item.content.length, sha256: sha256(item.content) });
      }
    }
  }

  // Add-ons only (Image Effects out, the tone mapper in): the runtime's settings, with nothing to compile.
  if (addonsOnly) files.push(configFile(`${OPTISHADE_DIR}/OptiShadeEffects.ini`, effectsConfig(plan.menuKey || INSERT, `${atmosphereBeside ? `\n${atmosphereSettings(atmosphereBeside)}` : ''}${gameFolderSection(gameFolderAddons, true)}`), 'effects-settings', { settings: effectsSettings(null, false, { atmosphere: atmosphereBeside, gameFolderAddons, addonsOnly: true }) }));

  // The OptiShade add-on, where the effects runtime looks for add-ons: the OptiShade
  // folder for OptiShade's own effects runtime, or beside the game EXE when the user
  // kept their own effects mod. It links Image Effects to the menu (and is the menu
  // in effects-only installs). Not needed when Image Effects is left out.
  const menuBits = plan.mode === 'full' ? 64 : bits;
  const addonName = `OptiShade.addon${menuBits}`;
  if (withEffects || plan.sharedEffects) files.push(runtimeFile(plan.sharedEffects ? addonName : `${OPTISHADE_DIR}/${addonName}`, path.join(runtimesDir, 'ingame-ui', String(menuBits), addonName), 'menu-addon'));
  files.push(configFile(`${OPTISHADE_DIR}/OptiShade.ini`, menuConfig(plan, gameMark), 'menu-settings', { managed: true }));
  files.push(configFile(`${OPTISHADE_DIR}/OptiShadePrefs.ini`, `; Your OptiShade menu choices: colours, size, keys and look hot-swap.\n[Keys]\nSnapshot=${SNAPSHOT_KEY}\n`, 'menu-preferences', { utf16: true }));
  return files;
}

module.exports = { buildFileSet, OPTISHADE_DIR, fusionConfig, fusionSettings };
