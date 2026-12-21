'use strict';

// The self-update end to end, with the real clean-up helper: a Setup-installed copy
// is updated from an update zip, and a file that can't be replaced undoes it all.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { stageAppUpdate, applyAppUpdate, compareVersions, checkForAppUpdate, listEarlierVersions, unpackAppUpdate } = require('../src/index.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const helper = path.join(cleanup, 'native-build', 'setup-starter', 'Release', 'OptiShade Cleanup.exe');
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const skip = !(fs.existsSync(helper) && fs.existsSync(tar) && fs.existsSync(whoami)) && 'helper not built on this PC';

function dir(name) {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'app-update'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'app-update', `${name}-`));
}

// A folder of files with Setup's file list, as a release would ship it.
function release(root, version, files) {
  fs.mkdirSync(root, { recursive: true });
  const list = [];
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    fs.writeFileSync(file, bytes);
    list.push({ path: rel, size: bytes.length, sha256: hash(bytes) });
  }
  fs.writeFileSync(path.join(root, 'install-manifest.json'), JSON.stringify({ version, files: list }));
  return list;
}

function install(version, files) {
  const installDir = path.join(dir('install'), 'OptiShade 1.0');
  const list = release(installDir, version, files);
  fs.rmSync(path.join(installDir, 'install-manifest.json'));
  fs.writeFileSync(path.join(installDir, 'app-install.json'), JSON.stringify({ version, files: list, shortcuts: ['start-menu.lnk'] }));
  return installDir;
}

function zipOf(version, files) {
  const work = dir('release');
  release(path.join(work, 'OptiShade'), version, files);
  const zip = path.join(work, `OptiShade-update-${version}.zip`);
  const made = spawnSync(tar, ['-a', '-c', '-f', zip, '-C', work, 'OptiShade'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return zip;
}

function exitedPid() {
  const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  return Number(child.stdout);
}

async function waitFor(check, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

test('versions compare by number', () => {
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
  assert.equal(compareVersions('1.0.0', '1.0'), 0);
  assert.ok(compareVersions('0.9.9', '1.0.0') < 0);
});

test('no update source set: nothing is asked', async () => {
  assert.deepEqual(await checkForAppUpdate({ currentVersion: '1.0.0', source: { repository: null }, fetchImpl: () => { throw new Error('asked'); } }), { configured: false });
});

test("the update source is OptiShade's public repository, and its asset name isn't one the old live app takes", () => {
  const { UPDATE_SOURCE } = require('../src/index.cjs');
  assert.equal(UPDATE_SOURCE.repository, 'https://github.com/GamingWithGravy/OptiShade');
  assert.ok(new RegExp(UPDATE_SOURCE.updateAsset).test('OptiShade-update-1.0.100.zip'));
  for (const old of ['Optishade 1.0.100 stable.exe', 'Optishade.1.0.100.stable.exe', 'OptiShade_Version_1.0.100.exe']) assert.ok(!new RegExp(UPDATE_SOURCE.updateAsset).test(old));
});

test("GitHub's answers: a newer release with a checksum is offered; none yet, a pre-release or no checksum offer nothing", async () => {
  const source = { repository: 'https://github.com/GamingWithGravy/OptiShade', updateAsset: require('../src/source.json').updateAsset };
  const asked = [];
  const answer = (status, body) => async (url) => { asked.push(url); return { ok: status === 200, status, json: async () => body }; };
  const sha = 'b'.repeat(64);
  const asset = { name: 'OptiShade-update-1.0.101.zip', size: 1234, digest: `sha256:${sha}`, browser_download_url: 'https://github.com/GamingWithGravy/OptiShade/releases/download/v1.0.101/OptiShade-update-1.0.101.zip' };
  const found = await checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(200, { tag_name: 'v1.0.101', body: 'notes', assets: [asset], published_at: '2026-12-03T00:00:00Z' }) });
  assert.equal(asked[0], 'https://api.github.com/repos/GamingWithGravy/OptiShade/releases/latest');
  assert.deepEqual([found.newer, found.latest.version, found.latest.sha256, found.latest.size], [true, '1.0.101', sha, 1234]);
  assert.equal((await checkForAppUpdate({ currentVersion: '1.0.101', source, fetchImpl: answer(200, { tag_name: 'v1.0.101', assets: [asset] }) })).newer, false);
  assert.deepEqual(await checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(404, {}) }), { configured: true, newer: false, latest: null });
  assert.equal((await checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(200, { prerelease: true, assets: [asset] }) })).newer, false);
  assert.equal((await checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(200, { assets: [{ ...asset, digest: null }] }) })).newer, false);
  // The old live app's installers on the same repository aren't updates.
  assert.equal((await checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(200, { tag_name: 'v9.0.0', assets: [{ ...asset, name: 'Optishade 9.0.0 stable.exe' }] }) })).latest, null);
  await assert.rejects(checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: async () => { throw new TypeError('fetch failed'); } }), /couldn.t be reached/);
  await assert.rejects(checkForAppUpdate({ currentVersion: '1.0.100', source, fetchImpl: answer(403, {}) }), /GitHub answered 403/);
});

test('an update replaces changed files, removes old ones and keeps the shortcuts', { skip, timeout: 120_000 }, async () => {
  const exe = fs.readFileSync(whoami);
  const installDir = install('1.0.0', { 'OptiShade.exe': exe, 'resources/app/a.js': 'old a', 'resources/app/same.js': 'same', 'resources/old/gone.js': 'gone' });
  const zip = zipOf('1.0.1', { 'OptiShade.exe': exe, 'resources/app/a.js': 'new a', 'resources/app/same.js': 'same', 'resources/app/added.js': 'added' });
  const workDir = dir('work');
  const staged = await stageAppUpdate({ zipPath: zip, workDir, installDir, currentVersion: '1.0.0', pid: exitedPid() });
  assert.equal(staged.version, '1.0.1');
  assert.equal(staged.changed, 2);
  assert.equal(staged.removed, 1);
  await applyAppUpdate({ planFile: staged.planFile, helperPath: helper, tempDir: dir('temp') });
  assert.ok(await waitFor(() => !fs.existsSync(staged.planFile)), 'the helper finished');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'app', 'a.js'), 'utf8'), 'new a');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'app', 'added.js'), 'utf8'), 'added');
  assert.equal(fs.existsSync(path.join(installDir, 'resources', 'old')), false);
  assert.equal(fs.readdirSync(path.join(installDir, 'resources', 'app')).some((name) => name.endsWith('.optishade-old')), false);
  const receipt = JSON.parse(fs.readFileSync(path.join(installDir, 'app-install.json'), 'utf8'));
  assert.equal(receipt.version, '1.0.1');
  assert.deepEqual(receipt.shortcuts, ['start-menu.lnk']);
});

test('a file that can\'t be put in place undoes the whole update', { skip, timeout: 120_000 }, async () => {
  const exe = fs.readFileSync(whoami);
  const installDir = install('1.0.0', { 'OptiShade.exe': exe, 'resources/app/a.js': 'old a', 'resources/app/b.js': 'old b' });
  const zip = zipOf('1.0.1', { 'OptiShade.exe': exe, 'resources/app/a.js': 'new a', 'resources/app/b.js': 'new b' });
  const staged = await stageAppUpdate({ zipPath: zip, workDir: dir('work'), installDir, currentVersion: '1.0.0', pid: exitedPid() });
  // The staged b.js disappears before the helper runs (as if antivirus took it): a.js is
  // already in place by then and must be put back.
  const plan = fs.readFileSync(staged.planFile, 'utf8');
  const stagedB = plan.split(/\r?\n/).find((line) => line.startsWith('C ') && line.includes('b.js')).slice(2).split('\t')[0];
  fs.rmSync(stagedB);
  await applyAppUpdate({ planFile: staged.planFile, helperPath: helper, tempDir: dir('temp') });
  assert.ok(await waitFor(() => !fs.existsSync(staged.planFile)), 'the helper finished');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'app', 'a.js'), 'utf8'), 'old a', 'the file already replaced was put back');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'app', 'b.js'), 'utf8'), 'old b');
  assert.equal(fs.readdirSync(path.join(installDir, 'resources', 'app')).some((name) => name.endsWith('.optishade-old')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app-install.json'), 'utf8')).version, '1.0.0');
  assert.ok(fs.existsSync(staged.planFile.replace(/\.txt$/, '.log')), 'the helper says why');
});

test('Setup installing the newest release: its update unpacks into a folder of its own, with its file list', { skip }, async () => {
  const zip = zipOf('1.0.7', { 'OptiShade.exe': 'new', 'resources/app.asar': 'files' });
  const root = await unpackAppUpdate({ zipPath: zip, into: path.join(dir('setup-newest'), 'files') });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'install-manifest.json'), 'utf8'));
  assert.equal(manifest.version, '1.0.7');
  assert.equal(fs.readFileSync(path.join(root, 'resources', 'app.asar'), 'utf8'), 'files');
  await assert.rejects(unpackAppUpdate({ zipPath: path.join(dir('setup-newest'), 'missing.zip'), into: path.join(dir('setup-newest'), 'files') }));
});

test('an older or damaged update is refused before anything changes', { skip }, async () => {
  const installDir = install('1.0.2', { 'OptiShade.exe': fs.readFileSync(whoami) });
  await assert.rejects(stageAppUpdate({ zipPath: zipOf('1.0.1', { 'OptiShade.exe': 'x' }), workDir: dir('work'), installDir, currentVersion: '1.0.2', pid: process.pid }), /older than/);
  const work = dir('release');
  release(path.join(work, 'OptiShade'), '1.0.3', { 'OptiShade.exe': 'x' });
  fs.writeFileSync(path.join(work, 'OptiShade', 'OptiShade.exe'), 'changed');
  const zip = path.join(work, 'bad.zip');
  spawnSync(tar, ['-a', '-c', '-f', zip, '-C', work, 'OptiShade']);
  await assert.rejects(stageAppUpdate({ zipPath: zip, workDir: dir('work'), installDir, currentVersion: '1.0.2', pid: process.pid }), /damaged/);
});

// A German or other user name in every path (their AppData and Temp), with spaces: unpacked, checked and put in place.
test('an update where every folder has letters outside English and spaces in its name', { skip, timeout: 120_000 }, async () => {
  const exe = fs.readFileSync(whoami);
  const user = dir('Jürgen Müller ß é 中文');
  const installDir = path.join(user, 'AppData', 'Local', 'Programs', 'OptiShade 1.0');
  const list = release(installDir, '1.0.0', { 'OptiShade.exe': exe, 'resources/app/a.js': 'old a', 'resources/Größe/b.js': 'old b' });
  fs.rmSync(path.join(installDir, 'install-manifest.json'));
  fs.writeFileSync(path.join(installDir, 'app-install.json'), JSON.stringify({ version: '1.0.0', files: list, shortcuts: [] }));
  const zip = zipOf('1.0.1', { 'OptiShade.exe': exe, 'resources/app/a.js': 'new a', 'resources/Größe/b.js': 'new b' });
  const moved = path.join(user, 'Downloads', 'OptiShade-update-1.0.1.zip');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.copyFileSync(zip, moved);
  const staged = await stageAppUpdate({ zipPath: moved, workDir: path.join(user, 'AppData', 'Local', 'Temp', 'Aktualisierung'), installDir, currentVersion: '1.0.0', pid: exitedPid() });
  assert.equal(staged.changed, 2);
  await applyAppUpdate({ planFile: staged.planFile, helperPath: helper, tempDir: path.join(user, 'AppData', 'Local', 'Temp') });
  assert.ok(await waitFor(() => !fs.existsSync(staged.planFile)), 'the helper finished');
  assert.equal(fs.readFileSync(path.join(installDir, 'resources', 'Größe', 'b.js'), 'utf8'), 'new b');
  assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'app-install.json'), 'utf8')).version, '1.0.1');
});

test('a release with only Setup: the update is the zip at the end of Setup, taken out only when it checks', async () => {
  const { zipFromSetup } = require('../src/index.cjs');
  const crypto = require('node:crypto');
  const fsSync = require('node:fs');
  const os = require('node:os');
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'optishade-setup-'));
  // A real Windows program stands in for Setup's own.
  const stub = fsSync.readFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'));
  const zip = Buffer.from('PK\u0003\u0004 the update itself '.repeat(5000));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(zip.length));
  const header = Buffer.concat([Buffer.from('OPTISHD1', 'latin1'), size, crypto.createHash('sha256').update(zip).digest()]);
  const setup = path.join(dir, 'OptiShade-Setup-9.9.9.exe');
  fsSync.writeFileSync(setup, Buffer.concat([stub, header, zip]));
  const out = await zipFromSetup(setup, path.join(dir, 'update.zip'));
  assert.ok(fsSync.readFileSync(out).equals(zip));
  // A changed byte, or a Setup cut short: nothing comes out.
  const bad = Buffer.concat([stub, header, zip]);
  bad[bad.length - 10] ^= 1;
  fsSync.writeFileSync(setup, bad);
  await assert.rejects(zipFromSetup(setup, path.join(dir, 'bad.zip')), /damaged/);
  assert.equal(fsSync.existsSync(path.join(dir, 'bad.zip')), false);
  fsSync.writeFileSync(setup, Buffer.concat([stub, header, zip.subarray(0, 100)]));
  await assert.rejects(zipFromSetup(setup, path.join(dir, 'short.zip')), /incomplete/);
  fsSync.writeFileSync(setup, stub);
  await assert.rejects(zipFromSetup(setup, path.join(dir, 'none.zip')), /no update/);
});

test('the update check takes a release whose only file is Setup', async () => {
  const release = { tag_name: 'v9.9.9', body: 'notes', assets: [{ name: 'OptiShade-Setup-9.9.9.exe', size: 1000, digest: `sha256:${'a'.repeat(64)}`, browser_download_url: 'https://github.com/GamingWithGravy/OptiShade/releases/download/v9.9.9/OptiShade-Setup-9.9.9.exe' }] };
  const found = await checkForAppUpdate({ currentVersion: '1.0.145', fetchImpl: async () => ({ ok: true, status: 200, json: async () => release }) });
  assert.equal(found.newer, true);
  assert.equal(found.latest.version, '9.9.9');
  assert.match(found.latest.url, /OptiShade-Setup-9\.9\.9\.exe$/);
});

test('earlier versions: only checked releases older than this one, newest first; the old app\'s releases never', async () => {
  const source = { repository: 'https://github.com/GamingWithGravy/OptiShade', updateAsset: require('../src/source.json').updateAsset };
  const sha = 'c'.repeat(64);
  const setup = (version, extra = {}) => ({ tag_name: `v${version}`, published_at: '2026-12-01T00:00:00Z', assets: [{ name: `OptiShade-Setup-${version}.exe`, size: 10, digest: `sha256:${sha}`, browser_download_url: `https://github.com/GamingWithGravy/OptiShade/releases/download/v${version}/OptiShade-Setup-${version}.exe` }], ...extra });
  const releases = [setup('1.0.150'), setup('1.0.148'), setup('1.0.149'), setup('1.0.122'), setup('1.0.130', { prerelease: true }),
    { tag_name: 'legacy-0.x', assets: [{ name: '01-OptiShade-0.20.3.exe', size: 1, digest: `sha256:${sha}` }] },
    { tag_name: 'v1.0.120', assets: [{ name: 'OptiShade-Setup-1.0.120.exe', size: 1, digest: null }] }];
  let asked = null;
  const { versions } = await listEarlierVersions({ currentVersion: '1.0.149', source, fetchImpl: async (url) => { asked = url; return { ok: true, status: 200, json: async () => releases }; } });
  assert.match(asked, /\/releases\?per_page=50$/);
  assert.deepEqual(versions.map((item) => item.version), ['1.0.148', '1.0.122']);
  assert.equal(versions[0].sha256, sha);
});

test('going back: an older version is staged only when asked for', { skip }, async () => {
  const installDir = install('1.0.2', { 'OptiShade.exe': fs.readFileSync(whoami) });
  const staged = await stageAppUpdate({ zipPath: zipOf('1.0.1', { 'OptiShade.exe': 'older' }), workDir: dir('work'), installDir, currentVersion: '1.0.2', pid: exitedPid(), allowOlder: true });
  assert.equal(staged.version, '1.0.1');
  assert.ok(staged.changed >= 1);
});
