'use strict';

const path = require('node:path');
// Pinned component manifests and licences (components/ in the source tree and in the packaged app).
const COMPONENTS_DIR = path.resolve(__dirname, '..', '..', '..', 'components');

// The effect packs OptiShade offers, from components/effect-packs (name and where it comes from).
function effectPackList() {
  const fs = require('node:fs');
  const dir = path.join(COMPONENTS_DIR, 'effect-packs');
  return fs.readdirSync(dir).sort().map((id) => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, id, 'component.json'), 'utf8'));
      return { id, name: manifest.displayName, role: manifest.role || '', fromAuthor: manifest.distribution === 'fetch-from-author' };
    } catch {
      return null;
    }
  }).filter(Boolean);
}
// Packs a first install starts with: OptiShade's own look and the everyday basics.
const DEFAULT_EFFECT_PACKS = Object.freeze(['fusion-cinema', 'standard', 'sweetfx']);

const { buildFileSet, OPTISHADE_DIR } = require('./file-set.cjs');
const { createStartWithout } = require('./start-without.cjs');
const { includedLooks, looksForGame, installedLookIds } = require('./included-looks.cjs');
const { readEffectsInventory } = require('./effects-inventory.cjs');
const { ensureFetchedPacks } = require('./fetched-packs.cjs');
const { ensureFramegenRuntime, framegenVersionOf, FRAMEGEN_RELEASES } = require('./framegen-runtime.cjs');
const otherFrameMaker = require('./other-frame-maker.cjs');
const { ensureCockpitAddon, COCKPIT_ADDON_FILE, COCKPIT_ATTRIBUTION } = require('./cockpit-addon.cjs');
const atmosphere = require('./atmosphere.cjs');
const toneMapper = require('./tone-mapper.cjs');
const addonsElsewhere = require('./addons-elsewhere.cjs');
const dlssSwaps = require('./dlss-swaps.cjs');
const addonUpdates = require('./addon-updates.cjs');
const shortcuts = require('./shortcuts.cjs');
const dlss5File = require('./dlss5-file.cjs');
const effectsLibrary = require('./effects-library.cjs');
const nvidiaRuntime = require('./nvidia-runtime.cjs');
const ownDlssFiles = require('./own-dlss-files.cjs');
const neuralModel = require('./neural-model.cjs');
const dlssVersions = require('./dlss-versions.cjs');
const upscalerLibraries = require('./upscaler-libraries.cjs');
const dlssgCompat = require('./dlssg-compat.cjs');
const ownAddons = require('./own-addons.cjs');
const { readHeadsetLog } = require('./headset-log.cjs');
const { readLastSession, stoppedAtFirstCall, startNotice } = require('./last-session.cjs');
const { createComponentStore } = require('./component-store.cjs');
const { rolesInPlace, fetchedOrInGame } = require('./in-place.cjs');
const { createUpdateCheck } = require('./game-updates.cjs');
const { createNvidiaSettings, CHOICES: nvidiaChoices } = require('./nvidia-settings.cjs');
const steadyFs = require('./steady-fs.cjs');
const { createInstaller } = require('./transaction.cjs');
const { gameProcesses, isGameRunning } = require('./game-process.cjs');
const effectFinder = require('./effect-finder.cjs');
const { applyReceiptOwnership, framesByFusion, hasFrameGeneration } = require('./ownership.cjs');

module.exports = { cardOptions: require('./card-options.cjs'), runningImages: require('./game-process.cjs').runningImages, otherFrameMaker, createStartWithout, createComponentStore, readHeadsetLog, readLastSession, stoppedAtFirstCall, startNotice, rolesInPlace, fetchedOrInGame, FRAMEGEN_RELEASES, COCKPIT_ADDON_FILE, steadyFs, buildFileSet, createInstaller, effectFinder, gameProcesses, isGameRunning, applyReceiptOwnership, framesByFusion, hasFrameGeneration, includedLooks, looksForGame, installedLookIds, ownAddons, createUpdateCheck, createNvidiaSettings, nvidiaChoices, readEffectsInventory, ensureFetchedPacks, ensureFramegenRuntime, framegenVersionOf, ensureCockpitAddon, COCKPIT_ATTRIBUTION, atmosphere, toneMapper, addonsElsewhere, dlssSwaps, addonUpdates, shortcuts, dlss5File, effectsLibrary, nvidiaRuntime, ownDlssFiles, neuralModel, dlssVersions, upscalerLibraries, dlssgCompat, effectPackList, DEFAULT_EFFECT_PACKS, COMPONENTS_DIR, OPTISHADE_DIR };
