'use strict';

// Graphics card options for AMD and Intel cards: per game, in the game's Fusion.ini. (NVIDIA's own are in nvidia-ipc.)

const fs = require('node:fs/promises');
const path = require('node:path');
const { isGameRunning, cardOptions } = require('@optishade/game-installer');
const { t } = require('@optishade/i18n');

function registerCardHandlers({ installer, library, requireTrustedRenderer }) {
  const { ipcMain } = require('electron');
  const handle = (channel, handler) => ipcMain.handle(channel, async (event, payload) => {
    requireTrustedRenderer(event);
    try {
      return { ok: true, ...(await handler(payload || {})) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // The settings file comes from the game's own receipt, never from the window.
  async function settingsFile(game) {
    const receipt = await installer.readReceipt(game.installKey).catch(() => null);
    return receipt?.exeDir ? path.join(receipt.exeDir, 'OptiShade', 'Fusion.ini') : null;
  }

  async function list() {
    const games = [];
    for (const game of ((await library.getPlanned())?.games || []).filter((item) => item.installed && item.plan?.mode === 'full')) {
      const file = await settingsFile(game);
      const text = file ? await fs.readFile(file, 'utf8').catch(() => null) : null;
      if (text === null) continue;
      games.push({ id: game.id, name: game.name, ...cardOptions.readCardOptions(text), dx11: game.plan.apiName === 'DirectX 11', upscalers: Boolean(game.installed.upscalers), optimfg: Boolean(game.installed.optimfg) });
    }
    return { games };
  }

  handle('card:list', list);
  handle('card:save', async ({ gameId, choices }) => {
    const game = await library.getPlannedGame(String(gameId));
    const file = game?.installed ? await settingsFile(game) : null;
    if (!file) throw new Error(t('Install OptiShade in a game from the Library first.'));
    if (game.exePath && await isGameRunning(game.exePath)) throw new Error(t('Close {game} first.', { game: game.name }));
    const text = await fs.readFile(file, 'utf8');
    const next = cardOptions.applyCardOptions(text, { upscaler: String(choices?.upscaler), spoof: String(choices?.spoof) });
    if (next !== text) await fs.writeFile(file, next, 'utf8');
    return list();
  });
}

module.exports = { registerCardHandlers };
