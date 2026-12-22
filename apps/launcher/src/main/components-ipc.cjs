'use strict';

const { isMsfs2024 } = require('@optishade/fusion-planner');

// IPC for the Components and Add-ons pages: what OptiShade is made of
// (from the pinned manifests in components/) and which games have each part
// (from the install receipts, through the planned library). What is downloaded on
// this PC changes here (the component library); games change only through the
// reviewed install flow in install-ipc.cjs.

const fs = require('node:fs');
const path = require('node:path');
const { t } = require('@optishade/i18n');
const { COMPONENTS_DIR, ownAddons, addonUpdates, dlss5File, ownDlssFiles, neuralModel, dlssVersions, createComponentStore, readHeadsetLog, toneMapper: toneMapperMod, addonsElsewhere: elsewhereMod, isGameRunning } = require('@optishade/game-installer');

function readManifest(...parts) {
  try {
    return JSON.parse(fs.readFileSync(path.join(COMPONENTS_DIR, ...parts, 'component.json'), 'utf8'));
  } catch {
    return null;
  }
}

// Marks text written into a table; it is translated where it's sent, with t().
const N_ = (text) => text;

// OptiShade's names and descriptions; upstream names stay in the licence files.
const CORE = [
  { id: 'upscaling-runtime', name: 'Fusion Engine', icon: '◈', what: N_('Upscaling (DLSS, FSR, XeSS), DLSS 5 neural rendering and the OptiShade in-game menu, in DirectX 11, DirectX 12 and Vulkan games.'), source: N_('Built by OptiShade from open-source code') },
  { id: 'effects-runtime', name: N_('Image Effects'), icon: '✧', what: N_('Runs your looks and effect packs. Optional in Fusion Engine games. In other games, it is what loads OptiShade.'), source: N_('Built by OptiShade from open-source code') },
  { id: 'nvidia-runtime', name: N_('Neural rendering'), icon: '◆', what: N_('The DLSS 5 neural rendering model for your card, plus NVIDIA\'s latest DLSS upscaling, ray reconstruction and frame generation files, used instead of the game\'s older ones. RTX cards only.'), source: N_('Downloaded from NVIDIA and checked when a game gets them') },
  { id: 'framegen-runtime', name: 'OptiMFG', icon: '◌', what: N_('Multi Frame Generation, 2x to 6x. Set it up from the Performance page in game.'), source: N_('Downloaded and checked when you add it to a game') },
];

function coreComponents() {
  return CORE.map((entry) => {
    // In the window's language (names that are product names stay as they are).
    const item = { ...entry, name: t(entry.name), what: t(entry.what), source: t(entry.source) };
    const manifest = readManifest(item.id);
    // Parts OptiShade builds carry OptiShade's version; the source pin is shown apart from it.
    const fetched = item.id === 'framegen-runtime';
    // Every part shows OptiShade's version; OptiMFG also names the frame generation core it uses.
    const core = fetched ? manifest?.releases?.[0]?.version : null;
    // NVIDIA's files carry NVIDIA's own versions.
    if (item.id === 'nvidia-runtime') return { ...item, version: `DLSS ${manifest.upstream.tag.replace(/^v/, '')}`, core: `Streamline ${manifest.streamline.tag.replace(/^v/, '')}` };
    return { ...item, version: '1.0', core: core ? t('frame generation core {version}', { version: core }) : null };
  });
}

function effectPacks() {
  const dir = path.join(COMPONENTS_DIR, 'effect-packs');
  let ids = [];
  try { ids = fs.readdirSync(dir); } catch { /* none */ }
  return ids.map((id) => readManifest('effect-packs', id)).filter(Boolean).map((manifest) => ({
    id: manifest.id,
    name: manifest.displayName,
    licence: manifest.upstream?.licence || null,
    fromAuthor: manifest.distribution === 'fetch-from-author',
  }));
}

function addOns() {
  const glass = readManifest('glass-cockpit-fix');
  const atmo = readManifest('atmosphere-mod');
  return [
    { id: 'glassFix', name: 'GlassFix', icon: '▱', by: 'IFreemz', attribution: glass?.attribution || 'Glass Cockpit DLSS Fix by IFreemz', link: glass?.attributionUrl || null, what: t('Sharper, steadier glass cockpit screens with DLSS and FSR in Microsoft Flight Simulator 2024. Needs Image Effects.'), version: glass?.releases?.[0]?.version || null, available: Boolean(glass) },
    { id: 'atmosphere', name: 'AtmosphereMod', icon: '☼', by: 'tomwhoca', attribution: atmo?.attribution || 'AtmosphereMod by tomwhoca', link: atmo?.attributionUrl || null, what: t('Realistic haze, sky and cloud lighting for Microsoft Flight Simulator 2024. OptiShade downloads it, builds its shaders from your copy of the sim and sets up its EFB app. Needs Image Effects.'), version: atmo?.releases?.[0]?.version || null, available: Boolean(atmo) },
  ];
}

function registerComponentsHandlers({ library, installer, updateStateFile, runtimesDir, fetchedRuntimesDir, guarded, requireTrustedRenderer }) {
  // One copy of each component on this PC, for every game.
  const store = createComponentStore({ runtimesDir, fetchedRuntimesDir, updateStateFile, series: () => library.getSystem()?.bestRtxSeries || null });
  const dataDir = fetchedRuntimesDir ? path.join(fetchedRuntimesDir, '..') : null;
  const { ipcMain } = require('electron');
  const change = (channel, task) => ipcMain.handle(channel, async (event, payload) => {
    requireTrustedRenderer(event);
    try {
      const id = String(payload?.id || '').slice(0, 40);
      await guarded(() => task(id, (_step, _state, detail) => { if (detail && !event.sender.isDestroyed()) event.sender.send('components:progress', { id, detail: String(detail).slice(0, 160) }); }));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  change('components:download', (id, onStep) => store.download(id, onStep));
  change('components:remove', (id) => store.remove(id));
  // The FS24 Native Tonemapper's shaders, prepared again for the sim as it is now (after a sim update), as Play does.
  ipcMain.handle('tonemapper:prepare', async (event, payload) => {
    requireTrustedRenderer(event);
    try {
      const game = ((await library.getPlanned())?.games || []).find((item) => item.id === String(payload?.gameId || ''));
      if (!game?.installed || !game.exePath) throw new Error(t('That game isn\'t in the list any more.'));
      if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} first.', { game: game.name }));
      const exeDir = path.dirname(game.exePath);
      if (!(await toneMapperMod.toneMapperState(exeDir))?.byOptiShade) throw new Error(t('OptiShade didn\'t install the FS24 Native Tonemapper in this game.'));
      const result = await guarded(() => toneMapperMod.prepareShaders({ exeDir, onStep: (_step, _state, detail) => { if (detail && !event.sender.isDestroyed()) event.sender.send('components:progress', { id: 'toneMapper', detail: String(detail).slice(0, 160) }); } }));
      return { ok: true, failures: result?.failures || 0 };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  ipcMain.handle('components:list', async (event) => {
    requireTrustedRenderer(event);
    try {
      const planned = await library.getPlanned();
      const state = updateStateFile ? await addonUpdates.readUpdateState(updateStateFile) : null;
      const latest = Object.fromEntries((state?.addons || []).filter((item) => item.newer).map((item) => [item.id, item.latest.version]));
      // Each game's add-on versions, from the files in its install receipt.
      const versions = {};
      for (const game of planned?.games || []) {
        if (!game.installed || !installer) continue;
        const receipt = await installer.readReceipt(game.installKey).catch(() => null);
        const shaOf = (role) => receipt?.files.find((file) => file.role === role)?.sha256 || null;
        versions[game.id] = {
          glassFix: await addonUpdates.installedVersion('glassFix', shaOf('glass-cockpit-fix'), { stateFile: updateStateFile, fetchedRuntimesDir }),
          atmosphere: await addonUpdates.installedVersion('atmosphere', shaOf('atmosphere-mod'), { stateFile: updateStateFile, fetchedRuntimesDir }),
        };
      }
      const headsetLogs = {};
      for (const game of planned?.games || []) {
        if (game.installed?.headset && game.exePath) headsetLogs[game.id] = await readHeadsetLog(path.dirname(game.exePath));
      }
      // Microsoft Flight Simulator 2024 installs: whether OptiShade installed the FS24 Native Tonemapper there.
      const toneMappers = {};
      const elsewhere = {};
      const newest = {};
      for (const id of ['glassFix', 'atmosphere', 'toneMapper']) newest[id] = (await addonUpdates.releasesFor(id, updateStateFile || ''))[0].version;
      const toneStale = {};
      for (const game of planned?.games || []) {
        if (game.installed && game.exePath && isMsfs2024(game)) {
          const state = await toneMapperMod.toneMapperState(path.dirname(game.exePath)).catch(() => null);
          toneMappers[game.id] = state ? (state.byOptiShade ? 'optishade' : state.present ? 'own' : 'none') : 'none';
          toneStale[game.id] = Boolean(state?.stale);
          // Add-ons the player installed from elsewhere, and what to do about each (nothing, when it's up to date).
          const receipt = installer ? await installer.readReceipt(game.installKey).catch(() => null) : null;
          const found = await elsewhereMod.addonsElsewhere({ exeDir: path.dirname(game.exePath), receipt, latest: newest }).catch(() => ({}));
          const runtime = game.installed.imageEffects !== false || state?.present === true;
          elsewhere[game.id] = Object.fromEntries(Object.entries(found).map(([id, item]) => [id, elsewhereMod.describeElsewhere(id, item, { runtime, shared: Boolean(game.installed.sharedEffects) })]));
        }
      }
      const games = (planned?.games || []).map((game) => ({
        toneMapper: toneMappers[game.id] || null,
        toneMapperStale: Boolean(toneStale[game.id]),
        elsewhere: elsewhere[game.id] || {},
        versions: versions[game.id] || {},
        id: game.id,
        name: game.name,
        installed: Boolean(game.installed),
        mode: game.plan?.mode || null,
        planStatus: game.plan?.status || null,
        imageEffects: game.installed ? game.installed.imageEffects !== false && !game.installed.sharedEffects : false,
        optimfg: Boolean(game.installed?.optimfg),
        nvidia: Boolean(game.installed?.nvidia),
        dlss5: Boolean(game.installed?.dlss5),
        upscalers: Boolean(game.installed?.upscalers),
        xplane: Boolean(game.installed?.xplane),
        headset: Boolean(game.installed?.headset),
        headsetLog: headsetLogs[game.id] || null,
        glassFix: Boolean(game.installed?.glassFix),
        atmosphere: Boolean(game.installed?.atmosphere),
        ownAddons: game.installed?.ownAddons || [],
        sharedEffects: Boolean(game.installed?.sharedEffects),
        bitness: game.plan?.bitness === 32 ? 32 : 64,
        offers: {
          optimfg: game.plan?.components?.optimfg || null,
          nvidia: game.plan?.components?.nvidia || null,
          neural: game.plan?.components?.neural || null,
          glassFix: game.plan?.components?.glassFix || null,
          xplane: game.plan?.components?.xplane || null,
          headset: game.plan?.components?.headset || null,
          atmosphere: game.plan?.components?.atmosphere || null,
          imageEffects: game.plan?.components?.imageEffects || null,
        },
      }));
      const addons = addOns().map((addon) => ({ ...addon, latest: latest[addon.id] || addon.version }));
      // Updates ready: a newer release than a game has.
      const updates = addons.filter((addon) => latest[addon.id]).map((addon) => ({
        id: addon.id,
        name: addon.name,
        version: latest[addon.id],
        games: games.filter((game) => game[addon.id] && addonUpdates.compareVersions(latest[addon.id], game.versions[addon.id] || '0') > 0).map((game) => game.name),
      })).filter((item) => item.games.length);
      const yours = dataDir ? (await ownAddons.listOwnAddons(path.join(dataDir, 'Add-ons'))).map(({ path: _path, ...item }) => item) : [];
      const dlss5 = dataDir ? await dlss5File.readDlss5File(dataDir) : null;
      const own = fetchedRuntimesDir ? await ownDlssFiles.readOwnDlssFiles(fetchedRuntimesDir) : {};
      const nvidiaOwn = ownDlssFiles.OWN_DLSS_KINDS.map((kind) => ({ ...kind, version: own[kind.name]?.version || null, from: own[kind.name]?.from || null, yours: Boolean(own[kind.name]) }));
      return { ok: true, headsetView: fs.existsSync(path.join(runtimesDir, 'headset-view', 'OptiShadeView.asi')), store: await store.list(), core: coreComponents(), packs: effectPacks(), addons, ownAddons: yours, games, updates, checkedAt: state?.checkedAt || null, dlss5: dlss5 ? { version: dlss5.version, from: dlss5.from } : null, nvidiaOwn, dlssVersion: (fetchedRuntimesDir && (await dlssVersions.readChosenDlssVersion(fetchedRuntimesDir))?.version) || null, neuralModels: neuralModel.NEURAL_MODELS.map(({ label, families, version, experimental }) => ({ label, families, version, experimental })), toneMapper: { version: Object.fromEntries((state?.addons || []).filter((item) => item.newer).map((item) => [item.id, item.latest.version])).toneMapper || require('../../../../components/fs24-tonemapper/component.json').releases[0].version } };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

module.exports = { registerComponentsHandlers, coreComponents, effectPacks, addOns };
