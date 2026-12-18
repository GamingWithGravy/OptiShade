'use strict';

// Games without DLSS: the neural rendering feed goes in with its effect and its motion setting.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { buildFileSet } = require('../src/file-set.cjs');

const runtimes = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'runtime-builds');
const built = fs.existsSync(path.join(runtimes, 'nr-feeder', 'OptiShadeNeuralFeed.addon64')) && fs.existsSync(path.join(runtimes, 'upscaling-runtime'));

test('a game without DLSS gets the neural rendering feed; a game with DLSS does not', { skip: !built && 'not built on this PC' }, () => {
  const plan = (state) => ({ status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: { neuralFeed: { state } } });
  const withFeed = buildFileSet(plan('available'), { runtimesDir: runtimes, components: { optimfg: false, imageEffects: true, neuralFeed: true } });
  assert.ok(withFeed.some((file) => file.path === 'OptiShade/OptiShadeNeuralFeed.addon64'));
  assert.ok(withFeed.some((file) => file.path === 'OptiShade/Shaders/OptiShade/DLSS5_Feed.fx'));
  assert.match(String(withFeed.find((file) => file.path.endsWith('OptiShadeEffects.ini')).content), /PreprocessorDefinitions=DLSS5_MV_PROVIDER=5/);
  const fusion = (files) => String(files.find((file) => file.path.endsWith('Fusion.ini')).content);
  assert.doesNotMatch(fusion(withFeed), /FeedStandsBy/);
  // A game with an upscaler of its own: the feed stands by for when it is set to TAA.
  const standsBy = plan('available');
  standsBy.components.neuralFeed.detail = 'stands-by';
  const both = buildFileSet(standsBy, { runtimesDir: runtimes, components: { optimfg: false, imageEffects: true, neuralFeed: true } });
  assert.ok(both.some((file) => file.role === 'neural-feed'));
  assert.ok(fusion(both).includes('FeedStandsBy=true'));
  const without = buildFileSet(plan('unavailable'), { runtimesDir: runtimes, components: { optimfg: false, imageEffects: true, neuralFeed: true } });
  assert.ok(!without.some((file) => file.role === 'neural-feed'));
  const noEffects = buildFileSet(plan('available'), { runtimesDir: runtimes, components: { optimfg: false, imageEffects: false, neuralFeed: true } });
  assert.ok(!noEffects.some((file) => file.role === 'neural-feed'), 'needs Image Effects');
});
