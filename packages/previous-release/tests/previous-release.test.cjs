'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPreviousRelease, listOf } = require('../src/index.cjs');
const { app: OLD, game: GAME } = require('../data/old-release.json');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').toUpperCase();
const utf16 = (text) => Buffer.from(text, 'utf16le');
const temp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-${label}-`));
function put(dir, relative, content = relative) {
  const file = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}
const list = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(dir, path.join(entry.parentPath || entry.path, entry.name)).split(path.sep).join('/')).sort();

// An old install as the old release leaves it: loader, effects runtime, settings, its data folder and a record.
function oldInstall({ status = 'Installed' } = {}) {
  const base = temp('old');
  const localAppData = path.join(base, 'Local');
  const gameDir = path.join(base, 'Game');
  const root = path.join(localAppData, 'OptiShade 1.0');
  const state = path.join(localAppData, 'OptiShade', 'Games', '0123456789ABCDEF');
  fs.mkdirSync(gameDir, { recursive: true });
  const loader = Buffer.concat([Buffer.from('MZ'), utf16('OptiShade loader')]);
  put(gameDir, 'Game.exe', 'game');
  put(gameDir, 'data.pak', 'game data');
  put(gameDir, 'dxgi.dll', loader);
  put(gameDir, 'ReShade64.dll', 'effects runtime');
  put(gameDir, 'ReShade.ini', '[GENERAL]\nEffectSearchPaths=.\\OptiShadeData\\Shaders\\**\n');
  put(gameDir, 'OptiScaler.ini', 'changed settings');
  put(gameDir, 'OptiScaler.ini.save-1.bak');
  put(gameDir, 'nvngx_dlss.dll', 'newer dlss');
  put(gameDir, 'OptiShadeData/BuildIdentity.json', '{}');
  put(gameDir, 'OptiShadeData/Presets/My look.ini', 'Techniques=Bloom');
  put(gameDir, 'OptiShadeData/Presets/Sub/Night.ini', 'Techniques=Night');
  put(gameDir, 'OptiShadeData/Shaders/Bloom.fx', 'shipped');
  put(gameDir, 'OptiShadeData/Shaders/MyOwn.fx', 'mine');
  put(gameDir, 'OptiShadeData/Shaders/Edited.fx', 'edited by me');
  put(gameDir, 'OptiShadeData/Textures/lut.png', 'shipped lut');
  put(gameDir, 'OptiShadeData/Cache/a.cso');
  put(gameDir, 'OptiShadeData/Performance.log');
  put(gameDir, 'OptiShadeData/Snapshots/shot.png', 'picture');
  put(gameDir, 'OptiShadeData/UI-mode.ini', 'mode');
  put(state, 'backups/nvngx_dlss.dll', 'game dlss');
  put(state, 'MovedMods/x/dinput8.dll', 'another mod');
  const entry = (p, content, extra = {}) => ({ Path: p.split('/').join('\\'), Hash: sha(content), ...extra });
  const record = {
    Version: 'P1.0.104', Game: gameDir, Status: status, OwnedDirectories: ['OptiShadeData'], GpuPreferenceSet: path.join(gameDir, 'Game.exe'),
    MovedGraphicsMods: [{ Path: 'dinput8.dll', Hash: sha('another mod'), Backup: 'MovedMods/x/dinput8.dll' }],
    Files: [
      entry('dxgi.dll', loader, { SourcePath: 'winmm.dll' }),
      entry('ReShade64.dll', 'effects runtime'),
      entry('ReShade.ini', 'as installed'),
      entry('OptiScaler.ini', 'as installed'),
      entry('nvngx_dlss.dll', 'newer dlss', { PreviousHash: sha('game dlss'), Backup: 'backups/nvngx_dlss.dll' }),
      entry('OptiShadeData/Shaders/Bloom.fx', 'shipped'),
      entry('OptiShadeData/Shaders/Edited.fx', 'as shipped'),
      entry('OptiShadeData/Textures/lut.png', 'shipped lut'),
      entry('..\\..\\escape.txt', 'x'),
    ],
  };
  const recordFile = path.join(state, 'manifest.json');
  fs.writeFileSync(recordFile, `﻿${JSON.stringify(record)}`);
  const values = new Map([[`${OLD.gpuPreferenceKey}|${record.GpuPreferenceSet}`, OLD.gpuPreferenceValue]]);
  const deleted = [];
  const registry = {
    queryValue: async (key, name) => values.get(`${key}|${name}`) ?? null,
    deleteValue: async (key, name) => { deleted.push(`${key}|${name}`); return values.delete(`${key}|${name}`); },
    deleteKey: async (key) => { deleted.push(key); for (const name of [...values.keys()]) if (name.startsWith(`${key}|`)) values.delete(name); return true; },
  };
  return { base, localAppData, gameDir, root, state, recordFile, record, registry, values, deleted, loader };
}

const create = (fx, extra = {}) => createPreviousRelease({ localAppData: fx.localAppData, root: fx.root, registry: fx.registry, images: async () => [], ...extra });

test('an old install is found with its exact list, and nothing is changed by looking', async () => {
  const fx = oldInstall();
  const before = list(fx.base);
  const found = await create(fx).find();
  assert.equal(found.games.length, 1);
  const { plan } = found.games[0];
  const action = (p) => plan.actions.find((item) => item.path === p && !item.theirs)?.action;
  assert.equal(action('dxgi.dll'), 'remove');
  assert.equal(action('ReShade64.dll'), 'remove');
  assert.equal(action('ReShade.ini'), 'remove');
  assert.equal(action('nvngx_dlss.dll'), 'restore');
  assert.equal(action('OptiShadeData/Presets/My look.ini'), 'look');
  assert.equal(action('OptiShadeData/Shaders/MyOwn.fx'), 'effect');
  assert.equal(action('OptiShadeData/Shaders/Edited.fx'), 'effect');
  assert.equal(action('OptiShadeData/Shaders/Bloom.fx'), 'remove');
  assert.equal(action('OptiShadeData/Snapshots/shot.png'), 'snapshot');
  assert.ok(!plan.actions.some((item) => /Game\.exe|data\.pak|escape/.test(item.path)), 'nothing that is not OptiShade\'s');
  assert.deepEqual(list(fx.base), before);
});

test('replacing puts the game back, keeps looks, snapshots and added effects, and leaves nothing else', async () => {
  const fx = oldInstall();
  const old = create(fx);
  const result = await old.replaceGame(fx.gameDir);
  assert.equal(result.status, 'replaced', result.error);
  assert.deepEqual(list(fx.gameDir), ['Game.exe', 'OptiShade/Looks/My look.ini', 'OptiShade/Looks/Sub/Night.ini', 'OptiShade/Snapshots/shot.png', 'data.pak', 'dinput8.dll', 'nvngx_dlss.dll']);
  assert.equal(fs.readFileSync(path.join(fx.gameDir, 'nvngx_dlss.dll'), 'utf8'), 'game dlss');
  assert.equal(fs.readFileSync(path.join(fx.gameDir, 'dinput8.dll'), 'utf8'), 'another mod');
  const library = path.join(fx.root, 'Effects Library', 'Shaders', 'Added', 'From older OptiShade');
  assert.deepEqual(list(library), ['Edited.fx', 'MyOwn.fx']);
  assert.ok(list(result.savedDir).includes('OptiScaler.ini'), 'changed settings are copied first');
  assert.ok(fx.deleted.some((item) => item.startsWith(OLD.gpuPreferenceKey)), 'the graphics preference it set is undone');
  // Its record says so, and looking again finds nothing.
  assert.equal(JSON.parse(fs.readFileSync(fx.recordFile, 'utf8').slice(1)).Status, 'Restored');
  assert.equal((await old.find()).games.length, 0);
  assert.deepEqual(fs.readdirSync(path.join(old.keptDir, 'journals')), []);
});

test('a backup or moved mod that is itself an older OptiShade is never put back: the game is left clean', async () => {
  const fx = oldInstall();
  // An even older OptiShade was there when the old release backed the game's files up.
  const older = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80), utf16('OptiShade 0.21 loader')]);
  put(fx.state, 'backups/nvngx_dlss.dll', older);
  put(fx.state, 'MovedMods/x/dinput8.dll', older);
  const record = { ...fx.record };
  record.Files = record.Files.map((item) => (item.Path === 'nvngx_dlss.dll' ? { ...item, PreviousHash: crypto.createHash('sha256').update(older).digest('hex').toUpperCase() } : item));
  record.MovedGraphicsMods = [{ Path: 'dinput8.dll', Hash: crypto.createHash('sha256').update(older).digest('hex').toUpperCase(), Backup: 'MovedMods/x/dinput8.dll' }];
  fs.writeFileSync(fx.recordFile, `﻿${JSON.stringify(record)}`);
  const result = await create(fx).replaceGame(fx.gameDir);
  assert.equal(result.status, 'replaced', result.error);
  assert.deepEqual(list(fx.gameDir), ['Game.exe', 'OptiShade/Looks/My look.ini', 'OptiShade/Looks/Sub/Night.ini', 'OptiShade/Snapshots/shot.png', 'data.pak']);
});

test('read-only files from the old release, and a read-only game file it changed, don\'t stop the replacement', async () => {
  const fx = oldInstall();
  for (const name of ['ReShade64.dll', 'ReShade.ini', 'nvngx_dlss.dll', 'dxgi.dll', 'OptiShadeData/Shaders/Bloom.fx']) fs.chmodSync(path.join(fx.gameDir, ...name.split('/')), 0o444);
  const result = await create(fx).replaceGame(fx.gameDir);
  assert.equal(result.status, 'replaced', result.error);
  assert.deepEqual(list(fx.gameDir), ['Game.exe', 'OptiShade/Looks/My look.ini', 'OptiShade/Looks/Sub/Night.ini', 'OptiShade/Snapshots/shot.png', 'data.pak', 'dinput8.dll', 'nvngx_dlss.dll']);
  assert.equal(fs.readFileSync(path.join(fx.gameDir, 'nvngx_dlss.dll'), 'utf8'), 'game dlss');
  assert.ok(!fs.readdirSync(fx.gameDir).some((name) => name.startsWith('.optishade-old-')), 'nothing held back in the game folder');
});

test('a player\'s own graphics setting and a loader something else replaced are left alone', async () => {
  const fx = oldInstall();
  fx.values.set(`${OLD.gpuPreferenceKey}|${fx.record.GpuPreferenceSet}`, 'GpuPreference=1;');
  put(fx.gameDir, 'dxgi.dll', Buffer.concat([Buffer.from('MZ'), utf16('Special K')]));
  const result = await create(fx).replaceGame(fx.gameDir);
  assert.equal(result.status, 'replaced', result.error);
  assert.deepEqual(result.left, ['dxgi.dll']);
  assert.ok(fs.existsSync(path.join(fx.gameDir, 'dxgi.dll')));
  assert.ok(!fx.deleted.length);
});

test('a problem partway puts everything back exactly', async () => {
  const fx = oldInstall();
  const before = list(fx.gameDir);
  // The original's backup is damaged between the list and the replacement.
  const { planOldGame, replaceOldGame } = require('../src/old-game.cjs');
  const plan = await planOldGame({ gameDir: fx.gameDir, recordFile: fx.recordFile });
  for (const failAfter of [1, 5]) {
    const result = await replaceOldGame({ plan, recordFile: fx.recordFile, savedDir: path.join(fx.root, 's'), libraryDir: path.join(fx.root, 'l'), journalDir: path.join(fx.root, 'j'), failAfter });
    assert.equal(result.status, 'undone');
    assert.deepEqual(list(fx.gameDir), before);
  }
  fs.writeFileSync(path.join(fx.state, 'backups', 'nvngx_dlss.dll'), 'damaged');
  const late = await replaceOldGame({ plan, recordFile: fx.recordFile, savedDir: path.join(fx.root, 's'), libraryDir: path.join(fx.root, 'l'), journalDir: path.join(fx.root, 'j') });
  assert.equal(late.status, 'undone');
  assert.deepEqual(list(fx.gameDir), before);
  assert.equal(fs.readFileSync(path.join(fx.gameDir, 'nvngx_dlss.dll'), 'utf8'), 'newer dlss');
});

test('a replacement cut off by a crash is undone on the next start', async () => {
  const fx = oldInstall();
  const before = list(fx.gameDir);
  const hold = path.join(fx.gameDir, '.optishade-old-abc');
  fs.mkdirSync(hold);
  fs.renameSync(path.join(fx.gameDir, 'dxgi.dll'), path.join(hold, '0.held'));
  const old = create(fx);
  put(old.keptDir, 'journals/old-abc123.json', JSON.stringify({ gameDir: fx.gameDir, hold, moved: [{ path: 'dxgi.dll', held: path.join(hold, '0.held') }, { path: 'ReShade64.dll', held: path.join(hold, '1.held') }], made: [] }));
  const recovered = await old.recover();
  assert.deepEqual(recovered[0].problems, []);
  assert.deepEqual(list(fx.gameDir), before);
});

test('a loader that is running doesn\'t lose anything: it finishes, or puts everything back', { skip: process.platform !== 'win32' }, async () => {
  const fx = oldInstall();
  const ping = fs.readFileSync(path.join(process.env.SystemRoot, 'System32', 'ping.exe'));
  put(fx.gameDir, 'ReShade64.dll', ping);
  const before = list(fx.gameDir);
  const child = require('node:child_process').spawn(path.join(fx.gameDir, 'ReShade64.dll'), ['-n', '30', '127.0.0.1'], { stdio: 'ignore' });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(child.exitCode, null);
  const result = await create(fx).replaceGame(fx.gameDir);
  child.kill();
  // Windows lets a running program's file be moved aside, so the replacement can finish; the moved file goes once it ends.
  if (result.status === 'undone') assert.deepEqual(list(fx.gameDir), before);
  else {
    assert.equal(result.status, 'replaced', result.error);
    assert.ok(!fs.existsSync(path.join(fx.gameDir, 'ReShade64.dll')));
    assert.ok(fs.existsSync(path.join(fx.gameDir, 'OptiShade', 'Looks', 'My look.ini')));
  }
});

test('without a record, clear evidence is needed and only known names go', async () => {
  const fx = oldInstall();
  fs.rmSync(fx.state, { recursive: true });
  const old = create(fx);
  const plan = await old.planGame(fx.gameDir);
  assert.ok(plan.found);
  const result = await old.replaceGame(fx.gameDir, { expected: listOf(plan) });
  assert.equal(result.status, 'replaced', result.error);
  assert.deepEqual(list(fx.gameDir).filter((name) => !name.startsWith('OptiShade/')), ['Game.exe', 'data.pak', 'nvngx_dlss.dll']);
  // A game with someone's own effects mod and no trace of OptiShade is never touched.
  const other = temp('other');
  put(other, 'ReShade64.dll', 'x');
  put(other, 'ReShade.ini', '[GENERAL]\nEffectSearchPaths=.\\reshade-shaders\n');
  const none = await old.planGame(other);
  assert.equal(none.found, false);
  assert.equal(none.actions.length, 0);
});

test('OptiShade 1.0\'s own install in the same game is never part of the list', async () => {
  const fx = oldInstall({ status: 'Restored' });
  fs.rmSync(path.join(fx.gameDir, 'ReShade64.dll'));
  put(fx.gameDir, 'OptiShade/OptiShade.ini', 'new');
  const plan = await create(fx).planGame(fx.gameDir);
  assert.ok(!plan.actions.some((item) => !item.path.startsWith('OptiShadeData/')), JSON.stringify(plan.actions.map((item) => item.path)));
});

test('a list that changed since the user saw it is not carried out', async () => {
  const fx = oldInstall();
  const old = create(fx);
  const plan = await old.planGame(fx.gameDir);
  put(fx.gameDir, 'OptiShadeData/Presets/New.ini', 'Techniques=');
  const result = await old.replaceGame(fx.gameDir, { expected: listOf(plan) });
  assert.equal(result.status, 'changed');
  assert.ok(fs.existsSync(path.join(fx.gameDir, 'dxgi.dll')));
});

test('the old launcher: program, data, shortcuts and settings go; records are kept; 1.0 is untouched', async () => {
  const fx = oldInstall();
  const appDir = path.join(fx.localAppData, 'Programs', 'OptiShade');
  put(appDir, 'OptiShade.exe'); put(appDir, 'OptiShade.exe.previous'); put(appDir, 'Uninstall.exe'); put(appDir, 'install-receipt.json', '{"version":"1.0.105"}');
  const data = path.join(fx.localAppData, 'OptiShade');
  put(data, 'Sessions/setup-1/FusionSetup.exe'); put(data, 'ComponentPackages/a.zip'); put(data, 'Installer.log'); put(data, 'install-setup.json', '{}');
  put(data, 'DriverSettings/FlightSimulator2024.json.backup', '{"before":1}'); put(data, 'Backups/AtmosphereMod/SHADERSPAK.bin', 'original');
  const dumpsKey = OLD.crashDumpsKey.replace(/^HKCU/, 'HKEY_CURRENT_USER');
  fx.registry.queryTree = async () => ({ [`${dumpsKey}\\FlightSimulator2024.exe`]: { optishademanaged: '0x1' }, [`${dumpsKey}\\Other.exe`]: {} });
  put(fx.root, 'launcher/game-library.json', '{}');
  put(fx.localAppData, 'Programs/OptiShade 1.0/OptiShade.exe');
  const desktop = path.join(fx.base, 'Desktop');
  put(desktop, 'OptiShade.lnk'); put(desktop, 'OptiShade 1.0.lnk');
  fx.values.set(`${OLD.registryKey}|UninstallString`, `"${path.join(appDir, 'Uninstall.exe')}"`);
  fx.values.set(`${OLD.startupKey}|${OLD.startupValue}`, `"${path.join(appDir, 'OptiShade.exe')}" --tray`);
  const shell = { readShortcutLink: (link) => ({ target: link.includes('1.0') ? path.join(fx.localAppData, 'Programs', 'OptiShade 1.0', 'OptiShade.exe') : path.join(appDir, 'OptiShade.exe') }) };
  const tempDir = path.join(fx.base, 'Temp');
  put(tempDir, 'OptiShade-installer-12/manager.ps1'); put(tempDir, 'OptiShade-launcher-1.0.105.download'); put(tempDir, 'OptiShade 1.0/keep.txt'); put(tempDir, 'other.txt');
  const old = create(fx, { desktopDir: desktop, shell, tempDir });
  const found = await old.find();
  assert.equal(found.app.version, '1.0.105');
  assert.equal((await old.replaceGame(fx.gameDir)).status, 'replaced');
  const result = await old.removeApp();
  assert.equal(result.status, 'removed', JSON.stringify(result));
  assert.ok(!fs.existsSync(appDir));
  assert.ok(!fs.existsSync(data));
  assert.deepEqual(fs.readdirSync(desktop), ['OptiShade 1.0.lnk']);
  assert.ok(fx.deleted.includes(OLD.registryKey));
  assert.ok(fx.deleted.includes(`${OLD.startupKey}|${OLD.startupValue}`));
  assert.ok(fs.existsSync(path.join(old.keptDir, 'Launcher data', 'Games', '0123456789ABCDEF', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(old.keptDir, 'Launcher data', 'Installer.log')));
  assert.ok(fs.existsSync(path.join(old.keptDir, 'Launcher data', 'DriverSettings', 'FlightSimulator2024.json.backup')));
  assert.ok(fs.existsSync(path.join(old.keptDir, 'Launcher data', 'Backups', 'AtmosphereMod', 'SHADERSPAK.bin')));
  assert.ok(fx.deleted.includes(`${OLD.crashDumpsKey}\\FlightSimulator2024.exe`));
  assert.ok(!fx.deleted.some((key) => key.endsWith('Other.exe')));
  assert.deepEqual(fs.readdirSync(tempDir).sort(), ['OptiShade 1.0', 'other.txt']);
  assert.ok(fs.existsSync(path.join(fx.root, 'launcher', 'game-library.json')));
  assert.ok(fs.existsSync(path.join(fx.localAppData, 'Programs', 'OptiShade 1.0', 'OptiShade.exe')));
  assert.equal((await old.find()).found, false);
});

test('games still to be replaced keep their records; files in the program folder that aren\'t its own keep the folder', async () => {
  const fx = oldInstall();
  const appDir = path.join(fx.localAppData, 'Programs', 'OptiShade');
  put(appDir, 'OptiShade.exe'); put(appDir, 'my notes.txt');
  const result = await create(fx).removeApp();
  assert.equal(result.status, 'removed');
  assert.deepEqual(fs.readdirSync(appDir), ['my notes.txt']);
  assert.ok(fs.existsSync(fx.recordFile), 'its record is needed to replace the game later');
});

test('an open old launcher is named and nothing is removed', async () => {
  const fx = oldInstall();
  put(fx.localAppData, 'Programs/OptiShade/OptiShade.exe');
  const result = await create(fx, { images: async () => ['optimfg_live.exe'] }).removeApp();
  assert.equal(result.status, 'open');
  assert.deepEqual(result.open, ['OptiMFG_Live.exe']);
  assert.ok(fs.existsSync(path.join(fx.localAppData, 'Programs', 'OptiShade', 'OptiShade.exe')));
});

test('a damaged old record doesn\'t stop anything', async () => {
  const fx = oldInstall();
  fs.writeFileSync(fx.recordFile, '{"Game": "C:');
  const found = await create(fx).find();
  assert.equal(found.games.length, 0);
  const plan = await create(fx).planGame(fx.gameDir);
  assert.ok(plan.found, 'the game is still recognised from its own files');
  assert.equal(GAME.dataDir, 'OptiShadeData');
});

test('closing the old OptiShade for the user: its helper closes what runs from its program and data folders', async () => {
  const fx = oldInstall();
  put(fx.localAppData, 'Programs/OptiShade/OptiShade.exe');
  let running = ['optimfg_live.exe'];
  const asked = [];
  // The helper (OptiShade Cleanup.exe --close-in <folder>): here it "closes" everything and exits 0.
  const run = (exe, args, options, done) => { asked.push([path.basename(exe), ...args]); running = []; done(null); };
  const older = create(fx, { images: async () => running });
  assert.deepEqual(await older.openPrograms(), ['OptiMFG_Live.exe']);
  assert.deepEqual(await older.closeOpen({ helperPath: 'C:\\OptiShade\\resources\\tools\\OptiShade Cleanup.exe', run }), []);
  assert.equal(asked[0][1], '--close-in');
  assert.equal(path.resolve(asked[0][2]), path.join(fx.localAppData, 'Programs', 'OptiShade'));
  // A program it couldn't close (exit code 2) is still named.
  running = ['optimfg_live.exe'];
  const stuck = (exe, args, options, done) => done(Object.assign(new Error('left'), { code: 2 }));
  assert.deepEqual(await older.closeOpen({ helperPath: 'x', run: stuck }), ['OptiMFG_Live.exe']);
});

test('a game that takes too long to look at (a sleeping or network drive) is left for later, and nothing waits for it', async () => {
  const fx = oldInstall();
  const seen = [];
  const started = Date.now();
  const found = await create(fx).find({ perGameMs: 200, onGame: (name) => seen.push(name), plan: () => new Promise(() => {}) });
  assert.ok(Date.now() - started < 5000);
  assert.equal(seen.length, 1);
  assert.equal(found.games.length, 1);
  assert.equal(found.games[0].state, 'slow');
  assert.equal(found.found, true);
});
