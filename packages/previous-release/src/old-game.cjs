'use strict';

// An older OptiShade release in one game: what it left there, the exact list of what
// replacing it changes, and the replacement itself.
//
// Rules:
//  - The old release's own install record says which files are its own. Without one,
//    only files it is known to make, next to clear evidence of it, count.
//  - The game's own files it backed up go back (checked against the recorded hash), and
//    other mods it moved aside.
//  - Looks, snapshots and added effects are kept: they move to OptiShade 1.0's folders.
//  - A loader that something else replaced since is left alone.
//  - Files are first moved into one folder inside the game; only when everything
//    worked is that folder removed. Anything going wrong moves them all back.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanLoaderSlots, LOADER_SLOTS, findOlderCopies, isOptiShadeFile } = require('@optishade/pe-inspect');
const { steadyFs: steady } = require('@optishade/game-installer');
const { game: OLD } = require('../data/old-release.json');
const { t } = require('@optishade/i18n');

const OPTISHADE_DIR = 'OptiShade';
const LOOK = new RegExp(`^${OLD.dataDir}/${OLD.looksDir}/.+[.]ini$`, 'i');
const PICTURE = /[.](png|jpe?g|bmp)$/i;
const EFFECT = /[.](fx|fxh|h|hlsl|cube|png|jpe?g|dds|bmp|tga)$/i;
// Settings and notes worth a copy; programs and big downloads of the old release aren't.
const KEEP_COPY = /[.](ini|json|txt|cfg)$/i;
const COPY_LIMIT = 16 * 1024 * 1024;

const slash = (value) => String(value || '').replace(/\\/g, '/');
const pattern = (text) => new RegExp(`^${text.split('*').map((part) => part.replace(/[.]/g, '[.]')).join('.*')}$`, 'i');

async function hashOf(file) {
  try {
    return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  } catch {
    return null;
  }
}

async function kindOf(target) {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) return null;
  if (stat.isSymbolicLink()) return 'link';
  return stat.isDirectory() ? 'folder' : 'file';
}

// A path from the old record: inside its folder, or ignored.
function inside(root, relative) {
  const clean = slash(relative);
  if (!clean || path.isAbsolute(clean) || clean.includes(':') || clean.split('/').some((part) => part === '..' || part === '.' || part === '')) return null;
  return path.join(root, ...clean.split('/'));
}

/** The old release's record for a game, or null. Its JSON may start with a byte-order mark. */
async function readOldRecord(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return null;
    const record = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^﻿/, ''));
    if (!record || typeof record.Game !== 'string' || !path.win32.isAbsolute(record.Game)) return null;
    record.Files = Array.isArray(record.Files) ? record.Files.filter((item) => item && typeof item.Path === 'string') : [];
    return record;
  } catch {
    return null;
  }
}

async function walk(root, relative, out, depth = 0) {
  for (const entry of await fs.readdir(path.join(root, ...relative.split('/')), { withFileTypes: true }).catch(() => [])) {
    const name = `${relative}/${entry.name}`;
    // A linked folder could point anywhere: it is never followed.
    if (entry.isSymbolicLink()) out.links.push(name);
    else if (entry.isDirectory()) { out.folders.push(name); if (depth < 32) await walk(root, name, out, depth + 1); } else if (entry.isFile()) out.files.push(name);
  }
}

/**
 * What replacing the old release in this game changes. Reads only.
 * @param {{gameDir: string, recordFile?: string|null}} options
 * @returns {Promise<{gameDir: string, found: boolean, actions: Array<{path: string, action: 'remove'|'restore'|'look'|'effect'|'snapshot'|'leave', reason?: string}>}>}
 */
async function planOldGame({ gameDir, recordFile = null }) {
  const record = recordFile ? await readOldRecord(recordFile) : null;
  const stateDir = recordFile ? path.dirname(recordFile) : null;
  const actions = new Map(); // lower-case path -> action
  const add = (relative, action, extra = {}) => {
    const key = `${extra.theirs ? 'theirs:' : ''}${slash(relative).toLowerCase()}`;
    if (!actions.has(key)) actions.set(key, { path: slash(relative), action, ...extra });
  };
  const { slots, companions } = await scanLoaderSlots(gameDir);
  const ownerOf = (name) => [...slots, ...companions].find((item) => item.file.toLowerCase() === name.toLowerCase())?.owner || null;
  const slotNames = new Set(LOADER_SLOTS);
  const dataKind = await kindOf(path.join(gameDir, OLD.dataDir));
  const hasData = dataKind === 'folder';
  const marked = slots.filter((slot) => slot.owner === 'optishade');
  const hasNew = (await kindOf(path.join(gameDir, OPTISHADE_DIR, 'OptiShade.ini'))) === 'file';
  const recorded = new Map((record?.Files || []).map((item) => [slash(item.Path).toLowerCase(), item]));
  const active = Boolean(record && String(record.Status) !== 'Restored');
  const loaderHashes = new Set((record?.Files || []).filter((item) => slash(item.SourcePath).toLowerCase() === OLD.loaderSource && item.Hash).map((item) => String(item.Hash).toLowerCase()));

  if (active) {
    for (const item of record.Files) {
      const relative = slash(item.Path);
      const target = inside(gameDir, relative);
      if (!target || LOOK.test(relative)) continue;
      const inData = relative.toLowerCase().startsWith(`${OLD.dataDir.toLowerCase()}/`);
      // Its own folder is dealt with whole, below: what was in there before was an even older OptiShade.
      if (inData) continue;
      const kind = await kindOf(target);
      if (kind === 'link' || kind === 'folder') { add(relative, 'leave', { reason: t('a linked item') }); continue; }
      const was = String(item.PreviousHash || '').toLowerCase();
      const stored = item.Backup && stateDir ? inside(stateDir, item.Backup) : null;
      // A backup that is itself an OptiShade file, of this release or an even older one, isn't the game's own:
      // it is never put back, so the game is left as a clean install would be.
      const usable = stored && was && !loaderHashes.has(was) && (await hashOf(stored)) === was && !(await isOptiShadeFile(stored));
      const now = kind === 'file' ? await hashOf(target) : null;
      if (now && was && now === was) continue; // the game's own file is already back
      if (!now) { if (usable) add(relative, 'restore', { from: stored, sha256: was }); continue; }
      const ours = now === String(item.Hash || '').toLowerCase() || loaderHashes.has(now);
      const name = path.posix.basename(relative);
      const topLevel = !relative.includes('/');
      if (!ours && topLevel && slotNames.has(name.toLowerCase()) && ownerOf(name) !== 'optishade') {
        add(relative, 'leave', { reason: t('something else replaced it') });
        continue;
      }
      add(relative, usable ? 'restore' : 'remove', { ...(usable ? { from: stored, sha256: was } : {}), ...(ours ? {} : { changed: true }) });
    }
    // Other mods the old release moved aside.
    for (const item of Array.isArray(record.MovedGraphicsMods) ? record.MovedGraphicsMods : []) {
      const target = inside(gameDir, item?.Path);
      const stored = inside(stateDir, item?.Backup);
      const hash = String(item?.Hash || '').toLowerCase();
      if (target && stored && hash && (await hashOf(stored)) === hash && !(await isOptiShadeFile(stored))) add(`${slash(item.Path)}`, 'restore', { from: stored, sha256: hash, theirs: true });
    }
    // The same loader under another name (an old route switch left one behind).
    for (const slot of slots) if (loaderHashes.size && loaderHashes.has(await hashOf(path.join(gameDir, slot.file)))) add(slot.file, 'remove');
  }

  // Loaders that say they're OptiShade's and aren't in a record: the old release's, unless 1.0 is here.
  if (!hasNew) for (const slot of marked) add(slot.file, 'remove', { changed: !recorded.has(slot.file.toLowerCase()) });
  const evidence = active || (hasData && (marked.length > 0 || (await kindOf(path.join(gameDir, OLD.dataDir, OLD.identity))) === 'file')) || (!hasNew && marked.length > 0);

  // Exact copies of an older release's files are its own wherever they are, even with 1.0 already in the game.
  const copies = await findOlderCopies(gameDir);
  for (const relative of copies.exact) add(relative, 'remove');
  if (evidence || copies.exact.length) for (const relative of copies.settings) add(relative, 'remove', { changed: true });

  if (evidence && !hasNew) {
    const gone = new Set([...actions.values()].filter((item) => item.action === 'remove').map((item) => item.path.toLowerCase()));
    if (!active) {
      for (const name of OLD.withoutReceipt) if ((await kindOf(path.join(gameDir, name))) === 'file') add(name, 'remove', { changed: true });
      for (const folder of OLD.withoutReceiptFolders) {
        const tree = { files: [], folders: [], links: [] };
        if ((await kindOf(path.join(gameDir, folder))) === 'folder') await walk(gameDir, folder, tree);
        for (const name of tree.files) add(name, 'remove', { changed: true });
      }
    }
    for (const name of OLD.effectsConfig) {
      const text = (await kindOf(path.join(gameDir, name))) === 'file' ? await fs.readFile(path.join(gameDir, name), 'utf8').catch(() => '') : '';
      if (text.includes(OLD.effectsConfigMarker)) add(name, 'remove', { changed: true });
    }
    const names = (await fs.readdir(gameDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile()).map((entry) => entry.name);
    const pluginGone = !names.some((name) => name.toLowerCase() === OLD.frameGenerationPlugin.toLowerCase()) || gone.has(OLD.frameGenerationPlugin.toLowerCase());
    const extra = [...OLD.leftovers, ...(pluginGone && evidence ? OLD.frameGenerationLeftovers : [])].map(pattern);
    for (const name of names) if (extra.some((item) => item.test(name))) add(name, 'remove', { changed: true });
  }

  // Everything in the old release's own folder.
  if (hasData) {
    const tree = { files: [], folders: [], links: [] };
    await walk(gameDir, OLD.dataDir, tree);
    for (const name of tree.links) add(name, 'leave', { reason: t('a linked item') });
    for (const name of tree.files) {
      const rest = name.slice(OLD.dataDir.length + 1);
      const item = recorded.get(name.toLowerCase());
      const unchanged = item?.Hash ? (await hashOf(path.join(gameDir, ...name.split('/')))) === String(item.Hash).toLowerCase() : false;
      if (LOOK.test(name)) add(name, 'look', { to: rest.slice(OLD.looksDir.length + 1) });
      else if (OLD.regenerated.some((prefix) => rest.toLowerCase().startsWith(prefix.toLowerCase())) || /[.](log|dmp|tmp)(\d*)$/i.test(rest)) add(name, 'remove');
      else if (/^(Shaders|Textures)\//i.test(rest) && EFFECT.test(rest)) {
        // Effects the old release came with are in the new library; ones the user added or edited are kept.
        if (unchanged || (item && !item.Hash)) add(name, 'remove');
        else add(name, 'effect', { to: rest });
      } else if (PICTURE.test(rest) && !item) add(name, 'snapshot', { to: path.posix.basename(rest) });
      else add(name, 'remove', { changed: !unchanged });
    }
  }

  const list = [...actions.values()];
  return {
    gameDir,
    found: evidence || hasData || copies.exact.length > 0,
    version: typeof record?.Version === 'string' ? record.Version : null,
    record: record ? { status: record.Status || null } : null,
    gpuPreference: active && typeof record.GpuPreferenceSet === 'string' ? record.GpuPreferenceSet : null,
    actions: list,
    counts: {
      remove: list.filter((item) => item.action === 'remove').length,
      restore: list.filter((item) => item.action === 'restore').length,
      looks: list.filter((item) => item.action === 'look').length,
      effects: list.filter((item) => item.action === 'effect').length,
      snapshots: list.filter((item) => item.action === 'snapshot').length,
      left: list.filter((item) => item.action === 'leave').length,
    },
  };
}

async function freeName(target) {
  if (!(await kindOf(target))) return target;
  const { dir, name, ext } = path.parse(target);
  for (let n = 2; n < 1000; n += 1) {
    const next = path.join(dir, `${name} (${n})${ext}`);
    if (!(await kindOf(next))) return next;
  }
  throw new Error(t('Too many files called {file}.', { file: `${name}${ext}` }));
}

function friendly(error) {
  const name = error.path ? path.basename(String(error.path)) : null;
  if (['EPERM', 'EACCES'].includes(error.code)) {
    return name
      ? t('Windows blocked {file}. Close the game and the old OptiShade. If the game is under Program Files, restart OptiShade as administrator; otherwise check your antivirus.', { file: name })
      : t('Windows blocked a file. Close the game and the old OptiShade. If the game is under Program Files, restart OptiShade as administrator; otherwise check your antivirus.');
  }
  if (error.code === 'EBUSY') {
    return name
      ? t('{file} is in use. Close the game and the old OptiShade (look in the tray by the clock), then try again.', { file: name })
      : t('a file is in use. Close the game and the old OptiShade (look in the tray by the clock), then try again.');
  }
  if (error.code === 'ENOSPC') return t('A drive is full. Free up some space and try again.');
  return error.message;
}

/**
 * Replaces the old release in one game: carries out a plan from planOldGame.
 * @param {{plan: object, recordFile?: string|null, savedDir: string, libraryDir: string, journalDir: string, failAfter?: number}} options
 *   savedDir: where copies of changed settings go; libraryDir: OptiShade's shared effects library
 */
async function replaceOldGame({ plan, recordFile = null, savedDir, libraryDir, journalDir, failAfter = 0 }) {
  const { gameDir } = plan;
  const id = crypto.randomBytes(5).toString('hex');
  const hold = path.join(gameDir, `.optishade-old-${id}`);
  const journalFile = path.join(journalDir, `old-${id}.json`);
  const moved = [];   // {path, held}
  const made = [];    // files written into the game or the library
  const result = { looks: [], effects: 0, snapshots: 0, restored: [], removed: 0, left: plan.actions.filter((item) => item.action === 'leave').map((item) => item.path), saved: 0 };
  await fs.mkdir(journalDir, { recursive: true });
  const journal = async () => {
    const temp = `${journalFile}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ gameDir, hold, moved: moved.map(({ path: p, held }) => ({ path: p, held })), made }));
    await steady.rename(temp, journalFile);
  };
  let steps = 0;
  try {
    await fs.mkdir(hold);
    const going = plan.actions.filter((item) => item.action !== 'leave');
    // 1. Everything of the old release's, into the holding folder. A file in use stops here.
    // The whole list is recorded first, so a crash or power cut at any point can be undone.
    for (const item of going) {
      if (item.theirs || (await kindOf(inside(gameDir, item.path))) !== 'file') continue;
      moved.push({ path: item.path, held: path.join(hold, `${moved.length}.held`), item });
    }
    await journal();
    for (const { path: relative, held } of moved) {
      await steady.rename(inside(gameDir, relative), held);
      steps += 1;
      if (failAfter && steps === failAfter) throw new Error('Simulated failure (test).');
    }
    await journal();

    // 2. The game's own files, and other mods it moved aside, back.
    const loaderNames = new Set(LOADER_SLOTS);
    for (const item of going.filter((entry) => entry.action === 'restore')) {
      let target = inside(gameDir, item.path);
      if (item.theirs && (await kindOf(target))) target = await freeName(`${target}.moved-by-optishade`);
      if (await kindOf(target)) throw new Error(t('{file} appeared while the old OptiShade was being replaced.', { file: path.basename(target) }));
      await fs.mkdir(path.dirname(target), { recursive: true });
      made.push(target);
      await journal();
      await fs.copyFile(item.from, target, fs.constants.COPYFILE_EXCL);
      if ((await hashOf(target)) !== item.sha256) throw new Error(t("The original {file} couldn't be put back.", { file: path.basename(target) }));
      result.restored.push(path.relative(gameDir, target));
    }

    // 3. Looks, snapshots and added effects into OptiShade 1.0's places.
    const optishade = path.join(gameDir, OPTISHADE_DIR);
    for (const { item, held } of moved) {
      let target = null;
      if (item.action === 'look') target = await freeName(path.join(optishade, 'Looks', ...slash(item.to).split('/')));
      if (item.action === 'snapshot') target = await freeName(path.join(optishade, 'Snapshots', item.to));
      if (item.action === 'effect') {
        const [kind, ...rest] = slash(item.to).split('/');
        target = path.join(libraryDir, /^textures$/i.test(kind) ? 'Textures' : 'Shaders', 'Added', 'From older OptiShade', ...rest);
        // The same file from another game's old install is already there.
        if ((await hashOf(target)) === (await hashOf(held))) { result.effects += 1; continue; }
        target = await freeName(target);
      }
      if (!target) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      made.push(target);
      await fs.copyFile(held, target, fs.constants.COPYFILE_EXCL);
      if (item.action === 'look') result.looks.push(path.basename(target));
      if (item.action === 'snapshot') result.snapshots += 1;
      if (item.action === 'effect') result.effects += 1;
    }
    await journal();

    // 4. A copy of every settings file that isn't as the old release installed it.
    for (const { item, held } of moved) {
      const base = path.posix.basename(item.path);
      const unknownLoader = item.changed && !item.path.includes('/') && loaderNames.has(base.toLowerCase());
      if (!item.changed || !(KEEP_COPY.test(base) || unknownLoader)) continue;
      const stat = await fs.stat(held);
      if (stat.size > (unknownLoader ? 128 * 1024 * 1024 : COPY_LIMIT)) continue;
      const copy = path.join(savedDir, ...item.path.split('/'));
      await fs.mkdir(path.dirname(copy), { recursive: true });
      await fs.copyFile(held, copy);
      result.saved += 1;
    }
  } catch (error) {
    const problems = await undo({ gameDir, hold, moved, made });
    if (!problems.length) await fs.rm(journalFile, { force: true }).catch(() => {});
    return { status: 'undone', needsAdmin: ['EPERM', 'EACCES'].includes(error.code), error: `${friendly(error)} ${problems.length ? t('Not everything could be put back: {problems}. OptiShade finishes that the next time it starts.', { problems: problems.join('; ') }) : t('Nothing was changed.')}` };
  }

  // 5. Done: the old files go, then the folders that are left empty.
  result.removed = moved.filter(({ item }) => item.action === 'remove').length;
  if (recordFile) await markRestored(recordFile).catch(() => {});
  await fs.writeFile(journalFile, JSON.stringify({ gameDir, hold, done: true })).catch(() => {});
  await fs.rm(hold, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
  // One of them still running or open: the folder goes the next time OptiShade starts.
  if (!(await kindOf(hold))) await fs.rm(journalFile, { force: true }).catch(() => {});
  const folders = { files: [], folders: [], links: [] };
  if ((await kindOf(path.join(gameDir, OLD.dataDir))) === 'folder') await walk(gameDir, OLD.dataDir, folders);
  const empty = [...folders.folders, OLD.dataDir, ...OLD.emptyFolders, ...new Set(moved.map(({ path: p }) => path.posix.dirname(p)).filter((dir) => dir !== '.'))];
  for (const folder of [...new Set(empty)].sort((a, b) => b.length - a.length)) await fs.rmdir(path.join(gameDir, ...folder.split('/'))).catch(() => {});
  return { status: 'replaced', ...result, dataLeft: (await kindOf(path.join(gameDir, OLD.dataDir))) === 'folder' };
}

// Moves everything back and removes what was made.
async function undo({ gameDir, hold, moved, made }) {
  const problems = [];
  for (const file of [...made].reverse()) await steady.remove(file, { force: true }).catch((error) => problems.push(error.message));
  for (const { path: relative, held } of [...moved].reverse()) {
    if (!(await kindOf(held))) continue;
    const target = inside(gameDir, relative);
    try {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await steady.rename(held, target);
    } catch (error) {
      problems.push(`${relative}: ${error.message}`);
    }
  }
  if (!problems.length) {
    await fs.rm(hold, { recursive: true, force: true }).catch(() => {});
    // Only folders this made and that are empty again.
    for (const folder of ['Looks', 'Snapshots', '']) await fs.rmdir(path.join(gameDir, OPTISHADE_DIR, folder)).catch(() => {});
  }
  return problems;
}

/** Puts back any replacement interrupted by a crash or power cut. */
async function recoverOldGames(journalDir) {
  const results = [];
  for (const name of await fs.readdir(journalDir).catch(() => [])) {
    if (!/^old-[0-9a-f]+[.]json$/.test(name)) continue;
    const file = path.join(journalDir, name);
    try {
      const journal = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!(await kindOf(journal.gameDir))) continue; // its drive isn't connected
      if (journal.done) {
        if (/^[.]optishade-old-[0-9a-f]+$/.test(path.basename(journal.hold))) await fs.rm(journal.hold, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
        await fs.rm(file, { force: true });
        continue;
      }
      const problems = await undo(journal);
      if (!problems.length) await fs.rm(file, { force: true });
      results.push({ gameDir: journal.gameDir, problems });
    } catch { /* a damaged journal is left for the Troubleshooter */ }
  }
  return results;
}

// The old release's record says the game is restored, so the old app never touches these files again.
async function markRestored(recordFile) {
  const record = JSON.parse((await fs.readFile(recordFile, 'utf8')).replace(/^﻿/, ''));
  record.Status = 'Restored';
  const temp = `${recordFile}.optishade.tmp`;
  await fs.writeFile(temp, `﻿${JSON.stringify(record, null, 2)}`);
  await steady.rename(temp, recordFile);
}

module.exports = { planOldGame, replaceOldGame, recoverOldGames, readOldRecord };
