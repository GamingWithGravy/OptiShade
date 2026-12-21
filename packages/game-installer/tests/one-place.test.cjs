'use strict';

// Own add-on files, changing one part of an installed game, what is out of date, and the NVIDIA settings page.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPe } = require('../../pe-inspect/tests/pe-builder.cjs');
const { createInstaller, ownAddons, looksForGame, createUpdateCheck, createNvidiaSettings } = require('../src/index.cjs');
const { pairsFrom, choicesFrom } = require('../src/nvidia-settings.cjs');

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-one-place-'));
const item = (file, bytes, role, extra = {}) => ({ path: file, kind: 'runtime', role, content: Buffer.from(bytes), size: bytes.length, sha256: sha(bytes), ...extra });

test('AirborneGeek is offered in Microsoft Flight Simulator only; Fusion Cinema everywhere; a game that has it keeps it', () => {
  const ids = (exe, has) => looksForGame(exe, has).map((look) => look.id);
  assert.ok(ids('D:\\MSFS\\FlightSimulator2024.exe').includes('airbornegeek'));
  assert.ok(ids('D:\\MSFS\\FlightSimulator.exe').includes('airbornegeek'));
  assert.ok(!ids('D:\\BeamNG\\BeamNG.drive.x64.exe').includes('airbornegeek'));
  assert.ok(ids('D:\\BeamNG\\BeamNG.drive.x64.exe').includes('fusion-cinema'));
  assert.ok(ids('D:\\BeamNG\\BeamNG.drive.x64.exe', ['airbornegeek']).includes('airbornegeek'));
});

test('own add-ons: a real add-on is kept; wrong files are refused with a reason', async () => {
  const dir = temp();
  const from = temp();
  const write = (name, bytes) => { const file = path.join(from, name); fs.writeFileSync(file, bytes); return file; };
  const dll64 = buildPe({ dll: true });
  const dll32 = buildPe({ machine: 'x86', dll: true });
  const big = (bytes) => Buffer.concat([bytes, Buffer.alloc(2048)]);
  const result = await ownAddons.addOwnAddons(path.join(dir, 'Add-ons'), [
    write('Mine.addon64', big(dll64)), write('Old.addon32', big(dll32)), write('wrong.addon64', big(dll32)),
    write('plain.addon', big(dll64)), write('notes.txt', 'x'), write('text.addon64', Buffer.alloc(4096, 65)), write('OptiShade.addon64', big(dll64)),
  ]);
  assert.deepEqual(result.added.map((one) => [one.file, one.bitness]), [['Mine.addon64', 64], ['Old.addon32', 32]]);
  assert.equal(result.refused.length, 5);
  assert.match(result.refused.find((one) => one.file === 'wrong.addon64').reason, /32-bit/);
  const kept = await ownAddons.listOwnAddons(path.join(dir, 'Add-ons'));
  assert.deepEqual(kept.map((one) => one.file), ['Mine.addon64', 'Old.addon32']);
  await ownAddons.removeOwnAddon(path.join(dir, 'Add-ons'), 'Old.addon32');
  assert.equal((await ownAddons.listOwnAddons(path.join(dir, 'Add-ons'))).length, 1);
  await assert.rejects(ownAddons.removeOwnAddon(path.join(dir, 'Add-ons'), '..\\x.addon64'), /not found/);
});

test('own add-ons dropped on the window: add-on files go through the same checks; anything else is named', async () => {
  const dir = path.join(temp(), 'Add-ons');
  const from = temp();
  const write = (name, bytes) => { const file = path.join(from, name); fs.writeFileSync(file, bytes); return file; };
  const big = (bytes) => Buffer.concat([bytes, Buffer.alloc(2048)]);
  const result = await ownAddons.addDroppedAddons(dir, [
    write('Dropped.addon64', big(buildPe({ dll: true }))),
    write('wrong.addon64', big(buildPe({ machine: 'x86', dll: true }))),
    write('readme.txt', 'x'),
    path.join(from, 'missing.addon64'),
    'relative\\path.addon64',
    42,
  ]);
  assert.deepEqual(result.added.map((one) => one.file), ['Dropped.addon64']);
  assert.deepEqual(result.refused.map((one) => one.file).sort(), ['missing.addon64', 'path.addon64', 'readme.txt', 'wrong.addon64']);
  assert.match(result.refused.find((one) => one.file === 'readme.txt').reason, /isn't an add-on file/);
  assert.match(result.refused.find((one) => one.file === 'wrong.addon64').reason, /32-bit/);
  assert.deepEqual((await ownAddons.listOwnAddons(dir)).map((one) => one.file), ['Dropped.addon64']);
  assert.deepEqual(await ownAddons.addDroppedAddons(dir, 'not a list'), { added: [], refused: [] });
});

test('one part of a game is changed on its own: everything else, and its record, stays', async () => {
  const exeDir = temp();
  const installer = createInstaller({ dataDir: temp(), allowWrites: async () => null, settleMs: 0 });
  const plan = { loader: { file: 'dxgi.dll' }, mode: 'full', apiName: 'DirectX 12', bitness: 64, menuKey: null };
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'the user had this');
  const files = [item('dxgi.dll', 'loader', 'loader'), item('OptiShade/OptiShadeMenu.dll', 'menu', 'menu'), item('nvngx_dlssnr.dll', 'model one', 'dlss5-file'), item('OptiShade/NVIDIA/nvngx_dlss.dll', 'dlss one', 'nvidia-dlss')];
  const choices = { removedLooks: ['a'], includedLooks: ['b'], imageEffects: true, effectPacks: ['standard'], nvidia: true, neural: true, wanted: { optimfg: true } };
  assert.equal((await installer.install({ gameKey: 'k', gameName: 'G', exeDir, exeName: 'g.exe', files, plan, choices })).status, 'installed');
  const before = await installer.readReceipt('k');
  fs.rmSync(path.join(exeDir, 'OptiShade', 'OptiShadeMenu.dll'));
  const result = await installer.swap({ gameKey: 'k', files: [item('nvngx_dlssnr.dll', 'model two', 'dlss5-file'), item('OptiShade/NVIDIA/other.dll', 'never asked for', 'nvidia-dlss')] });
  assert.equal(result.status, 'installed');
  assert.equal(result.changed, 1);
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'model two');
  assert.ok(!fs.existsSync(path.join(exeDir, 'OptiShade', 'NVIDIA', 'other.dll')), 'a file the game does not have is not added');
  const after = await installer.readReceipt('k');
  assert.deepEqual(after.files.map((file) => file.path), before.files.map((file) => file.path));
  assert.equal(after.files.find((file) => file.role === 'dlss5-file').sha256, sha('model two'));
  for (const key of ['loader', 'mode', 'api', 'bitness', 'removedLooks', 'includedLooks', 'imageEffects', 'effectPacks', 'nvidia', 'neural', 'wanted', 'exeName', 'createdDirectories']) assert.deepEqual(after[key], before[key], key);
  assert.equal((await installer.verify('k')).files.find((file) => file.role === 'menu').state, 'missing', 'a file missing before is still listed as missing');
  assert.equal((await installer.swap({ gameKey: 'k', files: [item('nothing.dll', 'x', 'nvidia-dlss')] })).status, 'unchanged');
  await installer.uninstall({ gameKey: 'k' });
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'the user had this', 'what was there before OptiShade still comes back');
});

test('what is out of date: only parts that differ from this OptiShade, named once', async () => {
  const runtimesDir = temp();
  const put = (bytes, ...parts) => { const file = path.join(runtimesDir, ...parts); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
  put('fusion new', 'upscaling-runtime', '64', 'OptiShadeFusion.dll');
  put('menu', 'ingame-ui', '64', 'OptiShadeMenu.dll');
  const check = await createUpdateCheck({ runtimesDir, fetchedRuntimesDir: temp(), ownModel: { sha256: sha('mine') }, ownAddons: [{ file: 'Mine.addon64', sha256: sha('v2') }] });
  const receipt = { mode: 'full', bitness: 64, files: [item('dxgi.dll', 'fusion old', 'loader'), item('OptiShade/OptiShadeMenu.dll', 'menu', 'menu'), item('OptiShade/OptiShadeEffects64.dll', 'not built here', 'effects-runtime'), item('nvngx_dlssnr.dll', 'old model', 'dlss5-file'), item('OptiShade/Mine.addon64', 'v1', 'own-addon'), item('OptiShade/NVIDIA/nvngx_dlss.dll', 'older', 'nvidia-dlss'), item('OptiShade/NVIDIA/nvngx_dlssd.dll', 'older', 'nvidia-dlss')] };
  assert.deepEqual(check(receipt), ['Fusion Engine', 'Neural rendering model', 'Mine.addon64', 'NVIDIA\'s DLSS files']);
  assert.deepEqual(check({ mode: 'full', files: [item('dxgi.dll', 'fusion new', 'loader')] }), []);
});

test('NVIDIA settings: choices become driver settings, only what changed, and anything else is refused', () => {
  assert.deepEqual(pairsFrom({ sr: 'K', rr: 'default', maxFps: '120' }, { sr: 'default', rr: 'default', maxFps: 'default' }), [['srOverride', '1'], ['srPreset', '11'], ['maxFps', '120']]);
  assert.deepEqual(pairsFrom({ fg: 'latest', powerMode: 'optimal' }, {}), [['fgOverride', '1'], ['fgPreset', '16777215'], ['powerMode', '5']]);
  assert.throws(() => pairsFrom({ sr: 'Z' }, {}), /preset/);
  assert.throws(() => pairsFrom({ sr: 'constructor' }, {}), /preset/);
  assert.throws(() => pairsFrom({ maxFps: '5' }, {}), /20 to 1000/);
  assert.deepEqual(choicesFrom({ srOverride: { own: true, value: 1 }, srPreset: { own: true, value: 12 }, maxFps: { own: true, value: 99 }, powerMode: { own: true, value: 3 } }), { sr: 'L', rr: 'default', fg: 'default', maxFps: '99', smoothMotion: 'default', powerMode: 'other:3' });
});

test('NVIDIA settings: Smooth Motion is blocked the way NVIDIA blocks it (no API allowed), and allowed again by removing that', () => {
  assert.deepEqual(pairsFrom({ smoothMotion: 'blocked' }, { smoothMotion: 'default' }), [['smoothMotionApis', '0']]);
  assert.deepEqual(pairsFrom({ smoothMotion: 'default' }, { smoothMotion: 'blocked' }), [['smoothMotionApis', 'default']]);
  assert.deepEqual(pairsFrom({ smoothMotion: 'blocked' }, { smoothMotion: 'blocked' }), [], 'nothing when it already is');
  assert.throws(() => pairsFrom({ smoothMotion: 'on' }, {}), /Smooth Motion/);
  assert.equal(choicesFrom({ smoothMotionApis: { own: true, value: 0 } }).smoothMotion, 'blocked');
  assert.equal(choicesFrom({ smoothMotionApis: { own: false, value: 0 } }).smoothMotion, 'default', 'a value the profile only inherits isn\'t OptiShade\'s');
  assert.equal(choicesFrom({ smoothMotionApis: { own: true, value: 6 } }).smoothMotion, 'default', 'NVIDIA\'s own list of APIs for a game');
});

test('NVIDIA settings: saved, checked, kept for putting back; an administrator prompt only when the driver asks', async () => {
  const dir = temp();
  const driver = { values: {}, profile: null };
  const value = (key) => (driver.values[key] === undefined ? { own: false, known: false, value: 0 } : { own: true, known: true, value: driver.values[key] });
  const keys = ['srOverride', 'srPreset', 'rrOverride', 'rrPreset', 'fgOverride', 'fgPreset', 'maxFps', 'smoothMotion', 'smoothMotionApis', 'powerMode'];
  const all = () => Object.fromEntries(keys.map((key) => [key, value(key)]));
  const calls = [];
  let admin = true;
  const run = async (args) => {
    calls.push(args[0]);
    if (args[0] === 'read') return { code: 0, out: JSON.stringify({ ok: true, profile: driver.profile, driver: 61742, values: all() }) };
    const elevated = args[0] === 'elevated';
    if (!elevated && admin) return { code: 3, out: JSON.stringify({ ok: false, error: 'Couldn\'t save', status: -137 }) };
    const rest = elevated ? args.slice(3) : args.slice(1);
    const before = all();
    for (const pair of rest.slice(2)) { const [key, wanted] = pair.split('='); if (key === 'profile') driver.profile = null; else if (wanted === 'default') delete driver.values[key]; else driver.values[key] = Number(wanted); }
    const created = !driver.profile;
    if (!rest.includes('profile=forget')) driver.profile = rest[1];
    const out = JSON.stringify({ ok: true, games: [{ created, before, values: all() }] });
    if (elevated) { fs.writeFileSync(args[1], out); return { code: 0, out: '' }; }
    return { code: 0, out };
  };
  const nvidia = createNvidiaSettings({ helperPath: 'x', recordFile: path.join(dir, 'nvidia.json'), tempDir: path.join(dir, 'temp'), run, available: () => true });
  driver.values.maxFps = 144;
  const saved = await nvidia.change({ exe: 'D:\\G\\g.exe', name: 'G', choices: { sr: 'K', maxFps: '60' } });
  assert.equal(saved.choices.sr, 'K');
  assert.deepEqual(calls, ['read', 'apply', 'elevated', 'read']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'temp')), [], 'the answer file is gone');
  admin = false;
  await nvidia.change({ exe: 'd:\\g\\G.exe', name: 'G', choices: { sr: 'M' } });
  assert.equal((await nvidia.list()).length, 1, 'one game, however its path is written');
  await nvidia.restore(['D:\\G\\g.exe']);
  assert.deepEqual(driver.values, { maxFps: 144 }, 'back to what it was before the first change');
  assert.equal(fs.existsSync(path.join(dir, 'nvidia.json')), false);
  assert.deepEqual(await nvidia.restore(), { restored: [] });
});

test('NVIDIA settings: Smooth Motion on for a game is seen, turned off for that game only, and on again when put back', async () => {
  const dir = temp();
  const driver = { values: { smoothMotion: 1 } };
  const value = (key) => (driver.values[key] === undefined ? { own: false, known: key === 'smoothMotion', value: key === 'smoothMotion' ? 1 : 0 } : { own: true, known: true, value: driver.values[key] });
  const keys = ['smoothMotion', 'smoothMotionApis'];
  const all = () => Object.fromEntries(keys.map((key) => [key, value(key)]));
  const run = async (args) => {
    if (args[0] === 'read') return { code: 0, out: JSON.stringify({ ok: true, profile: 'G', driver: 61742, values: all() }) };
    const before = all();
    for (const pair of args.slice(3)) { const [key, wanted] = pair.split('='); if (key === 'profile') continue; if (wanted === 'default') delete driver.values[key]; else driver.values[key] = Number(wanted); }
    return { code: 0, out: JSON.stringify({ ok: true, games: [{ created: false, before, values: all() }] }) };
  };
  const nvidia = createNvidiaSettings({ helperPath: 'x', recordFile: path.join(dir, 'nvidia.json'), tempDir: path.join(dir, 'temp'), run, available: () => true });
  let now = await nvidia.read('D:\\G\\g.exe');
  assert.equal(now.smoothMotionOn, true);
  assert.equal(now.smoothMotionOffByOptiShade, false);
  await nvidia.change({ exe: 'D:\\G\\g.exe', name: 'G', choices: { smoothMotion: 'blocked' } });
  now = await nvidia.read('D:\\G\\g.exe');
  assert.equal(now.smoothMotionOn, false, 'kept out of this game');
  assert.equal(now.smoothMotionOffByOptiShade, true);
  await nvidia.restore(['D:\\G\\g.exe']);
  now = await nvidia.read('D:\\G\\g.exe');
  assert.equal(now.smoothMotionOn, true, 'on again after putting back');
});

test('the card\'s power limit: only from its minimum to its default, checked with a fresh read', async () => {
  const dir = temp();
  let limit = 600;
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'power') return { code: 0, out: JSON.stringify({ ok: true, cards: [{ index: 0, min: 400, max: 630, default: 600, limit }] }) };
    if (args[0] === 'limit') return { code: 3, out: '{"ok":false}' };
    limit = args[4] === 'default' ? 600 : Number(args[4]);
    fs.writeFileSync(args[1], JSON.stringify({ ok: true, limit }));
    return { code: 0, out: '' };
  };
  const nvidia = createNvidiaSettings({ helperPath: 'x', recordFile: path.join(dir, 'n.json'), tempDir: dir, run, available: () => true });
  assert.equal((await nvidia.setPowerLimit(0, 450))[0].limit, 450);
  assert.equal((await nvidia.setPowerLimit(0, null))[0].limit, 600);
  const before = calls.filter((call) => call.startsWith('elevated')).length;
  for (const watts of [399, 601, 630, 450.5, NaN]) await assert.rejects(nvidia.setPowerLimit(0, watts), /400 to 600/);
  await assert.rejects(nvidia.setPowerLimit(1, 450), /wasn't found/);
  assert.equal(calls.filter((call) => call.startsWith('elevated')).length, before, 'nothing was asked of Windows');
});

test('NVIDIA settings: a declined prompt changes nothing and is said plainly', async () => {
  const dir = temp();
  const run = async (args) => (args[0] === 'read' ? { code: 0, out: JSON.stringify({ ok: true, profile: null, driver: 61742, values: {} }) } : args[0] === 'apply' ? { code: 3, out: '{"ok":false}' } : { code: 4, out: '{"ok":false}' });
  const nvidia = createNvidiaSettings({ helperPath: 'x', recordFile: path.join(dir, 'nvidia.json'), tempDir: dir, run, available: () => true });
  await assert.rejects(nvidia.change({ exe: 'D:\\G\\g.exe', name: 'G', choices: { sr: 'K' } }), /declined/);
  assert.equal((await nvidia.list()).length, 0);
});

test('a part that vanishes while it is put in place is named, and the game is as it was', async () => {
  const exeDir = temp();
  const installer = createInstaller({ dataDir: temp(), allowWrites: async () => null, settleMs: 0 });
  const plan = { loader: { file: 'dxgi.dll' }, mode: 'full', apiName: 'DirectX 12', bitness: 64, menuKey: null };
  const missing = { path: 'OptiShade/Plugins/OptiMFG.asi', kind: 'runtime', role: 'optimfg', source: path.join(temp(), 'gone.asi'), size: 1, sha256: sha('x') };
  const good = item('dxgi.dll', 'loader', 'loader');
  const failed = await installer.install({ gameKey: 'v', gameName: 'G', exeDir, files: [good, missing], plan });
  assert.deepEqual([failed.status, failed.failedRole], ['rolled-back', 'optimfg']);
  assert.ok(!fs.existsSync(path.join(exeDir, 'dxgi.dll')));
  const without = await installer.install({ gameKey: 'v', gameName: 'G', exeDir, files: [good], plan });
  assert.equal(without.status, 'installed');
});

test('a look the user deleted stays deleted on an update, isn\'t a problem, and comes back with Repair', async () => {
  const exeDir = temp();
  const installer = createInstaller({ dataDir: temp(), allowWrites: async () => null, settleMs: 0 });
  const plan = { loader: { file: 'dxgi.dll' }, mode: 'full', apiName: 'DirectX 12', bitness: 64, menuKey: null };
  const look = { ...item('OptiShade/Looks/MyLook.ini', 'Techniques=', 'starting-look'), kind: 'look' };
  const files = [item('dxgi.dll', 'loader', 'loader'), look];
  const request = { gameKey: 'l', gameName: 'G', exeDir, files, plan };
  await installer.install(request);
  const target = path.join(exeDir, 'OptiShade', 'Looks', 'MyLook.ini');
  fs.rmSync(target);
  const state = await installer.verify('l');
  assert.equal(state.healthy, true);
  assert.equal(state.files.find((file) => file.kind === 'look').state, 'deleted');
  assert.equal((await installer.install(request)).status, 'installed');
  assert.equal(fs.existsSync(target), false);
  assert.equal((await installer.repair({ gameKey: 'l', gameName: 'G', files, plan })).status, 'installed');
  assert.equal(fs.existsSync(target), true);
});
