'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createLocalTestSystems, GAME_ID } = require('../src/index.cjs');

const workspaceRoot = path.resolve(__dirname, '..', '..', '..');
const resultsRoot = path.join(workspaceRoot, 'delete when work is complete', 'test-results');

function isContained(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function makeWorkspace(t) {
  await fs.mkdir(resultsRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(resultsRoot, 'local-test-systems-'));
  assert.ok(isContained(workspaceRoot, root));
  t.after(async () => {
    if (!isContained(resultsRoot, root)) throw new Error('Refusing to remove a test workspace outside test-results.');
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

function targetFor(root) {
  return path.join(root, 'delete when work is complete', 'test-results', 'local-test-sandbox', GAME_ID, 'game-root');
}

async function ensureCoreInstalled(systems) {
  const snapshot = await systems.getSnapshot();
  if (snapshot.componentsByGame[GAME_ID]?.core) return;
  if (!snapshot.componentPackagesByGame?.[GAME_ID]?.core) {
    const review = await systems.inspectCorePackage();
    assert.equal(review.ok, true, review.error);
    const staged = await systems.stageCorePackage({ reviewId: review.reviewId });
    assert.equal(staged.ok, true, staged.error);
  }
  const preview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'install' });
  assert.equal(preview.ok, true, preview.error);
  const result = await systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: preview.planFingerprint, reviewConfirmed: true });
  assert.equal(result.status, 'installed', result.error || 'Core should install as its own package.');
}

async function runOperation(systems, componentId, intent, options = {}) {
  const { fxInstallSelection, ...confirmOptions } = options;
  if (intent === 'install' && componentId !== 'core') await ensureCoreInstalled(systems);
  const preview = await systems.previewOperation({ gameId: GAME_ID, componentId, intent, ...(fxInstallSelection ? { fxInstallSelection } : {}) });
  assert.equal(preview.ok, true, preview.error);
  assert.equal(preview.evidenceClass, 'local-test-sandbox');
  assert.equal(preview.storage, 'file-backed-local-sandbox');
  assert.ok(preview.targetPaths.every((item) => !path.isAbsolute(item) && !item.includes('..')));
  return systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: preview.planFingerprint, reviewConfirmed: true, ...confirmOptions });
}

test('initialization prepares an empty sandbox inside its E: workspace', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  const snapshot = await systems.initialize();

  assert.equal(snapshot.systemStatus, 'ready', snapshot.systemMessage || '');
  assert.equal(snapshot.componentsByGame[GAME_ID].core, false);
  assert.equal(snapshot.componentsByGame[GAME_ID]['image-effects'], false);
  assert.equal(snapshot.storageByGame[GAME_ID], 'file-backed-local-sandbox');
  assert.equal(snapshot.receiptsByGame[GAME_ID].core, undefined);
  assert.equal(snapshot.receiptsByGame[GAME_ID]['image-effects'], undefined);
  assert.equal(snapshot.componentPackagesByGame[GAME_ID].core, null);
  const blockedInstall = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'install' });
  assert.equal(blockedInstall.ok, false);
  assert.match(blockedInstall.error, /Acquire.*Core package/i);
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'Core', 'foundation.fixture')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'ImageEffects', 'component.fixture')), { code: 'ENOENT' });
  assert.equal(isContained(root, targetFor(root)), true);
});

test('optional component install is file-backed and survives a launcher-system restart', async (t) => {
  const root = await makeWorkspace(t);
  const first = createLocalTestSystems({ workspaceRoot: root });
  await first.initialize();
  const result = await runOperation(first, 'glassfix', 'install');

  assert.equal(result.status, 'installed', result.error || '');
  assert.ok(result.receipt.id);
  assert.equal(result.snapshot.addonsByGame[GAME_ID].glassfix, true);
  await fs.access(path.join(targetFor(root), 'OptiShade', 'Addons', 'GlassCockpitFix.fixture'));

  const restarted = createLocalTestSystems({ workspaceRoot: root });
  const afterRestart = await restarted.initialize();
  assert.equal(afterRestart.systemStatus, 'ready');
  assert.equal(afterRestart.addonsByGame[GAME_ID].glassfix, true);
  assert.equal(afterRestart.receiptsByGame[GAME_ID].glassfix, result.receipt.id);
});

test('install confirmation is bound to the displayed fingerprint and receipt baseline', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await ensureCoreInstalled(systems);

  const mismatched = await systems.previewOperation({ gameId: GAME_ID, componentId: 'atmosphere', intent: 'install' });
  assert.equal(mismatched.ok, true, mismatched.error);
  assert.match(mismatched.planFingerprint, /^[a-f0-9]{64}$/);
  const rejected = await systems.confirmOperation({
    operationId: mismatched.operationId,
    confirmedLocalDemoOnly: true,
    confirmedPlanFingerprint: '0'.repeat(64),
    reviewConfirmed: true,
  });
  assert.equal(rejected.status, 'blocked');
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'Addons', 'AtmosphereMod.fixture')), { code: 'ENOENT' });

  const stale = await systems.previewOperation({ gameId: GAME_ID, componentId: 'atmosphere', intent: 'install' });
  assert.equal(stale.ok, true, stale.error);
  const other = await systems.previewOperation({ gameId: GAME_ID, componentId: 'glassfix', intent: 'install' });
  assert.equal(other.ok, true, other.error);
  const otherResult = await systems.confirmOperation({
    operationId: other.operationId,
    confirmedLocalDemoOnly: true,
    confirmedPlanFingerprint: other.planFingerprint,
    reviewConfirmed: true,
  });
  assert.equal(otherResult.status, 'installed');
  const replay = await systems.confirmOperation({
    operationId: other.operationId,
    confirmedLocalDemoOnly: true,
    confirmedPlanFingerprint: other.planFingerprint,
    reviewConfirmed: true,
  });
  assert.equal(replay.status, 'blocked');
  assert.match(replay.error, /expired|fresh preview/i);

  const staleResult = await systems.confirmOperation({
    operationId: stale.operationId,
    confirmedLocalDemoOnly: true,
    confirmedPlanFingerprint: stale.planFingerprint,
    reviewConfirmed: true,
  });
  assert.equal(staleResult.status, 'blocked');
  assert.match(staleResult.error, /receipts .* changed after review/i);
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'Addons', 'AtmosphereMod.fixture')), { code: 'ENOENT' });
});

test('simultaneous sandbox confirmations serialize so only one plan commits', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await ensureCoreInstalled(systems);
  const first = await systems.previewOperation({ gameId: GAME_ID, componentId: 'atmosphere', intent: 'install' });
  const second = await systems.previewOperation({ gameId: GAME_ID, componentId: 'glassfix', intent: 'install' });
  assert.equal(first.ok, true, first.error);
  assert.equal(second.ok, true, second.error);

  const results = await Promise.all([
    systems.confirmOperation({ operationId: first.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: first.planFingerprint, reviewConfirmed: true }),
    systems.confirmOperation({ operationId: second.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: second.planFingerprint, reviewConfirmed: true }),
  ]);
  assert.equal(results[0].status, 'installed');
  assert.equal(results[1].status, 'blocked');
  const snapshot = await systems.getSnapshot();
  assert.equal(snapshot.addonsByGame[GAME_ID].atmosphere, true);
  assert.equal(snapshot.addonsByGame[GAME_ID].glassfix, false);
});

test('Core is independently installable and required before optional components', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  const initial = await systems.initialize();
  assert.equal(initial.componentsByGame[GAME_ID].core, false);

  const blocked = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'none' } });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.plan.status, 'blocked');

  const packageReview = await systems.inspectCorePackage();
  assert.equal(packageReview.ok, true, packageReview.error);
  assert.equal(packageReview.report.authenticity, 'unverified-local-import');
  assert.equal(packageReview.report.signatureStatus, 'not-checked');
  const acquired = await systems.stageCorePackage({ reviewId: packageReview.reviewId });
  assert.equal(acquired.ok, true, acquired.error);
  assert.equal(acquired.report.stageStatus, 'staged-and-reverified');
  assert.equal(acquired.snapshot.componentPackagesByGame[GAME_ID].core.status, 'acquired-for-local-testing');

  const installed = await runOperation(systems, 'core', 'install');
  assert.equal(installed.status, 'installed');
  assert.equal(installed.snapshot.componentsByGame[GAME_ID].core, true);
  await fs.access(path.join(targetFor(root), 'OptiShade', 'Core', 'foundation.fixture'));

  await runOperation(systems, 'image-effects', 'install', { fxInstallSelection: { mode: 'none', packageIds: [] } });
  const blockedRemoval = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'remove' });
  assert.equal(blockedRemoval.ok, false);
  assert.match(blockedRemoval.error, /Remove optional components/);
  await runOperation(systems, 'image-effects', 'remove');
  const removedCore = await runOperation(systems, 'core', 'remove');
  assert.equal(removedCore.status, 'removed');
  assert.equal(removedCore.snapshot.componentsByGame[GAME_ID].core, false);
});

test('Image Effects preset selection installs only the selected preset FX packages', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await ensureCoreInstalled(systems);
  const selection = { mode: 'preset', presetId: 'preset-harbor', presetName: 'Harbor Morning', packageIds: ['fx-cloud-contrast'] };
  const preview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: selection });
  assert.equal(preview.ok, true, preview.error);
  assert.equal(preview.fxInstallSelection.mode, 'preset');
  assert.deepEqual(preview.additionalPlans.map((entry) => entry.component.id), ['fx-cloud-contrast']);
  assert.equal(preview.fileCount, 2);
  assert.deepEqual(new Set(preview.targetPaths), new Set([
    'OptiShade/ImageEffects/component.fixture',
    'OptiShade/ImageEffects/Shaders/CloudContrast.fixture',
  ]));

  const result = await systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: preview.planFingerprint, reviewConfirmed: true });
  assert.equal(result.status, 'installed');
  assert.equal(result.snapshot.componentsByGame[GAME_ID]['image-effects'], true);
  assert.ok(result.snapshot.fxPackagesByGame[GAME_ID]['cloud-contrast']);
  assert.equal(result.snapshot.fxPackagesByGame[GAME_ID]['cinematic-bloom'], undefined);
  await fs.access(path.join(targetFor(root), 'OptiShade', 'ImageEffects', 'Shaders', 'CloudContrast.fixture'));

  const removeImageEffects = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'remove' });
  assert.equal(removeImageEffects.ok, false);
  assert.match(removeImageEffects.error, /Remove installed FX packages/);
  await runOperation(systems, 'fx-cinematic-bloom', 'install');
  const removedFx = await runOperation(systems, 'fx-cloud-contrast', 'remove');
  assert.equal(removedFx.status, 'removed');
  assert.equal(removedFx.snapshot.fxPackagesByGame[GAME_ID]['cloud-contrast'], undefined);
  const removedLaterFx = await runOperation(systems, 'fx-cinematic-bloom', 'remove');
  assert.equal(removedLaterFx.status, 'removed');
  const removedImageEffects = await runOperation(systems, 'image-effects', 'remove');
  assert.equal(removedImageEffects.status, 'removed');
  assert.equal(removedImageEffects.snapshot.componentsByGame[GAME_ID]['image-effects'], false);
});

test('Image Effects offers a no-extra-FX install and an all-packages install preview', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await ensureCoreInstalled(systems);
  const none = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'none', packageIds: [] } });
  assert.equal(none.ok, true, none.error);
  assert.equal(none.additionalPlans.length, 0);
  assert.equal(none.fileCount, 1);
  await systems.cancelOperation({ operationId: none.operationId });
  const noneInstall = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'none', packageIds: [] } });
  const noneResult = await systems.confirmOperation({ operationId: noneInstall.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: noneInstall.planFingerprint, reviewConfirmed: true });
  assert.equal(noneResult.status, 'installed');
  assert.equal(noneResult.snapshot.componentsByGame[GAME_ID]['image-effects'], true);
  assert.deepEqual(noneResult.snapshot.fxPackagesByGame[GAME_ID], {});
  await runOperation(systems, 'fx-runway-detail', 'install');
  await runOperation(systems, 'fx-runway-detail', 'remove');
  await runOperation(systems, 'image-effects', 'remove');

  const all = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'all' } });
  assert.equal(all.ok, true, all.error);
  assert.deepEqual(all.additionalPlans.map((entry) => entry.component.id), ['fx-cinematic-bloom', 'fx-cloud-contrast', 'fx-runway-detail']);
  assert.equal(all.fileCount, 4);
  assert.equal(all.targetPaths.length, 4);
  await systems.cancelOperation({ operationId: all.operationId });
  const allInstall = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'all' } });
  const allResult = await systems.confirmOperation({ operationId: allInstall.operationId, confirmedLocalDemoOnly: true, confirmedPlanFingerprint: allInstall.planFingerprint, reviewConfirmed: true });
  assert.equal(allResult.status, 'installed');
  assert.deepEqual(Object.keys(allResult.snapshot.fxPackagesByGame[GAME_ID]).sort(), ['cinematic-bloom', 'cloud-contrast', 'runway-detail']);
});

test('a failed final Image Effects package rolls back the complete composite install', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await ensureCoreInstalled(systems);
  const preview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'image-effects', intent: 'install', fxInstallSelection: { mode: 'all' } });
  assert.equal(preview.ok, true, preview.error);

  const result = await systems.confirmOperation({
    operationId: preview.operationId,
    confirmedLocalDemoOnly: true,
    confirmedPlanFingerprint: preview.planFingerprint,
    reviewConfirmed: true,
    simulateFailure: true,
  });
  assert.equal(result.status, 'rolled-back', result.error || result.rollbackError || 'Composite rollback should finish cleanly.');
  assert.deepEqual(result.rolledBackComponents, ['fx-cloud-contrast', 'fx-cinematic-bloom', 'image-effects']);
  assert.equal(result.snapshot.componentsByGame[GAME_ID].core, true);
  assert.equal(result.snapshot.componentsByGame[GAME_ID]['image-effects'], false);
  assert.deepEqual(result.snapshot.fxPackagesByGame[GAME_ID], {});
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'ImageEffects', 'component.fixture')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'ImageEffects', 'Shaders', 'CinematicBloom.fixture')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'ImageEffects', 'Shaders', 'CloudContrast.fixture')), { code: 'ENOENT' });
});

test('receipt-based removal preserves a modified synthetic file and unrelated user file', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await runOperation(systems, 'atmosphere', 'install');
  const target = targetFor(root);
  const ownedPath = path.join(target, 'OptiShade', 'Addons', 'AtmosphereMod.fixture');
  const unrelatedPath = path.join(target, 'unrelated', 'keep.txt');
  await fs.writeFile(ownedPath, 'user-modified local fixture');
  await fs.mkdir(path.dirname(unrelatedPath), { recursive: true });
  await fs.writeFile(unrelatedPath, 'preserve me');

  const result = await runOperation(systems, 'atmosphere', 'remove');
  assert.equal(result.status, 'removed-with-preserved-files');
  assert.deepEqual(result.preserved, ['OptiShade/Addons/AtmosphereMod.fixture']);
  assert.equal(await fs.readFile(ownedPath, 'utf8'), 'user-modified local fixture');
  assert.equal(await fs.readFile(unrelatedPath, 'utf8'), 'preserve me');
  assert.equal(result.snapshot.addonsByGame[GAME_ID].atmosphere, true);
});

test('simulated interrupted install rolls back its synthetic file and receipt', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  const result = await runOperation(systems, 'optimfg', 'install', { simulateFailure: true });

  assert.equal(result.status, 'rolled-back');
  assert.equal(result.snapshot.componentsByGame[GAME_ID].optimfg, false);
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'OptiMFG', 'provider.fixture')), { code: 'ENOENT' });
});

test('sandbox API rejects other games and never accepts a renderer-supplied install path', async (t) => {
  const root = await makeWorkspace(t);
  const outside = path.join(root, 'must-not-be-created');
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  const rejected = await systems.previewOperation({ gameId: 'msfs20', componentId: 'glassfix', intent: 'install', targetRoot: outside });

  assert.equal(rejected.ok, false);
  await assert.rejects(fs.access(outside), { code: 'ENOENT' });
  const allowed = await systems.previewOperation({ gameId: GAME_ID, componentId: 'glassfix', intent: 'install', targetRoot: outside });
  assert.equal(allowed.ok, true);
  assert.match(allowed.targetLabel, /delete when work is complete/);
  await systems.cancelOperation({ operationId: allowed.operationId });
  await assert.rejects(fs.access(outside), { code: 'ENOENT' });
});

test('local sandbox reset removes owned components including Core and preserves unrelated files', async (t) => {
  const root = await makeWorkspace(t);
  const systems = createLocalTestSystems({ workspaceRoot: root });
  await systems.initialize();
  await runOperation(systems, 'glassfix', 'install');
  const unrelatedPath = path.join(targetFor(root), 'unrelated.txt');
  await fs.writeFile(unrelatedPath, 'keep');

  const snapshot = await systems.reset();
  assert.equal(snapshot.componentsByGame[GAME_ID].core, false);
  assert.equal(snapshot.componentsByGame[GAME_ID]['image-effects'], false);
  assert.equal(snapshot.addonsByGame[GAME_ID].glassfix, false);
  await assert.rejects(fs.access(path.join(targetFor(root), 'OptiShade', 'Core', 'foundation.fixture')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(unrelatedPath, 'utf8'), 'keep');
});
