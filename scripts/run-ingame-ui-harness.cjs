'use strict';

// Developer-only: shows the OptiShade in-game menu in the effects runtime's
// stand-alone test window (no game needed) and saves a screenshot of every
// menu page. Nothing here is shipped.
//
//   node scripts/run-ingame-ui-harness.cjs [--api d3d11|d3d12|vulkan|opengl] [--skip-build] [--with-addon <file>]
//
// --with-addon puts another add-on beside OptiShade's (one the menu lists under Your add-ons when loaded).
//
// Screenshots: delete when work is complete/harness/ingame-ui/OptiShade/Screenshots/

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { applyPatches, msbuild, sourcesRoot, tempRoot } = require('./build-runtimes.cjs');
const { buildFileSet } = require('@optishade/game-installer');
// The in-game menu's translation tables, made from the language files before every build.
require('./i18n-native.cjs').generate();

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const harnessDir = path.join(cleanupRoot, 'harness', 'ingame-ui');
const optishadeDir = path.join(harnessDir, 'OptiShade');
const args = process.argv.slice(2);
const api = args.includes('--api') ? args[args.indexOf('--api') + 1] : 'd3d11';
const skipBuild = args.includes('--skip-build');
const extraAddon = args.includes('--with-addon') ? args[args.indexOf('--with-addon') + 1] : null;

function step(text) {
  console.log(`\n== ${text}`);
}

function buildTestHost() {
  // The Debug App configuration is the one built with add-on support and the UI.
  step('Building the effects runtime test window (Debug App, x64)');
  const source = path.join(sourcesRoot, 'effects-runtime');
  applyPatches('effects-runtime', source);
  // Built through the solution so its libraries use their own Release configuration.
  msbuild(path.join(source, 'ReShade.sln'), {
    Configuration: 'Debug App',
    Platform: '64-bit',
    PreBuildEventUseInBuild: 'false',
    PostBuildEventUseInBuild: 'false',
  }, 'test-host');
  const built = ['bin/x64/Debug App/ReShade64.exe', 'bin/64-bit/Debug App/ReShade64.exe'].map((rel) => path.join(source, rel)).find((file) => fs.existsSync(file));
  if (!built) throw new Error('Test window build output not found.');
  const target = path.join(cleanupRoot, 'native-build', 'test-host', 'ReShade64.exe');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(built, target);
  return target;
}

function buildHarnessAddon() {
  step('Building the screenshot-tour build of the OptiShade menu');
  const buildDir = path.join(cleanupRoot, 'native-build', 'ingame-ui-harness');
  const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };
  for (const command of [
    ['-S', path.join(projectRoot, 'native', 'ingame-ui'), '-B', buildDir, '-G', 'Visual Studio 17 2022', '-A', 'x64',
      `-DEFFECTS_RUNTIME_SOURCE=${path.join(sourcesRoot, 'effects-runtime')}`, '-DOPTISHADE_HARNESS=ON'],
    ['--build', buildDir, '--config', 'Release', '--', '/m', '/nologo', '/verbosity:minimal'],
  ]) {
    const result = spawnSync('cmake', command, { env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`cmake failed:\n${result.stdout.slice(-3000)}`);
  }
  return path.join(buildDir, 'Release', 'OptiShade.addon64');
}

function layoutHarness(hostExe, addon) {
  step('Setting up the test folder');
  fs.rmSync(harnessDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(optishadeDir, 'Shaders'), { recursive: true });
  fs.mkdirSync(path.join(optishadeDir, 'Looks'), { recursive: true });
  fs.copyFileSync(hostExe, path.join(harnessDir, 'OptiShadeTestHost.exe'));
  fs.copyFileSync(addon, path.join(optishadeDir, 'OptiShade.addon64'));
  if (extraAddon) fs.copyFileSync(extraAddon, path.join(optishadeDir, path.basename(extraAddon)));
  fs.copyFileSync(path.join(projectRoot, 'native', 'ingame-ui-harness', 'Shaders', 'OptiShadeTest.fx'), path.join(optishadeDir, 'Shaders', 'OptiShadeTest.fx'));

  // The same settings files a real install writes (effects-only plan).
  const plan = { status: 'ready', mode: 'effects', bitness: 64, loader: { file: 'dxgi.dll' }, components: {} };
  const files = buildFileSet(plan, { runtimesDir: path.join(cleanupRoot, 'runtime-builds') });
  // The real effect packs and starting look, so the run also proves the shipped shaders compile.
  for (const file of files.filter((item) => item.role.startsWith('effect-pack:'))) {
    fs.mkdirSync(path.dirname(path.join(harnessDir, file.path)), { recursive: true });
    fs.copyFileSync(file.source, path.join(harnessDir, file.path));
  }
  for (const file of files.filter((item) => item.kind === 'config' || item.kind === 'look')) {
    if (file.role !== 'effects-settings') {
      fs.writeFileSync(path.join(harnessDir, file.path), process.env.HARNESS_NO_EFFECTS && file.kind === 'look' ? 'Techniques=\r\n' : file.content);
      continue;
    }
    // Test-only: name each picture after the page it shows.
    const text = file.content.toString('utf8').replace('KeyScreenshot=0,0,0,0', 'KeyScreenshot=44,0,0,0').replace('SavePath=.\\Snapshots', 'SavePath=.\\Screenshots\r\nFileNaming=%BeforeAfter%');
    if (!text.includes('FileNaming=')) throw new Error('Effects settings no longer set a snapshot folder.');
    // Only OptiShade's own settings file, exactly as in a game: the runtime must read it (patch 0003).
    fs.writeFileSync(path.join(harnessDir, file.path), text);
  }
}

function runHarness() {
  step(`Running the test window (${api}); the menu tours its pages and closes`);
  const exe = path.join(harnessDir, 'OptiShadeTestHost.exe');
  return new Promise((resolve) => {
    const child = spawn(exe, [`-${api}`], { cwd: harnessDir, windowsHide: false });
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

(async () => {
  const hostExe = path.join(cleanupRoot, 'native-build', 'test-host', 'ReShade64.exe');
  const addon = path.join(cleanupRoot, 'native-build', 'ingame-ui-harness', 'Release', 'OptiShade.addon64');
  if (!skipBuild || !fs.existsSync(hostExe)) buildTestHost();
  if (!skipBuild || !fs.existsSync(addon)) buildHarnessAddon();
  layoutHarness(hostExe, addon);
  const code = await runHarness();
  const shotsDir = path.join(optishadeDir, 'Screenshots');
  const shots = fs.existsSync(shotsDir) ? fs.readdirSync(shotsDir) : [];
  console.log(`\nTest window exited with ${code}. Screenshots (${shots.length}):`);
  for (const shot of shots) console.log(`  ${path.join(shotsDir, shot)}`);
  const logs = fs.readdirSync(optishadeDir).filter((name) => name.endsWith('.log'));
  for (const log of logs) console.log(`  log: ${path.join(optishadeDir, log)}`);
  if (!shots.length) process.exitCode = 1;
})();
