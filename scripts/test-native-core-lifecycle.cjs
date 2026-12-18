'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createLocalTestSystems, GAME_ID } = require('@optishade/local-test-systems');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const resultsRoot = path.join(cleanupRoot, 'test-results');
const buildReportPath = path.join(cleanupRoot, 'native-core-build', 'native-core-report.json');

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

async function main() {
  const buildReport = JSON.parse(await fs.readFile(buildReportPath, 'utf8'));
  assert.equal(buildReport.gpuImagePass, 'passed-in-standalone-host');
  assert.equal(typeof buildReport.gpuAdapter, 'string');
  assert.ok(buildReport.gpuAdapter.length > 0);
  const packageRoot = path.resolve(buildReport.packageRoot);
  if (!isWithin(cleanupRoot, packageRoot)) throw new Error('Refusing to test a native Core package outside the E: cleanup folder.');
  await fs.mkdir(resultsRoot, { recursive: true });
  const testWorkspace = await fs.mkdtemp(path.join(resultsRoot, 'native-core-lifecycle-'));
  if (!isWithin(resultsRoot, testWorkspace)) throw new Error('Refusing to create a native lifecycle sandbox outside test-results.');

  try {
    const systems = createLocalTestSystems({ workspaceRoot: testWorkspace });
    const initial = await systems.initialize();
    assert.equal(initial.systemStatus, 'ready', initial.systemMessage || 'Native lifecycle sandbox should initialize.');

    const review = await systems.inspectCorePackage({ sourcePath: packageRoot });
    assert.equal(review.ok, true, review.error || 'The compiled Core package should pass local package review.');
    assert.equal(review.report.files.length, 1);
    assert.equal(review.report.integrity, 'manifest-hashes-matched');
    assert.equal(review.report.authenticity, 'unverified-local-import');
    assert.equal(review.report.installEligibility, 'sandbox-only');

    const staged = await systems.stageCorePackage({ reviewId: review.reviewId });
    assert.equal(staged.ok, true, staged.error || 'The compiled Core package should stage and reverify.');
    const installPreview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'install' });
    assert.equal(installPreview.ok, true, installPreview.error);
    assert.equal(installPreview.plan.status, 'review-required');
    const installed = await systems.confirmOperation({
      operationId: installPreview.operationId,
      confirmedLocalDemoOnly: true,
      confirmedPlanFingerprint: installPreview.planFingerprint,
      reviewConfirmed: true,
    });
    assert.equal(installed.status, 'installed', installed.error || 'Compiled Core should install in the isolated test sandbox.');
    const installedFile = path.join(testWorkspace, 'delete when work is complete', 'test-results', 'local-test-sandbox', GAME_ID, 'game-root', 'OptiShade', 'Core', 'OptiShadeCore.dll');
    await fs.access(installedFile);
    const integrityBeforeRepair = await systems.verifyComponent({ gameId: GAME_ID, componentId: 'core' });
    assert.equal(integrityBeforeRepair.result.status, 'intact');

    await fs.unlink(installedFile);
    const repairPreview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'repair' });
    assert.equal(repairPreview.ok, true, repairPreview.error);
    assert.ok(repairPreview.plan.actions.some((action) => action.kind === 'restore-if-absent'));
    const repaired = await systems.confirmOperation({
      operationId: repairPreview.operationId,
      confirmedLocalDemoOnly: true,
      confirmedPlanFingerprint: repairPreview.planFingerprint,
      reviewConfirmed: true,
    });
    assert.equal(repaired.status, 'repaired', repaired.error || 'Core repair should restore the missing compiled DLL.');
    const integrityAfterRepair = await systems.verifyComponent({ gameId: GAME_ID, componentId: 'core' });
    assert.equal(integrityAfterRepair.result.status, 'intact');

    const removalPreview = await systems.previewOperation({ gameId: GAME_ID, componentId: 'core', intent: 'remove' });
    assert.equal(removalPreview.ok, true, removalPreview.error);
    const removed = await systems.confirmOperation({
      operationId: removalPreview.operationId,
      confirmedLocalDemoOnly: true,
      confirmedPlanFingerprint: removalPreview.planFingerprint,
      reviewConfirmed: true,
    });
    assert.equal(removed.status, 'removed', removed.error || 'Core removal should finish safely.');
    await assert.rejects(fs.access(installedFile), { code: 'ENOENT' });

    const report = {
      schemaVersion: 1,
      status: 'passed',
      binarySha256: buildReport.sha256,
      packageDigest: buildReport.packageDigest,
      packageIntegrity: 'verified-against-local-manifest',
      authenticity: 'unverified-local-import',
      standaloneGpuImagePass: buildReport.gpuImagePass,
      gpuAdapter: buildReport.gpuAdapter,
      gpuOutputEvidence: buildReport.gpuOutputEvidence,
      install: 'passed-in-isolated-e-drive-sandbox',
      repair: 'passed-after-deleting-only-the-synthetic-sandbox-copy',
      removal: 'passed-in-isolated-e-drive-sandbox',
      gameCompatibility: 'not-verified',
      reportFile: path.join(resultsRoot, 'native-core-lifecycle.json'),
      completedAt: new Date().toISOString(),
    };
    await fs.writeFile(report.reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    if (isWithin(resultsRoot, testWorkspace)) await fs.rm(testWorkspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
