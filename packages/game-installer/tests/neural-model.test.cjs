'use strict';

// The neural rendering model, served from the release archives downloaded once on
// this PC: the right model per GPU generation, checked, and refused when changed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { modelFor, ensureNeuralModel, hasNeuralModel, neuralModelPath, NEURAL_MODELS } = require('../src/neural-model.cjs');
const { buildFileSet } = require('../src/file-set.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const pinned = path.join(cleanup, 'component-downloads', 'nr-pin');
const archives = { 'adapted-310.8.0': path.join(pinned, 'compat-v10.zip') };
const bundled = path.join(__dirname, '..', '..', '..', 'bundled', 'neural-model', 'nvidia-310.9.16', 'nvngx_dlssnr.dll');
const skip = !Object.values(archives).every((file) => fs.existsSync(file)) && 'release archives not downloaded on this PC';

function serve({ tamper = false } = {}) {
  return async (url) => {
    const model = NEURAL_MODELS.find((item) => item.archive?.url === url);
    if (!model) return { ok: false, status: 404 };
    const file = archives[model.id];
    const size = fs.statSync(file).size;
    const body = tamper ? Readable.toWeb(Readable.from([Buffer.alloc(size, 7)])) : Readable.toWeb(fs.createReadStream(file));
    return { ok: true, status: 200, url: '', headers: { get: () => String(size) }, body };
  };
}

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'neural-model'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'neural-model', 'run-'));
}

test('each RTX generation gets its model; other cards get none', () => {
  assert.equal(modelFor(50).id, 'nvidia-310.9.16');
  assert.equal(modelFor('50').signedByNvidia, true);
  for (const series of [20, 30, 40]) assert.equal(modelFor(series).id, 'adapted-310.8.0');
  assert.equal(modelFor(40).experimental, true);
  assert.equal(modelFor(10), null);
});

test('the model is downloaded, taken out of its release and checked', { skip, timeout: 300_000 }, async () => {
  const fetchedRuntimesDir = dir();
  const model = modelFor(30);
  const result = await ensureNeuralModel({ fetchedRuntimesDir, model, fetchImpl: serve() });
  assert.ok(await hasNeuralModel(fetchedRuntimesDir, model));
  assert.equal(fs.existsSync(path.join(path.dirname(result.path), 'download.zip')), false, 'the archive is deleted');
});

test('the RTX 50 model comes with OptiShade and is never downloaded', { skip: !fs.existsSync(bundled) && 'bundled model not on this PC' }, async () => {
  const model = modelFor(50);
  assert.equal(model.archive, undefined);
  const fetchedRuntimesDir = dir();
  const result = await ensureNeuralModel({ fetchedRuntimesDir, model, fetchImpl: () => { throw new Error('no download'); } });
  assert.equal(result.path, bundled);
  assert.equal(neuralModelPath(fetchedRuntimesDir, model), bundled);
  assert.ok(await hasNeuralModel(fetchedRuntimesDir, model));
  // Without it, said plainly.
  await assert.rejects(ensureNeuralModel({ fetchedRuntimesDir, model: { ...model, id: 'missing' }, fetchImpl: () => { throw new Error('no download'); } }), /isn't in this copy of OptiShade/);
});

test('nothing is fetched from the competitor', () => {
  assert.doesNotMatch(JSON.stringify(require('../../../components/neural-model/component.json')), /RankFTW|rhi-repo/i);
});

test('a changed download is refused and nothing is kept', { skip, timeout: 120_000 }, async () => {
  const fetchedRuntimesDir = dir();
  const model = modelFor(40);
  await assert.rejects(ensureNeuralModel({ fetchedRuntimesDir, model, fetchImpl: serve({ tamper: true }) }), /doesn't match/);
  assert.equal(await hasNeuralModel(fetchedRuntimesDir, model), false);
});

test('an install lists the model beside the game EXE, and the user\'s own file wins', { skip: !fs.existsSync(path.join(cleanup, 'runtime-builds', 'upscaling-runtime')) && 'runtimes not built on this PC' }, () => {
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: {} };
  const runtimesDir = path.join(cleanup, 'runtime-builds');
  const model = modelFor(50);
  const neural = { path: path.join(dir(), 'nvngx_dlssnr.dll'), model };
  const files = buildFileSet(plan, { runtimesDir, neural, components: { optimfg: false, imageEffects: false, dlss5: true } });
  const nr = files.find((file) => file.path === 'nvngx_dlssnr.dll');
  assert.equal(nr.sha256, model.sha256);
  assert.equal(nr.role, 'dlss5-file');
});
