'use strict';

// Choosing another DLSS version: only bytes matching NVIDIA's repository record are kept.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { useDlssVersion, readChosenDlssVersion, resetDlssVersion, setGameDlss, readGameDlss, gameDlssFiles } = require('../src/dlss-versions.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const NAMES = ['nvngx_dlss.dll', 'nvngx_dlssd.dll', 'nvngx_dlssg.dll'];
const COMMIT = 'c'.repeat(40);
const bytesOf = (name) => Buffer.from(`NVIDIA file ${name}`);
const gitSha = (bytes) => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

function nvidia({ tamper = null } = {}) {
  return async (url) => {
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.endsWith('/git/ref/tags/v310.1.0')) return json({ object: { type: 'commit', sha: COMMIT } });
    if (url.includes(`/git/trees/${COMMIT}`)) return json({ tree: NAMES.map((name) => ({ path: `lib/Windows_x86_64/rel/${name}`, type: 'blob', size: bytesOf(name).length, sha: gitSha(bytesOf(name)) })) });
    const name = NAMES.find((item) => url === `https://raw.githubusercontent.com/NVIDIA/DLSS/${COMMIT}/lib/Windows_x86_64/rel/${item}`);
    if (!name) return { ok: false, status: 404 };
    const body = name === tamper ? Buffer.from(`NVIDIA FILE ${name}`) : bytesOf(name);
    return { ok: true, status: 200, body: Readable.toWeb(Readable.from([body])) };
  };
}

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'dlss-versions'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'dlss-versions', 'run-'));
}

test('a chosen DLSS version is downloaded, kept and used until reset', async () => {
  const work = dir();
  const result = await useDlssVersion({ fetchedRuntimesDir: work, tag: 'v310.1.0', fetchImpl: nvidia() });
  assert.deepEqual(Object.keys(result.files), NAMES);
  const chosen = await readChosenDlssVersion(work);
  assert.equal(chosen.version, '310.1.0');
  assert.equal(fs.readFileSync(chosen.files['nvngx_dlssd.dll'], 'utf8'), 'NVIDIA file nvngx_dlssd.dll');
  await resetDlssVersion(work);
  assert.equal(await readChosenDlssVersion(work), null);
});

test('a file that differs from NVIDIA\'s record is refused', async () => {
  const work = dir();
  await assert.rejects(useDlssVersion({ fetchedRuntimesDir: work, tag: 'v310.1.0', fetchImpl: nvidia({ tamper: 'nvngx_dlssg.dll' }) }), /doesn't match NVIDIA's file/);
  assert.equal(await readChosenDlssVersion(work), null);
  await assert.rejects(useDlssVersion({ fetchedRuntimesDir: work, tag: '../x', fetchImpl: nvidia() }), /isn't a DLSS version/);
});

test('one game gets its own versions, file by file, and only those files are downloaded', async () => {
  const work = dir();
  const asked = [];
  const fetchImpl = async (url, options) => { asked.push(url); return nvidia()(url, options); };
  await setGameDlss({ fetchedRuntimesDir: work, gameKey: 'game-a', picks: { 'nvngx_dlssg.dll': 'v310.1.0', 'nvngx_dlss.dll': 'default' }, fetchImpl });
  assert.deepEqual(await readGameDlss(work, 'game-a'), { 'nvngx_dlssg.dll': 'v310.1.0' });
  assert.deepEqual(await readGameDlss(work, 'game-b'), {}, 'another game keeps the pinned files');
  assert.equal(asked.filter((url) => url.startsWith('https://raw.githubusercontent.com/')).length, 1, 'only the picked file came down');
  const files = await gameDlssFiles(work, 'game-a');
  assert.deepEqual(Object.keys(files), ['nvngx_dlssg.dll']);
  assert.equal(fs.readFileSync(files['nvngx_dlssg.dll'], 'utf8'), 'NVIDIA file nvngx_dlssg.dll');
  // A file changed after it came down isn't used.
  fs.writeFileSync(files['nvngx_dlssg.dll'], 'changed by something else');
  fs.utimesSync(files['nvngx_dlssg.dll'], new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(await gameDlssFiles(work, 'game-a'), {});
  // Back to OptiShade's: the choice goes.
  await setGameDlss({ fetchedRuntimesDir: work, gameKey: 'game-a', picks: { 'nvngx_dlssg.dll': 'default' }, fetchImpl });
  assert.deepEqual(await readGameDlss(work, 'game-a'), {});
  await assert.rejects(setGameDlss({ fetchedRuntimesDir: work, gameKey: 'game-a', picks: { 'evil.dll': 'v310.1.0' }, fetchImpl }), /isn't a DLSS file/);
});

test('the version a game uses is kept when the global choice is reset', async () => {
  const work = dir();
  await useDlssVersion({ fetchedRuntimesDir: work, tag: 'v310.1.0', fetchImpl: nvidia() });
  await setGameDlss({ fetchedRuntimesDir: work, gameKey: 'game-a', picks: { 'nvngx_dlss.dll': 'v310.1.0' }, fetchImpl: nvidia() });
  await resetDlssVersion(work);
  assert.deepEqual(Object.keys(await gameDlssFiles(work, 'game-a')), ['nvngx_dlss.dll']);
});
