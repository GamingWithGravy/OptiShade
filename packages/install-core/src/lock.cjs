'use strict';

const fs = require('node:fs/promises');
const { ensureParentDirectories, resolveWithinRoot } = require('./path-guard.cjs');

async function acquireLock(dataRoot, scopeId) {
  const lockRelative = `locks/${scopeId}.lock`;
  const lockPath = resolveWithinRoot(dataRoot, lockRelative).absolutePath;
  await ensureParentDirectories(dataRoot, lockRelative);
  let handle;
  try { handle = await fs.open(lockPath, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another installation operation or an unfinished operation holds this scope lock.');
    throw error;
  }
  await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
  await handle.sync();
  return async () => {
    await handle.close();
    await fs.unlink(lockPath).catch(() => {});
  };
}

module.exports = { acquireLock };
