'use strict';

// Builds the private tester package: a portable OptiShade folder and a zip.
//
//   node scripts/package-tester.cjs
//
// Every build gets its own build ID, shown in Settings > About and in Troubleshooter reports. Where
// build-record.local (not in the repository) names a folder, each build is listed there.
//
// Output: delete when work is complete/tester-build/OptiShade/  and  OptiShade-tester-<version>.zip
//
// Layout of the package:
//   OptiShade.exe                    the launcher (Electron, renamed)
//   resources/app/                   launcher source, the packages it uses, component data
//   resources/runtimes/              built runtimes, menu add-ons and effect packs
//   licences/                        every licence and notice, and where the source is
//   Read me first.txt
//
// Packs marked "fetch-from-author" ship only their file list; the launcher
// downloads them from the author's repository when Image Effects is installed.
// Nothing here is uploaded anywhere.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { checkFolder } = require('./check-unannounced.cjs');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const runtimesSource = path.join(cleanupRoot, 'runtime-builds');
// --live --with-vr: the public VR fallback, an experimental portable copy with the headset view, kept apart from the
// normal release (its own folder, "VR" in every file name).
const VR_LIVE = process.argv.includes('--live') && process.argv.includes('--with-vr');
const outRoot = path.join(cleanupRoot, VR_LIVE ? 'live-build-vr' : process.argv.includes('--live') ? 'live-build' : 'tester-build');
const outDir = path.join(outRoot, 'OptiShade');
const appDir = path.join(outDir, 'resources', 'app');
const version = require(path.join(projectRoot, 'apps', 'launcher', 'package.json')).version;

// The exact runtime files a game install uses (see packages/game-installer/src/file-set.cjs).
// OptiMFG isn't among them: the launcher downloads the author's official release on the
// tester's PC when it's chosen (packages/game-installer/src/framegen-runtime.cjs).
// --without-optimfg: a build that never offers OptiMFG (a marker file tells the launcher).
const WITHOUT_OPTIMFG = process.argv.includes('--without-optimfg');
// --live: the live release, made in its own folder (live-build) so the tester build stays as it is.
const LIVE = process.argv.includes('--live');
// VR is out of OptiShade for now: no build has the headset view, and the launcher warns against VR.
// --with-vr: a private tester build that has it again (never with --live).
const WITH_VR = process.argv.includes('--with-vr');
// The normal live release has no VR. --live --with-vr makes the separate VR fallback (see VR_LIVE).
const BUILD_ID = crypto.randomBytes(4).toString('hex').toUpperCase();
// A value for the launcher's stylesheet, new with every build.
const SEAL = `0.${String(crypto.randomInt(1e9)).padStart(9, '0')}${String(crypto.randomInt(1e3)).padStart(3, '0')}`;
// Where builds are listed: the folder named in build-record.local, if this PC has one.
const RECORD_DIR = (() => { try { return fs.readFileSync(path.join(projectRoot, 'build-record.local'), 'utf8').trim() || null; } catch { return null; } })();
const RUNTIME_FILES = [
  'upscaling-runtime/64/OptiShadeFusion.dll',
  'effects-runtime/64/OptiShadeEffects64.dll',
  'effects-runtime/32/OptiShadeEffects32.dll',
  'ingame-ui/64/OptiShade.addon64',
  'ingame-ui/64/OptiShadeMenu.dll',
  'ingame-ui/32/OptiShade.addon32',
  'ingame-ui/OptiShade_HDR10.fx',
  'nr-feeder/OptiShadeNeuralFeed.addon64',
  'nr-feeder/DLSS5_Feed.fx',
  'xplane/win.xpl',
  ...(WITH_VR ? ['headset-view/OptiShadeView.asi', 'headset-view/view.json'] : []),
];

function step(text) {
  console.log(`== ${text}`);
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyTree(from, to, keep = () => true) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (!keep(source, entry)) continue;
    if (entry.isDirectory()) copyTree(source, target, keep);
    else if (entry.isFile()) copy(source, target);
  }
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// Every @optishade package the launcher needs, following require() calls.
function packageClosure() {
  const found = new Set();
  const queue = ['launcher', 'setup', 'uninstaller'].map((name) => path.join(projectRoot, 'apps', name, 'src'));
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!['tests', 'fixtures'].includes(entry.name)) scan(full); continue; }
      if (!/\.c?js$/.test(entry.name)) continue;
      for (const [, name] of fs.readFileSync(full, 'utf8').matchAll(/require\('@optishade\/([a-z0-9-]+)'\)/g)) {
        if (found.has(name)) continue;
        found.add(name);
        queue.push(path.join(projectRoot, 'packages', name));
      }
    }
  };
  while (queue.length) scan(queue.shift());
  return [...found].sort();
}

function layoutApp(packages) {
  step('Launcher and packages');
  for (const name of ['launcher', 'setup', 'uninstaller']) copyTree(path.join(projectRoot, 'apps', name, 'src'), path.join(appDir, 'apps', name, 'src'));
  fs.writeFileSync(path.join(appDir, 'package.json'), `${JSON.stringify({ name: 'optishade', productName: 'OptiShade', version, private: true, main: 'apps/launcher/src/main/index.cjs' }, null, 2)}\n`);
  // This build's ID, which the launcher reads (apps/launcher/src/main/build-mark.cjs), and its stylesheet value.
  fs.writeFileSync(path.join(appDir, 'build.json'), `${JSON.stringify({ version, build: BUILD_ID, made: new Date().toISOString() }, null, 2)}\n`);
  fs.appendFileSync(path.join(appDir, 'apps', 'launcher', 'src', 'renderer', 'studio.css'), `\n:root { --os-grain: ${SEAL}; }\n`);
  for (const name of packages) {
    const source = path.join(projectRoot, 'packages', name);
    copyTree(source, path.join(appDir, 'packages', name), (file, entry) => !(entry.isDirectory() && ['tests', 'fixtures'].includes(entry.name)));
    // node_modules entry that points at the package, keeping its relative paths to components/.
    const main = require(path.join(source, 'package.json')).main || 'index.js';
    fs.mkdirSync(path.join(appDir, 'node_modules', '@optishade', name), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'node_modules', '@optishade', name, 'package.json'), `${JSON.stringify({ name: `@optishade/${name}`, private: true, main: `../../../packages/${name}/${main}` }, null, 2)}\n`);
  }
  console.log(`   packages: ${packages.join(', ')}`);

  step('Component data (manifests, looks, licences)');
  copyTree(path.join(projectRoot, 'components'), path.join(appDir, 'components'), (file, entry) => entry.isDirectory() || /\.(json|ini|md|txt)$|LICENSE|NOTICE|README/i.test(entry.name));
  // Look covers used by the launcher are already in the renderer's assets.
}

function layoutRuntimes() {
  step('Runtimes and effect packs');
  const target = path.join(outDir, 'resources', 'runtimes');
  // The in-game menu is built on its own (scripts/build-ingame-ui.cjs): a build whose menu is older than its source
  // would ship the earlier menu without a word, so it stops here instead.
  const menuSource = path.join(projectRoot, 'native', 'ingame-ui', 'src');
  const newestMenuSource = Math.max(...fs.readdirSync(menuSource).map((name) => fs.statSync(path.join(menuSource, name)).mtimeMs));
  for (const rel of RUNTIME_FILES) {
    const source = path.join(runtimesSource, ...rel.split('/'));
    if (!fs.existsSync(source)) throw new Error(`Not built yet: ${rel}. Run scripts/build-runtimes.cjs and scripts/build-ingame-ui.cjs.`);
    if (rel.startsWith('ingame-ui/') && fs.statSync(source).mtimeMs < newestMenuSource) throw new Error(`${rel} is older than the in-game menu's source. Run scripts/build-ingame-ui.cjs first.`);
    copy(source, path.join(target, ...rel.split('/')));
  }
  if (WITHOUT_OPTIMFG) {
    fs.mkdirSync(path.join(target, 'framegen-runtime'), { recursive: true });
    fs.writeFileSync(path.join(target, 'framegen-runtime', 'not-included'), 'This build of OptiShade doesn\'t offer OptiMFG.\r\n');
  }
  // The neural rendering model that comes with OptiShade (--without-model leaves it out).
  if (!process.argv.includes('--without-model')) {
    const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'components', 'neural-model', 'component.json'), 'utf8'));
    for (const model of manifest.models.filter((item) => item.bundled)) {
      const source = path.join(projectRoot, 'bundled', 'neural-model', model.id, 'nvngx_dlssnr.dll');
      if (!fs.existsSync(source)) throw new Error(`Missing ${source}. Put NVIDIA's file there, or package with --without-model.`);
      const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex');
      if (hash !== model.sha256) throw new Error(`${source} isn't the pinned model.`);
      copy(source, path.join(target, 'neural-model', model.id, 'nvngx_dlssnr.dll'));
    }
  }
  const packsDir = path.join(runtimesSource, 'effect-packs');
  const shipped = [];
  const fetched = [];
  for (const id of fs.readdirSync(packsDir).sort()) {
    const listFile = path.join(packsDir, id, 'files.json');
    if (!fs.existsSync(listFile)) continue;
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    copy(listFile, path.join(target, 'effect-packs', id, 'files.json'));
    if (list.fetchFrom) { fetched.push(id); continue; }
    for (const file of list.files) {
      const source = path.join(packsDir, id, ...file.path.split('/'));
      if (sha256(source) !== file.sha256) throw new Error(`Effect pack ${id} changed since it was staged: ${file.path}`);
      copy(source, path.join(target, 'effect-packs', id, ...file.path.split('/')));
    }
    shipped.push(id);
  }
  console.log(`   shipped packs: ${shipped.join(', ')}; fetched from their authors: ${fetched.join(', ') || 'none'}`);
}

function layoutElectron() {
  step('Electron shell');
  const dist = path.join(projectRoot, 'node_modules', 'electron', 'dist');
  copyTree(dist, outDir, (file, entry) => !(entry.name === 'default_app.asar' || entry.name === 'debug.log'));
  fs.renameSync(path.join(outDir, 'electron.exe'), path.join(outDir, 'OptiShade.exe'));
  // Electron's own licences stay beside it and are listed in licences/.
}

function layoutLicences() {
  step('Licences and source directions');
  const target = path.join(outDir, 'licences');
  const lines = ['OptiShade licences and notices', '', 'OptiShade is built on these open-source projects. Each one\'s licence is in its folder here.', ''];
  const components = path.join(projectRoot, 'components');
  for (const group of ['effects-runtime', 'upscaling-runtime', 'framegen-runtime', 'glass-cockpit-fix', 'atmosphere-mod', 'nvidia-runtime', 'neural-model', 'upscaler-libraries', 'dlssg-compat', 'nr-feeder']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(components, group, 'component.json'), 'utf8'));
    copyTree(path.join(components, group, 'licences'), path.join(target, group));
    const up = manifest.upstream;
    lines.push(`${group}: ${up.project} ${up.tag || ''} (${up.licence})`, `  Source: ${up.repository} at commit ${up.commit}`);
    const patches = path.join(components, group, 'patches');
    if (fs.existsSync(patches)) {
      copyTree(patches, path.join(target, group, 'optishade-changes'));
      lines.push('  OptiShade\'s changes: optishade-changes/ in this folder. Apply them to the source above to rebuild this runtime.');
    }
    if (['fetch-from-author', 'fetch-from-vendor', 'fetch-release-asset'].includes(manifest.distribution)) {
      const versions = manifest.releases ? manifest.releases.map((release) => release.version).join(', then ') : (manifest.version || up.tag || '');
      lines.push(`  Not included in this package: the official release (${versions}) is downloaded and checked when it's installed, and used unmodified.`);
    }
    lines.push('');
  }
  for (const id of fs.readdirSync(path.join(components, 'effect-packs')).sort()) {
    const manifest = JSON.parse(fs.readFileSync(path.join(components, 'effect-packs', id, 'component.json'), 'utf8'));
    const licences = path.join(components, 'effect-packs', id, 'licences');
    // A pack fetched from its author ships none of its files, its readme included.
    if (fs.existsSync(licences) && manifest.distribution !== 'fetch-from-author') copyTree(licences, path.join(target, 'effect-packs', id));
    lines.push(`Effects: ${manifest.displayName} (${manifest.upstream.licence})${manifest.upstream.repository ? `\n  Source: ${manifest.upstream.repository} at commit ${manifest.upstream.commit}` : ''}${manifest.distribution === 'fetch-from-author' ? '\n  Not included in this package: downloaded from the author\'s repository when Image Effects is installed.' : ''}`, '');
  }
  copy(path.join(projectRoot, 'node_modules', 'electron', 'dist', 'LICENSE'), path.join(target, 'electron', 'LICENSE'));
  copy(path.join(projectRoot, 'node_modules', 'electron', 'dist', 'LICENSES.chromium.html'), path.join(target, 'electron', 'LICENSES.chromium.html'));
  lines.push('Launcher shell: Electron (MIT) and Chromium (licences in electron/).', '');
  // OptiShade's own licence: everything above keeps its own; the rest of OptiShade is under this one.
  lines.splice(3, 0, `OptiShade itself (its launcher, installer, menu,${WITH_VR ? ' headset view,' : ''} data, looks, artwork and names) is covered by the OptiShade Licence: LICENCE.txt beside OptiShade.exe.`, '');
  fs.writeFileSync(path.join(target, 'NOTICE.txt'), lines.join('\r\n'));
  copy(path.join(projectRoot, 'LICENCE.md'), path.join(outDir, 'LICENCE.txt'));
  if (!LIVE) copy(path.join(projectRoot, 'TESTER-TERMS.md'), path.join(outDir, 'TESTER-TERMS.txt'));
}

function setupStarter() {
  step('Setup starter');
  const buildDir = path.join(cleanupRoot, 'native-build', 'setup-starter');
  for (const args of [
    ['-S', path.join(projectRoot, 'native', 'setup-starter'), '-B', buildDir, '-G', 'Visual Studio 17 2022', '-A', 'x64'],
    ['--build', buildDir, '--config', 'Release', '--', '/m', '/nologo', '/verbosity:minimal'],
  ]) {
    const result = spawnSync('cmake', args, { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`Setup starter build failed:\n${result.stdout.slice(-2000)}`);
  }
  copy(path.join(buildDir, 'Release', 'OptiShade Setup.exe'), path.join(outDir, 'OptiShade Setup.exe'));
  // The same program under its other name: removes OptiShade. Installed with the app.
  copy(path.join(buildDir, 'Release', 'OptiShade Setup.exe'), path.join(outDir, 'Uninstall OptiShade.exe'));
  // OptiShade's logo on OptiShade.exe (Explorer, taskbar and shortcuts).
  const icon = spawnSync(path.join(buildDir, 'Release', 'set-icon.exe'), [path.join(outDir, 'OptiShade.exe'), path.join(projectRoot, 'apps', 'launcher', 'src', 'assets', 'optishade.ico')], { encoding: 'utf8' });
  if (icon.status !== 0) throw new Error(`Setting the OptiShade icon failed: ${icon.stderr || icon.stdout}`);
  // The windowless helper the uninstaller uses to finish removal after OptiShade closes.
  copy(path.join(buildDir, 'Release', 'OptiShade Cleanup.exe'), path.join(outDir, 'resources', 'tools', 'OptiShade Cleanup.exe'));
  // Run by the NVIDIA settings page only.
  copy(path.join(buildDir, 'Release', 'OptiShade NVIDIA Settings.exe'), path.join(outDir, 'resources', 'tools', 'OptiShade NVIDIA Settings.exe'));
  // OptiShade's name and this version on every program (OptiShade.exe would otherwise say it is Electron's).
  for (const [file, description] of [
    ['OptiShade.exe', 'OptiShade'],
    ['OptiShade Setup.exe', 'OptiShade Setup'],
    ['Uninstall OptiShade.exe', 'Uninstall OptiShade'],
    ['resources/tools/OptiShade Cleanup.exe', 'OptiShade Cleanup'],
    ['resources/tools/OptiShade NVIDIA Settings.exe', 'OptiShade NVIDIA Settings'],
  ]) setVersion(path.join(outDir, ...file.split('/')), description, HELPER_VERSIONS[file] || version);
}

// The small helpers carry their own version, changed only when their code changes (native/setup-starter), so each
// release ships the very same file as before: antivirus judges a file by its exact bytes, and a new stamp alone made the
// NVIDIA settings helper a never-seen program that was taken as a trojan on a player's PC (1.0.149).
const HELPER_VERSIONS = {
  'resources/tools/OptiShade NVIDIA Settings.exe': '1.0.148',
  'resources/tools/OptiShade Cleanup.exe': '1.0.148',
};

function setVersion(file, description, stamp = version) {
  const tool = path.join(cleanupRoot, 'native-build', 'setup-starter', 'Release', 'set-version.exe');
  const result = spawnSync(tool, [file, stamp, description, path.basename(file)], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Setting the version on ${path.basename(file)} failed: ${result.stderr || result.stdout}`);
}

// Every file Setup copies, with its size and SHA-256. Setup checks each one.
function installManifest() {
  step('Install list');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      const relative = path.relative(outDir, full).split(path.sep).join('/');
      // The starter and the read-me are for the download only.
      if (['install-manifest.json', 'OptiShade Setup.exe', 'Read me first.txt'].includes(relative)) continue;
      files.push({ path: relative, size: fs.statSync(full).size, sha256: sha256(full) });
    }
  };
  walk(outDir);
  files.sort((a, b) => a.path.localeCompare(b.path));
  fs.writeFileSync(path.join(outDir, 'install-manifest.json'), `${JSON.stringify({ version, files }, null, 2)}\n`);
  console.log(`   ${files.length} files`);
}

function readMe() {
  const text = [
    ...(LIVE ? [`OptiShade ${version}`, ''] : [`OptiShade ${version} — private tester build`, '', "Please don't share this build outside the testing team. Using it means you agree to TESTER-TERMS.txt (it's confidential).", '']),
    'OptiShade is free to use under the OptiShade Licence (LICENCE.txt). The open-source parts keep their own licences: licences\\NOTICE.txt.',
    '',
    'Install: run "OptiShade Setup.exe" here (or the single "OptiShade Setup <version>.exe"). It installs OptiShade for your Windows user (no administrator',
    'rights), adds Start menu and desktop shortcuts, and an entry in Apps & features.',
    'Or run OptiShade.exe straight from this folder without installing.',
    'Your data (install records, backups, reports) is kept in %LOCALAPPDATA%\\OptiShade 1.0.',
    '',
    ...(LIVE
      ? ['Updates: OptiShade looks for a newer version when it opens (Updates page; a switch in Settings turns it off).', 'Something wrong? Open Help > Run Troubleshooter: it checks your installs and saves a report on your PC.', '']
      : ['Testing: follow the checklist you were sent. Open Help > Run Troubleshooter after each game and', 'send the report file to the OptiShade team privately.', '']),
    ...(WITH_VR ? [] : ["Not for VR yet: OptiShade is made for playing on a monitor. Using it with a VR headset isn't supported", 'for now and can cause problems, so play VR without it.', '']),
    ...(VR_LIVE ? ['VR fallback (experimental): this copy has the headset view, for players who use OptiShade in VR. It is', "tested less than the normal release. Run OptiShade.exe from this folder; it doesn't update itself, so download", 'the normal release again once VR is part of it.', ''] : []),
    'Removing OptiShade: Start menu > Uninstall OptiShade 1.0 (or Settings in OptiShade). It removes',
    'OptiShade from every game first and puts back what it replaced. If you ran it without installing,',
    'run "OptiShade.exe --uninstall" from this folder, then delete the folder.',
    '',
    'Windows may warn that the app is from an unknown publisher; this build isn\'t signed yet.',
  ].join('\r\n');
  fs.writeFileSync(path.join(outDir, 'Read me first.txt'), text);
}

function zip() {
  step('Names that aren\'t announced');
  const named = checkFolder(outDir);
  if (named.length) throw new Error(`Not packaged: a name that isn't announced is in ${named.slice(0, 5).join(', ')}`);
  step('Zip');
  const file = path.join(outRoot, `OptiShade-${LIVE ? '' : 'tester-'}${version}${VR_LIVE ? '-VR-portable' : ''}.zip`);
  fs.rmSync(file, { force: true });
  // Windows' own tar writes zip files (named in full: other tar tools on PATH don't).
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const result = spawnSync(tar, ['-a', '-c', '-f', path.basename(file), 'OptiShade'], { cwd: outRoot, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`zip failed: ${result.stderr}`);
  console.log(`   ${file} (${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB)`);
  return file;
}

// The whole download in one file: the small program, then the zip it checks and unpacks (see single_installer.cpp).
function singleInstaller(zipFile) {
  step('Single installer');
  // A copy of the program with this version on it, before the zip goes on the end (a resource update would drop it).
  const stubFile = path.join(cleanupRoot, 'build-temp', `OptiShade Setup ${version}.exe`);
  copy(path.join(cleanupRoot, 'native-build', 'setup-starter', 'Release', 'OptiShade Single Installer.exe'), stubFile);
  setVersion(stubFile, 'OptiShade Setup');
  const stub = fs.readFileSync(stubFile);
  fs.rmSync(stubFile, { force: true });
  // Sections are file-aligned, so nothing may follow the last one in the program as built.
  const pe = stub.readUInt32LE(0x3c);
  const table = pe + 24 + stub.readUInt16LE(pe + 20);
  let end = 0;
  for (let i = 0; i < stub.readUInt16LE(pe + 6); i += 1) end = Math.max(end, stub.readUInt32LE(table + i * 40 + 20) + stub.readUInt32LE(table + i * 40 + 16));
  if (end !== stub.length) throw new Error('The single installer program has something after its sections.');
  const payload = fs.readFileSync(zipFile);
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(payload.length));
  const file = path.join(outRoot, `OptiShade Setup ${version}${VR_LIVE ? ' VR' : ''}.exe`);
  fs.writeFileSync(file, Buffer.concat([stub, Buffer.from('OPTISHD1', 'latin1'), size, crypto.createHash('sha256').update(payload).digest(), payload]));
  console.log(`   ${file} (${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB)`);
  return file;
}

// Every build: a line in the build record (see RECORD_DIR) with its ID, value and the hashes of what was made.
function recordBuild(zipFile, setupFile) {
  step(`Build ${BUILD_ID}`);
  if (!RECORD_DIR || !fs.existsSync(RECORD_DIR)) {
    console.log('   not recorded: no build record folder on this PC');
    return;
  }
  const record = path.join(RECORD_DIR, 'tester-builds.csv');
  const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
  if (!fs.existsSync(record)) fs.writeFileSync(record, 'made,version,build,seal,kind,zip,zip_sha256,setup,setup_sha256\r\n');
  fs.appendFileSync(record, `${[new Date().toISOString(), version, BUILD_ID, SEAL, LIVE ? 'live' : 'tester', path.basename(zipFile), sha256(zipFile), path.basename(setupFile), sha256(setupFile)].map(quote).join(',')}\r\n`);
  console.log(`   recorded in ${record}`);
}

step(`OptiShade ${version} ${LIVE ? 'live' : 'tester'} build${WITHOUT_OPTIMFG ? ' (without OptiMFG)' : ''}${WITH_VR ? ' with VR' : ''}`);
fs.rmSync(outDir, { recursive: true, force: true });
layoutElectron();
layoutApp(packageClosure());
layoutRuntimes();
layoutLicences();
setupStarter();
readMe();
installManifest();
const zipFile = zip();
recordBuild(zipFile, singleInstaller(zipFile));
console.log(`\nDone: ${outDir}`);
