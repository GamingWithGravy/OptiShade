'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ensureFramegenRuntime, expectedFramegen, FRAMEGEN_RELEASES } = require('../src/framegen-runtime.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'framegen-runtime');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const BASE = 'https://github.com/dashdogy/MFG-Unlocker/releases/download';

function release(version, dllText) {
  const zip = Buffer.from(`zip of ${version}`);
  const dll = Buffer.from(dllText);
  return {
    version,
    zip: { name: `MFGUnlocker-v${version}.zip`, url: `${BASE}/v${version}/MFGUnlocker-v${version}.zip`, bytes: zip.length, sha256: sha(zip) },
    dll: { name: 'MFGUnlocker.dll', bytes: dll.length, sha256: sha(dll) },
    _zip: zip,
    _dll: dll,
  };
}

function setup() {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  return { runtimesDir: path.join(dir, 'runtimes'), fetchedRuntimesDir: path.join(dir, 'fetched') };
}

// A stand-in server and unzip: each release zip "contains" its dll.
function fakes(releases, { badZip = [] } = {}) {
  const calls = [];
  const byUrl = new Map(releases.map((item) => [item.zip.url, item]));
  return {
    calls,
    fetchImpl: async (url) => {
      calls.push(url);
      const item = byUrl.get(url);
      const body = badZip.includes(item.version) ? Buffer.from('tampered') : item._zip;
      return { ok: true, status: 200, arrayBuffer: async () => body };
    },
    extract: async (zipFile, toDir) => {
      const item = releases.find((entry) => entry.zip.name === path.basename(zipFile));
      fs.mkdirSync(path.join(toDir, 'MFGUnlocker'), { recursive: true });
      fs.writeFileSync(path.join(toDir, 'MFGUnlocker', item.dll.name), item._dll);
    },
  };
}

test('the pinned releases are the official v1.7.3, then v1.7.0 as the fallback (v1.7.1, which Windows Security removes, is not offered)', () => {
  assert.deepEqual(FRAMEGEN_RELEASES.map((item) => item.version), ['1.7.3', '1.7.0']);
  for (const item of FRAMEGEN_RELEASES) {
    assert.ok(item.zip.url.startsWith(`${BASE}/v${item.version}/`));
    assert.match(item.zip.sha256, /^[0-9a-f]{64}$/);
    assert.match(item.dll.sha256, /^[0-9a-f]{64}$/);
  }
});

test('downloads the newest release, checks it, keeps it in OptiShade\'s data folder, and doesn\'t download again', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  const fake = fakes(releases);
  const result = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
  assert.equal(result.version, '1.7.1');
  assert.equal(result.fellBack, false);
  assert.equal(result.path, path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi'));
  assert.equal(fs.readFileSync(result.path, 'utf8'), 'new dll');
  assert.equal(fs.existsSync(path.join(dirs.fetchedRuntimesDir, 'download')) && fs.readdirSync(path.join(dirs.fetchedRuntimesDir, 'download')).length, 0, 'download leftovers are removed');
  const again = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
  assert.equal(again.version, '1.7.1');
  assert.equal(fake.calls.length, 1, 'nothing downloaded the second time');
});

test('falls back to the earlier release when the newest one can\'t be used, and says why', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  const result = await ensureFramegenRuntime({ ...dirs, ...fakes(releases, { badZip: ['1.7.1'] }), releases, settleMs: 0 });
  assert.equal(result.version, '1.7.0');
  assert.equal(result.fellBack, true);
  assert.match(result.notes[0], /OptiMFG 1\.7\.1: the download doesn't match the official release/);
});

test('when nothing can be used, the message points at the connection and antivirus', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  await assert.rejects(
    ensureFramegenRuntime({ ...dirs, ...fakes(releases, { badZip: ['1.7.1', '1.7.0'] }), releases, settleMs: 0 }),
    /OptiMFG couldn't be set up\..*internet connection.*Protection history/,
  );
  assert.equal(fs.existsSync(path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi')), false);
});

test('a copy beside the other runtimes is used when it matches a pin; any other address is refused', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll')];
  fs.mkdirSync(path.join(dirs.runtimesDir, 'framegen-runtime', '64'), { recursive: true });
  fs.writeFileSync(path.join(dirs.runtimesDir, 'framegen-runtime', '64', 'OptiMFG.asi'), 'new dll');
  const fake = fakes(releases);
  const result = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
  assert.equal(result.path, path.join(dirs.runtimesDir, 'framegen-runtime', '64', 'OptiMFG.asi'));
  assert.equal(fake.calls.length, 0);

  const elsewhere = { ...release('9.9.9', 'x'), zip: { ...release('9.9.9', 'x').zip, url: 'https://example.com/MFGUnlocker.zip' } };
  await assert.rejects(ensureFramegenRuntime({ ...setup(), ...fakes([elsewhere]), releases: [elsewhere], settleMs: 0 }), /unexpected download address/);
});

test('a release removed after it was set up is skipped for a month, then tried again', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  const fake = fakes(releases);
  let clock = 1_000_000;
  const now = () => clock;
  const target = path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi');

  assert.equal((await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0, now })).version, '1.7.1');
  fs.rmSync(target); // antivirus removes it later

  const next = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0, now });
  assert.equal(next.version, '1.7.0', 'not fetched again just to be removed again');
  assert.equal(next.fellBack, true);
  assert.match(next.notes[0], /1\.7\.1 was removed after it was set up earlier/);

  fs.rmSync(target);
  clock += 31 * 24 * 60 * 60 * 1000; // a month later (it may have been allowed by now)
  fs.writeFileSync(path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', 'history.json'), JSON.stringify({ fetched: null, removed: [{ version: '1.7.1', at: 1_000_000 }] }));
  assert.equal((await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0, now })).version, '1.7.1');
});

test('a pinned release that is already here and works stays: nothing is fetched and nothing is called out of date', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  const fake = fakes(releases);
  const target = path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'old dll');
  const result = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
  assert.deepEqual([result.version, result.fellBack], ['1.7.0', false]);
  assert.equal(fake.calls.length, 0);
  assert.equal(await expectedFramegen({ ...dirs, releases }), releases[1].dll.sha256);
});

test('one antivirus takes as it is saved isn\'t fetched again: the other version is used, and stays', async () => {
  const dirs = setup();
  const releases = [release('1.7.1', 'new dll'), release('1.7.0', 'old dll')];
  const fake = fakes(releases);
  const target = path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', '64', 'OptiMFG.asi');
  const write = fs.promises.writeFile;
  fs.promises.writeFile = async (file, data, ...rest) => { if (String(file) === target && String(data) === 'new dll') return undefined; return write(file, data, ...rest); };
  try {
    const first = await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
    assert.equal(first.version, '1.7.0');
  } finally { fs.promises.writeFile = write; }
  const count = fake.calls.length;
  fs.rmSync(target);
  const history = JSON.parse(fs.readFileSync(path.join(dirs.fetchedRuntimesDir, 'framegen-runtime', 'history.json'), 'utf8'));
  assert.ok(history.removed.some((item) => item.version === '1.7.1'));
  fs.writeFileSync(target, 'old dll');
  await ensureFramegenRuntime({ ...dirs, ...fake, releases, settleMs: 0 });
  assert.equal(fake.calls.length, count);
});
