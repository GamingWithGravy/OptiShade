'use strict';

// X-Plane 12's own depth and camera: its own path, off unless chosen, and nothing else changes with it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildFileSet } = require('../src/file-set.cjs');
const { applyIniSettings } = require('../src/ini-settings.cjs');
const { findLeftovers } = require('../src/run-leftovers.cjs');
const { planGame } = require('../../fusion-planner/src/index.cjs');

function runtimes() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-xplane-'));
  for (const file of ['upscaling-runtime/64/OptiShadeFusion.dll', 'effects-runtime/64/OptiShadeEffects64.dll', 'ingame-ui/64/OptiShadeMenu.dll', 'ingame-ui/64/OptiShade.addon64', 'nr-feeder/OptiShadeNeuralFeed.addon64', 'nr-feeder/DLSS5_Feed.fx', 'xplane/win.xpl']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), file);
  }
  return dir;
}

const PLAN = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, vulkanPresent: true, components: { neuralFeed: { state: 'available' }, xplane: { state: 'available' } } };
const PLUGIN = 'Resources/plugins/OptiShadeXPlane/64/win.xpl';

test('X-Plane depth: only its plugin and its settings (depth, and depth and motion in use) are added, nothing else changes', () => {
  const runtimesDir = runtimes();
  const components = { imageEffects: true, neuralFeed: true, includedLooks: [] };
  const off = buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components });
  const on = buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components: { ...components, xplane: true } });
  assert.ok(!off.some((file) => file.path === PLUGIN));
  assert.equal(on.find((file) => file.path === PLUGIN).role, 'xplane-camera');
  const text = (files) => String(files.find((file) => file.path === 'OptiShade/Fusion.ini').content);
  assert.doesNotMatch(text(off), /XPlane/);
  assert.equal(text(on).replace('[XPlane]\r\nDepth=true\r\nFeed=false\r\n\r\n', ''), text(off));
  const same = (files) => files.filter((file) => ![PLUGIN, 'OptiShade/Fusion.ini'].includes(file.path)).map(({ path: name, sha256 }) => [name, sha256]);
  assert.deepEqual(same(on), same(off));
});

test('X-Plane depth: not in any other game, even when asked for', () => {
  const runtimesDir = runtimes();
  const files = buildFileSet({ ...PLAN, components: { neuralFeed: { state: 'available' } } }, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true, neuralFeed: true, xplane: true } });
  assert.ok(!files.some((file) => file.path === PLUGIN));
  assert.doesNotMatch(String(files.find((file) => file.path === 'OptiShade/Fusion.ini').content), /XPlane/);
});

test('X-Plane depth: taken out again, its setting goes back and the rest stays', () => {
  const runtimesDir = runtimes();
  const file = buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true } }).find((item) => item.path === 'OptiShade/Fusion.ini');
  const setting = file.settings.find((item) => item.section === 'XPlane' && item.key === 'Depth');
  assert.equal(setting.update('true'), 'auto');
  // With the part in, depth and motion are ready but off until the player turns them on; the menu's own switch is the
  // user's (kept when set); without the part, it goes back too.
  const chosen = buildFileSet(PLAN, { runtimesDir, effectsLibraryDir: runtimesDir, components: { imageEffects: true, xplane: true } }).find((item) => item.path === 'OptiShade/Fusion.ini');
  const feed = chosen.settings.find((item) => item.section === 'XPlane' && item.key === 'Feed');
  assert.equal(feed.update(null), 'false');
  assert.equal(feed.update('true'), 'true', 'the player switched it on in the menu');
  assert.equal(file.settings.find((item) => item.section === 'XPlane' && item.key === 'Feed').update('true'), 'auto');
  assert.equal(setting.update(null), null, 'never written where it was never chosen');
  const text = applyIniSettings(['[XPlane]', 'Depth=true', '[DlssNr]', 'Style=3', ''].join('\r\n'), [setting]);
  assert.match(text, /Depth *= *auto/);
  assert.match(text, /Style=3/);
});

test('X-Plane depth: offered for X-Plane 12 only and never ticked by itself', () => {
  const game = (extra) => ({ id: 'g', name: 'G', exePath: 'E:/X-Plane 12/X-Plane.exe', exeConfirmed: true, bitness: 64, api: { primary: 'vulkan' }, features: {}, loaders: { slots: [], companions: [] }, ...extra });
  const system = { hasNvidiaRtx: true, bestRtxSeries: 50 };
  const offer = planGame(game({ knownGameId: 'xplane12' }), system).components.xplane;
  assert.equal(offer.state, 'available');
  assert.equal(offer.detail, 'opt-in');
  assert.equal(planGame(game({}), system).components.xplane, undefined);
  assert.equal(planGame(game({ knownGameId: 'xplane12', api: { primary: 'dx12' } }), system).components.xplane, undefined);
});

test('X-Plane depth: its log and pictures go with an uninstall, other files stay', async () => {
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-xplane-game-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade', 'XPlane'), { recursive: true });
  for (const name of ['OptiShade/XPlane.log', 'OptiShade/XPlane/depth-1-1.bmp', 'OptiShade/XPlane/mine.bmp', 'OptiShade/mine.txt']) fs.writeFileSync(path.join(exeDir, name), 'x');
  const found = await findLeftovers({ exeDir, parts: { core: true } });
  assert.deepEqual(found.sort(), ['OptiShade/XPlane.log', 'OptiShade/XPlane/depth-1-1.bmp']);
});
