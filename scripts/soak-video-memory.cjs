'use strict';

// Developer-only: does OptiShade keep video memory it no longer needs? Runs the plain DirectX 12 test window
// for a few thousand frames, resizing its swap chain every 120 frames (as moving a game between monitors or
// changing its window size does), and reads the process's own video memory after each resize. Once without
// OptiShade, once with Fusion Engine and Image Effects beside it as in a real install, then compares how much
// each grew. Nothing here is shipped, and no game is touched.
//
//   node scripts/soak-video-memory.cjs [--frames 6000] [--skip-build]
//
// Results: delete when work is complete/harness/video-memory/result.json

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildFileSet } = require('@optishade/game-installer');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const runtimesDir = path.join(cleanupRoot, 'runtime-builds');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const testRoot = path.join(cleanupRoot, 'harness', 'video-memory');
const buildDir = path.join(cleanupRoot, 'native-build', 'fusion-test-window');
const args = process.argv.slice(2);
const frames = Number(args[args.indexOf('--frames') + 1]) || 6000;
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };

function run(command, list, options = {}) {
  const result = spawnSync(command, list, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status}):\n${`${result.stdout}\n${result.stderr}`.slice(-3000)}`);
  return result.stdout;
}

if (!args.includes('--skip-build')) {
  run('cmake', ['-S', path.join(projectRoot, 'native', 'ingame-ui-harness'), '-B', buildDir, '-G', 'Visual Studio 17 2022', '-A', 'x64']);
  run('cmake', ['--build', buildDir, '--config', 'Release', '--target', 'OptiShadeFusionTest12', '--', '/m', '/nologo', '/verbosity:minimal']);
}

function soak(name, withOptiShade) {
  const dir = path.join(testRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(buildDir, 'Release', 'OptiShadeFusionTest12.exe'), path.join(dir, 'OptiShadeFusionTest12.exe'));
  // The DirectX 12 runtime the window asks for (as a game that ships its own), the same in both runs.
  fs.mkdirSync(path.join(dir, 'D3D12'), { recursive: true });
  fs.copyFileSync(path.join(cleanupRoot, 'harness', 'fusion-dx12', 'D3D12', 'D3D12Core.dll'), path.join(dir, 'D3D12', 'D3D12Core.dll'));
  if (withOptiShade) {
    const plan = { status: 'ready', mode: 'full', bitness: 64, apiName: 'DirectX 12', loader: { file: 'dxgi.dll' }, components: {} };
    const files = buildFileSet(plan, { runtimesDir, fetchedPacksDir: path.join(cleanupRoot, 'component-downloads', 'effect-packs'), components: { optimfg: false, imageEffects: true } });
    for (const file of files) {
      const target = path.join(dir, ...file.path.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (file.content) fs.writeFileSync(target, file.content);
      else fs.copyFileSync(file.source, target);
    }
  }
  const out = run(path.join(dir, 'OptiShadeFusionTest12.exe'), [String(frames + 60), 'resize-loop'], { cwd: dir, timeout: 15 * 60 * 1000 });
  const samples = [...out.matchAll(/resize (\d+): video memory ([\d.]+) MB/g)].map((match) => Number(match[2]));
  if (samples.length < 6) throw new Error(`${name}: too few samples:\n${out.slice(-2000)}`);
  // The first few resizes settle caches; growth is measured after them.
  const settled = samples.slice(3);
  return { samples, first: settled[0], last: settled[settled.length - 1], growthMB: Number((settled[settled.length - 1] - settled[0]).toFixed(1)), peak: Math.max(...samples) };
}

const result = { frames, at: new Date().toISOString(), without: soak('without', false), with: soak('with', true) };
fs.mkdirSync(testRoot, { recursive: true });
fs.writeFileSync(path.join(testRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(`Without OptiShade: ${result.without.first} MB -> ${result.without.last} MB (${result.without.growthMB} MB over ${result.without.samples.length} resizes)`);
console.log(`With OptiShade:    ${result.with.first} MB -> ${result.with.last} MB (${result.with.growthMB} MB over ${result.with.samples.length} resizes)`);
