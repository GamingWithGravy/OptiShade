'use strict';

// Every part of OptiShade in a game can be added and removed on its own, in any order, and what
// a game can't do right now (a download that failed, a drive that's away, another mod) doesn't
// stop the rest.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildFileSet, createInstaller } = require('../src/index.cjs');
const NVIDIA = require('../../../components/nvidia-runtime/component.json');
const { integration: OPTIMFG } = require('../../../components/framegen-runtime/component.json');

const temp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-${label}-`));
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
function put(dir, relative, content = relative) {
  const file = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}
const list = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(dir, path.join(entry.parentPath || entry.path, entry.name)).split(path.sep).join('/')).sort();

// Pinned downloads get stand-in bytes: their recorded hash is of the stand-in.
function world() {
  const runtimesDir = temp('runtimes');
  put(runtimesDir, 'upscaling-runtime/64/OptiShadeFusion.dll');
  put(runtimesDir, 'effects-runtime/64/OptiShadeEffects64.dll');
  put(runtimesDir, 'framegen-runtime/64/OptiMFG.asi');
  put(runtimesDir, 'ingame-ui/64/OptiShade.addon64');
  put(runtimesDir, 'ingame-ui/64/OptiShadeMenu.dll');
  put(runtimesDir, 'nr-feeder/OptiShadeNeuralFeed.addon64');
  put(runtimesDir, 'nr-feeder/DLSS5_Feed.fx');
  const downloads = temp('downloads');
  const glass = put(downloads, 'glass.addon64');
  const atmosphere = put(downloads, 'atmo.addon64');
  const xess = put(downloads, 'libxess.dll');
  const model = put(downloads, 'model.dll');
  const exeDir = temp('game');
  put(exeDir, 'Game.exe', 'game');
  const dataDir = temp('data');
  const installer = createInstaller({ settleMs: 0, dataDir });
  return { runtimesDir, downloads, glass, atmosphere, xess, model, exeDir, dataDir, installer };
}

const PLAN = {
  status: 'ready', mode: 'full', apiName: 'DirectX 12', bitness: 64, loader: { file: 'dxgi.dll', automatic: true },
  components: {
    imageEffects: { state: 'available' }, optimfg: { state: 'available', detail: 'route:dlss-mfg' }, glassFix: { state: 'available' },
    atmosphere: { state: 'available' }, neuralFeed: { state: 'available' }, neural: { state: 'available' },
  },
};

// Parts and the files each brings.
const PARTS = {
  optimfg: ['OptiShade/Plugins/OptiMFG.asi', OPTIMFG.controlFile, OPTIMFG.menuFile],
  upscalers: ['OptiShade/Upscalers/libxess.dll'],
  dlss5: ['nvngx_dlssnr.dll'],
  imageEffects: ['OptiShade/OptiShadeEffects64.dll', 'OptiShade/OptiShadeEffects.ini', 'OptiShade/OptiShade.addon64', 'OptiShade/Looks/MyLook.ini'],
  glassFix: ['OptiShade/glass-cockpit-dlss-fix.addon64'],
  atmosphere: ['OptiShade/AtmosphereMod.addon64'],
  neuralFeed: ['OptiShade/OptiShadeNeuralFeed.addon64', 'OptiShade/Shaders/OptiShade/DLSS5_Feed.fx'],
};
// Add-ons that run inside Image Effects can't be there without it.
const NEEDS_EFFECTS = ['glassFix', 'atmosphere', 'neuralFeed'];
const CORE = ['dxgi.dll', 'OptiShade/Fusion.ini', 'OptiShade/OptiShadeMenu.dll', 'OptiShade/OptiShade.ini', 'OptiShade/OptiShadePrefs.ini'];

function expected(on) {
  const parts = Object.keys(PARTS).filter((part) => on.has(part) && !(NEEDS_EFFECTS.includes(part) && !on.has('imageEffects')));
  return ['Game.exe', ...CORE, ...parts.flatMap((part) => PARTS[part])].sort();
}

function fileSet(w, on) {
  return buildFileSet(PLAN, {
    runtimesDir: w.runtimesDir, effectsLibraryDir: path.join(w.dataDir, 'lib'), cockpitAddonPath: w.glass,
    atmosphere: { addonPath: w.atmosphere, dataDir: w.downloads, tunables: path.join(w.downloads, 't.ini') },
    dlss5Path: w.model,
    upscalerFiles: on.has('upscalers') ? [{ name: 'libxess.dll', path: w.xess, bytes: fs.statSync(w.xess).size, sha256: sha(fs.readFileSync(w.xess)) }] : null,
    components: { optimfg: on.has('optimfg'), dlss5: on.has('dlss5'), imageEffects: on.has('imageEffects'), glassFix: on.has('glassFix'), atmosphere: on.has('atmosphere'), neuralFeed: on.has('neuralFeed') && on.has('dlss5') },
  });
}

async function apply(w, on, extra = {}) {
  const files = fileSet(w, on);
  const result = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN, ...extra });
  assert.equal(result.status, 'installed', result.error);
  return result;
}

// The neural feed goes with the model.
const real = (on) => { const set = new Set(on); if (!set.has('dlss5')) set.delete('neuralFeed'); return set; };

test('removing any one part leaves every other part exactly as it was', async () => {
  for (const gone of Object.keys(PARTS)) {
    const w = world();
    const all = new Set(Object.keys(PARTS));
    await apply(w, all);
    assert.deepEqual(list(w.exeDir), expected(all));
    const before = new Map(list(w.exeDir).map((name) => [name, sha(fs.readFileSync(path.join(w.exeDir, name)))]));
    const less = real([...all].filter((part) => part !== gone));
    await apply(w, less);
    assert.deepEqual(list(w.exeDir), expected(less), `without ${gone}`);
    for (const name of list(w.exeDir)) {
      // Fusion Engine's and the effects runtime's settings say which parts there are; everything else is untouched.
      if (/Fusion\.ini|OptiShadeEffects\.ini/.test(name)) continue;
      assert.equal(sha(fs.readFileSync(path.join(w.exeDir, name))), before.get(name), `${name} without ${gone}`);
    }
    const state = await w.installer.verify('g');
    assert.ok(state.healthy);
    // And back again.
    await apply(w, all);
    assert.deepEqual(list(w.exeDir), expected(all), `${gone} added again`);
  }
});

test('every combination of parts installs, checks clean and uninstalls to a clean game', async () => {
  const names = Object.keys(PARTS);
  const w = world();
  for (let bits = 0; bits < 2 ** names.length; bits += 1) {
    const on = real(names.filter((_name, index) => bits & (1 << index)));
    await apply(w, on);
    assert.deepEqual(list(w.exeDir), expected(on), [...on].join(' '));
  }
  assert.ok((await w.installer.verify('g')).healthy);
  const result = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(result.status, 'uninstalled');
  assert.deepEqual(list(w.exeDir), ['Game.exe']);
  assert.deepEqual(fs.readdirSync(w.exeDir), ['Game.exe'], 'no folders left behind either');
});

test('uninstall clears the logs the parts wrote, and keeps looks and snapshots', async () => {
  const w = world();
  await apply(w, new Set(Object.keys(PARTS)));
  for (const name of ['OptiShade/Fusion.log', 'OptiShade/OptiShadeEffects.log', 'OptiShade/OptiShadeMenu.log', 'OptiShade/dlss5-feed.log', 'OptiShade/dlss5-feed-crash.dmp', 'OptiShade/dlss5-feed.cfg', 'RTXMFG-game-0011AABB.log', 'RTXMFG-game-0011AABB.previous.log', 'RTXMFG-game-0011AABB.crash.dmp', OPTIMFG.statusFile]) put(w.exeDir, name);
  put(w.exeDir, 'OptiShade/Looks/Mine.ini', 'Techniques=');
  put(w.exeDir, 'OptiShade/Snapshots/a.png');
  put(w.exeDir, 'RTXMFG-notes.txt', 'the player\'s');
  put(w.exeDir, 'game.log', 'the game\'s');
  assert.equal((await w.installer.uninstall({ gameKey: 'g' })).status, 'uninstalled');
  assert.deepEqual(list(w.exeDir), ['Game.exe', 'OptiShade/Looks/Mine.ini', 'OptiShade/Snapshots/a.png', 'RTXMFG-notes.txt', 'game.log']);
});

test('taking out OptiMFG takes its logs with it; a game that never had it keeps files with those names', async () => {
  const w = world();
  await apply(w, new Set(['optimfg', 'imageEffects']));
  put(w.exeDir, 'RTXMFG-game-00.log');
  await apply(w, new Set(['imageEffects']));
  assert.ok(!fs.existsSync(path.join(w.exeDir, 'RTXMFG-game-00.log')));
  const other = world();
  put(other.exeDir, 'RTXMFG-game-00.log');
  await apply(other, new Set(['imageEffects']));
  await other.installer.uninstall({ gameKey: 'g' });
  assert.ok(fs.existsSync(path.join(other.exeDir, 'RTXMFG-game-00.log')));
});

test('the player\'s own neural model comes back when only that part is removed', async () => {
  const w = world();
  put(w.exeDir, 'nvngx_dlssnr.dll', 'mine');
  await apply(w, new Set(['dlss5', 'imageEffects']));
  assert.notEqual(fs.readFileSync(path.join(w.exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'mine');
  await apply(w, new Set(['imageEffects']));
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'mine');
  await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'mine');
});

test('a part whose download failed stays as it is in the game while the rest is updated', async () => {
  const w = world();
  await apply(w, new Set(['upscalers', 'imageEffects']));
  fs.writeFileSync(path.join(w.runtimesDir, 'upscaling-runtime', '64', 'OptiShadeFusion.dll'), 'newer');
  fs.rmSync(w.xess);
  const before = await w.installer.readReceipt('g');
  const files = [...fileSet(w, new Set(['imageEffects'])), ...before.files.filter((file) => file.role === 'upscaler-library').map((file) => ({ ...file, carried: true }))];
  const result = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN });
  assert.equal(result.status, 'installed', result.error);
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'dxgi.dll'), 'utf8'), 'newer');
  assert.ok(fs.existsSync(path.join(w.exeDir, 'OptiShade', 'Upscalers', 'libxess.dll')));
  assert.ok(result.receipt.files.some((file) => file.role === 'upscaler-library'));
});

test('another mod\'s loader the user agreed to set aside is put back on uninstall, never over something new', async () => {
  const w = world();
  put(w.exeDir, 'dxgi.dll', 'their mod');
  const files = fileSet(w, new Set(['imageEffects']));
  const refused = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN });
  assert.equal(refused.status, 'blocked', 'never without being agreed to');
  const request = { gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN, setAside: ['dxgi.dll'] };
  for (const failAfterStep of [1, 2, 3]) {
    assert.equal((await w.installer.install({ ...request, failAfterStep })).status, 'rolled-back');
    assert.equal(fs.readFileSync(path.join(w.exeDir, 'dxgi.dll'), 'utf8'), 'their mod');
  }
  const done = await w.installer.install(request);
  assert.equal(done.status, 'installed', done.error);
  await apply(w, new Set(['imageEffects', 'optimfg']));
  const removed = await w.installer.uninstall({ gameKey: 'g' });
  assert.deepEqual(removed.restored, ['dxgi.dll']);
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'dxgi.dll'), 'utf8'), 'their mod');
});

test('removing OptiShade never puts an OptiShade file back, and takes away its loader even if another OptiShade changed it', async () => {
  const w = world();
  put(w.exeDir, 'dxgi.dll', 'their mod');
  const files = fileSet(w, new Set(['imageEffects']));
  const done = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN, setAside: ['dxgi.dll'] });
  assert.equal(done.status, 'installed', done.error);
  // The copy that was set aside turns out to be an older OptiShade's loader.
  const older = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80), Buffer.from('OptiShade 0.21 loader', 'utf16le')]);
  const receiptFile = path.join(w.dataDir, 'installs', 'g.json');
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  const item = receipt.setAside[0];
  fs.writeFileSync(path.join(w.dataDir, 'installs', 'originals', item.stored), older);
  item.sha256 = crypto.createHash('sha256').update(older).digest('hex');
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  // And an OptiShade reinstalled over 1.0's loader since.
  const loader = receipt.files.find((file) => file.role === 'loader');
  fs.writeFileSync(path.join(w.exeDir, ...loader.path.split('/')), Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80), Buffer.from('OptiShade live loader', 'utf16le')]));
  const removed = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(removed.status, 'uninstalled', removed.error);
  assert.deepEqual(removed.restored, []);
  assert.ok(removed.removed.includes(loader.path), 'an OptiShade loader goes, whichever release wrote it');
  assert.ok(!fs.existsSync(path.join(w.exeDir, 'dxgi.dll')));
  assert.ok(removed.notPutBack.some((entry) => entry.path === 'dxgi.dll'), 'the user is told what wasn\'t put back');
});

test('a game on a drive that isn\'t connected keeps its record; a game that was deleted doesn\'t hold up uninstall', async () => {
  const w = world();
  await apply(w, new Set(['imageEffects']));
  const receiptFile = path.join(w.dataDir, 'installs', 'g.json');
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  const letters = 'QRUVWXYZ'.split('').find((letter) => !fs.existsSync(`${letter}:\\`));
  if (letters && process.platform === 'win32') {
    fs.writeFileSync(receiptFile, JSON.stringify({ ...receipt, exeDir: `${letters}:\\Games\\Game` }));
    const away = await w.installer.uninstall({ gameKey: 'g' });
    assert.equal(away.status, 'unavailable');
    assert.match(away.error, /isn't connected/);
    assert.ok(fs.existsSync(receiptFile));
  }
  fs.writeFileSync(receiptFile, JSON.stringify({ ...receipt, exeDir: path.join(w.exeDir, 'gone') }));
  const gone = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(gone.status, 'uninstalled');
  assert.equal(gone.gameGone, true);
  assert.ok(!fs.existsSync(receiptFile));
});

test('a damaged install record or journal is set aside, and the game can be installed again', async () => {
  const w = world();
  await apply(w, new Set(['imageEffects']));
  const receiptFile = path.join(w.dataDir, 'installs', 'g.json');
  fs.writeFileSync(receiptFile, '\0\0\0\0');
  put(w.dataDir, 'installs/journals/tx-1.json', '{"id":');
  assert.equal(await w.installer.readReceipt('g'), null);
  await w.installer.recoverInterrupted();
  assert.deepEqual(await w.installer.listInstalled(), []);
  // Its own loader is recognised by the planner (adopt); OptiShade's own folder is taken over.
  const files = fileSet(w, new Set(['imageEffects'])).map((file) => (file.role === 'loader' ? { ...file, adopt: true } : file));
  const result = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN });
  assert.equal(result.status, 'installed', result.error);
  assert.ok(fs.readdirSync(path.join(w.dataDir, 'installs')).some((name) => name.includes('.damaged-')), 'the damaged record is kept');
});

test('a core file that antivirus takes right after it is written undoes the install and says so', async () => {
  const w = world();
  const installer = createInstaller({ settleMs: 400, dataDir: w.dataDir });
  const files = fileSet(w, new Set(['imageEffects']));
  const timer = setInterval(() => { try { fs.rmSync(path.join(w.exeDir, 'OptiShade', 'OptiShadeMenu.dll')); clearInterval(timer); } catch { /* not there yet */ } }, 20);
  const result = await installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN });
  clearInterval(timer);
  assert.equal(result.status, 'rolled-back');
  assert.equal(result.antivirus, true);
  assert.match(result.error, /antivirus/);
  assert.deepEqual(list(w.exeDir), ['Game.exe']);
});

test('read-only files (copied from a disc, or marked by a mod manager) don\'t block an update or uninstall', async () => {
  const w = world();
  await apply(w, new Set(['imageEffects']));
  for (const name of ['dxgi.dll', 'OptiShade/OptiShadeMenu.dll']) fs.chmodSync(path.join(w.exeDir, ...name.split('/')), 0o444);
  fs.writeFileSync(path.join(w.runtimesDir, 'upscaling-runtime', '64', 'OptiShadeFusion.dll'), 'newer');
  await apply(w, new Set(['imageEffects']));
  fs.chmodSync(path.join(w.exeDir, 'dxgi.dll'), 0o444);
  const removed = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(removed.status, 'uninstalled', removed.error);
  assert.deepEqual(list(w.exeDir), ['Game.exe']);
});

// A program running from the file: Windows won't let it be deleted until it ends.
const PING = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ping.exe');
async function runFrom(file, seconds) {
  const child = require('node:child_process').spawn(file, ['-n', String(seconds + 1), '127.0.0.1'], { stdio: 'ignore' });
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(child.exitCode, null, 'the stand-in program is running');
  assert.throws(() => fs.rmSync(file), /EPERM|EBUSY|EACCES/, 'the file really is locked');
  return child;
}

test('a brief lock is waited out', { skip: process.platform !== 'win32' }, async () => {
  const w = world();
  const loader = path.join(w.runtimesDir, 'upscaling-runtime', '64', 'OptiShadeFusion.dll');
  fs.copyFileSync(PING, loader);
  await apply(w, new Set(['imageEffects']));
  fs.writeFileSync(loader, 'newer');
  await runFrom(path.join(w.exeDir, 'dxgi.dll'), 1);
  await apply(w, new Set(['imageEffects']));
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'dxgi.dll'), 'utf8'), 'newer');
});

test('a file that stays in use stops an update or uninstall with nothing changed', { skip: process.platform !== 'win32' }, async () => {
  const w = world();
  const loader = path.join(w.runtimesDir, 'upscaling-runtime', '64', 'OptiShadeFusion.dll');
  fs.copyFileSync(PING, loader);
  await apply(w, new Set(['imageEffects', 'optimfg']));
  const before = list(w.exeDir);
  const child = await runFrom(path.join(w.exeDir, 'dxgi.dll'), 30);
  fs.writeFileSync(loader, 'newer');
  const update = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files: fileSet(w, new Set(['imageEffects'])), plan: PLAN });
  assert.equal(update.status, 'rolled-back');
  assert.deepEqual(list(w.exeDir), before);
  const removal = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(removal.status, 'failed');
  assert.deepEqual(list(w.exeDir), before, 'nothing is removed when the loader can\'t be');
  child.kill();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal((await w.installer.uninstall({ gameKey: 'g' })).status, 'uninstalled');
  assert.deepEqual(list(w.exeDir), ['Game.exe']);
});

test('a look chosen for a first install is on from the start; the player\'s own is never switched', async () => {
  const w = world();
  const set = (extra) => buildFileSet(PLAN, { runtimesDir: w.runtimesDir, effectsLibraryDir: path.join(w.dataDir, 'lib'), components: { imageEffects: true, includedLooks: ['fusion-cinema'], ...extra } });
  const put1 = (files) => w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan: PLAN });
  const ini = () => /PresetPath=(.*)/.exec(fs.readFileSync(path.join(w.exeDir, 'OptiShade', 'OptiShadeEffects.ini'), 'utf8'))[1].trim();
  assert.equal((await put1(set({ startLook: 'fusion-cinema' }))).status, 'installed');
  assert.equal(ini(), '.\\Looks\\Gravy - Fusion Cinema Custom v1.ini');
  // The player picked their own look in game: an update leaves it, whatever it was told to start with.
  const file = path.join(w.exeDir, 'OptiShade', 'OptiShadeEffects.ini');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/PresetPath=.*/, 'PresetPath=.\\Looks\\Mine.ini'));
  await put1(set({ startLook: 'fusion-cinema' }));
  assert.equal(ini(), '.\\Looks\\Mine.ini');
  // An included look that is on and then removed goes back to the starter, not to a missing file.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/PresetPath=.*/, 'PresetPath=.\\Looks\\Gravy - Fusion Cinema Custom v1.ini'));
  await put1(set({ includedLooks: [] }));
  assert.equal(ini(), '.\\Looks\\MyLook.ini');
  // Image Effects taken out and put back: the look that was on is on again.
  await put1(set({ imageEffects: false }));
  assert.ok(!fs.existsSync(file));
  await put1(set({ activeFile: 'Mine.ini' }));
  assert.equal(ini(), '.\\Looks\\Mine.ini');
});

test('a new install has a snapshot key; an earlier one keeps its own', async () => {
  const w = world();
  await apply(w, new Set(['imageEffects']));
  const prefs = path.join(w.exeDir, 'OptiShade', 'OptiShadePrefs.ini');
  assert.match(fs.readFileSync(prefs, 'utf16le'), /\[Keys\]\r\nSnapshot=80,1,1,0/);
  fs.writeFileSync(prefs, Buffer.from('\ufeff[Keys]\r\nSnapshot=0,0,0,0\r\n', 'utf16le'));
  await apply(w, new Set(['imageEffects', 'optimfg']));
  assert.match(fs.readFileSync(prefs, 'utf16le'), /Snapshot=0,0,0,0/);
});

test('nothing pinned is guessed: NVIDIA\'s files keep their own hashes', () => {
  assert.ok(NVIDIA.dlss.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256)));
});

// Offline only by swapping the anti-cheat's launcher for a copy of the game (see the planner).
function swapWorld() {
  const w = world();
  put(w.exeDir, 'start_protected_game.exe', 'anti-cheat launcher');
  const plan = { ...PLAN, antiCheat: { offlineAllowed: true, providers: [{ id: 'eac', name: 'Easy Anti-Cheat' }], swap: { launcher: 'start_protected_game.exe', exePath: path.join(w.exeDir, 'Game.exe') } } };
  const files = () => buildFileSet(plan, { runtimesDir: w.runtimesDir, effectsLibraryDir: path.join(w.dataDir, 'lib'), components: { imageEffects: true, optimfg: false, dlss5: false, glassFix: false, atmosphere: false, neuralFeed: false } });
  const request = () => ({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files: files(), plan, setAside: plan.setAside || ['start_protected_game.exe'] });
  const launcher = () => fs.readFileSync(path.join(w.exeDir, 'start_protected_game.exe'), 'utf8');
  return { w, request, launcher };
}

test('offline only: the anti-cheat launcher becomes a copy of the game, and comes back as it was on uninstall', async () => {
  const { w, request, launcher } = swapWorld();
  for (const failAfterStep of [1, 2, 3]) {
    assert.equal((await w.installer.install({ ...request(), failAfterStep })).status, 'rolled-back');
    assert.equal(launcher(), 'anti-cheat launcher');
  }
  const done = await w.installer.install(request());
  assert.equal(done.status, 'installed', done.error);
  assert.equal(launcher(), 'game');
  assert.equal(fs.readFileSync(path.join(w.exeDir, 'OptiShade', 'offline-only.txt'), 'utf8').trim(), 'start_protected_game.exe');
  const removed = await w.installer.uninstall({ gameKey: 'g' });
  assert.equal(removed.status, 'uninstalled');
  assert.equal(launcher(), 'anti-cheat launcher');
  assert.deepEqual(list(w.exeDir), ['Game.exe', 'start_protected_game.exe']);
});

test('offline only: a launcher Steam already put back, or a newer one from an update, is left as it is on uninstall', async () => {
  for (const back of ['anti-cheat launcher', 'anti-cheat launcher v2']) {
    const { w, request, launcher } = swapWorld();
    assert.equal((await w.installer.install(request())).status, 'installed');
    put(w.exeDir, 'start_protected_game.exe', back);
    assert.equal((await w.installer.uninstall({ gameKey: 'g' })).status, 'uninstalled');
    assert.equal(launcher(), back);
    assert.deepEqual(list(w.exeDir), ['Game.exe', 'start_protected_game.exe'], 'nothing left beside it');
  }
});

test('offline only: Repair after a game update sets the new launcher aside, copies the new game, and uninstall puts the new launcher back', async () => {
  const { w, request, launcher } = swapWorld();
  assert.equal((await w.installer.install(request())).status, 'installed');
  put(w.exeDir, 'start_protected_game.exe', 'anti-cheat launcher v2');
  put(w.exeDir, 'Game.exe', 'game v2');
  assert.equal((await w.installer.verify('g')).files.find((file) => file.role === 'offline-launcher').state, 'changed');
  const repaired = await w.installer.repair(request());
  assert.equal(repaired.status, 'installed', repaired.error);
  assert.equal(launcher(), 'game v2');
  // An update that changes only the game: Repair copies it again.
  put(w.exeDir, 'Game.exe', 'game v3');
  assert.equal((await w.installer.repair(request())).status, 'installed');
  assert.equal(launcher(), 'game v3');
  assert.equal((await w.installer.uninstall({ gameKey: 'g' })).status, 'uninstalled');
  assert.equal(launcher(), 'anti-cheat launcher v2');
  assert.deepEqual(list(w.exeDir), ['Game.exe', 'start_protected_game.exe']);
});

test('offline only: the anti-cheat\'s own files are set aside, and come back on uninstall unless Steam already put them back', async () => {
  for (const steamPutBack of [false, true]) {
    const w = world();
    put(w.exeDir, 'EasyAntiCheat_x64.dll', 'eac 64');
    put(w.exeDir, 'EasyAntiCheat_x86.dll', 'eac 32');
    const aside = ['EasyAntiCheat_x64.dll', 'EasyAntiCheat_x86.dll'];
    const plan = { ...PLAN, antiCheat: { offlineAllowed: true, providers: [{ id: 'eac', name: 'Easy Anti-Cheat' }], swap: { aside } } };
    const files = buildFileSet(plan, { runtimesDir: w.runtimesDir, effectsLibraryDir: path.join(w.dataDir, 'lib'), components: { imageEffects: true, optimfg: false, dlss5: false, glassFix: false, atmosphere: false, neuralFeed: false } });
    const done = await w.installer.install({ gameKey: 'g', gameName: 'Game', exeDir: w.exeDir, files, plan, setAside: aside });
    assert.equal(done.status, 'installed', done.error);
    assert.ok(aside.every((file) => !fs.existsSync(path.join(w.exeDir, file))));
    assert.equal(fs.readFileSync(path.join(w.exeDir, 'OptiShade', 'offline-only.txt'), 'utf8').replace(/\r/g, ''), 'absent:EasyAntiCheat_x64.dll\nabsent:EasyAntiCheat_x86.dll\n');
    if (steamPutBack) put(w.exeDir, 'EasyAntiCheat_x64.dll', 'eac 64 newer');
    assert.equal((await w.installer.uninstall({ gameKey: 'g' })).status, 'uninstalled');
    assert.equal(fs.readFileSync(path.join(w.exeDir, 'EasyAntiCheat_x64.dll'), 'utf8'), steamPutBack ? 'eac 64 newer' : 'eac 64');
    assert.equal(fs.readFileSync(path.join(w.exeDir, 'EasyAntiCheat_x86.dll'), 'utf8'), 'eac 32');
    assert.deepEqual(list(w.exeDir), ['EasyAntiCheat_x64.dll', 'EasyAntiCheat_x86.dll', 'Game.exe']);
  }
});
