'use strict';

const engine = require('../../fusion-engine/src/index.cjs');
const { GAME_IDS, createProfile, getComponentIds, getDefinition, getManifest, getPayload } = require('./catalog.cjs');
const { MemoryFixtureStore } = require('./memory-store.cjs');
const { installInFixture } = require('./installer.cjs');
const { uninstallFromFixture } = require('./uninstaller.cjs');
const { createLocalReportId, createTroubleshootingReport } = require('./troubleshooter.cjs');

const ADDON_IDS = Object.freeze(['glassfix', 'atmosphere']);
const FX_COMPONENT_IDS = Object.freeze(['fx-cinematic-bloom', 'fx-cloud-contrast', 'fx-runway-detail']);

function createLocalDemoSystems() {
  const profiles = new Map();
  const pending = new Map();

  function stateFor(gameId) {
    if (!GAME_IDS.includes(gameId)) return null;
    if (!profiles.has(gameId)) {
      const profile = createProfile(gameId);
      const store = new MemoryFixtureStore(profile.install.scopeId);
      profiles.set(gameId, { profile, store });
    }
    return profiles.get(gameId);
  }

  function installedEvidence(gameId, excludingId = null) {
    const state = stateFor(gameId);
    const receipts = state.store.getReceipts().filter((receipt) => receipt.componentId !== excludingId);
    const installedComponents = receipts.map((receipt) => ({ id: receipt.componentId, conflicts: [] }));
    const claimedSlots = receipts.flatMap((receipt) => {
      const manifest = getManifest(receipt.componentId);
      return manifest ? manifest.routes.map((route) => ({ componentId: receipt.componentId, slot: route.slot, exclusive: route.exclusive })) : [];
    });
    return { installedComponents, claimedSlots };
  }

  function getSnapshot() {
    const componentsByGame = {};
    const addonsByGame = {};
    const receiptsByGame = {};
    const fxPackagesByGame = {};
    for (const gameId of GAME_IDS) {
      const state = stateFor(gameId);
      const receipts = state.store.getReceipts();
      const installedIds = new Set(receipts.map((receipt) => receipt.componentId));
      componentsByGame[gameId] = { core: installedIds.has('core'), 'image-effects': installedIds.has('image-effects'), optimfg: installedIds.has('optimfg'), unannounced: false };
      addonsByGame[gameId] = { glassfix: installedIds.has('glassfix'), atmosphere: installedIds.has('atmosphere') };
      receiptsByGame[gameId] = Object.fromEntries(receipts.map((receipt) => [receipt.componentId, receipt.id]));
      fxPackagesByGame[gameId] = Object.fromEntries(receipts.filter((receipt) => receipt.componentId.startsWith('fx-')).map((receipt) => [receipt.componentId.slice(3), receipt.id]));
    }
    return { evidenceClass: 'synthetic-fixture', storage: 'in-memory-only', componentsByGame, addonsByGame, receiptsByGame, fxPackagesByGame };
  }

  function previewOperation({ gameId, componentId, intent, fxInstallSelection } = {}) {
    const state = stateFor(gameId);
    const definition = getDefinition(componentId);
    if (!state || !definition || !['install', 'remove'].includes(intent)) return { ok: false, error: 'This component action is not available in the local demo.' };
    const receipt = state.store.getReceipt(componentId);
    if (componentId === 'core' && intent === 'remove' && state.store.getReceipts().some((item) => item.componentId !== 'core')) {
      return { ok: false, error: 'Remove optional components and FX packages before removing Core.' };
    }
    if (componentId === 'image-effects' && intent === 'remove' && state.store.getReceipts().some((item) => FX_COMPONENT_IDS.includes(item.componentId))) {
      return { ok: false, error: 'Remove installed FX packages in Image Effects before removing Image Effects.' };
    }
    if (intent !== 'install' && !receipt) return { ok: false, error: 'No local demo ownership receipt exists for this component.' };
    const inventory = state.store.getInventory();
    let plan;
    let operationId;
    let installSteps = [];
    let additionalPlans = [];
    let normalizedFxSelection = null;
    if (intent === 'install') {
      const { installedComponents, claimedSlots } = installedEvidence(gameId, componentId);
      plan = engine.buildInstallPlan({ profile: state.profile, manifest: getManifest(componentId), inventory, installedComponents, claimedSlots });
      installSteps = [{ componentId, plan }];
      if (componentId === 'image-effects') {
        const selection = fxInstallSelection && typeof fxInstallSelection === 'object' ? fxInstallSelection : { mode: 'none', packageIds: [] };
        const mode = ['all', 'preset', 'none'].includes(selection.mode) ? selection.mode : null;
        if (!mode) return { ok: false, error: 'Choose a valid Image Effects installation option.' };
        const packageIds = mode === 'all' ? [...FX_COMPONENT_IDS] : mode === 'preset' ? selection.packageIds : [];
        if (!Array.isArray(packageIds) || packageIds.length > FX_COMPONENT_IDS.length || new Set(packageIds).size !== packageIds.length || packageIds.some((id) => !FX_COMPONENT_IDS.includes(id))) {
          return { ok: false, error: 'The selected preset references an unsupported FX package.' };
        }
        normalizedFxSelection = {
          mode,
          presetId: typeof selection.presetId === 'string' ? selection.presetId.slice(0, 80) : null,
          presetName: typeof selection.presetName === 'string' ? selection.presetName.slice(0, 80) : null,
          packageIds,
        };
        let virtualInstalled = [...installedComponents, { id: 'image-effects', conflicts: [] }];
        let virtualSlots = [
          ...claimedSlots,
          ...getManifest('image-effects').routes.map((route) => ({ componentId: 'image-effects', slot: route.slot, exclusive: route.exclusive })),
        ];
        for (const packageId of packageIds) {
          const fxManifest = getManifest(packageId);
          const fxPlan = engine.buildInstallPlan({ profile: state.profile, manifest: fxManifest, inventory, installedComponents: virtualInstalled, claimedSlots: virtualSlots });
          additionalPlans.push({ component: { id: packageId, name: getDefinition(packageId).displayName, version: getDefinition(packageId).version }, plan: fxPlan, targetPaths: fxManifest.files.map((file) => file.path) });
          installSteps.push({ componentId: packageId, plan: fxPlan });
          virtualInstalled = [...virtualInstalled, { id: packageId, conflicts: [] }];
          virtualSlots = [...virtualSlots, ...fxManifest.routes.map((route) => ({ componentId: packageId, slot: route.slot, exclusive: route.exclusive }))];
        }
      }
      operationId = plan.planId;
      pending.set(operationId, { intent, gameId, componentId, plan, inventory, profile: state.profile, installedComponents, claimedSlots, installSteps, fxInstallSelection: normalizedFxSelection });
    } else {
      plan = engine.buildRecoveryPlan({ intent: 'remove', receipt, inventory });
      operationId = `remove-${receipt.id}`;
      pending.set(operationId, { intent, gameId, componentId, plan, inventory, receipt });
    }

    return {
      ok: true,
      operationId,
      intent,
      component: { id: componentId, name: definition.displayName, version: definition.version },
      evidenceClass: 'synthetic-fixture',
      scopeLabel: 'In-memory demo store',
      fileCount: intent === 'install' ? installSteps.reduce((total, step) => total + (step.plan.actions || []).filter((action) => action.path).length, 0) : (plan.actions || []).length,
      plan,
      additionalPlans,
      fxInstallSelection: normalizedFxSelection,
    };
  }

  function confirmOperation({ operationId, confirmedLocalDemoOnly, reviewConfirmed, simulateFailure = false } = {}) {
    const work = pending.get(operationId);
    if (!work) return { status: 'blocked', error: 'The reviewed local demo plan has expired. Create a fresh preview.' };
    const state = stateFor(work.gameId);
    let result;
    if (work.intent === 'install') {
      if (simulateFailure) state.store.failAfterWrites = state.store.writeCount + 1;
      const completed = [];
      for (const step of work.installSteps || [{ componentId: work.componentId, plan: work.plan }]) {
        const manifest = getManifest(step.componentId);
        const currentInventory = state.store.getInventory();
        const evidence = installedEvidence(work.gameId);
        const currentPlan = engine.buildInstallPlan({ profile: work.profile, manifest, inventory: currentInventory, ...evidence });
        result = installInFixture({
          plan: currentPlan,
          profile: work.profile,
          manifest,
          inventory: currentInventory,
          installedComponents: evidence.installedComponents,
          claimedSlots: evidence.claimedSlots,
          store: state.store,
          payloads: Object.fromEntries(manifest.files.map((file) => [file.path, getPayload(step.componentId)])),
          confirmPlanId: currentPlan.planId,
          confirmedLocalDemoOnly,
          reviewConfirmed,
        });
        if (result.status !== 'installed-in-demo') {
          if (completed.length) result = { ...result, status: 'partially-installed', changed: true, completedComponents: completed };
          break;
        }
        completed.push(step.componentId);
      }
      if (result?.status === 'installed-in-demo' && completed.length) result = { ...result, completedComponents: completed };
    } else {
      if (simulateFailure) state.store.failAfterWrites = state.store.writeCount + 1;
      result = uninstallFromFixture({
        receipt: work.receipt,
        inventory: work.inventory,
        store: state.store,
        confirmReceiptId: work.receipt.id,
        confirmedLocalDemoOnly,
        reviewConfirmed,
      });
    }
    if (simulateFailure) state.store.failAfterWrites = null;
    if (result.status !== 'blocked') pending.delete(operationId);
    return { ...result, snapshot: getSnapshot() };
  }

  function cancelOperation({ operationId } = {}) {
    pending.delete(operationId);
    return { ok: true };
  }

  function runTroubleshooter({ gameId, issueType, summary, selectedSources, includeCrashDump } = {}) {
    const state = stateFor(gameId);
    if (!state) return { ok: false, error: 'Select a supported local demo profile.' };
    const receipts = state.store.getReceipts();
    const report = createTroubleshootingReport({
      gameId,
      issueType,
      summary,
      selectedSources,
      includeCrashDump,
      installedComponents: receipts.map((receipt) => receipt.componentId),
      receipts,
    });
    return { ok: true, report };
  }

  function createReportId({ report, userReviewed } = {}) {
    return createLocalReportId(report, { userReviewed });
  }

  function reset() {
    profiles.clear();
    pending.clear();
    return getSnapshot();
  }

  return Object.freeze({
    createReportId,
    cancelOperation,
    getSnapshot,
    previewOperation,
    confirmOperation,
    reset,
    runTroubleshooter,
  });
}

module.exports = { ADDON_IDS, createLocalDemoSystems };
