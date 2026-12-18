'use strict';

// File changes that wait out a brief lock. Antivirus and search indexing open a
// file for a moment just after it is written or before it is replaced; without
// waiting, an install or update fails for no lasting reason.

const fs = require('node:fs/promises');

const BRIEF = new Set(['EBUSY', 'EPERM', 'EACCES']);
// Up to about 10 s in all: a virus scan of freshly unpacked files (thousands of effect files) can hold one that long.
const WAITS_MS = [100, 250, 500, 1000, 2000, 3000, 3500];

async function steady(action) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (!BRIEF.has(error.code) || attempt >= WAITS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, WAITS_MS[attempt]));
    }
  }
}

// A read-only file (copied from a disc, or marked by a mod manager) can't be deleted or replaced on Windows.
async function clearReadOnly(file) {
  const stat = await fs.lstat(file).catch(() => null);
  if (stat?.isFile() && (stat.mode & 0o200) === 0) await fs.chmod(file, stat.mode | 0o200).catch(() => {});
}

module.exports = {
  steady,
  remove: async (file, options = {}) => {
    await clearReadOnly(file);
    return steady(() => fs.rm(file, options));
  },
  rename: (from, to) => steady(() => fs.rename(from, to)),
  copy: async (from, to) => {
    await clearReadOnly(to);
    return steady(() => fs.copyFile(from, to));
  },
  /** True when the file can be changed now; throws the reason when it can't. */
  checkWritable: async (file) => {
    await clearReadOnly(file);
    const handle = await steady(() => fs.open(file, 'r+'));
    await handle.close();
    return true;
  },
};
