'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Where OptiShade keeps its own data: receipts, backups, reports, logs.
// A tester build uses the user's local app data folder; running from source
// keeps everything inside the project on the E: drive.
function getLocalPaths({ isPackaged, projectRoot, localAppData = process.env.LOCALAPPDATA, platform = process.platform } = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path;
  if (isPackaged && !localAppData) throw new Error('The local app data folder is not available.');
  const root = isPackaged
    // Not the public release's %LOCALAPPDATA%\OptiShade: the two never share data.
    ? pathApi.join(localAppData, 'OptiShade 1.0')
    : pathApi.join(projectRoot, '.local-data');
  const absoluteRoot = pathApi.resolve(root);
  if (!isPackaged && platform === 'win32' && pathApi.parse(absoluteRoot).root.toLowerCase() !== 'e:\\') {
    throw new Error('Development data must remain on the E: drive.');
  }
  return Object.freeze({
    root: absoluteRoot,
    appData: pathApi.join(absoluteRoot, 'appdata'),
    userData: pathApi.join(absoluteRoot, 'launcher'),
    sessionData: pathApi.join(absoluteRoot, 'session'),
    cache: pathApi.join(absoluteRoot, 'cache'),
    temp: pathApi.join(absoluteRoot, 'temp'),
    logs: pathApi.join(absoluteRoot, 'logs'),
    crashDumps: pathApi.join(absoluteRoot, 'crashes'),
    exports: pathApi.join(absoluteRoot, 'exports'),
  });
}

function prepareLocalPaths(options) {
  const locations = getLocalPaths(options);
  for (const location of Object.values(locations)) fs.mkdirSync(location, { recursive: true });
  return locations;
}

function applyElectronPaths(app, locations) {
  for (const name of ['appData', 'userData', 'sessionData', 'cache', 'temp', 'logs', 'crashDumps']) {
    app.setPath(name, locations[name]);
  }
}

module.exports = { applyElectronPaths, getLocalPaths, prepareLocalPaths };
