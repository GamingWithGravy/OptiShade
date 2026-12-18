'use strict';

// Gallery: snapshots taken with OptiShade, per installed game (the game's
// OptiShade\Snapshots folder, found from its install receipt). The renderer gets
// small thumbnails as data, never file paths, and asks for a picture by name.

const fs = require('node:fs/promises');
const path = require('node:path');
const { t } = require('@optishade/i18n');

const PICTURE = /\.(png|jpe?g|bmp)$/i;
const PER_GAME = 200;

function registerGalleryHandlers({ installer, library, requireTrustedRenderer }) {
  const { clipboard, ipcMain, nativeImage, shell } = require('electron');
  const thumbs = new Map(); // path|mtime -> data URL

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

  async function folderOf(game) {
    const receipt = await installer.readReceipt(game.installKey);
    return receipt ? path.join(receipt.exeDir, 'OptiShade', 'Snapshots') : null;
  }

  async function pictures(folder) {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    const list = [];
    for (const entry of entries) {
      if (!entry.isFile() || !PICTURE.test(entry.name)) continue;
      const stat = await fs.stat(path.join(folder, entry.name)).catch(() => null);
      if (stat) list.push({ name: entry.name, size: stat.size, taken: stat.mtimeMs });
    }
    return list.sort((a, b) => b.taken - a.taken);
  }

  function thumbnail(file, taken, width) {
    const key = `${file}|${taken}|${width}`;
    if (thumbs.has(key)) return thumbs.get(key);
    const image = nativeImage.createFromPath(file);
    const url = image.isEmpty() ? null : image.resize({ width, quality: 'good' }).toDataURL();
    if (thumbs.size > 600) thumbs.clear();
    thumbs.set(key, url);
    return url;
  }

  // One picture of one game, by its name in that game's Snapshots folder.
  async function picture(gameId, name) {
    const game = (await library.getPlanned())?.games.find((item) => item.id === String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const folder = await folderOf(game);
    if (!folder || typeof name !== 'string' || name !== path.basename(name) || !PICTURE.test(name)) throw new Error(t('Picture not found.'));
    const file = path.join(folder, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) throw new Error(t('That snapshot is no longer there.'));
    return { game, folder, file, stat };
  }

  // Every installed game with its snapshot count and newest picture.
  handle('gallery:games', async () => {
    const planned = await library.getPlanned();
    const games = [];
    for (const game of (planned?.games || []).filter((item) => item.installed)) {
      const folder = await folderOf(game);
      const list = folder ? await pictures(folder) : [];
      games.push({
        id: game.id,
        name: game.name,
        count: list.length,
        latest: list[0] ? thumbnail(path.join(folder, list[0].name), list[0].taken, 360) : null,
        latestAt: list[0]?.taken || null,
      });
    }
    return { games: games.sort((a, b) => (b.latestAt || 0) - (a.latestAt || 0)) };
  });

  // One game's snapshots, newest first, as thumbnails.
  handle('gallery:list', async ({ gameId }) => {
    const game = (await library.getPlanned())?.games.find((item) => item.id === String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const folder = await folderOf(game);
    const list = folder ? await pictures(folder) : [];
    return {
      name: game.name,
      total: list.length,
      pictures: list.slice(0, PER_GAME).map((item) => ({ ...item, thumb: thumbnail(path.join(folder, item.name), item.taken, 420) })),
    };
  });

  // A larger view of one snapshot.
  handle('gallery:view', async ({ gameId, name }) => {
    const { file, stat } = await picture(gameId, name);
    return { name, taken: stat.mtimeMs, image: thumbnail(file, stat.mtimeMs, 1920) };
  });

  // The full picture on the clipboard, to paste into Discord or anywhere else.
  handle('gallery:copy', async ({ gameId, name }) => {
    const { file } = await picture(gameId, name);
    const image = nativeImage.createFromPath(file);
    if (image.isEmpty()) throw new Error(t("That picture couldn't be read."));
    clipboard.writeImage(image);
    return {};
  });

  handle('gallery:open', async ({ gameId, name }) => {
    const { file } = await picture(gameId, name);
    const failure = await shell.openPath(file);
    if (failure) throw new Error(failure);
    return {};
  });

  handle('gallery:show', async ({ gameId, name }) => {
    if (name) {
      const { file } = await picture(gameId, name);
      shell.showItemInFolder(file);
      return {};
    }
    const game = (await library.getPlanned())?.games.find((item) => item.id === String(gameId));
    if (!game) throw new Error(t('Game not found.'));
    const folder = await folderOf(game);
    if (!folder || !(await fs.stat(folder).catch(() => null))) throw new Error(t('No snapshots yet. Take one in game with your snapshot key and the folder appears.'));
    const failure = await shell.openPath(folder);
    if (failure) throw new Error(failure);
    return {};
  });

  // To the Recycle Bin (it can be restored from there), only after the user confirms.
  handle('gallery:recycle', async ({ gameId, name }) => {
    const { file } = await picture(gameId, name);
    await shell.trashItem(file);
    return {};
  });
}

module.exports = { registerGalleryHandlers };
