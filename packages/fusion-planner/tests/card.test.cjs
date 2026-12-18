'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { cardAbilities } = require('../src/card.cjs');

const rtx = (series) => cardAbilities({ hasNvidiaRtx: true, bestRtxSeries: series, vendors: ['nvidia'] });

test('RTX cards: the neural engine, frame generation and files each series gets', () => {
  assert.deepEqual([20, 30, 40, 50].map((series) => rtx(series).gameFrameGeneration), ['community', 'community', 'unlocked', 'native']);
  assert.deepEqual([20, 30, 40, 50].map((series) => rtx(series).neural.adapted), [true, true, true, false]);
  assert.deepEqual([30, 40].map((series) => rtx(series).vendorFiles), ['without-frame-generation', 'with-frame-generation']);
  assert.deepEqual(rtx(50).upscalers, ['DLSS', 'FSR', 'XeSS']);
});

test('AMD, Intel and unknown cards: FSR and XeSS, no neural engine, nothing that needs another vendor', () => {
  for (const system of [{ vendors: ['amd'], primaryGpu: { vendor: 'amd' } }, { vendors: ['intel'] }, {}, undefined]) {
    const card = cardAbilities(system);
    assert.deepEqual([card.dlss, card.vulkanEffects, card.vendorFiles, card.neural, card.gameFrameGeneration], [false, false, null, null, null]);
    assert.deepEqual(card.upscalers, ['FSR', 'XeSS']);
  }
  assert.equal(cardAbilities({ vendors: ['amd'] }).vendor, 'amd');
  assert.equal(cardAbilities({ vendors: ['intel'] }).frameGenerationExperimental, true);
  assert.equal(cardAbilities({ vendors: ['intel', 'amd'] }).frameGenerationExperimental, false);
});
