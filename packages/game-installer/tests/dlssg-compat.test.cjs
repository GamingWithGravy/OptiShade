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
const { createUpdateCheck } = require('../src/game-updates.cjs');
const os = require('node:os');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const zip = path.join(cleanup, 'component-downloads', 'sm86-pin', 'r043b2.zip');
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

test('RTX 20 and 30 with OptiMFG get NVIDIA\'s newer frame generation file, not its Streamline', { skip: !fs.existsSync(path.join(cleanup, 'runtime-builds', 'upscaling-runtime')) && 'runtimes not built on this PC' }, () => {
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: { optimfg: { state: 'available', detail: 'route:dlssg-compat' }, nvidia: { state: 'available', detail: 'without-frame-generation' } } };
  const options = { runtimesDir: path.join(cleanup, 'runtime-builds'), fetchedRuntimesDir: dir(), nvidiaDir: dir(), components: { optimfg: true, nvidia: true, imageEffects: false } };
  const paths = buildFileSet(plan, options).map((file) => file.path);
  // Without it the game was handed the driver's own older one, which the RTX 20/30 engine refuses.
  assert.ok(paths.includes('OptiShade/NVIDIA/nvngx_dlssg.dll'));
  assert.ok(!paths.some((item) => /^streamline\//.test(item)), 'NVIDIA\'s Streamline stays out on these cards');
  // And beside the EXE, where NVIDIA looks first, when the game has none of its own there (the Steam version of
  // Microsoft Flight Simulator 2024); a game that ships one keeps it.
  assert.ok(paths.includes('nvngx_dlssg.dll'));
  assert.ok(!buildFileSet({ ...plan, gameDlssg: true }, options).some((file) => file.path === 'nvngx_dlssg.dll'));
  // Without OptiMFG the frame generation file stays out on RTX 20 and 30, as before.
  const without = buildFileSet(plan, { ...options, components: { optimfg: false, nvidia: true, imageEffects: false } }).map((file) => file.path);
  assert.ok(!without.includes('OptiShade/NVIDIA/nvngx_dlssg.dll'));
});

test('an RTX 20/30 game is due an update: an older engine, or NVIDIA\'s frame generation file missing', async () => {
  const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-compat-${name}-`));
  const check = await createUpdateCheck({ runtimesDir: temp('runtimes'), fetchedRuntimesDir: temp('fetched') });
  const engine = DLSSG_COMPAT.files.map((file) => ({ path: `OptiShade/Plugins/${file.install}`, role: 'dlssg-compat', sha256: file.sha256 }));
  const dlss = { path: 'OptiShade/NVIDIA/nvngx_dlss.dll', role: 'nvidia-dlss', sha256: require('../../../components/nvidia-runtime/component.json').dlss.files.find((f) => f.name === 'nvngx_dlss.dll').sha256 };
  const dlssg = { path: 'OptiShade/NVIDIA/nvngx_dlssg.dll', role: 'nvidia-dlss', sha256: require('../../../components/nvidia-runtime/component.json').dlss.files.find((f) => f.name === 'nvngx_dlssg.dll').sha256 };
  // Up to date: this engine and NVIDIA's frame generation file in.
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss, dlssg] }), []);
  // Installed before 1.0.150: no frame generation file beside NVIDIA's DLSS files.
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss] }), ["NVIDIA's DLSS files"]);
  // Beside the EXE too, in a game with none of its own there (from 1.0.150's fifth build).
  const beside = { ...dlssg, path: 'nvngx_dlssg.dll', role: 'game-dlssg' };
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss, dlssg] }, { plan: { gameDlssg: false } }), ["NVIDIA's DLSS files"]);
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss, dlssg, beside] }, { plan: { gameDlssg: false } }), []);
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss, dlssg] }, { plan: { gameDlssg: true } }), []);
  // NVIDIA's very file already there (copied by hand): nothing to offer.
  assert.deepEqual(check({ mode: 'full', files: [...engine, dlss, dlssg] }, { plan: { gameDlssg: false, gameDlssgPinned: true } }), []);
  // An older engine (0.4.2): OptiMFG is due.
  const older = engine.map((file, index) => (index === 0 ? { ...file, sha256: 'b'.repeat(64) } : file));
  assert.ok(check({ mode: 'full', files: [...older, dlss, dlssg] }).includes('OptiMFG'));
  // RTX 40/50 installs (no engine) never get the missing-file part.
  assert.deepEqual(check({ mode: 'full', files: [dlss] }), []);
});
