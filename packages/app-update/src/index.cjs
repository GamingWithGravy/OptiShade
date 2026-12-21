'use strict';

// Updates the installed OptiShade app in place, so a new version never needs a new
// installer to be run:
//   1. find a newer release (OptiShade's GitHub release, once source.json names it),
//      or take an update file the user picked;
//   2. download it and check it against the hash the release publishes. A release holds
//      only Setup: its files are the zip at the end of Setup's program (see
//      native/setup-starter/single_installer.cpp), taken out and checked against Setup's own hash;
//   3. unpack it with Windows' own tar and check every file against the update's own
//      file list (the same list Setup installs from);
//   4. write a plan for "OptiShade Cleanup.exe", which waits for OptiShade to close,
//      puts every changed file in place (all or none: it rolls back on any failure),
//      removes files the new version no longer has, and starts OptiShade again.
// Only folders installed by Setup (with its install receipt) are ever updated.

const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { readManifest, readInstall, MANIFEST, RECEIPT } = require('@optishade/app-setup');
const winTar = require('@optishade/win-tar');

const SOURCE = require('./source.json');
const { t } = require('@optishade/i18n');
const EXE = 'OptiShade.exe';
const TIMEOUT_MS = 20 * 60_000;
const CHECK_TIMEOUT_MS = 15_000;
const MAX_UPDATE_BYTES = 1024 * 1024 * 1024;

function compareVersions(a, b) {
  const pa = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function hashFile(file) {
  try {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fsSync.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function safeParts(relative) {
  const parts = String(relative).split(/[\\/]/);
  if (!relative || path.isAbsolute(relative) || parts.some((part) => !part || part === '.' || part === '..' || /[:*?"<>|\r\n\t]/.test(part))) {
    throw new Error(t('This update has an unsafe file path in it: {file}', { file: relative }));
  }
  return parts;
}

/**
 * Asks the update source for its latest release.
 * @returns {Promise<{configured: boolean, newer?: boolean, latest?: {version: string, notes: string, url: string, size: number, sha256: string, published: string|null}}>}
 */
async function checkForAppUpdate({ currentVersion, source = SOURCE, fetchImpl = globalThis.fetch }) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(source.repository || '');
  if (!match) return { configured: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`https://api.github.com/repos/${match[1]}/${match[2]}/releases/latest`, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OptiShade' } });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? t('GitHub took too long to answer. Try again later.') : t('GitHub couldn’t be reached. Check your connection and try again.'));
  } finally {
    clearTimeout(timer);
  }
  // No release published yet: nothing to offer, and nothing wrong.
  if (response.status === 404) return { configured: true, newer: false, latest: null };
  if (!response.ok) throw new Error(t('GitHub answered {status}. Try again later.', { status: response.status }));
  const release = await response.json();
  if (release.draft || release.prerelease) return { configured: true, newer: false, latest: null };
  const pattern = new RegExp(source.updateAsset);
  const asset = (release.assets || []).find((item) => pattern.test(item.name));
  if (!asset) return { configured: true, newer: false, latest: null };
  // Only offered when GitHub publishes the file's SHA-256, so the download can be checked.
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
  if (!digest) return { configured: true, newer: false, latest: null, problem: t("The newest version can't be verified yet, so it isn't offered.") };
  const version = pattern.exec(asset.name)[1];
  return {
    configured: true,
    newer: compareVersions(version, currentVersion) > 0,
    latest: { version, notes: String(release.body || '').slice(0, 4000), url: asset.browser_download_url, size: asset.size, sha256: digest[1], published: release.published_at || null },
  };
}

/**
 * Earlier versions OptiShade can go back to: the releases of its GitHub repository older than this one, each with its
 * Setup and GitHub's SHA-256 digest (the same files updates use; releases of the old app are named otherwise and never
 * listed). Newest first.
 * @returns {Promise<{configured: boolean, versions: Array<{version: string, notes: string, url: string, size: number, sha256: string, published: string|null}>}>}
 */
async function listEarlierVersions({ currentVersion, source = SOURCE, fetchImpl = globalThis.fetch }) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(source.repository || '');
  if (!match) return { configured: false, versions: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`https://api.github.com/repos/${match[1]}/${match[2]}/releases?per_page=50`, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OptiShade' } });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? t('GitHub took too long to answer. Try again later.') : t('GitHub couldn’t be reached. Check your connection and try again.'));
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 404) return { configured: true, versions: [] };
  if (!response.ok) throw new Error(t('GitHub answered {status}. Try again later.', { status: response.status }));
  const releases = await response.json();
  const pattern = new RegExp(source.updateAsset);
  const versions = [];
  for (const release of Array.isArray(releases) ? releases : []) {
    if (release.draft || release.prerelease) continue;
    const asset = (release.assets || []).find((item) => pattern.test(item.name));
    const digest = asset && /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
    if (!digest) continue;
    const version = pattern.exec(asset.name)[1];
    if (compareVersions(version, currentVersion) >= 0 || versions.some((item) => item.version === version)) continue;
    versions.push({ version, notes: String(release.body || '').slice(0, 4000), url: asset.browser_download_url, size: asset.size, sha256: digest[1], published: release.published_at || null });
  }
  versions.sort((a, b) => compareVersions(b.version, a.version));
  return { configured: true, versions };
}

// Where Setup's program ends in its file: the end of its last section, as Windows lays it out.
async function endOfProgram(handle) {
  const read = async (at, length) => { const buffer = Buffer.alloc(length); const { bytesRead } = await handle.read(buffer, 0, length, at); return bytesRead === length ? buffer : null; };
  const dos = await read(0, 64);
  if (!dos || dos.toString('latin1', 0, 2) !== 'MZ') return 0;
  const nt = dos.readUInt32LE(0x3c);
  const head = await read(nt, 24);
  if (!head || head.toString('latin1', 0, 4) !== 'PE\0\0') return 0;
  const sections = head.readUInt16LE(6);
  const optional = head.readUInt16LE(20);
  let end = 0;
  for (let i = 0; i < sections; i += 1) {
    const section = await read(nt + 24 + optional + i * 40, 40);
    if (!section) return 0;
    end = Math.max(end, section.readUInt32LE(20) + section.readUInt32LE(16));
  }
  return end;
}

/**
 * Takes the update's files out of a downloaded Setup: after its program, "OPTISHD1", the zip's size and SHA-256, then
 * the zip. Written to zipPath only when every byte matches.
 */
async function zipFromSetup(setupPath, zipPath) {
  await fs.mkdir(path.dirname(zipPath), { recursive: true });
  const handle = await fs.open(setupPath, 'r');
  try {
    const start = await endOfProgram(handle);
    const header = Buffer.alloc(48);
    const { bytesRead } = await handle.read(header, 0, 48, start);
    const total = (await handle.stat()).size;
    if (!start || bytesRead !== 48 || header.toString('latin1', 0, 8) !== 'OPTISHD1') throw new Error(t('This Setup has no update in it. Download it again.'));
    const size = Number(header.readBigUInt64LE(8));
    if (start + 48 + size !== total) throw new Error(t('This Setup is incomplete. Download it again.'));
    const hash = crypto.createHash('sha256');
    const temp = `${zipPath}.part`;
    const out = fsSync.createWriteStream(temp);
    try {
      for await (const chunk of fsSync.createReadStream(null, { fd: handle.fd, autoClose: false, start: start + 48 })) {
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve));
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (hash.digest('hex') !== header.subarray(16, 48).toString('hex')) { await fs.rm(temp, { force: true }); throw new Error(t('This Setup is damaged. Download it again.')); }
    await fs.rename(temp, zipPath);
    return zipPath;
  } finally {
    await handle.close();
  }
}

/** Downloads a release found by checkForAppUpdate, checking size and hash as it goes. Returns the update's zip. */
async function downloadAppUpdate({ latest, dir, fetchImpl = globalThis.fetch, onBytes = null }) {
  if (!/^https:\/\/github\.com\//.test(latest.url)) throw new Error(t("The update's download address isn't on GitHub, so it wasn't downloaded."));
  if (!(latest.size > 0 && latest.size <= MAX_UPDATE_BYTES)) throw new Error(t("The update isn't the size it should be, so it wasn't downloaded."));
  await fs.mkdir(dir, { recursive: true });
  // The release's Setup, its files taken out once it's checked.
  if (!latest.asFile && /\.exe$/i.test(new URL(latest.url).pathname)) {
    const setup = path.join(dir, `OptiShade-Setup-${latest.version}.exe`);
    const zip = path.join(dir, `OptiShade-update-${latest.version}.zip`);
    if ((await hashFile(setup)) !== latest.sha256) await downloadAppUpdate({ latest: { ...latest, url: latest.url, asFile: setup }, dir, fetchImpl, onBytes });
    return zipFromSetup(setup, zip);
  }
  const target = latest.asFile || path.join(dir, `OptiShade-update-${latest.version}.zip`);
  if ((await hashFile(target)) === latest.sha256) return target;
  const temp = `${target}.part`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(latest.url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(t('The download failed (the server answered {status}). Try again.', { status: response.status }));
    const hash = crypto.createHash('sha256');
    const out = fsSync.createWriteStream(temp);
    let received = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > latest.size) throw new Error(t('The download is bigger than it should be. Try again.'));
        hash.update(value);
        if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
        onBytes?.(received, latest.size);
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (received !== latest.size || hash.digest('hex') !== latest.sha256) throw new Error(t("The download doesn't match the published update. Try again."));
    await fs.rename(temp, target);
    return target;
  } finally {
    clearTimeout(timer);
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

// The folder inside an unpacked update that holds its file list (the top, or one folder down).
async function findRoot(dir) {
  if (fsSync.existsSync(path.join(dir, MANIFEST))) return dir;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && fsSync.existsSync(path.join(dir, entry.name, MANIFEST))) return path.join(dir, entry.name);
  }
  throw new Error(t("This isn't an OptiShade update file."));
}

/**
 * Unpacks and checks an update, and writes the helper's plan. Nothing installed changes here.
 * @param {{zipPath: string, workDir: string, installDir: string, currentVersion: string, pid: number, tarPath?: string, allowSameVersion?: boolean}} options
 * @returns {Promise<{version: string, planFile: string, changed: number, removed: number}>}
 */
async function stageAppUpdate({ zipPath, workDir, installDir, currentVersion, pid, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), allowSameVersion = false, allowOlder = false }) {
  const installed = await readInstall(installDir);
  if (!installed || !fsSync.existsSync(path.join(installDir, EXE))) throw new Error(t('OptiShade can only update itself where Setup installed it.'));
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(t("OptiShade couldn't start the update."));

  const stage = path.join(workDir, `staged-${Date.now()}`);
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(stage, { recursive: true });
  try {
    winTar.unpack({ zip: zipPath, into: stage, tarPath });
  } catch {
    throw new Error(t("The update file couldn't be unpacked. Download it again."));
  }
  const root = await findRoot(stage);
  const manifest = await readManifest(root);
  const difference = compareVersions(manifest.version, currentVersion);
  if (difference < 0 && !allowOlder) throw new Error(t('This update is version {version}, which is older than the {current} you have.', { version: manifest.version, current: currentVersion }));
  if (difference === 0 && !allowSameVersion) throw new Error(t('You already have version {version}.', { version: manifest.version }));

  // Every file checked against the update's own list, and compared with what's installed.
  const was = new Map((installed.files || []).map((file) => [file.path.toLowerCase(), file]));
  const lines = [`W ${pid}`];
  let changed = 0;
  for (const file of manifest.files) {
    const parts = safeParts(file.path);
    if (file.path.toLowerCase() === RECEIPT.toLowerCase()) throw new Error(t("This update tries to replace a file it shouldn't, so it wasn't installed."));
    const from = path.join(root, ...parts);
    if ((await hashFile(from)) !== file.sha256) throw new Error(t('{file} is damaged in this update. Download it again.', { file: file.path }));
    const to = path.join(installDir, ...parts);
    if (was.get(file.path.toLowerCase())?.sha256 === file.sha256 && (await hashFile(to)) === file.sha256) continue;
    lines.push(`C ${from}\t${to}`);
    changed += 1;
  }
  // The new receipt goes in with the files (shortcuts are kept as they are).
  const receipt = { version: manifest.version, installedAt: new Date().toISOString(), updatedFrom: installed.version, files: manifest.files.map(({ path: p, size, sha256 }) => ({ path: p, size, sha256 })), shortcuts: installed.shortcuts || [] };
  const receiptFile = path.join(stage, RECEIPT);
  await fs.writeFile(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`);
  lines.push(`C ${receiptFile}\t${path.join(installDir, RECEIPT)}`);

  // Files the new version no longer has, then their folders if empty (deepest first).
  const keep = new Set(manifest.files.map((file) => file.path.toLowerCase()));
  const gone = (installed.files || []).filter((file) => !keep.has(file.path.toLowerCase()));
  for (const file of gone) lines.push(`F ${path.join(installDir, ...safeParts(file.path))}`);
  const folders = new Set();
  for (const file of gone) {
    let dir = path.posix.dirname(file.path.replace(/\\/g, '/'));
    while (dir && dir !== '.') { folders.add(dir); dir = path.posix.dirname(dir); }
  }
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) lines.push(`D ${path.join(installDir, ...safeParts(folder))}`);
  lines.push(`S ${path.join(installDir, EXE)}`, '');

  const planFile = path.join(workDir, 'update-plan.txt');
  await fs.writeFile(planFile, lines.join('\r\n'), 'utf8');
  return { version: manifest.version, planFile, changed, removed: gone.length };
}

/**
 * Starts the helper with the plan. OptiShade must quit straight after.
 * restart false: OptiShade is closing for good (the user closed it), so it isn't started again after the swap.
 */
async function applyAppUpdate({ planFile, helperPath, tempDir, restart = true }) {
  const helper = path.join(tempDir, `optishade-1.0-update-${process.pid}.exe`);
  await fs.copyFile(helperPath, helper);
  let plan = planFile;
  if (!restart) {
    plan = planFile.replace(/\.txt$/i, '-on-close.txt');
    const lines = (await fs.readFile(planFile, 'utf8')).split(/\r?\n/).filter((line) => !line.startsWith('S '));
    await fs.writeFile(plan, lines.join('\r\n'), 'utf8');
  }
  const child = spawn(helper, [plan], { detached: true, stdio: 'ignore', windowsHide: true, cwd: tempDir });
  child.unref();
  return { helper };
}

const launcherMessage = require('./message.cjs');

/**
 * Unpacks a downloaded update into a folder of its own (for Setup, which installs from it): returns the folder that holds
 * its file list. Every file is still checked against that list as it is installed.
 */
async function unpackAppUpdate({ zipPath, into, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') }) {
  await fs.rm(into, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(into, { recursive: true });
  try {
    winTar.unpack({ zip: zipPath, into, tarPath });
  } catch {
    throw new Error(t("The update file couldn't be unpacked. Download it again."));
  }
  return findRoot(into);
}

module.exports = { checkForAppUpdate, listEarlierVersions, downloadAppUpdate, zipFromSetup, unpackAppUpdate, stageAppUpdate, applyAppUpdate, compareVersions, UPDATE_SOURCE: SOURCE, launcherMessage };
