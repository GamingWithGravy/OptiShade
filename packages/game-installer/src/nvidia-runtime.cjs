'use strict';

// NVIDIA's own DLSS and Streamline files, from NVIDIA's official GitHub repositories,
// unmodified. Not shipped in OptiShade's package: when a Fusion Engine install needs
// them they are downloaded on the user's PC, checked against the hashes pinned in
// components/nvidia-runtime/component.json, and kept in OptiShade's data folder so
// every game uses the same copy.
//
//   <fetchedRuntimesDir>/nvidia/<DLSS tag>/nvngx_dlss.dll ...
//   <fetchedRuntimesDir>/nvidia/<DLSS tag>/streamline/sl.interposer.dll ...
//
// DLSS files come straight from the DLSS repository at the pinned commit. Streamline's
// signed files are only published inside its SDK zip, so the zip is downloaded once,
// checked against NVIDIA's published hash, the five files taken out with Windows' own
// tar, and the zip deleted.

const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const winTar = require('@optishade/win-tar');
const { rawUrl } = require('./fetched-packs.cjs');

const manifest = require('../../../components/nvidia-runtime/component.json');
const { t } = require('@optishade/i18n');
const TIMEOUT_MS = 15 * 60_000;
// Only NVIDIA's repositories and GitHub's own download hosts.
const ALLOWED_START = ['https://raw.githubusercontent.com/NVIDIA/DLSS/', 'https://github.com/NVIDIA-RTX/Streamline/releases/download/'];
const ALLOWED_FINAL_HOSTS = new Set(['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'api.nuget.org']);

const hashCache = new Map(); // path -> {size, mtimeMs, hash}

async function hashFile(file) {
  try {
    const stat = await fs.stat(file);
    const known = hashCache.get(file);
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.hash;
    const result = await hashFresh(file);
    if (result) hashCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, hash: result });
    return result;
  } catch {
    return null;
  }
}

async function hashFresh(file) {
  try {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fsSync.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

// Streams one download to `target`, refusing anything larger than expected or not matching.
async function downloadTo(url, target, { bytes, sha256 }, fetchImpl, onBytes, allowed = ALLOWED_START) {
  if (!allowed.some((start) => url.startsWith(start))) throw new Error(t('unexpected download address'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const temp = `${target}.${process.pid}.part`;
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(t('the server answered {status}', { status: response.status }));
    if (response.url && !ALLOWED_FINAL_HOSTS.has(new URL(response.url).host)) throw new Error(t('the download was sent somewhere unexpected'));
    const length = Number(response.headers?.get?.('content-length') || 0);
    if (length && length !== bytes) throw new Error(t("the file isn't the size that was published"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const hash = crypto.createHash('sha256');
    const out = fsSync.createWriteStream(temp);
    let received = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > bytes) throw new Error(t('the file is larger than the one published'));
        hash.update(value);
        if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
        onBytes?.(received, bytes);
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (received !== bytes || hash.digest('hex') !== sha256) throw new Error(t("the download doesn't match the official file"));
    await fs.rename(temp, target);
  } finally {
    clearTimeout(timer);
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

function folderFor(fetchedRuntimesDir) {
  return path.join(fetchedRuntimesDir, 'nvidia', manifest.upstream.tag);
}

const dlssFiles = () => manifest.dlss.files;
const streamlineFiles = () => manifest.streamlineFiles.files;
const version = () => ({ dlss: manifest.upstream.tag.replace(/^v/, ''), streamline: manifest.streamline.tag.replace(/^v/, '') });

/** What is already here and checked, without downloading. */
async function readNvidiaRuntime(fetchedRuntimesDir) {
  const dir = folderFor(fetchedRuntimesDir);
  const dlss = [];
  for (const file of dlssFiles()) if ((await hashFile(path.join(dir, file.name))) === file.sha256) dlss.push(file.name);
  const streamline = [];
  for (const file of streamlineFiles()) if ((await hashFile(path.join(dir, 'streamline', file.name))) === file.sha256) streamline.push(file.name);
  return { dir, ...version(), dlssReady: dlss.length === dlssFiles().length, streamlineReady: streamline.length === streamlineFiles().length };
}

/**
 * Makes NVIDIA's files available, downloading only what's missing.
 * @param {{fetchedRuntimesDir: string, fetchImpl?: Function, onStep?: Function, tarPath?: string}} options
 *   onStep(id, state, detail): progress for the install checklist ('nvidia-dlss', 'nvidia-streamline')
 * @returns {Promise<{dir: string, dlss: string, streamline: string, files: {name: string, path: string, kind: 'dlss'|'streamline'}[]}>}
 */
async function ensureNvidiaRuntime({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, onStep = null, streamline = true, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') }) {
  const dir = folderFor(fetchedRuntimesDir);
  const state = await readNvidiaRuntime(fetchedRuntimesDir);
  const mb = (value) => `${Math.round(value / (1024 * 1024))} MB`;

  if (!state.dlssReady) {
    const total = dlssFiles().reduce((sum, file) => sum + file.bytes, 0);
    let before = 0;
    for (const file of dlssFiles()) {
      const target = path.join(dir, file.name);
      if ((await hashFile(target)) !== file.sha256) {
        try {
          await downloadTo(rawUrl(manifest.upstream.repository, manifest.upstream.commit, file.upstream), target, file, fetchImpl,
            (got) => onStep?.('nvidia-dlss', 'running', t('{done} of {total}', { done: mb(before + got), total: mb(total) })));
        } catch (error) {
          throw new Error(t("Couldn't download {file} from NVIDIA: {reason}. Check your internet connection and try again.", { file: file.name, reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
        }
      }
      before += file.bytes;
    }
  }
  onStep?.('nvidia-dlss', 'done', t("DLSS {version}, NVIDIA's official files, checked", { version: state.dlss }));

  // Streamline only where it's used (frame generation on RTX 40 and 50, with no streamline folder of the game's own).
  if (streamline && !state.streamlineReady) {
    const archive = manifest.streamlineFiles.archive;
    const zip = path.join(dir, 'streamline-sdk.zip');
    try {
      await downloadTo(archive.url, zip, archive, fetchImpl, (got) => onStep?.('nvidia-streamline', 'running', t('{done} of {total} (NVIDIA only publishes these inside the full SDK)', { done: mb(got), total: mb(archive.bytes) })));
    } catch (error) {
      throw new Error(t("Couldn't download Streamline from NVIDIA: {reason}. Check your internet connection and try again.", { reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
    }
    const work = path.join(dir, 'streamline-unpack');
    try {
      await fs.rm(work, { recursive: true, force: true });
      await fs.mkdir(work, { recursive: true });
      try {
        winTar.unpack({ zip, into: work, entries: streamlineFiles().map((file) => file.entry), tarPath });
      } catch {
        throw new Error(t("Streamline's files couldn't be taken out of NVIDIA's download."));
      }
      for (const file of streamlineFiles()) {
        const from = path.join(work, ...file.entry.split('/'));
        if ((await hashFile(from)) !== file.sha256) throw new Error(t("{file} in NVIDIA's download doesn't match the checked file.", { file: file.name }));
        await fs.mkdir(path.join(dir, 'streamline'), { recursive: true });
        await fs.rename(from, path.join(dir, 'streamline', file.name));
      }
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      await fs.rm(zip, { force: true }).catch(() => {});
    }
  }
  if (streamline) onStep?.('nvidia-streamline', 'done', t("Streamline {version}, NVIDIA's official files, checked", { version: state.streamline }));

  return {
    dir,
    ...version(),
    files: [
      ...dlssFiles().map((file) => ({ name: file.name, path: path.join(dir, file.name), kind: 'dlss' })),
      ...streamlineFiles().map((file) => ({ name: file.name, path: path.join(dir, 'streamline', file.name), kind: 'streamline' })),
    ],
  };
}

/** NVIDIA's pinned DLSS file of this name: where it is kept, its size and hash. */
function pinnedDlssFile(fetchedRuntimesDir, name) {
  const file = dlssFiles().find((item) => item.name.toLowerCase() === String(name).toLowerCase());
  return file ? { path: path.join(folderFor(fetchedRuntimesDir), file.name), bytes: file.bytes, sha256: file.sha256 } : null;
}

module.exports = { pinnedDlssFile, downloadTo, hashFile, ensureNvidiaRuntime, readNvidiaRuntime, nvidiaFolder: folderFor, NVIDIA_VERSION: version(), NVIDIA_ATTRIBUTION: manifest.attribution, NVIDIA_DLSS_FOLDER: manifest.install.dlssFolder, NVIDIA_STREAMLINE_FOLDER: manifest.install.streamlineFolder };
