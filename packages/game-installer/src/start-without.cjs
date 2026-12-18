'use strict';

// "Start once without OptiShade": a game that closed straight away with OptiShade in it can be started once without,
// to tell OptiShade's part from the game's own. OptiShade's loader is set aside for that start (renamed next to
// itself, so nothing loads it) and put back the next time OptiShade looks at the game, once the game isn't running.
// What was set aside is written down first, so a crash or a restart in between can't lose it.

const fs = require('node:fs/promises');
const path = require('node:path');
const { t } = require('@optishade/i18n');

const SUFFIX = '.optishade-paused';

async function exists(file) {
  return Boolean(await fs.lstat(file).catch(() => null));
}

/**
 * @param {{stateFile: string, isRunning: (exePath: string) => Promise<boolean>}} options
 */
function createStartWithout({ stateFile, isRunning }) {
  async function read() {
    try {
      const list = JSON.parse(await fs.readFile(stateFile, 'utf8'));
      return Array.isArray(list) ? list.filter((item) => item && typeof item.loader === 'string' && typeof item.exePath === 'string') : [];
    } catch {
      return [];
    }
  }
  async function write(list) {
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    const temp = `${stateFile}.tmp`;
    await fs.writeFile(temp, JSON.stringify(list));
    await fs.rename(temp, stateFile);
  }

  /** Sets OptiShade's loader aside for one start. The game must be closed. */
  async function pause({ name, exePath, exeDir, loader }) {
    if (!loader || path.basename(loader) !== loader) throw new Error(t("OptiShade isn't installed in this game."));
    if (await isRunning(exePath)) throw new Error(t('{game} is still running. Close it first.', { game: name }));
    const file = path.join(exeDir, loader);
    if (!(await exists(file))) throw new Error(t("OptiShade's files are missing from the game folder. Press Update for this game in the Library to put them back."));
    const list = (await read()).filter((item) => item.loader.toLowerCase() !== file.toLowerCase());
    list.push({ name, exePath, loader: file, aside: `${file}${SUFFIX}`, at: new Date().toISOString() });
    await write(list); // first, so it is never lost
    await fs.rename(file, `${file}${SUFFIX}`);
  }

  /** Puts back every loader set aside, for games that aren't running. Returns what came back and what waits. */
  async function restore() {
    const list = await read();
    if (!list.length) return { back: [], waiting: [] };
    const back = [];
    const waiting = [];
    for (const item of list) {
      if (await isRunning(item.exePath).catch(() => true)) { waiting.push(item); continue; }
      const aside = await exists(item.aside);
      const there = await exists(item.loader);
      try {
        if (aside && !there) await fs.rename(item.aside, item.loader);
        // OptiShade was put in again meanwhile: the one set aside is an older copy of its own.
        else if (aside && there) await fs.rm(item.aside, { force: true });
        back.push(item);
      } catch {
        waiting.push(item);
      }
    }
    await write(waiting);
    return { back, waiting };
  }

  return { pause, restore, read };
}

module.exports = { createStartWithout, PAUSED_SUFFIX: SUFFIX };
