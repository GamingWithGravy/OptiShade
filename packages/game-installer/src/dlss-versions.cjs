'use strict';

// Another DLSS version than the one OptiShade pins: any release in NVIDIA's DLSS
// repository. The chosen version's files (upscaling, ray reconstruction, frame
// generation) are downloaded from NVIDIA's repository at that release's commit and each
// is checked against the repository's own record of it (size and git object hash), so
// only NVIDIA's committed bytes are kept. Games use the chosen version from their next
// install or update; files the user added themselves still come first.

const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const manifest = require('../../../components/nvidia-runtime/component.json');
const { hashFile } = require('./nvidia-runtime.cjs');
const { t } = require('@optishade/i18n');
const API = 'https://api.github.com/repos/NVIDIA/DLSS';
const RAW = 'https://raw.githubusercontent.com/NVIDIA/DLSS/';
const NAMES = manifest.dlss.files.map((file) => file.name);
const FOLDER = 'lib/Windows_x86_64/rel';
const TIMEOUT_MS = 15 * 60_000;

const choiceFile = (fetchedRuntimesDir) => path.join(fetchedRuntimesDir, 'nvidia', 'chosen-version.json');
const versionDir = (fetchedRuntimesDir, tag) => path.join(fetchedRuntimesDir, 'nvidia', 'versions', tag);

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OptiShade' } });
  if (!response.ok) throw new Error(t('GitHub answered {status}', { status: response.status }));
  return response.json();
}

let listed = null;
/** NVIDIA's DLSS releases, newest first, marking the pinned one (kept for ten minutes). */
async function listDlssVersions({ fetchImpl = globalThis.fetch } = {}) {
  if (listed && Date.now() - listed.at < 10 * 60_000 && fetchImpl === globalThis.fetch) return listed.versions;
  const releases = await getJson(`${API}/releases?per_page=30`, fetchImpl);
  const versions = releases
    .filter((release) => !release.draft && /^v\d+\.\d+\.\d+$/.test(release.tag_name))
    .map((release) => ({ tag: release.tag_name, version: release.tag_name.slice(1), published: release.published_at, pinned: release.tag_name === manifest.upstream.tag }));
  if (fetchImpl === globalThis.fetch) listed = { at: Date.now(), versions };
  return versions;
}

// Streams a file, checking its size and git object hash (sha1 of "blob <size>\0" + bytes).
async function downloadChecked(url, target, { size, sha }, fetchImpl, onBytes) {
  if (!url.startsWith(RAW)) throw new Error(t("The download address isn't NVIDIA's, so it wasn't used."));
  const temp = `${target}.${process.pid}.part`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(t('The download failed (the server answered {status}). Try again.', { status: response.status }));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const git = crypto.createHash('sha1').update(`blob ${size}\0`);
    const out = fsSync.createWriteStream(temp);
    let received = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > size) throw new Error(t("The download is bigger than NVIDIA's file. Try again."));
        git.update(value);
        if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
        onBytes?.(received);
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (received !== size || git.digest('hex') !== sha) throw new Error(t("The download doesn't match NVIDIA's file. Try again."));
    await fs.rename(temp, target);
  } finally {
    clearTimeout(timer);
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fsSync.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Downloads some of one NVIDIA DLSS release's files (all of them when names is left out) into its own folder, each
 * checked against NVIDIA's repository, and records them there (files.json).
 * @returns {Promise<{tag: string, commit: string, files: Record<string, {path: string, sha256: string}>}>}
 */
async function downloadDlssVersion({ fetchedRuntimesDir, tag, names = NAMES, fetchImpl = globalThis.fetch, onProgress = null }) {
  if (!/^v\d+\.\d+\.\d+$/.test(String(tag))) throw new Error(t("That isn't a DLSS version."));
  const ref = await getJson(`${API}/git/ref/tags/${tag}`, fetchImpl);
  let commit = ref.object.sha;
  if (ref.object.type === 'tag') commit = (await getJson(`${API}/git/tags/${commit}`, fetchImpl)).object.sha;
  const tree = await getJson(`${API}/git/trees/${commit}?recursive=1`, fetchImpl);
  const wanted = names.filter((name) => NAMES.includes(name)).map((name) => ({ name, item: tree.tree.find((entry) => entry.path === `${FOLDER}/${name}` && entry.type === 'blob') }));
  if (wanted.some((entry) => !entry.item)) throw new Error(t("NVIDIA's {version} release doesn't have {files}.", { version: tag, files: wanted.filter((entry) => !entry.item).map((entry) => entry.name).join(', ') }));
  const total = wanted.reduce((sum, entry) => sum + entry.item.size, 0);
  let before = 0;
  const files = {};
  for (const { name, item } of wanted) {
    const target = path.join(versionDir(fetchedRuntimesDir, tag), name);
    const have = await fs.stat(target).catch(() => null);
    const known = have && have.size === item.size ? await gitSha(target, item.size) : null;
    if (known !== item.sha) {
      await downloadChecked(`${RAW}${commit}/${FOLDER}/${name}`, target, { size: item.size, sha: item.sha }, fetchImpl, (got) => onProgress?.(before + got, total));
    }
    before += item.size;
    files[name] = { path: target, sha256: await sha256Of(target) };
  }
  const recordFile = path.join(versionDir(fetchedRuntimesDir, tag), 'files.json');
  const record = await fs.readFile(recordFile, 'utf8').then(JSON.parse).catch(() => ({}));
  for (const [name, info] of Object.entries(files)) record[name] = { sha256: info.sha256 };
  await fs.writeFile(recordFile, `${JSON.stringify(record, null, 2)}\n`);
  return { tag, commit, files };
}

/**
 * Downloads one NVIDIA DLSS release's files and makes it the version games use.
 * @returns {Promise<{tag: string, files: Record<string, {path: string, sha256: string}>}>}
 */
async function useDlssVersion({ fetchedRuntimesDir, tag, fetchImpl = globalThis.fetch, onProgress = null }) {
  const { commit, files } = await downloadDlssVersion({ fetchedRuntimesDir, tag, fetchImpl, onProgress });
  const choice = { tag, version: tag.slice(1), commit, chosenAt: new Date().toISOString(), files: Object.fromEntries(Object.entries(files).map(([name, info]) => [name, { sha256: info.sha256 }])) };
  await fs.writeFile(choiceFile(fetchedRuntimesDir), `${JSON.stringify(choice, null, 2)}\n`);
  return { tag, files };
}

// ---- One game's DLSS versions (the NVIDIA page), per file: upscaling, ray reconstruction, frame generation ----
// Saved by the game's install key in nvidia/game-versions.json; each file kept in its release's folder.
const gameChoicesFile = (fetchedRuntimesDir) => path.join(fetchedRuntimesDir, 'nvidia', 'game-versions.json');

async function readGameChoices(fetchedRuntimesDir) {
  return fs.readFile(gameChoicesFile(fetchedRuntimesDir), 'utf8').then(JSON.parse).then((data) => (data && typeof data === 'object' ? data : {})).catch(() => ({}));
}

/** The versions picked for one game: file name -> release tag (nothing for a file left as OptiShade's). */
async function readGameDlss(fetchedRuntimesDir, gameKey) {
  const picks = (await readGameChoices(fetchedRuntimesDir))[gameKey] || {};
  return Object.fromEntries(Object.entries(picks).filter(([name, tag]) => NAMES.includes(name) && /^v\d+\.\d+\.\d+$/.test(String(tag))));
}

/** The game's picked files that are here and unchanged: file name -> path. */
async function gameDlssFiles(fetchedRuntimesDir, gameKey) {
  const out = {};
  for (const [name, tag] of Object.entries(await readGameDlss(fetchedRuntimesDir, gameKey))) {
    const record = await fs.readFile(path.join(versionDir(fetchedRuntimesDir, tag), 'files.json'), 'utf8').then(JSON.parse).catch(() => ({}));
    const file = path.join(versionDir(fetchedRuntimesDir, tag), name);
    const hash = await hashFile(file);
    if (hash && hash === record[name]?.sha256) out[name] = file;
  }
  return out;
}

/**
 * Picks versions for one game: file name -> release tag, or null/'default' for OptiShade's own. The files are
 * downloaded and checked first; the choice is saved only when every one of them is here.
 */
async function setGameDlss({ fetchedRuntimesDir, gameKey, picks, fetchImpl = globalThis.fetch, onProgress = null }) {
  if (!gameKey) throw new Error(t("OptiShade isn't installed in this game yet."));
  const wanted = {};
  for (const [name, tag] of Object.entries(picks || {})) {
    if (!NAMES.includes(name)) throw new Error(t("{file} isn't a DLSS file OptiShade uses.", { file: name }));
    if (tag && tag !== 'default' && tag !== manifest.upstream.tag) wanted[name] = String(tag);
  }
  const byTag = {};
  for (const [name, tag] of Object.entries(wanted)) (byTag[tag] ||= []).push(name);
  for (const [tag, names] of Object.entries(byTag)) await downloadDlssVersion({ fetchedRuntimesDir, tag, names, fetchImpl, onProgress });
  const all = await readGameChoices(fetchedRuntimesDir);
  if (Object.keys(wanted).length) all[gameKey] = wanted;
  else delete all[gameKey];
  await fs.mkdir(path.dirname(gameChoicesFile(fetchedRuntimesDir)), { recursive: true });
  await fs.writeFile(gameChoicesFile(fetchedRuntimesDir), `${JSON.stringify(all, null, 2)}\n`);
  return { picks: wanted };
}

async function gitSha(file, size) {
  const git = crypto.createHash('sha1').update(`blob ${size}\0`);
  for await (const chunk of fsSync.createReadStream(file)) git.update(chunk);
  return git.digest('hex');
}

/** The chosen version's files still here and unchanged, or null (OptiShade's pinned version). */
async function readChosenDlssVersion(fetchedRuntimesDir) {
  const choice = await fs.readFile(choiceFile(fetchedRuntimesDir), 'utf8').then(JSON.parse).catch(() => null);
  if (!choice?.tag) return null;
  const files = {};
  for (const name of NAMES) {
    const file = path.join(versionDir(fetchedRuntimesDir, choice.tag), name);
    const hash = await hashFile(file); // cached by size and date
    if (!hash || hash !== choice.files?.[name]?.sha256) return null;
    files[name] = file;
  }
  return { tag: choice.tag, version: choice.version, files };
}

/** Back to the version OptiShade pins. */
async function resetDlssVersion(fetchedRuntimesDir) {
  const choice = await fs.readFile(choiceFile(fetchedRuntimesDir), 'utf8').then(JSON.parse).catch(() => null);
  await fs.rm(choiceFile(fetchedRuntimesDir), { force: true });
  const used = new Set(Object.values(await readGameChoices(fetchedRuntimesDir)).flatMap((picks) => Object.values(picks || {})));
  if (choice?.tag && !used.has(choice.tag)) await fs.rm(versionDir(fetchedRuntimesDir, choice.tag), { recursive: true, force: true });
}

module.exports = { listDlssVersions, useDlssVersion, downloadDlssVersion, readChosenDlssVersion, resetDlssVersion, readGameDlss, gameDlssFiles, setGameDlss, DLSS_NAMES: NAMES, PINNED_DLSS_TAG: manifest.upstream.tag };
