'use strict';

// Runs the native unit tests that need nothing but themselves: which picture is which eye, other headset layers,
// frame pacing, the menu's widgets, every
// control of the whole menu (clicked, reverted, saved), the power guard, dark scenes on the software renderer, hooks placed from two threads, and Image Effects on a queue it never saw. They are built by the native builds (headset-view,
// ingame-ui harness, power-test, hook-test, fusion-test-window); one that isn't built here is named and skipped, never counted as passed.
// The ones that need a VR runtime or a frame generation DLL beside them (VrTest, FramesTest, MakerTest) stay manual.
//
//   node scripts/test-native.cjs

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const buildRoot = path.join(__dirname, '..', 'delete when work is complete', 'native-build');
const TESTS = [
  'ingame-ui-fusion-harness/Release/WidgetsTest.exe',
  'ingame-ui-fusion-harness/Release/MenuTest.exe',
  'ingame-ui-fusion-harness/Release/MfgGuardTest.exe',
  'ingame-ui-fusion-harness/Release/NoticeTest.exe',
  'power-test/Release/PowerTest.exe',
  'power-test/Release/NightTest.exe',
  'hook-test/Release/HookTest.exe',
  'hook-test/Release/TurnTest.exe',
];

let failed = 0;
let skipped = 0;
for (const relative of TESTS) {
  const exe = path.join(buildRoot, ...relative.split('/'));
  if (!fs.existsSync(exe)) {
    console.log(`skipped  ${relative} (not built on this PC)`);
    skipped += 1;
    continue;
  }
  // In its own folder: what a test writes (the menu's imgui.ini) stays beside it, never in the project.
  const result = spawnSync(exe, [], { encoding: 'utf8', timeout: 300_000, windowsHide: true, cwd: path.dirname(exe) });
  const last = String(result.stdout || '').trim().split(/\r?\n/).pop();
  // The menu test counts only with its own total: one that ended early (a leftover build) is no pass.
  const ok = result.status === 0 && (!relative.endsWith('MenuTest.exe') || /^\d+ checks, 0 failed$/.test(last));
  if (!ok) failed += 1;
  console.log(`${ok ? 'passed ' : 'FAILED '}  ${relative}${last ? `: ${last}` : ''}`);
  if (!ok) console.log(String(result.stdout || '').split(/\r?\n/).filter((line) => /FAIL/.test(line)).join('\n'));
}
// Image Effects on a swap chain shown with a queue it never saw (the built effects runtime, on Windows' software renderer:
// no graphics card is used). The look adds a quarter to a black picture, so the picture says whether it was drawn, once.
const queueTest = path.join(buildRoot, 'fusion-test-window', 'Release', 'OptiShadeQueueTest.exe');
const effects = path.join(buildRoot, '..', 'runtime-builds', 'effects-runtime', '64', 'OptiShadeEffects64.dll');
const QUEUES = ['own', 'outside', 'joined', 'again', 'thread'];
const queuesReady = fs.existsSync(queueTest) && fs.existsSync(effects);
for (const mode of QUEUES) {
  if (!queuesReady) {
    console.log(`skipped  OptiShadeQueueTest ${mode} (not built on this PC)`);
    skipped += 1;
    continue;
  }
  const dir = path.join(buildRoot, 'queue-test', mode);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'Shaders'), { recursive: true });
  fs.copyFileSync(queueTest, path.join(dir, 'OptiShadeQueueTest.exe'));
  fs.copyFileSync(effects, path.join(dir, 'dxgi.dll'));
  fs.writeFileSync(path.join(dir, 'Shaders', 'AddQuarter.fx'), [
    'uniform int none = 0;',
    'void VS(uint id : SV_VertexID, out float4 p : SV_Position) { p = float4(id == 2 ? 3.0 : -1.0, id == 1 ? 3.0 : -1.0, 0, 1); }',
    'float4 PS(float4 p : SV_Position) : SV_Target { return float4(0.25, 0.25, 0.25, 1); }',
    'technique AddQuarter { pass { VertexShader = VS; PixelShader = PS; BlendEnable = true; SrcBlend = ONE; DestBlend = ONE; } }', ''].join('\n'));
  fs.writeFileSync(path.join(dir, 'Look.ini'), 'Techniques=AddQuarter@AddQuarter.fx\nTechniqueSorting=AddQuarter@AddQuarter.fx\n');
  fs.writeFileSync(path.join(dir, 'OptiShadeEffects.ini'), '[GENERAL]\nEffectSearchPaths=.\\Shaders\nTextureSearchPaths=.\\Shaders\nPresetPath=.\\Look.ini\n[OVERLAY]\nTutorialProgress=4\n');
  const result = spawnSync(path.join(dir, 'OptiShadeQueueTest.exe'), [mode], { encoding: 'utf8', timeout: 60_000, cwd: dir });
  const ok = result.status === 0;
  if (!ok) failed += 1;
  console.log(`${ok ? 'passed ' : 'FAILED '}  OptiShadeQueueTest ${String(result.stdout || '').trim().replace(/\r?\n/g, ', ')}`);
}
console.log(`${TESTS.length + QUEUES.length - failed - skipped} passed, ${failed} failed, ${skipped} not built`);
process.exit(failed ? 1 : 0);
