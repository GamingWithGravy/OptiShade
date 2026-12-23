'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const reportDir = path.join(projectRoot, 'delete when work is complete', 'test-results');
const reportFile = path.join(reportDir, 'local-systems.json');
// Every *.test.cjs of the project's own: found, not listed, so a new one can't be left out.
const testFiles = ['apps', 'packages', 'scripts', 'tests'].flatMap((folder) => fs.readdirSync(path.join(projectRoot, folder), { recursive: true })
  .map((name) => `${folder}/${String(name).replace(/\\/g, '/')}`))
  .filter((name) => name.endsWith('.test.cjs') && !name.includes('/node_modules/'))
  .sort();
const startedAt = new Date();
// What the tests put in a temporary folder goes here, not in the PC's own, and is cleared.
const tempDir = path.join(projectRoot, 'delete when work is complete', 'test-temp');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
// Nor may a test reach the PC's own app data (the uninstall tests remove from there).
const env = { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, LOCALAPPDATA: path.join(tempDir, 'Local'), APPDATA: path.join(tempDir, 'Roaming') };
for (const dir of [env.LOCALAPPDATA, env.APPDATA]) fs.mkdirSync(dir, { recursive: true });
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
