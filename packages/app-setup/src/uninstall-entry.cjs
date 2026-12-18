'use strict';

// OptiShade's entry in Windows' Apps & features, for the current user only
// (HKCU), written with Windows' own reg.exe.

const { execFile } = require('node:child_process');
const path = require('node:path');

const PRODUCT = require('./product.cjs');
const { t } = require('@optishade/i18n');

const KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${PRODUCT.registryKeyName}`;
const REG_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');

function reg(args, run) {
  return new Promise((resolve, reject) => {
    run(REG_EXE, args, { windowsHide: true, timeout: 10_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(t("Couldn't update Apps & features: {reason}", { reason: String(stderr || error.message).trim() })));
      else resolve(String(stdout));
    });
  });
}

/** The values written, in order. */
function entryValues({ version, installDir, exe, sizeKb }) {
  return [
    ['DisplayName', 'REG_SZ', PRODUCT.displayName],
    ['DisplayVersion', 'REG_SZ', version],
    ['Publisher', 'REG_SZ', 'OptiShade'],
    ['InstallLocation', 'REG_SZ', installDir],
    ['DisplayIcon', 'REG_SZ', exe],
    ['UninstallString', 'REG_SZ', `"${exe}" --uninstall`],
    ['NoModify', 'REG_DWORD', '1'],
    ['NoRepair', 'REG_DWORD', '1'],
    ['EstimatedSize', 'REG_DWORD', String(sizeKb)],
  ];
}

async function setUninstallEntry(details, run = execFile) {
  for (const [name, type, data] of entryValues(details)) {
    await reg(['add', KEY, '/v', name, '/t', type, '/d', data, '/f'], run);
  }
}

async function removeUninstallEntry(run = execFile) {
  // Already gone counts as removed.
  await reg(['delete', KEY, '/f'], run).catch((error) => {
    if (!/unable to find|cannot find|was not found/i.test(error.message)) throw error;
  });
}

module.exports = { setUninstallEntry, removeUninstallEntry, entryValues, KEY };
