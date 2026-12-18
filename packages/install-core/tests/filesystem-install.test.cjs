'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const installCore = require('../src/index.cjs');
const { openDataRoot } = require('../src/path-guard.cjs');
const { deleteReceipt, loadReceipts, saveReceipt, writeJournal } = require('../src/receipt-repository.cjs');

const workspaceRoot = path.resolve(__dirname, '..', '..', '..');
const resultsRoot = path.join(workspaceRoot, 'delete when work is complete', 'test-results');

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function createSandbox(t) {
  await fs.mkdir(resultsRoot, { recursive: true });
  const base = await fs.mkdtemp(path.join(resultsRoot, 'install-core-'));
  assert.ok(path.relative(resultsRoot, base) && !path.relative(resultsRoot, base).startsWith('..'));
  t.after(async () => {
    const relative = path.relative(resultsRoot, base);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Refusing to remove a test path outside the cleanup test-results directory.');
    await fs.rm(base, { recursive: true, force: true });
  });
  const targetRoot = path.join(base, 'synthetic-game');
  const dataRoot = path.join(base, 'local-state');
  await fs.mkdir(targetRoot);
  return { base, targetRoot, dataRoot };
}

async function makeFixture(targetRoot, { fileCount = 2 } = {}) {
  const contents = [Buffer.from('fixture component primary bytes'), Buffer.from('fixture component support bytes')].slice(0, fileCount);
  const files = contents.map((bytes, index) => ({
    path: `OptiShade/TestComponent/file-${index + 1}.fixture`,
    sha256: hash(bytes),
    size: bytes.length,
  }));
  const root = await installCore.openRoot(targetRoot);
  const manifest = {
    schemaVersion: 1,
    id: 'test-component',
    version: '1.0.0',
    displayName: 'Test Component',
    architecture: 'x64',
    channel: 'stable',
    supportedGameIds: ['test-game'],
    supportedBuilds: [{ gameId: 'test-game', buildIds: ['test-build-1'] }],
    dependencies: [],
    conflicts: [],
    provenance: { kind: 'synthetic-fixture', sourceId: 'local-test-catalog', verified: true },
    license: { status: 'fixture-only', sourceId: 'local-test-note' },
    files,
    routes: [{
      id: 'd3d12-primary',
      api: 'd3d12',
      slot: 'test-slot',
      exclusive: false,
      filePaths: files.map((file) => file.path),
      conflictPaths: ['OptiShade/TestComponent/legacy-proxy.dll'],
    }],
  };
  const profile = {
    schemaVersion: 1,
    id: 'test-game-profile',
    gameId: 'test-game',
    displayName: 'Synthetic Test Game',
    architecture: { status: 'observed', value: 'x64', sourceId: 'fixture-architecture' },
    build: { status: 'observed', value: 'test-build-1', sourceId: 'fixture-build' },
    install: { status: 'selected', scopeId: root.scopeId },
    process: { status: 'closed' },
    runtime: { status: 'observed', api: 'd3d12', sourceId: 'fixture-runtime' },
    selectedRoutes: { 'test-component': 'd3d12-primary' },
  };
  return { root, manifest, profile, payloads: Object.fromEntries(files.map((file, index) => [file.path, contents[index]])) };
}

async function preview(targetRoot, dataRoot, fixture) {
  return installCore.previewFileInstall({
    targetRoot,
    dataRoot,
    profile: fixture.profile,
    manifest: fixture.manifest,
  });
}

async function apply(targetRoot, dataRoot, fixture, prepared, options = {}) {
  return installCore.applyFileInstall({
    targetRoot,
    dataRoot,
    profile: fixture.profile,
    manifest: fixture.manifest,
    plan: prepared.plan,
    inventory: prepared.inventory,
    payloads: fixture.payloads,
    confirmation: {
      confirmedPlanId: prepared.plan.planId,
      confirmedScopeId: prepared.plan.scopeId,
      installConfirmed: true,
      reviewConfirmed: true,
    },
    ...options,
  });
}

async function installFixture(targetRoot, dataRoot, fixture, options = {}) {
  const prepared = await preview(targetRoot, dataRoot, fixture);
  const result = await apply(targetRoot, dataRoot, fixture, prepared, options);
  assert.equal(result.status, 'installed');
  return result.receipt;
}

test('file-backed install writes only declared paths and records an E: local ownership receipt', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  await fs.mkdir(path.join(sandbox.targetRoot, 'Unmanaged'));
  await fs.writeFile(path.join(sandbox.targetRoot, 'Unmanaged', 'keep.txt'), 'leave untouched');
  const prepared = await preview(sandbox.targetRoot, sandbox.dataRoot, fixture);

  assert.equal(prepared.status, 'review-required');
  assert.deepEqual(prepared.inventory.coverage.paths, [
    'OptiShade/TestComponent/file-1.fixture',
    'OptiShade/TestComponent/file-2.fixture',
    'OptiShade/TestComponent/legacy-proxy.dll',
  ]);
  assert.deepEqual(prepared.inventory.files, []);
  const result = await apply(sandbox.targetRoot, sandbox.dataRoot, fixture, prepared);

  assert.equal(result.status, 'installed', result.error || JSON.stringify(result));
  assert.deepEqual(await fs.readFile(path.join(sandbox.targetRoot, 'OptiShade', 'TestComponent', 'file-1.fixture')), fixture.payloads[fixture.manifest.files[0].path]);
  assert.equal(await fs.readFile(path.join(sandbox.targetRoot, 'Unmanaged', 'keep.txt'), 'utf8'), 'leave untouched');
  const { receipts } = await loadReceipts(sandbox.dataRoot, fixture.root.scopeId);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].componentId, fixture.manifest.id);
  assert.equal(receipts[0].files.length, 2);
});

test('stale target state is blocked before any payload is written', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  const prepared = await preview(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const target = path.join(sandbox.targetRoot, ...fixture.manifest.files[0].path.split('/'));
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, 'foreign file appeared after preview');
  const result = await apply(sandbox.targetRoot, sandbox.dataRoot, fixture, prepared);

  assert.equal(result.status, 'blocked');
  assert.equal(await fs.readFile(target, 'utf8'), 'foreign file appeared after preview');
});

test('reparse points and symlink parents are rejected before a plan can inspect or write through them', async (t) => {
  const sandbox = await createSandbox(t);
  const outside = path.join(sandbox.base, 'outside-target');
  await fs.mkdir(outside);
  const selectedRootLink = path.join(sandbox.base, 'linked-game-root');
  await fs.symlink(outside, selectedRootLink, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(installCore.openRoot(selectedRootLink), /reparse point|symbolic link|junction/i);

  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  const targetParentLink = path.join(sandbox.targetRoot, 'OptiShade');
  await fs.symlink(outside, targetParentLink, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(preview(sandbox.targetRoot, sandbox.dataRoot, fixture), /symbolic link|junction/i);
  await assert.rejects(fs.access(path.join(outside, 'TestComponent', 'file-1.fixture')), { code: 'ENOENT' });
});

test('a declared route collision blocks the plan without inspecting unrelated game files', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  const conflictPath = path.join(sandbox.targetRoot, ...fixture.manifest.routes[0].conflictPaths[0].split('/'));
  await fs.mkdir(path.dirname(conflictPath), { recursive: true });
  await fs.writeFile(conflictPath, 'foreign route file');
  await fs.writeFile(path.join(sandbox.targetRoot, 'unrelated.bin'), 'not enumerated');
  const prepared = await preview(sandbox.targetRoot, sandbox.dataRoot, fixture);

  assert.equal(prepared.status, 'blocked');
  assert.ok(prepared.plan.blockers.some((item) => /conflicting target path/i.test(item)));
  assert.deepEqual(prepared.inventory.coverage.paths, [
    fixture.manifest.files[0].path,
    fixture.manifest.routes[0].conflictPaths[0],
  ]);
  assert.equal(prepared.inventory.files.some((file) => file.path === 'unrelated.bin'), false);
});

test('interrupted multi-file install rolls back the complete fixture transaction', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const prepared = await preview(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const result = await apply(sandbox.targetRoot, sandbox.dataRoot, fixture, prepared, {
    failureAfterAction: ({ index }) => { if (index === 1) throw new Error('synthetic interruption'); },
  });

  assert.equal(result.status, 'rolled-back');
  for (const file of fixture.manifest.files) {
    await assert.rejects(fs.access(path.join(sandbox.targetRoot, ...file.path.split('/'))), { code: 'ENOENT' });
  }
  const { receipts } = await loadReceipts(sandbox.dataRoot, fixture.root.scopeId);
  assert.deepEqual(receipts, []);
});

test('receipt-based removal deletes only unchanged managed files and then the receipt', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const prepared = await installCore.previewFileRemoval({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot, componentId: fixture.manifest.id });
  const result = await installCore.applyFileRemoval({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    receipt,
    plan: prepared.plan,
    inventory: prepared.inventory,
    confirmation: { confirmedReceiptId: receipt.id, confirmedScopeId: receipt.scopeId, removeConfirmed: true, reviewConfirmed: true },
  });

  assert.equal(result.status, 'removed');
  assert.deepEqual(result.removed.sort(), fixture.manifest.files.map((file) => file.path).sort());
  const { receipts } = await loadReceipts(sandbox.dataRoot, fixture.root.scopeId);
  assert.deepEqual(receipts, []);
});

test('modified managed files are preserved and their receipt remains available', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const modifiedPath = path.join(sandbox.targetRoot, ...fixture.manifest.files[1].path.split('/'));
  await fs.writeFile(modifiedPath, 'user-modified bytes');
  const prepared = await installCore.previewFileRemoval({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot, componentId: fixture.manifest.id });
  assert.equal(prepared.status, 'review-required');
  const result = await installCore.applyFileRemoval({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    receipt,
    plan: prepared.plan,
    inventory: prepared.inventory,
    confirmation: { confirmedReceiptId: receipt.id, confirmedScopeId: receipt.scopeId, removeConfirmed: true, reviewConfirmed: true },
  });

  assert.equal(result.status, 'removed-with-preserved-files');
  assert.deepEqual(result.preserved, [fixture.manifest.files[1].path]);
  assert.equal(await fs.readFile(modifiedPath, 'utf8'), 'user-modified bytes');
  const { receipts } = await loadReceipts(sandbox.dataRoot, fixture.root.scopeId);
  assert.equal(receipts.length, 1);
});

test('interrupted removal restores the owned files and receipt', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const prepared = await installCore.previewFileRemoval({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot, componentId: fixture.manifest.id });
  const result = await installCore.applyFileRemoval({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    receipt,
    plan: prepared.plan,
    inventory: prepared.inventory,
    confirmation: { confirmedReceiptId: receipt.id, confirmedScopeId: receipt.scopeId, removeConfirmed: true, reviewConfirmed: true },
    failureAfterAction: ({ index }) => { if (index === 1) throw new Error('synthetic removal interruption'); },
  });

  assert.equal(result.status, 'rolled-back');
  for (const file of fixture.manifest.files) await fs.access(path.join(sandbox.targetRoot, ...file.path.split('/')));
  const { receipts } = await loadReceipts(sandbox.dataRoot, fixture.root.scopeId);
  assert.equal(receipts.length, 1);
});

test('recovery rolls back an interrupted disk install journal', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const prepared = await preview(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const transactionId = 'txn-recovery-install-0001';
  const firstFile = fixture.manifest.files[0];
  const target = path.join(sandbox.targetRoot, ...firstFile.path.split('/'));
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, fixture.payloads[firstFile.path]);
  const dataRoot = await openDataRoot(sandbox.dataRoot, { create: true });
  await writeJournal(dataRoot, {
    schemaVersion: 1,
    id: transactionId,
    scopeId: fixture.root.scopeId,
    componentId: fixture.manifest.id,
    planId: prepared.plan.planId,
    phase: 'committing',
    entries: fixture.manifest.files.map((file, index) => ({
      path: file.path,
      kind: 'create-if-absent',
      newSha256: file.sha256,
      previousSha256: null,
      backupPath: null,
      status: index === 0 ? 'committed' : 'planned',
    })),
  });

  const recovery = await installCore.recoverInterruptedInstalls({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot });
  assert.equal(recovery.status, 'recovered');
  assert.equal(recovery.recovered[0].action, 'rolled-back');
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
  assert.deepEqual((await loadReceipts(sandbox.dataRoot, fixture.root.scopeId)).receipts, []);
});

test('recovery restores a removed file when its uninstall journal was interrupted', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const file = fixture.manifest.files[0];
  const target = path.join(sandbox.targetRoot, ...file.path.split('/'));
  const dataRoot = await openDataRoot(sandbox.dataRoot, { create: true });
  const transactionId = 'txn-recovery-remove-0001';
  const backupPath = `transactions/${transactionId}/remove-0.bin`;
  const backup = path.join(sandbox.dataRoot, ...backupPath.split('/'));
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.copyFile(target, backup);
  await fs.unlink(target);
  await writeJournal(dataRoot, {
    schemaVersion: 1,
    id: transactionId,
    scopeId: fixture.root.scopeId,
    componentId: fixture.manifest.id,
    type: 'uninstall',
    phase: 'removing',
    receipt,
    entries: [{ path: file.path, kind: 'remove-if-hash-matches', sha256: file.sha256, backupPath, status: 'removed' }],
  });

  const recovery = await installCore.recoverInterruptedRemovals({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot });
  assert.equal(recovery.status, 'recovered');
  assert.equal(recovery.recovered[0].action, 'rolled-back');
  assert.deepEqual(await fs.readFile(target), fixture.payloads[file.path]);
  assert.equal((await loadReceipts(sandbox.dataRoot, fixture.root.scopeId)).receipts.length, 1);
  await assert.rejects(fs.access(backup), { code: 'ENOENT' });
});

test('recovery finalizes a completed receipt-based removal after a crash', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const file = fixture.manifest.files[0];
  const target = path.join(sandbox.targetRoot, ...file.path.split('/'));
  const dataRoot = await openDataRoot(sandbox.dataRoot, { create: true });
  const transactionId = 'txn-recovery-remove-0002';
  const backupPath = `transactions/${transactionId}/remove-0.bin`;
  const backup = path.join(sandbox.dataRoot, ...backupPath.split('/'));
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.copyFile(target, backup);
  await fs.unlink(target);
  await deleteReceipt(dataRoot, fixture.root.scopeId, fixture.manifest.id);
  await writeJournal(dataRoot, {
    schemaVersion: 1,
    id: transactionId,
    scopeId: fixture.root.scopeId,
    componentId: fixture.manifest.id,
    type: 'uninstall',
    phase: 'receipt-deleted',
    receipt,
    entries: [{ path: file.path, kind: 'remove-if-hash-matches', sha256: file.sha256, backupPath, status: 'removed' }],
  });

  const recovery = await installCore.recoverInterruptedRemovals({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot });
  assert.equal(recovery.status, 'recovered');
  assert.equal(recovery.recovered[0].action, 'finalized');
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
  await assert.rejects(fs.access(backup), { code: 'ENOENT' });
  assert.deepEqual((await loadReceipts(sandbox.dataRoot, fixture.root.scopeId)).receipts, []);
});

test('verification detects missing and modified owned files without changing them', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const missingPath = path.join(sandbox.targetRoot, ...fixture.manifest.files[0].path.split('/'));
  const modifiedPath = path.join(sandbox.targetRoot, ...fixture.manifest.files[1].path.split('/'));
  await fs.unlink(missingPath);
  await fs.writeFile(modifiedPath, 'preserve modified content');

  const result = await installCore.inspectFileComponent({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    componentId: fixture.manifest.id,
    manifest: fixture.manifest,
  });
  assert.equal(result.status, 'drift-detected');
  assert.deepEqual(result.entries.map((entry) => entry.status), ['missing', 'modified']);
  await assert.rejects(fs.access(missingPath), { code: 'ENOENT' });
  assert.equal(await fs.readFile(modifiedPath, 'utf8'), 'preserve modified content');
  assert.equal(result.receiptId, receipt.id);
});

test('repair restores missing receipt-owned files and preserves modified files', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  const missingFile = fixture.manifest.files[0];
  const missingPath = path.join(sandbox.targetRoot, ...missingFile.path.split('/'));
  const modifiedFile = fixture.manifest.files[1];
  const modifiedPath = path.join(sandbox.targetRoot, ...modifiedFile.path.split('/'));
  await fs.unlink(missingPath);
  await fs.writeFile(modifiedPath, 'preserve modified content');

  const prepared = await installCore.previewFileRepair({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    componentId: fixture.manifest.id,
    manifest: fixture.manifest,
  });
  assert.equal(prepared.plan.status, 'review-required');
  assert.deepEqual(prepared.plan.actions.map((action) => action.kind), ['restore-if-absent', 'preserve-and-review']);
  const result = await installCore.applyFileRepair({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    receipt,
    manifest: fixture.manifest,
    plan: prepared.plan,
    inventory: prepared.inventory,
    payloads: fixture.payloads,
    confirmation: { confirmedReceiptId: receipt.id, confirmedScopeId: prepared.plan.scopeId, repairConfirmed: true, reviewConfirmed: true },
  });

  assert.equal(result.status, 'repaired-with-preserved-files');
  assert.deepEqual(result.repaired, [missingFile.path]);
  assert.deepEqual(result.preserved, [modifiedFile.path]);
  assert.deepEqual(await fs.readFile(missingPath), fixture.payloads[missingFile.path]);
  assert.equal(await fs.readFile(modifiedPath, 'utf8'), 'preserve modified content');
  assert.equal((await loadReceipts(sandbox.dataRoot, fixture.root.scopeId)).receipts[0].id, receipt.id);
});

test('interrupted repair removes newly restored files and retains its ownership receipt', async (t) => {
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot);
  const receipt = await installFixture(sandbox.targetRoot, sandbox.dataRoot, fixture);
  for (const file of fixture.manifest.files) await fs.unlink(path.join(sandbox.targetRoot, ...file.path.split('/')));
  const prepared = await installCore.previewFileRepair({ targetRoot: sandbox.targetRoot, dataRoot: sandbox.dataRoot, componentId: fixture.manifest.id, manifest: fixture.manifest });
  const result = await installCore.applyFileRepair({
    targetRoot: sandbox.targetRoot,
    dataRoot: sandbox.dataRoot,
    receipt,
    manifest: fixture.manifest,
    plan: prepared.plan,
    inventory: prepared.inventory,
    payloads: fixture.payloads,
    confirmation: { confirmedReceiptId: receipt.id, confirmedScopeId: prepared.plan.scopeId, repairConfirmed: true, reviewConfirmed: true },
    failureAfterAction: ({ index }) => { if (index === 1) throw new Error('synthetic repair interruption'); },
  });

  assert.equal(result.status, 'rolled-back');
  for (const file of fixture.manifest.files) await assert.rejects(fs.access(path.join(sandbox.targetRoot, ...file.path.split('/'))), { code: 'ENOENT' });
  assert.equal((await loadReceipts(sandbox.dataRoot, fixture.root.scopeId)).receipts[0].id, receipt.id);
});

test('local persistent state rejects a root outside E:', async (t) => {
  if (process.platform !== 'win32') return;
  const sandbox = await createSandbox(t);
  const fixture = await makeFixture(sandbox.targetRoot, { fileCount: 1 });
  await assert.rejects(installCore.previewFileInstall({
    targetRoot: sandbox.targetRoot,
    dataRoot: 'C:\\local-state-placeholder',
    profile: fixture.profile,
    manifest: fixture.manifest,
  }), /local state must remain on the E: drive/i);
});
