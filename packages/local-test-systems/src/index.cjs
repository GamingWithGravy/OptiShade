'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const engine = require('@optishade/fusion-engine');
const installCore = require('@optishade/install-core');
const packageAcquisition = require('@optishade/package-acquisition');
const { createProfile, getComponentIds, getDefinition, getManifest, getPayload } = require('@optishade/local-demo-systems/catalog');

const GAME_ID = 'msfs24';
const FX_COMPONENT_IDS = Object.freeze(['fx-cinematic-bloom', 'fx-cloud-contrast', 'fx-runway-detail']);
const RESET_REMOVAL_ORDER = Object.freeze([...FX_COMPONENT_IDS, 'image-effects', 'optimfg', 'glassfix', 'atmosphere', 'core']);
const SANDBOX_RELATIVE = path.join('delete when work is complete', 'test-results', 'local-test-sandbox', GAME_ID, 'game-root');
const STATE_RELATIVE = path.join('delete when work is complete', 'test-results', 'local-test-state', GAME_ID);
const CORE_PACKAGE_RELATIVE = path.join('delete when work is complete', 'package-staging', GAME_ID, 'core');
const CORE_PACKAGE_FIXTURE = path.join('packages', 'package-acquisition', 'fixtures', 'core-synthetic');

function within(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function canonical(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function sortedReceipts(records) {
  return [...records].sort((left, right) => left.componentId.localeCompare(right.componentId));
}

function operationFingerprint({ gameId, componentId, intent, profile, manifest, prepared, receipts: receiptRecords, installSteps, fxInstallSelection, corePackageDigest }) {
  const payload = {
    schemaVersion: 1,
    gameId,
    componentId,
    intent,
    scopeId: prepared.plan?.scopeId || null,
    profile: profile || null,
    manifest: manifest || null,
    plan: prepared.plan?.planFingerprint || prepared.plan || null,
    inventory: prepared.inventory || null,
    receipt: prepared.receipt || null,
    receiptState: sortedReceipts(receiptRecords),
    installSteps: installSteps.map((step) => ({
      componentId: step.componentId,
      planFingerprint: step.plan?.planFingerprint || null,
      manifest: step.manifest,
      installedComponents: step.installedComponents,
      claimedSlots: step.claimedSlots,
    })),
    fxInstallSelection: fxInstallSelection || null,
    corePackageDigest: corePackageDigest || null,
  };
  return crypto.createHash('sha256').update(canonical(payload), 'utf8').digest('hex');
}

async function ensureSafeDirectory(workspace, relativePath) {
  const destination = path.resolve(workspace.rootPath, ...relativePath.split(/[\\/]+/).filter(Boolean));
  if (!within(workspace.rootPath, destination) || destination === workspace.rootPath) throw new Error('Local sandbox path escaped the workspace.');
  let current = workspace.rootPath;
  for (const segment of path.relative(workspace.rootPath, destination).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try { await fs.mkdir(current); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Local sandbox contains a link or non-directory: ${current}`);
    const real = await fs.realpath(current);
    if (!within(workspace.rootPath, real)) throw new Error('Local sandbox directory resolves outside the workspace.');
  }
  return destination;
}

function profileFor(scopeId, coreRouteId = null) {
  const profile = createProfile(GAME_ID);
  if (!profile) throw new Error('The local test profile is unavailable.');
  profile.install.scopeId = scopeId;
  profile.displayName = 'Flight Simulator 2024 isolated local test sandbox';
  if (coreRouteId) profile.selectedRoutes.core = coreRouteId;
  return profile;
}

function receiptEvidence(receipts) {
  const installedComponents = receipts.map((receipt) => ({ id: receipt.componentId, conflicts: [] }));
  const claimedSlots = receipts.flatMap((receipt) => {
    const manifest = getManifest(receipt.componentId);
    return manifest ? manifest.routes.map((route) => ({ componentId: receipt.componentId, slot: route.slot, exclusive: route.exclusive })) : [];
  });
  return { installedComponents, claimedSlots };
}

function createLocalTestSystems({ workspaceRoot } = {}) {
  const absoluteWorkspace = installCore.assertEPath(workspaceRoot);
  const pending = new Map();
  const pendingCorePackageReviews = new Map();
  let targetRoot = null;
  let dataRoot = null;
  let corePackageRoot = null;
  let selectedCorePackage = null;
  let corePackageError = null;
  let currentScopeId = null;
  let initialized = false;
  let startupError = null;
  let commitInProgress = false;

  async function receipts() {
    if (!targetRoot || !dataRoot) return [];
    return installCore.getScopeReceipts({ targetRoot, dataRoot });
  }

  async function getSnapshot() {
    if (!targetRoot || !currentScopeId) return {
      evidenceClass: 'local-test-sandbox',
      storage: 'file-backed-local-sandbox',
      storageByGame: { [GAME_ID]: 'file-backed-local-sandbox' },
      componentsByGame: {}, addonsByGame: {}, receiptsByGame: {},
      componentPackagesByGame: { [GAME_ID]: { core: null } },
      systemStatus: startupError ? 'needs-attention' : 'initializing',
      systemMessage: startupError,
    };
    const currentReceipts = await receipts();
    const installed = new Set(currentReceipts.map((receipt) => receipt.componentId));
    return {
      evidenceClass: 'local-test-sandbox',
      storage: 'file-backed-local-sandbox',
      storageByGame: { [GAME_ID]: 'file-backed-local-sandbox' },
      componentsByGame: { [GAME_ID]: {
        core: installed.has('core'),
        'image-effects': installed.has('image-effects'),
        optimfg: installed.has('optimfg'),
        unannounced: false,
      } },
      addonsByGame: { [GAME_ID]: { glassfix: installed.has('glassfix'), atmosphere: installed.has('atmosphere') } },
      receiptsByGame: { [GAME_ID]: Object.fromEntries(currentReceipts.map((receipt) => [receipt.componentId, receipt.id])) },
      fxPackagesByGame: { [GAME_ID]: Object.fromEntries(currentReceipts.filter((receipt) => receipt.componentId.startsWith('fx-')).map((receipt) => [receipt.componentId.slice(3), receipt.id])) },
      componentPackagesByGame: { [GAME_ID]: {
        core: selectedCorePackage ? {
          status: 'acquired-for-local-testing',
          version: selectedCorePackage.manifest.version,
          packageDigest: selectedCorePackage.report.packageDigest,
          sourceLabel: selectedCorePackage.report.sourceLabel,
          fileCount: selectedCorePackage.report.fileCount,
          totalBytes: selectedCorePackage.report.totalBytes,
          integrity: selectedCorePackage.report.integrity,
          authenticity: selectedCorePackage.report.authenticity,
          signatureStatus: selectedCorePackage.report.signatureStatus,
          installEligibility: selectedCorePackage.report.installEligibility,
        } : corePackageError ? { status: 'needs-review', error: corePackageError } : null,
      } },
      scopeId: currentScopeId,
      systemStatus: startupError ? 'needs-attention' : initialized ? 'ready' : 'initializing',
      systemMessage: startupError,
    };
  }

  async function initialize() {
    try {
      const workspace = await installCore.openRoot(absoluteWorkspace);
      targetRoot = await ensureSafeDirectory(workspace, SANDBOX_RELATIVE);
      dataRoot = await ensureSafeDirectory(workspace, STATE_RELATIVE);
      corePackageRoot = await ensureSafeDirectory(workspace, CORE_PACKAGE_RELATIVE);
      if (within(targetRoot, dataRoot) || within(dataRoot, targetRoot)) throw new Error('Sandbox receipts must be stored outside the synthetic game root.');
      const root = await installCore.openRoot(targetRoot);
      currentScopeId = root.scopeId;
      const recovery = await installCore.recoverInterruptedInstalls({ targetRoot, dataRoot });
      const removalRecovery = await installCore.recoverInterruptedRemovals({ targetRoot, dataRoot });
      if (recovery.status === 'needs-review' || removalRecovery.status === 'needs-review') {
        const issues = [...(recovery.issues || []), ...(removalRecovery.issues || [])];
        throw new Error(issues.join(' ') || 'An interrupted local sandbox operation needs review.');
      }
      const previousBundledEffectsReceipt = (await receipts()).find((receipt) => receipt.componentId === 'image-effects' && receipt.files.length === 1 && receipt.files[0].path === 'OptiShade/ImageEffects/catalog.fixture');
      if (previousBundledEffectsReceipt) {
        const oldRemoval = await installCore.previewFileRemoval({ targetRoot, dataRoot, componentId: 'image-effects' });
        const result = await installCore.applyFileRemoval({
          targetRoot, dataRoot, receipt: oldRemoval.receipt, plan: oldRemoval.plan, inventory: oldRemoval.inventory,
          confirmation: { confirmedReceiptId: oldRemoval.receipt.id, confirmedScopeId: oldRemoval.plan.scopeId, removeConfirmed: true, reviewConfirmed: true },
        });
        if (result.status !== 'removed') throw new Error(result.error || 'The previous Image Effects fixture could not be safely separated from Core.');
      }
      try {
        selectedCorePackage = await packageAcquisition.readSelectedPackage({ stagingRoot: corePackageRoot, expectedPackageId: 'core' });
        corePackageError = null;
      } catch (error) {
        selectedCorePackage = null;
        corePackageError = error.message || 'The acquired Core package needs review.';
      }
      initialized = true;
      startupError = null;
    } catch (error) {
      initialized = false;
      startupError = error.message || 'The local test sandbox could not be prepared.';
    }
    return getSnapshot();
  }

  async function previewOperation({ gameId, componentId, intent, fxInstallSelection } = {}) {
    if (!initialized) return { ok: false, error: startupError || 'The isolated local sandbox is not ready.' };
    if (gameId !== GAME_ID || !getComponentIds().includes(componentId) || !['install', 'remove', 'repair'].includes(intent)) {
      return { ok: false, error: 'This component action is not available in the isolated local test sandbox.' };
    }

    try {
      const currentReceipts = await receipts();
      if (componentId === 'core' && intent !== 'remove' && corePackageError) return { ok: false, error: corePackageError };
      if (componentId === 'core' && intent === 'install' && !selectedCorePackage) return { ok: false, error: 'Acquire and verify a Core package before installing Core in the local sandbox.' };
      const existing = currentReceipts.find((receipt) => receipt.componentId === componentId);
      if (componentId === 'core' && intent === 'remove' && currentReceipts.some((receipt) => receipt.componentId !== 'core')) {
        return { ok: false, error: 'Remove optional components and FX packages before removing Core.' };
      }
      if (componentId === 'image-effects' && intent === 'remove' && currentReceipts.some((receipt) => FX_COMPONENT_IDS.includes(receipt.componentId))) {
        return { ok: false, error: 'Remove installed FX packages in Image Effects before removing Image Effects.' };
      }
      let prepared;
      let additionalPlans = [];
      let installSteps = [];
      let normalizedFxSelection = null;
      if (intent === 'install') {
        if (existing) return { ok: false, error: `${getDefinition(componentId).displayName} already has a local sandbox receipt.` };
        const evidence = receiptEvidence(currentReceipts);
        const manifest = getManifestFor(componentId);
        const selectedCoreRoute = selectedCorePackage?.manifest?.routes?.find((route) => route.api === 'd3d12')?.id;
        const profile = profileFor(currentScopeId, selectedCoreRoute);
        prepared = await installCore.previewFileInstall({
          targetRoot, dataRoot, profile, manifest,
          installedComponents: evidence.installedComponents,
          claimedSlots: evidence.claimedSlots,
        });
        installSteps = [{
          componentId,
          manifest,
          plan: prepared.plan,
          inventory: prepared.inventory,
          installedComponents: evidence.installedComponents,
          claimedSlots: evidence.claimedSlots,
        }];
        if (componentId === 'image-effects') {
          const selection = fxInstallSelection && typeof fxInstallSelection === 'object' ? fxInstallSelection : { mode: 'none', packageIds: [] };
          const mode = ['all', 'preset', 'none'].includes(selection.mode) ? selection.mode : null;
          if (!mode) return { ok: false, error: 'Choose a valid Image Effects installation option.' };
          let packageIds = mode === 'all' ? [...FX_COMPONENT_IDS] : mode === 'preset' ? selection.packageIds : [];
          if (!Array.isArray(packageIds) || packageIds.length > FX_COMPONENT_IDS.length || new Set(packageIds).size !== packageIds.length || packageIds.some((id) => !FX_COMPONENT_IDS.includes(id))) {
            return { ok: false, error: 'The selected preset references an unsupported FX package.' };
          }
          normalizedFxSelection = {
            mode,
            presetId: typeof selection.presetId === 'string' ? selection.presetId.slice(0, 80) : null,
            presetName: typeof selection.presetName === 'string' ? selection.presetName.slice(0, 80) : null,
            packageIds,
          };
          let virtualInstalled = [...evidence.installedComponents, { id: 'image-effects', conflicts: [] }];
          let virtualSlots = [
            ...evidence.claimedSlots,
            ...getManifest('image-effects').routes.map((route) => ({ componentId: 'image-effects', slot: route.slot, exclusive: route.exclusive })),
          ];
          for (const packageId of packageIds) {
            const fxManifest = getManifest(packageId);
            const fxPreview = await installCore.previewFileInstall({
              targetRoot, dataRoot, profile, manifest: fxManifest,
              installedComponents: virtualInstalled,
              claimedSlots: virtualSlots,
            });
            additionalPlans.push({
              component: { id: packageId, name: getDefinition(packageId).displayName, version: getDefinition(packageId).version },
              plan: fxPreview.plan,
              targetPaths: fxPreview.targetPaths || [],
            });
            installSteps.push({
              componentId: packageId,
              manifest: fxManifest,
              plan: fxPreview.plan,
              inventory: fxPreview.inventory,
              installedComponents: virtualInstalled,
              claimedSlots: virtualSlots,
            });
            virtualInstalled = [...virtualInstalled, { id: packageId, conflicts: [] }];
            virtualSlots = [...virtualSlots, ...fxManifest.routes.map((route) => ({ componentId: packageId, slot: route.slot, exclusive: route.exclusive }))];
          }
        }
      } else if (intent === 'remove') {
        prepared = await installCore.previewFileRemoval({ targetRoot, dataRoot, componentId });
      } else {
        prepared = await installCore.previewFileRepair({ targetRoot, dataRoot, componentId, manifest: getManifestFor(componentId) });
      }
      if (!prepared.plan) return { ok: false, error: prepared.error || 'The local sandbox plan could not be prepared.' };
      if (intent === 'install' && installSteps.length > 1) {
        const paths = new Map();
        for (const step of installSteps) {
          for (const file of step.manifest.files) {
            const key = file.path.toLowerCase();
            if (paths.has(key)) return { ok: false, error: `Combined package plans overlap at ${file.path}. Install the components separately after reviewing the conflict.` };
            paths.set(key, step.componentId);
          }
        }
      }
      const reviewReceipts = sortedReceipts(currentReceipts);
      const selectedCoreRoute = selectedCorePackage?.manifest?.routes?.find((route) => route.api === 'd3d12')?.id;
      const reviewProfile = intent === 'install' ? profileFor(currentScopeId, selectedCoreRoute) : null;
      const reviewManifest = intent === 'remove' ? getManifestFor(componentId) : (intent === 'install' || intent === 'repair' ? getManifestFor(componentId) : null);
      const reviewFingerprint = operationFingerprint({
        gameId,
        componentId,
        intent,
        profile: reviewProfile,
        manifest: reviewManifest,
        prepared,
        receipts: reviewReceipts,
        installSteps,
        fxInstallSelection: normalizedFxSelection,
        corePackageDigest: componentId === 'core' ? selectedCorePackage?.report?.packageDigest : null,
      });
      const operationId = `localtest-${crypto.randomUUID()}`;
      pending.set(operationId, {
        gameId,
        componentId,
        intent,
        profile: reviewProfile,
        manifest: reviewManifest,
        receipt: prepared.receipt || existing,
        plan: prepared.plan,
        inventory: prepared.inventory,
        installedComponents: intent === 'install' ? receiptEvidence(currentReceipts).installedComponents : [],
        claimedSlots: intent === 'install' ? receiptEvidence(currentReceipts).claimedSlots : [],
        installSteps,
        fxInstallSelection: normalizedFxSelection,
        reviewFingerprint,
        reviewReceipts,
        corePackageDigest: componentId === 'core' ? selectedCorePackage?.report?.packageDigest : null,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      const definition = getDefinition(componentId);
      return {
        ok: true,
        operationId,
        intent,
        component: { id: componentId, name: definition.displayName, version: definition.version },
        evidenceClass: 'local-test-sandbox',
        storage: 'file-backed-local-sandbox',
        scopeLabel: 'Isolated E: workspace sandbox',
        targetLabel: 'delete when work is complete/test-results/local-test-sandbox/msfs24/game-root',
        targetPaths: [...new Set([
          ...(prepared.targetPaths || prepared.receipt?.files?.map((file) => file.path) || []),
          ...additionalPlans.flatMap((item) => item.targetPaths),
        ])],
        fileCount: intent === 'install'
          ? installSteps.reduce((count, step) => count + (step.plan?.actions || []).filter((action) => action.path).length, 0)
          : prepared.targetPaths?.length || prepared.plan.actions?.length || 0,
        plan: prepared.plan,
        planFingerprint: reviewFingerprint,
        additionalPlans,
        fxInstallSelection: normalizedFxSelection,
      };
    } catch (error) {
      return { ok: false, error: error.message || 'The local sandbox plan could not be prepared.' };
    }
  }

  async function confirmOperation(options = {}) {
    if (commitInProgress) return { status: 'blocked', error: 'Another local sandbox operation is being committed. Retry after it finishes.' };
    commitInProgress = true;
    try { return await confirmOperationLocked(options); }
    finally { commitInProgress = false; }
  }

  async function rollbackCompositeComponents(componentIds) {
    const removed = [];
    for (const componentId of [...componentIds].reverse()) {
      const preview = await installCore.previewFileRemoval({ targetRoot, dataRoot, componentId });
      if (!preview.plan || preview.plan.status === 'blocked') {
        return { ok: false, removed, error: preview.error || preview.plan?.blockers?.join(' ') || `Could not prepare rollback of ${componentId}.` };
      }
      const result = await installCore.applyFileRemoval({
        targetRoot, dataRoot, receipt: preview.receipt, plan: preview.plan, inventory: preview.inventory,
        confirmation: { confirmedReceiptId: preview.receipt.id, confirmedScopeId: preview.plan.scopeId, removeConfirmed: true, reviewConfirmed: true },
      });
      if (result.status !== 'removed') {
        return { ok: false, removed, error: result.error || `Rollback preserved files for ${componentId}; manual review is required.` };
      }
      removed.push(componentId);
    }
    return { ok: true, removed };
  }

  async function confirmOperationLocked({ operationId, confirmedLocalDemoOnly, confirmedPlanFingerprint, reviewConfirmed, simulateFailure = false } = {}) {
    const work = pending.get(operationId);
    if (!work) return { status: 'blocked', error: 'The reviewed local sandbox plan has expired. Create a fresh preview.' };
    if (work.expiresAt < Date.now()) {
      pending.delete(operationId);
      return { status: 'blocked', error: 'The reviewed local sandbox plan expired. Create a fresh preview.' };
    }
    if (work.gameId !== GAME_ID || confirmedLocalDemoOnly !== true) return { status: 'blocked', error: 'Confirm the isolated local sandbox operation.' };
    if (confirmedPlanFingerprint !== work.reviewFingerprint) {
      pending.delete(operationId);
      return { status: 'blocked', error: 'The confirmed fingerprint does not match the reviewed plan. Create a fresh preview.', snapshot: await getSnapshot(), evidenceClass: 'local-test-sandbox' };
    }
    const initialReceipts = sortedReceipts(await receipts());
    if (canonical(initialReceipts) !== canonical(work.reviewReceipts)
      || (work.componentId === 'core' && work.intent !== 'remove' && work.corePackageDigest !== selectedCorePackage?.report?.packageDigest)) {
      pending.delete(operationId);
      return { status: 'blocked', error: 'The sandbox receipts or acquired Core package changed after review. Create a fresh plan.', snapshot: await getSnapshot(), evidenceClass: 'local-test-sandbox' };
    }
    let result;
    const failureAfterAction = simulateFailure ? () => { throw new Error('Synthetic local sandbox interruption requested for recovery verification.'); } : undefined;
    if (work.intent === 'install') {
      const preflight = [];
      for (const step of work.installSteps) {
        const freshPreview = await installCore.previewFileInstall({
          targetRoot, dataRoot, profile: work.profile, manifest: step.manifest,
          installedComponents: step.installedComponents,
          claimedSlots: step.claimedSlots,
        });
        if (!freshPreview.plan || freshPreview.plan.status === 'blocked'
          || freshPreview.plan.planFingerprint !== step.plan?.planFingerprint
          || canonical(freshPreview.inventory) !== canonical(step.inventory)) {
          result = { status: 'blocked', error: freshPreview.error || freshPreview.plan?.blockers?.join(' ') || 'The package plan or exact target inventory changed after review.' };
          pending.delete(operationId);
          return { ...result, snapshot: await getSnapshot(), evidenceClass: 'local-test-sandbox' };
        }
        preflight.push(step);
      }
      const completed = [];
      for (let index = 0; index < preflight.length; index += 1) {
        const step = preflight[index];
        result = await installCore.applyFileInstall({
          targetRoot, dataRoot, profile: work.profile, manifest: step.manifest,
          plan: step.plan, inventory: step.inventory,
          installedComponents: step.installedComponents,
          claimedSlots: step.claimedSlots,
          payloads: Object.fromEntries(step.manifest.files.map((file) => [file.path, getPayloadFor(step.componentId, file.path)])),
          confirmation: {
            confirmedPlanId: step.plan.planId,
            confirmedScopeId: step.plan.scopeId,
            installConfirmed: true,
            reviewConfirmed: reviewConfirmed === true,
          },
          failureAfterAction: simulateFailure && (preflight.length === 1 || index === preflight.length - 1) ? failureAfterAction : undefined,
        });
        if (result.status !== 'installed') {
          if (completed.length && !['needs-recovery', 'installed-needs-recovery'].includes(result.status)) {
            const rollback = await rollbackCompositeComponents(completed);
            if (rollback.ok) {
              result = { ...result, status: 'rolled-back', changed: true, completedComponents: [], rolledBackComponents: rollback.removed };
            } else {
              const completedSet = new Set(completed);
              const stillInstalled = (await receipts()).filter((receipt) => completedSet.has(receipt.componentId)).map((receipt) => receipt.componentId);
              result = { ...result, status: 'partially-installed', changed: true, completedComponents: stillInstalled, rolledBackComponents: rollback.removed, rollbackError: rollback.error };
            }
          } else if (completed.length) {
            result = { ...result, status: 'partially-installed', changed: true, completedComponents: completed };
          }
          break;
        }
        completed.push(step.componentId);
      }
      if (result?.status === 'installed' && completed.length) result = { ...result, completedComponents: completed };
    } else if (work.intent === 'remove') {
      result = await installCore.applyFileRemoval({
        targetRoot, dataRoot, receipt: work.receipt,
        plan: work.plan, inventory: work.inventory,
        confirmation: {
          confirmedReceiptId: work.receipt?.id,
          confirmedScopeId: work.plan.scopeId,
          removeConfirmed: true,
          reviewConfirmed: reviewConfirmed === true,
        },
        failureAfterAction,
      });
    } else {
      result = await installCore.applyFileRepair({
        targetRoot, dataRoot, receipt: work.receipt, manifest: work.manifest,
        plan: work.plan, inventory: work.inventory,
        payloads: Object.fromEntries(work.manifest.files.map((file) => [file.path, getPayloadFor(work.componentId, file.path)])),
        confirmation: {
          confirmedReceiptId: work.receipt?.id,
          confirmedScopeId: work.plan.scopeId,
          repairConfirmed: true,
          reviewConfirmed: reviewConfirmed === true,
        },
        failureAfterAction,
      });
    }
    if (['needs-recovery', 'installed-needs-recovery'].includes(result.status)) {
      initialized = false;
      startupError = result.error || 'A local sandbox transaction needs recovery.';
    }
    pending.delete(operationId);
    return { ...result, snapshot: await getSnapshot(), evidenceClass: 'local-test-sandbox' };
  }

  function cancelOperation({ operationId } = {}) {
    pending.delete(operationId);
    return { ok: true };
  }

  async function verifyComponent({ gameId, componentId } = {}) {
    if (!initialized) return { ok: false, error: startupError || 'The isolated local sandbox is not ready.' };
    if (gameId !== GAME_ID || !getComponentIds().includes(componentId)) return { ok: false, error: 'Verification is available only for a component in the isolated local test sandbox.' };
    try {
      return {
        ok: true,
        evidenceClass: 'local-test-sandbox',
        storage: 'file-backed-local-sandbox',
        result: await installCore.inspectFileComponent({ targetRoot, dataRoot, componentId, manifest: getManifestFor(componentId) }),
      };
    } catch (error) {
      return { ok: false, error: error.message || 'The component could not be verified.' };
    }
  }

  async function reset() {
    if (commitInProgress) throw new Error('Wait for the current local sandbox operation to finish before resetting the sandbox.');
    commitInProgress = true;
    try { return await resetLocked(); }
    finally { commitInProgress = false; }
  }

  async function resetLocked() {
    if (!initialized) return getSnapshot();
    const currentReceipts = await receipts();
    for (const componentId of RESET_REMOVAL_ORDER) {
      if (!currentReceipts.some((receipt) => receipt.componentId === componentId)) continue;
      const preview = await installCore.previewFileRemoval({ targetRoot, dataRoot, componentId });
      if (!preview.plan || preview.plan.status === 'blocked') throw new Error(preview.error || `Could not prepare removal of ${componentId}.`);
      const result = await installCore.applyFileRemoval({
        targetRoot, dataRoot, receipt: preview.receipt, plan: preview.plan, inventory: preview.inventory,
        confirmation: { confirmedReceiptId: preview.receipt.id, confirmedScopeId: preview.plan.scopeId, removeConfirmed: true, reviewConfirmed: true },
      });
      if (!['removed', 'removed-with-preserved-files'].includes(result.status)) throw new Error(result.error || `Could not remove ${componentId} from the local sandbox.`);
    }
    pending.clear();
    return getSnapshot();
  }

  async function recover() {
    if (!targetRoot || !dataRoot) return initialize();
    const installs = await installCore.recoverInterruptedInstalls({ targetRoot, dataRoot });
    const removals = await installCore.recoverInterruptedRemovals({ targetRoot, dataRoot });
    if ([installs.status, removals.status].includes('needs-review')) {
      startupError = [...(installs.issues || []), ...(removals.issues || [])].join(' ') || 'The sandbox needs manual review.';
      initialized = false;
      return getSnapshot();
    }
    startupError = null;
    initialized = true;
    return getSnapshot();
  }

  function getManifestFor(componentId) {
    return componentId === 'core' && selectedCorePackage ? selectedCorePackage.manifest : getManifest(componentId);
  }

  function getPayloadFor(componentId, filePath) {
    if (componentId === 'core' && selectedCorePackage) return selectedCorePackage.payloads[filePath];
    return getPayload(componentId);
  }

  async function inspectCorePackage({ sourcePath: selectedSourcePath } = {}) {
    if (!initialized || !corePackageRoot) return { ok: false, error: startupError || 'The isolated local sandbox is not ready.' };
    try {
      const sourcePath = selectedSourcePath || path.resolve(__dirname, '..', '..', '..', CORE_PACKAGE_FIXTURE);
      const inspected = await packageAcquisition.inspectPackageDirectory({ sourcePath, expectedPackageId: 'core' });
      const reviewId = `core-package-${crypto.randomUUID()}`;
      pendingCorePackageReviews.set(reviewId, {
        sourcePath,
        packageDigest: inspected.report.packageDigest,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      return { ok: true, reviewId, report: inspected.report, sourceKind: selectedSourcePath ? 'local-package-folder' : 'offline-synthetic-feed' };
    } catch (error) {
      return { ok: false, error: error.message || 'The local Core package could not be inspected.' };
    }
  }

  async function stageCorePackage({ reviewId } = {}) {
    if (commitInProgress) return { ok: false, error: 'Wait for the current local sandbox operation to finish before staging Core.' };
    commitInProgress = true;
    try { return await stageCorePackageLocked({ reviewId }); }
    finally { commitInProgress = false; }
  }

  async function stageCorePackageLocked({ reviewId } = {}) {
    if (!initialized || !corePackageRoot) return { ok: false, error: startupError || 'The isolated local sandbox is not ready.' };
    const review = pendingCorePackageReviews.get(reviewId);
    if (!review || review.expiresAt < Date.now()) return { ok: false, error: 'The Core package review expired. Review the package again.' };
    pendingCorePackageReviews.delete(reviewId);
    try {
      const currentReceipts = await receipts();
      if (currentReceipts.some((receipt) => receipt.componentId === 'core')
        && selectedCorePackage?.report.packageDigest !== review.packageDigest) {
        return { ok: false, error: 'Remove Core and its dependent components before replacing the acquired Core package.' };
      }
      const staged = await packageAcquisition.stagePackage({
        sourcePath: review.sourcePath,
        stagingRoot: corePackageRoot,
        expectedPackageId: 'core',
        expectedPackageDigest: review.packageDigest,
      });
      if (staged.packageDigest !== review.packageDigest) return { ok: false, error: 'The Core package changed after review. Review it again before staging.' };
      selectedCorePackage = await packageAcquisition.readSelectedPackage({ stagingRoot: corePackageRoot, expectedPackageId: 'core' });
      if (!selectedCorePackage || selectedCorePackage.report.packageDigest !== review.packageDigest) throw new Error('The staged Core package did not match its reviewed hash record.');
      corePackageError = null;
      return { ok: true, report: staged, snapshot: await getSnapshot() };
    } catch (error) {
      corePackageError = error.message || 'The Core package could not be staged.';
      return { ok: false, error: corePackageError };
    }
  }

  return Object.freeze({ initialize, getSnapshot, previewOperation, confirmOperation, cancelOperation, verifyComponent, inspectCorePackage, stageCorePackage, reset, recover });
}

module.exports = { GAME_ID, createLocalTestSystems };
