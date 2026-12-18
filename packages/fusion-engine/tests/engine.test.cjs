'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('../fixtures/reference-workspace.json');
const engine = require('../src/index.cjs');

const { gameProfile: profile, componentManifest: manifest, ownershipReceipt: receipt } = fixture;

test('synthetic profile and component metadata validate but remain review required', () => {
  assert.equal(engine.validateGameProfile(profile).valid, true);
  assert.equal(engine.validateComponentManifest(manifest).valid, true);
  const result = engine.evaluateCompatibility({ profile, manifest });
  assert.equal(result.status, 'experimental');
  assert.equal(result.reviewRequired, true);
  assert.match(result.reviewItems.join(' '), /synthetic fixture/i);
});

test('compatibility requires explicit runtime evidence and route selection', () => {
  const unknownApi = { ...profile, runtime: { status: 'unknown', api: 'unknown' } };
  assert.equal(engine.evaluateCompatibility({ profile: unknownApi, manifest }).status, 'needs-runtime-verification');
  const unselectedRoute = { ...profile, selectedRoutes: {} };
  assert.equal(engine.evaluateCompatibility({ profile: unselectedRoute, manifest }).status, 'needs-runtime-verification');
  const unknownBuild = { ...profile, build: { status: 'unknown' } };
  assert.equal(engine.evaluateCompatibility({ profile: unknownBuild, manifest }).status, 'needs-runtime-verification');
});

test('unsafe paths, unsupported builds, conflicts, and incomplete inventory fail closed', () => {
  const unsafeManifest = { ...manifest, files: manifest.files.map((file) => ({ ...file, path: '../outside.fixture' })) };
  assert.equal(engine.validateComponentManifest(unsafeManifest).valid, false);
  const unsupportedBuild = { ...profile, build: { status: 'observed', value: 'other-build', sourceId: 'fixture-build-note' } };
  assert.equal(engine.evaluateCompatibility({ profile: unsupportedBuild, manifest }).status, 'unsupported');
  const conflict = engine.evaluateCompatibility({ profile, manifest, claimedSlots: [{ componentId: 'other-module', slot: 'graphics-primary', exclusive: true }] });
  assert.equal(conflict.status, 'conflicting');

  const plan = engine.buildInstallPlan({ profile, manifest });
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.actions.length, 0);
  assert.equal(plan.executable, false);
});

test('manifest destinations that collide case-insensitively are rejected', () => {
  const duplicateDestination = {
    ...manifest,
    files: [...manifest.files, { ...manifest.files[0], path: manifest.files[0].path.toLowerCase() }],
  };
  const result = engine.validateComponentManifest(duplicateDestination);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /duplicate case-insensitive target path/i);
});

test('install plan is abstract and includes only safe operations for a complete scope inventory', () => {
  const plan = engine.buildInstallPlan({ profile, manifest, inventory: fixture.inventory });
  assert.equal(plan.status, 'review-required');
  assert.equal(plan.executable, false);
  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].kind, 'create-if-absent');
  assert.equal(plan.actions[0].path, 'OptiShade/fixture-overlay.bin');
  assert.match(plan.planFingerprint, /^[a-f0-9]{64}$/);

  const collision = engine.buildInstallPlan({
    profile,
    manifest,
    inventory: { ...fixture.inventory, files: [{ path: manifest.files[0].path, sha256: manifest.files[0].sha256, ownership: 'foreign' }] },
  });
  assert.equal(collision.status, 'blocked');
  assert.deepEqual(collision.actions, []);
});

test('plan fingerprint changes when the reviewed package version changes even if destinations do not', () => {
  const initial = engine.buildInstallPlan({ profile, manifest, inventory: fixture.inventory });
  const nextManifest = { ...manifest, version: '9.9.9' };
  const updated = engine.buildInstallPlan({ profile, manifest: nextManifest, inventory: fixture.inventory });

  assert.deepEqual(updated.actions.map((item) => item.path), initial.actions.map((item) => item.path));
  assert.notEqual(updated.planFingerprint, initial.planFingerprint);
  assert.notEqual(updated.planId, initial.planId);
});

test('exact-path inventories must cover every payload and route conflict path', () => {
  const scopedManifest = {
    ...manifest,
    routes: manifest.routes.map((route) => ({ ...route, conflictPaths: ['OptiShade/legacy-route.dll'] })),
  };
  const exactInventory = {
    ...fixture.inventory,
    coverage: { kind: 'exact-paths', complete: true, paths: [manifest.files[0].path, 'OptiShade/legacy-route.dll'] },
  };
  const plan = engine.buildInstallPlan({ profile, manifest: scopedManifest, inventory: exactInventory });
  assert.equal(plan.status, 'review-required');

  const incomplete = engine.buildInstallPlan({ profile, manifest: scopedManifest, inventory: {
    ...exactInventory,
    coverage: { kind: 'exact-paths', complete: true, paths: [manifest.files[0].path] },
  } });
  assert.equal(incomplete.status, 'blocked');

  const occupied = engine.buildInstallPlan({ profile, manifest: scopedManifest, inventory: {
    ...exactInventory,
    files: [{ path: 'OptiShade/legacy-route.dll', sha256: 'a'.repeat(64), ownership: 'foreign' }],
  } });
  assert.equal(occupied.status, 'blocked');
});

test('integrity and recovery preserve modified and unowned content', () => {
  const good = manifest.files[0].sha256;
  const intactInventory = { status: 'complete', scopeId: receipt.scopeId, files: [
    { path: receipt.files[0].path, sha256: good },
    { path: 'Unmanaged/user-note.txt', sha256: 'a'.repeat(64) },
  ] };
  const intact = engine.assessIntegrity({ receipt, inventory: intactInventory });
  assert.equal(intact.status, 'intact');
  assert.equal(intact.unknownFiles[0].status, 'unowned-preserve');
  const removal = engine.buildRecoveryPlan({ intent: 'remove', receipt, inventory: intactInventory });
  assert.equal(removal.status, 'review-required');
  assert.ok(removal.actions.some((item) => item.kind === 'remove-if-hash-matches'));
  assert.ok(removal.actions.some((item) => item.kind === 'preserve-unowned-file'));

  const modifiedInventory = { status: 'complete', scopeId: receipt.scopeId, files: [
    { path: receipt.files[0].path, sha256: 'b'.repeat(64) },
  ] };
  const modified = engine.assessIntegrity({ receipt, inventory: modifiedInventory });
  assert.equal(modified.entries[0].status, 'modified');
  const preservePlan = engine.buildRecoveryPlan({ intent: 'remove', receipt, inventory: modifiedInventory });
  assert.equal(preservePlan.status, 'review-required');
  assert.equal(preservePlan.actions[0].kind, 'preserve-and-review');
});
