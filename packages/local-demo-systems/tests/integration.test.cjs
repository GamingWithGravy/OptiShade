'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLocalDemoSystems } = require('../src/index.cjs');

function installCore(systems, gameId = 'msfs24') {
  const preview = systems.previewOperation({ gameId, componentId: 'core', intent: 'install' });
  assert.equal(preview.ok, true, preview.error);
  const result = systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(result.status, 'installed-in-demo', result.error || 'Core should install as a standalone package.');
  return result;
}

test('local systems demo installs and removes an optional component with a receipt', () => {
  const systems = createLocalDemoSystems();
  installCore(systems);
  const preview = systems.previewOperation({ gameId: 'msfs24', componentId: 'optimfg', intent: 'install' });
  assert.equal(preview.ok, true);
  assert.equal(preview.plan.status, 'review-required');
  const install = systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(install.status, 'installed-in-demo');
  assert.equal(install.snapshot.componentsByGame.msfs24.optimfg, true);

  const removalPreview = systems.previewOperation({ gameId: 'msfs24', componentId: 'optimfg', intent: 'remove' });
  assert.equal(removalPreview.ok, true);
  const removal = systems.confirmOperation({ operationId: removalPreview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(removal.status, 'removed-from-demo');
  assert.equal(removal.snapshot.componentsByGame.msfs24.optimfg, false);
});

test('demo troubleshooter reports fixture evidence and reset returns to an empty component profile', () => {
  const systems = createLocalDemoSystems();
  const report = systems.runTroubleshooter({ gameId: 'beamng', issueType: 'component', summary: 'Preview check', selectedSources: ['launcher-demo'] });
  assert.equal(report.ok, true);
  assert.equal(report.report.sent, false);
  assert.equal(report.report.findings[3].status, 'not-scanned');
  assert.equal(report.report.selectedSources[0].contentRead, false);
  const result = systems.reset();
  assert.equal(result.componentsByGame.msfs24.core, false);
  assert.equal(result.componentsByGame.msfs24['image-effects'], false);
  assert.equal(result.componentsByGame.msfs24.optimfg, false);
});

test('in-memory Image Effects selection installs required FX separately and blocks parent removal until child cleanup', () => {
  const systems = createLocalDemoSystems();
  installCore(systems);
  const preview = systems.previewOperation({
    gameId: 'msfs24',
    componentId: 'image-effects',
    intent: 'install',
    fxInstallSelection: { mode: 'preset', presetId: 'preset-harbor', presetName: 'Harbor Morning', packageIds: ['fx-cloud-contrast'] },
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.additionalPlans.length, 1);
  const install = systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(install.status, 'installed-in-demo');
  assert.equal(install.snapshot.componentsByGame.msfs24['image-effects'], true);
  assert.ok(install.snapshot.fxPackagesByGame.msfs24['cloud-contrast']);

  const blockedRemoval = systems.previewOperation({ gameId: 'msfs24', componentId: 'image-effects', intent: 'remove' });
  assert.equal(blockedRemoval.ok, false);
  assert.match(blockedRemoval.error, /Remove installed FX packages/);
  const fxRemovalPreview = systems.previewOperation({ gameId: 'msfs24', componentId: 'fx-cloud-contrast', intent: 'remove' });
  const fxRemoval = systems.confirmOperation({ operationId: fxRemovalPreview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(fxRemoval.status, 'removed-from-demo');
  const parentPreview = systems.previewOperation({ gameId: 'msfs24', componentId: 'image-effects', intent: 'remove' });
  const parentRemoval = systems.confirmOperation({ operationId: parentPreview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(parentRemoval.status, 'removed-from-demo');
  assert.equal(parentRemoval.snapshot.componentsByGame.msfs24['image-effects'], false);
});

test('failure demonstration rolls back without updating the demo inventory', () => {
  const systems = createLocalDemoSystems();
  installCore(systems, 'xplane12');
  const preview = systems.previewOperation({ gameId: 'xplane12', componentId: 'glassfix', intent: 'install' });
  const failed = systems.confirmOperation({ operationId: preview.operationId, confirmedLocalDemoOnly: true, reviewConfirmed: true, simulateFailure: true });
  assert.equal(failed.status, 'rolled-back');
  assert.equal(failed.snapshot.addonsByGame.xplane12.glassfix, false);
});
