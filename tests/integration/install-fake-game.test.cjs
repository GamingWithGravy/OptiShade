'use strict';

// End to end on a fake DX12 game folder using the real built runtimes:
// inspect → plan → install → re-inspect (shows Installed, not a conflict)
// → damage → repair → uninstall (folder back to how it was).
// Skipped when the runtimes have not been built on this PC.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectGame } = require('@optishade/pe-inspect');
const { planGame } = require('@optishade/fusion-planner');
const { buildFileSet, createInstaller, applyReceiptOwnership } = require('@optishade/game-installer');
const { buildPe } = require('../../packages/pe-inspect/tests/pe-builder.cjs');

const runtimesDir = path.resolve(__dirname, '..', '..', 'delete when work is complete', 'runtime-builds');
const built = ['upscaling-runtime/64/OptiShadeFusion.dll', 'effects-runtime/64/OptiShadeEffects64.dll', 'effect-packs/standard/files.json', 'effect-packs/fusion-cinema/files.json']
  .every((rel) => fs.existsSync(path.join(runtimesDir, rel)));
// OptiMFG is fetched from its official release at install time; the tests use a stand-in
// file in that fetched location, so they don't depend on the download or on antivirus.
const framegenPath = path.join(os.tmpdir(), 'optishade-e2e-fetched-OptiMFG.asi');
fs.writeFileSync(framegenPath, 'stand-in for the fetched OptiMFG release');
const RTX50 = { hasNvidiaRtx: true, bestRtxSeries: 50, vendors: ['nvidia'] };

function makeGame() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-e2e-game-'));
  fs.writeFileSync(path.join(dir, 'Sim.exe'), buildPe({ imports: ['KERNEL32.dll', 'dxgi.dll'] }));
  fs.mkdirSync(path.join(dir, 'D3D12'));
  fs.writeFileSync(path.join(dir, 'D3D12', 'D3D12Core.dll'), buildPe({ dll: true }));
  for (const name of ['nvngx_dlss.dll', 'nvngx_dlssg.dll', 'sl.interposer.dll']) fs.writeFileSync(path.join(dir, name), buildPe({ dll: true }));
  return dir;
}

function snapshot(dir) {
  const out = [];
  const walk = (current, prefix = '') => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { out.push(`${rel}/`); walk(path.join(current, entry.name), rel); } else out.push(`${rel}:${fs.statSync(path.join(current, entry.name)).size}`);
    }
  };
  walk(dir);
  return out.sort();
}

async function scanAndPlan(exe, installer, choices = {}) {
  const inspection = await inspectGame(exe);
  const game = {
    installKey: 'e2e', exeConfirmed: true, bitness: inspection.bitness, api: inspection.api,
    loaders: inspection.loaders, features: inspection.features, effects: inspection.effects,
  };
  const owned = applyReceiptOwnership(game, await installer.readReceipt('e2e'));
  return { game: owned, plan: planGame(owned, RTX50, choices) };
}

test('full lifecycle on a fake DX12 game with the real runtimes', { skip: !built && 'runtimes not built' }, async () => {
  const dir = makeGame();
  const exe = path.join(dir, 'Sim.exe');
  const before = snapshot(dir);
  const installer = createInstaller({ settleMs: 0, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-e2e-data-')) });

  let { plan } = await scanAndPlan(exe, installer);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.apiName, 'DirectX 12');
  assert.equal(plan.loader.file, 'dxgi.dll');
  assert.equal(plan.components.optimfg.state, 'available');

  const files = buildFileSet(plan, { runtimesDir, framegenPath, components: { optimfg: true, includedLooks: ['airbornegeek', 'fusion-cinema'] } });
  const result = await installer.install({ gameKey: 'e2e', gameName: 'Sim', exeDir: dir, files, plan });
  assert.equal(result.status, 'installed', result.error);
  assert.ok(fs.existsSync(path.join(dir, 'OptiShade', 'Looks', 'MyLook.ini')), 'starting look installed');
  assert.ok(fs.existsSync(path.join(dir, 'OptiShade', 'Shaders', 'SweetFX', 'CAS.fx')), 'effect packs installed');
  // Every effect the starting look turns on is installed.
  const look = fs.readFileSync(path.join(dir, 'OptiShade', 'Looks', 'AirborneGeek_v4.ini'), 'utf8') + fs.readFileSync(path.join(dir, 'OptiShade', 'Looks', 'Gravy - Fusion Cinema Custom v1.ini'), 'utf8');
  const shaders = files.filter((file) => file.path.startsWith('OptiShade/Shaders/')).map((file) => path.basename(file.path));
  for (const technique of look.match(/^Techniques=(.*)$/m)[1].split(',')) {
    assert.ok(shaders.includes(technique.split('@')[1]), `starting look needs ${technique}`);
  }

  // Re-scan: the installed loader is OptiShade's, not "another upscaler mod".
  ({ plan } = await scanAndPlan(exe, installer));
  assert.equal(plan.status, 'installed');
  assert.equal(plan.conflicts.length, 0);

  // Damage one runtime file, then repair.
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), 'broken');
  assert.equal((await installer.verify('e2e')).healthy, false);
  assert.equal((await installer.repair({ gameKey: 'e2e', gameName: 'Sim', files, plan })).status, 'installed');
  assert.equal((await installer.verify('e2e')).healthy, true);

  // Uninstall returns the folder to exactly how it was.
  assert.equal((await installer.uninstall({ gameKey: 'e2e' })).status, 'uninstalled');
  assert.deepEqual(snapshot(dir), before);
});

test('keeping the user effects mod: OptiShade installs alongside and never touches it', { skip: !built && 'runtimes not built' }, async () => {
  const signatures = require('../../packages/pe-inspect/data/mod-signatures.json');
  const effectsName = signatures.productStrings.find((item) => item.owner === 'effects-injector').text;
  const dir = makeGame();
  const exe = path.join(dir, 'Sim.exe');
  const pad = (text) => Buffer.from(`${text}\0`, 'utf16le');
  const theirs = Buffer.concat([buildPe({ dll: true }), pad('ProductName'), pad(effectsName), pad('ProductVersion'), pad('6.4.1.1914')]);
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), theirs);
  const before = snapshot(dir);
  const installer = createInstaller({ settleMs: 0, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-e2e-data-')) });

  let { plan } = await scanAndPlan(exe, installer);
  assert.equal(plan.status, 'choice-needed');
  ({ plan } = await scanAndPlan(exe, installer, { effectsChoice: 'alongside' }));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.loader.file, 'winmm.dll');

  const files = buildFileSet(plan, { runtimesDir, framegenPath, components: { optimfg: true } });
  assert.equal(files.some((file) => file.role === 'effects-runtime'), false, 'no second effects runtime');
  assert.equal((await installer.install({ gameKey: 'e2e', gameName: 'Sim', exeDir: dir, files, plan })).status, 'installed');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'dxgi.dll')), theirs);

  // Re-scan without a choice: still installed, still alongside.
  ({ plan } = await scanAndPlan(exe, installer));
  assert.equal(plan.status, 'installed');
  assert.equal(plan.sharedEffects, true);

  await installer.uninstall({ gameKey: 'e2e' });
  assert.deepEqual(snapshot(dir), before);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'dxgi.dll')), theirs);
});

test('another mod in dxgi.dll kept: OptiShade loads as winmm.dll beside it, and can set it aside later', { skip: !built && 'runtimes not built' }, async () => {
  const dir = makeGame();
  const exe = path.join(dir, 'Sim.exe');
  const pad = (text) => Buffer.from(`${text}\0`, 'utf16le');
  const theirs = Buffer.concat([buildPe({ dll: true }), pad('CompanyName'), pad('Someone Else'), pad('ProductName'), pad('Some Other Mod')]);
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), theirs);
  const before = snapshot(dir);
  const installer = createInstaller({ settleMs: 0, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-e2e-data-')) });

  let { plan } = await scanAndPlan(exe, installer);
  assert.equal(plan.status, 'conflict');
  assert.equal(plan.besideOffer, 'winmm.dll');
  ({ plan } = await scanAndPlan(exe, installer, { loadBeside: true }));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.loader.file, 'winmm.dll');

  const files = buildFileSet(plan, { runtimesDir, framegenPath, components: { optimfg: true } });
  const check = await installer.preview({ gameKey: 'e2e', exeDir: dir, files, setAside: plan.setAside });
  assert.deepEqual(check.conflicts, [], 'nothing in the way, so Install is not disabled');
  const result = await installer.install({ gameKey: 'e2e', gameName: 'Sim', exeDir: dir, files, plan, choices: { loadBeside: plan.loadBeside } });
  assert.equal(result.status, 'installed', result.error);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'dxgi.dll')), theirs, 'their dxgi.dll is untouched');
  assert.ok(fs.existsSync(path.join(dir, 'winmm.dll')));
  assert.equal((await installer.readReceipt('e2e')).loadBeside, true);

  // Re-scan without a choice: still installed beside it, and the choice is kept.
  ({ plan } = await scanAndPlan(exe, installer));
  assert.equal(plan.status, 'installed');
  assert.equal(plan.loadBeside, true);
  assert.equal(plan.loader.file, 'winmm.dll');

  // Set it aside after all: the file moves, and the receipt no longer says beside.
  ({ plan } = await scanAndPlan(exe, installer, { setAside: true }));
  assert.deepEqual(plan.setAside, ['dxgi.dll']);
  const again = buildFileSet(plan, { runtimesDir, framegenPath, components: { optimfg: true } });
  assert.equal((await installer.install({ gameKey: 'e2e', gameName: 'Sim', exeDir: dir, files: again, plan, choices: { loadBeside: plan.loadBeside }, setAside: plan.setAside })).status, 'installed');
  assert.equal((await installer.readReceipt('e2e')).loadBeside, undefined);
  assert.notDeepEqual(fs.existsSync(path.join(dir, 'dxgi.dll')) ? fs.readFileSync(path.join(dir, 'dxgi.dll')) : null, theirs, 'their dxgi.dll is moved aside');

  await installer.uninstall({ gameKey: 'e2e' });
  assert.deepEqual(snapshot(dir), before);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'dxgi.dll')), theirs, 'put back on uninstall');
});
