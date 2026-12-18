'use strict';
// Developer-only: what neural rendering and frame generation cost, in a game that does its own anti-aliasing (TAA) or uses
// DLSS. Runs the DirectX 11 test window (native/ingame-ui-harness) with Fusion Engine beside it, one mix after another,
// and prints frame times, how even they are, watts and graphics memory.
//
//   node scripts/bench-neural.cjs [--scene taa|dlss] [--size 2560x1440] [--load 600] [--fps 0] [--seconds 30]
//                                 [--dark 0.02] [--mfg 3] [--only <words in the name>] [--picture <file>]
//
// Needs: the runtimes built (build-runtimes.cjs), the test window built (run-fusion-menu-test.cjs), NVIDIA's model in
// harness/taa or harness/dx11-dlss, and no game running. Everything it writes is in "delete when work is complete".
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const work = path.join(root, 'delete when work is complete');
const arg = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : otherwise;
};
const scene = arg('scene', 'taa');
const size = arg('size', '2560x1440');
const load = arg('load', '600');
const fps = arg('fps', '0');
const seconds = Number(arg('seconds', '30'));
const dark = arg('dark', '1');
const mfg = Number(arg('mfg', '3'));
const only = arg('only', '');
const picture = arg('picture', path.join(work, 'component-sources', 'upscaling-runtime', 'external', 'FidelityFX-SDK', 'docs', 'samples', 'media', 'stochastic-screen-space-reflections', 'sssr-sample.jpg'));

const running = spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout || '';
const game = /"(X-Plane|FlightSimulator|FlightSimulator2024|DCS|BeamNG\.drive\.x64)\.exe"/i.exec(running);
if (game) throw new Error(`${game[1]} is running; close it first.`);

const folder = path.join(work, 'harness', 'bench');
const optishade = path.join(folder, 'OptiShade');
function prepare() {
  const from = ['taa', 'vk-nr'].map((name) => path.join(work, 'harness', name)).find((dir) => fs.existsSync(path.join(dir, 'OptiShade', 'Shaders')));
  if (!from) throw new Error('No harness folder with Image Effects (harness/taa or harness/vk-nr).');
  if (!fs.existsSync(optishade)) fs.cpSync(path.join(from, 'OptiShade'), optishade, { recursive: true });
  const copy = (source, target) => { if (fs.existsSync(source)) fs.copyFileSync(source, target); };
  copy(path.join(work, 'native-build', 'fusion-test-window', 'Release', 'OptiShadeFusionTest11.exe'), path.join(folder, 'OptiShadeFusionTest11.exe'));
  copy(path.join(work, 'runtime-builds', 'upscaling-runtime', '64', 'OptiShadeFusion.dll'), path.join(folder, 'dxgi.dll'));
  copy(path.join(work, 'runtime-builds', 'effects-runtime', '64', 'OptiShadeEffects64.dll'), path.join(optishade, 'OptiShadeEffects64.dll'));
  const model = ['taa', 'dx11-dlss', 'vk-nr'].map((name) => path.join(work, 'harness', name, 'nvngx_dlssnr.dll')).find((file) => fs.existsSync(file));
  if (model && !fs.existsSync(path.join(folder, 'nvngx_dlssnr.dll'))) fs.copyFileSync(model, path.join(folder, 'nvngx_dlssnr.dll'));
}

function settings(mix) {
  const feed = path.join(optishade, 'OptiShadeNeuralFeed.addon64');
  const wantFeed = scene === 'taa' && Boolean(mix.nr);
  if (wantFeed && fs.existsSync(`${feed}.off`)) fs.renameSync(`${feed}.off`, feed);
  if (!wantFeed && fs.existsSync(feed)) fs.renameSync(feed, `${feed}.off`);
  const ini = [
    '[Plugins]', `LoadReShade=${wantFeed}`, 'LoadAsiPlugins=true', 'Path=OptiShade\\Plugins',
    '[Menu]', 'ShortcutKey=-1', 'DisableSplash=true',
    '[Log]', 'LogToFile=true', 'LogLevel=2', 'LogFileName=OptiShade\\Fusion.log',
    '[FrameGen]', `Enabled=${Boolean(mix.mfg)}`, `FGInput=${mix.mfg ? 'upscaler' : 'nofg'}`, `FGOutput=${mix.mfg ? 'XeFG' : 'nofg'}`,
    '[XeFG]', `InterpolationCount=${mix.mfg ? mfg - 1 : 1}`,
    '[DlssNr]', `Enabled=${Boolean(mix.nr)}`, 'CoolTarget=0', `Passes=${mix.nr || 1}`, 'UnlockPasses=true', 'WhitePointSource=3',
    `HalfRate=${Boolean(mix.half)}`, `WorkingScale=${mix.scale || 1}`,
    '[Upscalers]', 'Dx11Upscaler=dlss_12', '[Hotfix]', 'CheckForUpdate=false',
    '[Libraries]', 'NvngxFeaturePath=OptiShade\\NVIDIA', 'XeSSPath=OptiShade\\Upscalers', 'XeFGPath=OptiShade\\Upscalers', 'XeLLPath=OptiShade\\Upscalers', '',
  ];
  fs.writeFileSync(path.join(optishade, 'Fusion.ini'), ini.join('\r\n'));
}

const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const ask = (program, args) => (spawnSync(program, args, { encoding: 'utf8', windowsHide: true }).stdout || '').trim();

async function run(mix) {
  settings(mix);
  const env = {
    ...process.env, OPTISHADE_TEST_PICTURE: picture, OPTISHADE_TEST_PAN: '4', OPTISHADE_TEST_SIZE: size, OPTISHADE_TEST_SCALE: '100',
    OPTISHADE_TEST_LOAD: load, OPTISHADE_TEST_FPS: fps, OPTISHADE_TEST_TIMES: '1', OPTISHADE_TEST_LEGACY: '1', OPTISHADE_TEST_TEARING: '1', OPTISHADE_TEST_DARK: dark,
    OPTISHADE_TEST_SECONDS: String(seconds), ...(scene === 'taa' ? { OPTISHADE_TEST_TAA: '1' } : {}),
  };
  const child = spawn(path.join(folder, 'OptiShadeFusionTest11.exe'), ['1000000', '-'], { cwd: folder, env });
  let text = '';
  child.stdout.on('data', (data) => { text += data; });
  child.stderr.on('data', (data) => { text += data; });
  const closed = new Promise((done) => { child.on('close', done); });
  const watts = [];
  await wait(seconds * 600);
  while (watts.length < Math.max(4, seconds / 3) && child.exitCode === null) {
    watts.push(Number(ask('nvidia-smi', ['--query-gpu=power.draw.instant', '--format=csv,noheader,nounits']).split('\n')[0]));
    await wait(500);
  }
  const line = ask('typeperf', [`\\GPU Process Memory(pid_${child.pid}_*)\\Dedicated Usage`, '-sc', '1']).split('\n').filter((l) => /^"\d/.test(l))[0] || '';
  const memory = line.split(',').slice(1).reduce((sum, value) => sum + (Number(value.replace(/[^0-9.]/g, '')) || 0), 0) / 1048576;
  const code = await closed;
  const times = /finished by the GPU: ([\d.]+) ms, every second one ([\d.]+) and ([\d.]+), ([\d.]+) ms/.exec(text);
  const log = fs.readFileSync(path.join(optishade, 'Fusion.log'), 'utf8');
  const worked = [...log.matchAll(/Neural rendering in the last 5 seconds: .* changed (\d+) of (\d+)/g)].pop();
  watts.sort((a, b) => a - b);
  return {
    name: mix.name, code, ms: times ? Number(times[1]) : NaN, uneven: times ? Math.abs(Number(times[2]) - Number(times[3])) : NaN,
    watts: watts[Math.floor(watts.length / 2)], memory: Math.round(memory), nr: worked ? `${worked[1]}/${worked[2]}` : mix.nr ? 'NOT RUNNING' : '',
  };
}

const anti = scene === 'taa' ? 'TAA' : 'DLSS';
const mixes = [
  { name: `${anti}` },
  { name: `${anti} + MFG x${mfg}`, mfg: true },
  { name: `${anti} + NR`, nr: 1 },
  { name: `${anti} + NR, every second frame`, nr: 1, half: true },
  { name: `${anti} + MFG x${mfg} + NR`, nr: 1, mfg: true },
  { name: `${anti} + MFG x${mfg} + NR, every second frame`, nr: 1, mfg: true, half: true },
  { name: `${anti} + MFG x${mfg} + NR 75%`, nr: 1, mfg: true, scale: 0.75 },
  { name: `${anti} + MFG x${mfg} + NR 2 passes`, nr: 2, mfg: true },
  { name: `${anti} + MFG x${mfg} + NR 2 passes, every second frame`, nr: 2, mfg: true, half: true },
].filter((mix) => !only || mix.name.includes(only));

(async () => {
  prepare();
  console.log(`${scene}, ${size}, load ${load}${fps !== '0' ? `, at most ${fps} fps` : ''}${dark !== '1' ? `, light ${dark}` : ''}\n`);
  console.log(`${'mix'.padEnd(52)} ${'game fps'.padStart(8)} ${'ms'.padStart(7)} ${'uneven'.padStart(7)} ${'watts'.padStart(6)} ${'MB'.padStart(6)}  model`);
  for (const mix of mixes) {
    let r = await run(mix);
    // The first time at a size, effects are compiled and the model is loaded for a while.
    if (r.nr === 'NOT RUNNING') r = await run(mix);
    console.log(`${r.name.padEnd(52)} ${(1000 / r.ms).toFixed(1).padStart(8)} ${r.ms.toFixed(2).padStart(7)} ${r.uneven.toFixed(2).padStart(7)} ${r.watts.toFixed(0).padStart(6)} ${String(r.memory).padStart(6)}  ${r.nr}${r.code ? `  exit ${r.code}` : ''}`);
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
