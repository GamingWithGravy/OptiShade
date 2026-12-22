'use strict';

// Installs and removes the OptiShade app itself (not OptiShade in games).
//
// The package folder carries install-manifest.json: every file with its size
// and SHA-256. Setup copies exactly those files, checks each one, and writes
// app-install.json in the install folder. Removal deletes only the files that
// list names, then the folders that are left empty. Nothing else is touched.
//
// Shortcuts and the Apps & features entry are passed in (`desktop`), so the
// Electron and registry parts stay out of this package and tests can fake them.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MANIFEST = 'install-manifest.json';
const RECEIPT = 'app-install.json';
const { steadyFs: steady } = require('@optishade/game-installer');
const PRODUCT = require('./product.cjs');
const { t } = require('@optishade/i18n');
const EXE = 'OptiShade.exe';

async function sha256(file) {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

async function exists(file) {
  return fs.access(file).then(() => true, () => false);
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

function inside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeRelative(relative) {
  const parts = relative.split('/');
  // Install lists use "/" only; a backslash or drive colon could step outside the folder.
  if (!relative || path.isAbsolute(relative) || /[\\:]/.test(relative) || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(t('Unsafe path in the install list: {file}', { file: relative }));
  }
  return parts;
}

/** Per-user install folder: no administrator rights needed. */
function defaultInstallDir(localAppData = process.env.LOCALAPPDATA) {
  return path.join(localAppData, 'Programs', PRODUCT.folderName);
}

async function readManifest(sourceDir) {
  const manifest = await readJson(path.join(sourceDir, MANIFEST)).catch(() => null);
  if (!manifest?.version || !Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error(t('This copy of OptiShade is incomplete: its file list is missing. Download it again.'));
  }
  return manifest;
}

/** The current install in `targetDir`, or null. */
async function readInstall(targetDir) {
  return readJson(path.join(targetDir, RECEIPT)).catch(() => null);
}

/**
 * Checks a folder chosen for installing. Returns an error message, or null when it's fine.
 * @param {string} targetDir
 * @param {{sourceDir: string, systemRoot?: string, programFiles?: string[]}} context
 */
async function checkInstallDir(targetDir, { sourceDir, systemRoot = process.env.SystemRoot || 'C:\\Windows', programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean) }) {
  if (!targetDir || !path.isAbsolute(targetDir)) return t('Choose a full folder path.');
  const target = path.resolve(targetDir);
  if (path.parse(target).root === target) return t('Choose a folder, not the top of a drive.');
  if (inside(target, path.resolve(sourceDir)) || inside(path.resolve(sourceDir), target)) return t('Choose a folder outside the one Setup is running from.');
  if (inside(target, systemRoot)) return t("Windows' own folder can't be used.");
  if (programFiles.some((dir) => inside(target, dir))) return t('Program Files needs administrator rights. Use the suggested folder instead.');
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) return null;
  if (!stat.isDirectory() || stat.isSymbolicLink()) return t("That path isn't a normal folder.");
  if (await readInstall(target)) return null; // an earlier OptiShade: setup updates it
  const entries = await fs.readdir(target);
  if (!entries.length) return null;
  // What an earlier OptiShade 1.0 left without its record (an uninstall that couldn't finish, a test build): empty
  // folders and files at the very paths this version installs, which the install replaces. Anything else is someone's.
  if (await onlyOptiShadeLeftovers(target, sourceDir)) return null;
  return t("That folder isn't empty. Choose an empty folder or a new one.");
}

async function onlyOptiShadeLeftovers(target, sourceDir) {
  const manifest = await readManifest(sourceDir).catch(() => null);
  if (!manifest) return false;
  const known = new Set(manifest.files.map((file) => file.path.replace(/\\/g, '/').toLowerCase()));
  known.add(MANIFEST.toLowerCase());
  let seen = 0;
  const visit = async (dir, prefix) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if ((seen += 1) > 50_000) return false;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) return false;
      if (entry.isDirectory()) { if (!(await visit(path.join(dir, entry.name), relative))) return false; continue; }
      const plain = relative.toLowerCase().replace(new RegExp(`(${NEW_SUFFIX}|${OLD_SUFFIX})$`.replace(/\./g, '\\.')), '');
      if (!known.has(plain) && !/^(update-plan|uninstall)[\w.-]*\.(txt|log)$/i.test(relative)) return false;
    }
    return true;
  };
  return visit(target, '').catch(() => false);
}

const MB = 1024 * 1024;

// Free bytes on the drive holding a folder (or its nearest existing parent); null when it can't be read.
async function freeSpace(folder) {
  let probe = path.resolve(folder);
  while (!(await exists(probe))) {
    const parent = path.dirname(probe);
    if (parent === probe) return null;
    probe = parent;
  }
  try {
    const stats = await fs.statfs(probe);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function notEnoughSpace(folder, needed, free) {
  const drive = path.parse(path.resolve(folder)).root.replace(/[\\/]+$/, '');
  const values = { drive, needed: Math.ceil(needed / MB), free: free === null ? 0 : Math.floor(free / MB) };
  return free === null
    ? t("There isn't enough free space on {drive} for OptiShade: it needs about {needed} MB. Free up some space, or choose a folder on another drive, then try again.", values)
    : t("There isn't enough free space on {drive} for OptiShade: it needs about {needed} MB. It has {free} MB free. Free up some space, or choose a folder on another drive, then try again.", values);
}

const NEW_SUFFIX = '.optishade-setup.tmp';
const OLD_SUFFIX = '.optishade-old';

// A program in this install that is open now, or null.
async function openProgram(targetDir, files) {
  for (const file of files) {
    if (!/[.]exe$/i.test(file.path)) continue;
    const target = path.join(targetDir, ...safeRelative(file.path));
    if (!(await exists(target))) continue;
    try {
      await steady.checkWritable(target);
    } catch (error) {
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) return path.basename(target);
    }
  }
  return null;
}

/**
 * Copies and checks every file, then records the install. Every new file is ready and checked
 * beside its place before any old one is replaced, and all are replaced or none: an update
 * that fails keeps the version that was there.
 * @param {{sourceDir: string, targetDir: string, shortcuts: {startMenu: boolean, desktop: boolean}, desktop: object, onProgress?: Function, now?: Date}} request
 */
// Files OptiShade runs without: when an antivirus blocks or removes one, the install goes on without it (and says so),
// rather than failing whole. The launcher's Driver settings page says the helper is missing until it's allowed.
const OPTIONAL = new Set(['resources/tools/optishade nvidia settings.exe']);

async function installApp({ sourceDir, targetDir, shortcuts, desktop, onProgress = () => {}, now = new Date() }) {
  const problem = await checkInstallDir(targetDir, { sourceDir });
  if (problem) throw new Error(problem);
  const manifest = await readManifest(sourceDir);
  const previous = await readInstall(targetDir);
  // When Setup makes the folder, everything in it is Setup's, so a failed first install can remove it whole.
  const madeFolder = !(await exists(targetDir));
  const created = [];
  const madeLinks = [];
  let madeEntry = false;
  const total = manifest.files.length;

  // Enough free space for every file, checked before anything is copied.
  const space = await freeSpace(targetDir);
  const needed = manifest.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0) + 64 * MB;
  if (space !== null && space < needed) throw new Error(notEnoughSpace(targetDir, needed, space));

  const open = await openProgram(targetDir, previous?.files || []);
  if (open) throw new Error(t('{file} is open. Close OptiShade, then try again.', { file: open }));

  const staged = [];   // {temp, to}
  const swapped = [];  // {to, old}
  const skipped = [];  // optional files an antivirus kept out
  try {
    await fs.mkdir(targetDir, { recursive: true });
    // 1. Every new file, checked, beside its place.
    let done = 0;
    for (const file of manifest.files) {
      const parts = safeRelative(file.path);
      const from = path.join(sourceDir, ...parts);
      const to = path.join(targetDir, ...parts);
      const temp = `${to}${NEW_SUFFIX}`;
      done += 1;
      if (done % 25 === 0 || done === total) onProgress({ done, total, file: file.path });
      // The same file is already there (an update changes only some).
      if ((await fs.stat(to).catch(() => null))?.size === file.size && (await sha256(to).catch(() => null)) === file.sha256) continue;
      await fs.mkdir(path.dirname(to), { recursive: true });
      staged.push({ temp, to });
      const optional = OPTIONAL.has(file.path.toLowerCase());
      try {
        await steady.copy(from, temp);
      } catch (error) {
        if (optional && ['ENOENT', 'EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
          staged.pop();
          await steady.remove(temp, { force: true }).catch(() => {});
          skipped.push(file.path);
          continue;
        }
        if (error.code === 'ENOSPC') throw new Error(notEnoughSpace(targetDir, needed, await freeSpace(targetDir)));
        if (error.code === 'ENOENT') throw new Error(t('{file} is missing from this copy of OptiShade. If your antivirus removed it, check your antivirus quarantine (Windows Security > Protection history with Microsoft Defender), then download OptiShade again.', { file: file.path }));
        if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw new Error(t('Windows blocked {file} ({code}). Your antivirus may have locked or removed it: check your antivirus quarantine (Windows Security > Protection history with Microsoft Defender).', { file: file.path, code: error.code }));
        throw new Error(t("{file} couldn't be copied ({code}). Check the drive is working and try again.", { file: file.path, code: error.code || error.message }));
      }
      const copied = await sha256(temp).catch(() => null);
      if (copied === null && optional) {
        staged.pop();
        skipped.push(file.path);
        continue;
      }
      if (copied === null) throw new Error(t('{file} disappeared while it was being installed, so your antivirus removed it. Open your antivirus quarantine (Windows Security > Protection history with Microsoft Defender), allow it, then run Setup again.', { file: file.path }));
      if (copied !== file.sha256) throw new Error(t('{file} is damaged in this copy of OptiShade. Download it again.', { file: file.path }));
    }

    // 2. All of them into place, keeping the old ones until every one is in.
    for (const { temp, to } of staged) {
      const entry = { to, old: null };
      try {
        if (await exists(to)) {
          await steady.remove(`${to}${OLD_SUFFIX}`, { force: true });
          await steady.rename(to, `${to}${OLD_SUFFIX}`);
          entry.old = `${to}${OLD_SUFFIX}`;
        } else {
          created.push(to);
        }
        swapped.push(entry);
        await steady.rename(temp, to);
      } catch (error) {
        throw new Error(t('Windows blocked {file} ({code}). Close OptiShade and try again; if it keeps happening, your antivirus may be holding it.', { file: path.basename(to), code: error.code || error.message }));
      }
    }
    // Antivirus can remove a program moments after it's written: it has to still be there.
    for (const { to } of swapped) {
      if (await exists(to)) continue;
      const relative = path.relative(targetDir, to).split(path.sep).join('/');
      if (OPTIONAL.has(relative.toLowerCase())) { skipped.push(relative); continue; }
      throw new Error(t('{file} disappeared right after it was installed, so your antivirus removed it. Open your antivirus quarantine (Windows Security > Protection history with Microsoft Defender), allow it, then run Setup again.', { file: path.basename(to) }));
    }

    // Files from an earlier version that this one no longer has.
    const keep = new Set(manifest.files.map((file) => file.path.toLowerCase()));
    for (const old of previous?.files || []) {
      if (keep.has(old.path.toLowerCase())) continue;
      await steady.remove(path.join(targetDir, ...safeRelative(old.path)), { force: true }).catch(() => {});
    }
    await removeEmptyFolders(targetDir, previous?.files || []);

    const exe = path.join(targetDir, EXE);
    const links = [];
    // The uninstaller has its own Start menu entry, whatever else is chosen.
    for (const place of ['startMenu', 'desktop', 'uninstall']) {
      if (place !== 'uninstall' && !shortcuts[place]) continue;
      const link = await desktop.createShortcut(place, exe);
      links.push(link);
      if (!(previous?.shortcuts || []).includes(link)) madeLinks.push(link);
    }
    // Shortcuts from an earlier install that the user turned off this time.
    for (const old of previous?.shortcuts || []) if (!links.includes(old)) await desktop.removeShortcut(old);

    const size = manifest.files.reduce((sum, file) => sum + file.size, 0);
    await desktop.setUninstallEntry({ version: manifest.version, installDir: targetDir, exe, sizeKb: Math.ceil(size / 1024) });
    madeEntry = !previous;

    // Only what is there: a file kept out is put in by the next install or update that gets through.
    const out = new Set(skipped.map((item) => item.toLowerCase()));
    const receipt = { version: manifest.version, installedAt: now.toISOString(), files: manifest.files.filter((file) => !out.has(file.path.toLowerCase())).map(({ path: p, size: s, sha256: h }) => ({ path: p, size: s, sha256: h })), shortcuts: links, refreshed: manifest.version };
    await fs.writeFile(path.join(targetDir, `${RECEIPT}${NEW_SUFFIX}`), `${JSON.stringify(receipt, null, 2)}\n`);
    await steady.rename(path.join(targetDir, `${RECEIPT}${NEW_SUFFIX}`), path.join(targetDir, RECEIPT));
    for (const { old } of swapped) if (old) await steady.remove(old, { force: true }).catch(() => {});
    return { version: manifest.version, files: total, shortcuts: links, updated: Boolean(previous), skipped };
  } catch (error) {
    // A first install that fails leaves nothing behind; an update goes back to what was there.
    for (const { temp } of staged) await steady.remove(temp, { force: true }).catch(() => {});
    for (const { to, old } of [...swapped].reverse()) {
      if (!old) { if (previous) await steady.remove(to, { force: true }).catch(() => {}); continue; }
      await steady.remove(to, { force: true }).catch(() => {});
      await steady.rename(old, to).catch(() => {});
    }
    if (!previous) {
      for (const link of madeLinks) await desktop.removeShortcut(link).catch(() => {});
      if (madeEntry) await desktop.removeUninstallEntry().catch(() => {});
      if (madeFolder) {
        // Retries: antivirus scanning can hold a folder open for a moment.
        await fs.rm(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      } else {
        for (const file of created) await fs.rm(file, { force: true }).catch(() => {});
        await removeEmptyFolders(targetDir, manifest.files);
      }
    }
    throw error;
  }
}

async function removeEmptyFolders(root, files) {
  const dirs = new Set();
  for (const file of files) {
    let dir = path.posix.dirname(file.path);
    while (dir && dir !== '.') { dirs.add(dir); dir = path.posix.dirname(dir); }
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    await fs.rmdir(path.join(root, ...dir.split('/'))).catch(() => {});
  }
}

/**
 * Removes the app's shortcuts and Apps & features entry, and returns the files
 * to delete once OptiShade has closed (it can't delete its own running files).
 */
async function uninstallApp({ targetDir, desktop }) {
  const install = await readInstall(targetDir);
  if (!install) throw new Error(t("OptiShade isn't installed in this folder."));
  for (const link of install.shortcuts || []) await desktop.removeShortcut(link).catch(() => {});
  await desktop.removeUninstallEntry();
  return { files: [...install.files.map((file) => file.path), RECEIPT], folders: [...new Set(install.files.flatMap((file) => {
    const out = [];
    let dir = path.posix.dirname(file.path);
    while (dir && dir !== '.') { out.push(dir); dir = path.posix.dirname(dir); }
    return out;
  }))].sort((a, b) => b.length - a.length) };
}

/**
 * The plan for "OptiShade Cleanup.exe", which finishes removal once OptiShade has
 * closed (a program can't delete its own running files). One step per line:
 *   W <pid>  wait for the uninstaller to exit
 *   F <path> delete a file
 *   D <path> remove a folder if empty (deepest first)
 *   T <path> remove a whole folder: only OptiShade 1.0's own data folder
 */
function removalPlan({ targetDir, files, folders, dataDir = null, pid }) {
  // Only this version's own data folder is ever removed whole, never the public release's.
  if (dataDir && path.basename(path.resolve(dataDir)).toLowerCase() !== PRODUCT.folderName.toLowerCase()) {
    throw new Error(t("Refusing to remove {folder}: it isn't {product}'s data folder.", { folder: dataDir, product: PRODUCT.displayName }));
  }
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('The removal plan needs the uninstaller\'s process id.');
  const clean = (value) => {
    if (/[\r\n]/.test(value)) throw new Error('Unsafe path in the removal plan.');
    return value;
  };
  return [
    `W ${pid}`,
    ...files.map((file) => `F ${clean(path.join(targetDir, ...safeRelative(file)))}`),
    ...folders.map((folder) => `D ${clean(path.join(targetDir, ...safeRelative(folder)))}`),
    `D ${clean(path.resolve(targetDir))}`,
    ...(dataDir ? [`T ${clean(path.resolve(dataDir))}`] : []),
    '',
  ].join('\r\n');
}

/**
 * Copies the clean-up helper to `tempDir` (it can't run from the folder it removes),
 * writes its plan and starts it. It has no window and exits when done.
 */
async function scheduleRemoval({ targetDir, files, folders, dataDir, tempDir, helperPath }) {
  const stem = path.join(tempDir, `optishade-1.0-cleanup-${process.pid}`);
  const helper = `${stem}.exe`;
  const plan = `${stem}.txt`;
  await fs.copyFile(helperPath, helper);
  await fs.writeFile(plan, removalPlan({ targetDir, files, folders, dataDir, pid: process.pid }), 'utf8');
  const child = spawn(helper, [plan], { detached: true, stdio: 'ignore', windowsHide: true, cwd: tempDir });
  child.unref();
  return { helper, plan };
}

/**
 * After an in-app update: the Apps & features entry shows the new version, and an install from
 * before the uninstaller had its own Start menu entry gets one. Changes nothing when both are right.
 */
async function refreshInstall({ targetDir, desktop }) {
  const install = await readInstall(targetDir);
  if (!install || install.refreshed === install.version) return false;
  const exe = path.join(targetDir, EXE);
  const size = (install.files || []).reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  await desktop.setUninstallEntry({ version: install.version, installDir: targetDir, exe, sizeKb: Math.ceil(size / 1024) });
  const shortcuts = [...(install.shortcuts || [])];
  if (!shortcuts.some((link) => path.basename(link).toLowerCase() === PRODUCT.uninstallShortcutName.toLowerCase())) shortcuts.push(await desktop.createShortcut('uninstall', exe));
  const temp = path.join(targetDir, `${RECEIPT}${NEW_SUFFIX}`);
  await fs.writeFile(temp, `${JSON.stringify({ ...install, shortcuts, refreshed: install.version }, null, 2)}\n`);
  await steady.rename(temp, path.join(targetDir, RECEIPT));
  return true;
}

const { createDesktop } = require('./desktop.cjs');
const { KEY: UNINSTALL_KEY } = require('./uninstall-entry.cjs');

const { samePage } = require('./same-page.cjs');

module.exports = { samePage, freeSpace, PRODUCT, UNINSTALL_KEY, createDesktop, defaultInstallDir, readManifest, readInstall, checkInstallDir, installApp, refreshInstall, uninstallApp, removalPlan, scheduleRemoval, MANIFEST, RECEIPT };
