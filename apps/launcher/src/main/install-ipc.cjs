'use strict';

const { isMsfs2024 } = require('@optishade/fusion-planner');

// IPC for installing, repairing and removing OptiShade in a game. The
// renderer sends only a game id and choices; every path comes from the
// library scan and the Fusion plan in this process. An install must use the
// exact review the user saw: the review's fingerprint is checked again just
// before any file is written.

const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { ipcMain, shell, dialog, BrowserWindow } = require('electron');
const winTar = require('@optishade/win-tar');
const { effectFinder, addonUpdates, atmosphere: atmosphereMod, toneMapper: toneMapperMod, addonsElsewhere: elsewhereMod, dlssSwaps: dlssSwapsMod, shortcuts, dlss5File, effectsLibrary, nvidiaRuntime, ownDlssFiles, neuralModel, dlssVersions, upscalerLibraries, dlssgCompat, effectPackList, DEFAULT_EFFECT_PACKS, buildFileSet, ensureCockpitAddon, ensureFramegenRuntime, isGameRunning, includedLooks, looksForGame, installedLookIds, ownAddons, createUpdateCheck, readEffectsInventory, rolesInPlace, fetchedOrInGame, framegenVersionOf, FRAMEGEN_RELEASES, COCKPIT_ADDON_FILE, otherFrameMaker, framesByFusion } = require('@optishade/game-installer');
const { t, tn } = require('@optishade/i18n');

// Marks text written into a table; it is translated where it's sent, with t().
const N_ = (text) => text;

// Links on included looks open only on these hosts, in the user's browser.
const LINK_HOSTS = new Set(['www.youtube.com', 'youtube.com']);

function fingerprint(review) {
  const stable = JSON.stringify({ exeDir: review.exeDir, loader: review.loader, actions: review.actions, conflicts: review.conflicts, effectsChoice: review.effectsChoice, nvidia: review.nvidiaChosen, dlss5: review.dlss5Chosen, effectPacks: review.effectPacks, includedLooks: review.includedLooks, imageEffects: review.imageEffects, glassFix: review.glassFixChosen, upscalers: review.upscalers, setAside: review.setAside, loadBeside: review.loadBeside, startLook: review.startLook, oldLooks: review.oldLooks, ownAddons: review.ownAddons, atmosphere: review.atmosphereChosen, efb: review.atmosphereEfb, offlineOnly: review.offlineOnly });
  return crypto.createHash('sha256').update(stable).digest('hex').slice(0, 16);
}

// Parts a game can go without: one that can't be written doesn't undo the others.
const OPTIONAL_PARTS = { optimfg: 'OptiMFG', 'dlssg-compat': N_('OptiMFG for RTX 20 and 30'), 'glass-cockpit-fix': 'GlassFix', 'atmosphere-mod': 'AtmosphereMod', 'own-addon': N_('Your add-on'), 'dlss5-file': N_('The neural rendering model') };

// The look a first install starts with, unless the user picks another or none.
const DEFAULT_LOOK = 'fusion-cinema';

function registerInstallHandlers({ installer, older = null, nvidia = null, runtimesDir, fetchedPacksDir, fetchedRuntimesDir, updateStateFile, library, requireTrustedRenderer }) {
  // Where the user's own DLSS 5 file is kept (OptiShade's data folder).
  const dlss5Dir = path.join(fetchedRuntimesDir, '..');
  // The effects library every game reads its effect packs from (downloaded once).
  const libraryDir = path.join(fetchedRuntimesDir, '..', 'Effects Library');
  const toneApps = path.join(fetchedRuntimesDir, toneMapperMod.TONE_MAPPER_APPS_FILE);
  // The add-ons' newest checked releases. When one is about to go into a game and GitHub hasn't been asked lately (it is
  // asked on opening only once an add-on is in a game), it's asked now, so a first install gets the newest release
  // rather than the one pinned when this OptiShade was made.
  let addonCheck = null;
  const ADDON_RECHECK_MS = 3 * 60 * 60 * 1000;
  async function freshAddonState() {
    if (!updateStateFile) return;
    const state = await addonUpdates.readUpdateState(updateStateFile).catch(() => null);
    if (state?.checkedAt && Date.now() - Date.parse(state.checkedAt) < ADDON_RECHECK_MS) return;
    addonCheck ||= addonUpdates.checkAddonUpdates({ stateFile: updateStateFile }).catch(() => null).finally(() => { addonCheck = null; });
    await addonCheck;
  }
  const releasesFor = async (id) => {
    if (!updateStateFile) return undefined;
    await freshAddonState();
    return addonUpdates.releasesFor(id, updateStateFile);
  };
  // Add-on files the user brought, for any game.
  const ownAddonsDir = path.join(fetchedRuntimesDir, '..', 'Add-ons');
  const { getPlannedGame, planWithChoices } = library;
  let busy = false;

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {}, event)) };
      } catch (error) {
        return { ok: false, error: error.message, needsAdmin: Boolean(error.needsAdmin) };
      }
    });
  };

  // Which looks included with OptiShade go into this game: the user's new choice,
  // or the one saved with the install. They're opt-in: none on a first install
  // unless ticked. Installs from before the choice was saved had every look
  // except the ones the user removed.
  async function includedLooksFor(game, requested, receipt) {
    const known = looksForGame(game.exePath, installedLookIds(receipt)).map((look) => look.id);
    if (Array.isArray(requested)) return [...new Set(requested.map(String).filter((id) => known.includes(id)))].sort();
    if (Array.isArray(receipt?.includedLooks)) return receipt.includedLooks.filter((id) => known.includes(id));
    if (receipt) return known.filter((id) => !(receipt.removedLooks || []).includes(id));
    return [];
  }

  // Image Effects in a Fusion Engine install: the user's choice, else what's installed, else on.
  // Asking for looks or effect packs brings Image Effects with them.
  function imageEffectsFor(game, requested, receipt, wantsEffects = false) {
    if (game.plan.mode !== 'full' || game.plan.sharedEffects) return true;
    // Vulkan games: Image Effects arrives later.
    if (game.plan.components.imageEffects?.state === 'later') return false;
    if (wantsEffects) return true;
    if (typeof requested === 'boolean') return requested;
    if (receipt) return receipt.imageEffects !== false;
    return true;
  }

  async function review({ gameId, optimfg: requestedMfg, glassFix, atmosphere, toneMapper: toneMapperAsked, dlssBack, dlss5, nvidia, upscalers, setAside, loadBeside, startLook: requestedStart, oldLooks, effectsChoice, offlineOnly, effectPacks: requestedPacks, includedLooks: requestedLooks, imageEffects: requestedEffects, ownAddons: requestedAddons, xplane }) {
    let choice = ['alongside', 'set-aside', 'remove-first'].includes(effectsChoice) ? effectsChoice : undefined;
    const planned = () => planWithChoices(String(gameId), { effectsChoice: choice, offlineOnly: offlineOnly === true, setAside: setAside === true, loadBeside: loadBeside === true });
    let game = await planned();
    // Another mod put its file where OptiShade's loader was: any update puts OptiShade's back, so that mod's is set
    // aside (kept, and put back on removal), and the review says so.
    if (!choice && game?.plan.effectsBlocked?.overLoader) { choice = 'set-aside'; game = await planned(); }
    if (!game) throw new Error(t('Game not found. Rescan the library and try again.'));
    // Anti-cheat with an offline mode: the user agrees to play offline first.
    if (game.plan.status === 'anti-cheat') {
      return { review: { gameId: game.id, gameName: game.name, needsAntiCheatAgreement: true, headline: game.plan.headline, evidence: game.plan.antiCheat?.evidence || [] }, game, files: [] };
    }
    if (game.plan.status === 'blocked') throw new Error(game.plan.headline);
    const exeDir = path.dirname(game.exePath);
    // Another mod in a loader's place: moved aside (and put back later), or kept with OptiShade loading beside it.
    if (game.plan.status === 'conflict' && game.plan.setAsideOffer?.length) {
      return { review: { gameId: game.id, gameName: game.name, needsSetAside: true, files: game.plan.setAsideOffer, besideLoader: game.plan.besideOffer || null, headline: game.plan.headline, upscalerMod: (game.plan.conflicts || []).some((item) => item.kind === 'upscaler-mod'), choice: choice || null }, game, files: [] };
    }
    if (game.plan.status === 'choice-needed' || (game.plan.existingEffects && !['ready', 'installed'].includes(game.plan.status))) {
      return { review: { gameId: game.id, gameName: game.name, needsChoice: true, existingEffects: game.plan.existingEffects, headline: game.plan.headline, choice: choice || null }, game, files: [] };
    }
    const receipt = await installer.readReceipt(game.installKey);
    // What the user wants here, part by part: their choice now, else what they chose before, else what's installed.
    const wanted = receipt?.wanted || {};
    const had = (role) => Boolean(receipt?.files.some((file) => file.role === role));
    // The game's own copy of a part OptiShade put there.
    const inGame = (role) => { const file = receipt?.files.find((item) => item.role === role); return file ? path.join(exeDir, ...file.path.split(/[\\/]/)) : null; };
    const want = (asked, name, installed, first) => (typeof asked === 'boolean' ? asked : typeof wanted[name] === 'boolean' ? wanted[name] : receipt ? installed : first);
    const mfgDetail = game.plan.components.optimfg?.detail;
    // OptiMFG is ticked for a new install wherever it can run (unticked, players forgot it), on every route.
    const optimfg = want(requestedMfg, 'optimfg', had('optimfg') || had('dlssg-compat') || framesByFusion(receipt), game.plan.components.optimfg?.state === 'available');
    const wantsEffects = requestedEffects !== false && ((Array.isArray(requestedLooks) && requestedLooks.length > 0) || (Array.isArray(requestedPacks) && requestedPacks.length > 0));
    const imageEffects = imageEffectsFor(game, requestedEffects, receipt, wantsEffects);
    const wantedLooks = await includedLooksFor(game, requestedLooks || (Array.isArray(wanted.includedLooks) ? wanted.includedLooks : undefined), receipt);
    // A first install shows something straight away: a look that is on from the start. A look the user built
    // (in an earlier install) stays theirs, and an update never switches looks by itself.
    const gameLooks = looksForGame(game.exePath, installedLookIds(receipt));
    const lookIds = gameLooks.map((look) => look.id);
    const lookGames = imageEffects && !game.plan.sharedEffects;
    const built = !receipt && /^[ \t]*Techniques[ \t]*=[ \t]*[^\s]/m.test(await fsp.readFile(path.join(exeDir, 'OptiShade', 'Looks', 'MyLook.ini'), 'utf8').catch(() => ''));
    let startLook = null;
    if (lookGames && typeof requestedStart === 'string') startLook = lookIds.includes(requestedStart) ? requestedStart : null;
    else if (lookGames && !receipt && !built) startLook = wantedLooks[0] || (lookIds.includes(DEFAULT_LOOK) ? DEFAULT_LOOK : null);
    if (startLook && !wantedLooks.includes(startLook)) wantedLooks.push(startLook);
    // The look that is on, kept while Image Effects is out of the game, so it is on again when it comes back.
    const effectsIni = await fsp.readFile(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.ini'), 'utf8').catch(() => null);
    const onNow = effectsIni === null ? null : path.win32.basename((/^[ \t]*PresetPath[ \t]*=[ \t]*(.+?)[ \t]*$/m.exec(effectsIni) || [])[1] || '') || null;
    const activeFile = onNow || (typeof wanted.activeFile === 'string' ? wanted.activeFile : null);
    const backOn = lookGames && receipt && effectsIni === null ? activeFile : null;
    wantedLooks.sort();
    const chosenLooks = imageEffects ? wantedLooks : [];
    // Looks left by an older OptiShade that was removed: brought over with the install unless unticked.
    const oldPlan = older && game.effects?.leftFromOld && !game.plan.legacy ? await older.planGame(exeDir).catch(() => null) : null;
    const oldItems = (oldPlan?.actions || []).filter((item) => item.action !== 'leave');
    const useOldLooks = oldItems.length > 0 && oldLooks !== false;
    // Effect packs: the user's choice, else what the game had; otherwise only what the chosen looks need (added below),
    // never every pack. The library is shared: a pack left out here can be added any time on the Image Effects page.
    const knownPacks = effectPackList();
    const knownIds = knownPacks.map((pack) => pack.id);
    let packs;
    if (Array.isArray(requestedPacks)) packs = requestedPacks.map(String).filter((id) => knownIds.includes(id));
    else if (Array.isArray(wanted.effectPacks)) packs = wanted.effectPacks.filter((id) => knownIds.includes(id));
    else if (receipt) {
      const before = Array.isArray(receipt.effectPacks) ? receipt.effectPacks : [...new Set(receipt.files.filter((file) => file.role?.startsWith('effect-pack:')).map((file) => file.role.slice('effect-pack:'.length)))];
      packs = before.filter((id) => knownIds.includes(id));
    } else packs = [];
    const neededBy = {};
    for (const look of includedLooks().filter((item) => chosenLooks.includes(item.id))) {
      for (const id of look.effectPacks || []) (neededBy[id] = neededBy[id] || []).push(look.displayName);
    }
    // Standard effects holds the shader headers every other pack uses, so it's always there.
    if (knownIds.includes('standard')) neededBy.standard = [t('every effect')];
    const chosenPacks = imageEffects ? [...new Set([...packs, ...Object.keys(neededBy)])].filter((id) => knownIds.includes(id)).sort() : [];
    // Effect packs come from their authors into the shared library during the install: a pack another
    // game already has isn't downloaded again, and a failed download doesn't stop the install.
    const packSizes = !game.plan.sharedEffects && imageEffects ? await effectsLibrary.missingPackSizes({ runtimesDir, libraryDir }) : [];
    const packsMissing = new Set(packSizes.map((item) => item.id));
    const packsNeeded = chosenPacks.filter((id) => packsMissing.has(id));
    // OptiMFG: the author's official release, fetched and checked when it's chosen.
    // A build packaged without OptiMFG says so with a marker file.
    const mfgIncluded = !fsSync.existsSync(path.join(runtimesDir, 'framegen-runtime', 'not-included'));
    const mfgPossible = game.plan.components.optimfg?.state === 'available' && mfgIncluded;
    const mfg = { path: null, version: null, fellBack: false, problem: null, notes: [] };
    // RTX 20 and 30: the community package instead (downloaded during the install).
    const compatRoute = game.plan.components.optimfg?.detail === 'route:dlssg-compat';
    if (mfgPossible && optimfg && compatRoute) {
      mfg.path = 'dlssg-compat';
      mfg.version = dlssgCompat.DLSSG_COMPAT.version;
    } else if (mfgPossible && optimfg) {
      try {
        const file = inGame('optimfg');
        const version = file ? await framegenVersionOf(file).catch(() => null) : null;
        const have = await framegenVersionOf(path.join(fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi')).catch(() => null);
        Object.assign(mfg, await fetchedOrInGame({ fetch: () => ensureFramegenRuntime({ runtimesDir, fetchedRuntimesDir }), downloaded: Boolean(have), copy: version ? { path: file, version } : null, newest: FRAMEGEN_RELEASES[0].version }));
      } catch (error) {
        mfg.problem = error.message;
      }
    }
    const useMfg = Boolean(optimfg) && mfgPossible && Boolean(mfg.path);
    // GlassFix by IFreemz: the author's official release, fetched and checked when it's chosen.
    // It runs in the effects runtime, so it needs Image Effects in the game.
    const cockpitPossible = game.plan.components.glassFix?.state === 'available' && imageEffects;
    const wantCockpit = want(glassFix, 'glassFix', had('glass-cockpit-fix'), true);
    const cockpit = { path: null, version: null, problem: null };
    if (cockpitPossible && wantCockpit) {
      try {
        const file = inGame('glass-cockpit-fix');
        const releases = await releasesFor('glassFix');
        const sha = file ? await nvidiaRuntime.hashFile(file) : null;
        const version = sha ? await addonUpdates.installedVersion('glassFix', sha, { stateFile: updateStateFile, fetchedRuntimesDir }) : null;
        Object.assign(cockpit, await fetchedOrInGame({ fetch: () => ensureCockpitAddon({ fetchedRuntimesDir, releases }), downloaded: fsSync.existsSync(path.join(fetchedRuntimesDir, 'glass-cockpit-fix', COCKPIT_ADDON_FILE)), copy: version ? { path: file, version } : null, newest: releases?.[0]?.version || null }));
      } catch (error) {
        cockpit.problem = error.message;
      }
    }
    const useCockpit = cockpitPossible && wantCockpit && Boolean(cockpit.path);
    // AtmosphereMod by tomwhoca: the release is fetched and checked at review; its shaders
    // are compiled and its EFB app set up when the install is applied.
    const atmospherePossible = game.plan.components.atmosphere?.state === 'available' && imageEffects;
    const wantAtmosphere = want(atmosphere, 'atmosphere', had('atmosphere-mod'), false);
    const atmo = { release: null, problem: null, community: null };
    if (atmospherePossible && wantAtmosphere) {
      try {
        atmo.release = await atmosphereMod.ensureAtmosphereRelease({ fetchedRuntimesDir, releases: await releasesFor('atmosphere') });
        atmo.community = await atmosphereMod.communityFolder(exeDir);
      } catch (error) {
        atmo.problem = error.message;
      }
    }
    const useAtmosphere = atmospherePossible && wantAtmosphere && Boolean(atmo.release);
    // FS24 Native Tonemapper by Lupo (Microsoft Flight Simulator 2024), under its author's permission: the
    // official release is fetched and checked at review; it is installed and its shaders prepared once OptiShade's own
    // files are in. A copy its own installer put there stays as it is unless it's ticked here.
    const toneMapperPossible = isMsfs2024(game) && game.plan.mode === 'full';
    const toneState = toneMapperPossible ? await toneMapperMod.toneMapperState(exeDir) : { present: false, byOptiShade: false };
    // Added before as a single file (no tablet app, tools or settings): the complete release takes its place.
    const toneLone = toneMapperPossible && !toneState.present && toneMapperMod.loneCopy(receipt);
    const wantToneMapper = toneMapperPossible && ((toneLone && typeof toneMapperAsked !== 'boolean') || want(toneMapperAsked, 'toneMapper', toneState.byOptiShade, false));
    const tone = { release: null, problem: null, community: null };
    if (wantToneMapper) {
      try {
        tone.release = await toneMapperMod.ensureToneMapperRelease({ fetchedRuntimesDir, releases: await releasesFor('toneMapper') });
        tone.community = await toneMapperMod.toneMapperCommunity(exeDir, await atmosphereMod.communityFolder(exeDir));
        const blockers = await toneMapperMod.toneMapperBlockers(exeDir);
        if (blockers.length) tone.problem = blockers.join(' ');
      } catch (error) {
        tone.problem = error.message;
      }
    }
    const useToneMapper = wantToneMapper && Boolean(tone.release) && !tone.problem;
    // The effects runtime stays for it, also with Image Effects off (add-ons only).
    if (useToneMapper && !game.plan.toneMapper) game.plan.toneMapper = { file: toneMapperMod.TONE_MAPPER_ADDON, version: tone.release.version };
    const toneChoice = toneMapperPossible ? { toneMapper: wantToneMapper } : {};
    // The user's own DLSS 5 file, in Fusion Engine games, when they've added one.
    const keptDlss5 = game.plan.mode === 'full' ? await dlss5File.readDlss5File(dlss5Dir) : null;
    // Once added it goes in by default; the review's tick can leave it out.
    // Neural rendering: the model for this card, downloaded during the install, or the
    // user's own file when they added one. On unless the user turned it off for this game.
    // A model that comes with OptiShade is only offered when it is there.
    const cardModel = game.plan.components.neural?.state === 'available' ? neuralModel.modelFor(game.plan.components.neural.detail) : null;
    const nrModel = cardModel && (cardModel.archive || (await neuralModel.hasNeuralModel(fetchedRuntimesDir, cardModel))) ? cardModel : null;
    // In a Vulkan game an install from before it was offered says nothing about the user's choice.
    const oldVulkan = Boolean(game.plan.vulkanPresent) && receipt && receipt.neuralOffered === undefined;
    const byDefault = game.plan.components.neuralFeed?.detail !== 'opt-in';
    const wantDlss5 = typeof dlss5 === 'boolean' ? dlss5 : receipt && typeof receipt.neural === 'boolean' && !oldVulkan ? receipt.neural : byDefault;
    const useDlss5 = Boolean(keptDlss5 || nrModel) && wantDlss5;
    // Games without DLSS: the neural rendering feed goes in with the model, with Image Effects.
    const useNeuralFeed = game.plan.components.neuralFeed?.state === 'available' && imageEffects;
    const neuralSpec = !keptDlss5 && nrModel ? { path: neuralModel.neuralModelPath(fetchedRuntimesDir, nrModel), model: nrModel } : null;
    // NVIDIA's own DLSS and Streamline files (downloaded from NVIDIA during the install).
    const nvidiaPossible = game.plan.components.nvidia?.state === 'available';
    const wantNvidia = typeof nvidia === 'boolean' ? nvidia : receipt && typeof receipt.nvidia === 'boolean' && !oldVulkan ? receipt.nvidia : byDefault;
    const useNvidia = nvidiaPossible && wantNvidia;
    // A streamline folder the game (or another mod) already has is left alone.
    const ownedStreamline = new Set((receipt?.files || []).filter((file) => file.role === 'nvidia-streamline').map((file) => file.path.toLowerCase()));
    const foreignStreamline = useNvidia && ['sl.interposer.dll', 'sl.common.dll', 'sl.dlss_g.dll', 'sl.reflex.dll', 'sl.pcl.dll']
      .some((name) => !ownedStreamline.has(`streamline/${name}`) && fsSync.existsSync(path.join(exeDir, 'streamline', name)));
    const nvidiaState = useNvidia ? await nvidiaRuntime.readNvidiaRuntime(fetchedRuntimesDir) : null;
    const ownDlss = useNvidia ? await ownDlssFiles.readOwnDlssFiles(fetchedRuntimesDir) : {};
    // A DLSS version the user chose from NVIDIA's releases; files they added themselves come first.
    const chosenDlss = useNvidia ? await dlssVersions.readChosenDlssVersion(fetchedRuntimesDir) : null;
    // This game's own DLSS versions, picked on the NVIDIA page, come before the old choice for every game.
    const gameDlss = useNvidia ? await dlssVersions.gameDlssFiles(fetchedRuntimesDir, game.installKey) : {};
    const dlssFiles = { ...(chosenDlss?.files || {}), ...gameDlss, ...Object.fromEntries(Object.entries(ownDlss).map(([name, item]) => [name, item.path])) };
    // Intel's XeSS and AMD's FidelityFX files: every Fusion Engine install uses them (XeSS and FSR
    // upscaling, and the frame generation OptiMFG drives where the game has no DLSS frame generation).
    // OptiMFG's XeSS routes can't work without them; otherwise they're a part like any other.
    const upscalersNeeded = useMfg && /^route:xemfg/.test(mfgDetail || '');
    const wantUpscalers = want(upscalers, 'upscalers', had('upscaler-library'), true);
    const upscalerFiles = game.plan.mode === 'full' && (wantUpscalers || upscalersNeeded) ? upscalerLibraries.upscalerLibraryFiles(fetchedRuntimesDir) : null;
    // X-Plane 12's own depth and camera: ticked by itself, also when an older install is updated (its features rest on
    // it), unless the player unticked it (that choice is saved).
    const xplanePossible = game.plan.components.xplane?.state === 'available';
    const wantXplane = xplanePossible && want(xplane, 'xplane', true, true);
    const xplaneChoice = xplanePossible && (typeof xplane === 'boolean' ? xplane || typeof wanted.xplane === 'boolean' : typeof wanted.xplane === 'boolean') ? { xplane: wantXplane } : {};
    // The headset view comes with OptiMFG: VR isn't a part of its own to add (nor a choice that is saved apart).
    const headsetPossible = game.plan.components.headset?.state === 'available';
    const wantHeadset = headsetPossible && useMfg;
    const headsetChoice = {};
    // Add-on files the user brought: they run in the effects runtime, so they wait while Image Effects is out.
    const addonBits = game.plan.mode === 'full' ? 64 : game.plan.bitness === 32 ? 32 : 64;
    const addonsPossible = !game.plan.sharedEffects && addonBits === (game.plan.bitness === 32 ? 32 : 64);
    const keptAddons = addonsPossible ? (await ownAddons.listOwnAddons(ownAddonsDir)).filter((item) => item.bitness === addonBits) : [];
    const askedAddons = Array.isArray(requestedAddons) ? requestedAddons : Array.isArray(wanted.ownAddons) ? wanted.ownAddons : [];
    const wantedAddons = keptAddons.filter((item) => askedAddons.some((name) => String(name).toLowerCase() === item.file.toLowerCase())).map((item) => item.file);
    const gameAddons = imageEffects ? keptAddons.filter((item) => wantedAddons.includes(item.file)) : [];
    const atmosphereData = atmosphereMod.atmosphereDataDir();
    // The RenoDX HDR mod puts its own root parameters in register space 50 too; with it in the game, AtmosphereMod moves
    // to 51, as its author's installer does with --renodx.
    const renodx = useAtmosphere && (gameAddons.some((item) => /renodx/i.test(item.file)) || (await fsp.readdir(exeDir).catch(() => [])).some((name) => /^renodx.*\.addon64$/i.test(name)));
    const atmosphereSpec = useAtmosphere ? { addonPath: atmo.release.addon, dataDir: atmosphereData, tunables: path.join(atmosphereData, 'tunables.ini'), registerSpace: renodx ? 51 : 50 } : null;
    // Add-ons the player installed from elsewhere (their author's installer, flightsim.to): what is there, and whether
    // it's up to date. AtmosphereMod's own copy runs with its own settings, unless OptiShade's goes in.
    const simAddons = isMsfs2024(game) && game.plan.mode === 'full';
    const elsewhere = simAddons ? await elsewhereMod.addonsElsewhere({ exeDir, receipt, latest: Object.fromEntries(await Promise.all(['glassFix', 'atmosphere', 'toneMapper'].map(async (id) => [id, (await addonUpdates.releasesFor(id, updateStateFile || ''))[0].version]))) }) : {};
    const atmosphereBeside = simAddons && !game.plan.sharedEffects && !useAtmosphere && !(atmo.problem && had('atmosphere-mod')) ? await elsewhereMod.atmosphereOwnSettings(exeDir) : null;
    const elsewhereText = (id) => (elsewhere[id] ? elsewhereMod.describeElsewhere(id, elsewhere[id], { runtime: imageEffects || Boolean(game.plan.toneMapper), shared: Boolean(game.plan.sharedEffects), planned: true }) : null);
    const files = buildFileSet(game.plan, { gameMark: game.installKey, runtimesDir, fetchedPacksDir, framegenPath: mfg.path, cockpitAddonPath: cockpit.path, atmosphere: atmosphereSpec, atmosphereBeside, dlss5Path: keptDlss5?.path || null, neural: neuralSpec, upscalerFiles, fetchedRuntimesDir, effectsLibraryDir: libraryDir, ownAddons: gameAddons, nvidiaDir: nvidiaRuntime.nvidiaFolder(fetchedRuntimesDir), nvidiaOwn: dlssFiles, components: { neuralFeed: useNeuralFeed && useDlss5, nvidia: useNvidia, nvidiaStreamline: !foreignStreamline, dlss5: useDlss5, optimfg: useMfg, imageEffects, effectPacks: chosenPacks, includedLooks: chosenLooks, startLook, activeFile: startLook ? null : backOn, glassFix: useCockpit, atmosphere: useAtmosphere, xplane: wantXplane, headset: wantHeadset } });
    // AtmosphereMod that can't be downloaded now stays as the game has it.
    if (atmo.problem && had('atmosphere-mod')) files.push(...receipt.files.filter((file) => file.role === 'atmosphere-mod').map((file) => ({ ...file, carried: true })));
    // The single-file tone mapper stays while the full release that takes its place can't go in.
    if (toneLone && wantToneMapper && !useToneMapper) files.push(...toneMapperMod.loneFiles(receipt));
    // DLSS files another tool swapped (DLSS Swapper): with the user's agreement (ticked by default), the swapped file and
    // its backup are set aside, to be put back when OptiShade is removed, and the game's own file goes back in its place
    // as part of the install. One OptiShade puts there itself is never touched; ones put back earlier stay.
    const dlssSwaps = (await dlssSwapsMod.findSwappedDlss(exeDir).catch(() => [])).filter((swap) => !files.some((file) => file.path.toLowerCase() === swap.path.toLowerCase()));
    const wantDlssBack = dlssSwaps.length > 0 && (typeof dlssBack === 'boolean' ? dlssBack : true);
    if (wantDlssBack) files.push(...(await dlssSwapsMod.originalsToRestore(exeDir, dlssSwaps, path.join(fetchedRuntimesDir, 'dlss-originals'))));
    for (const file of receipt?.files || []) {
      if (file.role === dlssSwapsMod.DLSS_ORIGINAL_ROLE && !files.some((item) => item.path.toLowerCase() === file.path.toLowerCase())) files.push({ ...file, carried: true });
    }
    const setAsideAll = [...(game.plan.setAside || []), ...(wantDlssBack ? dlssSwaps.flatMap((swap) => [swap.path, swap.backup]) : [])];
    // Looks the user asks for by name (Add, or ticked in the review): a deleted copy comes back, and a copy of their own
    // under the same name is backed up so the included look can go in.
    const restoreLooks = Array.isArray(requestedLooks) ? includedLooks().filter((look) => chosenLooks.includes(look.id)).map((look) => `OptiShade/Looks/${look.file}`) : [];
    const preview = await installer.preview({ gameKey: game.installKey, exeDir, files, setAside: setAsideAll, restoreLooks });
    // Parts the game has already aren't downloaded again.
    const inPlace = rolesInPlace(files, preview.actions);
    const access = await installer.canWrite(exeDir);
    const MB = 1024 * 1024;
    // What has to be downloaded first, and how much the game folder grows.
    const downloads = [];
    const addDownload = (name, bytes) => { if (bytes > 0) downloads.push({ name, mb: Math.max(1, Math.round(bytes / MB)) }); };
    if (upscalerFiles && !inPlace.has('upscaler-library') && !(await upscalerLibraries.hasUpscalerLibraries(fetchedRuntimesDir))) addDownload(t('XeSS and FSR files'), upscalerFiles.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0));
    const nvidiaInPlace = inPlace.has('nvidia-dlss') && (inPlace.has('nvidia-streamline') || !files.some((file) => file.role === 'nvidia-streamline'));
    if (useNvidia && !nvidiaInPlace && !(nvidiaState?.dlssReady && (foreignStreamline || game.plan.components.nvidia?.detail === 'without-frame-generation' || nvidiaState?.streamlineReady))) addDownload(t('NVIDIA\'s DLSS files'), (game.plan.components.nvidia?.detail === 'without-frame-generation' ? 110 : 390) * MB);
    if (useDlss5 && neuralSpec && !inPlace.has('dlss5-file') && !(await neuralModel.hasNeuralModel(fetchedRuntimesDir, nrModel))) addDownload(t('Neural rendering model'), nrModel.archive?.bytes || 0);
    if (useMfg && compatRoute && !inPlace.has('dlssg-compat') && !(await dlssgCompat.hasDlssgCompat(fetchedRuntimesDir))) addDownload(t('Frame generation'), 90 * MB);
    addDownload(t('Effect packs'), packSizes.filter((item) => chosenPacks.includes(item.id)).reduce((sum, item) => sum + item.bytes, 0));
    const sizeOf = (item) => files.find((file) => file.path === item.path)?.size || 0;
    const addedBytes = preview.actions.filter((item) => item.action === 'create').reduce((sum, item) => sum + sizeOf(item), 0);
    const result = {
      downloads,
      inPlace: [...inPlace],
      addedMb: Math.round(addedBytes / MB),
      startLook,
      startLooks: lookGames ? gameLooks.map((look) => ({ id: look.id, name: look.displayName, author: look.author || null })) : [],
      oldLooks: useOldLooks,
      oldLooksFound: oldItems.length,
      oldLooksFiles: oldItems.map((item) => item.path),
      store: game.store,
      gameId: game.id,
      gameName: game.name,
      exeDir,
      loader: game.plan.loader?.file || null,
      mode: game.plan.mode,
      optimfgAvailable: mfgPossible,
      optimfgNotIncluded: game.plan.components.optimfg?.state === 'available' && !mfgIncluded,
      optimfgChosen: useMfg,
      optimfgCompat: useMfg && compatRoute,
      optimfgCompatRoute: compatRoute,
      // Built into the card: the game's own works with or without OptiMFG.
      optimfgNative: game.plan.components.optimfg?.detail === 'route:dlss-mfg' && game.plan.components.optimfg.builtIn === true,
      optimfgFollows: ['route:dlss-mfg', 'route:dlss-mfg-vulkan'].includes(game.plan.components.optimfg?.detail),
      optimfgExperimental: ['route:xemfg-vulkan', 'route:xemfg-dx11', 'route:xemfg-feed', 'route:dlss-mfg-vulkan'].includes(game.plan.components.optimfg?.detail) ? game.plan.components.optimfg.reason : null,
      optimfgCompatDownload: useMfg && compatRoute && !(await dlssgCompat.hasDlssgCompat(fetchedRuntimesDir)),
      optimfgVersion: mfg.version,
      optimfgFellBack: mfg.fellBack,
      optimfgNotes: mfg.notes,
      optimfgProblem: mfg.problem,
      offlineOnly: Boolean(game.plan.antiCheat?.offlineAllowed),
      upscalers: Boolean(upscalerFiles),
      upscalersOptional: game.plan.mode === 'full',
      upscalersNeeded,
      setAside: setAsideAll,
      restoreLooks,
      dlssSwaps: dlssSwaps.map((swap) => swap.path),
      dlssBackChosen: wantDlssBack,
      // Another mod's loader kept, with OptiShade loading through the next free file.
      loadBeside: Boolean(game.plan.loadBeside),
      // Installed beside another mod's loader or effects runtime: the user can set it aside with this update.
      setAsideOffer: game.plan.setAside?.length ? [] : (game.plan.setAsideOffer || []),
      needsAdmin: access.answer === 'needs-admin',
      cannotWrite: access.answer === 'no' ? access.reason : null,
      packsToDownload: packsNeeded.length,
      choicesDiffer: Boolean(receipt) && JSON.stringify([receipt.wanted ? { ...receipt.wanted, activeFile: undefined, headset: undefined } : null]) !== JSON.stringify([{ optimfg: Boolean(optimfg), imageEffects, glassFix: wantCockpit, atmosphere: wantAtmosphere, neural: wantDlss5, nvidia: wantNvidia, upscalers: wantUpscalers, effectPacks: packs, includedLooks: wantedLooks, ...(wantedAddons.length || wanted.ownAddons ? { ownAddons: wantedAddons } : {}), ...xplaneChoice, ...headsetChoice, ...toneChoice }]),
      wanted: { optimfg: Boolean(optimfg), imageEffects, glassFix: wantCockpit, atmosphere: wantAtmosphere, neural: wantDlss5, nvidia: wantNvidia, upscalers: wantUpscalers, effectPacks: packs, includedLooks: wantedLooks, ...(wantedAddons.length || wanted.ownAddons ? { ownAddons: wantedAddons } : {}), ...xplaneChoice, ...headsetChoice, ...toneChoice, ...(activeFile ? { activeFile } : {}) },
      upscalersLabel: upscalerLibraries.UPSCALER_LIBRARIES.label,
      upscalersDownload: Boolean(upscalerFiles) && !inPlace.has('upscaler-library') && !(await upscalerLibraries.hasUpscalerLibraries(fetchedRuntimesDir)),
      nvidiaAvailable: nvidiaPossible,
      nvidiaChosen: useNvidia,
      nvidiaVersion: nvidiaRuntime.NVIDIA_VERSION,
      nvidiaDownload: useNvidia && !nvidiaInPlace && !(nvidiaState?.dlssReady && (foreignStreamline || game.plan.components.nvidia?.detail === 'without-frame-generation' || nvidiaState?.streamlineReady)),
      nvidiaStreamlineKept: foreignStreamline,
      nvidiaOwn: [...(chosenDlss ? [t('DLSS {version} from NVIDIA', { version: chosenDlss.version })] : []), ...Object.values(ownDlss).map((item) => `${item.label}${item.version ? ` ${item.version}` : ''}`)],
      nvidiaFrameGeneration: game.plan.components.nvidia?.detail !== 'without-frame-generation',
      dlss5Available: Boolean(keptDlss5 || nrModel),
      dlss5Chosen: useDlss5,
      dlss5Version: keptDlss5?.version || nrModel?.version || null,
      dlss5Own: Boolean(keptDlss5),
      neuralFeed: useNeuralFeed && useDlss5,
      neuralFeedReason: game.plan.components.neuralFeed?.reason || null,
      neuralFeedStandsBy: game.plan.components.neuralFeed?.detail === 'stands-by',
      dlss5Experimental: !keptDlss5 && Boolean(nrModel?.experimental),
      dlss5Download: useDlss5 && Boolean(neuralSpec) && !(await neuralModel.hasNeuralModel(fetchedRuntimesDir, nrModel)),
      dlss5DownloadMb: neuralSpec ? Math.round((nrModel.archive?.bytes || 0) / (1024 * 1024)) : 0,
      atmosphereAvailable: game.plan.components.atmosphere?.state === 'available',
      atmosphereNeedsEffects: game.plan.components.atmosphere?.state === 'available' && !imageEffects,
      atmosphereSpace: atmosphereSpec?.registerSpace || null,
      atmosphereChosen: useAtmosphere,
      toneMapperAvailable: toneMapperPossible,
      toneMapperLone: toneLone,
      toneMapperWanted: wantToneMapper,
      toneMapperChosen: useToneMapper,
      toneMapperInstalled: Boolean(toneState.byOptiShade),
      toneMapperOwn: Boolean(toneState.present && !toneState.byOptiShade),
      toneMapperElsewhere: useToneMapper ? null : elsewhereText('toneMapper'),
      atmosphereElsewhere: useAtmosphere ? null : elsewhereText('atmosphere'),
      glassFixElsewhere: useCockpit ? null : elsewhereText('glassFix'),
      toneMapperVersion: tone.release?.version || null,
      toneMapperProblem: tone.problem,
      toneMapperEfb: useToneMapper && tone.community ? path.join(tone.community, 'fs24-native-tonemapper') : null,
      toneMapperLicence: toneMapperMod.TONE_MAPPER_LICENCE_URL,
      atmosphereVersion: atmo.release?.version || null,
      atmosphereProblem: atmo.problem,
      atmosphereEfb: useAtmosphere && atmo.community ? path.join(atmo.community, 'atmospheremod-weather') : null,
      headsetAvailable: headsetPossible,
      headsetChosen: wantHeadset,
      // OFXR Bridge switched on for VR games: OptiShade's headset frames stay off beside it (read only).
      otherFrameMaker: wantHeadset ? await otherFrameMaker.otherFrameMakerSwitchedOn().catch(() => false) : false,
      xplaneAvailable: xplanePossible,
      xplaneChosen: wantXplane,
      glassFixAvailable: game.plan.components.glassFix?.state === 'available',
      glassFixNeedsEffects: game.plan.components.glassFix?.state === 'available' && !imageEffects,
      glassFixChosen: useCockpit,
      glassFixVersion: cockpit.version,
      glassFixProblem: cockpit.problem,
      effectsChoice: choice || null,
      includedLooks: chosenLooks,
      ownAddons: gameAddons.map((item) => item.file),
      ownAddonOptions: keptAddons.map((item) => ({ file: item.file, name: item.name, version: item.version, wanted: wantedAddons.includes(item.file) })),
      effectPacks: chosenPacks,
      packOptions: imageEffects && !game.plan.sharedEffects ? knownPacks.map((pack) => ({ id: pack.id, name: pack.name, role: pack.role, inLibrary: !packsMissing.has(pack.id), neededBy: neededBy[pack.id] || [] })) : [],
      lookOptions: !game.plan.sharedEffects ? gameLooks.map((look) => ({ id: look.id, displayName: look.displayName, author: look.author || null })) : [],
      imageEffects,
      imageEffectsOptional: game.plan.mode === 'full' && !game.plan.sharedEffects && game.plan.components.imageEffects?.state !== 'later',
      sharedEffects: Boolean(game.plan.sharedEffects),
      notes: game.plan.notes,
      actions: preview.actions.map(({ content, ...action }) => ({ ...action, size:files.find((file) => file.path === action.path)?.size ?? null })),
      conflicts: preview.conflicts,
      installed: preview.installed,
      running: await isGameRunning(game.exePath),
    };
    return { review: { ...result, fingerprint: fingerprint(result) }, game, files };
  }

  // Saved with the install so updates and repairs keep them.
  function choicesOf(reviewed) {
    const known = includedLooks().map((look) => look.id);
    return {
      imageEffects: reviewed.imageEffects,
      offlineOnly: reviewed.offlineOnly,
      loadBeside: reviewed.loadBeside,
      includedLooks: reviewed.includedLooks,
      effectPacks: reviewed.effectPacks,
      nvidia: reviewed.nvidiaChosen,
      neural: reviewed.dlss5Chosen,
      neuralOffered: reviewed.dlss5Available,
      wanted: reviewed.wanted,
      removedLooks: known.filter((id) => !reviewed.includedLooks.includes(id)),
    };
  }

  async function guarded(task) {
    if (busy) throw new Error(t('OptiShade is still busy with another task. Wait for it to finish.'));
    busy = true;
    try { return await task(); } finally { busy = false; changed(); }
  }
  // Told after every task that may have changed a game's files.
  let changed = () => {};

  handle('install:review', async (payload) => ({ review: (await review(payload)).review }));

  // AtmosphereMod's own setup: shaders compiled for this sim version and the EFB app, with
  // each step sent to the window as it happens. Compiling is skipped when the shaders were
  // already made from this exact shader pack with this release.
  const efbRecordFile = path.join(fetchedRuntimesDir, 'atmosphere-mod', 'efb.json');
  async function setUpAtmosphere(fresh, sender) {
    const onStep = (id, state, detail) => { if (!sender.isDestroyed()) sender.send('install:progress', { id, state, detail }); };
    const release = await atmosphereMod.ensureAtmosphereRelease({ fetchedRuntimesDir, releases: await releasesFor('atmosphere'), onStep });
    const dataDir = atmosphereMod.atmosphereDataDir();
    const pak = await atmosphereMod.findShaderPack(fresh.review.exeDir);
    const pakStat = await fsp.stat(pak);
    const stampFile = path.join(dataDir, 'optishade-compiled.json');
    const registerSpace = fresh.review.atmosphereSpace || 50;
    const stamp = { version: release.version, pak: path.basename(pak), size: pakStat.size, modified: pakStat.mtimeMs, registerSpace };
    const previous = await fsp.readFile(stampFile, 'utf8').then(JSON.parse).catch(() => null);
    // The author's own installer uses the same folder: when it has run since OptiShade built the shaders, they're its
    // version's, not this add-on's, so they're built again.
    const authorRan = await fsp.stat(path.join(dataDir, 'install.json')).then((stat) => stat.mtimeMs).catch(() => 0);
    const builtAt = await fsp.stat(stampFile).then((stat) => stat.mtimeMs).catch(() => 0);
    if (previous && JSON.stringify(previous) === JSON.stringify(stamp) && authorRan <= builtAt && fsSync.existsSync(path.join(dataDir, 'tunables.ini'))) {
      onStep('shaders', 'done', t('Already compiled for this sim version'));
    } else {
      await atmosphereMod.compileAtmosphereShaders({ release, simDir: fresh.review.exeDir, dataDir, registerSpace, onStep });
      await fsp.writeFile(stampFile, `${JSON.stringify(stamp, null, 2)}\n`);
    }
    const efb = await atmosphereMod.setUpEfbApp({ release, simDir: fresh.review.exeDir, onStep });
    if (efb) {
      await fsp.mkdir(path.dirname(efbRecordFile), { recursive: true });
      await fsp.writeFile(efbRecordFile, `${JSON.stringify(efb, null, 2)}\n`);
    }
  }

  async function applyReviewed(payload, send, sender) {
    const fresh = await review(payload);
    if (fresh.review.needsSetAside || fresh.review.needsAntiCheatAgreement) throw new Error(fresh.review.headline);
    if (fresh.review.needsChoice) throw new Error(fresh.review.headline);
    if (fresh.review.fingerprint !== payload.fingerprint) return { changed: true, reason: t('Something in the game folder or OptiShade\u2019s downloads changed since you checked. Look over the list and press Install again.') };
    if (fresh.review.running) throw new Error(t('Close {game} before installing.', { game: fresh.game.name }));
    if (fresh.review.conflicts.length) throw new Error(t('These files aren\'t OptiShade\'s and are in the way: {files}', { files: fresh.review.conflicts.join(', ') }));
    // Each part on its own: one that can't be downloaded now is left out (or left as it is) and said so,
    // and the rest is installed.
    const warnings = [];
    const failedRoles = new Set();
    const has = (...roles) => roles.every((role) => fresh.review.inPlace.includes(role) || !fresh.files.some((file) => file.role === role));
    const part = async (stepId, name, roles, task) => {
      try {
        await task();
        return true;
      } catch (error) {
        send(stepId, 'skipped', error.message);
        warnings.push(t('{part} wasn\'t installed: {error} Press Update for this game to try again.', { part: name, error: error.message }));
        for (const role of roles) failedRoles.add(role);
        return false;
      }
    };
    // Downloads made for the review (each checked against its recorded hash), then installed with the files.
    const added = [];
    if (fresh.review.effectPacks.length && !fresh.review.sharedEffects) {
      send('packs', 'running', t('Checking your effects library'));
      for (const id of fresh.review.effectPacks) {
        await part('packs', t('The {pack} effects', { pack: id }), [], () => effectsLibrary.ensureLibrary({ runtimesDir, libraryDir, only: [id], onFile: ({ file }) => send('packs', 'running', file) }));
      }
      if (!warnings.length) send('packs', 'done', tn('{count} pack checked and ready in your effects library', '{count} packs checked and ready in your effects library', fresh.review.effectPacks.length));
    }
    if (fresh.review.optimfgChosen && !fresh.review.optimfgCompat) {
      send('mfg-download', 'done', t('Version {version}, official release from the author, checked', { version: fresh.review.optimfgVersion }));
      added.push('mfg-install');
    }
    if (fresh.review.glassFixChosen) {
      send('glassfix-download', 'done', fresh.review.glassFixVersion ? t('Version {version}, official release from the author, checked', { version: fresh.review.glassFixVersion }) : t('official release from the author, checked'));
      added.push('glassfix-install');
    }
    if (fresh.review.optimfgCompat && !has('dlssg-compat')) {
      if (await part('dlssg-compat', t('OptiMFG for RTX 20 and 30'), ['dlssg-compat', 'dlssg-compat-settings'], () => dlssgCompat.ensureDlssgCompat({ fetchedRuntimesDir, onStep: send }))) added.push('dlssg-compat-install');
    }
    if (fresh.review.upscalers && !has('upscaler-library')) {
      if (await part('upscalers', t('The XeSS and FSR files'), ['upscaler-library'], () => upscalerLibraries.ensureUpscalerLibraries({ fetchedRuntimesDir, onStep: send }))) added.push('upscalers-install');
    }
    if (fresh.review.dlss5Chosen && !fresh.review.dlss5Own && !has('dlss5-file')) {
      const model = neuralModel.modelFor(fresh.game.plan.components.neural.detail);
      if (await part('neural', t('The neural rendering model'), ['dlss5-file'], () => neuralModel.ensureNeuralModel({ fetchedRuntimesDir, model, onStep: send }))) added.push('neural-install');
    }
    if (fresh.review.nvidiaChosen && !has('nvidia-dlss', 'nvidia-streamline')) {
      if (await part('nvidia-dlss', t('NVIDIA\'s DLSS files'), ['nvidia-dlss', 'nvidia-streamline'], () => nvidiaRuntime.ensureNvidiaRuntime({ fetchedRuntimesDir, onStep: send, streamline: fresh.review.nvidiaFrameGeneration && !fresh.review.nvidiaStreamlineKept }))) added.push('nvidia-install');
    }
    if (fresh.review.atmosphereChosen) await part('shaders', 'AtmosphereMod', ['atmosphere-mod'], () => setUpAtmosphere(fresh, sender));
    if (fresh.review.oldLooks) {
      const moved = await older.replaceGame(fresh.review.exeDir).catch((error) => ({ status: 'failed', error: error.message }));
      if (!['replaced', 'nothing'].includes(moved.status)) warnings.push(t('Your looks from the old OptiShade couldn\'t be moved over: {error}', { error: moved.error }));
    }
    send('files', 'running', t('Copying files into the game'));
    const before = await installer.readReceipt(fresh.game.installKey);
    const fileList = () => [
      ...fresh.files.filter((file) => !failedRoles.has(file.role)),
      ...(before?.files || []).filter((file) => failedRoles.has(file.role)).map((file) => ({ ...file, carried: true })),
    ];
    let files = fileList();
    const put = () => installer.install({ gameKey: fresh.game.installKey, gameName: fresh.game.name, exeDir: fresh.review.exeDir, exeName: path.basename(fresh.game.exePath), files, plan: fresh.game.plan, choices: choicesOf(fresh.review), setAside: fresh.review.setAside, restoreLooks: fresh.review.restoreLooks || [] });
    let result = await put();
    // Antivirus can take one part while it is being put in place. The rest goes in without it: what the game had stays.
    if (result.status === 'rolled-back' && OPTIONAL_PARTS[result.failedRole] && !failedRoles.has(result.failedRole)) {
      failedRoles.add(result.failedRole);
      // The transaction's own " Nothing was changed." is left off (in the window's language): the rest is installed.
      const unchanged = ` ${t('Nothing was changed.')}`;
      const error = String(result.error || '');
      warnings.push(t('{part} couldn\'t be installed: {error} Everything else is installed. If your antivirus removed it, OptiShade uses another version next time you update.', { part: t(OPTIONAL_PARTS[result.failedRole]), error: error.endsWith(unchanged) ? error.slice(0, -unchanged.length) : error }));
      files = fileList();
      result = await put();
    }
    if (result.status !== 'installed') throw Object.assign(new Error(result.error), { needsAdmin: result.needsAdmin });
    // "Start with neural rendering on": a game with no choice of its own yet takes the launcher's now, so it applies
    // however the game is started (not only from Play).
    if (library.fillNeuralAtStart) await library.fillNeuralAtStart(fresh.review.exeDir).catch(() => {});
    if (result.vanished?.length) warnings.push(t('Your antivirus removed {files}. Allow it in your antivirus quarantine (with Microsoft Defender: Windows Security > Protection history), then press Update for this game.', { files: result.vanished.map((name) => path.posix.basename(name)).join(', ') }));
    if (before?.files.some((file) => file.role === 'atmosphere-mod') && !files.some((file) => file.role === 'atmosphere-mod')) await dropEfbApp(fresh.game.id);
    // FS24 Native Tonemapper: in with its shaders prepared once OptiShade's files are in, or out when it was unticked.
    const toneStep = (id, state, detail) => send(`tonemapper-${id}`, state, detail);
    if (fresh.review.toneMapperChosen) {
      try {
        const release = await toneMapperMod.ensureToneMapperRelease({ fetchedRuntimesDir, releases: await releasesFor('toneMapper'), onStep: toneStep });
        // Installed, but its shaders not prepared (the sim was just updated, say): it is in the game, and Play
        // prepares them before the sim starts.
        const community = await toneMapperMod.toneMapperCommunity(fresh.review.exeDir, await atmosphereMod.communityFolder(fresh.review.exeDir));
        if (!community) warnings.push(t('FS24 Native Tonemapper is installed without its EFB tablet app: your Community folder wasn\'t found. Start the sim once, then press Update for this game.'));
        await toneMapperMod.installToneMapper({ release, exeDir: fresh.review.exeDir, community, appsFile: toneApps, onStep: toneStep }).catch(async (error) => {
          if (!(await toneMapperMod.toneMapperState(fresh.review.exeDir).catch(() => null))?.byOptiShade) throw error;
          toneStep('prepare', 'skipped', error.message);
          warnings.push(t('{part} is installed, but its shaders couldn\'t be prepared yet: {error} Press Play in OptiShade and they are prepared before the sim starts.', { part: toneMapperMod.TONE_MAPPER_NAME, error: error.message }));
        });
      } catch (error) {
        toneStep('install', 'skipped', error.message);
        warnings.push(t('{part} couldn\'t be installed: {error}', { part: toneMapperMod.TONE_MAPPER_NAME, error: error.message }));
      }
    } else if (fresh.review.toneMapperInstalled && !fresh.review.toneMapperWanted) {
      await toneMapperMod.removeToneMapper({ exeDir: fresh.review.exeDir, appsFile: toneApps }).catch((error) => warnings.push(t('{part} couldn\'t be removed: {error}', { part: toneMapperMod.TONE_MAPPER_NAME, error: error.message })));
    }
    send('files', 'done', tn('{count} files', '{count} files', fresh.files.length));
    const startName = includedLooks().find((look) => look.id === fresh.review.startLook)?.displayName || null;
    return { result: { status: result.status, changed: result.changed, warnings, first: !before, startLook: startName, parts: { looks: fresh.review.imageEffects, neural: fresh.review.dlss5Chosen, optimfg: fresh.review.optimfgChosen, optimfgFollows: fresh.review.optimfgFollows, upscaling: fresh.game.plan.components.upscaling?.state === 'available' } } };
  }
  const progressTo = (sender) => (id, state, detail) => { if (!sender.isDestroyed()) sender.send('install:progress', { id, state, detail }); };

  handle('install:apply', (payload, event) => guarded(async () => {
    const done = await applyReviewed(payload, progressTo(event.sender), event.sender);
    return done.changed === true && done.reason ? done : { ...done, library: await library.refresh() };
  }));

  // ---- Games with older parts, updated together ------------------------------
  async function modelOf(game) {
    return game?.plan?.components?.neural?.state === 'available' ? neuralModel.modelFor(game.plan.components.neural.detail) : null;
  }

  async function updateCheck() {
    const models = new Map();
    for (const game of (await library.getPlanned())?.games || []) models.set(game.installKey, await modelOf(game));
    return createUpdateCheck({
      runtimesDir,
      fetchedRuntimesDir,
      ownModel: await dlss5File.readDlss5File(dlss5Dir),
      modelFor: (game) => (game ? models.get(game.installKey) : null),
      ownDlss: await ownDlssFiles.readOwnDlssFiles(fetchedRuntimesDir),
      chosenDlss: await dlssVersions.readChosenDlssVersion(fetchedRuntimesDir),
      ownAddons: await ownAddons.listOwnAddons(ownAddonsDir),
    });
  }

  // Games a review has just found nothing to change in, by what was thought to be older there.
  const settled = new Map();
  /** Installed games with older parts: [{id, name, parts, addons}]; addons false: OptiShade's own files only. */
  async function gamesBehind({ addons = true } = {}) {
    const check = await updateCheck();
    const out = [];
    for (const game of (await library.getPlanned())?.games || []) {
      if (!game.installed) continue;
      const receipt = await installer.readReceipt(game.installKey);
      if (!receipt) continue;
      const parts = check(receipt, game);
      if (addons) for (const [id, role, name] of [['glassFix', 'glass-cockpit-fix', 'GlassFix'], ['atmosphere', 'atmosphere-mod', 'AtmosphereMod']]) {
        const file = receipt.files.find((item) => item.role === role);
        if (!file || !updateStateFile) continue;
        const releases = await releasesFor(id);
        const have = await addonUpdates.installedVersion(id, file.sha256, { stateFile: updateStateFile, fetchedRuntimesDir });
        if (have && addonUpdates.compareVersions(releases[0].version, have) > 0) parts.push(`${name} ${releases[0].version}`);
      }
      if (parts.length && settled.get(game.id) !== parts.join('|')) out.push({ id: game.id, installKey: game.installKey, name: game.name, parts });
    }
    return out;
  }
  handle('install:behind', async () => ({ games: await gamesBehind() }));

  const savedChoices = (game) => ({ offlineOnly: game.installed.offlineOnly, effectsChoice: game.installed.sharedEffects ? 'alongside' : undefined });
  // "Update all": every game's exact changes, with the choices it already has.
  handle('install:review-updates', async ({ gameIds }) => {
    const before = new Map((await gamesBehind()).map((game) => [game.id, game.parts.join('|')]));
    const ids = Array.isArray(gameIds) ? gameIds.map(String).slice(0, 200) : [...before.keys()];
    const games = [];
    for (const id of ids) {
      const game = await getPlannedGame(id);
      if (!game?.installed) continue;
      try {
        const { review: found } = await review({ gameId: id, ...savedChoices(game) });
        if (found.needsChoice || found.needsSetAside || found.needsAntiCheatAgreement) { games.push({ id, name: game.name, problem: found.headline, changes: [] }); continue; }
        const changes = found.actions.filter((item) => !['keep', 'release'].includes(item.action)).map((item) => ({ path: item.path, action: item.action }));
        const problem = found.running ? t('It\'s running. Close it first.') : found.conflicts.length ? t('Files in the way: {files}', { files: found.conflicts.join(', ') }) : found.needsAdmin ? t('Run OptiShade as administrator to update this game.') : found.cannotWrite || null;
        if (!changes.length && !problem && before.has(id)) settled.set(id, before.get(id));
        games.push({ id, name: game.name, folder: found.exeDir, fingerprint: found.fingerprint, notes: [found.optimfgProblem, ...(found.optimfgFellBack ? found.optimfgNotes : [])].filter(Boolean), offlineOnly: found.offlineOnly, changes, downloads: found.downloads, problem });
      } catch (error) {
        games.push({ id, name: game.name, problem: error.message, changes: [] });
      }
    }
    return { games };
  });

  handle('install:apply-updates', ({ games }, event) => guarded(async () => {
    const results = [];
    for (const item of (Array.isArray(games) ? games : []).slice(0, 200)) {
      const game = await getPlannedGame(String(item.id));
      if (!game?.installed) continue;
      const label = progressTo(event.sender);
      label('game', 'running', game.name);
      try {
        const done = await applyReviewed({ gameId: game.id, fingerprint: String(item.fingerprint), ...savedChoices(game) }, label, event.sender);
        if (done.reason) results.push({ name: game.name, ok: false, error: done.reason });
        else results.push({ name: game.name, ok: true, warnings: done.result.warnings });
      } catch (error) {
        results.push({ name: game.name, ok: false, error: error.message });
      }
      label('game', 'done', t('{done} of {total}', { done: results.length, total: games.length }));
    }
    return { results, library: await library.refresh() };
  }));

  // ---- A changed model or DLSS file, put in the games that use it straight away ------------
  // what: 'model' or 'dlss'. Only those files change; everything else in the game stays as it is.
  async function swapFiles(what, receipt, game) {
    const roles = what === 'model' ? ['dlss5-file'] : ['nvidia-dlss'];
    const had = receipt.files.filter((file) => roles.includes(file.role));
    if (!had.length) return [];
    if (what === 'model') {
      const own = await dlss5File.readDlss5File(dlss5Dir);
      const model = own ? null : await modelOf(game);
      if (!own && !model) return [];
      return had.map((file) => ({ path: file.path, kind: 'runtime', role: file.role, source: own ? own.path : neuralModel.neuralModelPath(fetchedRuntimesDir, model), size: own ? own.size : model.bytes, sha256: own ? own.sha256 : model.sha256, model }));
    }
    const own = await ownDlssFiles.readOwnDlssFiles(fetchedRuntimesDir);
    const chosen = await dlssVersions.readChosenDlssVersion(fetchedRuntimesDir);
    const gameFiles = await dlssVersions.gameDlssFiles(fetchedRuntimesDir, game.installKey);
    const out = [];
    for (const file of had) {
      const name = path.posix.basename(file.path);
      const source = own[name]?.path || gameFiles[name] || chosen?.files?.[name] || null;
      if (source) out.push({ path: file.path, kind: 'runtime', role: file.role, source, size: (await fsp.stat(source)).size, sha256: await nvidiaRuntime.hashFile(source) });
      else {
        const pinned = nvidiaRuntime.pinnedDlssFile(fetchedRuntimesDir, name);
        if (pinned) out.push({ path: file.path, kind: 'runtime', role: file.role, source: pinned.path, size: pinned.bytes, sha256: pinned.sha256, pinned: true });
      }
    }
    return out;
  }

  // Which installed games would change, and which can right now.
  async function swapPlan(what) {
    const games = [];
    for (const game of (await library.getPlanned())?.games || []) {
      if (!game.installed) continue;
      const receipt = await installer.readReceipt(game.installKey);
      if (!receipt) continue;
      const files = (await swapFiles(what, receipt, game)).filter((file) => receipt.files.find((item) => item.path === file.path)?.sha256 !== file.sha256);
      if (files.length) games.push({ game, files, running: await isGameRunning(game.exePath) });
    }
    return games;
  }
  const SWAPS = new Set(['model', 'dlss']);
  handle('swap:review', async ({ what }) => {
    if (!SWAPS.has(what)) throw new Error(t('Unknown component.'));
    return { games: (await swapPlan(what)).map(({ game, files, running }) => ({ id: game.id, name: game.name, folder: path.dirname(game.exePath), files: files.map((file) => file.path), running })) };
  });
  handle('swap:apply', ({ what, gameIds }, event) => guarded(async () => {
    if (!SWAPS.has(what)) throw new Error(t('Unknown component.'));
    const ids = new Set((Array.isArray(gameIds) ? gameIds : []).map(String));
    const send = progressTo(event.sender);
    const results = [];
    for (const { game, files } of await swapPlan(what)) {
      if (!ids.has(game.id)) continue;
      try {
        if (await isGameRunning(game.exePath)) throw new Error(t('It\'s running. Close it, then use Updates.'));
        const model = files.find((file) => file.model)?.model;
        if (model) await neuralModel.ensureNeuralModel({ fetchedRuntimesDir, model, onStep: send });
        if (files.some((file) => file.pinned)) await nvidiaRuntime.ensureNvidiaRuntime({ fetchedRuntimesDir, streamline: false, onStep: send });
        send('files', 'running', game.name);
        const result = await installer.swap({ gameKey: game.installKey, files: files.map(({ model: _model, pinned: _pinned, ...file }) => file) });
        if (!['installed', 'unchanged'].includes(result.status)) throw Object.assign(new Error(result.error), { needsAdmin: result.needsAdmin });
        results.push({ name: game.name, ok: true, warnings: result.vanished?.length ? [t('Your antivirus removed the new file. Allow it in your antivirus quarantine (with Microsoft Defender: Windows Security > Protection history).')] : [] });
      } catch (error) {
        results.push({ name: game.name, ok: false, error: error.message, needsAdmin: Boolean(error.needsAdmin) });
      }
    }
    send('files', 'done', t('{done} of {total}', { done: results.filter((item) => item.ok).length, total: results.length }));
    return { results, library: await library.refresh() };
  }));

  // ---- One game's DLSS versions, on the NVIDIA page ------------------------------------------
  // What is in the game now (read from the files in its OptiShade\NVIDIA folder), what was picked, and NVIDIA's releases.
  const DLSS_LABELS = { 'nvngx_dlss.dll': N_('DLSS upscaling'), 'nvngx_dlssd.dll': N_('DLSS ray reconstruction'), 'nvngx_dlssg.dll': N_('DLSS frame generation') };
  handle('nvidia-dlss:game', async ({ gameId }) => {
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('This game isn\'t in your library.'));
    const receipt = game.installed ? await installer.readReceipt(game.installKey) : null;
    const inGame = new Map((receipt?.files || []).filter((file) => file.role === 'nvidia-dlss').map((file) => [path.posix.basename(file.path), file]));
    const picks = await dlssVersions.readGameDlss(fetchedRuntimesDir, game.installKey);
    const own = await ownDlssFiles.readOwnDlssFiles(fetchedRuntimesDir);
    const files = [];
    for (const name of dlssVersions.DLSS_NAMES) {
      const placed = inGame.get(name);
      const target = placed ? path.join(receipt.exeDir, ...placed.path.split('/')) : null;
      const version = target ? await ownDlssFiles.dlssFileVersion(target) : null;
      const changed = Boolean(target) && fsSync.existsSync(target) && (await nvidiaRuntime.hashFile(target)) !== placed.sha256;
      const backup = Boolean(target) && fsSync.existsSync(`${target}.dlsss`);
      files.push({ name, label: DLSS_LABELS[name] ? t(DLSS_LABELS[name]) : name, inGame: Boolean(placed), version, changed, swapper: backup, pick: picks[name] || 'default', own: own[name] ? { version: own[name].version || null } : null });
    }
    const versions = await dlssVersions.listDlssVersions().catch(() => null);
    return {
      installed: Boolean(receipt),
      hasDlssFiles: inGame.size > 0,
      running: Boolean(game.exePath) && (await isGameRunning(game.exePath)),
      pinned: dlssVersions.PINNED_DLSS_TAG,
      files,
      versions: versions || [],
      versionsError: versions ? null : t('Couldn\'t get NVIDIA\'s list of DLSS versions right now. Try again later.'),
    };
  });
  handle('nvidia-dlss:apply', ({ gameId, picks }, event) => guarded(async () => {
    const game = await getPlannedGame(String(gameId));
    if (!game?.installed) throw new Error(t('Install OptiShade in this game first.'));
    const clean = {};
    for (const name of dlssVersions.DLSS_NAMES) if (picks && typeof picks[name] === 'string') clean[name] = picks[name];
    const send = progressTo(event.sender);
    send('dlss-version', 'running', t('Getting the files from NVIDIA'));
    await dlssVersions.setGameDlss({
      fetchedRuntimesDir,
      gameKey: game.installKey,
      picks: clean,
      onProgress: (got, total) => send('dlss-version', 'running', t('{got} MB of {total} MB from NVIDIA', { got: Math.round(got / 1048576), total: Math.round(total / 1048576) })),
    });
    send('dlss-version', 'done', t('Checked'));
    // Straight into the game when it is closed; otherwise with its next Update.
    const receipt = await installer.readReceipt(game.installKey);
    const files = receipt ? await swapFiles('dlss', receipt, game) : [];
    const changes = files.filter((file) => receipt.files.find((item) => item.path === file.path)?.sha256 !== file.sha256);
    if (!changes.length) return { applied: true, changed: 0 };
    if (await isGameRunning(game.exePath)) return { applied: false, changed: changes.length, reason: 'running' };
    if (changes.some((file) => file.pinned)) await nvidiaRuntime.ensureNvidiaRuntime({ fetchedRuntimesDir, streamline: false, onStep: send });
    send('files', 'running', game.name);
    const result = await installer.swap({ gameKey: game.installKey, files: changes.map(({ model: _model, pinned: _pinned, ...file }) => file) });
    if (!['installed', 'unchanged'].includes(result.status)) throw Object.assign(new Error(result.error), { needsAdmin: result.needsAdmin });
    send('files', 'done', game.name);
    return { applied: true, changed: changes.length, library: await library.refresh() };
  }));

  // ---- The user's own add-on files ---------------------------------------------------------
  const addonGames = async (file) => (await installer.listInstalled()).filter((receipt) => receipt.files.some((item) => item.role === 'own-addon' && path.posix.basename(item.path).toLowerCase() === file.toLowerCase()));
  handle('own-addons:list', async () => ({ addons: await Promise.all((await ownAddons.listOwnAddons(ownAddonsDir)).map(async ({ path: _path, ...item }) => ({ ...item, games: (await addonGames(item.file)).map((receipt) => receipt.gameName) }))) }));
  handle('own-addons:add', async () => {
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose your add-on files'),
      filters: [{ name: t('Add-ons'), extensions: ['addon64', 'addon32', 'addon'] }],
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    });
    if (picked.canceled || !picked.filePaths.length) return { cancelled: true, added: [], refused: [] };
    return ownAddons.addOwnAddons(ownAddonsDir, picked.filePaths);
  });
  // Add-on files dropped on the window. Only existing .addon64/.addon32/.addon files are passed on;
  // each is then checked exactly as a picked one (a DLL of the bitness its name says, not OptiShade's own).
  handle('own-addons:add-paths', async ({ paths }) => ownAddons.addDroppedAddons(ownAddonsDir, paths));
  handle('own-addons:remove', async ({ file }) => {
    const name = String(file);
    const games = await addonGames(name);
    if (games.length) throw new Error(t('It\'s in {games}. Remove it there first.', { games: games.map((receipt) => receipt.gameName).join(', ') }));
    await ownAddons.removeOwnAddon(ownAddonsDir, name);
    return {};
  });

  // ---- Removing OptiShade from every game (the launcher stays) -------------------------------
  handle('install:uninstall-all-review', async () => {
    const games = [];
    for (const receipt of await installer.listInstalled()) {
      games.push({ key: receipt.gameKey, name: receipt.gameName, folder: receipt.exeDir, files: receipt.files.length, running: Boolean(receipt.exeName) && (await isGameRunning(path.join(receipt.exeDir, receipt.exeName))) });
    }
    return { games, nvidia: nvidia ? (await nvidia.list()).length : 0 };
  });
  handle('install:uninstall-all', ({ keys, keepSettings, nvidiaBack }, event) => guarded(async () => {
    const wanted = new Set((Array.isArray(keys) ? keys : []).map(String));
    const send = progressTo(event.sender);
    const results = [];
    for (const receipt of await installer.listInstalled()) {
      if (!wanted.has(receipt.gameKey)) continue;
      send('files', 'running', receipt.gameName);
      const running = receipt.exeName && (await isGameRunning(path.join(receipt.exeDir, receipt.exeName)));
      const result = running ? { status: 'failed', error: t('It\'s running. Close it and try again.') } : await installer.uninstall({ gameKey: receipt.gameKey, keepSettings: Boolean(keepSettings) });
      const ok = !['failed', 'unavailable'].includes(result.status);
      const problems = ok ? await dropToneMapper(receipt.exeDir) : [];
      results.push({ name: receipt.gameName, ok, error: ok ? null : result.error, needsAdmin: Boolean(result.needsAdmin), kept: (result.kept || []).map((item) => item.path), restored: result.restored || [], problems });
    }
    send('files', 'done', t('{done} of {total}', { done: results.filter((item) => item.ok).length, total: results.length }));
    const planned = await library.refresh();
    if (!planned.games.some((game) => game.installed?.atmosphere)) await dropEfbApp(null).catch(() => {});
    const driver = nvidiaBack && nvidia ? await nvidia.restore().then(() => null, (error) => error.message) : null;
    return { results, driver, library: planned };
  }));

  // Out of a game with OptiShade; what stopped it, in words, when it couldn't go.
  const dropToneMapper = (exeDir) => toneMapperMod.removeToneMapper({ exeDir, appsFile: toneApps, keepSettings: true })
    .then(() => [], (error) => [t('{part} couldn\'t be removed: {error}', { part: toneMapperMod.TONE_MAPPER_NAME, error: error.message })]);

  // AtmosphereMod's EFB app and the shaders OptiShade built go with the last game that has AtmosphereMod. Your
  // tunables.ini and presets stay.
  async function dropEfbApp(gameId) {
    const others = gameId !== null && (await library.getPlanned())?.games.some((item) => item.id !== gameId && item.installed?.atmosphere);
    if (others) return;
    const record = await fsp.readFile(efbRecordFile, 'utf8').then(JSON.parse).catch(() => null);
    await atmosphereMod.removeEfbApp(record);
    await fsp.rm(efbRecordFile, { force: true });
    await atmosphereMod.removeAtmosphereBuild().catch(() => null);
  }

  // Offline only by a swapped anti-cheat launcher: still OptiShade's copy of the game's current EXE? Read when the
  // game's page opens, so a launcher Steam put back (an update, Verify files) is said before anyone plays.
  handle('install:offline-check', async ({ gameId }) => {
    const game = await getPlannedGame(String(gameId));
    const receipt = game ? await installer.readReceipt(game.installKey) : null;
    const aside = receipt?.offlineOnly ? (game.antiCheatKnown?.offlineAside || []) : [];
    if (aside.length) {
      const back = aside.filter((file) => fsSync.existsSync(path.join(receipt.exeDir, file)));
      return back.length ? { state: 'files-back', launcher: back.join(', ') } : { state: 'ok' };
    }
    const swapped = receipt?.offlineOnly ? (receipt.files || []).find((file) => file.role === 'offline-launcher') : null;
    if (!swapped) return { state: 'none' };
    const hashOf = (file) => new Promise((resolve) => {
      const hash = require('node:crypto').createHash('sha256');
      fsSync.createReadStream(file).on('error', () => resolve(null)).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
    });
    const launcherNow = await hashOf(path.join(receipt.exeDir, swapped.path));
    const exeNow = await hashOf(game.exePath);
    if (launcherNow !== swapped.sha256 && launcherNow !== exeNow) return { state: 'launcher-back', launcher: swapped.path };
    if (launcherNow !== exeNow) return { state: 'game-updated', launcher: swapped.path };
    return { state: 'ok', launcher: swapped.path };
  });

  handle('install:verify', async ({ gameId }) => {
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const state = await installer.verify(game.installKey);
    return { verify: { installed: state.installed, healthy: state.healthy, files: state.files.map(({ path: filePath, kind, state: fileState }) => ({ path: filePath, kind, state: fileState })) } };
  });

  handle('install:repair', (payload) => guarded(async () => {
    const fresh = await review({ ...payload, optimfg: undefined });
    if (fresh.review.needsChoice || fresh.review.needsSetAside || fresh.review.needsAntiCheatAgreement) throw new Error(fresh.review.headline);
    if (fresh.review.running) throw new Error(t('Close {game} before repairing.', { game: fresh.game.name }));
    // A part whose files aren't on this PC any more and can't be downloaded now doesn't stop the rest being repaired.
    const missing = new Set(fresh.files.filter((file) => file.source && !fsSync.existsSync(file.source)).map((file) => file.role).filter((role) => !fresh.review.inPlace.includes(role)));
    if (missing.has('upscaler-library')) await upscalerLibraries.ensureUpscalerLibraries({ fetchedRuntimesDir }).then(() => missing.delete('upscaler-library'), () => {});
    if (missing.has('dlss5-file')) await neuralModel.ensureNeuralModel({ fetchedRuntimesDir, model: neuralModel.modelFor(fresh.game.plan.components.neural.detail) }).then(() => missing.delete('dlss5-file'), () => {});
    if (missing.has('nvidia-dlss') || missing.has('nvidia-streamline')) await nvidiaRuntime.ensureNvidiaRuntime({ fetchedRuntimesDir, streamline: fresh.review.nvidiaFrameGeneration && !fresh.review.nvidiaStreamlineKept }).then(() => { missing.delete('nvidia-dlss'); missing.delete('nvidia-streamline'); }, () => {});
    if (missing.has('dlssg-compat')) await dlssgCompat.ensureDlssgCompat({ fetchedRuntimesDir }).then(() => missing.delete('dlssg-compat'), () => {});
    const before = await installer.readReceipt(fresh.game.installKey);
    const files = [...fresh.files.filter((file) => !missing.has(file.role)), ...(before?.files || []).filter((file) => missing.has(file.role)).map((file) => ({ ...file, carried: true }))];
    // A repair doesn't put the full tone mapper in, so a single-file one stays until the next update does.
    if (fresh.review.toneMapperLone && !files.some((file) => toneMapperMod.loneCopy({ files: [file] }))) files.push(...toneMapperMod.loneFiles(before));
    for (const id of fresh.review.sharedEffects ? [] : fresh.review.effectPacks) await effectsLibrary.ensureLibrary({ runtimesDir, libraryDir, only: [id] }).catch(() => {});
    const result = await installer.repair({ gameKey: fresh.game.installKey, gameName: fresh.game.name, exeName: path.basename(fresh.game.exePath), files, plan: fresh.game.plan, choices: choicesOf(fresh.review) });
    if (result.status !== 'installed') throw Object.assign(new Error(result.error), { needsAdmin: result.needsAdmin });
    return { result: { status: 'repaired' }, library: await library.refresh() };
  }));

  handle('install:uninstall', ({ gameId, keepSettings, nvidiaBack }) => guarded(async () => {
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} before removing OptiShade.', { game: game.name }));
    const hadAtmosphere = Boolean(game.installed?.atmosphere);
    const result = await installer.uninstall({ gameKey: game.installKey, keepSettings: Boolean(keepSettings) });
    if (['failed', 'unavailable'].includes(result.status)) throw Object.assign(new Error(result.error), { needsAdmin: result.needsAdmin });
    // FS24 Native Tonemapper OptiShade installed goes with it (its settings and presets stay); one its own installer put
    // there is left alone.
    const problems = await dropToneMapper(path.dirname(game.exePath));
    if (hadAtmosphere) await dropEfbApp(game.id);
    const driver = nvidiaBack && nvidia ? await nvidia.restore([game.exePath]).then(() => null, (error) => error.message) : null;
    return { result: { driver, status: result.status, removed: result.removed?.length || 0, kept: result.kept || [], problems, restored: result.restored || [], notPutBack: (result.notPutBack || []).map((item) => item.path) }, library: await library.refresh() };
  }));

  // Effect packs in the shared library. Every game with Image Effects reads the whole library, so a pack is
  // in it or not; a pack that a game's look uses can't be taken out from under it.
  async function packUsers() {
    const users = {};
    for (const receipt of await installer.listInstalled()) {
      if (receipt.sharedEffects || receipt.imageEffects === false) continue;
      (users.standard = users.standard || []).push(receipt.gameName);
      for (const look of includedLooks().filter((item) => receipt.files.some((file) => file.role === `included-look:${item.id}`))) {
        for (const id of look.effectPacks || []) (users[id] = users[id] || []).push(t('{look} in {game}', { look: look.displayName, game: receipt.gameName }));
      }
    }
    return users;
  }
  handle('packs:list', async () => {
    const missing = new Map((await effectsLibrary.missingPackSizes({ runtimesDir, libraryDir })).map((item) => [item.id, item]));
    const users = await packUsers();
    return { packs: effectPackList().map((pack) => ({ id: pack.id, name: pack.name, role: pack.role, inLibrary: !missing.has(pack.id), downloadMb: missing.has(pack.id) ? Math.round(missing.get(pack.id).bytes / 1048576 * 10) / 10 : 0, usedBy: [...new Set(users[pack.id] || [])] })).concat((await effectFinder.foundPacks(libraryDir)).map((pack) => ({ id: pack.id, name: pack.name, role: t('Found for your looks'), found: true, inLibrary: true, downloadMb: 0, usedBy: [] }))) };
  });
  // Games whose looks turn on an effect of a collection that was found for them.
  async function foundUsers(pack) {
    const files = new Set(pack.files.map((file) => path.posix.basename(file).toLowerCase()));
    const users = [];
    for (const receipt of await installer.listInstalled()) {
      if (receipt.sharedEffects || receipt.imageEffects === false) continue;
      const inventory = await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir }).catch(() => null);
      if (inventory?.usedByLooks.some((item) => files.has(item.file.toLowerCase()))) users.push(receipt.gameName);
    }
    return users;
  }
  handle('packs:add', ({ packId }) => guarded(async () => {
    const id = effectPackList().find((pack) => pack.id === String(packId))?.id;
    if (!id) throw new Error(t('Pack not found.'));
    // Added on purpose: effect files removed from it one by one come back too.
    const result = await effectsLibrary.ensureLibrary({ runtimesDir, libraryDir, only: [id], restore: true });
    return { downloaded: result.downloaded + result.copied };
  }));
  handle('packs:remove', ({ packId }) => guarded(async () => {
    const found = (await effectFinder.foundPacks(libraryDir)).find((pack) => pack.id === String(packId));
    if (found) {
      const games = await foundUsers(found);
      if (games.length) throw new Error(t('Looks in {games} still use it.', { games: games.join(', ') }));
      return effectsLibrary.removeFromLibrary(libraryDir, found.id);
    }
    const id = effectPackList().find((pack) => pack.id === String(packId))?.id;
    if (!id) throw new Error(t('Pack not found.'));
    const users = (await packUsers())[id];
    if (users?.length) throw new Error(t('It\'s still used by {users}.', { users: [...new Set(users)].join(', ') }));
    return effectsLibrary.removeFromLibrary(libraryDir, id);
  }));

  // The FX tab: effects in one installed game, read only. The folder comes from
  // OptiShade's own install receipt, never from the renderer.
  handle('effects:inventory', async ({ gameId }) => {
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found. Rescan the library and try again.'));
    const receipt = await installer.readReceipt(game.installKey);
    if (!receipt) throw new Error(t('OptiShade isn\'t installed in {game}.', { game: game.name }));
    if (receipt.sharedEffects) return { inventory: { sharedEffects: true } };
    return { inventory: await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir }) };
  });

  // An effect file the user added (in the game's Shaders or the library's Added folder), to the Recycle Bin. Only a file
  // the inventory lists as theirs, found again here: the window names it, never a path.
  handle('effects:remove-added', ({ gameId, file, folder }) => guarded(async () => {
    const { receipt } = await installedGame(gameId);
    if (receipt.sharedEffects) throw new Error(t('Effect not found.'));
    const inventory = await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir });
    const item = inventory.yours.find((one) => one.file === String(file) && one.folder === String(folder ?? ''));
    if (!item) throw new Error(t('Effect not found.'));
    const root = item.library ? path.join(libraryDir, 'Shaders', effectsLibrary.ADDED_FOLDER) : path.join(receipt.exeDir, 'OptiShade', 'Shaders');
    const sub = item.library ? (item.folder === `Library/${effectsLibrary.ADDED_FOLDER}` ? '' : item.folder.replace(/^Library\//, '')) : item.folder;
    const target = path.resolve(root, ...sub.split('/').filter(Boolean), item.file);
    if (!target.toLowerCase().startsWith(`${path.resolve(root).toLowerCase()}${path.sep}`)) throw new Error(t('Effect not found.'));
    await shell.trashItem(target);
    return { removed: item.file };
  }));

  // Every effect any game's looks turn on (the library is shared, so all of them count), lower-case file names.
  async function effectsInUse() {
    const used = new Set();
    for (const receipt of await installer.listInstalled()) {
      if (receipt.sharedEffects || receipt.imageEffects === false) continue;
      const inventory = await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir }).catch(() => null);
      for (const item of inventory?.usedByLooks || []) used.add(item.file.toLowerCase());
    }
    return used;
  }
  // Pack effect files in the library that no look in any game uses.
  async function unusedEffects() {
    const used = await effectsInUse();
    const library = await effectsLibrary.readLibrary(libraryDir);
    const removed = new Set(library.removed.map((item) => item.toLowerCase()));
    const names = new Map(effectPackList().map((pack) => [pack.id, pack.name]));
    const list = [];
    for (const [pack, entry] of Object.entries(library.packs)) {
      for (const file of entry.files || []) {
        const name = path.posix.basename(file.path);
        if (!/\.fx$/i.test(name) || removed.has(file.path.toLowerCase()) || used.has(name.toLowerCase())) continue;
        list.push({ pack, packName: names.get(pack) || pack, file: name });
      }
    }
    return list;
  }
  handle('effects:unused', async () => ({ unused: await unusedEffects() }));
  handle('effects:remove-unused', () => guarded(async () => {
    const unused = await unusedEffects();
    for (const item of unused) await effectsLibrary.removeLibraryFile(libraryDir, item.pack, item.file);
    return { removed: unused.length };
  }));
  // One effect file of a pack, out of the library (and kept out), when the user doesn't want it.
  handle('effects:remove-library-file', ({ pack, file }) => guarded(async () => {
    if (!effectPackList().some((item) => item.id === String(pack))) throw new Error(t('Effect not found.'));
    return effectsLibrary.removeLibraryFile(libraryDir, String(pack), String(file));
  }));
  // Effect files the user removed that this game's looks turn on: put back from their packs.
  handle('effects:restore-needed', ({ gameId }) => guarded(async () => {
    const { receipt } = await installedGame(gameId);
    const inventory = await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir });
    const wanted = new Set(inventory.usedByLooks.filter((item) => item.from === 'missing').map((item) => item.file.toLowerCase()));
    const library = await effectsLibrary.readLibrary(libraryDir);
    const back = new Set();
    const packs = new Set();
    for (const [pack, entry] of Object.entries(library.packs)) {
      for (const file of entry.files || []) {
        if (library.removed.some((item) => item.toLowerCase() === file.path.toLowerCase()) && wanted.has(path.posix.basename(file.path).toLowerCase())) { back.add(file.path.toLowerCase()); packs.add(pack); }
      }
    }
    if (back.size) {
      await effectsLibrary.writeLibrary(libraryDir, { ...library, removed: library.removed.filter((item) => !back.has(item.toLowerCase())) });
      await effectsLibrary.ensureLibrary({ runtimesDir, libraryDir, only: [...packs] });
    }
    return { restored: back.size };
  }));

  // Effects the game's looks need and don't have, and where they can be fetched from. Only looked up here.
  async function missingEffects(gameId) {
    const { game, receipt } = await installedGame(gameId);
    if (receipt.sharedEffects) throw new Error(t('{game} uses your own effects mod, so its effects come from that mod.', { game: game.name }));
    const inventory = await readEffectsInventory({ exeDir: receipt.exeDir, receipt, libraryDir });
    const missing = inventory.usedByLooks.filter((item) => item.from === 'missing').map((item) => ({ file: item.file, techniques: item.techniques, looks: item.looks }));
    // Headers an effect couldn't open the last time the game ran.
    for (const file of effectFinder.missingHeaders(inventory.failed)) missing.push({ file, techniques: [], looks: [] });
    return effectFinder.findEffects({ missing, runtimesDir });
  }
  handle('effects:find', async ({ gameId }) => {
    const found = await missingEffects(gameId);
    const packNames = new Map(effectPackList().map((pack) => [pack.id, pack.name]));
    return {
      effects: found.map((item) => ({
        file: item.file,
        looks: item.looks,
        from: item.pack ? packNames.get(item.pack) || item.pack : item.places.length ? t('Effects by {author}', { author: item.places[0].source.author }) : null,
      })),
    };
  });
  handle('effects:fetch', ({ gameId }, event) => guarded(async () => {
    const found = await missingEffects(gameId);
    return effectFinder.fetchEffects({ found, runtimesDir, libraryDir, onFile: (file) => event.sender.send('effects:fetching', { file }) });
  }));

  // The user's own DLSS 5 file: picked in Windows' dialog here, checked, and kept.
  // The user's own DLSS files (upscaling, ray reconstruction, frame generation), picked here.
  // Another DLSS version from NVIDIA's releases.
  handle('dlss-versions:list', async () => ({ versions: await dlssVersions.listDlssVersions(), chosen: (await dlssVersions.readChosenDlssVersion(fetchedRuntimesDir))?.tag || dlssVersions.PINNED_DLSS_TAG }));
  handle('dlss-versions:use', async ({ tag }, event) => {
    if (String(tag) === dlssVersions.PINNED_DLSS_TAG) {
      await dlssVersions.resetDlssVersion(fetchedRuntimesDir);
      return { tag: dlssVersions.PINNED_DLSS_TAG };
    }
    const result = await dlssVersions.useDlssVersion({
      fetchedRuntimesDir,
      tag: String(tag),
      onProgress: (got, total) => { if (!event.sender.isDestroyed()) event.sender.send('install:progress', { id: 'dlss-version', state: 'running', detail: t('{got} MB of {total} MB from NVIDIA', { got: Math.round(got / 1048576), total: Math.round(total / 1048576) }) }); },
    });
    return { tag: result.tag };
  });

  handle('nvidia-own:add', async () => {
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose your own DLSS files ({files})', { files: 'nvngx_dlss.dll, nvngx_dlssd.dll, nvngx_dlssg.dll' }),
      filters: [{ name: t('DLSS files'), extensions: ['dll'] }],
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    });
    if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
    return ownDlssFiles.addOwnDlssFiles(fetchedRuntimesDir, picked.filePaths);
  });
  handle('nvidia-own:remove', async ({ name }) => {
    await ownDlssFiles.removeOwnDlssFile(fetchedRuntimesDir, String(name));
    return {};
  });

  handle('dlss5:info', async () => ({ dlss5: await dlss5File.readDlss5File(dlss5Dir).then((info) => info && { version: info.version, from: info.from, addedAt: info.addedAt }) }));
  handle('dlss5:add', async () => {
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Choose your DLSS 5 file ({file})', { file: 'nvngx_dlssnr.dll' }),
      filters: [{ name: t('DLSS 5 file'), extensions: ['dll'] }],
      properties: ['openFile', 'dontAddToRecent'],
    });
    if (picked.canceled || !picked.filePaths[0]) return { dlss5: null, cancelled: true };
    const info = await dlss5File.addDlss5File(dlss5Dir, picked.filePaths[0]);
    return { dlss5: { version: info.version, from: info.from, addedAt: info.addedAt } };
  });
  handle('dlss5:remove', async () => {
    await dlss5File.removeDlss5File(dlss5Dir);
    return { dlss5: null };
  });

  // Keybinds: one installed game's shortcuts (menu, recovery, snapshot, look hot-swap).
  async function installedGame(gameId) {
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const receipt = await installer.readReceipt(game.installKey);
    if (!receipt) throw new Error(t('OptiShade isn\'t installed in {game}.', { game: game.name }));
    return { game, receipt };
  }

  handle('keys:read', async ({ gameId }) => {
    const { receipt } = await installedGame(gameId);
    return { shortcuts: await shortcuts.readShortcuts(receipt.exeDir) };
  });

  handle('keys:save', async ({ gameId, keys }) => {
    const { game, receipt } = await installedGame(gameId);
    // The menu saves its own choices when the game closes, which would undo these.
    if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} first, then save your shortcuts.', { game: game.name }));
    const clean = {};
    for (const name of ['menu', 'recovery', 'snapshot', 'lookSwap', 'neural', 'frameGen', 'fps', 'fpsCycle', 'navigation']) {
      const key = keys?.[name];
      clean[name] = key ? { vk: Number(key.vk), ctrl: Boolean(key.ctrl), shift: Boolean(key.shift), alt: Boolean(key.alt) } : null;
    }
    await shortcuts.writeShortcuts(receipt.exeDir, clean);
    return { shortcuts: await shortcuts.readShortcuts(receipt.exeDir) };
  });

  // ---- Installing your own looks and effect files (several at once) ------------
  // The user picks the files in Windows' own dialog here; the renderer never sends a path.
  // They go into the game's OptiShade folder as the user's files: OptiShade never
  // overwrites one of its own files, and a name that's taken gets " (2)".
  const IMPORT_LIMIT = 64 * 1024 * 1024;

  async function freeName(target) {
    if (!(await fsp.lstat(target).catch(() => null))) return target;
    const { dir, name, ext } = path.parse(target);
    for (let n = 2; n < 100; n += 1) {
      const next = path.join(dir, `${name} (${n})${ext}`);
      if (!(await fsp.lstat(next).catch(() => null))) return next;
    }
    throw new Error(t('Too many files called {file}.', { file: `${name}${ext}` }));
  }

  function ownedPaths(receipt) {
    return new Set(receipt.files.map((file) => path.join(receipt.exeDir, ...file.path.split('/')).toLowerCase()));
  }

  async function copyIn(source, target, owned) {
    const stat = await fsp.stat(source);
    if (!stat.isFile() || stat.size > IMPORT_LIMIT) return null;
    if (owned.has(target.toLowerCase())) target = await freeName(target);
    else target = await freeName(target);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(source, target);
    return target;
  }

  handle('effects:import-looks', async ({ gameId }) => {
    const { game, receipt } = await installedGame(gameId);
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Add looks to {game}', { game: game.name }),
      filters: [{ name: t('Looks (presets)'), extensions: ['ini', 'txt'] }],
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    });
    if (picked.canceled) return { added: [] };
    const owned = ownedPaths(receipt);
    const added = [];
    for (const file of picked.filePaths.slice(0, 200)) {
      const text = await fsp.readFile(file, 'utf8').catch(() => '');
      // A look lists its effects; anything else isn't a look.
      if (!/^\s*Techniques\s*=/im.test(text)) continue;
      const target = await copyIn(file, path.join(receipt.exeDir, 'OptiShade', 'Looks', path.basename(file).replace(/\.txt$/i, '.ini')), owned);
      if (target) added.push(path.basename(target));
    }
    return { added, skipped: picked.filePaths.length - added.length };
  });

  handle('effects:import-fx', async () => {
    const picked = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: t('Add effect files to your library (for every game)'),
      filters: [{ name: t('Effect files and packs'), extensions: ['fx', 'fxh', 'zip', 'png', 'jpg', 'jpeg', 'dds', 'bmp', 'tga'] }],
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    });
    if (picked.canceled) return { added: [] };
    // Effect files go in the shared library's Added folders, so every game has them.
    const owned = new Set();
    const optishade = libraryDir;
    const added = [];
    const place = async (file, folderName) => {
      const ext = path.extname(file).toLowerCase();
      const kind = ext === '.fx' || ext === '.fxh' ? 'Shaders' : ['.png', '.jpg', '.jpeg', '.dds', '.bmp', '.tga'].includes(ext) ? 'Textures' : null;
      if (!kind) return;
      const target = await copyIn(file, path.join(optishade, kind, effectsLibrary.ADDED_FOLDER, folderName, path.basename(file)), owned);
      if (target) added.push(path.relative(optishade, target).split(path.sep).join('/'));
    };
    for (const file of picked.filePaths.slice(0, 500)) {
      if (path.extname(file).toLowerCase() !== '.zip') {
        await place(file, '');
        continue;
      }
      // A zip: unpacked with Windows' own tar into a temporary folder, then its effect
      // files and textures are copied in under the zip's name.
      const work = await fsp.mkdtemp(path.join(fetchedRuntimesDir, '..', 'unzip-'));
      try {
        try {
          winTar.unpack({ zip: file, into: work });
        } catch {
          continue;
        }
        const folderName = path.basename(file, '.zip').replace(/[^\w .()-]/g, '').slice(0, 60) || 'Added';
        const walk = async (dir, depth) => {
          for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory() && depth < 8) await walk(full, depth + 1);
            else if (entry.isFile()) await place(full, folderName);
          }
        };
        await walk(work, 0);
      } finally {
        await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
      }
    }
    return { added, skipped: 0 };
  });

  // Opens one of OptiShade's own folders in a game in File Explorer. Only these
  // names are accepted, and the game folder comes from the install receipt.
  const OPEN_FOLDERS = new Set(['Looks', 'Shaders', 'Snapshots']);
  handle('effects:open-folder', async ({ gameId, folder }) => {
    if (!OPEN_FOLDERS.has(folder)) throw new Error(t('That folder can\'t be opened.'));
    const game = await getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const receipt = await installer.readReceipt(game.installKey);
    if (!receipt) throw new Error(t('OptiShade isn\'t installed in {game}.', { game: game.name }));
    const target = path.join(receipt.exeDir, 'OptiShade', folder);
    const stat = await fsp.lstat(target).catch(() => null);
    if (!stat?.isDirectory()) throw new Error(folder === 'Snapshots' ? t('No snapshots yet. Take one in game and the folder appears.') : t('The {folder} folder is missing. Use Check files in the Library.', { folder }));
    const failure = await shell.openPath(target);
    if (failure) throw new Error(failure);
    return {};
  });

  // Looks included with OptiShade, for the Image Effects page (no file contents).
  handle('looks:list', async () => ({
    looks: includedLooks().map(({ id, displayName, author, file, description, cover, effectPacks, games, gamesLabel, links }) => ({
      id, displayName, author, file, description, cover, effectPacks, games, gamesLabel, links: links.map((link) => ({ id: link.id, label: link.label })),
    })),
  }));

  // Opens a look's link (by id, never a URL from the renderer) in the user's browser.
  handle('looks:open-link', async ({ lookId, linkId }) => {
    const link = includedLooks().find((look) => look.id === lookId)?.links.find((item) => item.id === linkId);
    if (!link) throw new Error(t('Link not found.'));
    const url = new URL(link.url);
    if (url.protocol !== 'https:' || !LINK_HOSTS.has(url.hostname)) throw new Error(t('That link isn\'t allowed.'));
    await shell.openExternal(url.toString());
    return {};
  });

  return { installer, guarded, gamesBehind, onChanged: (listener) => { changed = listener; }, isBusy: () => busy };
}

module.exports = { registerInstallHandlers };
