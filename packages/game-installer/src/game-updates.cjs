'use strict';

// Which parts of an installed game are older than the ones this OptiShade would put there now.
// Compares the install record with OptiShade's own runtimes, the pinned downloads and the
// user's own files. Reads nothing in the game folder and goes nowhere online.

const path = require('node:path');
const NVIDIA = require('../../../components/nvidia-runtime/component.json');
const { hashFile } = require('./nvidia-runtime.cjs');
const { expectedFramegen } = require('./framegen-runtime.cjs');
const { upscalerLibraryFiles } = require('./upscaler-libraries.cjs');
const DLSSG_COMPAT = require('../../../components/dlssg-compat/component.json');
const { t } = require('@optishade/i18n');

const lower = (value) => String(value || '').toLowerCase();

/**
 * @param {{runtimesDir: string, fetchedRuntimesDir: string, ownModel?: {sha256: string}|null, ownDlss?: object, chosenDlss?: {files: object, sha256?: object}|null, ownAddons?: object[]}} sources
 */
async function createUpdateCheck({ runtimesDir, fetchedRuntimesDir, ownModel = null, modelFor = () => null, ownDlss = {}, chosenDlss = null, ownAddons = [] }) {
  const built = async (...parts) => hashFile(path.join(runtimesDir, ...parts));
  const runtime = {
    fusion: await built('upscaling-runtime', '64', 'OptiShadeFusion.dll'),
    effects64: await built('effects-runtime', '64', 'OptiShadeEffects64.dll'),
    effects32: await built('effects-runtime', '32', 'OptiShadeEffects32.dll'),
    menu: await built('ingame-ui', '64', 'OptiShadeMenu.dll'),
    addon64: await built('ingame-ui', '64', 'OptiShade.addon64'),
    addon32: await built('ingame-ui', '32', 'OptiShade.addon32'),
    feed: await built('nr-feeder', 'OptiShadeNeuralFeed.addon64'),
    feedEffect: await built('nr-feeder', 'DLSS5_Feed.fx'),
    xplane: await built('xplane', 'win.xpl'),
    headset: await built('headset-view', 'OptiShadeView.asi'),
    headsetFile: await built('headset-view', 'view.json'),
  };
  const dlss = new Map(NVIDIA.dlss.files.map((file) => [lower(file.name), file.sha256]));
  for (const [name, file] of Object.entries(chosenDlss?.files || {})) dlss.set(lower(name), await hashFile(file));
  for (const [name, item] of Object.entries(ownDlss)) dlss.set(lower(name), item.sha256);
  const streamline = new Map(NVIDIA.streamlineFiles.files.map((file) => [lower(file.name), file.sha256]));
  const upscalers = new Map(upscalerLibraryFiles(fetchedRuntimesDir).map((file) => [lower(file.name), file.sha256]));
  const own = new Map(ownAddons.map((item) => [lower(item.file), item.sha256]));
  const optimfg = await expectedFramegen({ runtimesDir, fetchedRuntimesDir });
  // OptiMFG's RTX 20/30 engine: the pinned release's files, by where they go.
  const compat = new Map(DLSSG_COMPAT.files.map((file) => [lower(file.install), file.sha256]));

  function expected(file, receipt, game) {
    const name = lower(path.posix.basename(file.path.replace(/\\/g, '/')));
    switch (file.role) {
      case 'loader': return { part: receipt.mode === 'full' ? 'Fusion Engine' : t('Image Effects'), sha256: receipt.mode === 'full' ? runtime.fusion : receipt.bitness === 32 ? runtime.effects32 : runtime.effects64 };
      case 'effects-runtime': return { part: t('Image Effects'), sha256: runtime.effects64 };
      case 'menu': return { part: t('In-game menu'), sha256: runtime.menu };
      case 'menu-addon': return { part: t('In-game menu'), sha256: name.endsWith('32') ? runtime.addon32 : runtime.addon64 };
      case 'neural-feed': return { part: t('Neural rendering feed'), sha256: name.endsWith('.fx') ? runtime.feedEffect : runtime.feed };
      case 'headset-view': return { part: t('Headset view'), sha256: name.endsWith('.json') ? runtime.headsetFile : runtime.headset };
      case 'xplane-camera': return { part: t('X-Plane depth and motion'), sha256: runtime.xplane };
      case 'dlss5-file': return { part: t('Neural rendering model'), sha256: ownModel?.sha256 || modelFor(game)?.sha256 || null };
      case 'nvidia-dlss': case 'game-dlssg': return { part: t("NVIDIA's DLSS files"), sha256: dlss.get(name) };
      case 'nvidia-streamline': return { part: 'NVIDIA Streamline', sha256: streamline.get(name) };
      case 'upscaler-library': return { part: t('XeSS and FSR files'), sha256: upscalers.get(name) };
      case 'optimfg': return { part: 'OptiMFG', sha256: optimfg };
      case 'dlssg-compat': return { part: 'OptiMFG', sha256: compat.get(lower(file.path.replace(/\\/g, '/').replace(/^OptiShade\/Plugins\//i, ''))) };
      case 'own-addon': return { part: path.posix.basename(file.path), sha256: own.get(name) };
      default: return null;
    }
  }

  /** The parts of this game that would change: their names, once each. */
  return function partsBehind(receipt, game = null) {
    const parts = new Set();
    for (const file of receipt?.files || []) {
      const want = expected(file, receipt, game);
      // VR is out of this OptiShade: a game that still has the headset view gets it taken out by its update.
      if (file.role === 'headset-view' && !runtime.headset) parts.add(t("Headset view (taken out: OptiShade isn't for VR yet)"));
      // Nothing to compare with (a runtime that isn't here): say nothing rather than guess.
      else if (want?.sha256 && want.sha256 !== file.sha256) parts.add(want.part);
    }
    // A file this OptiShade adds that the game doesn't have yet: OptiMFG's RTX 20/30 engine needs NVIDIA's newer frame
    // generation file beside NVIDIA's DLSS files (the driver's older one is refused), and installs before 1.0.150 left
    // it out.
    const files = receipt?.files || [];
    const has = (test) => files.some(test);
    const at = (file) => lower(file.path.replace(/\\/g, '/'));
    if (has((file) => file.role === 'dlssg-compat') && has((file) => file.role === 'nvidia-dlss') &&
        (!has((file) => file.role === 'nvidia-dlss' && path.posix.basename(at(file)) === 'nvngx_dlssg.dll') ||
         // and beside the EXE, in a game that has none of its own there (1.0.150 build 5 on)
         (game?.plan && !game.plan.gameDlssg && !game.plan.gameDlssgPinned && !has((file) => file.role === 'game-dlssg'))))
      parts.add(t("NVIDIA's DLSS files"));
    return [...parts];
  };
}

module.exports = { createUpdateCheck };
