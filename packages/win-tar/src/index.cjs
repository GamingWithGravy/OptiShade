'use strict';

// Zip files with Windows' own tar.exe, in folders with any name.
//
// tar.exe takes the paths it is given in Windows' older code page, so a folder whose name has letters outside it (a
// Chinese, Cyrillic or Polish user name on an English Windows, in AppData or Temp) can't be opened: "Failed to open",
// "could not chdir". So no path is ever given to it: it runs in the folder it unpacks into (or packs from), and the
// zip reaches it through a file handle on its input or output.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

function check(result, what) {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${what}: ${String(result.stderr || '').trim() || `tar.exe ended with ${result.status}`}`);
}

/**
 * Unpacks a zip into a folder (made if needed), all of it or only the named entries.
 * @param {{zip: string, into: string, entries?: string[], tarPath?: string}} options
 */
function unpack({ zip, into, entries = [], tarPath = TAR }) {
  fs.mkdirSync(into, { recursive: true });
  const input = fs.openSync(zip, 'r');
  try {
    check(spawnSync(tarPath, ['-x', '-f', '-', ...entries], { cwd: into, stdio: [input, 'pipe', 'pipe'], windowsHide: true, encoding: 'utf8' }), 'The zip couldn\'t be unpacked');
  } finally {
    fs.closeSync(input);
  }
}

/**
 * Packs what is in a folder (or the named entries in it) into a new zip file.
 * @param {{from: string, zip: string, entries?: string[], tarPath?: string}} options
 */
function pack({ from, zip, entries = ['.'], tarPath = TAR }) {
  const output = fs.openSync(zip, 'w');
  try {
    check(spawnSync(tarPath, ['-c', '--format', 'zip', '-f', '-', ...entries], { cwd: from, stdio: ['ignore', output, 'pipe'], windowsHide: true, encoding: 'utf8' }), 'The zip couldn\'t be made');
  } finally {
    fs.closeSync(output);
  }
}

module.exports = { unpack, pack, TAR };
