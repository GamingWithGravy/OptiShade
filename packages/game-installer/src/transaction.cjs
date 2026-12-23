'use strict';

// Install, repair and uninstall OptiShade in one game folder.
//
// Safety rules:
//  - Never overwrite or delete a file OptiShade doesn't own. A file that is there without a
//    receipt: the same bytes are kept; one in OptiShade's own folder (or OptiShade's own loader)
//    is left from an earlier install, so it is copied to OptiShade's backups and replaced; the
//    user's own copy of an optional file is kept and used. Anything else stops the install.
//  - Every write is staged beside its target, hash-checked, then committed by
//    rename. A journal records each step so a crash mid-install is rolled back
//    the next time the launcher starts.
//  - Uninstall removes runtime files and looks only if they still match what
//    OptiShade wrote; changed files are left in place and reported.
//  - A look (kind 'look') is written once and never overwritten, so the user's
//    edits survive updates. One left from an earlier install is the user's: it is kept,
//    and not recorded as OptiShade's, so a later uninstall leaves it too.
//  - Settings the runtimes own, kept by an earlier uninstall, are picked up again.
//  - Receipts, journals and backups live in OptiShade's data folder, never in
//    the game folder.
//  - A brief lock (antivirus, a closing game) is waited out; a damaged record is set
//    aside instead of stopping every later install.
//  - Another mod's loader the user agreed to set aside is moved to OptiShade's data
//    folder and put back when OptiShade is removed.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { applyIniSettings } = require('./ini-settings.cjs');
const steady = require('./steady-fs.cjs');
const leftovers = require('./run-leftovers.cjs');
const { isOptiShadeFile } = require('@optishade/pe-inspect');

// Optional files the user may have put there themselves: theirs is kept and used.
const KEEP_THEIRS = new Set(['nvidia-streamline']);
// The neural rendering model the user chose for this card replaces one found there (another card's doesn't run), and
// NVIDIA's newer frame generation file replaces a game's older one beside the EXE on RTX 20 and 30 (OptiMFG). What was
// there is kept, and put back when OptiShade is removed; the user isn't asked.
const REPLACE_AND_RESTORE = new Set(['dlss5-file', 'game-dlssg']);
const { allowGameWrites } = require('./folder-access.cjs');
const { t } = require('@optishade/i18n');
// Without these OptiShade can't start in the game: one that vanishes right after it was written undoes the install.
const CORE_ROLES = new Set(['loader', 'menu', 'effects-runtime', 'menu-addon']);
const EXTRA_DIRECTORIES = ['OptiShade/Looks', 'OptiShade/Shaders', 'OptiShade/Textures'];

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function hashFile(filePath) {
  return sha256(await fs.readFile(filePath));
}

async function exists(filePath) {
  try {
    await fs.lstat(filePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function resolveInside(root, relativePath) {
  const normal = path.normalize(relativePath);
  if (path.isAbsolute(normal) || normal.startsWith('..')) throw new Error(`Unsafe path in file set: ${relativePath}`);
  const full = path.join(root, normal);
  const back = path.relative(root, full);
  if (back.startsWith('..') || path.isAbsolute(back)) throw new Error(`Path escapes the game folder: ${relativePath}`);
  return full;
}

// action: 'install', 'repair' or 'removal' (each its own whole sentence, for translation).
function friendlyError(error, action) {
  const name = error.path ? path.basename(String(error.path)).replace(/\.__optishade-.*$/, '') : '';
  if (['EPERM', 'EACCES'].includes(error.code)) {
    const values = { file: name };
    if (action === 'repair') {
      return name
        ? t('Windows blocked the repair in the game folder ({file}). Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.', values)
        : t('Windows blocked the repair in the game folder. Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.');
    }
    if (action === 'removal') {
      return name
        ? t('Windows blocked removal in the game folder ({file}). Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.', values)
        : t('Windows blocked removal in the game folder. Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.');
    }
    return name
      ? t('Windows blocked the install in the game folder ({file}). Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.', values)
      : t('Windows blocked the install in the game folder. Close the game and its launcher. If the game is in Program Files, restart OptiShade as administrator. If not, check your antivirus.');
  }
  if (error.code === 'EBUSY') {
    return name
      ? t('{file} is in use. Close the game, give it a moment to shut down, and try again.', { file: name })
      : t('A game file is in use. Close the game, give it a moment to shut down, and try again.');
  }
  if (error.code === 'ENOSPC') return t('The drive the game is on is full. Free up some space and try again.');
  if (error.code === 'EROFS') return t('The drive the game is on is read-only, so nothing can be written to it.');
  return error.message;
}

function createInstaller({ dataDir, allowWrites = allowGameWrites, settleMs = 1500 }) {
  if (!dataDir) throw new Error('createInstaller needs a dataDir for receipts and backups.');
  const installsDir = path.join(dataDir, 'installs');
  const journalsDir = path.join(installsDir, 'journals');
  const backupsDir = path.join(installsDir, 'backups');
  // Files found without a receipt and replaced: kept here for good.
  const originalsDir = path.join(installsDir, 'originals');

  const receiptPath = (gameKey) => path.join(installsDir, `${gameKey}.json`);
  const journalPath = (txId) => path.join(journalsDir, `${txId}.json`);

  async function writeJson(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    // Written through to the disk before it replaces the old one, so a power cut can't leave an empty record.
    const handle = await fs.open(temp, 'w');
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await steady.rename(temp, file);
  }

  // A record that can't be read is set aside, not deleted: the game then counts as not installed, and
  // installing again adopts OptiShade's own files there.
  async function readRecord(file) {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object') return value;
    } catch { /* damaged */ }
    await steady.rename(file, `${file}.damaged-${Date.now()}`).catch(() => {});
    return null;
  }

  /** Every game OptiShade is installed in, from its receipts. */
  async function listInstalled() {
    const names = await fs.readdir(installsDir).catch(() => []);
    const receipts = [];
    for (const name of names.filter((item) => item.endsWith('.json')).sort()) {
      const receipt = await readReceipt(name.slice(0, -'.json'.length)).catch(() => null);
      if (receipt?.gameKey) receipts.push(receipt);
    }
    return receipts;
  }

  async function readReceipt(gameKey) {
    const receipt = await readRecord(receiptPath(gameKey));
    return receipt && Array.isArray(receipt.files) && receipt.exeDir ? { createdDirectories: [], ...receipt } : null;
  }

  /**
   * What install would do, without changing anything.
   * @returns {Promise<{ok: boolean, actions: Array, conflicts: string[]}>}
   */
  async function preview({ gameKey, exeDir, files, setAside = [], restoreLooks = false }) {
    const receipt = await readReceipt(gameKey);
    const owned = new Map((receipt?.files || []).map((file) => [file.path.toLowerCase(), file]));
    const actions = [];
    const conflicts = [];
    for (const file of files) {
      const target = resolveInside(exeDir, file.path);
      const present = await exists(target);
      const ownedFile = owned.get(file.path.toLowerCase());
      // A part whose download isn't available now: what the game has of it stays as it is.
      if (file.carried) { if (present) actions.push({ path: file.path, kind: file.kind, action: 'keep' }); continue; }
      const moved = setAside.some((name) => name.toLowerCase() === file.path.toLowerCase());
      if (moved && present && !ownedFile) { actions.push({ path: file.path, kind: file.kind, action: 'create' }); continue; }
      // Another mod put its file over OptiShade's own (its installer uses the same name) and the user agreed to set it
      // aside: it's kept and put back later like any other, then OptiShade's goes in its place.
      if (moved && present && ownedFile) {
        const now = await hashFile(target);
        if (now !== ownedFile.sha256 && now !== file.sha256 && !(await isOptiShadeFile(target))) {
          actions.unshift({ path: file.path, kind: 'set-aside', action: 'set-aside' });
          actions.push({ path: file.path, kind: file.kind, action: 'create' });
          continue;
        }
      }
      // The anti-cheat's launcher, put back by Steam (an update or Verify files) over OptiShade's copy: set aside again,
      // newest first, then OptiShade's copy goes in its place.
      if (file.role === 'offline-launcher' && present && ownedFile) {
        const now = await hashFile(target);
        if (now !== ownedFile.sha256 && now !== file.sha256 && !(await isOptiShadeFile(target))) {
          actions.unshift({ path: file.path, kind: 'set-aside', action: 'set-aside', again: true });
          actions.push({ path: file.path, kind: file.kind, action: 'create' });
          continue;
        }
      }
      // A look the user deleted stays deleted; Repair and adding it again bring it back. restoreLooks: true for all,
      // or the paths of the looks the user is adding now.
      const asked = restoreLooks === true || (Array.isArray(restoreLooks) && restoreLooks.some((item) => item.toLowerCase() === file.path.toLowerCase()));
      if (!present && ownedFile && file.kind === 'look' && !asked) continue;
      if (!present) actions.push({ path: file.path, kind: file.kind, action: 'create' });
      else if (!ownedFile && file.kind === 'look') {
        // A look of the same name that isn't OptiShade's: the very same file is taken as the included look; the user's
        // own copy is kept, unless they are adding the included look now: then it's backed up (put back on removal).
        const same = (await fs.lstat(target)).isFile() && (await hashFile(target)) === file.sha256;
        if (same && /^included-look:/.test(file.role || '')) actions.push({ path: file.path, kind: file.kind, action: 'keep' });
        else if (asked && /^included-look:/.test(file.role || '')) actions.push({ path: file.path, kind: file.kind, action: 'replace', adopted: true, theirs: true });
        else actions.push({ path: file.path, kind: file.kind, action: 'keep', unowned: true });
      }
      else if (!ownedFile && !(file.kind === 'config' && !file.managed)) {
        const ours = /^OptiShade\//i.test(file.path.replace(/\\/g, '/')) || Boolean(file.adopt);
        const regular = (await fs.lstat(target)).isFile();
        const same = regular && (await hashFile(target)) === file.sha256;
        if (!regular) conflicts.push(file.path);
        else if (same) actions.push({ path: file.path, kind: file.kind, action: 'keep', ...(ours ? {} : { unowned: true }) });
        else if (ours || REPLACE_AND_RESTORE.has(file.role)) actions.push({ path: file.path, kind: file.kind, action: 'replace', adopted: true });
        else if (KEEP_THEIRS.has(file.role)) actions.push({ path: file.path, kind: file.kind, action: 'keep', unowned: true });
        else conflicts.push(file.path);
      }
      else if (file.kind === 'config' && !file.managed && file.settings) {
        // The user's file is kept; only the keys OptiShade needs are brought up to date.
        const bytes = await fs.readFile(target);
        const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
        const text = utf16 ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
        const merged = applyIniSettings(text, file.settings);
        if (merged === text) actions.push({ path: file.path, kind: file.kind, action: 'keep' });
        else {
          const content = utf16 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(merged, 'utf16le')]) : Buffer.from(merged, 'utf8');
          actions.push({ path: file.path, kind: file.kind, action: 'replace', content, sha256: crypto.createHash('sha256').update(content).digest('hex') });
        }
      }
      else if ((file.kind === 'config' && !file.managed) || file.kind === 'look') actions.push({ path: file.path, kind: file.kind, action: 'keep' });
      else if ((await hashFile(target)) === file.sha256) actions.push({ path: file.path, kind: file.kind, action: 'keep' });
      else actions.push({ path: file.path, kind: file.kind, action: 'replace' });
    }
    // Files from an earlier OptiShade install that this file set no longer needs.
    // A look the user has edited is left in place and handed over to them.
    for (const ownedFile of owned.values()) {
      if (files.some((file) => file.path.toLowerCase() === ownedFile.path.toLowerCase())) continue;
      const target = resolveInside(exeDir, ownedFile.path);
      if (!(await exists(target))) continue;
      if (ownedFile.kind === 'look' && (await hashFile(target)) !== ownedFile.sha256) {
        actions.push({ path: ownedFile.path, kind: ownedFile.kind, action: 'release' });
      } else {
        actions.push({ path: ownedFile.path, kind: ownedFile.kind, action: 'remove', ...(ownedFile.original ? { restores: true } : {}) });
      }
    }
    // Another mod's files the user agreed to set aside go first, so their names are free.
    for (const name of [...setAside].reverse()) {
      if (owned.has(name.toLowerCase()) || !(await exists(resolveInside(exeDir, name)))) continue;
      actions.unshift({ path: name, kind: 'set-aside', action: 'set-aside' });
    }
    return { ok: conflicts.length === 0, actions, conflicts, installed: Boolean(receipt) };
  }

  async function rollback(journal) {
    const issues = [];
    for (const step of [...journal.steps].reverse()) {
      const target = path.join(journal.exeDir, step.path);
      try {
        if (step.state === 'staged' || step.state === 'committed') await steady.remove(step.stagePath, { force: true });
        if (step.state === 'committed') {
          if (step.action === 'create') await steady.remove(target, { force: true });
          if (['replace', 'remove', 'set-aside'].includes(step.action)) await steady.copy(step.backupPath, target);
        }
      } catch (error) {
        issues.push(`${step.path}: ${error.message}`);
      }
    }
    for (const dir of [...journal.createdDirectories].reverse()) {
      await fs.rmdir(path.join(journal.exeDir, dir)).catch(() => {});
    }
    await fs.rm(path.join(backupsDir, journal.id), { recursive: true, force: true }).catch(() => {});
    if (!issues.length) await fs.rm(journalPath(journal.id), { force: true });
    return issues;
  }

  /**
   * Install or update OptiShade in a game.
   * @param {{gameKey: string, gameName: string, exeDir: string, files: Array, plan: object, choices?: {imageEffects?: boolean, includedLooks?: string[], removedLooks?: string[]}, failAfterStep?: number}} request
   */
  async function install({ gameKey, gameName, exeDir, exeName = null, files, plan, choices = {}, setAside = [], restoreLooks = false, failAfterStep }) {
    const check = await preview({ gameKey, exeDir, files, setAside, restoreLooks });
    if (!check.ok) return { status: 'blocked', error: t("These files belong to something else, so OptiShade won't overwrite them: {files}", { files: check.conflicts.join(', ') }) };

    const txId = `tx-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const journal = { id: txId, gameKey, exeDir, phase: 'started', steps: [], createdDirectories: [] };
    await writeJson(journalPath(txId), journal);
    const byPath = new Map(files.map((file) => [file.path.toLowerCase(), file]));
    const oldReceipt = await readReceipt(gameKey);
    const originals = new Map((oldReceipt?.files || []).filter((file) => file.original).map((file) => [file.path.toLowerCase(), file.original]));
    const asideRecords = [...(oldReceipt?.setAside || [])];
    // The part being written, so a failure can say which one it was.
    let current = null;

    try {
      // Directories first, recording the ones OptiShade creates.
      // Looks, shaders and textures folders only when OptiShade's own effects runtime is installed.
      const directories = new Set(files.some((file) => file.role === 'effects-settings') ? EXTRA_DIRECTORIES : []);
      for (const file of files) {
        let dir = path.posix.dirname(file.path.replace(/\\/g, '/'));
        while (dir && dir !== '.') { directories.add(dir); dir = path.posix.dirname(dir); }
      }
      for (const dir of [...directories].sort((a, b) => a.length - b.length)) {
        const full = resolveInside(exeDir, dir);
        if (!(await exists(full))) {
          await fs.mkdir(full);
          journal.createdDirectories.push(dir);
        }
      }
      await writeJson(journalPath(txId), journal);

      let stepCount = 0;
      for (const action of check.actions.filter((item) => !['keep', 'release'].includes(item.action))) {
        const target = resolveInside(exeDir, action.path);
        current = byPath.get(action.path.toLowerCase())?.role || null;
        const step = { path: action.path, action: action.action, state: 'planned', stagePath: `${target}.__optishade-${txId}.tmp`, backupPath: null };
        journal.steps.push(step);

        if (['replace', 'remove', 'set-aside'].includes(action.action)) {
          step.backupPath = path.join(backupsDir, txId, `${journal.steps.length}.bin`);
          await fs.mkdir(path.dirname(step.backupPath), { recursive: true });
          await steady.copy(target, step.backupPath);
        }
        if (!['remove', 'set-aside'].includes(action.action)) {
          const file = byPath.get(action.path.toLowerCase());
          const content = action.content || file.content;
          if (content) await fs.writeFile(step.stagePath, content, { flag: 'wx' });
          else await steady.copy(file.source, step.stagePath).catch((error) => {
            if (error.code === 'ENOENT') throw new Error(t("{file} is missing from OptiShade's own files. Your antivirus may have removed it. Check its quarantine (with Microsoft Defender: Windows Security > Protection history), allow the file, then try again.", { file: path.posix.basename(action.path) }));
            throw error;
          });
          if ((await hashFile(step.stagePath)) !== (action.sha256 || file.sha256)) throw new Error(t("{file} didn't copy correctly. Try again.", { file: action.path }));
          step.state = 'staged';
          await writeJson(journalPath(txId), journal);
        }

        if (action.action === 'create') {
          if (await exists(target)) throw new Error(t('{file} showed up in the game folder during the install, so OptiShade left it alone.', { file: action.path }));
          await steady.rename(step.stagePath, target);
        } else if (action.action === 'replace') {
          await steady.remove(target);
          // From here the old copy is only in the backup: a failed rename must put it back.
          step.state = 'committed';
          await writeJson(journalPath(txId), journal);
          await steady.rename(step.stagePath, target);
        } else if (action.action === 'set-aside') {
          const stored = path.join(originalsDir, gameKey, 'set-aside', txId, ...action.path.split('/'));
          await fs.mkdir(path.dirname(stored), { recursive: true });
          await fs.copyFile(step.backupPath, stored);
          const hash = await hashFile(stored);
          await steady.remove(target);
          // Set aside again (the anti-cheat's launcher, back after a game update): the newest copy is the one put back.
          for (let at = asideRecords.length - 1; at >= 0; at -= 1) if (asideRecords[at].path.toLowerCase() === action.path.toLowerCase()) asideRecords.splice(at, 1);
          asideRecords.push({ path: action.path, sha256: hash, stored: path.relative(originalsDir, stored) });
        } else {
          await steady.remove(target);
          // What was there before OptiShade's (the user's own neural rendering model) comes back.
          const before = originals.get(action.path.toLowerCase());
          if (before) {
            step.state = 'committed';
            await writeJson(journalPath(txId), journal);
            await fs.copyFile(path.join(originalsDir, before), target).catch(() => {});
            originals.delete(action.path.toLowerCase());
          }
        }
        step.state = 'committed';
        await writeJson(journalPath(txId), journal);
        stepCount += 1;
        if (action.adopted && step.backupPath) {
          const original = path.join(originalsDir, gameKey, txId, ...action.path.replace(/\\/g, '/').split('/'));
          await fs.mkdir(path.dirname(original), { recursive: true });
          await fs.copyFile(step.backupPath, original);
          // The user's own look of the same name comes back too when the included look goes.
          if (REPLACE_AND_RESTORE.has(byPath.get(action.path.toLowerCase())?.role) || action.theirs) originals.set(action.path.toLowerCase(), path.relative(originalsDir, original));
        }
        if (failAfterStep === stepCount) throw new Error('Simulated failure (test).');
      }

      current = null;
      // Antivirus can remove a file moments after it's written. Nothing is called installed until it's still there.
      const gone = await vanished(exeDir, files, check.actions);
      const coreGone = gone.filter((file) => CORE_ROLES.has(file.role));
      if (coreGone.length) throw Object.assign(new Error(t('{files} disappeared right after it was installed, so your antivirus most likely removed it. Check its quarantine (with Microsoft Defender: Windows Security > Protection history), allow the file, then install again.', { files: coreGone.map((file) => path.posix.basename(file.path)).join(', ') })), { antivirus: true });

      const unowned = new Set(check.actions.filter((item) => item.unowned).map((item) => item.path.toLowerCase()));
      const thereBefore = [...new Set([...(files.some((file) => file.keepRecord) ? oldReceipt?.alreadyThere || [] : []), ...unowned])];
      const keptDirs = new Set([...(oldReceipt?.createdDirectories || []), ...journal.createdDirectories]);
      const receipt = {
        schemaVersion: 1,
        gameKey,
        gameName,
        exeDir,
        ...(exeName || oldReceipt?.exeName ? { exeName: exeName || oldReceipt.exeName } : {}),
        installedAt: new Date().toISOString(),
        loader: plan.loader?.file || null,
        mode: plan.mode,
        api: plan.apiName,
        bitness: plan.bitness,
        sharedEffects: Boolean(plan.sharedEffects),
        menuKey: plan.menuKey || null,
        // The user's per-game choices, kept for later updates.
        removedLooks: [...(choices.removedLooks || [])],
        ...(Array.isArray(choices.includedLooks) ? { includedLooks: [...choices.includedLooks] } : {}),
        ...(typeof choices.imageEffects === 'boolean' ? { imageEffects: choices.imageEffects } : {}),
        ...(choices.offlineOnly ? { offlineOnly: true } : {}),
        // Another mod's loader kept in place, with OptiShade loading beside it.
        ...(choices.loadBeside ? { loadBeside: true } : {}),
        // Effect packs this game uses from the shared library.
        ...(Array.isArray(choices.effectPacks) ? { effectPacks: [...choices.effectPacks] } : {}),
        // NVIDIA's DLSS files: on or off for this game.
        ...(typeof choices.nvidia === 'boolean' ? { nvidia: choices.nvidia } : {}),
        ...(typeof choices.neural === 'boolean' ? { neural: choices.neural } : {}),
        ...(typeof choices.neuralOffered === 'boolean' ? { neuralOffered: choices.neuralOffered } : {}),
        // What the user wants in this game, whether or not it could go in this time (a part that needs another one,
        // or a download that failed): it comes back by itself when it can.
        ...(choices.wanted ? { wanted: choices.wanted } : {}),
        ...(asideRecords.length ? { setAside: asideRecords } : {}),
        files: files.filter((file) => !unowned.has(file.path.toLowerCase()) && !(file.carried && !file.keepRecord && !check.actions.some((item) => item.path === file.path))).map(({ path: filePath, kind, role, managed, sha256: hash, size }) => ({ path: filePath, kind, role, managed: Boolean(managed), sha256: hash, size, ...(originals.has(filePath.toLowerCase()) ? { original: originals.get(filePath.toLowerCase()) } : {}) })),
        // Files that were already there with the same contents: used, but not OptiShade's to remove.
        ...(thereBefore.length ? { alreadyThere: thereBefore } : {}),
        // Which part each of those is, so the part shows as in the game (the neural model an earlier install left).
        ...(thereBefore.length ? { alreadyThereRoles: Object.fromEntries(thereBefore.map((item) => [item, files.find((file) => file.path.toLowerCase() === item)?.role || null]).filter(([, role]) => role)) } : {}),
        createdDirectories: [...keptDirs],
        // Every part that has been in this game, so removing OptiShade also clears the settings an earlier one left.
        hadParts: Object.entries(leftovers.partsEver(oldReceipt)).filter(([, had]) => had).map(([part]) => part),
      };
      await writeJson(receiptPath(gameKey), receipt);
      journal.phase = 'done';
      await fs.rm(path.join(backupsDir, txId), { recursive: true, force: true });
      await fs.rm(journalPath(txId), { force: true });
      // A game run without administrator rights has to be able to save its settings, looks and logs.
      await allowWrites(path.join(exeDir, 'OptiShade')).catch(() => null);
      // Parts taken out by this update leave their logs behind otherwise.
      const was = leftovers.partsOf(oldReceipt?.files);
      const now = leftovers.partsOf(receipt.files);
      const dropped = Object.fromEntries(Object.keys(was).map((part) => [part, was[part] && !now[part]]));
      // Their settings stay: the part can be put back. Half-copied files of an earlier install that was cut off go too.
      await leftovers.removeLeftovers({ exeDir, parts: dropped, keepSettings: true }).catch(() => {});
      await leftovers.removeEmptyFolders(exeDir, { partsOnly: true });
      return { status: 'installed', receipt, changed: stepCount, vanished: gone.map((file) => file.path) };
    } catch (error) {
      const failedRole = current;
      const issues = await rollback(journal);
      return {
        ...(failedRole ? { failedRole } : {}),
        status: issues.length ? 'needs-recovery' : 'rolled-back',
        needsAdmin: ['EPERM', 'EACCES'].includes(error.code),
        antivirus: Boolean(error.antivirus),
        error: `${friendlyError(error, 'install')} ${issues.length ? t("Some files couldn't be put back: {files}", { files: issues.join('; ') }) : t('Nothing was changed.')}`,
      };
    }
  }

  /**
   * Puts new versions of some of a game's own files in place (another neural rendering model or DLSS
   * version), leaving everything else as it is. Only files the install record already has are replaced.
   * @param {{gameKey: string, files: Array}} request
   */
  async function swap({ gameKey, files }) {
    const receipt = await readReceipt(gameKey);
    if (!receipt) return { status: 'blocked', error: t("OptiShade isn't installed in this game.") };
    if (!(await exists(receipt.exeDir))) return { status: 'blocked', error: t("The game folder can't be found. It may have been moved or deleted.") };
    const wanted = new Map(files.filter((file) => receipt.files.some((item) => item.path.toLowerCase() === file.path.toLowerCase())).map((file) => [file.path.toLowerCase(), file]));
    if (!wanted.size) return { status: 'unchanged', changed: 0 };
    const set = receipt.files.map((item) => wanted.get(item.path.toLowerCase()) || { ...item, carried: true, keepRecord: true });
    const plan = { loader: { file: receipt.loader }, mode: receipt.mode, apiName: receipt.api, bitness: receipt.bitness, sharedEffects: receipt.sharedEffects, menuKey: receipt.menuKey };
    return install({ gameKey, gameName: receipt.gameName, exeDir: receipt.exeDir, files: set, plan, choices: receipt });
  }

  // Runtime files just written that are no longer there.
  async function vanished(exeDir, files, actions) {
    const written = new Set(actions.filter((item) => ['create', 'replace'].includes(item.action)).map((item) => item.path.toLowerCase()));
    const check = files.filter((file) => file.kind === 'runtime' && written.has(file.path.toLowerCase()));
    if (!check.length) return [];
    await new Promise((resolve) => setTimeout(resolve, settleMs));
    const gone = [];
    for (const file of check) if (!(await exists(resolveInside(exeDir, file.path)))) gone.push(file);
    return gone;
  }

  /** Can files be changed in this folder? 'yes', 'needs-admin', or 'no' with a reason. Nothing is left behind. */
  async function canWrite(exeDir) {
    const probe = path.join(exeDir, `.optishade-${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      await fs.writeFile(probe, '', { flag: 'wx' });
      await steady.remove(probe, { force: true });
      return { answer: 'yes' };
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) return { answer: 'needs-admin', reason: error.code };
      return { answer: 'no', reason: error.code === 'ENOSPC' ? t('The drive is full.') : error.message };
    }
  }

  /** Check every owned file against its receipt. */
  async function verify(gameKey) {
    const receipt = await readReceipt(gameKey);
    if (!receipt) return { installed: false, files: [] };
    const files = [];
    for (const file of receipt.files) {
      const target = resolveInside(receipt.exeDir, file.path);
      if (!(await exists(target))) files.push({ ...file, state: file.kind === 'look' ? 'deleted' : 'missing' });
      else if (file.kind === 'config' || file.kind === 'look') files.push({ ...file, state: 'ok' });
      else files.push({ ...file, state: (await hashFile(target)) === file.sha256 ? 'ok' : 'changed' });
    }
    const healthy = files.every((file) => ['ok', 'deleted'].includes(file.state));
    return { installed: true, healthy, receipt, files };
  }

  /** Put back missing or changed OptiShade files using the current file set. */
  async function repair({ gameKey, gameName, exeName, files, plan, choices }) {
    const receipt = await readReceipt(gameKey);
    if (!receipt) return { status: 'blocked', error: t("OptiShade isn't installed in this game.") };
    // Removing damaged runtime files first lets install treat them as fresh creates.
    const state = await verify(gameKey);
    // Not the anti-cheat's launcher put back over OptiShade's copy: install sets that aside, to be put back on removal.
    for (const file of state.files.filter((item) => item.state === 'changed' && item.kind === 'runtime' && item.role !== 'offline-launcher')) {
      const target = resolveInside(receipt.exeDir, file.path);
      const backup = path.join(backupsDir, 'repaired', gameKey, `${path.basename(file.path)}.${Date.now()}.bin`);
      await fs.mkdir(path.dirname(backup), { recursive: true });
      try {
        await steady.copy(target, backup);
        await steady.remove(target);
      } catch (error) {
        return { status: 'blocked', needsAdmin: ['EPERM', 'EACCES'].includes(error.code), error: friendlyError(error, 'repair') };
      }
    }
    return install({ gameKey, gameName, exeDir: receipt.exeDir, exeName, files, plan, choices, restoreLooks: true });
  }

  /**
   * Remove OptiShade from a game. Looks, presets and changed files are kept.
   * Nothing is removed until every file that has to go can be changed.
   * @param {{gameKey: string, keepSettings?: boolean}} request
   * @returns {Promise<{status: 'uninstalled'|'not-installed'|'unavailable'|'failed'}>}
   */
  async function uninstall({ gameKey, keepSettings = false }) {
    const receipt = await readReceipt(gameKey);
    if (!receipt) return { status: 'not-installed' };
    const { exeDir } = receipt;
    if (!(await exists(exeDir))) {
      // A drive that isn't connected now: the game may come back with OptiShade in it.
      if (!(await exists(path.parse(path.resolve(exeDir)).root))) {
        const drive = path.parse(path.resolve(exeDir)).root;
        const error = receipt.gameName
          ? t("The drive with {game} ({drive}) isn't connected. Connect it and try again.", { game: receipt.gameName, drive })
          : t("The drive with this game ({drive}) isn't connected. Connect it and try again.", { drive });
        return { status: 'unavailable', error, removed: [], kept: [] };
      }
      // The game itself is gone: only the record is left.
      await steady.remove(receiptPath(gameKey), { force: true });
      return { status: 'uninstalled', removed: [], kept: [], gameGone: true };
    }
    const removed = [];
    const kept = [];
    const parts = leftovers.partsOf(receipt.files);
    const had = leftovers.partsEver(receipt);
    try {
      const going = [];
      for (const file of receipt.files) {
        const target = resolveInside(exeDir, file.path);
        if (!(await exists(target))) continue;
        // Settings OptiShade rewrites on every install aren't worth keeping; the others are.
        if (file.kind === 'config' && !file.managed && keepSettings) { kept.push({ path: file.path, reason: t('settings kept') }); continue; }
        if (file.kind !== 'config' && (await hashFile(target)) !== file.sha256) {
          // A loader or runtime that no longer matches: Windows or another tool changed it. One that is still an OptiShade
          // file (another OptiShade release put its own there) goes all the same; anything else is kept.
          if (!(await isOptiShadeFile(target))) {
            kept.push({ path: file.path, reason: t('changed since OptiShade installed it') });
            continue;
          }
        }
        if (file.kind === 'runtime') await steady.checkWritable(target);
        going.push({ file, target });
      }
      // The loader first: once it's gone the game starts without OptiShade, whatever else happens.
      going.sort((a, b) => (b.file.role === 'loader') - (a.file.role === 'loader'));
      for (const { file, target } of going) {
        await steady.remove(target);
        removed.push(file.path);
        // What was there before the neural rendering model, unless that was an OptiShade file itself.
        if (file.original && !(await isOptiShadeFile(path.join(originalsDir, file.original)))) await fs.copyFile(path.join(originalsDir, file.original), target).catch(() => {});
      }
      const logs = await leftovers.removeLeftovers({ exeDir, parts, had, keepSettings });
      removed.push(...logs.removed);
      kept.push(...logs.kept);
      // Other mods' files the user had OptiShade set aside go back; a name that's taken again isn't overwritten.
      // A copy that is an OptiShade file (an older release's loader) is never put back: the game is left clean.
      const restored = [];
      const notPutBack = [];
      for (const item of receipt.setAside || []) {
        const stored = path.join(originalsDir, item.stored);
        if (!(await exists(stored)) || (await hashFile(stored)) !== item.sha256) { kept.push({ path: item.path, reason: t('its copy is missing') }); continue; }
        if (await isOptiShadeFile(stored)) { notPutBack.push({ path: item.path, reason: t('it is an older OptiShade') }); continue; }
        let target = resolveInside(exeDir, item.path);
        if (await exists(target)) {
          // Already back, the very same file (Steam's Verify files): nothing to do.
          if ((await hashFile(target)) === item.sha256) { restored.push(path.basename(target)); continue; }
          // An anti-cheat file of an offline-only install, newer than the one set aside (a game update put it back):
          // the newer one stays.
          if ((receipt.files || []).some((file) => file.role === 'offline-marker')) continue;
          target = `${target}.before-optishade`;
        }
        await steady.copy(stored, target);
        restored.push(path.basename(target));
      }
      // Remove folders OptiShade created, deepest first, only when empty.
      for (const dir of [...receipt.createdDirectories].sort((a, b) => b.length - a.length)) {
        await fs.rmdir(resolveInside(exeDir, dir)).catch(() => {});
      }
      await leftovers.removeEmptyFolders(exeDir);
      await steady.remove(receiptPath(gameKey), { force: true });
      return { status: 'uninstalled', removed, kept, restored, notPutBack };
    } catch (error) {
      return { status: 'failed', needsAdmin: ['EPERM', 'EACCES'].includes(error.code), error: friendlyError(error, 'removal'), removed, kept };
    }
  }

  /** Drops the record of a game that can't be reached any more (its drive is gone for good). Nothing in it is changed. */
  async function forget(gameKey) {
    await steady.remove(receiptPath(gameKey), { force: true });
  }

  /** Roll back any install interrupted by a crash or power loss. */
  async function recoverInterrupted() {
    let names;
    try {
      names = await fs.readdir(journalsDir);
    } catch {
      return [];
    }
    const results = [];
    for (const name of names.filter((item) => item.endsWith('.json'))) {
      const journal = await readRecord(path.join(journalsDir, name)).catch(() => null);
      if (!journal || !Array.isArray(journal.steps) || !journal.exeDir) continue;
      // Its drive isn't connected: left for a start when it is.
      if (!(await exists(journal.exeDir))) continue;
      journal.createdDirectories = journal.createdDirectories || [];
      const issues = await rollback(journal);
      results.push({ id: journal.id, gameKey: journal.gameKey, recovered: issues.length === 0, issues });
    }
    return results;
  }

  return { preview, install, swap, verify, repair, uninstall, forget, canWrite, recoverInterrupted, readReceipt, listInstalled };
}

module.exports = { createInstaller };
