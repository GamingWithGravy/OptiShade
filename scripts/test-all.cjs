'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const reportDir = path.join(projectRoot, 'delete when work is complete', 'test-results');
const reportFile = path.join(reportDir, 'local-systems.json');
const testFiles = [
  'apps/launcher/tests/model.test.cjs',
  'apps/launcher/tests/tour.test.cjs', 'apps/launcher/tests/components-view.test.cjs', 'packages/game-installer/tests/card-options.test.cjs', 'apps/launcher/tests/card-view.test.cjs', 'packages/i18n/tests/i18n.test.cjs',
  'apps/launcher/tests/security.test.cjs',
  'apps/launcher/tests/install-options.test.cjs', 'apps/launcher/tests/install-life.test.cjs', 'apps/launcher/tests/wiring.test.cjs',
  'scripts/tests/check-unannounced.test.cjs',
  'scripts/tests/patch-notes.test.cjs',
  'packages/fusion-engine/tests/engine.test.cjs',
  'packages/local-demo-systems/tests/installer.test.cjs',
  'packages/local-demo-systems/tests/troubleshooter.test.cjs',
  'packages/local-demo-systems/tests/integration.test.cjs',
  'packages/install-core/tests/filesystem-install.test.cjs',
  'packages/package-acquisition/tests/acquisition.test.cjs',
  'packages/game-preflight/tests/preflight.test.cjs',
  'packages/local-test-systems/tests/sandbox-lifecycle.test.cjs',
  'packages/pe-inspect/tests/pe-inspect.test.cjs',
  'packages/game-library/tests/game-library.test.cjs',
  'packages/system-info/tests/system-info.test.cjs',
  'packages/fusion-planner/tests/planner.test.cjs',
  'packages/fusion-planner/tests/card.test.cjs',
  'tests/components/component-manifests.test.cjs',
  'packages/game-installer/tests/game-installer.test.cjs',
  'packages/game-installer/tests/fetched-packs.test.cjs',
  'packages/game-installer/tests/framegen-runtime.test.cjs',
  'packages/game-installer/tests/addons.test.cjs',
  'packages/game-installer/tests/tone-mapper.test.cjs',
  'packages/game-installer/tests/shortcuts.test.cjs',
  'packages/game-installer/tests/effects-library.test.cjs',
  'packages/game-installer/tests/nvidia-runtime.test.cjs',
  'packages/app-update/tests/app-update.test.cjs',
  'packages/game-installer/tests/one-place.test.cjs',
  'packages/game-installer/tests/own-dlss-files.test.cjs',
  'packages/game-installer/tests/neural-model.test.cjs',
  'packages/game-installer/tests/dlss-versions.test.cjs',
  'packages/game-installer/tests/upscaler-libraries.test.cjs',
  'packages/game-installer/tests/dlssg-compat.test.cjs',
  'packages/game-installer/tests/neural-feed.test.cjs',
  'packages/game-installer/tests/xplane-depth.test.cjs',
  'packages/game-installer/tests/headset-view.test.cjs',
  'packages/game-installer/tests/last-session.test.cjs',
  'packages/game-installer/tests/effect-finder.test.cjs',
  'packages/game-installer/tests/component-store.test.cjs',
  'packages/game-installer/tests/folder-access.test.cjs',
  'packages/game-installer/tests/ini-settings.test.cjs',
  'packages/win-tar/tests/win-tar.test.cjs',
  'tests/integration/install-fake-game.test.cjs',
  'packages/troubleshooter-report/tests/report.test.cjs',
  'packages/troubleshooter-report/tests/crash-where.test.cjs',
  'packages/troubleshooter-report/tests/log-package.test.cjs',
  'packages/troubleshooter-report/tests/upload.test.cjs',
  'packages/app-setup/tests/app-setup.test.cjs',
  'packages/previous-release/tests/previous-release.test.cjs',
  'packages/game-installer/tests/independence.test.cjs',
  'packages/game-library/tests/art-play.test.cjs',
];
const startedAt = new Date();
// What the tests put in a temporary folder goes here, not in the PC's own, and is cleared.
const tempDir = path.join(projectRoot, 'delete when work is complete', 'test-temp');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
const env = { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir };
const testRun = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...testFiles], {
  env,
  cwd: projectRoot,
  encoding: 'utf8',
});
const testOutput = `${testRun.stdout || ''}${testRun.stderr || ''}`;
const readCount = (label) => {
  const match = testOutput.match(new RegExp(`# ${label} (\\d+)`));
  return match ? Number(match[1]) : 0;
};
const testSummary = {
  tests: readCount('tests'),
  pass: readCount('pass'),
  fail: readCount('fail'),
  cancelled: readCount('cancelled'),
  skipped: readCount('skipped'),
};
const buildRun = spawnSync(process.execPath, [path.join(__dirname, 'build-local.cjs')], {
  cwd: projectRoot,
  encoding: 'utf8',
});
const finishedAt = new Date();
const report = {
  stages: [1, 2, 3, 4, 5, 7],
  module: 'local-testing-sandbox',
  startedAt: startedAt.toISOString(),
  finishedAt: finishedAt.toISOString(),
  durationMs: finishedAt - startedAt,
  commands: [`node --test --test-reporter=tap ${testFiles.join(' ')}`, 'node scripts/build-local.cjs'],
  tests: testSummary,
  testExitCode: testRun.status,
  buildExitCode: buildRun.status,
  evidence: 'file-backed E: sandbox and in-memory fixtures only; no real game, hardware, or native compatibility validation',
  testOutput,
  buildOutput: `${buildRun.stdout || ''}${buildRun.stderr || ''}`,
};

fs.mkdirSync(reportDir, { recursive: true });
fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ...report, testOutput: undefined, buildOutput: undefined, reportFile }, null, 2));
if (testRun.status !== 0 || buildRun.status !== 0 || testSummary.fail !== 0 || testSummary.pass !== testSummary.tests) process.exitCode = 1;
