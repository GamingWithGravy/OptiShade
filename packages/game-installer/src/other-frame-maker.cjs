'use strict';

// Another OpenXR layer that makes the headset's frames, switched on for every game on this PC: OFXR Bridge's tray
// registers its manifest under ...\OpenXR\1\ApiLayers\Implicit (the manifest's path as the value name, DWORD 0 while
// it is on). Read only, with Windows' own reg.exe. The same names as native/headset-view/owner_match.h.

const { execFile } = require('node:child_process');

const KEY = 'SOFTWARE\\Khronos\\OpenXR\\1\\ApiLayers\\Implicit';
const FOLDERS = new Set(['ofxr', 'ofxr bridge', 'ofxr-bridge', 'ofxr_bridge', 'ofxrbridge']);

function isOtherFrameMaker(filePath) {
  const lower = String(filePath).toLowerCase();
  const parts = lower.split(/[\\/]/);
  const file = parts.pop() || '';
  if (file.startsWith('xr_apilayer_xrframebridge') || file.startsWith('xr_apilayer_ofxrbridge') || file.startsWith('ofxr')) return true;
  return parts.some((part) => FOLDERS.has(part));
}

/** The switched-on frame makers in `reg query` output: lines of "    <name>    REG_DWORD    0x0". */
function parseRegQuery(text) {
  const found = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^\s{2,}(.+?)\s{2,}REG_DWORD\s{2,}0x([0-9a-f]+)\s*$/i.exec(line);
    if (match && parseInt(match[2], 16) === 0 && isOtherFrameMaker(match[1])) found.push(match[1]);
  }
  return found;
}

function query(hive, run) {
  return new Promise((resolve) => {
    run('reg', ['query', `${hive}\\${KEY}`, '/reg:64'], { windowsHide: true, timeout: 5000 }, (error, stdout) => resolve(error ? '' : stdout));
  });
}

/** Whether OFXR Bridge (or another layer that makes the headset's frames) is switched on for VR games here. */
async function otherFrameMakerSwitchedOn({ run = execFile, platform = process.platform } = {}) {
  if (platform !== 'win32') return false;
  for (const hive of ['HKCU', 'HKLM']) if (parseRegQuery(await query(hive, run)).length) return true;
  return false;
}

module.exports = { isOtherFrameMaker, parseRegQuery, otherFrameMakerSwitchedOn };
