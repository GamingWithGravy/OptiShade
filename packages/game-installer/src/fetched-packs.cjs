'use strict';

// Effect packs OptiShade may not ship (no licence to redistribute) are
// fetched from their author's own repository on the user's PC, at the commit
// OptiShade pinned, and every file is checked against the hash recorded when
// the pack was staged. Files go to OptiShade's data folder, never a game folder.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { t } = require('@optishade/i18n');

// No file may be larger than its recorded size (and never more than 64 MB).
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** Raw file address for a GitHub repository at a pinned commit. Only GitHub is accepted. */
function rawUrl(repository, commit, upstreamPath) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(repository);
  if (!match || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(t('This effect pack has no valid source to fetch from.'));
  const safePath = upstreamPath.split('/').map((part) => {
    if (!part || part === '.' || part === '..') throw new Error(t('Unsafe file path in an effect pack list.'));
    return encodeURIComponent(part);
  }).join('/');
  return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${commit}/${safePath}`;
}

async function hashOf(file) {
  try {
    return sha256(await fs.readFile(file));
  } catch {
    return null;
  }
}

async function download(url, fetchImpl, expected = MAX_FILE_BYTES) {
  const limit = Math.min(expected, MAX_FILE_BYTES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(t('the server answered {status}', { status: response.status }));
    const length = Number(response.headers?.get?.('content-length') || 0);
    if (length > limit) throw new Error(t('the file is larger than expected'));
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > limit) throw new Error(t('the file is larger than expected'));
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

/** Packs staged with a `fetchFrom` source: their file lists ship, their files don't. */
async function fetchablePacks(runtimesDir) {
  const packsDir = path.join(runtimesDir, 'effect-packs');
  const packs = [];
  for (const id of (await fs.readdir(packsDir).catch(() => [])).sort()) {
    const list = await fs.readFile(path.join(packsDir, id, 'files.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (list?.fetchFrom) packs.push({ id, list });
  }
  return packs;
}

/**
 * Makes sure every file of every fetch-from-author pack is available, either
 * beside its file list (a build from source) or in `fetchedPacksDir`.
 * @returns {Promise<{downloaded: number, packs: string[]}>}
 */
async function ensureFetchedPacks({ runtimesDir, fetchedPacksDir, fetchImpl = globalThis.fetch, only = null }) {
  let downloaded = 0;
  // Only the packs being installed (all of them when no list is given).
  const packs = (await fetchablePacks(runtimesDir)).filter((pack) => !only || only.includes(pack.id));
  for (const { id, list } of packs) {
    for (const file of list.files) {
      if ((await hashOf(path.join(runtimesDir, 'effect-packs', id, file.path))) === file.sha256) continue;
      const target = path.join(fetchedPacksDir, id, ...file.path.split('/'));
      if ((await hashOf(target)) === file.sha256) continue;
      let bytes;
      try {
        bytes = await download(rawUrl(list.fetchFrom.repository, list.fetchFrom.commit, file.upstream), fetchImpl, file.size || MAX_FILE_BYTES);
      } catch (error) {
        throw new Error(t("Couldn't download {file} for the {pack} effects: {reason}. Check your internet connection and try again.", { file: path.posix.basename(file.path), pack: id, reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
      }
      if (sha256(bytes) !== file.sha256) throw new Error(t("{file} from the {pack} effects doesn't match the version OptiShade checked, so it wasn't used.", { file: path.posix.basename(file.path), pack: id }));
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, bytes);
      await fs.rename(temp, target);
      downloaded += 1;
    }
  }
  return { downloaded, packs: packs.map((pack) => pack.id) };
}

module.exports = { ensureFetchedPacks, rawUrl, download, sha256, hashOf, fetchablePacks };
