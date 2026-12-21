'use strict';

// Developer-only: checks that Fusion Engine draws OptiShade's menu. Builds a
// plain DirectX 11 test window and a test build of OptiShadeMenu.dll, lays out
// the files a real Fusion Engine install writes (dxgi.dll = Fusion Engine),
// then opens the menu on each page and saves what the window presented.
// Nothing here is shipped.
//
//   node scripts/run-fusion-menu-test.cjs [--with-effects] [--skip-build] [--accent 0-6] [--language <code>]
//
// Pictures: delete when work is complete/harness/fusion-menu/shots/<page>.png

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { buildFileSet } = require('@optishade/game-installer');
// The in-game menu's translation tables, made from the language files before every build.
require('./i18n-native.cjs').generate();

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const sourcesRoot = path.join(cleanupRoot, 'component-sources');
const runtimesDir = path.join(cleanupRoot, 'runtime-builds');
const tempRoot = path.join(cleanupRoot, 'build-temp');
const testDir = path.join(cleanupRoot, 'harness', 'fusion-menu');
const shotsDir = path.join(testDir, 'shots');
const args = process.argv.slice(2);
const withEffects = args.includes('--with-effects');
const skipBuild = args.includes('--skip-build');
const accent = args.includes('--accent') ? Number(args[args.indexOf('--accent') + 1]) : null;
// --language <code>: the menu in another language (qps: every string longer, to find text that doesn't fit).
const language = args.includes('--language') ? args[args.indexOf('--language') + 1] : null;
const withGlassFix = args.includes('--with-glassfix');
// --page <name>: only that page (startup: the menu closed).
const onlyPage = args.includes('--page') ? args[args.indexOf('--page') + 1] : null;
// --snapshot-key: Ctrl+T as the snapshot key, as a player sets it in Keys (press it with OPTISHADE_TEST_KEYS="150:84:1").
const snapshotKey = args.includes('--snapshot-key');
// --snapshot-button: a joystick button as the snapshot key (Joystick 1, button 6), as the Keys page saves it.
const snapshotButton = args.includes('--snapshot-button');
// --dx12: the DirectX 12 test window (picture saved as BMP). --fill-effect: a look whose one effect paints the whole
// picture magenta, to see whether the menu sits over the effects (it should) or under them.
const dx12 = args.includes('--dx12');
const fillEffect = args.includes('--fill-effect');
// Only OptiMFG's settings file, so the menu shows its controls; OptiMFG itself isn't loaded.
const withMfgSettings = args.includes('--with-mfg-settings');
// --with-optimfg <file>: OptiMFG installed as a real install has it (the file, its control file and its menu settings),
// to see that only OptiShade's menu shows. The file is an official MFG Unlocker release the caller checked.
const withOptimfg = args.includes('--with-optimfg') ? args[args.indexOf('--with-optimfg') + 1] : null;
const env = { ...process.env, TEMP: tempRoot, TMP: tempRoot };
// 'startup' leaves the menu closed: the startup card and the FPS readout on their own.
const PAGES = ['home', 'effects', 'editor', 'performance', 'neural', 'settings', 'monitoring', 'cockpit', 'keybinds', 'startup'];

function step(text) {
  console.log(`\n== ${text}`);
}

function cmake(args) {
  const result = spawnSync('cmake', args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).filter((line) => /error/i.test(line));
    throw new Error(`cmake failed:\n${lines.slice(0, 30).join('\n') || result.stdout.slice(-3000)}`);
  }
}

function build() {
  step('Building the test window and the test build of OptiShadeMenu.dll');
  const windowBuild = path.join(cleanupRoot, 'native-build', 'fusion-test-window');
  cmake(['-S', path.join(projectRoot, 'native', 'ingame-ui-harness'), '-B', windowBuild, '-G', 'Visual Studio 17 2022', '-A', 'x64']);
  cmake(['--build', windowBuild, '--config', 'Release', '--', '/m', '/nologo', '/verbosity:minimal']);
  const menuBuild = path.join(cleanupRoot, 'native-build', 'ingame-ui-fusion-harness');
  cmake(['-S', path.join(projectRoot, 'native', 'ingame-ui'), '-B', menuBuild, '-G', 'Visual Studio 17 2022', '-A', 'x64',
    `-DEFFECTS_RUNTIME_SOURCE=${path.join(sourcesRoot, 'effects-runtime')}`,
    `-DFUSION_ENGINE_SOURCE=${path.join(sourcesRoot, 'upscaling-runtime', 'OptiScaler')}`, '-DOPTISHADE_HARNESS=ON']);
  cmake(['--build', menuBuild, '--config', 'Release', '--target', 'OptiShadeMenuFusion', '--', '/m', '/nologo', '/verbosity:minimal']);
}

async function layout() {
  step(`Setting up a Fusion Engine install${withEffects ? ' with Image Effects' : ' (DLSS 5 only)'}`);
  fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.copyFileSync(path.join(cleanupRoot, 'native-build', 'fusion-test-window', 'Release', dx12 ? 'OptiShadeFusionTest12.exe' : 'OptiShadeFusionTest.exe'), path.join(testDir, 'OptiShadeFusionTest.exe'));
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: withOptimfg ? { optimfg: { state: 'available', detail: 'route:dlss-mfg' } } : {} };
  const files = buildFileSet(plan, { runtimesDir, fetchedPacksDir: path.join(cleanupRoot, 'component-downloads', 'effect-packs'), framegenPath: withOptimfg || undefined, components: { optimfg: Boolean(withOptimfg), imageEffects: withEffects } });
  if (withOptimfg) console.log(`  OptiMFG: ${files.filter((file) => /optimfg/.test(file.role)).map((file) => `${file.path} (${file.role})`).join(', ')}`);
  for (const file of files) {
    const target = path.join(testDir, ...file.path.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (file.content) fs.writeFileSync(target, file.content);
    else fs.copyFileSync(file.source, target);
  }
  // The test build of the menu (opens itself on a page) in place of the shipped one.
  fs.copyFileSync(path.join(cleanupRoot, 'native-build', 'ingame-ui-fusion-harness', 'Release', 'OptiShadeMenu.dll'), path.join(testDir, 'OptiShade', 'OptiShadeMenu.dll'));
  // Test only: the official GlassFix release (downloaded and checked by OptiShade's own fetch), so the Glass cockpit page reads its real log.
  if (withGlassFix) {
    const { ensureCockpitAddon } = require('@optishade/game-installer');
    const { path: addon } = await ensureCockpitAddon({ fetchedRuntimesDir: path.join(testDir, '..', 'fetched') });
    fs.copyFileSync(addon, path.join(testDir, 'OptiShade', 'glass-cockpit-dlss-fix.addon64'));
    // A real log from a flight, to show the page's status and checks (developer only).
    if (process.env.OPTISHADE_TEST_GLASSFIX_LOG) fs.copyFileSync(process.env.OPTISHADE_TEST_GLASSFIX_LOG, path.join(testDir, 'OptiShade', 'glass-cockpit-dlss-fix.log'));
  }
  if (withMfgSettings) {
    const control = require('../components/framegen-runtime/component.json').integration.controlFile;
    fs.writeFileSync(path.join(testDir, control), JSON.stringify({ optiScalerUi: 'optiscaler', dlss5: false }, null, 2));
  }
  // The DirectX 12 window asks for runtime 619 from a D3D12 folder beside it: OPTISHADE_TEST_D3D12 names one to copy
  // (developer only, from a game on this PC).
  if (dx12 && process.env.OPTISHADE_TEST_D3D12) fs.cpSync(process.env.OPTISHADE_TEST_D3D12, path.join(testDir, 'D3D12'), { recursive: true });
  if (fillEffect && withEffects) {
    const shaders = path.join(testDir, 'OptiShade', 'Shaders');
    const looks = path.join(testDir, 'OptiShade', 'Looks');
    fs.mkdirSync(shaders, { recursive: true });
    fs.writeFileSync(path.join(shaders, 'Fill.fx'), 'void V(in uint id : SV_VertexID, out float4 p : SV_Position) { p = float4(id == 2 ? 3.0 : -1.0, id == 1 ? -3.0 : 1.0, 0, 1); }\nfloat4 P(float4 p : SV_Position) : SV_Target { return float4(1, 0, 1, 1); }\ntechnique Fill { pass { VertexShader = V; PixelShader = P; } }\n');
    for (const name of fs.readdirSync(looks).filter((item) => /\.ini$/i.test(item))) fs.writeFileSync(path.join(looks, name), 'Techniques=Fill@Fill.fx\nTechniqueSorting=Fill@Fill.fx\n');
  }
  // Test only: effects that can't compile, one a look uses and one none does (OPTISHADE_TEST_BROKEN=1).
  if (process.env.OPTISHADE_TEST_BROKEN && withEffects) {
    const shaders = path.join(testDir, 'OptiShade', 'Shaders');
    const looks = path.join(testDir, 'OptiShade', 'Looks');
    fs.mkdirSync(shaders, { recursive: true });
    fs.writeFileSync(path.join(shaders, 'BrokenGlow.fx'), '#include "ReShade.fxh"\nfloat4 P(float4 p : SV_Position, float2 t : TEXCOORD) : SV_Target { return nothing_here(t); }\ntechnique BrokenGlow { pass { VertexShader = PostProcessVS; PixelShader = P; } }\n');
    fs.writeFileSync(path.join(shaders, 'BrokenUnused.fx'), '#include "NotThere.fxh"\ntechnique BrokenUnused { }\n');
    fs.writeFileSync(path.join(shaders, 'Works.fx'), 'void V(in uint id : SV_VertexID, out float4 p : SV_Position) { p = float4(id == 2 ? 3.0 : -1.0, id == 1 ? -3.0 : 1.0, 0, 1); }\nfloat4 P(float4 p : SV_Position) : SV_Target { return float4(0, 0, 0, 1); }\ntechnique Works { pass { VertexShader = V; PixelShader = P; BlendEnable = true; SrcBlend = ZERO; DestBlend = ONE; } }\n');
    const look = 'Techniques=Works@Works.fx,BrokenGlow@BrokenGlow.fx\nTechniqueSorting=BrokenGlow@BrokenGlow.fx,Works@Works.fx\n\n[BrokenGlow.fx]\nAmount=0.5\n';
    for (const name of fs.readdirSync(looks).filter((item) => /\.ini$/i.test(item))) fs.writeFileSync(path.join(looks, name), look);
    fs.writeFileSync(path.join(looks, 'Evening.ini'), look);
    fs.writeFileSync(path.join(looks, 'Plain.ini'), 'Techniques=Works@Works.fx\n');
  }
  // Test only: the FPS counter and full hardware monitor on, so the pictures show them.
  fs.appendFileSync(path.join(testDir, 'OptiShade', 'OptiShadePrefs.ini'), Buffer.from('[Monitor]\r\nFps=1\r\nHardware=3\r\nCorner=1\r\n', 'utf16le'));
  if (snapshotKey || snapshotButton) {
    // In the install's own [Keys] section, as the launcher's Keys tab writes it (Windows reads the first section only).
    const prefsFile = path.join(testDir, 'OptiShade', 'OptiShadePrefs.ini');
    const text = fs.readFileSync(prefsFile).toString('utf16le').replace(/^\ufeff/, '').replace(/Snapshot=[^\r\n]*/, snapshotButton ? 'Snapshot=65541,0,0,0' : 'Snapshot=84,1,0,0');
    fs.writeFileSync(prefsFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  }
  // --accent <0-6>: the menu in another accent colour (0 Orchid, 1 Blue, 2 Teal, 3 Green, 4 Amber, 5 Rose, 6 AirborneGeek).
  if (accent !== null) fs.appendFileSync(path.join(testDir, 'OptiShade', 'OptiShadePrefs.ini'), Buffer.from(`[Appearance]\r\nAccent=${accent}\r\n`, 'utf16le'));
  console.log(`  ${files.length} files, as a real install writes them`);
}

function runPage(index) {
  const output = path.join(shotsDir, `${PAGES[index]}.${dx12 ? 'bmp' : 'png'}`);
  return new Promise((resolve) => {
    const frames = String(process.env.OPTISHADE_TEST_FRAMES || 300);
    const child = spawn(path.join(testDir, 'OptiShadeFusionTest.exe'), dx12 ? [frames, '-', output] : [frames, output], {
      cwd: testDir, windowsHide: false, env: { ...process.env, OPTISHADE_TEST_PAGE: PAGES[index] === 'startup' ? '-1' : String(index), ...(language ? { OPTISHADE_TEST_LANGUAGE: language } : {}), ...(withGlassFix ? { OPTISHADE_TEST_MSFS: '1' } : {}) },
    });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ page: PAGES[index], code, saved: fs.existsSync(output), output, log: out.trim() });
    });
  });
}

(async () => {
  if (!skipBuild) build();
  await layout();
  step('Opening the menu on each page');
  const results = [];
  for (let index = 0; index < PAGES.length; index += 1) {
    if (onlyPage && PAGES[index] !== onlyPage) continue;
    const result = await runPage(index);
    results.push(result);
    console.log(`  ${result.page.padEnd(12)} exit ${result.code}  ${result.saved ? result.output : 'no picture'}${result.log && !result.saved ? `  ${result.log}` : ''}`);
  }
  const log = path.join(testDir, 'OptiShade', 'Fusion.log');
  if (fs.existsSync(log)) console.log(`\n  Fusion Engine log: ${log}`);
  if (results.some((result) => !result.saved)) process.exitCode = 1;
  // Text wider than its box, written down by the test build of the menu (one line each: where, widths, text).
  const clipped = path.join(testDir, 'OptiShade-clipped.txt');
  if (fs.existsSync(clipped)) {
    const lines = [...new Set(fs.readFileSync(clipped, 'utf8').split(/\r?\n/).filter(Boolean))];
    console.log(`\n  ${lines.length} text${lines.length === 1 ? '' : 's'} didn't fit${language ? ` (${language})` : ''}:`);
    for (const line of lines) console.log(`    ${line}`);
    if (lines.length) process.exitCode = 1;
  } else {
    console.log(`\n  Every text fits${language ? ` (${language})` : ''}.`);
  }
})();
