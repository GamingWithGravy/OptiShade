'use strict';

// IPC for replacing an older OptiShade in one game, from the launcher. The renderer sends
// only a game id; the folder comes from the library scan, and only the exact list the user
// saw is carried out.

const path = require('node:path');
const { ipcMain } = require('electron');
const { listOf, findInOwnProcess } = require('@optishade/previous-release');
const { isGameRunning } = require('@optishade/game-installer');
const { t } = require('@optishade/i18n');

// Marks text written into a table; it is translated where it's sent, with t().
const N_ = (text) => text;

const WHAT = { remove: N_('Remove'), restore: N_('Put back'), look: N_('Keep look'), effect: N_('Keep effect'), snapshot: N_('Keep snapshot'), leave: N_('Leave') };

function registerOlderHandlers({ older, olderPaths, library, guarded, requireTrustedRenderer }) {
  const shown = new Map();

  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message, needsAdmin: Boolean(error.needsAdmin) };
      }
    });
  };

  async function legacyGame(gameId) {
    const game = await library.getPlannedGame(String(gameId));
    if (!game) throw new Error(t('Game not found. Rescan the library and try again.'));
    if (game.plan.status !== 'legacy') throw new Error(t('The old OptiShade isn\'t in this game any more. Rescan the library.'));
    return game;
  }

  handle('older:review', async ({ gameId }) => {
    const game = await legacyGame(gameId);
    const exeDir = path.dirname(game.exePath);
    const plan = await older.planGame(exeDir);
    shown.set(game.id, listOf(plan));
    return {
      review: {
        gameId: game.id, gameName: game.name, exeDir, counts: plan.counts, version: plan.version,
        running: await isGameRunning(game.exePath),
        open: await older.openPrograms(),
        files: plan.actions.map((item) => ({ path: item.path, action: item.action, what: WHAT[item.action] ? t(WHAT[item.action]) : item.action, note: item.reason || '' })),
      },
    };
  });

  handle('older:replace', ({ gameId }) => guarded(async () => {
    const game = await legacyGame(gameId);
    if (!shown.has(game.id)) throw new Error(t('Check the list of changes first.'));
    if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} first.', { game: game.name }));
    const open = await older.openPrograms();
    if (open.length) throw new Error(t('Close the old OptiShade first ({programs}). You\'ll find it in the tray by the clock.', { programs: open.join(', ') }));
    const result = await older.replaceGame(path.dirname(game.exePath), { expected: shown.get(game.id) });
    if (result.status !== 'replaced') throw Object.assign(new Error(result.error || t('There was nothing to replace.')), { needsAdmin: result.needsAdmin });
    return { result: { looks: result.looks.length, snapshots: result.snapshots, effects: result.effects, restored: result.restored.length, removed: result.removed, left: result.left }, library: await library.refresh() };
  }));

  // The old launcher itself, from Settings.
  // Looked for in a process of its own: an old game record on a drive that's gone can't hold up the launcher.
  let lastFound = null;
  handle('older:find-app', async () => {
    const found = await findInOwnProcess({ utilityProcess: require('electron').utilityProcess, paths: olderPaths });
    lastFound = found;
    return { app: found.app ? { version: found.app.version, installed: Boolean(found.app.exe) } : null, games: found.games.map((game) => ({ name: game.name, folder: game.gameDir, state: game.state })) };
  });
  handle('older:remove-app', () => guarded(async () => {
    // The games still to replace are known from the look above, so no game drive is read again here.
    const waiting = !lastFound || lastFound.incomplete ? ['all'] : lastFound.games.map((game) => game.id);
    const result = await older.removeApp({ waiting });
    if (['open', 'failed'].includes(result.status)) throw new Error(result.error);
    return { result };
  }));
}

module.exports = { registerOlderHandlers };
