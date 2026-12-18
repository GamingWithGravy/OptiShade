'use strict';

// The language OptiShade's windows are drawn in, for all three of its modes (launcher, Setup, uninstaller): read from
// the launcher's settings when the app starts, handed to a window when it loads (its preload asks once, synchronously,
// before the page draws), and changed from the launcher's Settings or Setup's first screen. Logs, the Troubleshooter's
// saved report and play logs stay in English, so they can be read by whoever helps.
//
// Developer-only, from source: --language=<code> (or "qps", every string made longer) draws in that language without
// saving it.

const i18n = require('@optishade/i18n');
const { createLauncherSettings } = require('./launcher-settings.cjs');

/**
 * @param {{ipcMain: object, settingsFile: string, isPackaged: boolean, argv: string[], isTrusted: (event: object) => boolean}} options
 */
function startLanguage({ ipcMain, settingsFile, isPackaged, argv, isTrusted }) {
  const settings = createLauncherSettings(settingsFile);
  const fromArg = !isPackaged ? argv.find((arg) => arg.startsWith('--language='))?.slice('--language='.length) : null;
  i18n.setLanguage(fromArg || settings.readNow().language, { allowPseudo: !isPackaged });
  const listeners = new Set();

  ipcMain.on('i18n:strings', (event) => {
    if (!isTrusted(event)) { event.returnValue = null; return; }
    event.returnValue = {
      language: i18n.currentLanguage(),
      strings: i18n.currentStrings(),
      languages: i18n.LANGUAGES.map(({ code, name, english }) => ({ code, name, english })),
    };
  });

  return {
    settings,
    current: () => i18n.currentLanguage(),
    /** Saves the language and switches to it; windows then load again to draw in it. */
    async change(code) {
      const language = i18n.normaliseLanguage(code);
      await settings.write({ language });
      i18n.setLanguage(language);
      for (const listener of listeners) await Promise.resolve(listener(language)).catch(() => {});
      return language;
    },
    /** Told after each change (the launcher passes it on to the in-game menus). */
    onChange(listener) { listeners.add(listener); },
  };
}

module.exports = { startLanguage };
