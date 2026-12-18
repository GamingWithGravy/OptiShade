'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ensureFetchedPacks, rawUrl } = require('../src/fetched-packs.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'fetched-packs');
const COMMIT = 'a'.repeat(40);
const BLUR = Buffer.from('blur effect');

function setup() {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  const runtimesDir = path.join(dir, 'runtimes');
  const pack = path.join(runtimesDir, 'effect-packs', 'author-pack');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'files.json'), JSON.stringify({
    id: 'author-pack',
    commit: COMMIT,
    fetchFrom: { repository: 'https://github.com/someone/shaders.git', commit: COMMIT },
    files: [{ kind: 'shaders', path: 'Shaders/Author/blur.fx', upstream: 'Shaders/blur.fx', size: BLUR.length, sha256: crypto.createHash('sha256').update(BLUR).digest('hex') }],
  }));
  return { runtimesDir, fetchedPacksDir: path.join(dir, 'fetched') };
}

function server(body, calls = []) {
  return async (url) => {
    calls.push(url);
    return { ok: true, status: 200, headers: { get: () => String(body.length) }, arrayBuffer: async () => body };
  };
}

test('files are fetched once from the pinned commit and kept in OptiShade\'s data folder', async () => {
  const { runtimesDir, fetchedPacksDir } = setup();
  const calls = [];
  assert.deepEqual(await ensureFetchedPacks({ runtimesDir, fetchedPacksDir, fetchImpl: server(BLUR, calls) }), { downloaded: 1, packs: ['author-pack'] });
  assert.deepEqual(calls, [`https://raw.githubusercontent.com/someone/shaders/${COMMIT}/Shaders/blur.fx`]);
  assert.equal(fs.readFileSync(path.join(fetchedPacksDir, 'author-pack', 'Shaders', 'Author', 'blur.fx'), 'utf8'), 'blur effect');
  const again = await ensureFetchedPacks({ runtimesDir, fetchedPacksDir, fetchImpl: server(BLUR, calls) });
  assert.equal(again.downloaded, 0, 'nothing is downloaded twice');
  assert.equal(calls.length, 1);
});

test('a file that doesn\'t match the checked version is refused and not kept', async () => {
  const { runtimesDir, fetchedPacksDir } = setup();
  await assert.rejects(ensureFetchedPacks({ runtimesDir, fetchedPacksDir, fetchImpl: server(Buffer.from('something else')) }), /doesn't match|larger than expected/);
  assert.equal(fs.existsSync(path.join(fetchedPacksDir, 'author-pack', 'Shaders', 'Author', 'blur.fx')), false);
});

test('a failed download explains itself', async () => {
  const { runtimesDir, fetchedPacksDir } = setup();
  const offline = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
  await assert.rejects(ensureFetchedPacks({ runtimesDir, fetchedPacksDir, fetchImpl: offline }), /Couldn't download blur\.fx .*internet connection/);
});

test('only GitHub at a full commit, with no unsafe paths', () => {
  assert.throws(() => rawUrl('https://example.com/a/b.git', COMMIT, 'x.fx'), /no valid source/);
  assert.throws(() => rawUrl('https://github.com/a/b.git', 'main', 'x.fx'), /no valid source/);
  assert.throws(() => rawUrl('https://github.com/a/b.git', COMMIT, 'Shaders/../../x.fx'), /Unsafe/);
  assert.equal(rawUrl('https://github.com/a/b', COMMIT, 'Shaders/My File.fx'), `https://raw.githubusercontent.com/a/b/${COMMIT}/Shaders/My%20File.fx`);
});
