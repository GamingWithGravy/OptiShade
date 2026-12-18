'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createGamePreflight, GAME_ID } = require('../src/index.cjs');

const workspaceRoot = path.resolve(__dirname, '..', '..', '..');
const resultsRoot = path.join(workspaceRoot, 'delete when work is complete', 'test-results');

async function makeWorkspace(t) {
  await fs.mkdir(resultsRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(resultsRoot, 'game-preflight-'));
  const workspaceRelative = path.relative(workspaceRoot, root);
  assert.ok(workspaceRelative && !workspaceRelative.startsWith('..') && !path.isAbsolute(workspaceRelative));
  t.after(async () => {
    const relative = path.relative(resultsRoot, root);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error('Refusing to remove a preflight test folder outside test-results.');
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('folder selection stores only the user-selected path and performs no filesystem read', () => {
  let readCount = 0;
  const preflight = createGamePreflight({ fileSystem: { opendir: async () => { readCount += 1; throw new Error('unexpected read'); } } });
  const selectedPath = path.resolve('E:\\OptiShadeTest\\Community2024');
  const selection = preflight.selectFolder({ gameId: GAME_ID, folderPath: selectedPath });

  assert.equal(selection.ok, true, selection.error);
  assert.equal(selection.snapshot.selectedPath, selectedPath);
  assert.equal(selection.snapshot.selectionStatus, 'selected-not-inspected');
  assert.equal(selection.snapshot.selectedScope, 'community2024-package-root');
  assert.equal(selection.snapshot.inspected, false);
  assert.equal(readCount, 0);
});

test('selection rejects a non-Community2024 path without inspecting it', () => {
  let readCount = 0;
  const preflight = createGamePreflight({ fileSystem: { opendir: async () => { readCount += 1; throw new Error('unexpected read'); } } });
  const rejected = preflight.selectFolder({ gameId: GAME_ID, folderPath: path.resolve('E:\\OptiShadeTest\\MSFS2024') });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /exact Community2024 folder/i);
  assert.equal(preflight.getSnapshot().selectedPath, null);
  assert.equal(readCount, 0);
});

test('user-provided build details are retained in memory and remain unverified', () => {
  let readCount = 0;
  const preflight = createGamePreflight({ fileSystem: { opendir: async () => { readCount += 1; throw new Error('unexpected read'); } } });
  assert.equal(preflight.recordBuildEvidence({ gameId: GAME_ID, version: '1.9.24.0', storefront: 'steam', source: 'in-game-about' }).ok, false);
  assert.equal(preflight.selectFolder({ gameId: GAME_ID, folderPath: path.resolve('E:\\OptiShadeTest\\Community2024-A\\Community2024') }).ok, true);
  const result = preflight.recordBuildEvidence({
    gameId: GAME_ID,
    version: '1.9.24.0',
    storefront: 'steam',
    source: 'in-game-about',
  });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.snapshot.buildEvidence, {
    gameId: GAME_ID,
    version: '1.9.24.0',
    storefront: 'steam',
    source: 'in-game-about',
    trust: 'user-provided-not-verified',
  });
  assert.equal(readCount, 0);

  assert.equal(preflight.recordBuildEvidence({ gameId: GAME_ID, version: 'latest', storefront: 'steam', source: 'in-game-about' }).ok, false);
  assert.equal(preflight.recordBuildEvidence({ gameId: GAME_ID, version: '1.9.24.0', storefront: 'unknown', source: 'in-game-about' }).ok, false);
  assert.equal(preflight.recordBuildEvidence({ gameId: GAME_ID, version: '1.9.24.0', storefront: 'steam', source: 'unverified' }).ok, false);

  const secondPath = path.resolve('E:\\OptiShadeTest\\Community2024-B\\Community2024');
  assert.equal(preflight.selectFolder({ gameId: GAME_ID, folderPath: secondPath }).ok, true);
  assert.equal(preflight.getSnapshot().buildEvidence, null);
  assert.equal(readCount, 0);
});

test('read-only inspection reports only direct entries and keeps install eligibility blocked', async (t) => {
  const root = await makeWorkspace(t);
  const selected = path.join(root, 'Community2024');
  await fs.mkdir(path.join(selected, 'nested-package'), { recursive: true });
  await fs.mkdir(path.join(selected, 'another-package'));
  await fs.writeFile(path.join(selected, 'nested-package', 'private.fixture'), 'not read');
  const preflight = createGamePreflight();

  const selection = preflight.selectFolder({ gameId: GAME_ID, folderPath: selected });
  assert.equal(selection.ok, true, selection.error);
  const userBuildNote = preflight.recordBuildEvidence({ gameId: GAME_ID, version: '1.9.24.0', storefront: 'steam', source: 'in-game-about' });
  assert.equal(userBuildNote.ok, true, userBuildNote.error);
  assert.equal(selection.snapshot.inspected, false);
  const inspected = await preflight.inspectSelectedFolder();
  assert.equal(inspected.ok, true, inspected.error);
  const report = inspected.snapshot.report;

  assert.equal(report.readOnly, true);
  assert.equal(report.inspectionMode, 'immediate-package-entries-only');
  assert.equal(report.selectedScope, 'community2024-package-root');
  assert.equal(report.writesPerformed, false);
  assert.equal(report.gameIdentity, 'not-confirmed');
  assert.equal(report.buildEvidence, 'user-provided-not-verified');
  assert.equal(report.graphicsRouteEvidence, 'not-collected');
  assert.equal(report.installEligibility, 'blocked');
  assert.deepEqual(report.packageEntries.map((item) => item.name), ['another-package', 'nested-package']);
  assert.equal(report.entries.some((item) => item.name === 'private.fixture'), false);
});

test('missing folder selection cannot be inspected and unsupported games are rejected', async () => {
  const preflight = createGamePreflight();
  const noSelection = await preflight.inspectSelectedFolder();
  assert.equal(noSelection.ok, false);
  assert.match(noSelection.error, /Select the exact Community2024 package folder/i);

  const unsupported = preflight.selectFolder({ gameId: 'xplane12', folderPath: path.resolve('E:\\test') });
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.error, /supports only Flight Simulator 2024/i);
});

test('read-only inspection rejects a missing path and clear removes the in-memory selection', async (t) => {
  const root = await makeWorkspace(t);
  const preflight = createGamePreflight();
  const selected = preflight.selectFolder({ gameId: GAME_ID, folderPath: path.join(root, 'missing-folder', 'Community2024') });
  assert.equal(selected.ok, true);
  assert.equal(selected.snapshot.inspected, false);

  const failed = await preflight.inspectSelectedFolder();
  assert.equal(failed.ok, false);
  assert.match(failed.error, /ENOENT|no such file/i);
  const cleared = preflight.clearSelection();
  assert.equal(cleared.selectedPath, null);
  assert.equal(cleared.selectionStatus, 'not-selected');
});
