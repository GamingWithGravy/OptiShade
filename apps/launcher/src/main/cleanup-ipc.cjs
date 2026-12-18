'use strict';

// Clean up page: what can be cleared on this PC, with sizes, and clearing what the user ticked. The window sends only
// item ids; every location is worked out here (packages/cache-cleaner). What was removed is written to the launcher's
// log folder (cleanup.log).

const fs = require('node:fs/promises');
const path = require('node:path');
const { findItems, clearItems, groupTitle } = require('@optishade/cache-cleaner');
const { runningImages } = require('@optishade/game-installer');
const { t } = require('@optishade/i18n');

function registerCleanupHandlers({ library, logsDir, requireTrustedRenderer }) {
  const { ipcMain } = require('electron');
  let busy = false;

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

  // Steam libraries and drives from the games OptiShade found (a library is the folder above steamapps).
  async function places() {
    const games = (await library.getPlanned().catch(() => null))?.games || [];
    const steamLibraries = new Set();
    const drives = new Set([String(process.env.SystemDrive || 'C:').charAt(0).toUpperCase()]);
    for (const game of games) {
      const dir = game.installDir || '';
      if (/^[A-Za-z]:/.test(dir)) drives.add(dir.charAt(0).toUpperCase());
      const match = /^(.*?)[\\/]steamapps[\\/]common[\\/]/i.exec(dir);
      if (game.store === 'steam' && match) steamLibraries.add(match[1]);
    }
    return { steamLibraries: [...steamLibraries], drives: [...drives] };
  }

  const shown = (item) => ({ id: item.id, group: item.group, groupTitle: groupTitle(item.group), title: item.title, detail: item.detail, where: item.where, bytes: item.bytes, files: item.files, closeFirst: item.closeFirst });

  handle('cleanup:scan', async () => ({ items: (await findItems(await places())).map(shown) }));

  handle('cleanup:run', async ({ ids }) => {
    if (busy) throw new Error(t('Clean up is already running.'));
    busy = true;
    try {
      const running = await runningImages().catch(() => new Set());
      const logFile = logsDir ? path.join(logsDir, 'cleanup.log') : null;
      const log = async (line) => {
        if (!logFile) return;
        await fs.mkdir(path.dirname(logFile), { recursive: true });
        await fs.appendFile(logFile, `${new Date().toISOString()} ${line}\n`);
      };
      const result = await clearItems({
        ids: Array.isArray(ids) ? ids.slice(0, 64) : [],
        ...(await places()),
        isRunning: async (exe) => running.has(exe.toLowerCase()),
        log,
      });
      return { result: { ...result, items: (await findItems(await places())).map(shown) } };
    } finally {
      busy = false;
    }
  });
}

module.exports = { registerCleanupHandlers };
