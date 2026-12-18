'use strict';

// Xbox app (PC Game Pass / Microsoft Store) games installed to a user-chosen
// "XboxGames" folder. Each drive that holds one has a .GamingRoot file naming
// it. Games installed under the protected WindowsApps folder are not listed.

const fs = require('node:fs/promises');
const path = require('node:path');

const DRIVES = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Decode a .GamingRoot file into folder paths relative to the drive root. */
function parseGamingRoot(buffer) {
  if (buffer.length < 8 || buffer.toString('latin1', 0, 4) !== 'RGBX') return [];
  return buffer
    .subarray(8)
    .toString('utf16le')
    .split('\0')
    .map((entry) => entry.trim())
    .filter((entry) => entry && /^[^<>:"|?*]+$/.test(entry));
}

/** Pull the display name and executables out of MicrosoftGame.config XML. */
function parseGameConfig(xml) {
  const text = String(xml);
  const attr = (tag, name) => {
    const match = text.match(new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`, 'i'));
    return match ? match[1] : null;
  };
  const executables = [...text.matchAll(/<Executable\b[^>]*\bName="([^"]+)"/gi)].map((match) => match[1]);
  const displayName = attr('ShellVisuals', 'DefaultDisplayName');
  return {
    identity: attr('Identity', 'Name'),
    publisher: attr('Identity', 'Publisher'),
    // Which program of the package the store starts, and its pictures.
    appId: text.match(/<Executable\b(?=[^>]*\bName="(?!gamelaunchhelper)[^"]*")[^>]*\bId="([^"]+)"/i)?.[1] || null,
    pictures: [attr('ShellVisuals', 'SplashScreenImage'), attr('ShellVisuals', 'Square480x480Logo'), attr('ShellVisuals', 'Square150x150Logo'), attr('ShellVisuals', 'StoreLogo')].filter(Boolean),
    // Some configs use a localisation token such as ms-resource:... instead of a name.
    displayName: displayName && !/^ms-resource:/i.test(displayName) ? displayName : null,
    executables,
  };
}

async function readGameFolder(folder) {
  for (const contentDir of [path.join(folder, 'Content'), folder]) {
    try {
      const config = parseGameConfig(await fs.readFile(path.join(contentDir, 'MicrosoftGame.config'), 'utf8'));
      return { contentDir, config };
    } catch {
      // try the other layout
    }
  }
  return null;
}

/**
 * @param {{roots?: string[]}} [options] override the XboxGames folders (tests)
 */
async function findXboxGames(options = {}) {
  let roots = options.roots;
  if (!roots) {
    roots = [];
    for (const drive of DRIVES) {
      try {
        const relative = parseGamingRoot(await fs.readFile(`${drive}:\\.GamingRoot`));
        roots.push(...relative.map((entry) => path.join(`${drive}:\\`, entry)));
      } catch {
        // drive missing or no Xbox folder
      }
    }
  }
  const games = [];
  for (const root of roots) {
    let entries;
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries.filter((item) => item.isDirectory())) {
      const found = await readGameFolder(path.join(root, entry.name));
      if (!found) continue;
      // DLC and add-on packages declare no executable of their own.
      if (!found.config.executables.some((exe) => !/^gamelaunchhelper\.exe$/i.test(exe))) continue;
      // Store launchers (e.g. "Minecraft Launcher") aren't games.
      if (/\blauncher$/i.test(found.config.displayName || entry.name)) continue;
      games.push({
        store: 'xbox',
        storeId: found.config.identity || entry.name,
        name: found.config.displayName || entry.name,
        installDir: found.contentDir,
        exeHints: found.config.executables,
      });
    }
  }
  return games;
}

module.exports = { findXboxGames, parseGamingRoot, parseGameConfig };
