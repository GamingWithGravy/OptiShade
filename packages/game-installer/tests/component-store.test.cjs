'use strict';

// The component library: downloaded once, updated and removed without any game, and nothing else is touched.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createComponentStore } = require('../src/component-store.cjs');
const { rolesInPlace, fetchedOrInGame } = require('../src/in-place.cjs');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// Stand-ins with the same shape as the real downloads.
function setup({ series = 50, bundledModel = false, newestOptimfg = '2.0' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-store-'));
  const dir = path.join(root, 'runtimes');
  const runtimesDir = path.join(root, 'app');
  const at = (...names) => path.join(dir, ...names);
  const releases = [{ version: newestOptimfg }, { version: '1.0' }];
  const asi = at('framegen-runtime', '64', 'OptiMFG.asi');
  let fail = null;
  const model = { id: 'm2', families: [50], label: 'm2', version: '2', sha256: sha('model'), archive: bundledModel ? null : { bytes: 5 * 1048576 } };
  const bundled = path.join(root, 'bundled', 'nvngx.dll');
  if (bundledModel) write(bundled, 'model');
  const parts = {
    framegen: {
      FRAMEGEN_RELEASES: releases,
      framegenVersionOf: async (file) => (fs.existsSync(file) ? /^v(.+)$/.exec(fs.readFileSync(file, 'utf8'))?.[1] || null : null),
      ensureFramegenRuntime: async ({ releases: only = releases }) => { if (fail) throw new Error(fail); if (!fs.existsSync(asi)) write(asi, `v${only[0].version}`); },
    },
    upscalers: { UPSCALER_LIBRARIES: { version: 'u2', label: 'U 2' }, hasUpscalerLibraries: async () => fs.existsSync(at('upscaler-libraries', 'u2', 'a.dll')), ensureUpscalerLibraries: async ({ onStep }) => { if (fail) throw new Error(fail); onStep('upscalers', 'running', '1 of 2 MB'); write(at('upscaler-libraries', 'u2', 'a.dll'), '12345'); } },
    nvidia: { NVIDIA_VERSION: { dlss: '9' }, nvidiaFolder: () => at('nvidia', 'v9.1'), readNvidiaRuntime: async () => ({ dlssReady: fs.existsSync(at('nvidia', 'v9.1', 'd.dll')), streamlineReady: fs.existsSync(at('nvidia', 'v9.1', 's.dll')) }), ensureNvidiaRuntime: async ({ streamline }) => { write(at('nvidia', 'v9.1', 'd.dll')); if (streamline) write(at('nvidia', 'v9.1', 's.dll')); } },
    neural: { modelFor: (value) => (value === 50 ? model : null), neuralModelPath: () => (bundledModel ? bundled : at('neural-model', 'm2', 'nvngx.dll')), ensureNeuralModel: async () => { if (!bundledModel) write(at('neural-model', 'm2', 'nvngx.dll'), 'model'); } },
    compat: { DLSSG_COMPAT: { version: 'c1' }, hasDlssgCompat: async () => fs.existsSync(at('dlssg-compat', 'c1', 'x')), ensureDlssgCompat: async () => write(at('dlssg-compat', 'c1', 'x')) },
    cockpit: { COCKPIT_ADDON_FILE: 'g.addon64', ensureCockpitAddon: async () => write(at('glass-cockpit-fix', 'g.addon64')) },
    atmosphere: { ensureAtmosphereRelease: async () => { write(at('atmosphere-mod', '2.0', 'verified.json'), '{}'); return { version: '2.0' }; } },
    toneMapper: { ensureToneMapperRelease: async () => { write(at('fs24-tonemapper', '1.1.3', 'verified.json'), '{}'); return { version: '1.1.3' }; } },
  };
  const store = createComponentStore({ runtimesDir, fetchedRuntimesDir: dir, series: () => series, parts });
  const state = async (id) => (await store.list()).find((item) => item.id === id);
  return { root, dir, at, asi, store, state, setFail: (text) => { fail = text; } };
}

test('a component is not downloaded, then ready, then gone again, without any game', async () => {
  const { store, state, at } = setup();
  assert.equal((await state('upscalers')).state, 'missing');
  assert.ok((await state('upscalers')).downloadMb > 0);
  const said = [];
  await store.download('upscalers', (_id, _state, detail) => said.push(detail));
  assert.deepEqual(said, ['1 of 2 MB']);
  assert.deepEqual([(await state('upscalers')).state, (await state('upscalers')).bytes], ['ready', 5]);
  await store.remove('upscalers');
  assert.equal((await state('upscalers')).state, 'missing');
  assert.ok(!fs.existsSync(at('upscaler-libraries', 'u2')));
});

test('an older download is an update; it only goes when the newer one is here', async () => {
  const { store, state, at, setFail } = setup();
  write(at('upscaler-libraries', 'u1', 'a.dll'), '123');
  assert.equal((await state('upscalers')).state, 'update');
  setFail('no internet');
  await assert.rejects(store.download('upscalers'), /no internet/);
  assert.ok(fs.existsSync(at('upscaler-libraries', 'u1', 'a.dll')), 'the older one stays when it fails');
  setFail(null);
  await store.download('upscalers');
  assert.ok(!fs.existsSync(at('upscaler-libraries', 'u1')));
  assert.equal((await state('upscalers')).state, 'ready');
});

test('OptiMFG: an update replaces the one that works only when it succeeds, and antivirus\'s blocked one isn\'t offered', async () => {
  const { store, state, asi, at, setFail } = setup();
  write(asi, 'v1.0');
  assert.deepEqual([(await state('optimfg')).state, (await state('optimfg')).latest], ['update', '2.0']);
  setFail('blocked');
  await assert.rejects(store.download('optimfg'), /blocked/);
  assert.equal(fs.readFileSync(asi, 'utf8'), 'v1.0');
  setFail(null);
  await store.download('optimfg');
  assert.equal(fs.readFileSync(asi, 'utf8'), 'v2.0');
  assert.ok(!fs.existsSync(`${asi}.kept`));
  fs.writeFileSync(asi, 'v1.0');
  write(at('framegen-runtime', 'history.json'), JSON.stringify({ fetched: '1.0', removed: [{ version: '2.0', at: 1 }] }));
  assert.equal((await state('optimfg')).state, 'ready');
  await store.remove('optimfg');
  assert.equal(JSON.parse(fs.readFileSync(at('framegen-runtime', 'history.json'), 'utf8')).fetched, null, 'removed by the user, not by antivirus');
});

test('what the user picked and what the sim needs is never removed with a download', async () => {
  const { store, at } = setup();
  for (const keep of [['nvidia', 'versions', 'v310', 'a.dll'], ['nvidia', 'own', 'b.dll'], ['nvidia', 'chosen-version.json'], ['atmosphere-mod', 'efb.json'], ['glass-cockpit-fix', 'mine.txt']]) write(at(...keep));
  write(at('nvidia', 'v8.0', 'old.dll'));
  for (const id of ['nvidia', 'atmosphere', 'glassFix']) { await store.download(id); await store.remove(id); }
  for (const keep of [['nvidia', 'versions', 'v310', 'a.dll'], ['nvidia', 'own', 'b.dll'], ['nvidia', 'chosen-version.json'], ['atmosphere-mod', 'efb.json'], ['glass-cockpit-fix', 'mine.txt']]) assert.ok(fs.existsSync(at(...keep)), keep.join('/'));
  assert.ok(!fs.existsSync(at('nvidia', 'v8.0')));
  assert.ok(!fs.existsSync(at('nvidia', 'v9.1')));
});

test('each card sees its own components', async () => {
  const ids = async (series) => (await setup({ series }).store.list()).map((item) => item.id);
  assert.ok((await ids(50)).includes('neural') && (await ids(50)).includes('optimfg'));
  // OptiMFG is one component on every card: on RTX 20 and 30 its engine is the community package.
  assert.ok((await ids(30)).includes('optimfg') && !(await ids(30)).includes('dlssg'));
  const mfgOn = async (series) => (await setup({ series }).store.list()).find((item) => item.id === 'optimfg');
  assert.equal((await mfgOn(30)).version, 'c1', 'the RTX 20/30 engine (the stand-in package here)');
  assert.notEqual((await mfgOn(50)).version, 'c1', 'the unlocker on RTX 40 and 50');
  const other = await ids(null);
  for (const id of ['neural', 'nvidia', 'dlssg']) assert.ok(!other.includes(id), id);
  await assert.rejects(setup({ series: null }).store.download('nvidia'), /graphics card/);
  await assert.rejects(setup().store.download('../evil'), /No such/);
  await assert.rejects(setup().store.remove('constructor'), /No such/);
});

test('a model that comes with OptiShade is included, and a leftover copy can be cleared', async () => {
  const { store, state, at } = setup({ bundledModel: true });
  write(at('neural-model', 'm1', 'nvngx.dll'), '1234');
  assert.deepEqual([(await state('neural')).state, (await state('neural')).oldBytes], ['included', 4]);
  await store.remove('neural');
  assert.deepEqual([(await state('neural')).state, (await state('neural')).oldBytes], ['included', 0]);
});

test('a link in the download folder is not followed', async () => {
  const { store, at, root } = setup();
  const outside = path.join(root, 'outside');
  write(path.join(outside, 'precious.txt'));
  fs.mkdirSync(at(), { recursive: true });
  fs.symlinkSync(outside, at('upscaler-libraries'), 'junction');
  await assert.rejects(store.remove('upscalers'), /is a link/);
  assert.ok(fs.existsSync(path.join(outside, 'precious.txt')));
});

test('what a game has already isn\'t downloaded again', () => {
  const files = [{ path: 'OptiShade/Upscalers/a.dll', role: 'up' }, { path: 'OptiShade/Upscalers/b.dll', role: 'up' }, { path: 'm.dll', role: 'model' }, { path: 'c.dll', role: 'carried', carried: true }];
  const keep = (path) => ({ path, action: 'keep' });
  assert.deepEqual([...rolesInPlace(files, [keep('optishade/upscalers/A.dll'), keep('OptiShade/Upscalers/b.dll'), keep('m.dll'), keep('c.dll')])].sort(), ['model', 'up']);
  assert.deepEqual([...rolesInPlace(files, [keep('OptiShade/Upscalers/a.dll'), { path: 'OptiShade/Upscalers/b.dll', action: 'replace' }])], [], 'one file short means a download');
});

test('a game keeps its own checked copy when the download is gone', async () => {
  const copy = { path: 'game.asi', version: '2.0' };
  const fetch = async () => ({ path: 'store.asi', version: '2.0' });
  const offline = async () => { throw new Error('no internet'); };
  assert.equal((await fetchedOrInGame({ fetch: offline, downloaded: false, copy, newest: '2.0' })).path, 'game.asi');
  assert.equal((await fetchedOrInGame({ fetch, downloaded: true, copy, newest: '2.0' })).path, 'store.asi');
  assert.equal((await fetchedOrInGame({ fetch, downloaded: false, copy: { ...copy, version: '1.0' }, newest: '2.0' })).path, 'store.asi', 'an older one is updated');
  assert.equal((await fetchedOrInGame({ fetch: offline, downloaded: false, copy: { ...copy, version: '1.0' }, newest: '2.0' })).version, '1.0');
  await assert.rejects(fetchedOrInGame({ fetch: offline, downloaded: false, copy: null, newest: '2.0' }), /no internet/);
});

test('FS24 Native Tonemapper is a component like the others: downloaded once on this PC, then removed', async () => {
  const { store, state, at } = setup();
  assert.equal((await state('toneMapper')).state, 'missing');
  await store.download('toneMapper');
  assert.deepEqual([(await state('toneMapper')).state, (await state('toneMapper')).version], ['ready', '1.1.3']);
  await store.remove('toneMapper');
  assert.equal((await state('toneMapper')).state, 'missing');
  assert.ok(!fs.existsSync(at('fs24-tonemapper', '1.1.3')));
});
