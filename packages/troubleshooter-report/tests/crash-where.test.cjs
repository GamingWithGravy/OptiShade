'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { parseDump, knownFix, ownerOf } = require('../src/crash-where.cjs');
const { collectReport } = require('../src/index.cjs');

// A minimal minidump: a header, an exception stream and a module list with one module.
function fakeDump({ base = 0x7ff600000000n, size = 0x600000, at = 0x125dde, stamp = 0x6b2189de, file = 'C:\\Game\\OptiShade\\OptiShadeEffects64.dll' } = {}) {
  const name = Buffer.from(file, 'utf16le');
  const header = 32, directory = header, exception = directory + 24, modules = exception + 168, text = modules + 4 + 108;
  const buffer = Buffer.alloc(text + 4 + name.length);
  buffer.write('MDMP', 0, 'latin1');
  buffer.writeUInt32LE(2, 8);
  buffer.writeUInt32LE(directory, 12);
  buffer.writeUInt32LE(6, directory); buffer.writeUInt32LE(168, directory + 4); buffer.writeUInt32LE(exception, directory + 8);
  buffer.writeUInt32LE(4, directory + 12); buffer.writeUInt32LE(4 + 108, directory + 16); buffer.writeUInt32LE(modules, directory + 20);
  buffer.writeUInt32LE(0xc0000005, exception + 8);
  buffer.writeBigUInt64LE(base + BigInt(at), exception + 24);
  buffer.writeUInt32LE(1, modules);
  buffer.writeBigUInt64LE(base, modules + 4);
  buffer.writeUInt32LE(size, modules + 12);
  buffer.writeUInt32LE(stamp, modules + 20);
  buffer.writeUInt32LE(text, modules + 24);
  buffer.writeUInt32LE(name.length, text);
  name.copy(buffer, text + 4);
  return buffer;
}

test('a dump says which file crashed and where, and a crash a later release fixes is recognised by its exact build', () => {
  const where = parseDump(fakeDump());
  assert.equal(where.module.name, 'OptiShadeEffects64.dll');
  assert.equal(where.module.offset, 0x125dde);
  assert.equal(knownFix(where).fixedIn, '1.0.149');
  assert.equal(knownFix(parseDump(fakeDump({ stamp: 0x6b2189df }))), null, 'another build of the same file is not assumed to be the same crash');
  assert.equal(knownFix(parseDump(fakeDump({ at: 0x125de0 }))), null, 'another place in it neither');
  assert.equal(parseDump(Buffer.from('not a dump')), null);
  assert.equal(parseDump(fakeDump({ at: 0x700000 })).module, null, 'an address outside every module names none');
});

test("the loader OptiShade put beside the game is OptiShade's even with a Windows name; Windows' own dxgi.dll is Windows'", () => {
  const game = { exeName: 'FlightSimulator.exe', exeDir: 'C:\\Games\\MSFS', loader: 'dxgi.dll' };
  assert.equal(ownerOf(parseDump(fakeDump({ file: 'C:\\Games\\MSFS\\dxgi.dll', stamp: 1 })), game), 'optishade');
  assert.equal(ownerOf(parseDump(fakeDump({ file: 'C:\\Windows\\System32\\dxgi.dll', stamp: 1 })), game), 'windows');
  assert.equal(ownerOf(parseDump(fakeDump({ file: 'C:\\Games\\MSFS\\FlightSimulator.exe', stamp: 1 })), game), 'game');
  assert.equal(ownerOf(parseDump(fakeDump({ file: 'C:\\Games\\MSFS\\sl.interposer.dll', stamp: 1 })), game), 'nvidia');
  // An Xbox game runs from WindowsApps, not from the folder OptiShade installed in.
  const store = 'C:\\Program Files\\WindowsApps\\Microsoft.Limitless_1.9.37.0_x64__8wekyb3d8bbwe\\';
  assert.equal(ownerOf(parseDump(fakeDump({ file: `${store}dxgi.dll`, stamp: 1 })), game), 'optishade');
  assert.equal(ownerOf(parseDump(fakeDump({ file: `${store}OptiShade\\Other.dll`, stamp: 1 })), game), 'optishade');
  assert.equal(ownerOf(parseDump(fakeDump({ file: `${store}winmm.dll`, stamp: 1 })), game), 'other');
});

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'troubleshooter');
function setup(name) {
  fs.mkdirSync(root, { recursive: true });
  const exeDir = fs.mkdtempSync(path.join(root, 'crash-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  const local = path.join(exeDir, 'local');
  fs.mkdirSync(path.join(local, 'CrashDumps'), { recursive: true });
  const game = { id: name, installKey: `key-${name}`, name, store: 'steam', exePath: path.join(exeDir, 'FlightSimulator.exe'), installed: { at: 'x' }, plan: { apiName: 'DirectX 12', bitness: 64, conflicts: [] } };
  const tools = {
    readReceipt: async () => ({ exeDir, mode: 'full', loader: 'dxgi.dll', installedAt: '2026-11-17T10:00:00Z', files: [{ path: 'dxgi.dll', role: 'loader' }] }),
    verify: async () => ({ healthy: true, files: [{ path: 'dxgi.dll', state: 'ok' }] }),
    inventory: async () => ({ usedByLooks: [] }),
    isRunning: async () => false,
  };
  return { exeDir, local, game, tools };
}

test('the game\'s crash dumps say where it crashed: a crash a newer release fixes, and otherwise whose file it was', async () => {
  const { exeDir, local, game, tools } = setup('Flight Sim');
  fs.writeFileSync(path.join(local, 'CrashDumps', 'FlightSimulator.exe.100.dmp'), fakeDump());
  fs.writeFileSync(path.join(local, 'CrashDumps', 'FlightSimulator.exe.101.dmp'), fakeDump({ file: path.join(exeDir, 'dxgi.dll'), stamp: 7, at: 0x1000 }));
  fs.writeFileSync(path.join(local, 'CrashDumps', 'OtherGame.exe.1.dmp'), fakeDump());
  const report = await collectReport({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  const fixed = report.findings.filter((item) => /fixes$/.test(item.title));
  assert.equal(fixed.length, 1);
  assert.match(fixed[0].title, /1\.0\.149/);
  assert.match(fixed[0].detail, /1\.0\.148's OptiShadeEffects64\.dll/);
  const where = report.findings.find((item) => item.title === 'Where the game crashed');
  assert.match(where.detail, /dxgi\.dll\+0x1000, one of OptiShade's own files/);
});

test("Image Effects turning the game's picture away at the last start is a problem naming what was in between; taking it through another layer is said too", async () => {
  const { exeDir, local, game, tools } = setup('Flight Sim 2020');
  const log = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log');
  fs.writeFileSync(log, "10:00:00:000 [ 1] | INFO  | Redirecting IDXGIFactory2::CreateSwapChainForHwnd(...) ...\n10:00:00:001 [ 1] | WARN  | Skipping swap chain because it was created without a proxy Direct3D device.\n10:00:00:001 [ 1] | WARN  | The swap chain's Direct3D 12 queue has no proxy: device known, queue type 0, not asked to join.\n");
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), "[10:00:00.000] [W] StreamlineHooks::streamlineLogCallback [streamline][warn]dxgifactory.cpp:59[queryDevice] Detected base interface 'ID3D12CommandQueue' while expecting SL proxy\n");
  let report = await collectReport({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  const skipped = report.findings.find((item) => item.title === "Image Effects didn't take the game's picture");
  assert.equal(skipped.level, 'problem');
  assert.match(skipped.detail, /In between: the game's NVIDIA Streamline, Direct3D 12 queue \(device known, queue type 0, not asked to join\)\./);

  fs.writeFileSync(log, "10:00:00:001 [ 1] | INFO  | Swap chain made with the original Direct3D 12 queue: using its proxy queue.\n10:00:00:002 [ 1] | INFO  | Recreated runtime environment on runtime 0000 ('x').\n");
  report = await collectReport({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  assert.ok(!report.findings.some((item) => item.title === "Image Effects didn't take the game's picture"));
  assert.equal(report.findings.find((item) => /through another layer/.test(item.title)).level, 'info');

  fs.writeFileSync(log, "10:00:00:001 [ 1] | INFO  | Swap chain made with a Direct3D 12 queue from outside, on a known device: made a proxy queue for it.\n10:00:00:002 [ 1] | INFO  | Recreated runtime environment on runtime 0000 ('x').\n");
  report = await collectReport({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  assert.equal(report.findings.find((item) => /through another layer/.test(item.title)).level, 'info');

  fs.writeFileSync(log, "10:00:00:001 [ 1] | WARN  | Skipping swap chain because it was created without a proxy Direct3D device.\n10:00:00:002 [ 1] | INFO  | Recreated runtime environment on runtime 0000 ('x').\n");
  report = await collectReport({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  assert.ok(!report.findings.some((item) => /Image Effects/.test(item.title)), 'a second window skipped while the game\'s own picture was taken is no finding');
});

test('another effects mod that started first is named as the reason Image Effects was off, once', async () => {
  const { exeDir, local, game, tools } = setup('Flight Sim 2024');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'), "15:18:02:120 [23132] | WARN  | Another ReShade instance was already loaded from 'C:\\Games\\Flight Sim\\dxgi.dll'! Aborting initialization ...\n15:18:02:120 [23132] | INFO  | Exiting ...\n");
  const report = () => collectReport({ appVersion: '1.0.155', library: { games: [game], system: { gpus: [] } }, tools, env: { LOCALAPPDATA: local } });
  const title = 'Another effects mod keeps Image Effects from starting';
  fs.rmSync(path.join(exeDir, 'dxgi.dll'), { force: true });
  const gone = (await report()).findings.find((item) => item.title === title);
  assert.deepEqual([gone.level, gone.fix], ['info', 'That file is gone now, so the next start should be fine.']);
  fs.writeFileSync(path.join(exeDir, 'dxgi.dll'), Buffer.from('ReShade', 'utf16le'));
  const { findings } = await report();
  const now = findings.filter((item) => item.title === title);
  assert.equal(now.length, 1);
  assert.equal(now[0].level, 'problem');
  assert.match(now[0].detail, /dxgi\.dll was there first/);
  assert.match(now[0].fix, /press Set aside dxgi\.dll/);
  assert.ok(!findings.some((item) => /Other files load beside/.test(item.title)));
});

// A dump of a thread that ran out of stack: Windows' own file as the place, and one return address over and over.
function loopDump({ times = 300, stamp = 0x6b281301, at = 0x21eb29, padding = 0, file = 'C:\\Game\\OptiShade\\OptiShadeEffects64.dll' } = {}) {
  const name = Buffer.from(file, 'utf16le');
  const base = 0x7ff600000000n;
  const header = 32, exception = header + 36, modules = exception + 168, text = modules + 112, threads = text + 4 + name.length, stack = threads + 52 + padding;
  const buffer = Buffer.alloc(stack + times * 16);
  buffer.write('MDMP', 0, 'latin1');
  buffer.writeUInt32LE(3, 8); buffer.writeUInt32LE(header, 12);
  [[6, 168, exception], [4, 112, modules], [3, 52, threads]].forEach((item, i) => item.forEach((value, j) => buffer.writeUInt32LE(value, header + i * 12 + j * 4)));
  buffer.writeUInt32LE(77, exception); buffer.writeUInt32LE(0xc00000fd, exception + 8); buffer.writeBigUInt64LE(0x7ffc00000000n, exception + 24);
  buffer.writeUInt32LE(1, modules); buffer.writeBigUInt64LE(base, modules + 4); buffer.writeUInt32LE(0x600000, modules + 12); buffer.writeUInt32LE(stamp, modules + 20); buffer.writeUInt32LE(text, modules + 24);
  buffer.writeUInt32LE(name.length, text); name.copy(buffer, text + 4);
  buffer.writeUInt32LE(1, threads); buffer.writeUInt32LE(77, threads + 4); buffer.writeUInt32LE(times * 16, threads + 36); buffer.writeUInt32LE(stack, threads + 40);
  for (let i = 0; i < times; i += 1) buffer.writeBigUInt64LE(base + BigInt(at), stack + i * 16);
  return buffer;
}

test('two functions calling each other without end are known by what fills the stack, wherever the thread finally fell', () => {
  const where = parseDump(loopDump());
  assert.equal(where.module, null);
  assert.deepEqual(where.loops, [{ module: 'OptiShadeEffects64.dll', stamp: 0x6b281301, offset: 0x21eb29, times: 300 }]);
  assert.equal(knownFix(where).fixedIn, '1.0.150');
  assert.equal(knownFix(parseDump(loopDump({ times: 5 }))), null, 'a call that is there a few times is no loop');
  assert.equal(knownFix(parseDump(loopDump({ stamp: 1 }))), null, 'another build is not assumed to be the same');
  // Fusion Engine calling itself, under whichever loader name it has; and with the stack moved by four bytes.
  for (const file of ['C:\\Game\\dxgi.dll', 'C:\\Game\\winmm.dll']) assert.match(knownFix(parseDump(loopDump({ stamp: 0x6b2951f0, at: 0x1799c5, file }))).what, /calling itself/);
  assert.match(knownFix(parseDump(loopDump({ stamp: 0x6b2a9ac7, at: 0x17bad5, file: 'C:\\Game\\dxgi.dll', padding: 4 }))).what, /calling itself/);
});

test('a large dump is read in parts; an overlay the game crashed in is named; a game with older files is told', async (t) => {
  const { exeDir, local, game, tools } = setup('Flight Sim 2024');
  const large = path.join(local, 'CrashDumps', 'FlightSimulator.exe.200.dmp');
  t.after(() => fs.rmSync(large, { force: true }));
  fs.writeFileSync(large, loopDump({ padding: 70 * 1024 * 1024 }));
  const feed = path.join(exeDir, 'OptiShade', 'dlss5-feed.log');
  fs.writeFileSync(feed, '08:05:35.050  ### CRASH RECORDED ###  exception 0xC0000005 (reading address 0000000000000012) at 000002110186BB46 in C:\\Program Files (x86)\\ASUS\\GPUTweakIII\\GTIII-OSD\\x64\\GTIII-OSD64.dll; this add-on was last doing: nothing yet\n');
  const input = (more) => ({ appVersion: '1.0.150', library: { games: [game], system: { gpus: [] } }, tools: { ...tools, ...more }, env: { LOCALAPPDATA: local } });
  let report = await collectReport(input({ behind: async () => [{ id: game.id, name: game.name, parts: ['Fusion Engine', 'Image Effects'] }] }));
  assert.match(report.findings.find((item) => item.title === 'A crash OptiShade 1.0.150 fixes').detail, /controller read back and forth/);
  const overlay = report.findings.find((item) => item.title === "The game crashed in ASUS GPU Tweak III's overlay");
  assert.equal(overlay.level, 'problem');
  assert.match(overlay.detail, /GTIII-OSD64\.dll/);
  assert.match(report.findings.find((item) => /newest OptiShade files/.test(item.title)).detail, /Fusion Engine, Image Effects/);

  fs.writeFileSync(feed, '08:05:35.050  ### CRASH RECORDED ###  exception 0xC0000005 at 0000 in C:\\Game\\Other.dll; this add-on was last doing: nothing yet\n');
  report = await collectReport(input({ behind: async () => { throw new Error('offline'); } }));
  assert.ok(!report.findings.some((item) => /overlay$|newest OptiShade files/.test(item.title)), 'a file of nobody we know is no overlay, and a failed check says nothing');
});
