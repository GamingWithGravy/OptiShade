'use strict';

// IPC for the NVIDIA settings page: one game's driver profile, read and saved through
// OptiShade's helper. The renderer sends a game id and named choices; the EXE path comes
// from the library scan.

const path = require('node:path');
const { ipcMain } = require('electron');
const { isGameRunning } = require('@optishade/game-installer');
const { t } = require('@optishade/i18n');

const CHOICES = ['sr', 'rr', 'fg', 'maxFps', 'powerMode'];

function registerNvidiaHandlers({ nvidia, library, requireTrustedRenderer }) {
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    });
  };

  async function gameOf(gameId) {
    const game = await library.getPlannedGame(String(gameId));
    if (!game?.exePath) throw new Error(t('Choose this game\'s .exe file in the Library first.'));
    return game;
  }

  handle('nvidia:list', async () => {
    const changed = new Set((await nvidia.list()).map((item) => path.win32.normalize(item.exe).toLowerCase()));
    const games = ((await library.getPlanned())?.games || []).filter((game) => game.exePath)
      .map((game) => ({ id: game.id, name: game.name, installed: Boolean(game.installed), changed: changed.has(path.win32.normalize(game.exePath).toLowerCase()) }));
    // Cards whose power limit the driver reports (desktop cards). A laptop's card keeps its limit to the laptop and
    // isn't in that list, but its per-game settings work all the same: the PC's own list says it is there.
    const cards = await nvidia.power().catch(() => []);
    const system = library.getSystem?.() || null;
    const nvidiaCards = (system?.gpus || []).filter((gpu) => gpu.vendor === 'nvidia').map((gpu) => gpu.name);
    return { games, cards, nvidiaCards, helper: nvidia.available() };
  });

  handle('nvidia:read', async ({ gameId }) => {
    const game = await gameOf(gameId);
    const { values: _values, ...settings } = await nvidia.read(game.exePath);
    return { settings, running: await isGameRunning(game.exePath) };
  });

  handle('nvidia:save', async ({ gameId, choices }) => {
    const game = await gameOf(gameId);
    if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} first. The driver reads these settings when the game starts.', { game: game.name }));
    const clean = {};
    for (const key of CHOICES) if (typeof choices?.[key] === 'string') clean[key] = choices[key].slice(0, 20);
    const { values: _values, ...settings } = await nvidia.change({ exe: game.exePath, name: game.name, choices: clean });
    return { settings };
  });

  handle('nvidia:power-limit', async ({ index, watts }) => ({ cards: await nvidia.setPowerLimit(Number(index), watts === null ? null : Number(watts)) }));

  handle('nvidia:restore', async ({ gameId }) => {
    const game = await gameOf(gameId);
    if (await isGameRunning(game.exePath)) throw new Error(t('Close {game} first.', { game: game.name }));
    await nvidia.restore([game.exePath]);
    const { values: _values, ...settings } = await nvidia.read(game.exePath);
    return { settings };
  });
}

module.exports = { registerNvidiaHandlers };
