'use strict';

// Runs the native unit tests that need nothing but themselves: which picture is which eye, other headset layers,
// frame pacing, the menu's widgets, every
// control of the whole menu (clicked, reverted, saved), the power guard and hooks placed from two threads. They are built by the native builds (headset-view,
// ingame-ui harness, power-test, hook-test); one that isn't built here is named and skipped, never counted as passed.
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
  const result = spawnSync(exe, [], { encoding: 'utf8', timeout: 120_000, windowsHide: true, cwd: path.dirname(exe) });
  const ok = result.status === 0;
  if (!ok) failed += 1;
  const last = String(result.stdout || '').trim().split(/\r?\n/).pop();
  console.log(`${ok ? 'passed ' : 'FAILED '}  ${relative}${last ? `: ${last}` : ''}`);
  if (!ok) console.log(String(result.stdout || '').split(/\r?\n/).filter((line) => /FAIL/.test(line)).join('\n'));
}
console.log(`${TESTS.length - failed - skipped} passed, ${failed} failed, ${skipped} not built`);
process.exit(failed ? 1 : 0);
