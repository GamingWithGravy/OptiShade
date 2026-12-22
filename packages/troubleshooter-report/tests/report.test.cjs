'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { collectReport, formatReport, writeReport } = require('../src/index.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'troubleshooter');

function fakeGame(name) {
  fs.mkdirSync(root, { recursive: true });
  const exeDir = fs.mkdtempSync(path.join(root, 'game-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  return { exeDir, game: { id: name, installKey: `key-${name}`, name, store: 'steam', exePath: path.join(exeDir, 'Game.exe'), installed: { at: 'x' }, plan: { apiName: 'DirectX 12', bitness: 64, conflicts: [] } } };
}

function tools({ healthy = true, missing = [], running = false } = {}) {
  return {
    readReceipt: async (key) => ({ exeDir: tools.dirs[key], mode: 'full', loader: 'dxgi.dll', installedAt: '2026-11-17T10:00:00Z', files: [{ path: 'dxgi.dll', role: 'loader' }, { path: 'OptiShade/Plugins/OptiMFG.asi', role: 'optimfg' }], removedLooks: ['airbornegeek'] }),
    verify: async () => ({ healthy, files: healthy ? [{ path: 'dxgi.dll', state: 'ok' }] : [{ path: 'dxgi.dll', state: 'changed' }] }),
    inventory: async () => ({ usedByLooks: missing.map((file) => ({ file, looks: ['MyLook'], from: 'missing' })) }),
    isRunning: async () => running,
  };
}

test('a healthy install reports no problems, and the report text names the game and its state', async () => {
  const { exeDir, game } = fakeGame('Healthy Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game, { id: 'other', name: 'Not installed' }], system: { gpus: ['NVIDIA GeForce RTX 4080'] } }, tools: tools() });
  assert.equal(report.findings[0].level, 'ok');
  assert.equal(report.gamesFound, 2);
  assert.equal(report.games.length, 1);
  assert.equal(report.games[0].optimfg, true);
  const text = formatReport(report, exeDir);
  assert.match(text, /== Healthy Sim/);
  assert.match(text, /Removed included looks: airbornegeek/);
  assert.match(text, /Folder: %USERPROFILE%/, 'the profile folder is not written out');
  assert.match(text, /only sent when you choose Send logs/);
});

test('changed files, missing effects, log errors and a running game are all reported', async () => {
  const { exeDir, game } = fakeGame('Broken Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'), 'line one\r\n2026 | INFO  | loaded\r\n2026 | ERROR | Failed to compile Bloom.fx\r\n');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools({ healthy: false, missing: ['Lost.fx'], running: true }) });
  const titles = report.findings.map((item) => `${item.level}: ${item.title}`);
  assert.ok(titles.includes('problem: OptiShade files are missing or changed'));
  assert.ok(titles.includes('warning: Effect missing: Lost.fx'));
  assert.ok(titles.includes('warning: Errors in OptiShadeEffects.log'));
  assert.ok(titles.includes('info: The game is running'));
  assert.ok(!titles.some((title) => title.startsWith('ok:')));
  const file = await writeReport(path.join(exeDir, 'reports'), report);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /changed: dxgi\.dll/);
  assert.match(text, /Failed to compile Bloom\.fx/);
});

test('the game\'s own Streamline messages are noted apart from OptiShade\'s errors', async () => {
  const { exeDir, game } = fakeGame('Streamline Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), [
    '[09:25:09.9] [E] StreamlineHooks::streamlineLogCallback [streamline][error] Failed to find global tag',
    '[09:25:17.5] [E] StreamlineHooks::streamlineLogCallback [streamline][error] Window handle 0x2e0b78 is not a valid window',
    '[09:25:18.0] [I] loaded',
  ].join('\r\n'));
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const titles = report.findings.map((item) => `${item.level}: ${item.title}`);
  assert.ok(titles.includes("info: The game's own Streamline reported 2 messages"));
  assert.ok(!titles.some((title) => title.includes('Errors in Fusion.log')));
});

test('NVIDIA Smooth Motion in the engine log is named, with what to do', async () => {
  const { exeDir, game } = fakeGame('Smooth Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  fs.writeFileSync(log, '[21:07:10.5] [W] Active NVIDIA Smooth Motion is on for this game (NvPresent64.dll loaded): Fusion Engine stands aside while it runs\r\n');
  const on = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = on.findings.find((item) => item.title.startsWith('NVIDIA Smooth Motion'));
  assert.equal(finding.level, 'warning');
  assert.match(finding.fix, /NVIDIA App/);
  fs.writeFileSync(log, '[21:09:10.5] [W] OptiShade menu loaded\r\n');
  const off = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!off.findings.some((item) => item.title.startsWith('NVIDIA Smooth Motion')));
});

test('a game that ran in DirectX 11 with DLSS Frame Generation asked for is told to switch to DirectX 12', async () => {
  const { exeDir, game } = fakeGame('DX11 Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  fs.writeFileSync(log, '[17:46:55.1] [E] StreamlineHooks::streamlineLogCallback [29.11.2026 17-46-55][streamline][error]dlss_gentry.cpp:1824[slOnPluginStartup] sl.dlss_g is not supported on D3D11, did you check the result of slGetFeatureRequirements?\r\n');
  const dx11 = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = dx11.findings.find((item) => item.title.startsWith('The game ran in DirectX 11'));
  assert.ok(finding, 'named');
  assert.match(finding.fix, /DirectX 12/);
  fs.writeFileSync(log, '[17:50:00.0] [W] OptiShade menu loaded\r\n');
  const dx12 = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!dx12.findings.some((item) => item.title.startsWith('The game ran in DirectX 11')));
});

test("Fusion Engine's own newer Streamline not loading is named, from the start of a long log and with Windows' error", async () => {
  const { exeDir, game } = fakeGame('Older Streamline Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const base = tools();
  const own = { ...base, readReceipt: async (key) => { const receipt = await base.readReceipt(key); return { ...receipt, files: [...receipt.files.filter((file) => file.role !== 'optimfg'), { path: 'OptiShade/RTXMFG-Universal.json', role: 'optimfg-settings' }] }; } };
  const ini = path.join(exeDir, 'OptiShade', 'Fusion.ini');
  fs.writeFileSync(ini, '[FrameGen]\r\nFGInput = DLSSG\r\nFGOutput = DLSSG\r\n');
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  const look = async () => (await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: own })).findings.find((item) => item.title.startsWith("NVIDIA's newer frame generation didn't start"));
  const rest = '[10:05:00.0] [W] OptiShade menu loaded\r\n'.repeat(3000);
  fs.writeFileSync(log, `[10:00:00.0] [W] CheckForFGStatus FGOutput doesn't have any FG active\r\n${rest}`);
  const old = await look();
  assert.equal(old?.level, 'problem', 'named from an older version, past the end of the log that is read');
  assert.doesNotMatch(old.detail, /Windows error/);
  fs.writeFileSync(log, `[10:00:00.0] [E] LoadStreamline NVIDIA's newer frame generation didn't load: Windows error 1260, file there: X\r\n${rest}`);
  assert.match((await look()).detail, /Windows error 1260\./);
  fs.writeFileSync(log, rest);
  assert.equal(await look(), undefined, 'nothing said when it started');
  // A game where frame generation isn't Fusion Engine's own: the same line is normal there.
  fs.writeFileSync(ini, '[FrameGen]\r\nFGOutput = auto\r\n');
  fs.writeFileSync(log, "[10:00:00.0] [W] CheckForFGStatus FGOutput doesn't have any FG active\r\n");
  assert.equal(await look(), undefined);
});

test('a GPU crash record is named with its reason and what had not finished', async () => {
  const { exeDir, game } = fakeGame('Crash Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const record = path.join(exeDir, 'OptiShade', 'GPU crash.log');
  fs.writeFileSync(record, 'OptiShade GPU crash record\r\nWritten 2026-11-30 14:26:18\r\nThe graphics device was lost: 0x887A0006, the card stopped responding (hung)\r\n\r\nNot finished: command list \'dlss5-feed command list\' on queue \'game\': 3 of 9 operations done\r\n    RUNNING dispatch\r\n');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = report.findings.find((item) => item.title.startsWith('The graphics card was lost, and the GPU crash recorder'));
  assert.ok(finding, 'named');
  assert.match(finding.detail, /0x887A0006.*hung.*dlss5-feed command list.*3 of 9/);
  fs.rmSync(record);
});

test('a game over its graphics memory budget for long is told so, with the worst numbers', async () => {
  const { exeDir, game } = fakeGame('Memory Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  const warn = '[17:30:43.2] [W] StreamlineHooks::streamlineLogCallback [17-30-43][streamline][warn][tid:1][1s]commonInterface.cpp:581[slEvaluateFeatureInternal] Exceeded VRAM budget, various performance issues including stuttering can be expected\r\n';
  const worst = '[19:28:07.2] [W] StreamlineHooks::streamlineLogCallback [19-28-07][streamline][warn][tid:1][1s]generic.cpp:744[manageVRAM] Allocated 16542.96MB which is more than allowed by the VRAM budget 13645.65MB\r\n';
  fs.writeFileSync(log, warn.repeat(3));
  const loading = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!loading.findings.some((item) => item.title.startsWith('The game used more graphics memory')), 'a moment while loading is not named');
  fs.writeFileSync(log, warn.repeat(30) + worst);
  const over = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = over.findings.find((item) => item.title.startsWith('The game used more graphics memory'));
  assert.ok(finding, 'named');
  assert.match(finding.detail, /31 times, at worst 16543 MB against 13646 MB/);
  assert.match(finding.fix, /headset/);
});

test('Fusion Engine\'s own over-the-limit lines: named from three times, with the worst', async () => {
  const { exeDir, game } = fakeGame('Own Memory Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  const line = (used) => `[15:19:28.6] [W] OptiShadeMemory::GuardFrame Graphics memory over the game's limit: ${used} MB of 10900 MB (highest this session ${used} MB), neural rendering on\r\n`;
  fs.writeFileSync(log, line(11000) + line(11200));
  const twice = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!twice.findings.some((item) => item.title.startsWith('The game used more graphics memory')), 'once or twice is not named');
  fs.writeFileSync(log, line(11000) + line(11900) + line(11200));
  const over = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = over.findings.find((item) => item.title.startsWith('The game used more graphics memory'));
  assert.ok(finding, 'named');
  assert.match(finding.detail, /went over it 3 times, at worst 11900 MB against 10900 MB/);
});

test('RTX 20/30 frame generation: its own log says why the game\'s DLSS Frame Generation stayed off', async () => {
  const { exeDir, game } = fakeGame('Compat Sim');
  const base = tools();
  const compat = { ...base, readReceipt: async () => ({ ...(await base.readReceipt(game.installKey)), exeDir, files: [{ path: 'dxgi.dll', role: 'loader' }, { path: 'OptiShade/Plugins/dlssg_sm86.asi', role: 'dlssg-compat' }] }) };
  const logs = path.join(exeDir, 'OptiShade', 'Plugins', 'dlssg_sm86', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'dlssg_sm86.log'), 'boot ok\r\nfg_gate_hags_disabled\r\nforeign_fg_mod: dxgi.dll\r\n');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: compat });
  const titles = report.findings.map((item) => item.title);
  assert.ok(titles.includes('RTX 20/30 frame generation needs hardware-accelerated GPU scheduling'));
  assert.ok(titles.includes('RTX 20/30 frame generation stepped aside for another frame generation mod'));
  assert.equal(report.games[0].frameCompat, true);
  // Only the last game start counts, and Fusion Engine itself isn't another frame generation mod.
  fs.writeFileSync(path.join(logs, 'dlssg_sm86.log'), [
    '{"event":"log_session"}', '{"event":"game_runtime_generation","action":"frame_generation_not_enabled"}',
    '{"event":"log_session"}', '{"event":"foreign_fg_mod","kind":"optiscaler"}', '',
  ].join('\r\n'));
  const later = (await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: compat })).findings.map((item) => item.title);
  assert.ok(!later.some((title) => /left this game's frame generation as it was|stepped aside for another frame generation mod/.test(title)), later.join(' | '));
});

test('a DirectX 11 upscaler bridge failing every frame is named as the black world', async () => {
  const { exeDir, game } = fakeGame('Black Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  const line = "[19:08:05.0] [E] IFeature_Dx11wDx12::Evaluate Can't process Dx11 textures!\r\n";
  fs.writeFileSync(log, line.repeat(3));
  const once = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!once.findings.some((item) => item.title.startsWith('The upscaler failed frame after frame')), 'a few misses are not a black world');
  fs.writeFileSync(log, line.repeat(40));
  const black = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = black.findings.find((item) => item.title.startsWith('The upscaler failed frame after frame'));
  assert.ok(finding, 'named');
  assert.match(finding.detail, /black world/);
});

test('DLSS Swapper\'s backups in the game folder are named, OptiShade\'s own copies said apart', async () => {
  const { exeDir, game } = fakeGame('Swapped Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const clean = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok(!clean.findings.some((item) => item.title.startsWith('DLSS Swapper')));
  fs.mkdirSync(path.join(exeDir, 'OptiShade', 'NVIDIA'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'NVIDIA', 'nvngx_dlssg.dll.dlsss'), 'backup');
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlss.dll.dlsss'), 'backup');
  const swapped = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = swapped.findings.find((item) => item.title.startsWith('DLSS Swapper'));
  assert.ok(finding, 'named');
  assert.match(finding.detail, /OptiShade\/NVIDIA\/nvngx_dlssg\.dll\.dlsss/);
  assert.match(finding.detail, /OptiShade's own DLSS copies/);
  assert.match(finding.fix, /Driver settings page/);
});

test('how well X-Plane\'s depth fits is a result, not an error; a real one beside it is still found', async () => {
  const { exeDir, game } = fakeGame('Plane Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'XPlane.log'), ['18:57:07.972    Best: near 1, far 0 (reversed), flight loop -1: 100.0% of 9541 points agree within 1%, middle error 0.0007%. Without the camera 100.0%.', '18:57:08.000  The picture could not be read: error 5'].join('\n'));
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const found = report.findings.filter((item) => item.title === 'Errors in XPlane.log');
  assert.equal(found.length, 1);
  assert.match(found[0].detail, /error 5/);
  assert.doesNotMatch(found[0].detail, /middle error/);
});

test('errors Fusion Engine marks with [E] are found; the harmless neural folder search is not', async () => {
  const { exeDir, game } = fakeGame('Marked Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'Fusion.log');
  const run = () => collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  fs.writeFileSync(log, '[00:02:33.3] [E] DlssNr::CompatibilityRuntime::Open NR compatibility: equivalent: The system cannot find the file specified.');
  assert.ok(!(await run()).findings.some((item) => item.title === 'Errors in Fusion.log'));
  fs.writeFileSync(log, '[00:02:33.3] [E] DLSSFeatureDx12::InitDLSS result: BAD0000B');
  assert.ok((await run()).findings.some((item) => item.title === 'Errors in Fusion.log'));
  // Logged as errors, but not ones (testers' X-Plane 12 and MSFS 2024 reports, 2026-12-01).
  fs.writeFileSync(log, "[17:56:15.387238] [E] FSR4ModelSelection::Hook Couldn't hook model selection from the SDK dll");
  assert.ok(!(await run()).findings.some((item) => item.title === 'Errors in Fusion.log'));
  const feed = path.join(exeDir, 'OptiShade', 'dlss5-feed.log');
  fs.writeFileSync(feed, ['20:31:48.128  [feed] NGX feature requirements: SuperSampling (DLSS, what this project creates) -> the query itself failed 0xBAD00012 (NotImplemented)',
    '20:22:10.018  [feed] Output: D3D12->D3D11 path failed at OpenSharedResource1 0x80070057 (E_INVALIDARG) [this slot carries a UAV bind], trying the other direction'].join('\r\n'));
  const effects = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log');
  fs.writeFileSync(effects, '20:24:36:053 [17752] | ERROR | Failed to create VR dashboard overlay because SteamVR is not loaded!');
  const quiet = await run();
  assert.ok(!quiet.findings.some((item) => /^Errors in (dlss5-feed|OptiShadeEffects)\.log$/.test(item.title)), JSON.stringify(quiet.findings.map((item) => item.title)));
  fs.rmSync(feed);
  fs.rmSync(effects);
});

test('a crash NVIDIA Streamline caught is a problem, with the dump to send, and isn\'t blamed on frame generation; a hidden window is no error', async () => {
  const { exeDir, game } = fakeGame('Frozen Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const line = (at, id) => `[${at}] [E] StreamlineHooks::streamlineLogCallback [streamline][error][tid:45312]exception.cpp:75[writeMiniDump] Exception detected - thread 45312 - creating mini-dump 'C:\\ProgramData/NVIDIA/Streamline/Sim/${id}/sl-sha.dmp'`;
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), ['[17:58:25.0] [E] LocalPresent Original present result: 87A0001', line('18:02:37.7', 111), line('18:02:39.5', 222)].join('\r\n'));
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = report.findings.find((item) => item.title.startsWith('The game crashed, and NVIDIA Streamline saved a crash dump'));
  assert.equal(finding.level, 'problem');
  assert.match(finding.detail, /18:02:37.7, 2 times/);
  assert.ok(finding.fix.includes('C:\\ProgramData\\NVIDIA\\Streamline\\Sim\\111\\sl-sha.dmp'), finding.fix);
  assert.ok(!report.findings.some((item) => item.title === 'Errors in Fusion.log'));
});

const { stoppedAtFirstCall } = require('../../game-installer/src/last-session.cjs');

test('a start that stops at its first DirectX call is said, once it had time to go on (OSD-TH75)', async () => {
  const { exeDir, game } = fakeGame('Stuck Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log');
  const run = async (ageMs, lines) => {
    fs.writeFileSync(log, `${lines.join('\r\n')}\r\n`);
    const at = new Date(Date.now() - ageMs);
    fs.utimesSync(log, at, at);
    const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: { ...tools(), stoppedAtStart: (dir) => stoppedAtFirstCall(dir) } });
    return report.findings.some((item) => item.title === 'The last start stopped at the very beginning');
  };
  const start = ['18:56:40:460 [15320] | INFO  | Initialized.', '18:56:49:965 [11444] | INFO  | Redirecting CreateDXGIFactory1(riid = {C1B6694F-FF09-44A9-B03C-77900A0A1D17}, ppFactory = 0000004B129FF550) ...'];
  const device = '13:26:42:494 [50132] | INFO  | Redirecting D3D12CreateDevice(pAdapter = 0000024E50852B00, MinimumFeatureLevel = c000) ...';
  assert.equal(await run(60_000, start), true);
  assert.equal(await run(2_000, start), false, 'still starting');
  assert.equal(await run(60_000, [...start, device]), false);
  assert.equal(await run(60_000, [...start, start[1]]), false, 'it went on to a second call');
  assert.equal(await run(60_000, start.slice(0, 1)), false, 'no DirectX yet');
});

test('an NVIDIA driver without its DLSS file is named, never on another card (OSD-JNEP)', async () => {
  const { exeDir, game } = fakeGame('No Core Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const run = async (card, line) => {
    fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), line);
    const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [card] } }, tools: tools() });
    return report.findings.some((item) => item.title === 'Part of the NVIDIA driver is missing');
  };
  const line = '[17:27:48.385208] [W] NVSDK_NGX_D3D12_Init_Ext NVNGXProxy::NVNGXModule or NVNGXProxy::D3D12_Init_Ext is nullptr!';
  assert.equal(await run('NVIDIA GeForce RTX 5070 Ti', line), true);
  assert.equal(await run('AMD Radeon RX 9070 XT', line), false);
  // Neural rendering refused with the driver's file there (an older driver): not a missing file.
  assert.equal(await run('NVIDIA GeForce RTX 5070 Ti', '[17:29:02.321304] [E] DlssNr_Dx12::State::Run DLSS-NR unavailable: the NVIDIA NGX driver does not provide Neural Rendering'), false);
  // Every start says this once, also where DLSS works.
  assert.equal(await run('NVIDIA GeForce RTX 5070 Ti', "[18:56:40.473013] [W] Util::LoadProxyLibrary Can't find _nvngx.dll, returning nullptr!"), false);
});

test('a log written before the install is kept but not judged', async () => {
  const { exeDir, game } = fakeGame('Old Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'dlss5-feed.log');
  fs.writeFileSync(log, '[feed] evaluate raised exception 0xC0000005');
  const run = () => collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  assert.ok((await run()).findings.some((item) => item.title === 'Errors in dlss5-feed.log'));
  fs.utimesSync(log, new Date(0), new Date(0));
  const old = await run();
  assert.ok(!old.findings.some((item) => item.title === 'Errors in dlss5-feed.log'));
  assert.ok(old.games[0].logs.some((item) => item.name === 'dlss5-feed.log'));
});

test('a GPU lost while frame generation ran is a problem, with what to do', async () => {
  const { exeDir, game } = fakeGame('Hang Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), '[15:35:34.5] [W] Frame generation is off from now on: the GPU was lost (DXGI_ERROR_DEVICE_HUNG) while it ran at 4x');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = report.findings.find((item) => item.title.startsWith('The graphics card stopped responding'));
  assert.equal(finding.level, 'problem');
  assert.match(finding.fix, /2x first/);
});

test('a GPU lost while neural rendering ran is a problem, with what to do', async () => {
  const { exeDir, game } = fakeGame('Hung Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), '[15:35:34.5] [W] Neural rendering is off from now on: the GPU was lost (887A0006) while it ran. Turn it on again in the OptiShade menu');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = report.findings.find((item) => item.title.includes('while neural rendering was on'));
  assert.equal(finding.level, 'problem');
});

test('with nothing installed the report says so', async () => {
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [] }, tools: tools() });
  assert.equal(report.findings[0].title, 'OptiShade isn\'t installed in any game yet');
});

test('an effect that compiled with a message in it is a warning, not an error; a failed one still is', async () => {
  const { exeDir, game } = fakeGame('Effects Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const log = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log');
  const run = () => collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  fs.writeFileSync(log, "16:51:48:585 [ 2768] | WARN  | Successfully compiled 'Found\astray\RadiantGI.fx' in 1.02 s with warnings:\r\nFound\astray\RadiantGI.fx(305, 1): error X3020: 'PCGIcurrColorTex': cannot sample from texture that is also used as render target\r\n\r\n16:51:50:014 [ 2768] | INFO  | Loaded\r\n");
  assert.ok(!(await run()).findings.some((item) => item.title === 'Errors in OptiShadeEffects.log'));
  fs.writeFileSync(log, "16:51:48:585 [ 2768] | ERROR | Failed to compile 'Bloom.fx':\r\nBloom.fx(10, 1): error X3004: undeclared identifier\r\n");
  assert.ok((await run()).findings.some((item) => item.title === 'Errors in OptiShadeEffects.log'));
});

test('OptiMFG chosen but its file never went in (antivirus during the install) is a problem, with what to do', async () => {
  const { exeDir, game } = fakeGame('Quarantined Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const base = tools();
  const withSettingsOnly = { ...base, readReceipt: async (key) => ({ exeDir: tools.dirs[key], mode: 'full', loader: 'dxgi.dll', installedAt: '2026-11-17T10:00:00Z', files: [{ path: 'dxgi.dll', role: 'loader' }, { path: 'RTXMFG-Universal.json', role: 'optimfg-settings' }, { path: 'RTX40MFG-UI.ini', role: 'optimfg-menu-settings' }] }) };
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: ['NVIDIA GeForce RTX 5080'] } }, tools: withSettingsOnly });
  const finding = report.findings.find((item) => item.title === 'OptiMFG was chosen but isn\'t in the game');
  assert.ok(finding, 'the missing OptiMFG is named');
  assert.equal(finding.level, 'problem');
  assert.match(finding.fix, /Protection history/);
  // A healthy OptiMFG install doesn't get it.
  const healthy = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: ['NVIDIA GeForce RTX 5080'] } }, tools: base });
  assert.ok(!healthy.findings.some((item) => item.title === 'OptiMFG was chosen but isn\'t in the game'));
  // Fusion Engine's own route (the game's Streamline) has OptiMFG's settings and no OptiMFG.asi, by design.
  fs.mkdirSync(path.join(exeDir, 'OptiShade'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.ini'), '[FrameGen]\r\nEnabled=true\r\nFGInput=dlssg\r\nFGOutput=dlssg\r\n');
  const own = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: ['NVIDIA GeForce RTX 4050 Laptop GPU'] } }, tools: withSettingsOnly });
  assert.ok(!own.findings.some((item) => item.title === 'OptiMFG was chosen but isn\'t in the game'));
});

test('loader files beside the game are named by where they come from, and others than OptiShade\'s are a finding', async () => {
  const { exeDir, game } = fakeGame('Loaders Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'dxgi.dll'), 'OptiShade loader');
  // Another effects injector says so in its version text (UTF-16); a file that names nothing is an unknown mod.
  fs.writeFileSync(path.join(exeDir, 'dinput8.dll'), Buffer.concat([Buffer.from('MZ'), Buffer.from('ReShade', 'utf16le')]));
  fs.writeFileSync(path.join(exeDir, 'winmm.dll'), 'MZ nothing to say');
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const loaders = Object.fromEntries(report.games[0].loaders.map((item) => [item.file.toLowerCase(), item.from]));
  assert.equal(loaders['dxgi.dll'], 'OptiShade (this install)');
  assert.equal(loaders['dinput8.dll'], 'Another effects injector');
  assert.equal(loaders['winmm.dll'], 'Unknown mod (its file gives no name)');
  const finding = report.findings.find((item) => item.title === 'Other files load beside OptiShade');
  assert.ok(finding && /dinput8\.dll/i.test(finding.detail) && /winmm\.dll/i.test(finding.detail) && !/dxgi/i.test(finding.detail));
  const text = formatReport(report);
  assert.match(text, /Loader files beside the game:/);
  assert.match(text, /dinput8\.dll \(\d+ bytes\): Another effects injector/);
});

test('tools in a Flight Simulator\'s Community folder are listed, GlassOut with what to try', async () => {
  const { exeDir, game } = fakeGame('Microsoft Flight Simulator 2024');
  tools.dirs = { [game.installKey]: exeDir };
  const base = fs.mkdtempSync(path.join(root, 'appdata-'));
  const packages = path.join(base, 'Packages');
  for (const name of ['zzz-glassout-hook', 'mobiflight-event-module', 'someone-livery']) fs.mkdirSync(path.join(packages, 'Community', name), { recursive: true });
  fs.mkdirSync(path.join(base, 'Microsoft Flight Simulator 2024'), { recursive: true });
  fs.writeFileSync(path.join(base, 'Microsoft Flight Simulator 2024', 'UserCfg.opt'), `InstalledPackagesPath "${packages}"\n`);
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools(), env: { APPDATA: base, LOCALAPPDATA: path.join(base, 'none') } });
  assert.deepEqual(report.games[0].tools.map((tool) => tool.name), ['GlassOut', 'MobiFlight WASM module (AutoFPS and others use it)']);
  assert.ok(report.findings.some((item) => item.title === 'GlassOut is installed' && /Standard/.test(item.fix)));
  assert.match(formatReport(report), /Other tools in the Community folder: GlassOut \(zzz-glassout-hook\)/);
});

test('the game\'s DLSS refusing its pictures: a finding with what it was given, and the switch to XeSS', async () => {
  const { exeDir, game } = fakeGame('Refused Sim');
  tools.dirs = { [game.installKey]: exeDir };
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), [
    '[18:23:26.029372] [E] DLSSFeatureDx12::EvaluateInternal _EvaluateFeature result: BAD00005 (1 in a row, render 1280x720, output 1920x1080)',
    '[18:23:26.029405] [W] DLSSFeatureDx12::EvaluateInternal DLSS refused its first frame. Given: colour 1280x720 format 10; depth none; motion 1280x720 format 34',
    '[18:23:26.153248] [W] DLSSFeatureDx12::EvaluateInternal DLSS keeps failing (BAD00005, 30 frames in a row): this session\'s upscaling goes to XeSS so the game can be seen',
  ].join('\r\n'));
  const report = await collectReport({ appVersion: '1.0.0', library: { games: [game], system: { gpus: [] } }, tools: tools() });
  const finding = report.findings.find((item) => item.title === "The game's DLSS refused its pictures");
  assert.ok(finding, 'the finding is there');
  assert.match(finding.detail, /switched this session to XeSS/);
  assert.match(finding.detail, /depth none/);
});

test('things a player can fix, found in 1.0.148 uploads: DLSS failing, HDR without HDR steps, forced VSync, half-rate VSync, Nahimic and other hooks, driver version', async () => {
  const { exeDir, game } = fakeGame('Fixable Sim');
  tools.dirs = { [game.installKey]: exeDir };
  const fusion = [];
  for (let i = 0; i < 250; i += 1) fusion.push(`[17:54:39.${String(i).padStart(6, '0')}] [E] DLSSFeatureDx12::EvaluateInternal _EvaluateFeature result: BAD00005`);
  fusion.push('[17:42:11.392160] [E] StreamlineHooks::streamlineLogCallback [17-42-11][streamline][error] vsyncState.cpp:50[updateFromNVAPI] RSYNC: Inconsistency detected! NVAPI bCplVsyncOn=0 but DRS VSync mode=0x47814940 (Force ON)');
  fusion.push('[17:52:48.500200] [W] StreamlineHooks::streamlineLogCallback dlfgPresent.cpp:1207[presentCommon] VSync interval 2 not supported with FG, clamping to 1. (occurrence 1)');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), fusion.join('\r\n'));
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'), [
    "16:27:51:555 [20752] | INFO  | Ignoring LoadLibrary('C:\\Windows\\System32\\A-Volute\\A-Volute.Nahimic.dll').",
    "16:27:51:556 [20752] | INFO  | Ignoring LoadLibrary('C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSSHooks64.dll').",
  ].join('\r\n'));
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'dlss5-feed.log'), '16:29:58.826  [feed] swapchain colour space: PQ BT.2020 (HDR10)\r\n');
  // The menu's five-minute memory line, climbing over a long session.
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeMenu.log'), [
    '15:00:01 Graphics memory over time: 13100 MB (+0 MB since the first), budget 31500 MB, neural rendering on, 0 min in',
    '19:55:01 Graphics memory over time: 30900 MB (+17800 MB since the first), budget 31500 MB, neural rendering on, 295 min in',
  ].join('\r\n'));
  const library = { games: [game], system: { gpus: ['NVIDIA GeForce RTX 4070 SUPER'], hardware: { gpu: { driver: '621.47' } } } };
  let report = await collectReport({ appVersion: '1.0.0', library, tools: tools() });
  const titles = report.findings.map((item) => item.title);
  for (const title of ["The game's DLSS failed on every frame", 'The game shows HDR, but its looks are set up for SDR', 'VSync is forced on for this game in the NVIDIA driver', "The game's VSync is set to half the refresh rate", 'Nahimic audio software is hooked into the game', 'Other programs are hooked into the game', 'Graphics memory kept climbing during the session']) assert.ok(titles.includes(title), `missing: ${title}`);
  assert.match(report.findings.find((item) => item.title === 'Graphics memory kept climbing during the session').detail, /Up 17800 MB in 295 minutes, to 30900 MB of the 31500 MB/);
  assert.match(report.findings.find((item) => item.title === 'Other programs are hooked into the game').detail, /RTSS/);
  assert.match(formatReport(report), /Graphics driver: 621\.47/);
  // Flat for two hours after the loading screen (a real session): nothing climbs. Climbing after it: said, from there.
  const memory = (values) => fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeMenu.log'), values.map((used, i) => `15:00:01 Graphics memory over time: ${used} MB (${used - values[0] >= 0 ? '+' : ''}${used - values[0]} MB since the first), budget 15277 MB, neural rendering off, ${i * 5} min in`).join('\r\n'));
  memory([322, 1225, 9128, 9206, 9827, 9405, 9622, 9075, 8435, 8350, 8609, 8538, 8537, 8538, 8526, 8526, 8526, 8514, 8502, 9348, 9198, 9284, 9292, 9177, 9964, 10114]);
  report = await collectReport({ appVersion: '1.0.0', library, tools: tools() });
  assert.ok(!report.findings.some((item) => item.title === 'Graphics memory kept climbing during the session'));
  memory([322, 1225, 7000, 7100, 7200, 7300, 7600, 8000, 8500, 9000, 9500, 10000, 10500, 11000, 11500, 12000, 12500, 13000, 13500, 14000, 14500]);
  report = await collectReport({ appVersion: '1.0.0', library, tools: tools() });
  assert.match(report.findings.find((item) => item.title === 'Graphics memory kept climbing during the session').detail, /Up 6400 MB in 70 minutes, to 14000 MB/);
  // With OptiShade's HDR steps in the game: a note on matching the look's brightness instead of the warning.
  fs.mkdirSync(path.join(exeDir, 'OptiShade', 'Shaders', 'OptiShade'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Shaders', 'OptiShade', 'OptiShade_HDR10.fx'), '// steps');
  report = await collectReport({ appVersion: '1.0.0', library, tools: tools() });
  assert.ok(report.findings.some((item) => item.title === 'The game shows HDR'));
  assert.ok(!report.findings.some((item) => item.title === 'The game shows HDR, but its looks are set up for SDR'));
  // A 10-bit SDR picture isn't HDR, and neither is one that was HDR first. The colour space the game asks for is.
  const saysHdr = async (feed, effects) => {
    fs.writeFileSync(path.join(exeDir, 'OptiShade', 'dlss5-feed.log'), feed);
    fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'), effects);
    return (await collectReport({ appVersion: '1.0.0', library, tools: tools() })).findings.some((item) => item.title === 'The game shows HDR');
  };
  const tenBit = 'warning: V__back_buffer: texture does not support sRGB sampling (back buffer format is not RGBA8)\r\n';
  const asked = (space) => `21:27:20:078 [13940] | INFO  | Redirecting IDXGISwapChain3::SetColorSpace1(ColorSpace = ${space}) ...\r\n`;
  assert.equal(await saysHdr('21:27:20.073  [feed] swapchain colour space: sRGB G2.2 BT.709 (SDR)\r\n', asked(0) + tenBit), false);
  assert.equal(await saysHdr('', asked(12) + asked(0) + tenBit), false);
  assert.equal(await saysHdr('', asked(12) + tenBit), true);
  assert.equal(await saysHdr('', asked(1)), true);
  // Said once, in the middle of a long log.
  const long = 'a line about something else entirely, over and over\r\n'.repeat(4000);
  assert.equal(await saysHdr('', long + asked(12) + long), true);
  assert.equal(await saysHdr('', long + asked(12) + long + asked(0) + long), false);
});
