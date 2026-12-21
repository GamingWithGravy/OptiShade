'use strict';

// GlassFix and AtmosphereMod: update checks, AtmosphereMod's own installer steps,
// and the files they put in a game.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const updates = require('../src/addon-updates.cjs');
const atmosphere = require('../src/atmosphere.cjs');

const tempDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-${name}-`));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function github(releases) {
  return async (url) => {
    const repo = Object.keys(releases).find((name) => url.includes(name));
    if (!repo) return { ok: false, status: 404 };
    return { ok: true, json: async () => releases[repo] };
  };
}

test('update check: a newer release with a GitHub digest is offered first; without a digest it is not', async () => {
  const stateFile = path.join(tempDir('updates'), 'state.json');
  const digest = 'a'.repeat(64);
  const state = await updates.checkAddonUpdates({
    stateFile,
    fetchImpl: github({
      'IFreemz/msfs2024-glass-cockpit-dlss-fix': { tag_name: 'v9.0.0', assets: [{ name: 'glass-cockpit-dlss-fix.addon64', size: 10, digest: `sha256:${digest}`, browser_download_url: 'https://github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix/releases/download/v9.0.0/glass-cockpit-dlss-fix.addon64' }] },
      'tomwhoca/AtmosphereMod': { tag_name: 'v9.0.0', assets: [{ name: 'AtmosphereMod-9.0.0.zip', size: 10, browser_download_url: 'https://github.com/tomwhoca/AtmosphereMod/releases/download/v9.0.0/AtmosphereMod-9.0.0.zip' }] },
    }),
  });
  const glass = state.addons.find((item) => item.id === 'glassFix');
  assert.equal(glass.newer, true);
  assert.equal(glass.latest.addon.sha256, digest);
  assert.equal(state.addons.find((item) => item.id === 'atmosphere').newer, false, 'no digest: not offered');
  const releases = await updates.releasesFor('glassFix', stateFile);
  assert.equal(releases[0].version, '9.0.0');
  assert.equal(releases[1].version, '1.1.1', 'the newest pinned release stays as the fallback');
  assert.equal(await updates.installedVersion('glassFix', digest, { stateFile }), '9.0.0');
  assert.equal(await updates.installedVersion('glassFix', '411cfa6f51f8418860d85c8e9a6a10cfbc30b361d8c3115eb0c896dddfb31547', { stateFile }), '1.1.0');
});

test('update check: a download address outside the author\'s releases is never offered', async () => {
  const stateFile = path.join(tempDir('updates'), 'state.json');
  const state = await updates.checkAddonUpdates({
    stateFile,
    fetchImpl: github({ 'IFreemz/msfs2024-glass-cockpit-dlss-fix': { tag_name: 'v9.0.0', assets: [{ name: 'glass-cockpit-dlss-fix.addon64', size: 10, digest: `sha256:${'b'.repeat(64)}`, browser_download_url: 'https://example.com/glass-cockpit-dlss-fix.addon64' }] } }),
  });
  assert.equal(state.addons.find((item) => item.id === 'glassFix').newer, false);
});

test('AtmosphereMod release: checked against the pin, unpacked, the add-on hash recorded', async () => {
  const dir = tempDir('atmo');
  const zip = Buffer.from('zip-bytes');
  const addon = Buffer.from('addon-bytes');
  const release = { version: '9.9.9', folder: 'AtmosphereMod-9.9.9', zip: { name: 'AtmosphereMod-9.9.9.zip', url: 'https://github.com/tomwhoca/AtmosphereMod/releases/download/v9.9.9/AtmosphereMod-9.9.9.zip', bytes: zip.length, sha256: sha(zip) }, addon: { name: 'AtmosphereMod.addon64', sha256: null } };
  const extract = (zipFile, toDir) => {
    fs.mkdirSync(path.join(toDir, 'AtmosphereMod-9.9.9', 'payload'), { recursive: true });
    fs.writeFileSync(path.join(toDir, 'AtmosphereMod-9.9.9', 'payload', 'AtmosphereMod.addon64'), addon);
  };
  const steps = [];
  await assert.rejects(atmosphere.ensureAtmosphereRelease({ fetchedRuntimesDir: dir, release, extract, fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('other') }) }), /doesn.t match/);
  const result = await atmosphere.ensureAtmosphereRelease({ fetchedRuntimesDir: dir, release, extract, fetchImpl: async () => ({ ok: true, arrayBuffer: async () => zip }), onStep: (id, state) => steps.push(`${id}:${state}`) });
  assert.equal(result.version, '9.9.9');
  assert.deepEqual(steps.filter((item) => item.endsWith(':done')), ['download:done', 'install:done']);
  const verified = JSON.parse(fs.readFileSync(path.join(dir, 'atmosphere-mod', '9.9.9', 'verified.json'), 'utf8'));
  assert.equal(verified.addonSha256, sha(addon));
  // Second time: nothing downloaded.
  const again = await atmosphere.ensureAtmosphereRelease({ fetchedRuntimesDir: dir, release, extract, fetchImpl: async () => { throw new Error('no network needed'); } });
  assert.equal(again.addon, result.addon);
});

test('AtmosphereMod shaders: the author\'s tools run with the release\'s own compiler; settings are kept', async () => {
  const root = tempDir('atmo-release');
  const sim = tempDir('sim');
  const data = tempDir('atmo-data');
  fs.mkdirSync(path.join(root, 'installer'), { recursive: true });
  fs.writeFileSync(path.join(root, 'installer', 'manifest.json'), '{}');
  fs.mkdirSync(path.join(root, 'payload', 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(root, 'payload', 'shaders', 'AAAA.cso'), 'replacement');
  fs.writeFileSync(path.join(root, 'payload', 'tunables.ini'), '; haze\nT1=1\n; new one\nT2=2\n');
  fs.writeFileSync(path.join(data, 'tunables.ini'), 'T1=5\n');
  fs.mkdirSync(path.join(sim, 'Shaders'));
  fs.writeFileSync(path.join(sim, 'Shaders', 'SHADERSPAK.abc.SM6.PC.PAK'), 'pak');
  const calls = [];
  const runImpl = async (command, args, { log, onLine }) => {
    calls.push(args);
    const work = path.join(data, 'work');
    if (args.some((arg) => String(arg).endsWith('extract_pak.py'))) {
      fs.mkdirSync(path.join(work, 'extracted'), { recursive: true });
      fs.writeFileSync(path.join(work, 'extracted', 'index.csv'), 'crc32,entry,path\n1111,Sky,a\n2222,Haze,b\n');
    } else {
      fs.mkdirSync(path.join(work, 'build', 'shaders'), { recursive: true });
      fs.writeFileSync(path.join(work, 'build', 'shaders', '1111.cso'), 'patched');
      onLine('OPTISHADE-FAILED 1');
    }
    log.write('ok\n');
    return 0;
  };
  const result = await atmosphere.compileAtmosphereShaders({ release: { root, version: '9.9.9' }, simDir: sim, dataDir: data, runImpl });
  assert.equal(result.patched, 1);
  assert.equal(result.failed, 1);
  assert.ok(calls[1].includes(path.join(root, 'installer', 'dxc', 'bin', 'x64', 'dxc.exe')), 'the release\'s own compiler');
  assert.ok(!calls.flat().some((arg) => /powershell/i.test(String(arg))));
  assert.deepEqual(fs.readdirSync(path.join(data, 'shaders')).sort(), ['1111.cso', 'AAAA.cso']);
  const tunables = fs.readFileSync(path.join(data, 'tunables.ini'), 'utf8');
  assert.match(tunables, /^T1=5/m, 'the user\'s value stays');
  assert.match(tunables, /^T2=2/m, 'a new setting is added');
  assert.equal(fs.existsSync(path.join(data, 'work')), false, 'the extracted game shaders are not kept');
  assert.match(atmosphere.atmosphereSettings(result), /\[ATMOSPHEREMOD\]\nDataPath=.*\nTunablesPath=.*tunables\.ini\nInjectRootSignature=1\nInjectGraphicsRootSignature=1\nRegisterSpace=50/);
});

test('AtmosphereMod EFB app: copied, and removed later only where unchanged', async () => {
  const root = tempDir('atmo-release');
  const community = tempDir('community');
  const efb = path.join(root, 'payload', 'efb', 'atmospheremod-weather');
  fs.mkdirSync(path.join(efb, 'html_ui'), { recursive: true });
  fs.writeFileSync(path.join(efb, 'manifest.json'), '{}');
  fs.writeFileSync(path.join(efb, 'html_ui', 'app.js'), 'app');
  const record = await atmosphere.setUpEfbApp({ release: { root }, simDir: root, community });
  assert.equal(record.files.length, 2);
  fs.writeFileSync(path.join(community, 'atmospheremod-weather', 'manifest.json'), '{"changed":true}');
  const removed = await atmosphere.removeEfbApp(record);
  assert.deepEqual(removed, { removed: 1, kept: 1 });
  assert.ok(fs.existsSync(path.join(community, 'atmospheremod-weather', 'manifest.json')));
});

test('AtmosphereMod 0.10 shaders: its cloud shader sets go in their own folders, extraction by manifest, developer off', async () => {
  const root = tempDir('atmo-release-010');
  const sim = tempDir('sim-010');
  const data = tempDir('atmo-data-010');
  fs.mkdirSync(path.join(root, 'installer'), { recursive: true });
  fs.writeFileSync(path.join(root, 'installer', 'manifest.json'), '{}');
  // 0.10's extractor takes --manifest.
  fs.writeFileSync(path.join(root, 'installer', 'extract_pak.py'), 'ap.add_argument("--manifest", type=Path)\n');
  fs.mkdirSync(path.join(root, 'payload', 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(root, 'payload', 'shaders', 'glow_lattice.cso'), 'its own');
  fs.writeFileSync(path.join(root, 'payload', 'tunables.ini'), 'T1=1\n');
  fs.mkdirSync(path.join(sim, 'Shaders'));
  fs.writeFileSync(path.join(sim, 'Shaders', 'SHADERSPAK.abc.SM6.PC.PAK'), 'pak');
  const calls = [];
  const runImpl = async (command, args, { log, onLine }) => {
    calls.push(args);
    const work = path.join(data, 'work');
    if (args.some((arg) => String(arg).endsWith('extract_pak.py'))) {
      fs.mkdirSync(path.join(work, 'extracted'), { recursive: true });
      fs.writeFileSync(path.join(work, 'extracted', 'index.csv'), 'crc32,entry,path\n1111,Sky,a\n');
    } else {
      for (const set of ['', 'sides', 'lights', 'full']) fs.mkdirSync(path.join(work, 'build', 'shaders', set), { recursive: true });
      fs.writeFileSync(path.join(work, 'build', 'shaders', '1111.cso'), 'patched');
      for (const set of ['sides', 'lights', 'full']) fs.writeFileSync(path.join(work, 'build', 'shaders', set, '1111.cso'), set);
      onLine('OPTISHADE-FAILED 0');
    }
    log.write('ok\n');
    return 0;
  };
  const result = await atmosphere.compileAtmosphereShaders({ release: { root, version: '0.10.0' }, simDir: sim, dataDir: data, runImpl });
  assert.equal(result.patched, 4);
  assert.ok(calls[0].includes('--manifest'), 'the extractor is given the manifest');
  assert.ok(calls[1].some((arg) => /"developer": False/.test(String(arg))), 'developer mode off when the patcher has it');
  for (const set of ['sides', 'lights', 'full']) assert.equal(fs.readFileSync(path.join(data, 'shaders', set, '1111.cso'), 'utf8'), set);
  assert.ok(fs.existsSync(path.join(data, 'shaders', 'glow_lattice.cso')), 'the release\'s own shaders');
});
