'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ensureLibrary, removeFromLibrary, removeLibraryFile, missingPacks, libraryStatus, librarySearchPaths } = require('../src/effects-library.cjs');
const { buildFileSet } = require('../src/file-set.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'effects-library');
const COMMIT = 'b'.repeat(40);
const BLUR = Buffer.from('blur effect');
const OWN = Buffer.from('own effect');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function setup() {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  const runtimesDir = path.join(dir, 'runtimes');
  const author = path.join(runtimesDir, 'effect-packs', 'author-pack');
  fs.mkdirSync(author, { recursive: true });
  fs.writeFileSync(path.join(author, 'files.json'), JSON.stringify({
    id: 'author-pack', commit: COMMIT,
    fetchFrom: { repository: 'https://github.com/someone/shaders.git', commit: COMMIT },
    files: [{ kind: 'shaders', path: 'Shaders/Author/blur.fx', upstream: 'Shaders/blur.fx', size: BLUR.length, sha256: hash(BLUR) }],
  }));
  const own = path.join(runtimesDir, 'effect-packs', 'own-pack');
  fs.mkdirSync(path.join(own, 'Shaders', 'Own'), { recursive: true });
  fs.writeFileSync(path.join(own, 'Shaders', 'Own', 'own.fx'), OWN);
  fs.writeFileSync(path.join(own, 'files.json'), JSON.stringify({
    id: 'own-pack', commit: COMMIT,
    files: [{ kind: 'shaders', path: 'Shaders/Own/own.fx', upstream: 'Shaders/own.fx', size: OWN.length, sha256: hash(OWN) }],
  }));
  return { runtimesDir, libraryDir: path.join(dir, 'Effects Library') };
}

function server(body, calls = []) {
  return async (url) => {
    calls.push(url);
    return { ok: true, status: 200, headers: { get: () => String(body.length) }, arrayBuffer: async () => body };
  };
}

test('packs are downloaded once into the shared library and reused', async () => {
  const { runtimesDir, libraryDir } = setup();
  const calls = [];
  const first = await ensureLibrary({ runtimesDir, libraryDir, fetchImpl: server(BLUR, calls) });
  assert.deepEqual(first, { downloaded: 1, copied: 1, packs: ['author-pack', 'own-pack'] });
  assert.equal(fs.readFileSync(path.join(libraryDir, 'Shaders', 'Author', 'blur.fx'), 'utf8'), 'blur effect');
  assert.equal(fs.readFileSync(path.join(libraryDir, 'Shaders', 'Own', 'own.fx'), 'utf8'), 'own effect');
  // A second game: nothing downloaded again.
  const second = await ensureLibrary({ runtimesDir, libraryDir, fetchImpl: server(BLUR, calls) });
  assert.deepEqual(second, { downloaded: 0, copied: 0, packs: ['author-pack', 'own-pack'] });
  assert.equal(calls.length, 1);
  const status = await libraryStatus(libraryDir);
  assert.equal(status.packs['author-pack'].complete, true);
});

test('a download that does not match is refused', async () => {
  const { runtimesDir, libraryDir } = setup();
  await assert.rejects(ensureLibrary({ runtimesDir, libraryDir, only: ['author-pack'], fetchImpl: server(Buffer.from('changed!!!!')) }), /doesn't match/);
  assert.equal(fs.existsSync(path.join(libraryDir, 'Shaders', 'Author', 'blur.fx')), false);
});

test('removing a pack leaves files the user changed and files they added', async () => {
  const { runtimesDir, libraryDir } = setup();
  await ensureLibrary({ runtimesDir, libraryDir, fetchImpl: server(BLUR) });
  fs.writeFileSync(path.join(libraryDir, 'Shaders', 'Own', 'own.fx'), 'edited');
  fs.mkdirSync(path.join(libraryDir, 'Shaders', 'Added'), { recursive: true });
  fs.writeFileSync(path.join(libraryDir, 'Shaders', 'Added', 'mine.fx'), 'mine');
  assert.deepEqual(await removeFromLibrary(libraryDir, 'author-pack'), { removed: 1, kept: 0 });
  assert.deepEqual(await removeFromLibrary(libraryDir, 'own-pack'), { removed: 0, kept: 1 });
  assert.equal(fs.existsSync(path.join(libraryDir, 'Shaders', 'Author')), false);
  assert.equal(fs.readFileSync(path.join(libraryDir, 'Shaders', 'Own', 'own.fx'), 'utf8'), 'edited');
  assert.equal(fs.readFileSync(path.join(libraryDir, 'Shaders', 'Added', 'mine.fx'), 'utf8'), 'mine');
});

test('an effect file the user removed stays removed until its pack is added again on purpose', async () => {
  const { runtimesDir, libraryDir } = setup();
  await ensureLibrary({ runtimesDir, libraryDir, fetchImpl: server(BLUR) });
  const blur = path.join(libraryDir, 'Shaders', 'Author', 'blur.fx');
  assert.deepEqual(await removeLibraryFile(libraryDir, 'author-pack', 'BLUR.fx'), { removed: 'blur.fx' });
  assert.equal(fs.existsSync(blur), false);
  // Installs and updates don't bring it back, nor count it as missing.
  const calls = [];
  await ensureLibrary({ runtimesDir, libraryDir, fetchImpl: server(BLUR, calls) });
  assert.equal(fs.existsSync(blur), false);
  assert.equal(calls.length, 0);
  assert.deepEqual(await missingPacks({ runtimesDir, libraryDir }), []);
  // Adding the pack on purpose does.
  await ensureLibrary({ runtimesDir, libraryDir, only: ['author-pack'], restore: true, fetchImpl: server(BLUR) });
  assert.equal(fs.readFileSync(blur, 'utf8'), 'blur effect');
  await assert.rejects(removeLibraryFile(libraryDir, 'author-pack', 'nothing.fx'), /not found/);
});

// The runtimes built on this PC (the file set needs them).
const builtRuntimes = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'runtime-builds');

test('with the library, a game gets search paths to it and no copies of the packs', { skip: !fs.existsSync(path.join(builtRuntimes, 'upscaling-runtime')) && 'runtimes not built on this PC' }, () => {
  const { libraryDir } = setup();
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: {} };
  const files = buildFileSet(plan, { runtimesDir: builtRuntimes, effectsLibraryDir: libraryDir, components: { optimfg: false, imageEffects: true } });
  assert.equal(files.some((file) => file.role?.startsWith('effect-pack:')), false);
  const ini = files.find((file) => file.path.endsWith('OptiShadeEffects.ini'));
  const paths = librarySearchPaths(libraryDir);
  assert.ok(ini.content.includes(`EffectSearchPaths=.\\Shaders\\**,${paths.shaders}`));
  assert.ok(ini.content.includes(`TextureSearchPaths=.\\Textures\\**,${paths.textures}`));
});
