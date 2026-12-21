'use strict';

// Builds the OptiShade in-game menu add-on (native/ingame-ui) for 64- and
// 32-bit games with CMake and the Visual Studio 2022 Build Tools. Output goes
// to "delete when work is complete/runtime-builds/ingame-ui/<bits>/". The 64-bit
// build also makes OptiShadeMenu.dll, the same menu drawn by Fusion Engine.
//
//   node scripts/build-ingame-ui.cjs

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
// The in-game menu's translation tables, made from the language files before every build.
require('./i18n-native.cjs').generate();

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const sourceDir = path.join(projectRoot, 'native', 'ingame-ui');
const effectsSource = path.join(cleanupRoot, 'component-sources', 'effects-runtime');
const fusionSource = path.join(cleanupRoot, 'component-sources', 'upscaling-runtime', 'OptiScaler');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };

function run(args) {
  const result = spawnSync('cmake', args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).filter((line) => /error|warning C4/i.test(line));
    throw new Error(`cmake ${args[0]} failed:\n${lines.slice(0, 40).join('\n') || result.stdout.slice(-3000)}`);
  }
  return result.stdout;
}

if (!fs.existsSync(path.join(effectsSource, 'include', 'reshade.hpp'))) {
  console.error('Effects runtime source not fetched. Run scripts/fetch-component-sources.cjs first.');
  process.exit(1);
}
fs.mkdirSync(tempRoot, { recursive: true });

const results = [];
for (const [arch, bits] of [['x64', 64], ['Win32', 32]]) {
  const buildDir = path.join(cleanupRoot, 'native-build', 'ingame-ui', String(bits));
  const outDir = path.join(cleanupRoot, 'runtime-builds', 'ingame-ui', String(bits));
  console.log(`[ingame-ui ${bits}-bit]`);
  run(['-S', sourceDir, '-B', buildDir, '-G', 'Visual Studio 17 2022', '-A', arch, `-DEFFECTS_RUNTIME_SOURCE=${effectsSource}`,
    `-DFUSION_ENGINE_SOURCE=${bits === 64 ? fusionSource : ''}`]);
  const output = run(['--build', buildDir, '--config', 'Release', '--clean-first', '--', '/m', '/nologo', '/verbosity:minimal']);
  const warnings = output.split(/\r?\n/).filter((line) => /warning/i.test(line));
  fs.mkdirSync(outDir, { recursive: true });
  const names = bits === 64 ? [`OptiShade.addon${bits}`, 'OptiShadeMenu.dll'] : [`OptiShade.addon${bits}`];
  for (const name of names) {
    const built = path.join(buildDir, 'Release', name);
    fs.copyFileSync(built, path.join(outDir, name));
    const bytes = fs.readFileSync(built);
    results.push({ file: name, bits, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), warnings: warnings.length });
    console.log(`  ${name}  ${bytes.length} bytes  ${results.at(-1).sha256}  (${warnings.length} warnings)`);
  }
  for (const line of warnings.slice(0, 15)) console.log(`    ${line.trim()}`);
}
// OptiShade's own effect for looks in HDR10, installed with Image Effects.
const hdrSteps = path.join(cleanupRoot, 'runtime-builds', 'ingame-ui', 'OptiShade_HDR10.fx');
fs.copyFileSync(path.join(sourceDir, 'shaders', 'OptiShade_HDR10.fx'), hdrSteps);
// Dated now, as the menu files are (a copy keeps the source file's own date).
fs.utimesSync(hdrSteps, new Date(), new Date());
fs.writeFileSync(path.join(cleanupRoot, 'test-results', 'ingame-ui-build.json'), `${JSON.stringify({ builtAt: new Date().toISOString(), results }, null, 2)}\n`);
