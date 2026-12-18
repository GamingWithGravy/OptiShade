'use strict';

// Shortcuts and the Apps & features entry, for installApp/uninstallApp.
// `shell` is Electron's shell module (passed in so this package doesn't load Electron).

const fs = require('node:fs/promises');
const path = require('node:path');
const entry = require('./uninstall-entry.cjs');
const PRODUCT = require('./product.cjs');
const { t } = require('@optishade/i18n');

/**
 * @param {{shell: object, startMenuDir: string, desktopDir: string}} options
 */
function createDesktop({ shell, startMenuDir, desktopDir }) {
  const where = { startMenu: path.join(startMenuDir, PRODUCT.startMenuFolder), desktop: desktopDir, uninstall: path.join(startMenuDir, PRODUCT.startMenuFolder) };
  const ours = [PRODUCT.shortcutName, PRODUCT.uninstallShortcutName].map((name) => name.toLowerCase());
  return {
    // place: 'startMenu' or 'desktop' opens OptiShade; 'uninstall' (in the Start menu) opens its uninstaller.
    async createShortcut(place, exe) {
      const uninstall = place === 'uninstall';
      const link = path.join(where[place], uninstall ? PRODUCT.uninstallShortcutName : PRODUCT.shortcutName);
      await fs.mkdir(where[place], { recursive: true });
      const ok = shell.writeShortcutLink(link, 'create', { target: exe, args: uninstall ? '--uninstall' : '', cwd: path.dirname(exe), description: uninstall ? t('Uninstall {product}', { product: PRODUCT.displayName }) : PRODUCT.displayName, icon: exe, iconIndex: 0 });
      if (!ok) throw new Error(place === 'desktop' ? t("Couldn't create the desktop shortcut.") : t("Couldn't create the Start menu shortcut."));
      return link;
    },
    // Only this version's own shortcut, pointing at OptiShade.exe in this version's
    // folder, is removed; the public release's shortcuts are left alone.
    async removeShortcut(link) {
      if (!ours.includes(path.basename(link).toLowerCase())) return;
      try {
        const details = shell.readShortcutLink(link);
        if (path.basename(details.target).toLowerCase() !== 'optishade.exe') return;
        if (path.basename(path.dirname(details.target)).toLowerCase() !== PRODUCT.folderName.toLowerCase()) return;
      } catch {
        return; // already gone or not a shortcut
      }
      await fs.rm(link, { force: true });
      // The Start menu folder, once it's empty.
      if (path.basename(path.dirname(link)).toLowerCase() === PRODUCT.startMenuFolder.toLowerCase()) await fs.rmdir(path.dirname(link)).catch(() => {});
    },
    setUninstallEntry: (details) => entry.setUninstallEntry(details),
    removeUninstallEntry: () => entry.removeUninstallEntry(),
  };
}

module.exports = { createDesktop };
