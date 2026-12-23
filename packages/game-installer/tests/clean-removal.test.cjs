'use strict';

// Everything a part writes goes with it: run files, half-copied files, empty folders and the tablet apps in the
// Community folder. Names are the ones real games had after an uninstall.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const leftovers = require('../src/run-leftovers.cjs');
const atmosphere = require('../src/atmosphere.cjs');
const tone = require('../src/tone-mapper.cjs');
const { createInstaller } = require('../src/transaction.cjs');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-clean-${name}-`));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const put = (dir, rel, text = 'x') => { const file = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const tree = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => { const full = path.join(dir, entry.name); const rel = path.relative(base, full).replace(/\\/g, '/'); return entry.isDirectory() ? [`${rel}/`, ...tree(full, base)] : [rel]; }).sort();

const GLASS_LOGS = ['OptiShade/glass-cockpit-dlss-fix.log', 'OptiShade/glass-cockpit-dlss-fix.old.log', 'OptiShade/glass-cockpit-dlss-fix-14816.log'];

test('run files: the crash recorder, benchmark, measurements and a cut-off install\'s half-copied files go; the player\'s stay', async () => {
  const dir = temp('run');
  for (const name of ['GPU crash.log', 'OptiShadeBenchmark.json', 'OptiShadeMeasurements.txt', 'Plugins/OptiMFG.asi.__optishade-tx-mxf784yk-78f1be94.tmp']) put(dir, `OptiShade/${name}`);
  put(dir, 'dxgi.dll.__optishade-tx-mxf784yk-78f1be94.tmp');
  for (const name of ['OptiShade/Looks/Mine.ini', 'OptiShade/Snapshots/a.png', 'OptiShade/notes.tmp', 'game.tmp']) put(dir, name);
  const { removed } = await leftovers.removeLeftovers({ exeDir: dir, parts: { core: true } });
  assert.equal(removed.length, 5);
  await leftovers.removeEmptyFolders(dir);
  assert.deepEqual(tree(dir), ['OptiShade/', 'OptiShade/Looks/', 'OptiShade/Looks/Mine.ini', 'OptiShade/Snapshots/', 'OptiShade/Snapshots/a.png', 'OptiShade/notes.tmp', 'game.tmp']);
});

test('the glass cockpit add-on\'s logs go only where OptiShade installed it', async () => {
  const dir = temp('glass');
  for (const name of [...GLASS_LOGS, 'OptiShade/glass-cockpit-dlss-fix.ini']) put(dir, name);
  assert.deepEqual(await leftovers.findLeftovers({ exeDir: dir, parts: { core: true } }), [], 'not OptiShade\'s');
  assert.deepEqual((await leftovers.findLeftovers({ exeDir: dir, parts: { glass: true }, keepSettings: true })).sort(), [...GLASS_LOGS].sort());
  assert.equal((await leftovers.findLeftovers({ exeDir: dir, parts: { glass: true } })).length, 4);
  put(dir, 'OptiShade/glass-cockpit-dlss-fix.addon64');
  assert.deepEqual(await leftovers.findLeftovers({ exeDir: dir, parts: { glass: true } }), [], 'the player put their own there since');
});

test('a part taken out keeps its settings, and removing OptiShade later clears them', async () => {
  const dir = temp('parts');
  const source = temp('source');
  const installer = createInstaller({ dataDir: temp('data') });
  const loader = put(source, 'dxgi.dll', 'loader');
  const addon = put(source, 'glass.addon64', 'glass');
  const plan = { loader: { file: 'dxgi.dll' }, mode: 'full', apiName: 'DirectX 12', bitness: 64 };
  const file = (rel, from, role) => ({ path: rel, kind: 'runtime', role, source: from, sha256: sha(fs.readFileSync(from)), size: fs.statSync(from).size });
  const base = file('dxgi.dll', loader, 'loader');
  const request = (files) => ({ gameKey: 'game', gameName: 'Game', exeDir: dir, files, plan });
  put(dir, 'game.exe');
  const first = await installer.install(request([base, file('OptiShade/glass-cockpit-dlss-fix.addon64', addon, 'glass-cockpit-fix')]));
  assert.equal(first.status, 'installed', first.error);
  for (const name of [...GLASS_LOGS, 'OptiShade/glass-cockpit-dlss-fix.ini']) put(dir, name);
  assert.equal((await installer.install(request([base]))).status, 'installed');
  assert.deepEqual(tree(dir).filter((name) => /glass/.test(name)), ['OptiShade/glass-cockpit-dlss-fix.ini']);
  assert.equal((await installer.uninstall({ gameKey: 'game' })).status, 'uninstalled');
  assert.deepEqual(tree(dir), ['game.exe']);
});

test('of a part taken out earlier only its settings are swept: another mod\'s files put there since stay', async () => {
  const dir = temp('since');
  for (const name of ['RTXMFG-game-0011AABB.log', 'OptiShade/dlss5-feed.log', 'OptiShade/dlss5-feed.cfg', 'OptiShade/Plugins/dlssg_sm86/logs/a.log', ...GLASS_LOGS, 'OptiShade/glass-cockpit-dlss-fix.ini']) put(dir, name);
  const had = { core: true, optimfg: true, compat: true, feed: true, glass: true };
  assert.deepEqual((await leftovers.findLeftovers({ exeDir: dir, parts: { core: true }, had })).sort(), ['OptiShade/dlss5-feed.cfg', 'OptiShade/glass-cockpit-dlss-fix.ini']);
  assert.deepEqual(await leftovers.findLeftovers({ exeDir: dir, parts: { core: true }, had, keepSettings: true }), []);
});

test('the AtmosphereMod tablet app leaves no empty package folder in Community', async () => {
  const community = temp('community');
  const folder = path.join(community, 'atmospheremod-weather');
  const names = ['manifest.json', path.join('html_ui', 'efb_ui', 'efb_apps', 'Weather', 'app.js')];
  for (const name of names) put(folder, name.replace(/\\/g, '/'), name);
  await atmosphere.removeEfbApp({ folder, files: names.map((name) => ({ path: name, sha256: sha(name) })) });
  assert.deepEqual(tree(community), []);
  // A file the player added keeps its own folders only.
  for (const name of names) put(folder, name.replace(/\\/g, '/'), name);
  put(folder, 'html_ui/mine.txt');
  await atmosphere.removeEfbApp({ folder, files: names.map((name) => ({ path: name, sha256: sha(name) })) });
  assert.deepEqual(tree(community), ['atmospheremod-weather/', 'atmospheremod-weather/html_ui/', 'atmospheremod-weather/html_ui/mine.txt']);
});

test('AtmosphereMod\'s data folder: unchanged settings go with what OptiShade built, changed ones stay', async () => {
  const built = (tunables) => {
    const dir = temp('atmo');
    for (const name of ['shaders/a.cso', 'shader_names.tsv', 'logs/install.log', 'optishade-compiled.json']) put(dir, name);
    for (const name of ['tunables.default.ini', 'presets/Default.ini']) put(dir, name, 'T0=1');
    put(dir, 'tunables.ini', tunables);
    return dir;
  };
  const untouched = built('T0=1');
  await atmosphere.removeAtmosphereBuild(untouched);
  assert.ok(!fs.existsSync(untouched));
  const changed = built('T0=2');
  await atmosphere.removeAtmosphereBuild(changed);
  assert.deepEqual(tree(changed), ['tunables.ini']);
});

test('the tone mapper goes completely after an update too, and takes OptiShade\'s empty folder with it', async () => {
  const release = (version) => {
    const root = temp('tone');
    put(root, 'game/FS24NativeTonemapper.addon64', version);
    put(root, 'game/FS24NativeTonemapper/defaults.ini', `[Defaults]\r\nV=${version}\r\n`);
    put(root, 'game/FS24NativeTonemapper/Tools/PrepareShaders.exe');
    put(root, 'app/manifest.json');
    return { version, gameFolder: path.join(root, 'game'), communityApp: path.join(root, 'app') };
  };
  const run = async () => ({ code: 0, output: 'COMPLETE failures=0' });
  const dir = temp('sim');
  const community = temp('tone-community');
  put(dir, 'FlightSimulator2024.exe');
  await tone.installToneMapper({ release: release('1'), exeDir: dir, community, run });
  await tone.installToneMapper({ release: release('2'), exeDir: dir, community, run });
  assert.match(fs.readFileSync(path.join(dir, 'FS24NativeTonemapper.ini'), 'utf8'), /V=2/, 'unchanged defaults follow the new version');
  await tone.removeToneMapper({ exeDir: dir });
  assert.deepEqual([tree(dir), tree(community)], [['FlightSimulator2024.exe'], []]);
  // The player's own settings are backed up and stay.
  await tone.installToneMapper({ release: release('1'), exeDir: dir, community, run });
  put(dir, 'FS24NativeTonemapper.ini', '[Mine]');
  await tone.installToneMapper({ release: release('2'), exeDir: dir, community, run });
  await tone.removeToneMapper({ exeDir: dir });
  assert.deepEqual(tree(dir), ['FS24NativeTonemapper-backup/', 'FS24NativeTonemapper-backup/FS24NativeTonemapper.ini', 'FS24NativeTonemapper.ini', 'FlightSimulator2024.exe']);
});
