'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeRelativePath } = require('@optishade/fusion-engine');

function comparablePath(value) {
  const normalized = path.resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function assertAbsolutePath(value, label) {
  if (typeof value !== 'string' || value.length === 0 || !path.isAbsolute(value)) throw new TypeError(`${label} must be an absolute local path.`);
  return path.resolve(value);
}

async function inspectExistingSegments(absolutePath, { create = false } = {}) {
  const root = path.parse(absolutePath).root;
  if (!root) throw new TypeError('Path has no volume root.');
  const segments = absolutePath.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) return { missingAt: current };
      await fs.mkdir(current);
      stat = await fs.lstat(current);
    }
    if (stat.isSymbolicLink()) throw new Error(`Reparse points and symbolic links are not allowed in the selected scope: ${current}`);
    if (!stat.isDirectory()) throw new Error(`A parent of the selected path is not a directory: ${current}`);
  }
  return { missingAt: null };
}

async function openRoot(rootPath) {
  const absolutePath = assertAbsolutePath(rootPath, 'Target root');
  const volumeRoot = path.parse(absolutePath).root;
  if (comparablePath(absolutePath) === comparablePath(volumeRoot)) throw new Error('A drive root cannot be selected as a game scope.');
  await inspectExistingSegments(absolutePath);
  const stat = await fs.lstat(absolutePath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('The selected target must be a real directory.');
  const realPath = await fs.realpath(absolutePath);
  if (comparablePath(realPath) !== comparablePath(absolutePath)) throw new Error('The selected target resolves through a link or junction.');
  const scopeId = `scope-${crypto.createHash('sha256').update(comparablePath(realPath)).digest('hex').slice(0, 24)}`;
  return Object.freeze({ rootPath: realPath, scopeId });
}

function resolveWithinRoot(root, relativePath) {
  const safeRelative = normalizeRelativePath(relativePath);
  if (!safeRelative) throw new TypeError('Target path is not a safe normalized relative path.');
  const absolutePath = path.resolve(root.rootPath, ...safeRelative.split('/'));
  if (!isInside(root.rootPath, absolutePath) || comparablePath(absolutePath) === comparablePath(root.rootPath)) throw new Error('Target path escapes the selected scope.');
  return { relativePath: safeRelative, absolutePath };
}

async function inspectTargetFile(root, relativePath) {
  const target = resolveWithinRoot(root, relativePath);
  const rootLength = root.rootPath.length;
  const segments = target.absolutePath.slice(rootLength).split(path.sep).filter(Boolean);
  let current = root.rootPath;
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error.code === 'ENOENT') return { ...target, status: 'absent' };
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`A target path contains a symbolic link or junction: ${target.relativePath}`);
    if (index < segments.length - 1 && !stat.isDirectory()) throw new Error(`A target parent is not a directory: ${target.relativePath}`);
    if (index === segments.length - 1) {
      if (!stat.isFile()) throw new Error(`A declared file path is occupied by a non-file: ${target.relativePath}`);
      if (stat.nlink > 1) throw new Error(`A hard-linked target file requires manual review: ${target.relativePath}`);
      return { ...target, status: 'file', size: stat.size };
    }
  }
  return { ...target, status: 'absent' };
}

async function inspectDirectoryChain(root, relativePath) {
  const { absolutePath } = resolveWithinRoot(root, relativePath);
  const segments = path.relative(root.rootPath, absolutePath).split(path.sep).filter(Boolean);
  let current = root.rootPath;
  for (const segment of segments) {
    current = path.join(current, segment);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Local state path is not a safe directory: ${current}`);
    if (!isInside(root.rootPath, await fs.realpath(current))) throw new Error(`Local state directory escaped its root: ${current}`);
  }
  return true;
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = require('node:fs').createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function ensureParentDirectories(root, relativePath) {
  const { absolutePath } = resolveWithinRoot(root, relativePath);
  const relativeParent = path.relative(root.rootPath, path.dirname(absolutePath));
  if (relativeParent === '') return [];
  const made = [];
  let current = root.rootPath;
  for (const segment of relativeParent.split(path.sep)) {
    current = path.join(current, segment);
    try {
      await fs.mkdir(current);
      made.push(current);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`A target parent changed during installation: ${relativePath}`);
    const real = await fs.realpath(current);
    if (!isInside(root.rootPath, real)) throw new Error(`A target parent escaped the selected scope: ${relativePath}`);
  }
  return made;
}

function assertEPath(value) {
  const absolutePath = assertAbsolutePath(value, 'Local data root');
  if (process.platform === 'win32' && path.parse(absolutePath).root.toLowerCase() !== 'e:\\') throw new Error('OptiShade local state must remain on the E: drive.');
  return absolutePath;
}

async function openDataRoot(dataRoot, { create = false } = {}) {
  const absolutePath = assertEPath(dataRoot);
  if (comparablePath(absolutePath) === comparablePath(path.parse(absolutePath).root)) throw new Error('Local data must be stored below the E: drive root.');
  if (create) {
    const volumeRoot = path.parse(absolutePath).root;
    const segments = absolutePath.slice(volumeRoot.length).split(path.sep).filter(Boolean);
    let current = volumeRoot;
    for (const segment of segments) {
      current = path.join(current, segment);
      try { await fs.mkdir(current); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Local data path contains a link or non-directory: ${current}`);
    }
  } else {
    const result = await inspectExistingSegments(absolutePath);
    if (result.missingAt) return null;
  }
  const stat = await fs.lstat(absolutePath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Local data root must be a real directory.');
  const realPath = await fs.realpath(absolutePath);
  if (comparablePath(realPath) !== comparablePath(absolutePath)) throw new Error('Local data root resolves through a link or junction.');
  return Object.freeze({ rootPath: realPath });
}

module.exports = {
  assertEPath,
  ensureParentDirectories,
  hashFile,
  inspectDirectoryChain,
  inspectTargetFile,
  isInside,
  openDataRoot,
  openRoot,
  resolveWithinRoot,
};
