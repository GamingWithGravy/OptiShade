'use strict';

// Intel's and AMD's files, served from copies downloaded once on this PC: taken out,
// checked, shared by every game, listed in the install and pointed to in Fusion's settings.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { ensureUpscalerLibraries, hasUpscalerLibraries, upscalerLibraryFiles, UPSCALER_LIBRARIES } = require('../src/upscaler-libraries.cjs');
const { buildFileSet } = require('../src/file-set.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const pins = path.join(cleanup, 'component-downloads');
const local = { xess: path.join(pins, 'xess-pin', 'xess.zip'), agility: path.join(pins, 'agility-pin', 'd3d12.nupkg') };
const amdDir = path.join(pins, 'ffx-pin');
const skip = !Object.values(local).every((file) => fs.existsSync(file)) && 'vendor files not downloaded on this PC';

function serve({ tamper = false } = {}) {
  return async (url) => {
    let file = null;
    for (const source of UPSCALER_LIBRARIES.sources) {
      if (source.archive?.url === url) file = local[source.id];
      for (const item of source.files) if (!source.archive && url.endsWith(`/${item.entry}`)) file = path.join(amdDir, item.name);
    }
    if (!file || !fs.existsSync(file)) return { ok: false, status: 404 };
    const size = fs.statSync(file).size;
    const body = tamper ? Readable.toWeb(Readable.from([Buffer.alloc(size, 3)])) : Readable.toWeb(fs.createReadStream(file));
    return { ok: true, status: 200, url: '', headers: { get: () => String(size) }, body };
  };
}

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'upscaler-libraries'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'upscaler-libraries', 'run-'));
}

const amdHere = UPSCALER_LIBRARIES.sources.filter((source) => !source.archive).every((source) => source.files.every((file) => fs.existsSync(path.join(amdDir, file.name))));

test('the vendors\' files are downloaded once, checked and kept for every game', { skip: (skip || !amdHere) && 'vendor files not downloaded on this PC', timeout: 300_000 }, async () => {
  const fetchedRuntimesDir = dir();
  const steps = [];
  await ensureUpscalerLibraries({ fetchedRuntimesDir, fetchImpl: serve(), onStep: (id, state) => steps.push(`${id}:${state}`) });
  assert.ok(await hasUpscalerLibraries(fetchedRuntimesDir));
  assert.ok(steps.includes('upscalers:done'));
  for (const file of upscalerLibraryFiles(fetchedRuntimesDir)) assert.ok(fs.existsSync(file.path), file.name);
  assert.equal(fs.readdirSync(path.dirname(upscalerLibraryFiles(fetchedRuntimesDir)[0].path)).some((name) => name.endsWith('.zip')), false);
});

test('a changed download is refused', { skip, timeout: 120_000 }, async () => {
  const fetchedRuntimesDir = dir();
  await assert.rejects(ensureUpscalerLibraries({ fetchedRuntimesDir, fetchImpl: serve({ tamper: true }) }), /doesn't match/);
  assert.equal(await hasUpscalerLibraries(fetchedRuntimesDir), false);
});

test('a Fusion Engine install lists them in OptiShade\\Upscalers and points Fusion Engine there', { skip: !fs.existsSync(path.join(cleanup, 'runtime-builds', 'upscaling-runtime')) && 'runtimes not built on this PC' }, () => {
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: {} };
  const files = buildFileSet(plan, { runtimesDir: path.join(cleanup, 'runtime-builds'), upscalerFiles: upscalerLibraryFiles(dir()), components: { optimfg: false, imageEffects: false } });
  assert.ok(files.some((file) => file.path === 'OptiShade/Upscalers/libxess_fg.dll' && file.role === 'upscaler-library'));
  const ini = String(files.find((file) => file.path.endsWith('Fusion.ini')).content);
  assert.match(ini, /XeFGPath=OptiShade\\Upscalers/);
  assert.match(ini, /CheckForUpdate=false/);
  assert.match(ini, /FfxVkPath=OptiShade\\Upscalers/);
  assert.ok(files.some((file) => file.path === 'OptiShade/D3D12/D3D12Core.dll'), 'the Agility SDK in OptiShade\\D3D12');
  assert.doesNotMatch(ini, /FsrAgilitySDKUpgrade/, 'only on AMD cards');
  const amd = buildFileSet({ ...plan, gpuVendor: 'amd' }, { runtimesDir: path.join(cleanup, 'runtime-builds'), upscalerFiles: upscalerLibraryFiles(dir()), components: { optimfg: false, imageEffects: false } });
  assert.match(String(amd.find((file) => file.path.endsWith('Fusion.ini')).content), /FsrAgilitySDKUpgrade=true/);
  assert.match(ini, /FfxDx12FGPath=OptiShade\\Upscalers/);
  // A game with its own FidelityFX API: its frame generation and API loader stay its own (FSR frame generation crashed at start).
  const own = buildFileSet({ ...plan, gameFfxApi: true }, { runtimesDir: path.join(cleanup, 'runtime-builds'), upscalerFiles: upscalerLibraryFiles(dir()), components: { optimfg: false, imageEffects: false } });
  const ownIni = String(own.find((file) => file.path.endsWith('Fusion.ini')).content);
  assert.doesNotMatch(ownIni, /FfxDx12FGPath=/);
  assert.doesNotMatch(ownIni, /FfxDx12Path=/);
  assert.match(ownIni, /FfxDx12SRPath=OptiShade\\Upscalers/);
});
