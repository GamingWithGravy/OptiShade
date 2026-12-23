'use strict';

// A small note for the in-game menu (native/ingame-ui/src/update_check.h), kept in OptiShade's own data folder:
// which OptiShade the launcher is, whether the player wants updates looked for, and which games still have older files.
// The menu reads it once each time a game starts. Without it, the menu never looks.

const fs = require('node:fs/promises');
const path = require('node:path');

const FILE = 'in-game.ini';
const GAME = /^[A-Za-z0-9_-]{1,38}$/;

function inGameInfo({ version, checkUpdates, behind = [] }) {
  return ['; For the OptiShade in-game menu. Written by OptiShade each time it opens or changes a game.',
    '[Launcher]', `Version=${version}`, `CheckUpdates=${checkUpdates ? 1 : 0}`, '',
    '[Behind]', ...behind.filter((game) => GAME.test(game)).map((game) => `${game}=1`), ''].join('\r\n');
}

/** @param {{dataRoot: string, version: string, settings: {read: Function}, gamesBehind: Function}} options */
function createInGameInfo({ dataRoot, version, settings, gamesBehind }) {
  const file = path.join(dataRoot, FILE);
  let last = Promise.resolve();
  async function write() {
    const { checkUpdates } = await settings.read();
    const behind = (await gamesBehind({ addons: false }).catch(() => [])).map((game) => game.installKey);
    const text = inGameInfo({ version, checkUpdates, behind });
    if ((await fs.readFile(file, 'utf8').catch(() => null)) === text) return;
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, text);
    await fs.rename(temp, file);
  }
  /** One at a time, in order; a note that can't be written never stops what the player was doing. */
  const refresh = () => { last = last.then(write).catch(() => {}); return last; };
  return { file, refresh };
}

module.exports = { createInGameInfo, inGameInfo };
