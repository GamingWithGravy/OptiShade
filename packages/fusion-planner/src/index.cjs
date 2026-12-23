'use strict';

// Fusion planner: turns what was detected about a game and this PC into one
// install decision — loader file, which components can work, and conflicts.
// Pure function; it reads nothing and changes nothing.

const { routeFor, API_NAME } = require('./routes.cjs');
const { cardAbilities } = require('./card.cjs');
const { alongsideOption, INSERT, keyLabel } = require('./effects-choice.cjs');
const { t } = require('@optishade/i18n');

const COMPONENT_IDS = Object.freeze(['imageEffects', 'upscaling', 'optimfg', 'glassFix', 'atmosphere']);

// VR is out of OptiShade for now. Said on the VR card only; the notice about it is the team's message on Home, which can
// change without an update, rather than a warning on every game.
const notForVr = () => t('Not for VR yet: this version is made for playing on a monitor.');

/**
 * What anti-cheat a game has, from the files in its folder (features.antiCheatFound)
 * and OptiShade's list of games whose anti-cheat lives elsewhere (game.antiCheatKnown).
 * Offline play is offered only where the list says the game runs without it: the EXE OptiShade will use is that
 * offline EXE, or the game has its maker's own launch option that turns its anti-cheat off (GTA V's -nobattleye),
 * and no other anti-cheat was found. Play then starts the game with that option.
 */
function antiCheatFor(game) {
  const found = [...(game.features?.antiCheatFound || [])];
  const known = game.antiCheatKnown || null;
  if (known && !found.some((item) => item.id === known.id)) found.push({ id: known.id, name: known.name, evidence: t('known for {game}', { game: known.game }) });
  if (!found.length && game.features?.antiCheat) found.push({ id: 'unknown', name: t('Anti-cheat'), evidence: t('anti-cheat files') });
  if (!found.length) return null;
  const names = [...new Set(found.map((item) => item.name))].reduce((list, name) => (list ? t('{list} and {name}', { list, name }) : name), '');
  const evidence = found.map((item) => `${item.name}: ${item.folder ? t('{folder} folder', { folder: item.folder }) : item.evidence}`);
  const exe = String(game.exePath || '').split(/[\\/]/).pop().toLowerCase();
  const byArg = Boolean(known?.offlineArg && /^-[A-Za-z0-9_-]+$/.test(known.offlineArg) && found.every((item) => item.id === known.id));
  // The anti-cheat's own files, set aside: only where OptiShade's list says the game starts without them.
  const plainName = (name) => /^[A-Za-z0-9_. -]+\.(dll|exe)$/.test(String(name || ''));
  const aside = (known?.offlineAside || []).length && known.offlineAside.every(plainName) && found.every((item) => item.id === known.id) ? known.offlineAside : [];
  const offlineAllowed = byArg || Boolean(known?.offlineExe && exe === known.offlineExe.toLowerCase()) || aside.length > 0;
  const message = byArg
    ? t("This game uses {names}, which can ban your account for game mods online. Its maker's own launch option {arg} turns {names} off for single player, so you can install OptiShade for offline play only. OptiShade's Play button starts the game with {arg}. If you start it any other way, add {arg} to the game's launch options first. Online play won't work while it's off.", { names, arg: known.offlineArg })
    : offlineAllowed
    ? t('This game has {names}. {offline} You can install OptiShade for offline play only.', { names, offline: known.offline })
    : `${t("This game uses {names}, which can ban your account for game mods. OptiShade won't install here.", { names })}${known?.offline ? ` ${known.offline}` : ''}`;
  // Started directly, a Steam game's EXE asks Steam to start it again (through the protected launcher) unless
  // steam_appid.txt beside it names the game: the install writes that file.
  // The anti-cheat's own launcher beside the game's EXE (start_protected_game.exe): swapped for a copy of the game's EXE,
  // the original set aside and put back when OptiShade is removed. However the game is started (Steam, a shortcut,
  // OptiShade), its anti-cheat can't run with OptiShade in it. Only names OptiShade's list gives, file names only.
  const launcher = offlineAllowed && !byArg && !aside.length && /^[A-Za-z0-9_. -]+\.exe$/.test(String(known?.launcher || '')) && known.launcher.toLowerCase() !== exe ? known.launcher : null;
  const steamAppId = offlineAllowed && !byArg && !launcher && !aside.length && /^\d+$/.test(String(known?.steamAppId || '')) ? String(known.steamAppId) : null;
  return { providers: found.map(({ id, name }) => ({ id, name })), evidence, offlineAllowed, offline: known?.offline || null, launchArgs: byArg ? [known.offlineArg] : [], ...(steamAppId ? { steamAppId } : {}), ...(launcher ? { swap: { launcher, exePath: String(game.exePath) } } : {}), ...(aside.length ? { swap: { aside: [...aside] } } : {}), message };
}

function component(state, reason, detail = null) {
  return { state, reason, detail }; // state: available | unavailable | later | conflict
}

function upscalingTechs(features, card) {
  return features.dlss || features.fsr || features.xess ? card.upscalers : [];
}

/**
 * GlassFix by IFreemz: an effects runtime add-on for Microsoft Flight Simulator
 * 2024 only, so it needs OptiShade's own effects runtime (Image Effects) there.
 */
// Microsoft Flight Simulator 2024: its EXE, or its EXE beside the one the game was added with by hand (the scan says).
function isMsfs2024(game) {
  return String(game.exePath || '').split(/[\\/]/).pop().toLowerCase() === 'flightsimulator2024.exe' || Boolean(game.features?.msfs2024);
}

function planGlassFix({ game, sharedEffects }) {
  if (!isMsfs2024(game)) return component('unavailable', t('For Microsoft Flight Simulator 2024 only.'));
  if (sharedEffects) return component('unavailable', t("Needs OptiShade's Image Effects, but this game uses your own effects mod."));
  return component('available', t('Sharper glass cockpit screens with DLSS and FSR. Needs Image Effects.'));
}

/**
 * AtmosphereMod by tomwhoca: an effects runtime add-on for Microsoft Flight
 * Simulator 2024 on DirectX 12, so it needs OptiShade's own Image Effects there.
 */
function planAtmosphere({ game, api, sharedEffects }) {
  if (!isMsfs2024(game)) return component('unavailable', t('For Microsoft Flight Simulator 2024 only.'));
  if (api !== 'dx12') return component('unavailable', t('Needs the sim set to DirectX 12.'));
  if (sharedEffects) return component('unavailable', t("Needs OptiShade's Image Effects, but this game uses your own effects mod."));
  return component('available', t('Realistic haze, sky and cloud lighting. Needs Image Effects. Its shaders are built on your PC, which takes several minutes.'));
}

/**
 * FS24 Native Tonemapper (Microsoft Flight Simulator 2024): the user installs it with its own installer, beside the
 * game EXE, where it keeps its settings, presets and prepared shaders. OptiShade never ships it; its effects runtime
 * loads it from there (file-set.cjs), with Image Effects off too. Found only by its file in the game folder.
 */
function planToneMapper(plan, { game, companions, full }) {
  const found = companions.find((item) => item.owner === 'tone-mapper');
  const ownCopy = (game.installed?.ownAddons || []).some((file) => /^fs24nativetonemapper\.addon64$/i.test(file));
  if (!isMsfs2024(game) || !full) return;
  // Named for the effects runtime in every install with OptiShade's own, so one installed later runs too: the tone
  // mapper, and AtmosphereMod from its own installer (never beside OptiShade's copy: one of each name is loaded).
  if (!plan.sharedEffects) plan.gameFolderAddons = ['FS24NativeTonemapper.addon64', 'AtmosphereMod.addon64'];
  if (found) {
    plan.toneMapper = { file: found.file, version: found.version || null };
    if (plan.sharedEffects) plan.notes.push(t('FS24 Native Tonemapper is installed in this game. Your own effects mod loads it, as before.'));
    else if (found.version) plan.notes.push(t('FS24 Native Tonemapper {version} is installed in this game. OptiShade runs it where its own installer put it, also with Image Effects off.', { version: found.version }));
    else plan.notes.push(t('FS24 Native Tonemapper is installed in this game. OptiShade runs it where its own installer put it, also with Image Effects off.'));
    const camera = companions.find((item) => item.owner === 'camera-mod');
    if (camera) plan.notes.push(t('{file} is installed too. FS24 Native Tonemapper has the same camera controls built in, and its author advises using only one of them.', { file: camera.file }));
  }
  if (ownCopy) plan.notes.push(t('FS24 Native Tonemapper is one of your own add-ons in the OptiShade folder. Its prepared shaders and settings belong beside the game EXE: install it with its own installer and remove it from your add-ons.'));
}

/**
 * OptiMFG has two routes:
 *  - DLSS MFG: NVIDIA RTX 40 or 50 in a game that ships DLSS Frame Generation
 *    (RTX 50 runs it natively and OptiMFG adds the controls; RTX 40 is unlocked by
 *    OptiMFG). RTX 20 and 30 cards can't run DLSS Frame Generation, so they get XeSS.
 *  - XeMFG: any NVIDIA, AMD or Intel card, through the upscaling runtime's
 *    frame generation output, in a DX12 game the upscaling runtime can drive.
 *  - XeMFG in Vulkan games without an upscaler (experimental): the game gives no motion
 *    or depth, so frames are made from the finished picture (and motion estimated in it
 *    while neural rendering runs). Never ticked by itself.
 *  - XeMFG in DirectX 11 games with an upscaler (experimental). Never ticked by itself.
 *  - XeMFG in DirectX 12 games without an upscaler (experimental), from the picture OptiShade's neural rendering
 *    feed prepares (as in X-Plane 12): only while neural rendering runs. Never ticked by itself.
 */
function planOptiMfg({ api, game, features, card, framegenMod, upscaling, feed }) {
  if (framegenMod) return component('conflict', t('Another frame generation mod is installed.'));
  if (api === 'vulkan' && game.bitness === 64 && !features.dlss && !features.fsr && !features.xess) {
    return component('available', t('XeSS Multi Frame Generation for Vulkan games (experimental). It works from the finished picture, so expect glitches around instruments, propellers and the HUD. Turn NVIDIA Smooth Motion off for this game.'), 'route:xemfg-vulkan');
  }
  // Fusion Engine shows a DirectX 11 game through DirectX 12, where XeSS makes the frames from the upscaler's inputs.
  if (api === 'dx11' && game.bitness === 64) {
    // A game that also runs in DirectX 12 with DLSS Frame Generation of its own (Microsoft Flight Simulator 2020): that
    // route is NVIDIA's own and the one to use. The DirectX 11 one stayed experimental and lost the card on a laptop.
    if (features.dlssFrameGeneration && ['native', 'unlocked'].includes(card.gameFrameGeneration)) {
      return component('unavailable', t('This game is set to DirectX 11, but its DLSS Frame Generation needs DirectX 12. Switch the game to DirectX 12 in its graphics settings, start it once, then press Update here to add OptiMFG.'));
    }
    if (upscaling?.state !== 'available') return component('unavailable', t("OptiMFG can't be added here: OptiShade found no DLSS, FSR or XeSS in this DirectX 11 game's files. If the game has frame generation of its own, it keeps working as it is."));
    return component('available', t("XeSS Multi Frame Generation for DirectX 11 games (experimental). Play in borderless or windowed mode, and turn on DLSS, FSR or XeSS in the game. Effects that use depth won't work with it."), 'route:xemfg-dx11');
  }
  // Vulkan games with NVIDIA's own frame generation (No Man's Sky): the unlocker's Vulkan path, which its author
  // calls experimental (no Dynamic, and some games take a change of multiplier only after a restart).
  if (api === 'vulkan' && game.bitness === 64 && features.dlssFrameGeneration && ['native', 'unlocked'].includes(card.gameFrameGeneration)) {
    return component('available', t("DLSS Multi Frame Generation for this Vulkan game on your RTX {series} series card (experimental). Dynamic isn't available, and some games only pick up a new multiplier after a restart. Turn on Frame Generation in the game first.", { series: card.series }), 'route:dlss-mfg-vulkan');
  }
  if (api === 'vulkan' && game.bitness === 64) return component('unavailable', t("OptiMFG doesn't work yet in Vulkan games with their own DLSS, FSR or XeSS. The game's own frame generation still works."));
  if (api !== 'dx12' || game.bitness !== 64) return component('unavailable', t('Needs a 64-bit DirectX 11, DirectX 12 or Vulkan game.'));
  // NVIDIA's older Streamline (before 2.4, Microsoft Flight Simulator 2020's 2.2.1) keeps its own frame generation: 2x
  // at most, which the game makes itself. OptiMFG can't raise it, and in its present it held the game's frames up.
  // RTX 20 and 30 cards: the community package sets its own count, so it is offered there too (not yet seen above 2x
  // with this Streamline).
  if (features.streamlineOld && features.dlssFrameGeneration && card.gameFrameGeneration === 'community') {
    return component('available', t("DLSS Frame Generation on your RTX {series} series card, through a community package (experimental). This game has an older version ({version}) of NVIDIA's Streamline, so it may stay at 2x whatever you pick. Let us know if it does.", { series: card.series, version: features.streamlineVersion || t('before 2.4') }), 'route:dlssg-compat');
  }
  // RTX 40 and 50 cards: NVIDIA's frame generation in Fusion Engine's own newer Streamline, made from the game's own
  // frame generation inputs. The game's files are left alone, and OptiMFG isn't used (in its present it held the game's
  // frames up). RTX 50 cards have Multi Frame Generation built in; on RTX 40 cards Fusion Engine unlocks it.
  if (features.streamlineOld && features.dlssFrameGeneration && ['native', 'unlocked'].includes(card.gameFrameGeneration)) {
    const ada = card.gameFrameGeneration === 'unlocked';
    const values = { series: card.series, version: features.streamlineVersion || t('before 2.4') };
    const reason = ada
      ? t("NVIDIA's frame generation up to 6x on your RTX {series} series card (experimental). This game has an older version ({version}) of NVIDIA's Streamline, which makes 2x at most, so OptiShade uses NVIDIA's newer one instead, unlocked for RTX 40 cards. The game's files aren't changed. Turn on DLSS Frame Generation in the game's graphics settings, then pick the multiplier in the OptiShade menu.", values)
      : t("NVIDIA's frame generation up to 6x on your RTX {series} series card (experimental). This game has an older version ({version}) of NVIDIA's Streamline, which makes 2x at most, so OptiShade uses NVIDIA's newer one instead. The game's files aren't changed. Turn on DLSS Frame Generation in the game's graphics settings, then pick the multiplier in the OptiShade menu.", values);
    return component('available', reason, ada ? 'route:dlssg-own-ada' : 'route:dlssg-own');
  }
  if (features.streamlineOld && features.dlssFrameGeneration) {
    return component('unavailable', t("This game has an older version ({version}) of NVIDIA's Streamline, which makes 2x at most, and the game already does that itself. Turn on DLSS Frame Generation in the game's graphics settings. OptiMFG can't add more here.", { version: features.streamlineVersion || t('before 2.4') }));
  }
  const { series } = card;
  if (features.dlssFrameGeneration && ['native', 'unlocked'].includes(card.gameFrameGeneration)) {
    if (card.gameFrameGeneration === 'native') return Object.assign(component('available', t("Your RTX {series} series card has Multi Frame Generation built in, so the game's own works without OptiMFG. Add OptiMFG to set it anywhere from 2x to 6x in the OptiShade menu, instead of pausing the game.", { series }), 'route:dlss-mfg'), { builtIn: true });
    return component('available', t('DLSS Multi Frame Generation unlocked on your RTX {series} series card by OptiMFG.', { series }), 'route:dlss-mfg');
  }
  if (features.dlssFrameGeneration && card.gameFrameGeneration === 'community') {
    return component('available', t('DLSS Frame Generation on your RTX {series} series card, through a community package (experimental). Up to 6x.', { series }), 'route:dlssg-compat');
  }
  const olderRtx = card.gameFrameGeneration === 'community' ? ` ${t('DLSS Frame Generation needs an RTX 40 or 50 series card, so your RTX {series} series card uses XeSS.', { series })}` : '';
  if (upscaling?.state === 'available') {
    return component('available', `${card.frameGenerationExperimental ? t('XeSS Multi Frame Generation (experimental on Intel Arc).') : t('XeSS Multi Frame Generation.')}${olderRtx}`, 'route:xemfg');
  }
  // No upscaler of its own, but OptiShade's neural rendering feed makes the inputs frame generation needs.
  if (!features.dlss && !features.fsr && !features.xess && feed?.state === 'available' && feed.detail !== 'stands-by') {
    return component('available', t('XeSS Multi Frame Generation for DirectX 12 games without an upscaler (experimental). It only works while neural rendering is on. Expect small glitches around the HUD and mirrors.'), 'route:xemfg-feed');
  }
  const none = features.unread
    ? t("OptiMFG can't be added here: OptiShade found no DLSS, FSR or XeSS in this game's files. Its folder couldn't be read. If the game has frame generation of its own, it keeps working as it is.")
    : t("OptiMFG can't be added here: OptiShade found no DLSS, FSR or XeSS in this game's files. If the game has frame generation of its own, it keeps working as it is.");
  return component('unavailable', `${none}${olderRtx}`);
}

/**
 * @param {object} game library entry (api, bitness, exeConfirmed, loaders, features)
 * @param {{hasNvidiaRtx: boolean, bestRtxSeries: number|null, headsetView?: boolean}} system headsetView: the VR part is in this build
 * @param {{effectsChoice?: 'alongside'|'set-aside'|'remove-first', offlineOnly?: boolean, setAside?: boolean, loadBeside?: boolean}} [options] the user's choices: how to treat their own effects mod;
 *   offlineOnly when they agreed to play a game with anti-cheat offline only;
 *   setAside when they agreed to have another upscaler mod's files moved aside while OptiShade is installed;
 *   loadBeside when they chose to keep another mod's loader (e.g. dxgi.dll) and have OptiShade load through the
 *   next free file instead (plan.besideOffer names it while the choice is still open)
 */
function planGame(game, system = { hasNvidiaRtx: false, bestRtxSeries: null }, options = {}) {
  const features = game.features || {};
  const slots = game.loaders?.slots || [];
  const companions = game.loaders?.companions || [];
  const api = game.api?.primary;
  const card = cardAbilities(system);
  const plan = {
    status: 'ready',
    headline: '',
    apiName: API_NAME[api] || null,
    bitness: game.bitness,
    gpuVendor: card.vendor,
    // The game's own FidelityFX API DLL: its own frame generation stays on it (see game-installer's fusionConfig).
    gameFfxApi: Boolean(features.ffxApi),
    // The game's own NVIDIA frame generation file beside its EXE (see game-installer's file set, RTX 20 and 30).
    gameDlssg: Boolean(features.dlssgBesideExe),
    gameDlssgPinned: Boolean(features.dlssgPinned),
    mode: null,
    loader: null,
    components: {},
    conflicts: [],
    notes: [],
    // Other mods' files moved to OptiShade's data folder for this install, and put back when OptiShade is removed.
    setAside: [],
  };
  const finish = (status, headline) => Object.assign(plan, { status, headline });

  if (!game.exeConfirmed) return finish('needs-exe', t("Choose the game's .exe file so OptiShade can check it."));
  if (!API_NAME[api]) return finish('needs-api', t("OptiShade couldn't tell whether this game uses DirectX, Vulkan or OpenGL. Choose one to carry on."));
  const antiCheat = antiCheatFor(game);
  if (antiCheat) {
    plan.antiCheat = antiCheat;
    if (!antiCheat.offlineAllowed) return finish('blocked', antiCheat.message);
    if (!options.offlineOnly && !game.installed?.offlineOnly) return finish('anti-cheat', antiCheat.message);
    if (antiCheat.launchArgs.length) {
      plan.launchArgs = antiCheat.launchArgs;
      plan.notes.push(t("Offline only: OptiShade's Play button starts this game with {arg}, which turns its anti-cheat off. Online play needs it on, so play online only after removing OptiShade from this game.", { arg: antiCheat.launchArgs.join(' ') }));
    } else if (antiCheat.swap?.aside) {
      plan.notes.push(t('Offline only: OptiShade sets {files} aside while it\'s in this game, so {names} can\'t run with OptiShade in it and online play won\'t work. Removing OptiShade from this game puts them back.', { files: antiCheat.swap.aside.join(', '), names: antiCheat.providers.map((item) => item.name).join(', ') }));
      plan.notes.push(t('If Steam puts them back (a game update or Verify files), OptiShade stays off in the game until you press Repair.'));
    } else if (antiCheat.swap) {
      plan.notes.push(t('Offline only: OptiShade puts a copy of the game in place of {launcher}, so {names} never starts with OptiShade in the game, however you start it. Online play won\'t work. Removing OptiShade from this game puts {launcher} back.', { launcher: antiCheat.swap.launcher, names: antiCheat.providers.map((item) => item.name).join(', ') }));
      plan.notes.push(t('If Steam puts {launcher} back (a game update or Verify files), OptiShade stays off in the game until you press Repair.', { launcher: antiCheat.swap.launcher }));
    } else plan.notes.push(t('Offline only: {offline}', { offline: antiCheat.offline }));
  }

  const route = routeFor(api, game.bitness, game.loaders?.imported || []);
  if (!route) return finish('unsupported', t("{api} {bits}-bit games aren't supported yet.", { api: API_NAME[api], bits: game.bitness ?? '?' }));
  plan.mode = route.mode;
  // Fusion Engine is what checks, every start, that the anti-cheat didn't start the game: offline only needs it.
  if (plan.antiCheat?.swap) {
    if (route.mode !== 'full') return finish('blocked', t('{names} can only be kept out of this game where Fusion Engine runs in it, and it can\'t here. OptiShade won\'t install here.', { names: plan.antiCheat.providers.map((item) => item.name).join(', ') }));
    for (const file of plan.antiCheat.swap.aside || [plan.antiCheat.swap.launcher]) if (!plan.setAside.includes(file)) plan.setAside.push(file);
  }

  // Installed by OptiShade 1.0? Only the install receipt says so.
  const owned = game.installed ? slots.find((slot) => slot.owner === 'optishade') : null;

  // An older OptiShade release in this folder is never "another mod". Its exact files beside OptiShade 1.0 (1.0 put in
  // without the old one being replaced) load next to it, so they are replaced first too.
  if (game.effects?.legacy && (!game.installed || game.effects.legacy.copies?.length)) {
    plan.legacy = game.effects.legacy;
    return finish('legacy', t("An older OptiShade is installed in this game. This one replaces it: your looks are kept and the game's own files are put back first."));
  }

  // Mods that can't run alongside OptiShade.
  const foreign = [...slots.map((slot) => ({ file: slot.file, owner: slot.owner })), ...companions]
    .filter((item) => item.owner !== 'optishade');
  // A settings file alone is left over from a mod that's gone: nothing loads it, so it doesn't block an install.
  const leftOver = (item) => /\.ini$/i.test(item.file) && !slots.some((slot) => ['upscaler-mod', 'unknown'].includes(slot.owner));
  const upscalerMod = foreign.find((item) => item.owner === 'upscaler-mod' && !leftOver(item));
  for (const item of foreign.filter((entry) => entry.owner === 'upscaler-mod' && leftOver(entry))) plan.notes.push(t('{file} is left over from another upscaler mod. Nothing loads it, and OptiShade leaves it alone.', { file: item.file }));
  const framegenMod = foreign.find((item) => item.owner === 'framegen-mod');
  // Load beside: the other mod's loader stays where it is and OptiShade takes the next free file in this API's list
  // (dxgi.dll taken: winmm.dll). The user's choice, kept with the install; setting aside wins when both are asked for.
  const othersTaken = new Set(slots.filter((slot) => slot.owner !== 'optishade').map((slot) => slot.file.toLowerCase()));
  const besideSlot = owned ? owned.file : route.slots.find((slot) => !othersTaken.has(slot)) || null;
  const beside = !options.setAside && Boolean(besideSlot) && (options.loadBeside === true || game.installed?.loadBeside === true);
  if (upscalerMod && route.mode === 'full') {
    const theirs = foreign.filter((item) => item.owner === 'upscaler-mod' && /\.dll$/i.test(item.file)).map((item) => item.file);
    if (options.setAside && theirs.length) {
      plan.setAside.push(...theirs);
      plan.notes.push(t('{files} from another upscaler mod is moved aside while OptiShade is installed, and put back when you remove OptiShade.', { files: theirs.join(', ') }));
    } else if (beside) {
      plan.loadBeside = true;
      if (theirs.length) plan.setAsideOffer = theirs;
      plan.notes.push(t('Another upscaler mod ({file}) stays where it is, and OptiShade loads as {loader} beside it. Two upscaler mods in one game can crash it: if it does, set {file} aside.', { file: upscalerMod.file, loader: besideSlot }));
    } else {
      if (theirs.length) plan.setAsideOffer = theirs;
      if (besideSlot) plan.besideOffer = besideSlot;
      plan.conflicts.push({ file: upscalerMod.file, blocks: 'core', kind: 'upscaler-mod', message: t('Another upscaler mod is installed ({file}). Two upscaler mods in one game will crash it.', { file: upscalerMod.file }) });
    }
  }
  // A DLL in a loader's place that names no mod OptiShade knows still loads with the game: OptiShade beside it would
  // be a second loader (the most common cause of games that crash or show black with older releases). A game's own
  // copy of a Windows file under that name is no mod: OptiShade only takes another place then.
  const windowsOwn = (slot) => /^Microsoft\b/i.test(String(slot.company || ''));
  // A colour-grading mod in a loader's place (FS Studio Ozone) is made to run on top of other graphics mods: OptiShade
  // loads beside it by itself, through the next free file (one player's game didn't load OptiShade while both wanted
  // the same one). It can still be set aside.
  const gradingMods = slots.filter((slot) => slot.owner === 'grading-mod').map((slot) => slot.file);
  if (gradingMods.length && route.mode === 'full' && !options.setAside && besideSlot) {
    plan.loadBeside = true;
    plan.setAsideOffer = [...new Set([...(plan.setAsideOffer || []), ...gradingMods])];
    plan.notes.push(t('A colour grading mod ({files}) stays where it is, and OptiShade loads as {loader} beside it. Both work on the finished picture.', { files: gradingMods.join(', '), loader: besideSlot }));
  } else if (gradingMods.length && route.mode === 'full' && options.setAside) {
    for (const file of gradingMods) if (!plan.setAside.includes(file)) plan.setAside.push(file);
    plan.notes.push(t('{files} from another mod is moved aside while OptiShade is installed, and put back when you remove OptiShade.', { files: gradingMods.join(', ') }));
  }
  const unknownMods = slots.filter((slot) => (slot.owner === 'unknown' && !windowsOwn(slot)) || (slot.owner === 'grading-mod' && route.mode === 'full' && !besideSlot)).map((slot) => slot.file);
  if (unknownMods.length && route.mode === 'full' && game.installed && !options.setAside) {
    // Already installed beside it: updates, repairs and removal carry on; the user is told, and can set it aside.
    if (beside) plan.loadBeside = true;
    plan.setAsideOffer = [...new Set([...(plan.setAsideOffer || []), ...unknownMods])];
    plan.notes.push(t('Another mod loads through {files} beside OptiShade. If the game crashes or goes black, set it aside.', { files: unknownMods.join(', ') }));
  } else if (unknownMods.length && route.mode === 'full') {
    if (options.setAside) {
      for (const file of unknownMods) if (!plan.setAside.includes(file)) plan.setAside.push(file);
      plan.notes.push(t('{files} from another mod is moved aside while OptiShade is installed, and put back when you remove OptiShade.', { files: unknownMods.join(', ') }));
    } else if (beside) {
      plan.loadBeside = true;
      plan.setAsideOffer = [...new Set([...(plan.setAsideOffer || []), ...unknownMods])];
      plan.notes.push(t('{files} from another mod stays where it is, and OptiShade loads as {loader} beside it. If the game crashes or goes black, set it aside.', { files: unknownMods.join(', '), loader: besideSlot }));
    } else {
      plan.setAsideOffer = [...new Set([...(plan.setAsideOffer || []), ...unknownMods])];
      if (besideSlot) plan.besideOffer = besideSlot;
      plan.conflicts.push({ file: unknownMods[0], blocks: 'core', message: t('Another mod loads through {files}. Running OptiShade beside it can crash the game or leave it black.', { files: unknownMods.join(', ') }) });
    }
  }
  if (framegenMod) plan.conflicts.push({ file: framegenMod.file, blocks: 'optimfg', message: t("Another frame generation mod is installed ({file}). OptiMFG stays off until it's removed.", { file: framegenMod.file }) });
  for (const item of foreign.filter((entry) => ['overlay-mod', 'translation-layer', 'plugin-loader'].includes(entry.owner))) {
    plan.notes.push(t('{file} belongs to another mod. OptiShade leaves it alone.', { file: item.file }));
  }

  // Someone's own effects mod beside an install that has OptiShade's Image Effects: only the first effects runtime
  // loads, so OptiShade's don't start while it's there. Updates, repairs and removal carry on; the game's page says so
  // and offers to set that one file aside (effectsChoice 'set-aside').
  const otherEffects = game.installed && !game.installed.sharedEffects && game.installed.imageEffects !== false ? game.effects?.foreign : null;
  if (otherEffects && route.mode === 'full') {
    if (options.setAside || options.effectsChoice === 'set-aside') {
      if (!plan.setAside.includes(otherEffects.file)) plan.setAside.push(otherEffects.file);
      plan.notes.push(t('Your own effects mod ({file}) is moved aside while OptiShade is installed, and put back when you remove OptiShade. Its settings, presets and shaders stay where they are.', { file: otherEffects.file }));
    } else {
      plan.setAsideOffer = [...new Set([...(plan.setAsideOffer || []), otherEffects.file])];
      // In the place of OptiShade's own loader, nothing of OptiShade starts at all.
      const overLoader = otherEffects.file.toLowerCase() === String(game.installed.loader || '').toLowerCase();
      plan.effectsBlocked = overLoader ? { file: otherEffects.file, overLoader, message: t('Another effects mod replaced {file}, the file OptiShade starts with. OptiShade stays off in this game until you set that mod aside.', { file: otherEffects.file }) }
        : { file: otherEffects.file, message: t("Another effects mod ({file}) starts before OptiShade's Image Effects, and only one can run. Your looks and Image Effects stay off in this game until you set it aside.", { file: otherEffects.file }) };
      plan.notes.push(plan.effectsBlocked.message);
    }
  }

  // The user's own effects mod, set aside while OptiShade is installed.
  const theirEffects = game.installed ? null : game.effects?.foreign;
  const effectsAside = Boolean(theirEffects && options.effectsChoice === 'set-aside');
  if (effectsAside) {
    if (!plan.setAside.includes(theirEffects.file)) plan.setAside.push(theirEffects.file);
    plan.notes.push(t('Your own effects mod ({file}) is moved aside while OptiShade is installed, and put back when you remove OptiShade. Its settings, presets and shaders stay where they are.', { file: theirEffects.file }));
  }

  // Loader: the first preferred slot that isn't taken by someone else.
  const aside = new Set(plan.setAside.map((file) => file.toLowerCase()));
  const taken = new Set(slots.filter((slot) => slot.owner !== 'optishade' && !aside.has(slot.file.toLowerCase())).map((slot) => slot.file.toLowerCase()));
  // An installed loader the game never loads (it doesn't ask for that file) moves to one it does.
  const neverLoads = owned && route.mustImport && !route.mustImport.includes(owned.file.toLowerCase());
  const free = owned && !neverLoads ? owned.file : route.slots.find((slot) => !taken.has(slot));
  if (!free) {
    plan.conflicts.push({ file: route.slots[0], blocks: 'core', message: t('Other mods already use every file name OptiShade can install under in {api} games ({files}).', { api: API_NAME[api], files: route.slots.join(', ') }) });
  } else {
    plan.loader = { file: free, automatic: free === route.slots[0] };
    // OptiShade's own loader without a receipt (its data folder was cleared, the game was copied): it is replaced.
    if (!game.installed && slots.some((slot) => slot.owner === 'optishade' && slot.file.toLowerCase() === free)) plan.loader.adopt = true;
    if (neverLoads) plan.notes.push(t("This game doesn't load {file}, so OptiShade installs as {loader} instead.", { file: owned.file, loader: free }));
    // Said only when it's what will happen: not while another mod blocks the install (set aside or keep it is still
    // the user's to choose), and not twice when they chose to keep it.
    if (!owned && !plan.loadBeside && !plan.conflicts.some((item) => item.blocks === 'core') && free !== route.slots[0]) plan.notes.push(t('{file} belongs to another mod, so OptiShade will install as {loader} instead.', { file: route.slots[0], loader: free }));
  }

  // Someone's own effects mod: the user chooses keep-alongside or remove-first.
  const existing = effectsAside ? null : theirEffects;
  plan.menuKey = INSERT;
  if (existing) {
    const alongside = alongsideOption(existing, route, Boolean(free));
    plan.existingEffects = {
      file: existing.file,
      version: existing.version,
      menuKey: existing.menuKey,
      options: {
        alongside,
        'set-aside': { available: true, reason: t("{file} is moved to OptiShade's data folder while OptiShade is installed, and put back when you remove OptiShade. Nothing of yours is deleted.", { file: existing.file }) },
        'remove-first': { available: true, reason: t('Uninstall your effects mod ({file}) with the tool you installed it with, then rescan. OptiShade then installs its own Image Effects.', { file: existing.file }) },
      },
      choice: options.effectsChoice || null,
    };
    if (options.effectsChoice === 'alongside' && alongside.available) {
      plan.sharedEffects = true;
      plan.menuKey = alongside.menuKey;
      plan.notes.push(alongside.reason);
    }
  }

  // An install that kept the user's effects mod stays that way on update and repair.
  if (game.installed?.sharedEffects) {
    plan.sharedEffects = true;
    plan.menuKey = game.installed.menuKey || INSERT;
  }

  // Components.
  if (plan.sharedEffects) {
    plan.components.imageEffects = component('external', existing?.version
      ? t("Uses your own effects mod ({version}). OptiShade's effect packs need OptiShade's own Image Effects.", { version: existing.version })
      : t("Uses your own effects mod. OptiShade's effect packs need OptiShade's own Image Effects."));
  }
  else if (route.effectsLater && card.vulkanEffects) plan.components.imageEffects = component('available', t('Experimental in {api} games, on NVIDIA cards.', { api: API_NAME[api] }));
  else plan.components.imageEffects = route.effectsLater
    ? component('later', t('Image Effects for {api} games arrives in a later update.', { api: API_NAME[api] }))
    : component('available', t('Ready for this game.'));

  const techs = upscalingTechs(features, card);
  if (route.mode !== 'full') plan.components.upscaling = component('unavailable', t('Needs a 64-bit DirectX 11, DirectX 12 or Vulkan game.'));
  else if (!techs.length) {
    plan.components.upscaling = component('unavailable', features.unread
      ? t("OptiShade found no DLSS, FSR or XeSS in this game's files. Its folder couldn't be read.")
      : t("OptiShade found no DLSS, FSR or XeSS in this game's files."));
  }
  else {
    const list = techs.join(' · ');
    const known = features.known?.some((name) => ['dlss', 'fsr', 'xess'].includes(name));
    plan.components.upscaling = component('available', known ? t('{techs} (known for this game)', { techs: list }) : list, card.dlss ? null : t('DLSS needs an NVIDIA RTX card.'));
  }

  // NVIDIA's own DLSS and Streamline files, read by Fusion Engine (64-bit Fusion Engine installs, RTX cards).
  if (route.mode !== 'full') plan.components.nvidia = component('unavailable', t("NVIDIA's DLSS files need Fusion Engine, which this game can't run."));
  else if (!card.vendorFiles) plan.components.nvidia = component('unavailable', t("NVIDIA's DLSS files need an NVIDIA RTX card."));
  else if (card.vendorFiles === 'with-frame-generation') plan.components.nvidia = component('available', t("NVIDIA's latest DLSS upscaling, ray reconstruction and frame generation files, downloaded from NVIDIA."), 'with-frame-generation');
  else {
    plan.components.nvidia = component('available', card.series
      ? t("NVIDIA's latest DLSS upscaling and ray reconstruction files, downloaded from NVIDIA. Frame generation files are left out: RTX {series} series cards can't use them.", { series: card.series })
      : t("NVIDIA's latest DLSS upscaling and ray reconstruction files, downloaded from NVIDIA. Frame generation files are left out: these cards can't use them."), 'without-frame-generation');
  }
  if (route.mode !== 'full') plan.components.neural = component('unavailable', t("Neural rendering runs in Fusion Engine, which this game can't use."));
  else if (card.neural && !card.neural.adapted) plan.components.neural = component('available', t("NVIDIA's neural rendering model for your RTX 50 series card."), String(card.series));
  else if (card.neural) plan.components.neural = component('available', t('An adapted neural rendering model for RTX {series} series cards (experimental).', { series: card.series }), String(card.series));
  else plan.components.neural = component('unavailable', t('Neural rendering needs an NVIDIA RTX card.'));
  const noUpscaler = !features.dlss && !features.fsr && !features.xess;
  if (plan.components.neural.state !== 'available') plan.components.neuralFeed = component('unavailable', plan.components.neural.reason);
  else if (!noUpscaler && (plan.sharedEffects || !['dx11', 'dx12'].includes(api))) plan.components.neuralFeed = component('unavailable', t('This game has its own upscaler, so neural rendering works from that.'));
  // Set to TAA, the same game gives none: the feed stands by for that, and Fusion Engine switches by itself.
  else if (!noUpscaler) plan.components.neuralFeed = component('available', t("Uses the game's own upscaler (DLSS, FSR or XeSS). If you set the game to TAA, OptiShade works from the finished picture instead and switches by itself."), 'stands-by');
  else if (!['dx11', 'dx12', 'vulkan'].includes(api)) plan.components.neuralFeed = component('unavailable', t("Neural rendering without the game's own DLSS works in DirectX 11, DirectX 12 and Vulkan games."));
  else if (plan.sharedEffects) plan.components.neuralFeed = component('unavailable', t("Needs OptiShade's Image Effects, but this game uses your own effects mod."));
  else if (api === 'vulkan') {
    // Shown through DirectX 12, where neural rendering runs. Ticked by itself only in games known to need it.
    plan.vulkanPresent = true;
    plan.components.neuralFeed = component('available', t('Experimental: in this Vulkan game, neural rendering works from the finished picture.'), game.knownGameId === 'xplane12' ? null : 'opt-in');
  }
  else plan.components.neuralFeed = component('available', t('This game has no DLSS of its own, so OptiShade works from the finished picture, its depth and the motion between frames.'));
  // Neural rendering needs inputs: the game's upscaler, or the feed. With neither it isn't offered.
  if (noUpscaler && plan.components.neural.state === 'available' && plan.components.neuralFeed.state !== 'available') {
    plan.components.neural = component('unavailable', plan.components.neuralFeed.reason);
    if (api === 'vulkan' && plan.components.nvidia.state === 'available') plan.components.nvidia = component('unavailable', t("Nothing in this game can use NVIDIA's DLSS files yet."));
  }
  if (plan.vulkanPresent && plan.components.nvidia.state === 'available') plan.components.nvidia = component('available', t("NVIDIA's latest DLSS files, which neural rendering needs, downloaded from NVIDIA."), 'without-frame-generation');
  plan.components.optimfg = planOptiMfg({ api, game, features, card, framegenMod, upscaling: plan.components.upscaling, feed: plan.components.neuralFeed });
  // Windows' hardware-accelerated GPU scheduling: frame generation needs it, and with it off some games start black.
  if (system.hags === 'off' && plan.components.optimfg.state === 'available') plan.notes.push(t('Hardware-accelerated GPU scheduling is off in Windows. Frame generation needs it, and some games start to a black screen without it. Turn it on in Settings > System > Display > Graphics > Change default graphics settings, then restart your PC.'));
  if (api === 'vulkan' && noUpscaler) plan.notes.push(t('OptiShade found no DLSS, FSR or XeSS in this Vulkan game. The OptiShade menu and hardware monitor work in it, while neural rendering, Image Effects (RTX cards) and OptiMFG are experimental there.'));
  plan.components.glassFix = planGlassFix({ game, sharedEffects: plan.sharedEffects });
  plan.components.atmosphere = planAtmosphere({ game, api, sharedEffects: plan.sharedEffects });
  planToneMapper(plan, { game, companions, full: route.mode === 'full' });
  // The headset view, its own part: nothing else depends on it.
  // Builds without its files (every build for now: VR is out of OptiShade) can't install it and warn against VR.
  // VR comes with OptiMFG: where OptiMFG goes in, so does the headset view (nothing of its own to tick or download).
  if (route.mode === 'full') {
    if (!system.headsetView) {
      plan.components.headset = component('unavailable', notForVr(), 'not-for-vr');
    }
    else if (plan.components.optimfg?.state === 'available') plan.components.headset = component('available', t('Comes with OptiMFG (experimental): your look, neural rendering and frames (2x) in your VR headset too. The look needs Image Effects.'), 'with-optimfg');
    else plan.components.headset = component('unavailable', t("VR comes with OptiMFG, which can't be added to this game."));
  }
  // X-Plane 12 only, its own path: nothing else depends on it.
  if (game.knownGameId === 'xplane12' && api === 'vulkan' && route.mode === 'full') plan.components.xplane = component('available', t("Experimental: neural rendering and frame generation can use X-Plane's own depth and motion. Off until you turn it on in the menu."), 'opt-in');

  if (plan.conflicts.some((item) => item.blocks === 'core')) return finish('conflict', plan.conflicts.find((item) => item.blocks === 'core').message);
  if (owned) return finish('installed', t('OptiShade is installed.'));
  if (existing && !plan.sharedEffects) {
    if (options.effectsChoice === 'remove-first') return finish('conflict', plan.existingEffects.options['remove-first'].reason);
    if (options.effectsChoice === 'alongside') return finish('conflict', plan.existingEffects.options.alongside.reason);
    return finish('choice-needed', existing.version
      ? t('Your own effects mod is installed ({file}, {version}). Choose how OptiShade should work with it.', { file: existing.file, version: existing.version })
      : t('Your own effects mod is installed ({file}). Choose how OptiShade should work with it.', { file: existing.file }));
  }
  return finish('ready', t('Ready to install.'));
}

module.exports = {
  isMsfs2024, cardAbilities, planGame, keyLabel, COMPONENT_IDS };
