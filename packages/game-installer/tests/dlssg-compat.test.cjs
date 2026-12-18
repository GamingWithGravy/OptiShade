'use strict';

// RTX 20 and 30 frame generation: the author's release zip (downloaded once on this PC)
// served locally, taken apart and checked; and an install that loads it as a plugin.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { ensureDlssgCompat, hasDlssgCompat, dlssgCompatFiles, dlssgCompatSettings, DLSSG_COMPAT } = require('../src/dlssg-compat.cjs');
const { buildFileSet } = require('../src/file-set.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const zip = path.join(cleanup, 'component-downloads', 'sm86-pin', 'r042.zip');
const skip = !fs.existsSync(zip) && 'release zip not downloaded on this PC';

function serve({ tamper = false } = {}) {
  return async (url) => {
    if (url !== DLSSG_COMPAT.archive.url) return { ok: false, status: 404 };
    const size = fs.statSync(zip).size;
    const body = tamper ? Readable.toWeb(Readable.from([Buffer.alloc(size, 9)])) : Readable.toWeb(fs.createReadStream(zip));
    return { ok: true, status: 200, url: '', headers: { get: () => String(size) }, body };
  };
}

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'dlssg-compat'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'dlssg-compat', 'run-'));
}

test('the package is downloaded once, its four files taken out and checked', { skip, timeout: 300_000 }, async () => {
  const fetchedRuntimesDir = dir();
  await ensureDlssgCompat({ fetchedRuntimesDir, fetchImpl: serve() });
  assert.ok(await hasDlssgCompat(fetchedRuntimesDir));
  const files = dlssgCompatFiles(fetchedRuntimesDir);
  assert.deepEqual(files.map((file) => file.install).sort(), ['dlssg_sm86.asi', 'dlssg_sm86/backend/sm86_backend.dll', 'dlssg_sm86/kernels/fg_kernels.dll', 'dlssg_sm86/runtime/nvngx_dlssg.dll']);
});

test('a changed download is refused', { skip, timeout: 120_000 }, async () => {
  const fetchedRuntimesDir = dir();
  await assert.rejects(ensureDlssgCompat({ fetchedRuntimesDir, fetchImpl: serve({ tamper: true }) }), /doesn't match/);
  assert.equal(await hasDlssgCompat(fetchedRuntimesDir), false);
});

test('RTX 20 and 30 installs load it as a plugin, never as a second proxy, and not OptiMFG', { skip: !fs.existsSync(path.join(cleanup, 'runtime-builds', 'upscaling-runtime')) && 'runtimes not built on this PC' }, () => {
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: { optimfg: { state: 'available', detail: 'route:dlssg-compat' } } };
  const files = buildFileSet(plan, { runtimesDir: path.join(cleanup, 'runtime-builds'), fetchedRuntimesDir: dir(), components: { optimfg: true, imageEffects: false } });
  const paths = files.map((file) => file.path);
  assert.ok(paths.includes('OptiShade/Plugins/dlssg_sm86.asi'));
  assert.ok(paths.includes('OptiShade/Plugins/dlssg_sm86/runtime/nvngx_dlssg.dll'));
  assert.ok(!paths.some((item) => /OptiMFG\.asi$/.test(item)));
  assert.ok(!paths.some((item) => /^(version|winmm|dinput8)\.dll$/i.test(item)), 'no extra proxy in the game folder');
  assert.match(String(files.find((file) => file.path.endsWith('dlssg_sm86.ini')).content), /MaxGeneratedFrames=3/);
  assert.match(dlssgCompatSettings(9), /MaxGeneratedFrames=5/);
  assert.match(String(files.find((file) => file.path.endsWith('Fusion.ini')).content), /LoadAsiPlugins=true/);
});
