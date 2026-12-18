'use strict';

// X-Plane from its maker: its installer keeps a list of the folders it installed to (one per line, documented for
// add-on installers). A copy from Steam can be in it too; the library keeps one entry per EXE.

const fs = require('node:fs/promises');
const path = require('node:path');

const LISTS = [['x-plane_install_12.txt', 'X-Plane 12'], ['x-plane_install_11.txt', 'X-Plane 11']];

/** @param {{listDir?: string}} [options] the folder the lists are in (tests) */
async function findLaminarGames({ listDir = process.env.LOCALAPPDATA || '' } = {}) {
  const games = [];
  for (const [file, name] of LISTS) {
    const text = await fs.readFile(path.join(listDir, file), 'utf8').catch(() => '');
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const installDir = path.resolve(line.trim());
      const exe = path.join(installDir, 'X-Plane.exe');
      if (!path.isAbsolute(line.trim()) || !(await fs.stat(exe).catch(() => null))?.isFile()) continue;
      if (games.some((game) => game.installDir.toLowerCase() === installDir.toLowerCase())) continue;
      games.push({ store: 'laminar', storeId: installDir.toLowerCase(), name, installDir, exeHints: ['X-Plane.exe'] });
    }
  }
  return games;
}

module.exports = { findLaminarGames };
