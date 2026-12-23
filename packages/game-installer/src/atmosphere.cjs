'use strict';

// AtmosphereMod by tomwhoca, installed by OptiShade with the author's permission.
//
// OptiShade's own installer for it, in four steps the launcher shows as a checklist:
//   download   the official release zip from the author's GitHub, checked against the pin
//   install    unpacked into OptiShade's data folder (the add-on itself goes into the game
//              with the rest of OptiShade's files, through the reviewed install)
//   shaders    the sim's shaders patched on this PC with the release's own tools, unmodified:
//              its bundled Python runs extract_pak.py and patch_dxil.patch_all with the
//              release's own DirectX Shader Compiler, into %LOCALAPPDATA%\AtmosphereMod
//   efb        the release's EFB app copied into the sim's Community folder
//
// The game's own files are never changed. Nothing here uses PowerShell.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { t, tn } = require('@optishade/i18n');
const winTar = require('@optishade/win-tar');

const manifest = require('../../../components/atmosphere-mod/component.json');
const URL_PREFIX = 'https://github.com/tomwhoca/AtmosphereMod/releases/download/';
const EFB = 'atmospheremod-weather';
const DEFAULT_SPACE = 50;
const TIMEOUT_MS = 5 * 60_000;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const exists = (file) => fs.stat(file).then(() => true, () => false);

/** The AtmosphereMod data folder the author's tools and EFB app use. */
function atmosphereDataDir(env = process.env) {
  return path.join(env.LOCALAPPDATA || '.', 'AtmosphereMod');
}

async function download(url, fetchImpl) {
  if (!url.startsWith(URL_PREFIX)) throw new Error(t('The download address isn’t AtmosphereMod’s official one, so it wasn’t used.'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(t('The download failed (the server answered {status}).', { status: response.status }));
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function defaultExtract(zipFile, toDir) {
  try {
    winTar.unpack({ zip: zipFile, into: toDir });
  } catch (error) {
    throw new Error(t("The download couldn't be unpacked ({reason}).", { reason: error.message }));
  }
}

/**
 * Steps 1 and 2: the official release, downloaded, checked and unpacked once.
 * @returns {Promise<{root: string, version: string, addon: string}>} root: the unpacked release folder
 */
async function ensureAtmosphereRelease({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, extract = defaultExtract, release, releases, onStep = () => {} }) {
  // Newest first: an update found by the update check, then the pinned releases.
  const list = release ? [release] : (releases?.length ? releases : manifest.releases);
  let lastError = null;
  for (const candidate of list) {
    try {
      return await ensureOneRelease({ fetchedRuntimesDir, fetchImpl, extract, release: candidate, onStep });
    } catch (error) {
      lastError = error;
      onStep('download', 'running', t('AtmosphereMod {version}: {reason}', { version: candidate.version, reason: error.message }));
    }
  }
  throw lastError || new Error(t('There’s no AtmosphereMod release to install.'));
}

async function ensureOneRelease({ fetchedRuntimesDir, fetchImpl, extract, release, onStep }) {
  const base = path.join(fetchedRuntimesDir, 'atmosphere-mod', release.version);
  const root = path.join(base, release.folder);
  const addon = path.join(root, 'payload', release.addon.name);
  // The add-on's hash: pinned in components/, or, for a newer release found by the update
  // check, recorded when its zip (checked against GitHub's digest) was unpacked.
  const verifiedFile = path.join(base, 'verified.json');
  const expected = async () => release.addon.sha256 || (await fs.readFile(verifiedFile, 'utf8').then(JSON.parse).catch(() => null))?.addonSha256;
  const ready = async () => {
    const want = await expected();
    return Boolean(want) && (await exists(addon)) && sha256(await fs.readFile(addon)) === want;
  };
  if (await ready()) {
    onStep('download', 'done', t('Version {version}, already downloaded', { version: release.version }));
    onStep('install', 'done', t('Release files checked'));
    return { root, version: release.version, addon };
  }
  onStep('download', 'running', t("Downloading AtmosphereMod {version} from the author's GitHub release", { version: release.version }));
  const zip = await download(release.zip.url, fetchImpl);
  if (zip.length !== release.zip.bytes || sha256(zip) !== release.zip.sha256) throw new Error(t('The download doesn\u2019t match the official release, so it wasn\u2019t used.'));
  onStep('download', 'done', t('Version {version}, checked', { version: release.version }));
  onStep('install', 'running', t('Unpacking'));
  await fs.rm(base, { recursive: true, force: true });
  await fs.mkdir(base, { recursive: true });
  const zipFile = path.join(base, release.zip.name);
  await fs.writeFile(zipFile, zip);
  await extract(zipFile, base);
  await fs.rm(zipFile, { force: true });
  if (!(await exists(addon))) throw new Error(t('The download has no add-on file in it.'));
  await fs.writeFile(verifiedFile, `${JSON.stringify({ version: release.version, zipSha256: release.zip.sha256, addonSha256: release.addon.sha256 || sha256(await fs.readFile(addon)) }, null, 2)}\n`);
  if (!(await ready())) throw new Error(t('The add-on went missing or changed after unpacking. Your antivirus may have removed it.'));
  onStep('install', 'done', t('Release files unpacked and checked'));
  return { root, version: release.version, addon };
}

/** The newest shader pack in the sim's folder (Shaders\SHADERSPAK.*.SM6.PC.PAK). */
async function findShaderPack(simDir) {
  const candidates = [];
  for (const dir of [simDir, path.join(simDir, 'Shaders')]) {
    let names = [];
    try { names = await fs.readdir(dir); } catch { continue; }
    for (const name of names) {
      if (/^SHADERSPAK\..*\.SM6\.PC\.PAK$/i.test(name)) {
        const full = path.join(dir, name);
        candidates.push({ full, time: (await fs.stat(full)).mtimeMs });
      }
    }
  }
  candidates.sort((a, b) => a.time - b.time);
  if (!candidates.length) throw new Error(t('OptiShade couldn\u2019t find the sim\u2019s shaders ({file}). Start the sim once, then try again.', { file: 'Shaders\\SHADERSPAK.*.SM6.PC.PAK' }));
  return candidates.at(-1).full;
}

/** The sim's Community folder, from its UserCfg.opt (Steam's first for a Steam install). */
async function communityFolder(simDir, env = process.env) {
  const store = path.join(env.LOCALAPPDATA || '', 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt');
  const steam = path.join(env.APPDATA || '', 'Microsoft Flight Simulator 2024', 'UserCfg.opt');
  const onSteam = simDir.toLowerCase().split(/[\\/]/).includes('steamapps');
  for (const cfg of onSteam ? [steam, store] : [store, steam]) {
    let text;
    try { text = await fs.readFile(cfg, 'utf8'); } catch { continue; }
    const match = text.match(/^\s*InstalledPackagesPath\s+"([^"]+)"/m);
    if (match && fsSync.existsSync(match[1])) return path.join(match[1], 'Community');
  }
  return null;
}

// The user's tunables.ini, plus every setting of the new defaults it lacks (with the
// comment lines above it). Same rule as the author's installer, so updates keep settings.
function mergeTunables(defaults, current, version) {
  const key = /^\s*([TRC]\d+)\s*=/;
  const have = new Set(current.split(/\r?\n/).map((line) => line.match(key)?.[1]).filter(Boolean));
  const added = [];
  const out = [];
  let block = [];
  for (const line of defaults.split(/\r?\n/)) {
    const match = line.match(key);
    if (!match) {
      block = line.trim().startsWith(';') ? [...block, line] : [];
      continue;
    }
    if (!have.has(match[1])) {
      added.push(match[1]);
      out.push(...block, line);
    }
    block = [];
  }
  if (!added.length) return { text: current, added };
  const stamp = new Date().toISOString().slice(0, 10);
  return { text: `${current.replace(/\s+$/, '')}\n\n; ---- added by OptiShade with AtmosphereMod ${version} (${stamp}): settings new in this version\n${out.join('\n')}\n`, added };
}

function run(command, args, { cwd, log, onLine }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true });
    const take = (chunk) => {
      const text = chunk.toString('utf8');
      log.write(text);
      for (const line of text.split(/\r?\n/)) if (line.trim()) onLine?.(line.trim());
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });
}

/**
 * Step 3: patch the sim's shaders with the release's own tools, into the data folder.
 * @returns {Promise<{dataDir: string, tunables: string, patched: number, failed: number}>}
 */
async function compileAtmosphereShaders({ release, simDir, dataDir = atmosphereDataDir(), registerSpace = DEFAULT_SPACE, onStep = () => {}, runImpl = run }) {
  const installer = path.join(release.root, 'installer');
  const python = path.join(installer, 'python', 'python.exe');
  const dxc = path.join(installer, 'dxc', 'bin', 'x64', 'dxc.exe');
  const payload = path.join(release.root, 'payload');
  const pak = await findShaderPack(simDir);
  onStep('shaders', 'running', t('Reading the sim\u2019s shaders from your own copy of the game'));

  await fs.mkdir(path.join(dataDir, 'logs'), { recursive: true });
  const work = path.join(dataDir, 'work');
  const shaders = path.join(dataDir, 'shaders');
  await fs.rm(work, { recursive: true, force: true });
  await fs.mkdir(path.join(work, 'shaders'), { recursive: true });
  await fs.copyFile(path.join(installer, 'manifest.json'), path.join(work, 'shaders', 'manifest.json'));
  const log = fsSync.createWriteStream(path.join(dataDir, 'logs', 'install.log'));
  log.write(`AtmosphereMod ${release.version}, set up by OptiShade, ${new Date().toISOString()}\nsim ${simDir}\npak ${pak}\nregister space ${registerSpace}\n\n`);
  try {
    // (-X utf8: the bundled Python ignores PYTHONIOENCODING)
    // --manifest (0.10 on): only the shaders the manifest patches are written out, as the author's installer asks.
    const extractor = path.join(installer, 'extract_pak.py');
    const byManifest = (await fs.readFile(extractor, 'utf8').catch(() => '')).includes('"--manifest"');
    const extracted = await runImpl(python, ['-X', 'utf8', extractor, '--pak', pak, '--out', path.join(work, 'extracted'), ...(byManifest ? ['--manifest', path.join(work, 'shaders', 'manifest.json')] : [])], { cwd: installer, log });
    if (extracted !== 0) throw new Error(t('The sim\u2019s shaders couldn\u2019t be read. See {file}.', { file: '%LOCALAPPDATA%\\AtmosphereMod\\logs\\install.log' }));
    onStep('shaders', 'running', t('Compiling the patched shaders (several minutes, one at a time)'));
    // The author's patcher, called the way his installer calls it, with the release's own compiler.
    const driver = [
      'import sys',
      'from pathlib import Path',
      'sys.path.insert(0, sys.argv[1])',
      'import patch_dxil',
      'import inspect',
      // developer=False (0.10 on), as the author's installer passes it; older patchers don't have it.
      'extra = {"developer": False} if "developer" in inspect.signature(patch_dxil.patch_all).parameters else {}',
      'failed = patch_dxil.patch_all(root=Path(sys.argv[2]), dxc=Path(sys.argv[3]), strict=False, workers=1, mod_space=int(sys.argv[4]), **extra)',
      'print("OPTISHADE-FAILED", failed)',
    ].join('\n');
    let failed = 0;
    let patchedSoFar = 0;
    const patchedCode = await runImpl(python, ['-X', 'utf8', '-c', driver, installer, work, dxc, String(registerSpace)], {
      cwd: installer,
      log,
      onLine: (line) => {
        const done = line.match(/^OPTISHADE-FAILED (\d+)/);
        if (done) failed = Number(done[1]);
        else if (++patchedSoFar % 50 === 0) onStep('shaders', 'running', t('Compiling the patched shaders ({count} so far)', { count: patchedSoFar }));
      },
    });
    if (patchedCode !== 0) throw new Error(t('The shaders couldn’t be built. See {file}.', { file: '%LOCALAPPDATA%\\AtmosphereMod\\logs\\install.log' }));

    await fs.rm(shaders, { recursive: true, force: true });
    await fs.mkdir(shaders, { recursive: true });
    const built = path.join(work, 'build', 'shaders');
    let patched = 0;
    for (const entry of await fs.readdir(built, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.cso')) {
        await fs.rename(path.join(built, entry.name), path.join(shaders, entry.name));
        patched += 1;
      } else if (entry.isDirectory()) {
        // The cloud renderer's other shader sets (0.10 on: sides, lights, full), each in its own folder as the
        // author's installer puts them: the add-on runs the one with the features that are on.
        for (const name of (await fs.readdir(path.join(built, entry.name)).catch(() => [])).filter((item) => item.toLowerCase().endsWith('.cso'))) {
          await fs.mkdir(path.join(shaders, entry.name), { recursive: true });
          await fs.rename(path.join(built, entry.name, name), path.join(shaders, entry.name, name));
          patched += 1;
        }
      }
    }
    // The release's own replacement shaders, for the variants this sim has.
    for (const name of await fs.readdir(path.join(payload, 'shaders')).catch(() => [])) {
      if (name.toLowerCase().endsWith('.cso')) await fs.copyFile(path.join(payload, 'shaders', name), path.join(shaders, name));
    }
    // shader_names.tsv: crc and entry of every shader in the pack, as the author's installer writes it.
    const index = await fs.readFile(path.join(work, 'extracted', 'index.csv'), 'utf8');
    const [header, ...rows] = index.split(/\r?\n/).filter(Boolean);
    const columns = header.split(',');
    const crc = columns.indexOf('crc32');
    const entry = columns.indexOf('entry');
    const names = [...new Set(rows.map((row) => row.split(',')).map((cells) => `${cells[crc]}\t${cells[entry]}`))].sort();
    await fs.writeFile(path.join(dataDir, 'shader_names.tsv'), `${names.join('\n')}\n`);

    // Settings: the user's tunables.ini is kept, new settings are added.
    const defaults = await fs.readFile(path.join(payload, 'tunables.ini'), 'utf8');
    const tunables = path.join(dataDir, 'tunables.ini');
    await fs.copyFile(path.join(payload, 'tunables.ini'), path.join(dataDir, 'tunables.default.ini'));
    if (await exists(tunables)) {
      const merged = mergeTunables(defaults, await fs.readFile(tunables, 'utf8'), release.version);
      if (merged.added.length) await fs.writeFile(tunables, merged.text, 'utf8');
    } else {
      await fs.writeFile(tunables, defaults, 'utf8');
    }
    await fs.mkdir(path.join(dataDir, 'presets'), { recursive: true });
    await fs.copyFile(path.join(payload, 'tunables.ini'), path.join(dataDir, 'presets', 'Default.ini'));
    const compiled = tn('{count} shaders compiled', '{count} shaders compiled', patched);
    onStep('shaders', 'done', failed ? `${compiled}; ${tn("{count} left stock (they don't match this sim version)", "{count} left stock (they don't match this sim version)", failed)}` : compiled);
    return { dataDir, tunables, patched, failed };
  } finally {
    log.end();
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else out.push(path.relative(base, full));
  }
  return out;
}

/**
 * Step 4: the EFB app into the Community folder. Returns what was written, so it
 * can be removed again later (only files that are still as OptiShade wrote them).
 */
async function setUpEfbApp({ release, simDir, community, onStep = () => {} }) {
  const target = community || (await communityFolder(simDir));
  if (!target) {
    onStep('efb', 'skipped', t('Community folder not found: the METAR features are left out'));
    return null;
  }
  onStep('efb', 'running', t('Copying the EFB app into {folder}', { folder: target }));
  const source = path.join(release.root, 'payload', 'efb', EFB);
  const destination = path.join(target, EFB);
  await fs.mkdir(destination, { recursive: true });
  const files = [];
  for (const rel of await listFiles(source)) {
    const bytes = await fs.readFile(path.join(source, rel));
    await fs.mkdir(path.dirname(path.join(destination, rel)), { recursive: true });
    await fs.writeFile(path.join(destination, rel), bytes);
    files.push({ path: rel, sha256: sha256(bytes) });
  }
  onStep('efb', 'done', t('EFB app in {folder}', { folder: target }));
  return { folder: destination, files };
}

/** Removes the EFB app files OptiShade copied, leaving anything changed or added since. */
async function removeEfbApp(record) {
  if (!record?.folder) return { removed: 0, kept: 0 };
  let removed = 0;
  let kept = 0;
  for (const file of record.files || []) {
    const full = path.join(record.folder, file.path);
    try {
      if (sha256(await fs.readFile(full)) === file.sha256) { await fs.rm(full); removed += 1; } else kept += 1;
    } catch { /* already gone */ }
  }
  // Empty folders left behind, deepest first.
  // Every level, not only the ones that hold files: an empty package folder in Community is still read by the sim.
  const dirs = new Set();
  for (const file of record.files || []) for (let dir = path.dirname(path.normalize(file.path)); dir !== '.' && !path.isAbsolute(dir) && !dir.startsWith('..'); dir = path.dirname(dir)) dirs.add(path.join(record.folder, dir));
  for (const dir of [...[...dirs].sort((a, b) => b.length - a.length), record.folder]) await fs.rmdir(dir).catch(() => {});
  return { removed, kept };
}

/**
 * When the last game drops AtmosphereMod: what OptiShade built in AtmosphereMod's data folder (the compiled shaders,
 * the shader list, the default settings copies and OptiShade's build stamp). The player's tunables.ini and own presets
 * stay. Nothing is removed when the author's own installer has used the folder since OptiShade built it: then the
 * shaders are its own.
 */
async function removeAtmosphereBuild(dataDir = atmosphereDataDir()) {
  const stamp = path.join(dataDir, 'optishade-compiled.json');
  const builtAt = await fs.stat(stamp).then((stat) => stat.mtimeMs).catch(() => 0);
  if (!builtAt) return { removed: false, reason: 'not built by OptiShade' };
  const authorRan = await fs.stat(path.join(dataDir, 'install.json')).then((stat) => stat.mtimeMs).catch(() => 0);
  if (authorRan > builtAt) return { removed: false, reason: "the author's installer has used it since" };
  await fs.rm(path.join(dataDir, 'shaders'), { recursive: true, force: true });
  // Weather settings the player never changed are the defaults: they go too.
  const read = (name) => fs.readFile(path.join(dataDir, name)).catch(() => null);
  const [mine, defaults] = [await read('tunables.ini'), await read('tunables.default.ini')];
  if (mine && defaults && mine.equals(defaults)) await fs.rm(path.join(dataDir, 'tunables.ini'), { force: true });
  // The log of OptiShade's own build, unless the author's installer writes there too.
  if (!authorRan) await fs.rm(path.join(dataDir, 'logs', 'install.log'), { force: true });
  for (const name of ['shader_names.tsv', 'tunables.default.ini', path.join('presets', 'Default.ini'), 'optishade-compiled.json']) {
    await fs.rm(path.join(dataDir, name), { force: true });
  }
  for (const dir of [path.join(dataDir, 'presets'), path.join(dataDir, 'logs'), dataDir]) await fs.rmdir(dir).catch(() => {});
  return { removed: true };
}

/** The [ATMOSPHEREMOD] keys the add-on reads from the effects runtime's settings file, in order. */
function atmosphereValues({ dataDir, tunables, registerSpace = DEFAULT_SPACE }) {
  return [
    ['DataPath', dataDir],
    ['TunablesPath', tunables],
    ['InjectRootSignature', '1'],
    ['InjectGraphicsRootSignature', '1'],
    ['RegisterSpace', String(registerSpace)],
  ];
}

/** The [ATMOSPHEREMOD] section, for a new effects settings file. */
function atmosphereSettings(spec) {
  return ['[ATMOSPHEREMOD]', ...atmosphereValues(spec).map(([key, value]) => `${key}=${value}`), ''].join('\n');
}

module.exports = {
  ensureAtmosphereRelease,
  compileAtmosphereShaders,
  setUpEfbApp,
  removeEfbApp,
  removeAtmosphereBuild,
  atmosphereSettings,
  atmosphereValues,
  atmosphereDataDir,
  communityFolder,
  findShaderPack,
  mergeTunables,
  ATMOSPHERE_ATTRIBUTION: manifest.attribution,
  ATMOSPHERE_STEPS: Object.freeze([
    { id: 'download', label: 'Downloading AtmosphereMod' },
    { id: 'install', label: 'Installing' },
    { id: 'shaders', label: 'Building shaders' },
    { id: 'efb', label: 'Setting up the EFB app' },
  ]),
};
