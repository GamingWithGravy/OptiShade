'use strict';

// A game folder only an administrator can write to (Program Files): OptiShade was run as administrator to install there,
// but the game isn't, so it couldn't save its settings, looks or logs. The game's own OptiShade folder, and only that
// folder, is opened to the PC's users, as game stores do with their game folders. Nothing is changed where OptiShade
// runs without administrator rights: whatever it can write, the game can.

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const system = (name) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
const run = (file, args) => spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 60_000 });

// High integrity, whatever the language of Windows.
function runsAsAdministrator(runTool = run) {
  return /S-1-16-(12288|16384)/.test(runTool(system('whoami.exe'), ['/groups', '/fo', 'csv', '/nh']).stdout || '');
}

/** @returns {Promise<'not-needed'|'allowed'|'failed'>} */
async function allowGameWrites(folder, { runTool = run } = {}) {
  if (path.basename(folder).toLowerCase() !== 'optishade') throw new Error('Only a game\'s OptiShade folder.');
  const stat = await fs.lstat(folder).catch(() => null);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return 'not-needed';
  if (!runsAsAdministrator(runTool)) return 'not-needed';
  // S-1-5-32-545: the PC's users. Files added later inherit it.
  return runTool(system('icacls.exe'), [folder, '/grant', '*S-1-5-32-545:(OI)(CI)M', '/C', '/Q']).status === 0 ? 'allowed' : 'failed';
}

module.exports = { allowGameWrites, runsAsAdministrator };
