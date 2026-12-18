'use strict';

// Is this file OptiShade's own, from any release? An exact copy of a published release's file (by SHA-256,
// data/old-release-files.json), or a program file that names OptiShade in its version resource (1.0's own
// files and the old releases' loaders do). Every path that puts a file back into a game asks this first: a
// "backup" or "set-aside" copy that is OptiShade's is never put back, so removing OptiShade can't bring an
// older OptiShade back with it. Reads only.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { files: OLD_FILES } = require('../data/old-release-files.json');

const HASHES = new Set(OLD_FILES.map((item) => item.sha256.toLowerCase()));
const MARK = Buffer.from('OptiShade', 'utf16le');
const MAX_BYTES = 96 * 1024 * 1024;

/** True for an OptiShade program file of any release; false for anything else or a file that can't be read. */
async function isOptiShadeFile(file) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) return false;
    const bytes = await fs.readFile(file);
    if (HASHES.has(crypto.createHash('sha256').update(bytes).digest('hex'))) return true;
    return bytes.length > 64 && bytes[0] === 0x4d && bytes[1] === 0x5a && bytes.includes(MARK);
  } catch {
    return false;
  }
}

module.exports = { isOptiShadeFile };
