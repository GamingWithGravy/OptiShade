'use strict';

// OptiMFG (the frame generation runtime) is the author's official release,
// used unmodified. It isn't shipped in OptiShade's package: when a game gets
// OptiMFG, it is downloaded from the official release on the user's PC,
// checked against the pins in components/framegen-runtime/component.json and
// kept in OptiShade's data folder. A copy beside the other runtimes (a build
// from source) is used first when it matches a pin.
//
// Releases are tried in order. The next one is used only when a release can't
// be downloaded or is blocked straight after it's written (antivirus). Any pinned
// release that is already here and works stays in use: moving a working one up can
// set off antivirus for nothing. (Windows Security removed 1.7.1 as a trojan on many PCs, so it is no longer pinned; the
// author's 1.7.2 fixed that, and 1.7.3 scans clean.)

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const winTar = require('@optishade/win-tar');

const manifest = require('../../../components/framegen-runtime/component.json');
const { t } = require('@optishade/i18n');
const FILE = 'OptiMFG.asi';
const RELATIVE = ['framegen-runtime', '64', FILE];
const TIMEOUT_MS = 60_000;
const SETTLE_MS = 1500;
// A release antivirus removed isn't fetched again for a month, so it doesn't raise an alert every day.
const SKIP_MS = 30 * 24 * 60 * 60 * 1000;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function releaseFor(hash, releases = manifest.releases) {
  return releases.find((release) => release.dll.sha256 === hash) || null;
}

async function readRelease(file, releases) {
  try {
    const bytes = await fs.readFile(file);
    return releaseFor(sha256(bytes), releases);
  } catch {
    return null;
  }
}

async function download(url, fetchImpl) {
  if (!url.startsWith('https://github.com/dashdogy/MFG-Unlocker/releases/download/')) throw new Error(t('unexpected download address'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(t('the server answered {status}', { status: response.status }));
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

// Windows' own tar reads zip files.
function defaultExtract(zipFile, toDir) {
  try {
    winTar.unpack({ zip: zipFile, into: toDir });
  } catch (error) {
    throw new Error(t("the release couldn't be unpacked ({reason})", { reason: error.message }));
  }
}

async function findFile(dir, name) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(full, name);
      if (found) return found;
    } else if (entry.name.toLowerCase() === name.toLowerCase()) {
      return full;
    }
  }
  return null;
}

/**
 * Makes OptiMFG available and returns where it is and which release it is.
 * @param {{runtimesDir: string, fetchedRuntimesDir: string, fetchImpl?: Function, extract?: Function, settleMs?: number, releases?: object[]}} options
 * @returns {Promise<{path: string, version: string, fellBack: boolean, notes: string[]}>}
 */
async function ensureFramegenRuntime({ runtimesDir, fetchedRuntimesDir, fetchImpl = globalThis.fetch, extract = defaultExtract, settleMs = SETTLE_MS, releases = manifest.releases, now = Date.now }) {
  const bundled = path.join(runtimesDir, ...RELATIVE);
  const bundledRelease = await readRelease(bundled, releases);
  if (bundledRelease) return { path: bundled, version: bundledRelease.version, fellBack: false, notes: [] };

  const target = path.join(fetchedRuntimesDir, ...RELATIVE);
  const existing = await readRelease(target, releases);
  if (existing) return { path: target, version: existing.version, fellBack: false, notes: [] };

  // A release fetched before that has since disappeared was most likely removed by
  // antivirus; fetching it again would only see it removed again, so it's skipped.
  const historyFile = path.join(fetchedRuntimesDir, 'framegen-runtime', 'history.json');
  const history = await fs.readFile(historyFile, 'utf8').then(JSON.parse).catch(() => ({ fetched: null, removed: [] }));
  const nowMs = now();
  history.removed = (history.removed || []).filter((item) => item && nowMs - item.at < SKIP_MS);
  const notes = [];
  if (history.fetched && !history.removed.some((item) => item.version === history.fetched)) {
    history.removed.push({ version: history.fetched, at: nowMs });
    notes.push(t('OptiMFG {version} was removed after it was set up earlier, most likely by your antivirus, so OptiShade uses another version.', { version: history.fetched }));
  }
  const saveHistory = async (fetched) => {
    await fs.mkdir(path.dirname(historyFile), { recursive: true });
    await fs.writeFile(historyFile, `${JSON.stringify({ fetched, removed: history.removed }, null, 2)}\n`);
  };

  // One that antivirus blocks now isn't tried again while another one can be used.
  const blocked = [];
  for (const release of releases.filter((item) => !history.removed.some((entry) => entry.version === item.version))) {
    const work = path.join(fetchedRuntimesDir, 'download', release.version);
    try {
      await fs.rm(work, { recursive: true, force: true });
      await fs.mkdir(work, { recursive: true });
      const zip = await download(release.zip.url, fetchImpl);
      if (zip.length !== release.zip.bytes || sha256(zip) !== release.zip.sha256) throw new Error(t("the download doesn't match the official release"));
      const zipFile = path.join(work, release.zip.name);
      await fs.writeFile(zipFile, zip);
      const unpacked = path.join(work, 'files');
      await fs.mkdir(unpacked);
      await extract(zipFile, unpacked);
      const dllFile = await findFile(unpacked, release.dll.name);
      if (!dllFile) throw new Error(t("{file} isn't in the release", { file: release.dll.name }));
      const dll = await fs.readFile(dllFile);
      if (dll.length !== release.dll.bytes || sha256(dll) !== release.dll.sha256) throw new Error(t("{file} doesn't match the official release", { file: release.dll.name }));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, dll);
      // Antivirus that blocks it straight away is caught here, before it goes into a game.
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      if ((await readRelease(target, releases)) !== release) throw Object.assign(new Error(t('it was blocked or removed as soon as it was saved, most likely by antivirus')), { antivirus: true });
      history.removed.push(...blocked);
      await saveHistory(release.version);
      return { path: target, version: release.version, fellBack: release !== releases[0], notes };
    } catch (error) {
      notes.push(t('OptiMFG {version}: {reason}.', { version: release.version, reason: error.name === 'AbortError' ? t('the download took too long') : error.message }));
      await fs.rm(target, { force: true }).catch(() => {});
      if (error.antivirus === true) blocked.push({ version: release.version, at: nowMs });
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }
  await saveHistory(null).catch(() => {});
  throw new Error(t("OptiMFG couldn't be set up. {notes} Check your internet connection. If your antivirus removed it, allow it from quarantine (with Microsoft Defender: Windows Security > Protection history).", { notes: notes.join(' ') }));
}

/** The hash of the OptiMFG a game would get now, without downloading: the one that is here, else the first that can be tried. */
async function expectedFramegen({ runtimesDir, fetchedRuntimesDir, releases = manifest.releases, now = Date.now }) {
  const bundled = await readRelease(path.join(runtimesDir, ...RELATIVE), releases);
  if (bundled) return bundled.dll.sha256;
  const existing = await readRelease(path.join(fetchedRuntimesDir, ...RELATIVE), releases);
  if (existing) return existing.dll.sha256;
  const history = await fs.readFile(path.join(fetchedRuntimesDir, 'framegen-runtime', 'history.json'), 'utf8').then(JSON.parse).catch(() => ({}));
  const skipped = new Set((Array.isArray(history.removed) ? history.removed : []).filter((item) => item && now() - item.at < SKIP_MS).map((item) => item.version));
  return releases.find((item) => !skipped.has(item.version))?.dll.sha256 || null;
}

/** The OptiMFG release a file is, by its hash; null when it isn't a pinned release. */
async function framegenVersionOf(file) {
  return (await readRelease(file))?.version || null;
}

module.exports = { expectedFramegen, ensureFramegenRuntime, framegenVersionOf, FRAMEGEN_RELEASES: manifest.releases };
