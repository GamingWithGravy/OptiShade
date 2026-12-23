'use strict';

// FS24 Native Tonemapper by Lupo, installed by OptiShade under its author's permission
// (components/fs24-tonemapper/licences). The official release is downloaded from his GitHub releases, checked
// against the SHA-256 GitHub publishes, and its files are copied exactly as released to the places its README names:
// the game folder (beside FlightSimulator2024.exe, where OptiShade's effects runtime loads it) and the Community
// folder. Its own PrepareShaders.exe then prepares the shader cache, with the sim closed, so the add-on doesn't adapt
// the sim's shaders while it loads; this runs again after every sim update. OptiShade carries out the steps of its
// installer itself (the author's OPTISHADE.md), never runs its scripts and adds no files of its own to the add-on: its
// record of what it installed lives in the game's OptiShade folder. Nothing here uses PowerShell.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { t } = require('@optishade/i18n');
const { removeEfbApp } = require('./atmosphere.cjs');
const winTar = require('@optishade/win-tar');

const manifest = require('../../../components/fs24-tonemapper/component.json');

const URL_PREFIX = 'https://github.com/SVitalini/FS24-Native-Tonemapper/releases/download/';
const ADDON = 'FS24NativeTonemapper.addon64';
const ADDON_DIR = 'FS24NativeTonemapper';
const COMMUNITY_APP = 'fs24-native-tonemapper';
const RECORD = path.join('OptiShade', 'fs24-tonemapper.json');
// In OptiShade's downloaded parts folder.
const APPS_FILE = 'fs24-tonemapper-app.json';
const LICENCE_URL = manifest.licenceUrl;
const NAME = manifest.displayName;
// Add-ons its author says can't run beside it; the official installer stops for them too.
const CONFLICTS = ['msfs2024-camera-fx-off.addon64', 'renodx-msfs2024.addon64'];
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const PREPARE_TIMEOUT_MS = 15 * 60_000;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const exists = (file) => fs.stat(file).then(() => true, () => false);

async function download(url, fetchImpl) {
  if (!url.startsWith(URL_PREFIX)) throw new Error(t('The download address isn’t the FS24 Native Tonemapper’s official one, so it wasn’t used.'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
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

/** Every file under a folder, as paths relative to it. */
async function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

/**
 * The official release, downloaded, checked and unpacked once into OptiShade's data folder (kept there only to install
 * it on this PC). Newest first: an update the update check found, then the pinned release.
 * @returns {Promise<{root: string, version: string, gameFolder: string, communityApp: string, addon: string}>}
 */
async function ensureToneMapperRelease({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, extract = defaultExtract, release, releases, onStep = () => {} }) {
  const list = release ? [release] : (releases?.length ? releases : manifest.releases);
  let lastError = null;
  for (const candidate of list) {
    try {
      return await ensureOneRelease({ fetchedRuntimesDir, fetchImpl, extract, release: candidate, onStep });
    } catch (error) {
      lastError = error;
      onStep('download', 'running', t('{name} {version}: {reason}', { name: NAME, version: candidate.version, reason: error.message }));
    }
  }
  throw lastError || new Error(t('There’s no FS24 Native Tonemapper release to install.'));
}

async function ensureOneRelease({ fetchedRuntimesDir, fetchImpl, extract, release, onStep }) {
  const base = path.join(fetchedRuntimesDir, 'fs24-tonemapper', release.version);
  const folder = release.folder || `FS24_Native_Tonemapper_${release.version}`;
  const root = path.join(base, folder);
  const gameFolder = path.join(root, 'Game folder');
  const communityApp = path.join(root, 'Community folder', COMMUNITY_APP);
  const addon = path.join(gameFolder, ADDON);
  const verifiedFile = path.join(base, 'verified.json');
  const ready = async () => {
    const record = await fs.readFile(verifiedFile, 'utf8').then(JSON.parse).catch(() => null);
    const want = release.addon?.sha256 || record?.addonSha256;
    return Boolean(want) && record?.zipSha256 === release.zip.sha256 && (await exists(addon)) && sha256(await fs.readFile(addon)) === want;
  };
  const result = { root, version: release.version, gameFolder, communityApp, addon };
  if (await ready()) {
    onStep('download', 'done', t('Version {version}, already downloaded', { version: release.version }));
    return result;
  }
  onStep('download', 'running', t("Downloading {name} {version} from the author's GitHub release", { name: NAME, version: release.version }));
  const zip = await download(release.zip.url, fetchImpl);
  if ((release.zip.bytes && zip.length !== release.zip.bytes) || sha256(zip) !== release.zip.sha256) throw new Error(t('The download doesn’t match the official release, so it wasn’t used.'));
  await fs.rm(base, { recursive: true, force: true });
  await fs.mkdir(base, { recursive: true });
  const zipFile = path.join(base, release.zip.name);
  await fs.writeFile(zipFile, zip);
  await extract(zipFile, base);
  await fs.rm(zipFile, { force: true });
  if (!(await exists(addon)) || !(await exists(communityApp))) throw new Error(t('The download isn’t laid out as the official release is.'));
  await fs.writeFile(verifiedFile, `${JSON.stringify({ version: release.version, zipSha256: release.zip.sha256, addonSha256: release.addon?.sha256 || sha256(await fs.readFile(addon)) }, null, 2)}\n`);
  if (!(await ready())) throw new Error(t('The add-on went missing or changed after unpacking. Your antivirus may have removed it.'));
  onStep('download', 'done', t('Version {version}, checked', { version: release.version }));
  return result;
}

/** The sim's shader packages, as the shader preparation reads them: a stamp that changes with every sim update. */
async function shaderStamp(exeDir) {
  const parts = [];
  for (const dir of [exeDir, path.join(exeDir, 'Shaders')]) {
    for (const name of (await fs.readdir(dir).catch(() => [])).sort()) {
      if (!/^SHADERSPAK\..*\.PAK$/i.test(name)) continue;
      const stat = await fs.stat(path.join(dir, name)).catch(() => null);
      if (stat?.isFile()) parts.push(`${name}:${stat.size}:${Math.round(stat.mtimeMs)}`);
    }
  }
  if (!parts.length) return null;
  // The sim's own program too: a sim update that changes it changes what the shaders are prepared for.
  const program = await fs.stat(path.join(exeDir, 'FlightSimulator2024.exe')).catch(() => null);
  if (program?.isFile()) parts.push(`FlightSimulator2024.exe:${program.size}:${Math.round(program.mtimeMs)}`);
  return sha256(Buffer.from(parts.join('|'))).slice(0, 16);
}

async function readRecord(exeDir) {
  return fs.readFile(path.join(exeDir, RECORD), 'utf8').then(JSON.parse).catch(() => null);
}

// Where its tablet app went, kept in OptiShade's own data too: the record above goes when the game's folder is deleted.
const readApps = (appsFile) => fs.readFile(appsFile, 'utf8').then(JSON.parse).then((list) => (Array.isArray(list) ? list : []), () => []);
const sameDir = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
async function noteApp(appsFile, exeDir, entry) {
  if (!appsFile) return;
  const list = (await readApps(appsFile)).filter((item) => !sameDir(item.exeDir, exeDir));
  if (entry) list.push({ exeDir, ...entry });
  if (!list.length) { await fs.rm(appsFile, { force: true }); return; }
  await fs.mkdir(path.dirname(appsFile), { recursive: true });
  await fs.writeFile(appsFile, `${JSON.stringify(list, null, 2)}\n`);
}

/** The game's folder is gone: only the tablet app is left, and only files that are still OptiShade's copies go. */
async function removeOrphanApp(appsFile, exeDir) {
  const list = await readApps(appsFile);
  const mine = list.find((item) => sameDir(item.exeDir, exeDir));
  if (!mine) return false;
  // Another copy of the sim on this PC may use the same one.
  if (!list.some((item) => item !== mine && sameDir(item.folder, mine.folder))) await removeEfbApp(mine);
  await noteApp(appsFile, exeDir, null);
  return true;
}

/** Whether OptiShade's own add-ons list put only the add-on file in a game: no tablet app, tools or settings. */
const isLone = (file) => file.role === 'own-addon' && path.posix.basename(file.path).toLowerCase() === ADDON.toLowerCase();
function loneCopy(receipt) {
  return Boolean(receipt?.files?.some(isLone));
}
/** That file as an install carries it along unchanged. */
function loneFiles(receipt) {
  return (receipt?.files || []).filter(isLone).map((file) => ({ ...file, carried: true }));
}

/** The Community folder for its tablet app: the sim's own, else the one its installer used before. */
async function toneMapperCommunity(exeDir, fromSim) {
  if (fromSim) return fromSim;
  const text = await fs.readFile(path.join(exeDir, ADDON_DIR, 'install.ini'), 'utf8').catch(() => '');
  const before = /^\s*Community\s*=\s*(.+?)\s*$/im.exec(text)?.[1];
  return before && path.isAbsolute(before) && path.basename(before).toLowerCase() === 'community' && (await exists(before)) ? before : null;
}

/** What's in the game: nothing, a copy OptiShade installed (with its record), or one its own installer put there. */
async function toneMapperState(exeDir) {
  const present = await exists(path.join(exeDir, ADDON));
  const record = present ? await readRecord(exeDir) : null;
  const stamp = present ? await shaderStamp(exeDir) : null;
  return {
    present,
    byOptiShade: Boolean(record),
    version: record?.version || null,
    record,
    // The shaders were prepared for another version of the sim (OptiShade's copies only; it knows when they ran).
    stale: Boolean(record && stamp && record.prepared !== stamp),
  };
}

/** Reasons it can't go in now, as the official installer checks them. Empty when it can. */
async function toneMapperBlockers(exeDir, { system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') } = {}) {
  const problems = [];
  const names = new Set((await fs.readdir(exeDir).catch(() => [])).map((name) => name.toLowerCase()));
  for (const file of CONFLICTS) if (names.has(file)) problems.push(t('{file} is in the game folder. Its author says the FS24 Native Tonemapper can’t run beside it: remove it first.', { file }));
  for (const file of ['vcruntime140_1.dll', 'msvcp140.dll']) {
    if (!(await exists(path.join(system32, file)))) {
      problems.push(t('The Microsoft Visual C++ Redistributable (x64) isn’t installed. Install it from Microsoft, then try again.'));
      break;
    }
  }
  return problems;
}

function runTool(file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, { ...options, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, output: `${stdout || ''}\n${stderr || ''}` });
    });
  });
}

/**
 * Its own shader preparation, as its Prepare script runs it: PrepareShaders.exe "<game folder>" "<game folder>", with
 * the sim closed. One to three minutes. Records the sim version it prepared for.
 */
async function prepareShaders({ exeDir, onStep = () => {}, run = runTool }) {
  const tool = path.join(exeDir, ADDON_DIR, 'Tools', 'PrepareShaders.exe');
  if (!(await exists(tool))) throw new Error(t('The FS24 Native Tonemapper’s shader preparation tool is missing. Update it in the Library.'));
  onStep('prepare', 'running', t('Preparing the shaders from your sim (one to three minutes)'));
  const { code, output } = await run(tool, [exeDir, exeDir], { cwd: path.dirname(tool), timeout: PREPARE_TIMEOUT_MS });
  const complete = output.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^COMPLETE\b/.test(line)).pop() || '';
  if (code !== 0) {
    const last = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-3).join(' ');
    throw new Error(t('The shader preparation stopped (code {code}): {reason}', { code, reason: last || t('no message') }));
  }
  const failures = Number(/failures=(\d+)/.exec(complete)?.[1] || 0);
  const record = await readRecord(exeDir);
  if (record) {
    record.prepared = await shaderStamp(exeDir);
    record.preparedAt = new Date().toISOString();
    record.prepareResult = complete || null;
    await fs.writeFile(path.join(exeDir, RECORD), `${JSON.stringify(record, null, 2)}\n`);
  }
  onStep('prepare', 'done', failures ? t('Shaders prepared, {count} not', { count: failures }) : t('Shaders prepared'));
  return { line: complete, failures };
}

async function copyTree(from, to, record) {
  for (const rel of await listFiles(from)) {
    const bytes = await fs.readFile(path.join(from, rel));
    const target = path.join(to, rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
    record.push({ path: rel.split(path.sep).join('/'), sha256: sha256(bytes) });
  }
}

/**
 * Installs or updates it in a game, the steps of its own installer (OPTISHADE.md): settings and presets kept, what the
 * previous version leaves behind removed, the release's files copied as released, its settings file made from its
 * defaults when there is none, install.ini written, the shaders prepared.
 */
async function installToneMapper({ release, exeDir, community, appsFile = null, onStep = () => {}, run = runTool }) {
  const problems = await toneMapperBlockers(exeDir);
  if (problems.length) throw new Error(problems.join(' '));
  onStep('install', 'running', t('Copying {name} {version} into the game folder', { name: NAME, version: release.version }));
  const ini = path.join(exeDir, 'FS24NativeTonemapper.ini');
  // 1. The user's settings stay where they are; a copy goes where the official installer puts one.
  const previous = await readRecord(exeDir);
  // Still the defaults OptiShade made it from: nothing of the player's to back up, and it still goes with the tone mapper.
  const untouched = Boolean(previous?.iniMade) && (await exists(ini)) && sha256(await fs.readFile(ini)) === previous.iniMade;
  if ((await exists(ini)) && !untouched) {
    await fs.mkdir(path.join(exeDir, 'FS24NativeTonemapper-backup'), { recursive: true });
    await fs.copyFile(ini, path.join(exeDir, 'FS24NativeTonemapper-backup', 'FS24NativeTonemapper.ini'));
  }
  // 2. What the previous version leaves behind (presets kept).
  await fs.rm(path.join(exeDir, 'FS24NativeTonemapper-diagnostics.txt'), { force: true });
  for (const dir of ['FS24NativeTonemapper-cache', path.join(ADDON_DIR, 'Tools'), path.join(ADDON_DIR, 'licenses')]) await fs.rm(path.join(exeDir, dir), { recursive: true, force: true });
  for (const old of [previous?.community, community].filter(Boolean)) await fs.rm(path.join(old, COMMUNITY_APP), { recursive: true, force: true });
  // 3. The release's files, as released.
  const files = [];
  await copyTree(release.gameFolder, exeDir, files);
  const communityFiles = [];
  if (community) await copyTree(release.communityApp, path.join(community, COMMUNITY_APP), communityFiles);
  // 4. Its settings from its own defaults, only when there are none yet.
  // Made from the defaults when the player had none: removed again with the tone mapper while it's unchanged.
  if (untouched) await fs.rm(ini, { force: true });
  let iniMade = null;
  // Settings a copy added as a single file left in OptiShade's folder come along.
  const loneIni = path.join(exeDir, 'OptiShade', 'FS24NativeTonemapper.ini');
  if (!(await exists(ini)) && (await exists(loneIni))) await fs.copyFile(loneIni, ini);
  if (!(await exists(ini))) {
    await fs.copyFile(path.join(exeDir, ADDON_DIR, 'defaults.ini'), ini);
    iniMade = sha256(await fs.readFile(ini));
  }
  // 5. install.ini, which its own uninstaller reads.
  await fs.writeFile(path.join(exeDir, ADDON_DIR, 'install.ini'), `[Installation]\r\nVersion=${release.version}\r\nCommunity=${community || ''}\r\n`);
  // OptiShade's record, in its own folder (nothing of OptiShade's goes into the add-on's).
  await fs.mkdir(path.join(exeDir, 'OptiShade'), { recursive: true });
  await fs.writeFile(path.join(exeDir, RECORD), `${JSON.stringify({ version: release.version, installedAt: new Date().toISOString(), community: community || null, files, communityFiles, prepared: null, ...(iniMade ? { iniMade } : {}) }, null, 2)}\n`);
  await noteApp(appsFile, exeDir, community ? { folder: path.join(community, COMMUNITY_APP), files: communityFiles } : null);
  onStep('install', 'done', community ? t('Add-on in the game folder, tablet app in the Community folder') : t('Add-on in the game folder (Community folder not found: no tablet app)'));
  // 6. The shaders, for this version of the sim.
  return prepareShaders({ exeDir, onStep, run });
}

/**
 * Removes a copy OptiShade installed, as its own uninstaller does: the add-on, its tools, cache, diagnostics and tablet
 * app go; presets, the backup and HDR captures stay, and its settings file stays unless the user asks.
 */
async function removeToneMapper({ exeDir, appsFile = null, keepSettings = true }) {
  if (appsFile && !(await exists(exeDir))) return { removed: await removeOrphanApp(appsFile, exeDir) };
  const record = await readRecord(exeDir);
  if (!record) return { removed: false, reason: 'not installed by OptiShade' };
  for (const file of [ADDON, 'FS24NativeTonemapper-diagnostics.txt', 'Prepare FS24 Native Tonemapper.cmd', 'Uninstall FS24 Native Tonemapper.cmd']) await fs.rm(path.join(exeDir, file), { force: true });
  await fs.rm(path.join(exeDir, 'FS24NativeTonemapper-cache'), { recursive: true, force: true });
  for (const entry of await fs.readdir(path.join(exeDir, ADDON_DIR)).catch(() => [])) {
    if (entry.toLowerCase() !== 'presets') await fs.rm(path.join(exeDir, ADDON_DIR, entry), { recursive: true, force: true });
  }
  await fs.rmdir(path.join(exeDir, ADDON_DIR)).catch(() => {});
  if (record.community) await fs.rm(path.join(record.community, COMMUNITY_APP), { recursive: true, force: true });
  // The settings file goes too when OptiShade made it from the defaults and the player never changed it.
  const ini = path.join(exeDir, 'FS24NativeTonemapper.ini');
  const untouched = record.iniMade && (await exists(ini)) && sha256(await fs.readFile(ini)) === record.iniMade;
  if (!keepSettings || untouched) await fs.rm(ini, { force: true });
  await fs.rm(path.join(exeDir, RECORD), { force: true });
  await noteApp(appsFile, exeDir, null);
  // The record was the last file there when OptiShade has already left the game.
  await fs.rmdir(path.join(exeDir, 'OptiShade')).catch(() => {});
  return { removed: true };
}

module.exports = {
  TONE_MAPPER_NAME: NAME,
  TONE_MAPPER_LICENCE_URL: LICENCE_URL,
  TONE_MAPPER_ADDON: ADDON,
  TONE_MAPPER_APPS_FILE: APPS_FILE,
  ensureToneMapperRelease,
  toneMapperState,
  toneMapperCommunity,
  loneCopy,
  loneFiles,
  toneMapperBlockers,
  prepareShaders,
  installToneMapper,
  removeToneMapper,
  shaderStamp,
};
