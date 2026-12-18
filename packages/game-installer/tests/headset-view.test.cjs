'use strict';

// The headset view: it comes with OptiMFG, and nothing else changes with it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildFileSet } = require('../src/file-set.cjs');
const { findLeftovers } = require('../src/run-leftovers.cjs');
const { readHeadsetLog } = require('../src/headset-log.cjs');
const { planGame } = require('../../fusion-planner/src/index.cjs');

function runtimes() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-headset-'));
  for (const file of ['upscaling-runtime/64/OptiShadeFusion.dll', 'effects-runtime/64/OptiShadeEffects64.dll', 'ingame-ui/64/OptiShadeMenu.dll', 'ingame-ui/64/OptiShade.addon64', 'headset-view/OptiShadeView.asi', 'headset-view/view.json']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), file);
  }
  return dir;
}

const PLAN = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: { headset: { state: 'available' } } };
const OWN = ['OptiShade/Plugins/OptiShadeView.asi', 'OptiShade/Plugins/View/view.json', 'OptiShade/View.ini'];

test('headset view: only its three files and the plugin switch are added, nothing else changes', () => {
  const runtimesDir = runtimes();
  const make = (headset) => buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true, includedLooks: [], ...(headset === undefined ? {} : { headset }) } });
  const off = make(undefined);
  const on = make(true);
  assert.deepEqual(make(false).map((file) => file.path), off.map((file) => file.path));
  assert.ok(!off.some((file) => OWN.includes(file.path)));
  assert.deepEqual(on.filter((file) => ['headset-view', 'headset-settings'].includes(file.role)).map((file) => file.path), OWN);
  const own = on.find((file) => file.path === 'OptiShade/View.ini');
  assert.match(String(own.content), /\[Check\]\r\nEyes=1\r\nSeconds=10/);
  assert.ok(own.kind === 'config' && !own.managed, 'the user\'s own changes to it stay');
  const ini = (files) => String(files.find((file) => file.path === 'OptiShade/Fusion.ini').content);
  assert.match(ini(off), /LoadAsiPlugins=false/);
  assert.equal(ini(on).replace('LoadAsiPlugins=true', 'LoadAsiPlugins=false'), ini(off));
  const same = (files) => files.filter((file) => ![...OWN, 'OptiShade/Fusion.ini'].includes(file.path)).map(({ path: name, sha256 }) => [name, sha256]);
  assert.deepEqual(same(on), same(off));
});

test('headset view: taken out again, plugins are off again where nothing else needs them', () => {
  const runtimesDir = runtimes();
  const ini = buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true } }).find((file) => file.path === 'OptiShade/Fusion.ini');
  assert.equal(ini.settings.find((item) => item.section === 'Plugins' && item.key === 'LoadAsiPlugins').update('true'), 'false');
});

test('headset view: comes with OptiMFG in 64-bit Fusion Engine games, and isn\'t offered where OptiMFG can\'t go', () => {
  const game = (extra) => ({ exeConfirmed: true, bitness: 64, api: { primary: 'dx12' }, features: {}, loaders: { slots: [], companions: [] }, ...extra });
  const rtx50 = { hasNvidiaRtx: true, bestRtxSeries: 50, headsetView: true };
  const offer = planGame(game({ features: { dlss: true, dlssFrameGeneration: true } }), rtx50).components.headset;
  assert.deepEqual([offer.state, offer.detail], ['available', 'with-optimfg']);
  const noMfg = planGame(game({}), { headsetView: true });
  assert.notEqual(noMfg.components.optimfg.state, 'available');
  assert.equal(noMfg.components.headset.state, 'unavailable');
  assert.equal(planGame(game({ bitness: 32 }), { headsetView: true }).components.headset, undefined);
  // A build without its files (every build while VR is out): not offered, said on its card only (the notice about VR is
  // the team's message on Home, not a note on every game), and it can't be put in.
  const noVr = planGame(game({}), {});
  const later = noVr.components.headset;
  assert.deepEqual([later.state, later.detail], ['unavailable', 'not-for-vr']);
  assert.match(later.reason, /^Not for VR yet/);
  assert.ok(!noVr.notes.includes(later.reason));
  const runtimesDir = runtimes();
  assert.ok(!buildFileSet({ ...PLAN, components: { headset: later } }, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true, headset: true } }).some((file) => /^headset/.test(file.role)));
});

test('headset view: what its log says about the look', async () => {
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-headset-log-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  const said = async (text) => {
    fs.writeFileSync(path.join(exeDir, 'OptiShade', 'View.log'), text);
    return (await readHeadsetLog(exeDir)).look;
  };
  assert.equal(await said('08:00:00.000    the look: in 90 frames of 100\r\n08:00:10.000    the look: in 990 frames of 1000\r\n'), 'look in 99% of the frames');
  assert.equal(await said("08:00:00.000  The look isn't shown in the headset: Image Effects aren't in this game. The game's own pictures are.\r\n"), "look not shown: Image Effects aren't in this game");
  assert.equal(await said('08:00:00.000  Session: DirectX 12, result 0\r\n'), null);
  const made = async (text) => {
    fs.writeFileSync(path.join(exeDir, 'OptiShade', 'View.log'), text);
    return (await readHeadsetLog(exeDir)).frames;
  };
  assert.equal(await made("08:00:00.000    frames in the headset: 450 made, 449 of the game's, 1 shown again, 0 made ones left out so far, 0 refused; 1.40 ms of the card each\r\n"), "frames: 45 made and 45 of the game's a second");
  assert.equal(await made("08:00:00.000  No frames are made in the headset: the game's device is too old. The game's own pictures are shown.\r\n"), "no frames made: the game's device is too old");
});

test('headset view: its log goes with an uninstall', async () => {
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-headset-game-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  for (const name of ['View.log', 'View.running', 'View.looks', 'View.frames', 'OptiShadeEffectsVR.ini', 'mine.log.txt']) fs.writeFileSync(path.join(exeDir, 'OptiShade', name), 'x');
  assert.deepEqual((await findLeftovers({ exeDir, parts: { core: true } })).sort(), ['OptiShade/OptiShadeEffectsVR.ini', 'OptiShade/View.frames', 'OptiShade/View.log', 'OptiShade/View.looks', 'OptiShade/View.running']);
});

test('headset view: its log is read as it is, and nothing is guessed', async () => {
  const { readHeadsetLog } = require('../src/headset-log.cjs');
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-headset-log-'));
  assert.equal(await readHeadsetLog(exeDir), null);
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  const file = path.join(exeDir, 'OptiShade', 'View.log');
  fs.writeFileSync(file, '10:00:00.000  Runtime: Stand-in 1.2.3\r\n');
  assert.deepEqual({ ...(await readHeadsetLog(exeDir)), at: '' }, { at: '', runtime: 'Stand-in 1.2.3', graphics: null, eyes: null, fps: null, depth: false, check: null, look: null, frames: null });
  fs.writeFileSync(file, ['10:00:00.000  Runtime: Stand-in 1.2.3', '10:00:00.000  Session: DirectX 12, result 0', '10:00:01.000  Frame 1 is made of: blend 1', '    layer 0: projection, flags 0, 2 views',
    '      view 0: chain 1 layer 0 at 0,0 2496x2688, depth 0.00 to 1.00, near 0.100 far 10000.0: chain 2 layer 0 at 0,0 2496x2688',
    '10:00:10.000  Last 10 seconds: 45.0 frames a second, the headset', '10:00:20.000  Last 10 seconds: 59.7 frames a second, the headset'].join('\n'));
  assert.deepEqual({ ...(await readHeadsetLog(exeDir)), at: '' }, { at: '', runtime: 'Stand-in 1.2.3', graphics: 'DirectX 12', eyes: '2496x2688', fps: 59.7, depth: true, check: null, look: null, frames: null });
  const said = async (line) => { fs.writeFileSync(file, line); return (await readHeadsetLog(exeDir)).check; };
  assert.equal(await said('10:00:01.000  Check done: 380 pictures copied, 0 left out, 0 failed; 0.159 ms of the card each (longest 1.295), 0.103 ms of the game\'s thread; 6 copies of 153 MB'), 'eye copies work (0.159 ms)');
  assert.equal(await said('10:00:01.000  Check done: 0 pictures copied, 0 left out, 12 failed, not enough of the card\'s memory: 15000 of 15200 MB in use; 0.000 ms of the card each'), 'eye copies: not enough of the card\'s memory: 15000 of 15200 MB in use');
  assert.equal(await said('x  The check of the eyes\' pictures needs DirectX 12 for now'), 'eye check needs DirectX 12');
  assert.equal(await said('x  The check of the eyes\' pictures is left out: the last one didn\'t end. It runs again next time.'), 'eye check left out this time');
});

test('headset view: a game that still has it is due an update that takes it out, in a build without it', async () => {
  const { createUpdateCheck } = require('../src/index.cjs');
  const runtimesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-novr-'));
  const check = await createUpdateCheck({ runtimesDir, fetchedRuntimesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-novr-fetched-')) });
  const receipt = { mode: 'full', files: [{ path: 'OptiShade/Plugins/OptiShadeView.asi', role: 'headset-view', sha256: 'a'.repeat(64) }] };
  assert.deepEqual(check(receipt), ["Headset view (taken out: OptiShade isn't for VR yet)"]);
  assert.deepEqual(check({ mode: 'full', files: [] }), []);
});
