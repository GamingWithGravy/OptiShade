'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../src/renderer/demo-model.js');

test('demo operation success changes only demo state', () => {
  const initial = model.createDefaultState();
  const operation = model.createOperation('install-game', 'msfs20', 'msfs20');
  const result = model.applyDemoOutcome(initial, operation, 'success');

  assert.deepEqual(initial.installedGameIds, ['msfs24']);
  assert.deepEqual(result.state.installedGameIds, ['msfs24', 'msfs20']);
  assert.equal(result.status, 'demo-success');
  assert.equal(result.changedRealFiles, false);
  assert.equal(result.changedGames, false);
});

test('Core is a standalone prerequisite and FX package choices stay allowlisted in local presets', () => {
  const initial = model.createDefaultState();
  assert.equal(initial.componentsByGame.msfs24.core, false);
  assert.equal(initial.componentsByGame.msfs24['image-effects'], false);
  assert.deepEqual(initial.presets.find((item) => item.id === 'preset-harbor').requiredFxPackages, ['cloud-contrast']);

  const imported = model.validatePresetExport({
    kind: 'optishade-preset-export',
    schemaVersion: 2,
    presets: [{ name: 'Filtered FX', gameId: 'msfs24', requiredFxPackages: ['runway-detail', '../unsupported', 'runway-detail'] }],
  });
  assert.equal(imported.valid, true);
  assert.deepEqual(imported.presets[0].requiredFxPackages, ['runway-detail']);

  const operation = model.createOperation('install-fx', 'runway-detail', 'msfs24');
  const result = model.applyDemoOutcome(initial, operation, 'success');
  assert.equal(result.state.fxPackagesByGame.msfs24['runway-detail'], true);
});

test('cancel and failure both roll back without changing demo state', () => {
  const initial = model.createDefaultState();
  const operation = model.createOperation('remove-game', 'msfs24', 'msfs24');

  for (const [outcome, expectedStatus] of [
    ['cancel', 'cancelled-and-rolled-back'],
    ['failure', 'failed-and-rolled-back'],
  ]) {
    const result = model.applyDemoOutcome(initial, operation, outcome);
    assert.deepEqual(result.state, initial);
    assert.equal(result.status, expectedStatus);
  }
});

test('operation progression is deterministic and stops at complete', () => {
  let operation = model.createOperation('install-addon', 'atmosphere', 'msfs24');
  const observed = [];
  for (let i = 0; i < 5; i += 1) {
    operation = model.advanceOperation(operation);
    observed.push(operation.step);
  }
  assert.deepEqual(observed, ['preflight', 'stage-demo', 'verify-demo', 'complete', 'complete']);
});

test('preset imports reject unsupported schema and malformed records', () => {
  assert.equal(model.validatePresetExport({}).valid, false);
  const invalid = model.validatePresetExport({
    kind: 'optishade-preset-export',
    schemaVersion: 1,
    presets: [{ name: '<script>', gameId: 'unknown', profile: 'inject', slot: 'Main view' }],
  });
  assert.equal(invalid.valid, false);
  assert.deepEqual(invalid.presets, []);
});

test('preset imports accept a bounded, declarative record', () => {
  const result = model.validatePresetExport({
    kind: 'optishade-preset-export',
    schemaVersion: 1,
    presets: [{ name: 'Local sunset', gameId: 'msfs24', profile: 'evening', slot: 'Secondary window', author: 'Local file' }],
  });
  assert.equal(result.valid, true);
  assert.equal(result.presets[0].slot, 'Secondary window');
});

test('persisted demo state is sanitized and corrupted data falls back to defaults', () => {
  const corruptStorage = { getItem: () => '{bad json' };
  const fallback = model.loadDemoState(corruptStorage);
  assert.equal(fallback.selectedGameId, 'msfs24');

  const hostileStorage = { getItem: () => JSON.stringify({ page: 'not-a-page', selectedGameId: 'C:/outside', installedGameIds: ['msfs24', '../other'], settings: { theme: 'not-a-theme' }, presets: [{ name: '<img>', gameId: 'msfs24', profile: 'natural' }] }) };
  const sanitized = model.loadDemoState(hostileStorage);
  assert.equal(sanitized.page, 'home');
  assert.equal(sanitized.selectedGameId, 'msfs24');
  assert.deepEqual(sanitized.installedGameIds, ['msfs24']);
  assert.equal(sanitized.settings.theme, 'plum');
  assert.equal(sanitized.presets[0].name, '<img>');
});

test('saved dark charcoal preference migrates to the requested plum palette', () => {
  const load = (schemaVersion) => model.loadDemoState({
    getItem: () => JSON.stringify({
      schemaVersion,
      settings: { theme: 'graphite' },
    }),
  });

  assert.equal(load(3).settings.theme, 'plum');
  assert.equal(load(4).settings.theme, 'graphite');
});
