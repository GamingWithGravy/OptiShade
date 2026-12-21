'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { createLogPackage } = require('../src/index.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'log-package');
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

test('Send logs packs the report, the logs, what happened and chosen crash dumps, without the user folder', { skip: !fs.existsSync(tar) && 'no tar on this PC' }, async () => {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'run-'));
  const home = path.join(dir, 'Users', 'someone');
  const exeDir = path.join(dir, 'Game');
  fs.mkdirSync(path.join(exeDir, 'OptiShade'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), `loaded from ${home}\\AppData\\x\r\n`);
  fs.mkdirSync(path.join(exeDir, 'OptiShade', 'Looks'));
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.ini'), '[DlssNr]\nStyle=1\n');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.ini'), '[GENERAL]\r\nPresetPath=.\\Looks\\Sharp.ini\r\n');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Looks', 'Sharp.ini'), 'Techniques=Sharpen');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadePrefs.ini'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[Keys]\r\nNeural=1', 'utf16le')]));
  const crashDir = path.join(dir, 'CrashDumps');
  fs.mkdirSync(crashDir);
  fs.writeFileSync(path.join(crashDir, 'Game.exe.1234.dmp'), Buffer.alloc(1024, 1));
  fs.writeFileSync(path.join(crashDir, 'Other.exe.99.dmp'), Buffer.alloc(1024, 2));
  // NVIDIA frame generation's own dump, named in the report; one outside its folder is never taken.
  const streamlineDir = path.join(dir, 'Streamline');
  const slDump = path.join(streamlineDir, 'Game', '111', 'sl-sha.dmp');
  fs.mkdirSync(path.dirname(slDump), { recursive: true });
  fs.writeFileSync(slDump, Buffer.alloc(512, 3));
  const report = { createdAt: new Date().toISOString(), appVersion: '1.0.4', windows: 'test', gpus: [], gamesFound: 1, findings: [{ level: 'ok', game: null, title: 'No problems found', detail: '', fix: '' }],
    games: [{ name: 'Test Game', exeName: 'Game.exe', exeDir, api: 'DirectX 12', files: [], healthy: true, missingEffects: [], logs: [slDump, path.join(crashDir, 'Other.exe.99.dmp')].map((dump) => ({ name: 'Fusion.log', size: 0, errors: [], last: [], streamlineCrash: { dump } })), conflicts: [], removedLooks: [], note: `${home}\\Documents` }] };
  const destination = path.join(dir, 'out', 'logs.zip');
  const result = await createLogPackage({ report, destination, description: 'It crashed on landing.', includeDumps: true, exeNames: ['Game.exe'], workDir: path.join(dir, 'work'), home, crashDir, streamlineDir });
  assert.equal(result.logs, 1);
  assert.equal(result.dumps, 2, 'only the game\'s own dump');
  const out = path.join(dir, 'unpacked');
  fs.mkdirSync(out);
  assert.equal(spawnSync(tar, ['-xf', destination, '-C', out]).status, 0);
  assert.ok(fs.existsSync(path.join(out, 'Report.txt')) && fs.existsSync(path.join(out, 'Report.json')));
  assert.match(fs.readFileSync(path.join(out, 'What happened.txt'), 'utf8'), /crashed on landing/);
  assert.ok(fs.existsSync(path.join(out, 'Crash dumps', 'Game.exe.1234.dmp')));
  const setting = (name) => fs.readFileSync(path.join(out, 'Settings', 'Test Game', name), 'utf8');
  assert.match(setting('Fusion.ini.txt'), /Style=1/);
  assert.match(setting('OptiShadePrefs.ini.txt'), /Neural=1/, 'readable whatever it was saved as');
  assert.match(setting('Look in use - Sharp.ini.txt'), /Sharpen/);
  for (const file of ['Report.json', path.join('Logs', 'Test Game', 'Fusion.log.txt')]) {
    const text = fs.readFileSync(path.join(out, file), 'utf8');
    assert.ok(!text.includes('someone'), `${file} names the user folder`);
    assert.match(text, /%USERPROFILE%/);
  }
});

test("NVIDIA's GPU crash summary is read out of a game dump, even one too big to send, and goes in the report", { skip: !fs.existsSync(tar) && 'no tar on this PC' }, async () => {
  const { gpuCrashSummaries } = require('../src/gpu-crash-summary.cjs');
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'gpu-'));
  const crashDir = path.join(dir, 'CrashDumps');
  fs.mkdirSync(crashDir);
  const json = '{"Aftermath report":[{"Base info":{"Application name":"flightsimulator2024.exe","Dump date":"Tue Dec 15 10:27:53 2026"}},{"Display driver info":{"Version":"621.47"}},{"Device info":{"Adapter reset occurred":false,"Device state":"Error_DMA_PageFault","Engine reset occurred":true}},{"GPU info":{"Adapter name":"AD103-A"}},{"Page fault info":{"Access Type":"Write","Client":"Graphics Processing Cluster","Engine":"Graphics","Fault Type":"Failed to translate the virtual address.","GPU virtual address":34112602112}},{"ApplicationName":"Microsoft Flight Simulator 2024"},{"ApplicationVersion":"1.9.36.0"},{"Faulted Warps":[{"Fault Name":"MMU Fault Error","Fault Description":"A shader instruction caused an MMU fault."}]},{"Fingerprint":{"Hash":13001607102151618304,"Quality":10}}],"Resource Infos":[]}';
  // The report sits across the reader's 8 MB pieces, between other memory, ended by a zero byte.
  const at = 8 * 1024 * 1024 - 7;
  const dump = Buffer.alloc(at + json.length + 4096, 0x41);
  dump.write(json, at, 'utf8');
  dump[at + json.length] = 0;
  fs.writeFileSync(path.join(crashDir, 'Game.exe.77.dmp'), dump);
  fs.writeFileSync(path.join(crashDir, 'Game.exe.78.dmp'), Buffer.alloc(2048, 3));

  const found = await gpuCrashSummaries([{ name: 'Game.exe.77.dmp', file: path.join(crashDir, 'Game.exe.77.dmp') }, { name: 'Game.exe.78.dmp', file: path.join(crashDir, 'Game.exe.78.dmp') }]);
  assert.equal(found.length, 1, 'a dump without a report is left out');
  const text = found[0].lines.join('\n');
  assert.match(text, /State: Error_DMA_PageFault, engine reset/);
  assert.match(text, /Page fault: Write by Graphics Processing Cluster on Graphics \(Failed to translate the virtual address\.\)/);
  assert.match(text, /Graphics: AD103-A, driver 621\.47/);
  assert.match(text, /Fingerprint: 13001607102151618304 \(quality 10\)/, 'the hash exactly as written');

  const exeDir = path.join(dir, 'Game');
  fs.mkdirSync(path.join(exeDir, 'OptiShade'), { recursive: true });
  const report = { createdAt: new Date().toISOString(), appVersion: '1.0.0', windows: 'test', gpus: [], gamesFound: 1, findings: [{ level: 'ok', game: null, title: 'No problems found', detail: '', fix: '' }],
    games: [{ name: 'Test Game', exeName: 'Game.exe', exeDir, api: 'DirectX 12', files: [], healthy: true, missingEffects: [], logs: [], conflicts: [], removedLooks: [] }] };
  const destination = path.join(dir, 'out', 'logs.zip');
  await createLogPackage({ report, destination, includeDumps: false, exeNames: ['Game.exe'], workDir: path.join(dir, 'work'), home: path.join(dir, 'home'), crashDir, streamlineDir: path.join(dir, 'none') });
  const out = path.join(dir, 'unpacked');
  fs.mkdirSync(out);
  assert.equal(spawnSync(tar, ['-xf', destination, '-C', out]).status, 0);
  assert.match(fs.readFileSync(path.join(out, 'Report.txt'), 'utf8'), /NVIDIA GPU crash summaries[\s\S]*Game\.exe\.77\.dmp[\s\S]*Error_DMA_PageFault/);
  assert.ok(fs.existsSync(path.join(out, 'Crash dumps', 'GPU crash summary - Game.exe.77.dmp.json.txt')));
  assert.equal(fs.existsSync(path.join(out, 'Crash dumps', 'Game.exe.77.dmp')), false, 'dumps not ticked: the dump itself stays on the PC');
});

test('traffic liveries: each sim settings file\'s Community folder, the base package, the tool\'s settings and newest log', async () => {
  const { trafficLiveries } = require('../src/log-package.cjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-fsltl-'));
  const appData = path.join(base, 'Roaming');
  const localAppData = path.join(base, 'Local');
  const packages = path.join(base, 'Packages2024');
  fs.mkdirSync(path.join(packages, 'Community', 'fsltl-traffic-base'), { recursive: true });
  fs.mkdirSync(path.join(appData, 'Microsoft Flight Simulator 2024'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'Microsoft Flight Simulator 2024', 'UserCfg.opt'), `InstalledPackagesPath "${packages}"\n`);
  fs.mkdirSync(path.join(appData, 'Microsoft Flight Simulator'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'Microsoft Flight Simulator', 'UserCfg.opt'), 'InstalledPackagesPath "X:\\\\Nowhere"\n');
  fs.mkdirSync(path.join(appData, 'fsltl-trafic-injector', 'Logs'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'fsltl-trafic-injector', 'fsltl-trafficinjector-config.json'), '{"a":1}');
  fs.writeFileSync(path.join(appData, 'fsltl-trafic-injector', 'Logs', 'log-1.txt'), 'injected 12 aircraft');
  const found = await trafficLiveries({ APPDATA: appData, LOCALAPPDATA: localAppData });
  assert.match(found.summary, /MSFS 2024 \(Steam\)/);
  assert.match(found.summary, /fsltl-traffic-base: a folder in Community/);
  assert.match(found.summary, /more than one Flight Simulator settings file/);
  assert.deepEqual(found.files.map((file) => file.name).sort(), ['fsltl-trafficinjector-config.json', 'log-1.txt']);
  assert.equal(await trafficLiveries({ APPDATA: path.join(base, 'none'), LOCALAPPDATA: path.join(base, 'none') }), null);
});
