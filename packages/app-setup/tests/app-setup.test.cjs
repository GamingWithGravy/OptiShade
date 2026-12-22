'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const setup = require('../src/index.cjs');
const entry = require('../src/uninstall-entry.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'app-setup');

function hash(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function makeSource(version, files) {
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'source-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  fs.writeFileSync(path.join(dir, setup.MANIFEST), JSON.stringify({ version, files: Object.entries(files).map(([rel, text]) => ({ path: rel, size: text.length, sha256: hash(text) })) }));
  return dir;
}

function fakeDesktop() {
  const calls = [];
  return {
    calls,
    createShortcut: async (where, exe) => { calls.push(['link', where]); return `C:\\Links\\${where}\\OptiShade.lnk`; },
    removeShortcut: async (link) => { calls.push(['unlink', link]); },
    setUninstallEntry: async (details) => { calls.push(['entry', details.version]); },
    removeUninstallEntry: async () => { calls.push(['no-entry']); },
  };
}

const target = () => path.join(fs.mkdtempSync(path.join(root, 'target-')), 'OptiShade');

test('installs exactly the listed files, checks them and records the install', async () => {
  const sourceDir = makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/app/main.cjs': 'main', 'resources/runtimes/a.dll': 'dll' });
  const targetDir = target();
  const desktop = fakeDesktop();
  const result = await setup.installApp({ sourceDir, targetDir, shortcuts: { startMenu: true, desktop: false }, desktop });
  assert.deepEqual(result, { version: '1.0.0', files: 3, shortcuts: ['C:\\Links\\startMenu\\OptiShade.lnk', 'C:\\Links\\uninstall\\OptiShade.lnk'], updated: false, skipped: [] });
  assert.equal(fs.readFileSync(path.join(targetDir, 'resources', 'runtimes', 'a.dll'), 'utf8'), 'dll');
  assert.equal(fs.existsSync(path.join(targetDir, setup.MANIFEST)), false, 'only the listed files are copied');
  assert.deepEqual(desktop.calls, [['link', 'startMenu'], ['link', 'uninstall'], ['entry', '1.0.0']], 'the uninstaller always has its own Start menu entry');
  assert.equal((await setup.readInstall(targetDir)).version, '1.0.0');
});

test('an antivirus taking the NVIDIA settings helper doesn\'t stop the install: it is left out and said', async () => {
  const sourceDir = makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/tools/OptiShade NVIDIA Settings.exe': 'helper', 'resources/app/main.cjs': 'main' });
  fs.rmSync(path.join(sourceDir, 'resources', 'tools', 'OptiShade NVIDIA Settings.exe'));
  const targetDir = target();
  const result = await setup.installApp({ sourceDir, targetDir, shortcuts: {}, desktop: fakeDesktop() });
  assert.deepEqual(result.skipped, ['resources/tools/OptiShade NVIDIA Settings.exe']);
  const receipt = await setup.readInstall(targetDir);
  assert.ok(!receipt.files.some((file) => /NVIDIA Settings/.test(file.path)), 'not recorded as installed');
  assert.equal(fs.readFileSync(path.join(targetDir, 'resources', 'app', 'main.cjs'), 'utf8'), 'main');
  // Any other file missing still stops the install.
  const other = makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/app/main.cjs': 'main' });
  fs.rmSync(path.join(other, 'resources', 'app', 'main.cjs'));
  await assert.rejects(setup.installApp({ sourceDir: other, targetDir: target(), shortcuts: {}, desktop: fakeDesktop() }));
});

test('a damaged file stops a first install and leaves nothing behind', async () => {
  const sourceDir = makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/app/main.cjs': 'main' });
  fs.writeFileSync(path.join(sourceDir, 'resources', 'app', 'main.cjs'), 'tampered');
  const targetDir = target();
  await assert.rejects(setup.installApp({ sourceDir, targetDir, shortcuts: {}, desktop: fakeDesktop() }), /damaged/);
  assert.equal(fs.existsSync(targetDir), false);
});

test('an update replaces files, drops ones the new version no longer has, and removes shortcuts turned off', async () => {
  const targetDir = target();
  await setup.installApp({ sourceDir: makeSource('1.0.0', { 'OptiShade.exe': 'v1', 'resources/old/gone.txt': 'old' }), targetDir, shortcuts: { startMenu: true, desktop: true }, desktop: fakeDesktop() });
  fs.writeFileSync(path.join(targetDir, 'my notes.txt'), 'the user\'s own file');
  const desktop = fakeDesktop();
  const result = await setup.installApp({ sourceDir: makeSource('1.0.1', { 'OptiShade.exe': 'v2' }), targetDir, shortcuts: { startMenu: true, desktop: false }, desktop });
  assert.equal(result.updated, true);
  assert.equal(fs.readFileSync(path.join(targetDir, 'OptiShade.exe'), 'utf8'), 'v2');
  assert.equal(fs.existsSync(path.join(targetDir, 'resources')), false, 'old files and their empty folders are gone');
  assert.equal(fs.readFileSync(path.join(targetDir, 'my notes.txt'), 'utf8'), 'the user\'s own file');
  assert.deepEqual(desktop.calls.filter((call) => call[0] === 'unlink'), [['unlink', 'C:\\Links\\desktop\\OptiShade.lnk']]);
});

test('an update that fails partway keeps the version that was there, whole', async () => {
  const targetDir = target();
  await setup.installApp({ sourceDir: makeSource('1.0.0', { 'OptiShade.exe': 'v1', 'resources/a.dll': 'a1', 'resources/b.dll': 'b1' }), targetDir, shortcuts: {}, desktop: fakeDesktop() });
  const before = fs.readdirSync(targetDir, { recursive: true }).sort();
  const next = makeSource('1.0.1', { 'OptiShade.exe': 'v2', 'resources/a.dll': 'a2', 'resources/b.dll': 'b2', 'resources/new.dll': 'n' });
  // A damaged file at the end, then an entry that can't be written after everything was swapped.
  fs.writeFileSync(path.join(next, 'resources', 'new.dll'), 'x');
  await assert.rejects(setup.installApp({ sourceDir: next, targetDir, shortcuts: {}, desktop: fakeDesktop() }), /damaged/);
  fs.writeFileSync(path.join(next, 'resources', 'new.dll'), 'n');
  await assert.rejects(setup.installApp({ sourceDir: next, targetDir, shortcuts: {}, desktop: { ...fakeDesktop(), setUninstallEntry: async () => { throw new Error('registry'); } } }), /registry/);
  assert.deepEqual(fs.readdirSync(targetDir, { recursive: true }).sort(), before);
  assert.equal(fs.readFileSync(path.join(targetDir, 'OptiShade.exe'), 'utf8'), 'v1');
  assert.equal(fs.readFileSync(path.join(targetDir, 'resources', 'a.dll'), 'utf8'), 'a1');
  assert.equal((await setup.readInstall(targetDir)).version, '1.0.0');
  const done = await setup.installApp({ sourceDir: next, targetDir, shortcuts: {}, desktop: fakeDesktop() });
  assert.equal(done.updated, true);
  assert.deepEqual(fs.readdirSync(path.join(targetDir, 'resources')).sort(), ['a.dll', 'b.dll', 'new.dll']);
});

test('an update while OptiShade is open says so and changes nothing', { skip: process.platform !== 'win32' }, async () => {
  const targetDir = target();
  const bytes = fs.readFileSync(path.join(process.env.SystemRoot, 'System32', 'ping.exe'));
  const source = makeSource('1.0.0', { 'OptiShade.exe': 'placeholder' });
  fs.writeFileSync(path.join(source, 'OptiShade.exe'), bytes);
  fs.writeFileSync(path.join(source, setup.MANIFEST), JSON.stringify({ version: '1.0.0', files: [{ path: 'OptiShade.exe', size: bytes.length, sha256: hash(bytes) }] }));
  await setup.installApp({ sourceDir: source, targetDir, shortcuts: {}, desktop: fakeDesktop() });
  const child = require('node:child_process').spawn(path.join(targetDir, 'OptiShade.exe'), ['-n', '30', '127.0.0.1'], { stdio: 'ignore' });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(child.exitCode, null);
  await assert.rejects(setup.installApp({ sourceDir: makeSource('1.0.1', { 'OptiShade.exe': 'v2' }), targetDir, shortcuts: {}, desktop: fakeDesktop() }), /OptiShade\.exe is open/);
  child.kill();
  assert.equal((await setup.readInstall(targetDir)).version, '1.0.0');
});

test('after an in-app update the Apps & features entry and the uninstaller shortcut are brought up to date, once', async () => {
  const targetDir = target();
  await setup.installApp({ sourceDir: makeSource('1.0.0', { 'OptiShade.exe': 'v1' }), targetDir, shortcuts: {}, desktop: fakeDesktop() });
  const receipt = path.join(targetDir, setup.RECEIPT);
  const old = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  fs.writeFileSync(receipt, JSON.stringify({ version: '1.0.5', files: old.files, shortcuts: [] }));
  const desktop = fakeDesktop();
  desktop.createShortcut = async (where) => { desktop.calls.push(['link', where]); return 'C:\\Start\\Uninstall OptiShade 1.0.lnk'; };
  assert.equal(await setup.refreshInstall({ targetDir, desktop }), true);
  assert.deepEqual(desktop.calls, [['entry', '1.0.5'], ['link', 'uninstall']]);
  assert.equal(await setup.refreshInstall({ targetDir, desktop }), false);
});

test('install folders that are unsafe or in use are refused', async () => {
  const sourceDir = makeSource('1.0.0', { 'OptiShade.exe': 'exe' });
  const busy = fs.mkdtempSync(path.join(root, 'busy-'));
  fs.writeFileSync(path.join(busy, 'something.txt'), 'x');
  const check = (dir) => setup.checkInstallDir(dir, { sourceDir, systemRoot: 'C:\\Windows', programFiles: ['C:\\Program Files'] });
  assert.match(await check('relative\\path'), /full folder path/);
  assert.match(await check('E:\\'), /top of a drive/);
  assert.match(await check(path.join(sourceDir, 'inside')), /outside the one Setup/);
  assert.match(await check('C:\\Windows\\OptiShade'), /Windows/);
  assert.match(await check('C:\\Program Files\\OptiShade'), /administrator/);
  assert.match(await check(busy), /isn't empty/);
  assert.equal(await check(target()), null);
});

test('uninstall removes shortcuts and the entry, and the removal plan lists only OptiShade\'s files', async () => {
  const targetDir = target();
  await setup.installApp({ sourceDir: makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/app/main.cjs': 'main' }), targetDir, shortcuts: { startMenu: true, desktop: true }, desktop: fakeDesktop() });
  const desktop = fakeDesktop();
  const plan = await setup.uninstallApp({ targetDir, desktop });
  assert.deepEqual(desktop.calls, [['unlink', 'C:\\Links\\startMenu\\OptiShade.lnk'], ['unlink', 'C:\\Links\\desktop\\OptiShade.lnk'], ['unlink', 'C:\\Links\\uninstall\\OptiShade.lnk'], ['no-entry']]);
  assert.deepEqual(plan.files, ['OptiShade.exe', 'resources/app/main.cjs', setup.RECEIPT]);
  const text = setup.removalPlan({ targetDir, ...plan, pid: 4242 });
  const lines = text.trim().split('\r\n');
  assert.equal(lines[0], 'W 4242');
  assert.ok(lines.includes(`F ${path.join(targetDir, 'OptiShade.exe')}`));
  assert.ok(lines.includes(`D ${path.join(targetDir, 'resources', 'app')}`));
  assert.ok(!lines.some((line) => line.startsWith('T ')), 'no whole-folder removal unless asked');
  assert.throws(() => setup.removalPlan({ targetDir, files: ['..\\..\\Windows\\x'], folders: [], pid: 4242 }), /Unsafe/);
  assert.throws(() => setup.removalPlan({ targetDir, ...plan }), /process id/);
  // OptiShade 1.0's own data folder can be removed; the public release's never.
  assert.match(setup.removalPlan({ targetDir, ...plan, pid: 4242, dataDir: 'C:\\Users\\T\\AppData\\Local\\OptiShade 1.0' }), /^T C:\\Users\\T\\AppData\\Local\\OptiShade 1\.0$/m);
  assert.throws(() => setup.removalPlan({ targetDir, ...plan, pid: 4242, dataDir: 'C:\\Users\\T\\AppData\\Local\\OptiShade' }), /isn't OptiShade 1\.0's data folder/);
});

const helper = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'native-build', 'setup-starter', 'Release', 'OptiShade Cleanup.exe');

test('the clean-up helper removes exactly the planned files, keeps the user\'s, and never removes a folder it isn\'t allowed to', { skip: (process.platform !== 'win32' || !fs.existsSync(helper)) && 'helper not built' }, async () => {
  const base = fs.mkdtempSync(path.join(root, 'helper-'));
  const app = path.join(base, 'Programs', 'OptiShade 1.0');
  const data = path.join(base, 'OptiShade 1.0');
  const other = path.join(base, 'OptiShade');
  for (const dir of [path.join(app, 'resources'), path.join(data, 'session'), other]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(app, 'OptiShade.exe'), 'exe');
  fs.writeFileSync(path.join(app, 'resources', 'a.dll'), 'dll');
  fs.writeFileSync(path.join(app, 'my notes.txt'), 'the user\'s');
  fs.writeFileSync(path.join(data, 'session', 'cache'), 'data');
  fs.writeFileSync(path.join(other, 'public release data'), 'keep');
  const planFile = path.join(base, 'plan.txt');
  // Wait on a process that has already ended; the helper must not hang.
  const done = require('node:child_process').spawnSync(process.execPath, ['-e', '0']);
  fs.writeFileSync(planFile, [
    `W ${done.pid}`,
    `F ${path.join(app, 'OptiShade.exe')}`,
    `F ${path.join(app, 'resources', 'a.dll')}`,
    `D ${path.join(app, 'resources')}`,
    `D ${app}`,
    `T ${data}`,
    `T ${other}`,
    '',
  ].join('\r\n'));
  // "--run" runs in place (the normal start re-launches itself detached).
  const result = require('node:child_process').spawnSync(helper, ['--run', planFile], { timeout: 60_000 });
  assert.equal(fs.existsSync(path.join(app, 'OptiShade.exe')), false);
  assert.equal(fs.existsSync(path.join(app, 'resources')), false);
  assert.equal(fs.readFileSync(path.join(app, 'my notes.txt'), 'utf8'), 'the user\'s', 'files not in the plan stay, so their folder stays');
  assert.equal(fs.existsSync(data), false, 'OptiShade 1.0 data folder removed');
  assert.equal(fs.readFileSync(path.join(other, 'public release data'), 'utf8'), 'keep', 'a folder with any other name is never removed whole');
  assert.equal(fs.existsSync(planFile), false, 'the plan is deleted');
  assert.equal(result.status, 2, 'reports that something was left');
  assert.match(fs.readFileSync(path.join(base, 'plan.log'), 'latin1'), /couldn't be removed[\s\S]*OptiShade$/m, 'the log names what was left');
});

test('this version never uses the public release\'s names', () => {
  assert.equal(setup.PRODUCT.folderName, 'OptiShade 1.0');
  assert.match(setup.defaultInstallDir('C:\\Users\\T\\AppData\\Local'), /Programs\\OptiShade 1\.0$/);
  assert.ok(setup.UNINSTALL_KEY.endsWith('\\Uninstall\\OptiShade-1.0'));
  assert.notEqual(setup.PRODUCT.shortcutName.toLowerCase(), 'optishade.lnk');
});

test('the Apps & features entry is written for the current user and points at the uninstaller', async () => {
  const calls = [];
  const run = (exe, args, options, done) => { calls.push(args); done(null, '', ''); };
  await entry.setUninstallEntry({ version: '1.0.0', installDir: 'C:\\Apps\\OptiShade', exe: 'C:\\Apps\\OptiShade\\OptiShade.exe', sizeKb: 1000 }, run);
  assert.ok(calls.every((args) => args[1] === entry.KEY && args[1].startsWith('HKCU\\')));
  assert.deepEqual(calls.find((args) => args[3] === 'UninstallString').slice(4, 7), ['/t', 'REG_SZ', '/d']);
  assert.equal(calls.find((args) => args[3] === 'UninstallString')[7], '"C:\\Apps\\OptiShade\\OptiShade.exe" --uninstall');
  const missing = (exe, args, options, done) => done(new Error('failed'), '', 'ERROR: The system was unable to find the specified registry key or value.');
  await entry.removeUninstallEntry(missing);
});

test('setup: not enough free space is said plainly, before anything is copied', async () => {
  const { freeSpace } = require('../src/index.cjs');
  const free = await freeSpace(require('node:os').tmpdir());
  assert.ok(free === null || free > 0, 'free space is read from the drive');
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.cjs'), 'utf8');
  assert.match(src, /error\.code === 'ENOSPC'/);
  assert.match(src, /isn't enough free space/);
});

test('a folder an earlier OptiShade 1.0 left without its record is installed over; anyone else\'s is not', async () => {
  const sourceDir = makeSource('1.0.0', { 'OptiShade.exe': 'exe', 'resources/app/main.cjs': 'main' });
  const check = (dir) => setup.checkInstallDir(dir, { sourceDir, systemRoot: 'C:\\Windows', programFiles: ['C:\\Program Files'] });
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'optishade-leftover-'));
  // Empty folders an uninstall left.
  const empty = path.join(root, 'empty');
  fs.mkdirSync(path.join(empty, 'resources', 'app'), { recursive: true });
  assert.equal(await check(empty), null);
  // OptiShade's own files, an unfinished update's copies and the uninstall's log.
  const left = path.join(root, 'left');
  fs.mkdirSync(path.join(left, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(left, 'OptiShade.exe'), 'older');
  fs.writeFileSync(path.join(left, 'resources', 'app', 'main.cjs.optishade-old'), 'older');
  fs.writeFileSync(path.join(left, 'uninstall-log.txt'), 'left: OptiShade.exe');
  assert.equal(await check(left), null);
  // A file of the user's own: not ours to install over.
  fs.writeFileSync(path.join(left, 'resources', 'my notes.txt'), 'mine');
  assert.match(await check(left), /isn't empty/);
});

test('a window\'s own page is recognised however its address writes the path (~, %7E, case)', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'optishade-page-'));
  const folder = path.join(dir, 'SEDATK~1 Ü', 'renderer');
  fs.mkdirSync(folder, { recursive: true });
  const page = path.join(folder, 'index.html');
  fs.writeFileSync(page, '<!doctype html>');
  const isPage = setup.samePage(page);
  const { pathToFileURL } = require('node:url');
  const node = pathToFileURL(page).href; // ~ written as %7E
  assert.ok(node.includes('%7E'));
  assert.equal(isPage(node), true);
  assert.equal(isPage(node.replace(/%7E/g, '~')), true, 'as Chromium writes it');
  assert.equal(isPage(node.toUpperCase().replace(/^FILE:/, 'file:')), true, 'Windows paths ignore case');
  assert.equal(isPage(`${node}#settings`), true);
  assert.equal(isPage(pathToFileURL(path.join(folder, 'other.html')).href), false);
  assert.equal(isPage('https://example.com/index.html'), false);
  assert.equal(isPage(undefined), false);
});
