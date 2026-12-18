'use strict';

// NVIDIA's files: served here from the copies downloaded once on this PC (the
// developer pin step), so the hashes, the Streamline unpacking and the refusals are
// checked against NVIDIA's real files without going online.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { ensureNvidiaRuntime, readNvidiaRuntime } = require('../src/nvidia-runtime.cjs');
const manifest = require('../../../components/nvidia-runtime/component.json');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const pinned = path.join(cleanup, 'component-downloads', 'nvidia-pin');
const zip = path.join(pinned, `streamline-sdk-${manifest.streamline.tag}.zip`);
const available = fs.existsSync(zip) && manifest.dlss.files.every((file) => fs.existsSync(path.join(pinned, 'dlss', file.name)));
const skip = !available && 'NVIDIA files not downloaded on this PC';

function localNvidia({ calls = [], tamper = null } = {}) {
  return async (url) => {
    calls.push(url);
    let file = null;
    if (url === manifest.streamlineFiles.archive.url) file = zip;
    for (const item of manifest.dlss.files) if (url.endsWith(`/${item.upstream}`)) file = path.join(pinned, 'dlss', item.name);
    if (!file) return { ok: false, status: 404 };
    const size = fs.statSync(file).size;
    let body = Readable.toWeb(fs.createReadStream(file));
    if (tamper && url.includes(tamper)) body = Readable.toWeb(Readable.from([Buffer.alloc(size, 1)]));
    return { ok: true, status: 200, url: '', headers: { get: (name) => (name === 'content-length' ? String(size) : null) }, body };
  };
}

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'nvidia-runtime'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'nvidia-runtime', 'run-'));
}

test('NVIDIA\'s files are downloaded once, checked, and Streamline is taken out of its SDK', { skip }, async () => {
  const fetchedRuntimesDir = dir();
  const calls = [];
  const steps = [];
  const result = await ensureNvidiaRuntime({ fetchedRuntimesDir, fetchImpl: localNvidia({ calls }), onStep: (id, state) => steps.push(`${id}:${state}`) });
  assert.equal(result.files.length, 8);
  for (const file of result.files) assert.ok(fs.existsSync(file.path), file.name);
  assert.equal(fs.existsSync(path.join(result.dir, 'streamline-sdk.zip')), false, 'the SDK zip is deleted');
  assert.ok(steps.includes('nvidia-dlss:done') && steps.includes('nvidia-streamline:done'));
  const state = await readNvidiaRuntime(fetchedRuntimesDir);
  assert.equal(state.dlssReady && state.streamlineReady, true);
  // A second game: nothing is downloaded again.
  await ensureNvidiaRuntime({ fetchedRuntimesDir, fetchImpl: localNvidia({ calls }) });
  assert.equal(calls.length, 4);
});

test('a file that isn\'t NVIDIA\'s is refused and not kept', { skip }, async () => {
  const fetchedRuntimesDir = dir();
  await assert.rejects(ensureNvidiaRuntime({ fetchedRuntimesDir, fetchImpl: localNvidia({ tamper: 'nvngx_dlssd.dll' }) }), /doesn't match the official file/);
  const target = path.join(fetchedRuntimesDir, 'nvidia', manifest.upstream.tag, 'nvngx_dlssd.dll');
  assert.equal(fs.existsSync(target), false);
});

test('only NVIDIA\'s own download addresses are accepted', async () => {
  const fetchedRuntimesDir = dir();
  const original = manifest.dlss.files[0].upstream;
  const fake = async () => ({ ok: true, status: 200, url: 'https://example.com/x', headers: { get: () => null }, body: Readable.toWeb(Readable.from([Buffer.from('x')])) });
  await assert.rejects(ensureNvidiaRuntime({ fetchedRuntimesDir, fetchImpl: fake }), /sent somewhere unexpected/);
  assert.equal(manifest.dlss.files[0].upstream, original);
});
