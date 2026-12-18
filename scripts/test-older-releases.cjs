'use strict';

// Developer only: every published OptiShade release, laid out in dummy game folders as it leaves a game, then found,
// listed and replaced by OptiShade 1.0, and OptiShade 1.0 put in. Proves nothing of an older release is left to load
// beside 1.0, and that nothing that isn't an older release's is touched.
//
//   node scripts/test-older-releases.cjs <mirror folder>
//
// The mirror (see scripts/build-old-release-files.cjs) holds the live release branches' packages unpacked
// (extracted/), the launcher builds (launcher-stable/launcher/<version>/OptiShade.exe) and the program files cut out
// of the legacy 0.x executables (legacy-carved/). Nothing from it is run. Everything is written under
// "delete when work is complete/test-results/older-releases"; no real game, registry or user folder is touched.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createPreviousRelease } = require('@optishade/previous-release');
const { scanLoaderSlots, detectEffectsInstalls, findOlderCopies } = require('@optishade/pe-inspect');
const { planGame } = require('@optishade/fusion-planner');
const { buildFileSet } = require('@optishade/game-installer');
const { app: OLD_APP } = require('../packages/previous-release/data/old-release.json');

const mirror = process.argv[2];
if (!mirror || !fs.existsSync(path.join(mirror, 'extracted'))) {
  console.error('usage: node scripts/test-older-releases.cjs <mirror folder>');
  process.exit(1);
}
const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const work = path.join(cleanupRoot, 'test-results', 'older-releases');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const versionKey = (text) => text.split(/[.-]/).map((part) => (/^\d+$/.test(part) ? part.padStart(5, '0') : part)).join('.');
function put(dir, relative, content) {
  const file = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (Buffer.isBuffer(content) || typeof content === 'string') fs.writeFileSync(file, content);
  else fs.copyFileSync(content.from, file);
  return file;
}
function tree(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) tree(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

// What OptiShade 1.0 writes into a DirectX 12 game, as a real install writes it (from the built runtimes).
const runtimesDir = path.join(cleanupRoot, 'runtime-builds');
const newPlan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: {} };
const newFiles = buildFileSet(newPlan, { runtimesDir, fetchedPacksDir: path.join(cleanupRoot, 'component-downloads', 'effect-packs'), components: { optimfg: false, imageEffects: true } });
function installNew(gameDir) {
  for (const file of newFiles) put(gameDir, file.path, file.content ?? { from: file.source });
}

// A game: its executable (a real Windows program, so it reads as one), its data and its own DLSS file.
const gameExe = fs.readFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'notepad.exe'));
function makeGame(name) {
  const gameDir = path.join(work, 'games', name);
  put(gameDir, 'Game.exe', gameExe);
  put(gameDir, 'Game.pak', 'the game\'s own data');
  put(gameDir, 'nvngx_dlss.dll', 'the game\'s own DLSS');
  return gameDir;
}

// The old release's per-game record, as its launchers write it (%LOCALAPPDATA%\OptiShade\Games\<id>\manifest.json).
function writeRecord(localAppData, gameDir, version, entries) {
  const id = sha(gameDir).slice(0, 16).toUpperCase();
  const dir = path.join(localAppData, OLD_APP.dataFolderName, 'Games', id);
  fs.mkdirSync(dir, { recursive: true });
  const record = { Version: `P${version}`, Game: gameDir, Status: 'Installed', OwnedDirectories: ['OptiShadeData'], Files: entries };
  fs.writeFileSync(path.join(dir, 'manifest.json'), `\uFEFF${JSON.stringify(record)}`);
}

// Live 1.0.x: the core package, effects and (some installs) frame generation, as its launcher puts them in a game.
const extracted = path.join(mirror, 'extracted');
const packages = fs.readdirSync(extracted);
const core = packages.filter((name) => name.startsWith('OptiShade.Core-')).sort((a, b) => versionKey(a).localeCompare(versionKey(b)));
const effectsPkg = packages.find((name) => name.startsWith('OptiShade.Effects-'));
const mfgPkgs = packages.filter((name) => name.startsWith('OptiShade.OptiMFG-') && fs.existsSync(path.join(extracted, name, 'OptiShadeData', 'OptiMFG', 'Runtime', 'backends', 'headless'))).sort((a, b) => versionKey(a).localeCompare(versionKey(b)));
function liveInstall(gameDir, pkg, { loader, mfg, look }) {
  const entries = [];
  const root = path.join(extracted, pkg);
  for (const relative of tree(root).filter((file) => file !== 'component-package.json')) {
    const target = relative === 'winmm.dll' ? loader : relative;
    put(gameDir, target, { from: path.join(root, relative) });
    entries.push({ Path: target.split('/').join('\\'), Hash: sha(fs.readFileSync(path.join(root, relative))).toUpperCase(), ...(relative === 'winmm.dll' ? { SourcePath: 'winmm.dll' } : {}) });
  }
  const effects = path.join(extracted, effectsPkg);
  for (const relative of tree(effects).filter((file) => file !== 'component-package.json')) put(gameDir, relative, { from: path.join(effects, relative) });
  if (mfg) {
    // Frame generation's loader and plugin go next to the game, from the release's own folder.
    const backend = path.join(extracted, mfg, 'OptiShadeData', 'OptiMFG', 'Runtime', 'backends', 'headless');
    for (const name of fs.readdirSync(path.join(extracted, mfg, 'OptiShadeData', 'OptiMFG', 'Runtime'))) {
      const from = path.join(extracted, mfg, 'OptiShadeData', 'OptiMFG', 'Runtime', name);
      if (fs.statSync(from).isFile()) put(gameDir, `OptiShadeData/OptiMFG/Runtime/${name}`, { from });
    }
    for (const name of ['version.dll', 'version.ini', 'RTX40MFG.asi', 'RTX40MFGCore.dll']) {
      put(gameDir, name, { from: path.join(backend, name) });
      entries.push({ Path: name, Hash: sha(fs.readFileSync(path.join(backend, name))).toUpperCase() });
    }
    put(gameDir, 'RTXMFG-Universal.status.json', '{"state":"ready"}');
  }
  if (look) put(gameDir, 'OptiShadeData/Presets/My flight.ini', 'Techniques=Vibrance@Vibrance.fx\n');
  put(gameDir, 'OptiShadeData/BuildIdentity.json', JSON.stringify({ version: pkg }));
  return entries;
}

// Legacy 0.x: its own loader (the program it carries as OptiScaler.dll) under a loader's name, its effects runtime
// and its data folder. Where it put more than that isn't known without running it, so only these are laid out.
const carvedRoot = path.join(mirror, 'legacy-carved');
const legacy = fs.existsSync(carvedRoot) ? fs.readdirSync(carvedRoot).filter((name) => fs.statSync(path.join(carvedRoot, name)).isDirectory()).sort((a, b) => versionKey(a).localeCompare(versionKey(b))) : [];
function carvedFile(version, name) {
  const file = fs.readdirSync(path.join(carvedRoot, version)).find((item) => item.replace(/^\d+-/, '') === name);
  return file ? path.join(carvedRoot, version, file) : null;
}

const results = [];
function check(label, ok, detail = '') {
  results.push({ label, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
}

async function scenario(label, build, { record = true, newBeside = false, expectFound = true } = {}) {
  const base = path.join(work, 'pc', label.replace(/[^\w.-]+/g, '_'));
  const localAppData = path.join(base, 'Local');
  const root = path.join(localAppData, 'OptiShade 1.0');
  const gameDir = makeGame(label.replace(/[^\w.-]+/g, '_'));
  const before = new Map(['Game.exe', 'Game.pak', 'nvngx_dlss.dll'].map((name) => [name, sha(fs.readFileSync(path.join(gameDir, name)))]));
  const { entries, keep = [] } = await build(gameDir);
  const kept = new Map(keep.map((name) => [name, sha(fs.readFileSync(path.join(gameDir, name)))]));
  if (record && entries) writeRecord(localAppData, gameDir, label, entries);
  if (newBeside) installNew(gameDir);

  const older = createPreviousRelease({ localAppData, root, registry: { queryValue: async () => null, deleteValue: async () => true, deleteKey: async () => true }, images: async () => [] });
  const loaders = await scanLoaderSlots(gameDir);
  const effects = await detectEffectsInstalls(gameDir, loaders);
  const plan = await older.planGame(gameDir);
  if (!expectFound) {
    check(`${label}: nothing of another mod is taken for OptiShade's`, !plan.found && !plan.actions.some((item) => item.action !== 'leave') && !effects.legacy, plan.actions.map((item) => `${item.action} ${item.path}`).join(', '));
    return;
  }
  // The library sees it and stops a plain install: the older release is replaced first.
  const game = { id: 'g', name: label, exePath: path.join(gameDir, 'Game.exe'), exeName: 'Game.exe', exeConfirmed: true, bitness: 64, api: { primary: 'dx12', candidates: ['dx12'] }, apiConfidence: 'high', loaders, effects, installed: newBeside ? { mode: 'full' } : null };
  const status = planGame(game, { gpus: [{ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 4090' }] }).status;
  check(`${label}: the library names it an older OptiShade`, Boolean(effects.legacy) && status === 'legacy', `status ${status}`);
  check(`${label}: listed for replacing`, plan.found && plan.counts.remove > 0, `${plan.counts.remove} to go, ${plan.counts.looks} looks kept, ${plan.counts.left} left`);

  const result = await older.replaceGame(gameDir);
  check(`${label}: replaced`, result.status === 'replaced', result.error || '');
  installNew(gameDir);

  // Nothing of the older release is left to load, and the game's own files are as they were.
  const after = await findOlderCopies(gameDir);
  const slots = (await scanLoaderSlots(gameDir)).slots;
  const left = ['OptiShadeData', 'ReShade64.dll', 'ReShade32.dll', 'ReShade.ini', 'OptiScaler.ini', 'files.json', 'nvngx.dll_dlssnr.dll', 'winmm.dll', 'version.dll', 'version.ini', 'dbghelp.dll', 'RTX40MFG.asi', 'RTX40MFGCore.dll', 'plugins/RTX40MFG.asi']
    .filter((name) => fs.existsSync(path.join(gameDir, name)));
  check(`${label}: no older file is left in the game`, !after.exact.length && !after.settings.length && !left.length, [...after.exact, ...after.settings, ...left].join(', '));
  check(`${label}: one loader, OptiShade 1.0's`, slots.length === 1 && slots[0].file === 'dxgi.dll', slots.map((slot) => `${slot.file}:${slot.owner}`).join(', '));
  const reread = await detectEffectsInstalls(gameDir, await scanLoaderSlots(gameDir));
  check(`${label}: no older OptiShade seen afterwards`, !reread.legacy, JSON.stringify(reread.legacy));
  const own = [...before, ...kept].filter(([name, hash]) => !fs.existsSync(path.join(gameDir, name)) || sha(fs.readFileSync(path.join(gameDir, name))) !== hash).map(([name]) => name);
  check(`${label}: the game's own files and other mods are untouched`, !own.length, own.join(', '));
  if (result.looks?.length) check(`${label}: its looks are kept`, result.looks.length > 0, `${result.looks.length} look(s)`);
}

(async () => {
  console.log(`OptiShade 1.0 against ${core.length} live core releases, ${mfgPkgs.length} frame generation releases and ${legacy.length} legacy releases\n`);
  const loaderNames = ['winmm.dll', 'dxgi.dll', 'dbghelp.dll', 'version.dll'];
  for (const [index, pkg] of core.entries()) {
    const version = pkg.replace('OptiShade.Core-', '');
    const loader = loaderNames[index % loaderNames.length];
    const mfg = loader === 'version.dll' ? null : mfgPkgs[index % mfgPkgs.length];
    await scenario(`live ${version} (${loader}${mfg ? ', frame generation' : ''})`, async (gameDir) => ({ entries: liveInstall(gameDir, pkg, { loader, mfg, look: true }) }));
  }
  const newest = core[core.length - 1];
  const oldest = core[0];
  await scenario(`live ${oldest.replace('OptiShade.Core-', '')}, its record lost`, async (gameDir) => ({ entries: liveInstall(gameDir, oldest, { loader: 'dxgi.dll', mfg: mfgPkgs[0], look: true }) }), { record: false });
  await scenario(`live ${newest.replace('OptiShade.Core-', '')}, its record lost, frame generation`, async (gameDir) => ({ entries: liveInstall(gameDir, newest, { loader: 'dbghelp.dll', mfg: mfgPkgs[mfgPkgs.length - 1], look: false }) }), { record: false });
  await scenario(`live ${newest.replace('OptiShade.Core-', '')} with OptiShade 1.0 already beside it`, async (gameDir) => ({ entries: liveInstall(gameDir, newest, { loader: 'winmm.dll', mfg: mfgPkgs[mfgPkgs.length - 1], look: true }) }), { newBeside: true });
  await scenario('live frame generation left behind alone (renamed, in plugins)', async (gameDir) => {
    const backend = path.join(extracted, mfgPkgs[mfgPkgs.length - 1], 'OptiShadeData', 'OptiMFG', 'Runtime', 'backends', 'headless');
    put(gameDir, 'winmm.dll', { from: path.join(backend, 'version.dll') });
    put(gameDir, 'version.ini', fs.readFileSync(path.join(backend, 'version.ini')));
    put(gameDir, 'plugins/RTX40MFG.asi', { from: path.join(backend, 'RTX40MFG.asi') });
    put(gameDir, 'RTX40MFGCore.dll', { from: path.join(backend, 'RTX40MFGCore.dll') });
    return { entries: null };
  }, { record: false });
  for (const [index, version] of legacy.entries()) {
    const loader = loaderNames[index % 3];
    await scenario(`legacy ${version} (${loader})`, async (gameDir) => {
      put(gameDir, loader, { from: carvedFile(version, 'OptiScaler.dll') });
      const reshade = carvedFile(version, 'ReShade64.dll');
      if (reshade) put(gameDir, 'ReShade64.dll', { from: reshade });
      put(gameDir, 'OptiShadeData/Presets/Old look.ini', 'Techniques=LumaSharpen@LumaSharpen.fx\n');
      return { entries: null };
    }, { record: false });
  }
  // Controls: other mods that look alike are never taken for OptiShade's.
  await scenario('control: another effects injector and plugin loader', async (gameDir) => {
    put(gameDir, 'dxgi.dll', Buffer.concat([Buffer.from('MZ'), Buffer.from('ReShade', 'utf16le'), crypto.randomBytes(4096)]));
    put(gameDir, 'version.dll', Buffer.concat([Buffer.from('MZ'), Buffer.from('Ultimate ASI Loader', 'utf16le'), crypto.randomBytes(4096)]));
    put(gameDir, 'version.ini', '[GlobalSets]\nLoadPlugins=1\n');
    put(gameDir, 'files.json', '[{"Path":"textures/sky.dds"}]');
    return { entries: null, keep: ['dxgi.dll', 'version.dll', 'version.ini', 'files.json'] };
  }, { record: false, expectFound: false });
  await scenario('control: the RTX MFG loader installed on its own', async (gameDir) => {
    put(gameDir, 'version.dll', Buffer.concat([Buffer.from('MZ'), Buffer.from('Ultimate ASI Loader', 'utf16le'), crypto.randomBytes(4096)]));
    put(gameDir, 'version.ini', '[GlobalSets]\nLoadExtraPlugins=RTX40MFG.asi\n');
    return { entries: null, keep: ['version.dll', 'version.ini'] };
  }, { record: false, expectFound: false });

  // The older launchers on the PC: found and removed, the Apps & features entry and start with Windows too.
  const launchers = path.join(mirror, 'launcher-stable', 'launcher');
  for (const version of fs.existsSync(launchers) ? fs.readdirSync(launchers).sort((a, b) => versionKey(a).localeCompare(versionKey(b))) : []) {
    const localAppData = path.join(work, 'pc', `launcher-${version}`, 'Local');
    const appDir = path.join(localAppData, 'Programs', OLD_APP.folderName);
    put(appDir, OLD_APP.exe, { from: path.join(launchers, version, 'OptiShade.exe') });
    put(appDir, 'Uninstall.exe', gameExe);
    put(appDir, 'install-receipt.json', JSON.stringify({ Version: version }));
    put(path.join(localAppData, OLD_APP.dataFolderName), 'settings.json', '{}');
    const values = new Map([[`${OLD_APP.registryKey}|UninstallString`, `"${path.join(appDir, 'Uninstall.exe')}"`], [`${OLD_APP.startupKey}|${OLD_APP.startupValue}`, `"${path.join(appDir, OLD_APP.exe)}" --tray`]]);
    const registry = {
      queryValue: async (key, name) => values.get(`${key}|${name}`) ?? null,
      deleteValue: async (key, name) => values.delete(`${key}|${name}`),
      deleteKey: async (key) => { for (const name of [...values.keys()]) if (name.startsWith(`${key}|`)) values.delete(name); return true; },
    };
    const older = createPreviousRelease({ localAppData, root: path.join(localAppData, 'OptiShade 1.0'), registry, images: async () => [] });
    const found = await older.find();
    const removed = await older.removeApp();
    check(`launcher ${version}: found and removed, with its Windows entries`, Boolean(found.app) && found.app.version === version && removed.status === 'removed' && !fs.existsSync(path.join(appDir, OLD_APP.exe)) && values.size === 0, `${removed.status}${removed.left?.length ? `, left ${removed.left.join(', ')}` : ''}`);
  }

  const failed = results.filter((item) => !item.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 1));
  if (failed.length) process.exitCode = 1;
})().catch((error) => { console.error(error); process.exitCode = 1; });
