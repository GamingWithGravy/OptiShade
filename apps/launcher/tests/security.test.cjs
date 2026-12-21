'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/index.cjs'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src/preload/index.cjs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const localPaths = require('../src/main/local-paths.cjs');

test('development data stays on E:; a tester build uses the local app data folder', () => {
  const development = localPaths.getLocalPaths({ isPackaged: false, projectRoot: 'E:\\OptiShade Rebuild', platform: 'win32' });
  const packaged = localPaths.getLocalPaths({ isPackaged: true, localAppData: 'C:\\Users\\Tester\\AppData\\Local', platform: 'win32' });
  assert.equal(development.root, 'E:\\OptiShade Rebuild\\.local-data');
  assert.equal(packaged.root, 'C:\\Users\\Tester\\AppData\\Local\\OptiShade 1.0', 'never the public release\'s data folder');
  assert.throws(() => localPaths.getLocalPaths({ isPackaged: false, projectRoot: 'C:\\Rebuild', platform: 'win32' }), /E: drive/i);
  assert.throws(() => localPaths.getLocalPaths({ isPackaged: true, localAppData: '', platform: 'win32' }), /local app data/i);
});

test('Electron window keeps Node out of a sandboxed isolated renderer', () => {
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /webSecurity:\s*true/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /will-navigate/);
});

test('preload exposes only named launcher operations and no filesystem API', () => {
  assert.match(preload, /getEnvironment:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('launcher:get-environment'\)/);
  assert.match(preload, /reviewInstall:/);
  assert.match(preload, /createSupportReport:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('support:create-report'\)/);
  assert.doesNotMatch(preload, /demo:|local-test:|game-preflight:/, 'the old demo systems are not reachable');
  // One synchronous call only, once as the window loads: its language's strings, so the page draws in them.
  assert.equal((preload.match(/sendSync\(/g) || []).length, 1);
  assert.match(preload, /ipcRenderer\.sendSync\('i18n:strings'\)/);
  assert.doesNotMatch(preload.replace("ipcRenderer.sendSync('i18n:strings')", ''), /require\(['"]node:fs|require\(['"]fs|sendSync|ipcRenderer\.send\b/);
  assert.doesNotMatch(preload, /sourcePath|filePath|targetRoot|dataRoot/);
});

test('main process accepts IPC only from its exact top-level launcher frame and never downloads', () => {
  assert.match(main, /event\.senderFrame\s*!==\s*event\.sender\.mainFrame/);
  // The launcher's own page, compared as a file (so a short-name path like C:\\Users\\ADMINI~1 still matches).
  assert.match(main, /!isLauncherPage\(event\.senderFrame\.url\)/);
  assert.match(main, /samePage\(rendererPath\)/);
  assert.doesNotMatch(main, /local-demo-systems|local-test-systems|game-preflight/);
  assert.match(main, /applyElectronPaths\(app, localPaths\)/);
  assert.match(main, /will-download', \(event\) => event\.preventDefault\(\)/);
  assert.match(main, /process\.resourcesPath, 'runtimes'/);
});

test('renderer CSP disables network and untrusted script sources', () => {
  assert.match(html, /default-src 'self'/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.doesNotMatch(html, /https?:\/\//i);
});

test('each launcher page uses one in-page primary heading and long content can scroll', () => {
  assert.doesNotMatch(html, /id="pageTitle"|id="breadcrumb"|class="page-identity"/);
  assert.match(renderer, /class="os-head"[\s\S]*?<h1>\$\{escapeHtml\(title\)\}<\/h1>/);
  const overview = fs.readFileSync(path.join(root, 'src/renderer/overview-view.js'), 'utf8');
  const studio = fs.readFileSync(path.join(root, 'src/renderer/studio.css'), 'utf8');
  assert.equal((renderer.match(/<h1>/g) || []).length, 1, 'one page heading template');
  assert.equal((overview.match(/<h1>/g) || []).length, 1, 'plus the Home heading');
  assert.match(html, /<main id="mainContent" class="main-scroll os-stage-scroll"/);
  // The studio is held to the window height, so the stage's own scroll area overflows.
  assert.match(studio, /\.os-studio\s*\{[^}]*height:\s*100vh;[^}]*overflow:\s*hidden/);
  assert.match(studio, /\.os-stage\s*\{[^}]*min-height:\s*0/);
  assert.match(studio, /\.os-stage-scroll\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/);
});

test('local sandbox confirmation displays and submits the reviewed plan fingerprint', () => {
  assert.match(renderer, /Reviewed plan fingerprint/);
  assert.match(renderer, /confirmedPlanFingerprint:\s*operation\.reviewFingerprint/);
  assert.match(styles, /\.plan-fingerprint-row code\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('Components page shows real component data, with no package downloads from the page', () => {
  assert.match(renderer, /window\.optishadeBridge\.listComponents\(\)/);
  assert.doesNotMatch(renderer, /Get local Core test package/);
  assert.doesNotMatch(renderer, />Download Core package</);
  const components = require('../src/main/components-ipc.cjs');
  const core = components.coreComponents();
  assert.deepEqual(core.map((item) => item.name), ['Fusion Engine', 'Image Effects', 'Neural rendering', 'OptiMFG']);
  for (const item of core.filter((part) => part.id !== 'nvidia-runtime')) assert.equal(item.version, '1.0', `${item.name} shows OptiShade's version`);
  // NVIDIA's files show NVIDIA's own version.
  assert.match(core.find((part) => part.id === 'nvidia-runtime').version, /^DLSS \d+\.\d+\.\d+$/);
  assert.equal(components.addOns().some((item) => item.id === 'optimfg'), false, 'OptiMFG is on the Components page only');
  const glass = components.addOns().find((item) => item.id === 'glassFix');
  assert.equal(glass.attribution, 'Glass Cockpit DLSS Fix by IFreemz', 'the attribution its licence requires is shown');
});

test('game build evidence requires an explicit storefront and source choice', () => {
  assert.match(renderer, /Choose storefront/);
  assert.match(renderer, /Choose source/);
  assert.match(renderer, /USER-PROVIDED BUILD · NOT VERIFIED/);
  assert.match(renderer, /Xbox app/);
});

test('nothing keeps running by itself; online, only one look for updates when the launcher opens', () => {
  const read = (...parts) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', '..', ...parts), 'utf8');
  const main = read('apps', 'launcher', 'src', 'main', 'index.cjs');
  for (const call of ['checkAddonUpdates', 'checkForAppUpdate', 'setLoginItemSettings', 'new Tray', 'setInterval', 'autoUpdater']) assert.ok(!main.includes(call), `${call} in the launcher's start`);
  // One function looks for updates: behind the Check button, and once when the window has opened unless Settings says no.
  const updates = read('apps', 'launcher', 'src', 'main', 'updates-ipc.cjs');
  for (const call of ['checkAddonUpdates(', 'checkForAppUpdate(']) assert.equal(updates.split(call).length, 2, call);
  assert.equal(updates.split('await check(').length, 3);
  assert.match(updates, /settings\.read\(\)\)\.checkUpdates && !openChecked/);
  assert.ok(!/setInterval|setTimeout\([^)]*check/.test(updates));
  const renderer = read('apps', 'launcher', 'src', 'renderer', 'renderer.js');
  assert.ok(!/setTimeout\([^)]*(announce|[cC]heckAppUpdate|[cC]heckAddonUpdates|listComponents)/.test(renderer));
  assert.ok(!read('apps', 'launcher', 'src', 'splash', 'index.html').includes('update'));
  // In game: both runtimes have their own online check taken out.
  for (const [id, patch] of [['effects-runtime', '0009-optishade-no-online-check.patch'], ['upscaling-runtime', '0032-optishade-no-online-check.patch']]) {
    assert.ok(read('components', id, 'component.json').includes(patch));
  }
});

test('every script of the launcher, setup, splash and preload can be read', () => {
  const vm = require('node:vm');
  const scripts = [];
  const look = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') look(file); } else if (/\.(js|cjs)$/.test(entry.name)) scripts.push(file);
    }
  };
  look(path.join(root, 'src'));
  for (const app of ['setup', 'uninstaller', 'troubleshooter']) {
    const dir = path.join(root, '..', app, 'src');
    if (fs.existsSync(dir)) look(dir);
  }
  assert.ok(scripts.length > 10);
  for (const file of scripts) assert.doesNotThrow(() => new vm.Script(`(async function () {${fs.readFileSync(file, 'utf8')}\n})`, { filename: file }), file);
});

test('packages are loaded by their name: a file inside one is not there in the packaged app', () => {
  const apps = path.join(root, '..');
  const look = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'tests', 'fixtures'].includes(entry.name) || /^local-/.test(entry.name) ? [] : look(file); // local-*: never shipped
    return /\.c?js$/.test(entry.name) ? [file] : [];
  });
  const files = [...['launcher', 'setup', 'uninstaller'].map((name) => path.join(apps, name, 'src')), path.join(apps, '..', 'packages')].filter((dir) => fs.existsSync(dir)).flatMap(look);
  assert.ok(files.length > 50);
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /require\(['"]@optishade\/[a-z0-9-]+\//, file);
});

test('launcher settings: "start with neural rendering on" is off by default and only a true or false is kept', async () => {
  const os = require('node:os');
  const { createLauncherSettings } = require('../src/main/launcher-settings.cjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-settings-')), 'launcher-settings.json');
  fs.writeFileSync(file, JSON.stringify({ setupOnly: 'kept' }));
  const settings = createLauncherSettings(file);
  assert.equal((await settings.read()).neuralAtStart, false);
  assert.equal((await settings.write({ neuralAtStart: 'yes' })).neuralAtStart, false);
  assert.equal((await settings.write({ neuralAtStart: true })).neuralAtStart, true);
  assert.equal((await settings.write({ checkUpdates: false })).neuralAtStart, true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).setupOnly, 'kept');
  // The version that ran last and the patch notes already shown: strings only, cut short.
  assert.equal((await settings.read()).lastVersion, '');
  assert.equal((await settings.write({ lastVersion: '1.0.149', notesShownFor: '1.0.149' })).notesShownFor, '1.0.149');
  assert.equal((await settings.write({ lastVersion: 42 })).lastVersion, '1.0.149');
  assert.equal((await settings.write({ notesShownFor: 'x'.repeat(50) })).notesShownFor.length, 20);
});

test('performance page: only numbers and true/false from the game\'s benchmark file reach the window', () => {
  const { cleanResult } = require('../src/main/performance-ipc.cjs');
  assert.equal(cleanResult(null), null);
  assert.equal(cleanResult({ version: 2, chosen: {} }), null);
  const result = cleanResult({
    version: 1, when: '2026-12-15T10:42:03', goal: 7, kept: 'yes', cpuBound: 1,
    base: { fps: 14, watts: 388, mb: -1, extra: '<img src=x>' },
    chosen: { passes: 99, scale: 0.67, half: 'true', before: true, fps: '<b>19</b>', watts: 467, mb: 2789 },
    tried: Array.from({ length: 40 }, () => ({ passes: 1, scale: 1, fps: 10 })),
  });
  assert.equal(result.goal, 2);
  assert.equal(result.kept, null);
  assert.equal(result.cpuBound, false);
  assert.equal(result.chosen.passes, 5);
  assert.equal(result.chosen.half, false);
  assert.equal(result.chosen.before, true);
  assert.equal(result.chosen.fps, null);
  assert.equal(result.tried.length, 16);
  assert.equal(JSON.stringify(result).includes('<'), false);
  assert.equal(cleanResult({ version: 1, when: '<script>', chosen: { passes: 1, scale: 1 } }).when, null);
});
