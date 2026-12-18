'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('../../fusion-engine/fixtures/reference-workspace.json');
const engine = require('../../fusion-engine/src/index.cjs');
const { MemoryFixtureStore } = require('../src/memory-store.cjs');
const { installInFixture } = require('../src/installer.cjs');
const { uninstallFromFixture } = require('../src/uninstaller.cjs');

function installContext(store = new MemoryFixtureStore(fixture.gameProfile.install.scopeId), manifest = fixture.componentManifest) {
  const profile = fixture.gameProfile;
  const inventory = store.getInventory();
  const plan = engine.buildInstallPlan({ profile, manifest, inventory });
  const bytes = Buffer.from('synthetic fixture component bytes');
  const payloads = Object.fromEntries(manifest.files.map((file) => [file.path, bytes]));
  return { store, profile, manifest, inventory, plan, payloads };
}

test('installer executes a reviewed plan only inside the in-memory fixture store and writes an exact receipt', () => {
  const context = installContext();
  const result = installInFixture({ ...context, confirmPlanId: context.plan.planId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(result.status, 'installed-in-demo');
  assert.equal(result.receipt.componentId, 'fixture-overlay');
  assert.equal(context.store.getInventory().files[0].ownership, 'owned');
  assert.equal(context.store.getReceipt('fixture-overlay').files[0].sha256, context.manifest.files[0].sha256);
});

test('installer rejects a stale plan and an unconfirmed fixture scope', () => {
  const context = installContext();
  const noConsent = installInFixture({ ...context, confirmPlanId: context.plan.planId, confirmedLocalDemoOnly: false, reviewConfirmed: true });
  assert.equal(noConsent.status, 'blocked');
  context.store.seed('Unmanaged/readme.txt', 'user data');
  const stale = installInFixture({ ...context, confirmPlanId: context.plan.planId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(stale.status, 'blocked');
  assert.equal(context.store.read('OptiShade/fixture-overlay.bin'), null);
});

test('interrupted multi-file fixture install restores the complete starting state', () => {
  const store = new MemoryFixtureStore(fixture.gameProfile.install.scopeId, { failAfterWrites: 2 });
  const manifest = structuredClone(fixture.componentManifest);
  const extra = Buffer.from('second synthetic file');
  const extraHash = require('node:crypto').createHash('sha256').update(extra).digest('hex');
  manifest.files.push({ path: 'OptiShade/second.fixture', sha256: extraHash, size: extra.length });
  manifest.routes[0].filePaths.push('OptiShade/second.fixture');
  const context = installContext(store, manifest);
  context.payloads['OptiShade/second.fixture'] = extra;
  const result = installInFixture({ ...context, confirmPlanId: context.plan.planId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(result.status, 'rolled-back');
  assert.deepEqual(store.getInventory().files, []);
  assert.equal(store.getReceipt('fixture-overlay'), null);
});

test('receipt removal deletes only unchanged owned files and preserves modified user data', () => {
  const context = installContext();
  const installed = installInFixture({ ...context, confirmPlanId: context.plan.planId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(installed.status, 'installed-in-demo');
  context.store.seed('Unmanaged/readme.txt', 'keep me');
  const receipt = context.store.getReceipt('fixture-overlay');
  let inventory = context.store.getInventory();
  const removed = uninstallFromFixture({ store: context.store, receipt, inventory, confirmReceiptId: receipt.id, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(removed.status, 'removed-with-preserved-files');
  assert.equal(context.store.read('OptiShade/fixture-overlay.bin'), null);
  assert.equal(context.store.read('Unmanaged/readme.txt').toString(), 'keep me');

  const second = installContext();
  const installAgain = installInFixture({ ...second, confirmPlanId: second.plan.planId, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(installAgain.status, 'installed-in-demo');
  const secondReceipt = second.store.getReceipt('fixture-overlay');
  second.store.modifyForFixture(secondReceipt.files[0].path, 'user modified data');
  inventory = second.store.getInventory();
  const preserved = uninstallFromFixture({ store: second.store, receipt: secondReceipt, inventory, confirmReceiptId: secondReceipt.id, confirmedLocalDemoOnly: true, reviewConfirmed: true });
  assert.equal(preserved.status, 'removed-with-preserved-files');
  assert.equal(second.store.read(secondReceipt.files[0].path).toString(), 'user modified data');
  assert.equal(second.store.getReceipt('fixture-overlay').id, secondReceipt.id);
});
