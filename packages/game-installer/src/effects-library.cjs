'use strict';

// The effects library: one folder on this PC with every effect pack's shaders and
// textures, shared by all games. Packs are downloaded once (or copied from the
// package for OptiShade's own), each file checked against its recorded hash, and
// every game's effects runtime reads the library through its search paths.
//
//   <library>/Shaders/...   <library>/Textures/...   <library>/library.json
//
// library.json lists which pack each file belongs to, so a pack can be removed
// again without touching anything else, and the effect files the user took out one by one ("removed"), which
// installs don't bring back; adding that pack again on purpose does. Effect files the user adds go in
// Shaders/Added and Textures/Added and are never removed by OptiShade.

const fs = require('node:fs/promises');
const path = require('node:path');
const { download, rawUrl, sha256, hashOf, fetchablePacks } = require('./fetched-packs.cjs');
const { t } = require('@optishade/i18n');

const MANIFEST = 'library.json';
const ADDED = 'Added';

async function readLibrary(libraryDir) {
  const manifest = await fs.readFile(path.join(libraryDir, MANIFEST), 'utf8').then(JSON.parse).catch(() => null);
  return { packs: manifest?.packs && typeof manifest.packs === 'object' ? manifest.packs : {}, removed: Array.isArray(manifest?.removed) ? manifest.removed.map(String) : [] };
}

async function writeLibrary(libraryDir, library) {
  await fs.mkdir(libraryDir, { recursive: true });
  const file = path.join(libraryDir, MANIFEST);
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, `${JSON.stringify(library, null, 2)}\n`);
  await fs.rename(temp, file);
}

/** Every staged pack's file list (fetched and OptiShade's own). */
async function stagedPacks(runtimesDir) {
  const packsDir = path.join(runtimesDir, 'effect-packs');
  const packs = [];
  for (const id of (await fs.readdir(packsDir).catch(() => [])).sort()) {
    const list = await fs.readFile(path.join(packsDir, id, 'files.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (list?.files) packs.push({ id, list });
  }
  return packs;
}

function libraryPath(libraryDir, relative) {
  const parts = relative.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error(t('Unsafe file path in an effect pack list.'));
  return path.join(libraryDir, ...parts);
}

/**
 * Makes sure the chosen packs are in the library, downloading only what is missing.
 * @param {{runtimesDir: string, libraryDir: string, only?: string[], fetchImpl?: Function, onFile?: Function, restore?: boolean}} options
 *   restore: the user asked for the pack, so effect files they removed from it come back too.
 * @returns {Promise<{downloaded: number, copied: number, packs: string[]}>}
 */
async function ensureLibrary({ runtimesDir, libraryDir, only = null, fetchImpl = globalThis.fetch, onFile = null, restore = false }) {
  const library = await readLibrary(libraryDir);
  const removed = new Set(library.removed.map((item) => item.toLowerCase()));
  const packs = (await stagedPacks(runtimesDir)).filter((pack) => !only || only.includes(pack.id));
  // A path may belong to one pack only.
  const owner = new Map();
  for (const [id, entry] of Object.entries(library.packs)) for (const file of entry.files || []) owner.set(file.path.toLowerCase(), id);
  let downloaded = 0;
  let copied = 0;
  for (const { id, list } of packs) {
    for (const file of list.files) {
      const taken = owner.get(file.path.toLowerCase());
      if (taken && taken !== id) throw new Error(t('The {first} and {second} effects both contain {file}.', { first: taken, second: id, file: file.path }));
      if (file.path.split('/')[1] === ADDED) throw new Error(t("The {pack} effects use OptiShade's Added folder.", { pack: id }));
    }
    for (const file of list.files) {
      if (restore) removed.delete(file.path.toLowerCase());
      else if (removed.has(file.path.toLowerCase())) continue;
      const target = libraryPath(libraryDir, file.path);
      if ((await hashOf(target)) === file.sha256) continue;
      let bytes = null;
      // OptiShade's own packs, and packs built from source, are in the package.
      const staged = path.join(runtimesDir, 'effect-packs', id, ...file.path.split('/'));
      if ((await hashOf(staged)) === file.sha256) {
        bytes = await fs.readFile(staged);
        copied += 1;
      } else if (list.fetchFrom) {
        try {
          bytes = await download(rawUrl(list.fetchFrom.repository, list.fetchFrom.commit, file.upstream), fetchImpl, file.size);
        } catch (error) {
          throw new Error(t("Couldn't download {file} for the {pack} effects: {reason}. Check your internet connection and try again.", { file: path.posix.basename(file.path), pack: id, reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
        }
        if (sha256(bytes) !== file.sha256) throw new Error(t("{file} from the {pack} effects doesn't match the version OptiShade checked, so it wasn't used.", { file: path.posix.basename(file.path), pack: id }));
        downloaded += 1;
      } else {
        throw new Error(t('The {pack} effects are missing from this OptiShade package. Reinstall OptiShade.', { pack: id }));
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, bytes);
      await fs.rename(temp, target);
      onFile?.({ pack: id, file: file.path });
    }
    // Files an older version of this pack had and this one doesn't: removed when unchanged.
    const current = new Set(list.files.map((file) => file.path.toLowerCase()));
    for (const old of library.packs[id]?.files || []) {
      if (!current.has(old.path.toLowerCase())) await removeOwned(libraryDir, old);
    }
    library.packs[id] = {
      commit: list.commit || null,
      updatedAt: new Date().toISOString(),
      files: list.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
    };
    library.removed = [...removed];
    await writeLibrary(libraryDir, library);
  }
  return { downloaded, copied, packs: packs.map((pack) => pack.id) };
}

/** The chosen packs with files missing from the library (sizes only: nothing is read or downloaded). */
async function missingPacks({ runtimesDir, libraryDir, only = null }) {
  return (await missingPackSizes({ runtimesDir, libraryDir, only })).map((item) => item.id);
}

/** The same, with how much of each has to be downloaded. */
async function missingPackSizes({ runtimesDir, libraryDir, only = null }) {
  const missing = [];
  const removed = new Set((await readLibrary(libraryDir)).removed.map((item) => item.toLowerCase()));
  for (const { id, list } of (await stagedPacks(runtimesDir)).filter((pack) => !only || only.includes(pack.id))) {
    let bytes = 0;
    let files = 0;
    for (const file of list.files) {
      if (removed.has(file.path.toLowerCase())) continue;
      const stat = await fs.stat(libraryPath(libraryDir, file.path)).catch(() => null);
      if (stat && !(Number.isFinite(file.size) && stat.size !== file.size)) continue;
      files += 1;
      if (list.fetchFrom) bytes += Number(file.size) || 0;
    }
    if (files) missing.push({ id, files, bytes });
  }
  return missing;
}

// Removes one library file OptiShade put there, only while it is unchanged.
async function removeOwned(libraryDir, file) {
  const target = libraryPath(libraryDir, file.path);
  if ((await hashOf(target)) !== file.sha256) return false;
  await fs.rm(target, { force: true });
  // Empty folders left behind, up to the library's Shaders / Textures folder.
  let dir = path.dirname(target);
  while (path.relative(libraryDir, dir).split(path.sep).length > 1) {
    const left = await fs.readdir(dir).catch(() => ['?']);
    if (left.length) break;
    await fs.rmdir(dir).catch(() => {});
    dir = path.dirname(dir);
  }
  return true;
}

/**
 * Takes one effect file (.fx) of a pack out of the library, because the user doesn't want it. It stays out: installs
 * skip it, until the pack is added again on purpose. Headers and textures stay (other effects use them).
 */
async function removeLibraryFile(libraryDir, packId, fileName) {
  const library = await readLibrary(libraryDir);
  const entry = library.packs[packId];
  const file = (entry?.files || []).find((item) => /\.fx$/i.test(item.path) && path.posix.basename(item.path).toLowerCase() === String(fileName).toLowerCase());
  if (!file) throw new Error(t('Effect not found.'));
  await fs.rm(libraryPath(libraryDir, file.path), { force: true });
  library.removed = [...new Set([...library.removed.map((item) => item.toLowerCase()), file.path.toLowerCase()])];
  await writeLibrary(libraryDir, library);
  return { removed: path.posix.basename(file.path) };
}

/** Takes one pack out of the library. Files the user changed are left. */
async function removeFromLibrary(libraryDir, id) {
  const library = await readLibrary(libraryDir);
  const entry = library.packs[id];
  if (!entry) return { removed: 0, kept: 0 };
  let removed = 0;
  let kept = 0;
  for (const file of entry.files || []) {
    if (await removeOwned(libraryDir, file)) removed += 1;
    else kept += 1;
  }
  delete library.packs[id];
  await writeLibrary(libraryDir, library);
  return { removed, kept };
}

/** The packs in the library and whether each file is still there unchanged. */
async function libraryStatus(libraryDir) {
  const library = await readLibrary(libraryDir);
  const packs = {};
  for (const [id, entry] of Object.entries(library.packs)) {
    let present = 0;
    for (const file of entry.files || []) if ((await hashOf(libraryPath(libraryDir, file.path))) === file.sha256) present += 1;
    packs[id] = { files: (entry.files || []).length, present, complete: present === (entry.files || []).length, updatedAt: entry.updatedAt || null };
  }
  return { dir: libraryDir, packs };
}

/** The search paths a game's effects runtime uses to read the library. */
function librarySearchPaths(libraryDir) {
  return {
    shaders: `${path.join(libraryDir, 'Shaders')}\\**`,
    textures: `${path.join(libraryDir, 'Textures')}\\**`,
  };
}

module.exports = { writeLibrary, libraryPath, stagedPacks, ensureLibrary, missingPacks, missingPackSizes, removeFromLibrary, removeLibraryFile, libraryStatus, readLibrary, librarySearchPaths, ADDED_FOLDER: ADDED, fetchablePacks };
