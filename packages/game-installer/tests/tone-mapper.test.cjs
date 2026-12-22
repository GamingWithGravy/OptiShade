'use strict';

// FS24 Native Tonemapper through OptiShade: a made-up release with the official layout (no file of the real add-on is
// in this repository), installed into a made-up game folder, its shaders "prepared" by a stand-in for its tool.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tone = require('../src/tone-mapper.cjs');

const tempDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-${name}-`));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// A release folder as the official zip unpacks, and an extract step that lays it out (no zip tool needed here).
function fakeRelease(version) {
  const zip = Buffer.from(`release ${version}`);
  const release = { version, folder: `FS24_Native_Tonemapper_${version}`, zip: { name: `FS24_Native_Tonemapper_${version}.zip`, url: `https://github.com/SVitalini/FS24-Native-Tonemapper/releases/download/v${version}/FS24_Native_Tonemapper_${version}.zip`, bytes: zip.length, sha256: sha(zip) }, addon: { name: 'FS24NativeTonemapper.addon64', sha256: sha(Buffer.from(`addon ${version}`)) } };
  const extract = (zipFile, toDir) => {
    const root = path.join(toDir, release.folder);
    write(path.join(root, 'Game folder', 'FS24NativeTonemapper.addon64'), `addon ${version}`);
    write(path.join(root, 'Game folder', 'FS24NativeTonemapper', 'defaults.ini'), '[Defaults]\r\nMode=Natural\r\n');
    write(path.join(root, 'Game folder', 'FS24NativeTonemapper', 'Tools', 'PrepareShaders.exe'), 'tool');
    write(path.join(root, 'Game folder', 'FS24NativeTonemapper', 'licenses', 'NOTICES.txt'), 'notices');
    write(path.join(root, 'Game folder', 'Prepare FS24 Native Tonemapper.cmd'), '@echo off');
    write(path.join(root, 'Game folder', 'Uninstall FS24 Native Tonemapper.cmd'), '@echo off');
    write(path.join(root, 'Community folder', 'fs24-native-tonemapper', 'manifest.json'), '{}');
  };
  const fetchImpl = async (url) => ({ ok: url === release.zip.url, status: 200, arrayBuffer: async () => zip });
  return { release, extract, fetchImpl };
}

function fakeGame() {
  const dir = tempDir('fs24');
  write(path.join(dir, 'FlightSimulator2024.exe'), 'exe');
  write(path.join(dir, 'Shaders', 'SHADERSPAK.12345.SM6.PC.PAK'), 'shaders v1');
  return dir;
}

// The real checks look in Windows' System32 for the Visual C++ runtime; the test PC has it, the CI-less sandbox too.
const prepared = [];
const run = async (file, args) => { prepared.push(args); return { code: 0, output: 'COMPLETE shard=0 tone=768 capture=768 local=1 camera=399 unsupported=2 failures=0' }; };

test('FS24 Native Tonemapper: downloaded only from its releases, checked, installed as released, shaders prepared, removed per its list', async () => {
  const fetched = tempDir('fetched');
  const { release, extract, fetchImpl } = fakeRelease('1.1.3');
  const got = await tone.ensureToneMapperRelease({ fetchedRuntimesDir: fetched, fetchImpl, extract, release });
  assert.equal(got.version, '1.1.3');

  // A changed download is refused.
  const bad = fakeRelease('1.1.4');
  bad.release.zip.sha256 = 'f'.repeat(64);
  await assert.rejects(tone.ensureToneMapperRelease({ fetchedRuntimesDir: fetched, fetchImpl: bad.fetchImpl, extract: bad.extract, release: bad.release }), /doesn’t match the official release/);
  // So is an address outside the author's releases.
  const elsewhere = fakeRelease('1.1.5');
  elsewhere.release.zip.url = 'https://example.com/FS24.zip';
  await assert.rejects(tone.ensureToneMapperRelease({ fetchedRuntimesDir: fetched, fetchImpl: elsewhere.fetchImpl, extract: elsewhere.extract, release: elsewhere.release }), /isn’t the FS24 Native Tonemapper’s official one/);

  const game = fakeGame();
  const community = tempDir('community');
  write(path.join(game, 'FS24NativeTonemapper.ini'), '[Mine]\r\nKept=1\r\n');
  write(path.join(game, 'FS24NativeTonemapper', 'Presets', 'Evening.ini'), 'mine');
  write(path.join(game, 'FS24NativeTonemapper-cache', 'old.bin'), 'old');
  await tone.installToneMapper({ release: got, exeDir: game, community, run });

  // As released, nothing of OptiShade's in the add-on's folder; settings and presets kept, a backup where its installer puts one.
  assert.equal(fs.readFileSync(path.join(game, 'FS24NativeTonemapper.addon64'), 'utf8'), 'addon 1.1.3');
  assert.equal(fs.readFileSync(path.join(game, 'FS24NativeTonemapper.ini'), 'utf8'), '[Mine]\r\nKept=1\r\n');
  assert.equal(fs.readFileSync(path.join(game, 'FS24NativeTonemapper-backup', 'FS24NativeTonemapper.ini'), 'utf8'), '[Mine]\r\nKept=1\r\n');
  assert.ok(fs.existsSync(path.join(game, 'FS24NativeTonemapper', 'Presets', 'Evening.ini')));
  assert.ok(!fs.existsSync(path.join(game, 'FS24NativeTonemapper-cache', 'old.bin')), 'the old cache goes');
  assert.match(fs.readFileSync(path.join(game, 'FS24NativeTonemapper', 'install.ini'), 'utf8'), /Version=1\.1\.3\r\nCommunity=/);
  assert.ok(fs.existsSync(path.join(community, 'fs24-native-tonemapper', 'manifest.json')));
  assert.deepEqual(prepared.at(-1), [game, game], 'its tool, given the game folder twice, as its own script does');

  let state = await tone.toneMapperState(game);
  assert.equal(state.byOptiShade, true);
  assert.equal(state.stale, false);
  // A sim update (new shader packages): prepared again before the next start.
  write(path.join(game, 'Shaders', 'SHADERSPAK.12345.SM6.PC.PAK'), 'shaders v2, longer');
  state = await tone.toneMapperState(game);
  assert.equal(state.stale, true);
  await tone.prepareShaders({ exeDir: game, run });
  assert.equal((await tone.toneMapperState(game)).stale, false);
  // A sim update that changes only the sim's program counts too.
  write(path.join(game, 'FlightSimulator2024.exe'), 'sim program v2');
  assert.equal((await tone.toneMapperState(game)).stale, true);
  await tone.prepareShaders({ exeDir: game, run });
  assert.equal((await tone.toneMapperState(game)).stale, false);

  // A failing preparation says why.
  await assert.rejects(tone.prepareShaders({ exeDir: game, run: async () => ({ code: 1, output: 'DXC validator dxil.dll is too old' }) }), /dxil\.dll is too old/);

  // Removed as its own uninstaller does: settings, presets and the backup stay.
  assert.deepEqual(await tone.removeToneMapper({ exeDir: game }), { removed: true });
  assert.ok(!fs.existsSync(path.join(game, 'FS24NativeTonemapper.addon64')));
  assert.ok(!fs.existsSync(path.join(game, 'FS24NativeTonemapper', 'Tools')));
  assert.ok(!fs.existsSync(path.join(game, 'Prepare FS24 Native Tonemapper.cmd')));
  assert.ok(!fs.existsSync(path.join(community, 'fs24-native-tonemapper')));
  assert.ok(fs.existsSync(path.join(game, 'FS24NativeTonemapper.ini')));
  assert.ok(fs.existsSync(path.join(game, 'FS24NativeTonemapper', 'Presets', 'Evening.ini')));
  assert.ok(fs.existsSync(path.join(game, 'FS24NativeTonemapper-backup')));
});

test('FS24 Native Tonemapper: a copy its own installer put there is never removed by OptiShade', async () => {
  const game = fakeGame();
  write(path.join(game, 'FS24NativeTonemapper.addon64'), 'theirs');
  const state = await tone.toneMapperState(game);
  assert.equal(state.present, true);
  assert.equal(state.byOptiShade, false);
  assert.deepEqual(await tone.removeToneMapper({ exeDir: game }), { removed: false, reason: 'not installed by OptiShade' });
  assert.ok(fs.existsSync(path.join(game, 'FS24NativeTonemapper.addon64')));
});

test('FS24 Native Tonemapper: never taken as a single add-on file, and one added before is recognised', async () => {
  const ownAddons = require('../src/own-addons.cjs');
  const dir = tempDir('own');
  const file = path.join(tempDir('picked'), 'FS24NativeTonemapper.addon64');
  write(file, 'x'.repeat(2048));
  const { added, refused } = await ownAddons.addOwnAddons(dir, [file]);
  assert.equal(added.length, 0);
  assert.match(refused[0].reason, /OptiShade installs/);
  write(path.join(dir, 'FS24NativeTonemapper.addon64'), 'kept');
  write(path.join(dir, 'add-ons.json'), JSON.stringify({ 'FS24NativeTonemapper.addon64': { sha256: sha(Buffer.from('kept')), bitness: 64 } }));
  assert.deepEqual(await ownAddons.listOwnAddons(dir), []);
  assert.equal(tone.loneCopy({ files: [{ role: 'own-addon', path: 'OptiShade/FS24NativeTonemapper.addon64' }] }), true);
  assert.equal(tone.loneCopy({ files: [{ role: 'own-addon', path: 'OptiShade/other.addon64' }] }), false);
  assert.equal(tone.loneCopy(null), false);
});

test('FS24 Native Tonemapper: the tablet app goes where its installer put it when the sim names no folder', async () => {
  const game = fakeGame();
  assert.equal(await tone.toneMapperCommunity(game, null), null);
  const community = path.join(tempDir('packages'), 'Community');
  fs.mkdirSync(community);
  write(path.join(game, 'FS24NativeTonemapper', 'install.ini'), `[Installation]\r\nVersion=1.1.0\r\nCommunity=${community}\r\n`);
  assert.equal(await tone.toneMapperCommunity(game, null), community);
  assert.equal(await tone.toneMapperCommunity(game, 'X:\\Community'), 'X:\\Community');
  // Settings of a copy added as a single file come along.
  write(path.join(game, 'OptiShade', 'FS24NativeTonemapper.ini'), '[Mine]\r\n');
  const { release, extract, fetchImpl } = fakeRelease('1.1.3');
  const got = await tone.ensureToneMapperRelease({ fetchedRuntimesDir: tempDir('fetched'), fetchImpl, extract, release });
  await tone.installToneMapper({ release: got, exeDir: game, community, run });
  assert.equal(fs.readFileSync(path.join(game, 'FS24NativeTonemapper.ini'), 'utf8'), '[Mine]\r\n');
  assert.ok(fs.existsSync(path.join(community, 'fs24-native-tonemapper', 'manifest.json')));
});

test('FS24 Native Tonemapper: an add-on its author says conflicts stops the install', async () => {
  const game = fakeGame();
  write(path.join(game, 'msfs2024-camera-fx-off.addon64'), 'camera');
  const problems = await tone.toneMapperBlockers(game);
  assert.ok(problems.some((text) => /msfs2024-camera-fx-off\.addon64/.test(text)));
});

test('FS24 Native Tonemapper: settings made from the defaults go with it unless the player changed them', async () => {
  const fetched = tempDir('fetched');
  const { release, extract, fetchImpl } = fakeRelease('1.1.3');
  const got = await tone.ensureToneMapperRelease({ fetchedRuntimesDir: fetched, fetchImpl, extract, release });
  const untouched = fakeGame();
  await tone.installToneMapper({ release: got, exeDir: untouched, community: tempDir('community'), run });
  assert.ok(fs.existsSync(path.join(untouched, 'FS24NativeTonemapper.ini')), 'made from the defaults');
  await tone.removeToneMapper({ exeDir: untouched });
  assert.ok(!fs.existsSync(path.join(untouched, 'FS24NativeTonemapper.ini')), 'unchanged: removed with it');

  const changed = fakeGame();
  await tone.installToneMapper({ release: got, exeDir: changed, community: tempDir('community'), run });
  fs.appendFileSync(path.join(changed, 'FS24NativeTonemapper.ini'), 'curve=25\r\n');
  await tone.removeToneMapper({ exeDir: changed });
  assert.ok(fs.existsSync(path.join(changed, 'FS24NativeTonemapper.ini')), 'changed by the player: kept');
});
