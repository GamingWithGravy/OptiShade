'use strict';

// Microsoft Flight Simulator's Community folders (where each sim's settings file says its packages are) and the
// packages in them that belong to tools players run beside OptiShade. Reads only.

const fs = require('node:fs/promises');
const path = require('node:path');

const SIM_SETTINGS = [
  ['MSFS 2020 (Microsoft Store)', 2020, ['LOCALAPPDATA', 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt']],
  ['MSFS 2020 (Steam)', 2020, ['APPDATA', 'Microsoft Flight Simulator', 'UserCfg.opt']],
  ['MSFS 2024 (Microsoft Store)', 2024, ['LOCALAPPDATA', 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt']],
  ['MSFS 2024 (Steam)', 2024, ['APPDATA', 'Microsoft Flight Simulator 2024', 'UserCfg.opt']],
];

// Package names, as tools install them.
const TOOLS = [
  { id: 'glassout', name: 'GlassOut', match: /glassout/i },
  { id: 'fsltl', name: 'FSLTL traffic liveries', match: /^fsltl-/i },
  { id: 'mobiflight', name: 'MobiFlight WASM module (AutoFPS and others use it)', match: /^mobiflight-event-module/i },
  { id: 'tonemapper', name: 'FS24 Native Tonemapper tablet app', match: /native-filmic|native-?tonemapper/i },
  { id: 'atmosphere', name: 'AtmosphereMod tablet app', match: /^atmospheremod/i },
];

/** Each sim's settings file found, its Community folder, and the tools' packages in it. */
async function communityFolders(env = process.env) {
  const out = [];
  for (const [label, year, [base, ...rest]] of SIM_SETTINGS) {
    if (!env[base]) continue;
    const file = path.join(env[base], ...rest);
    const text = await fs.readFile(file, 'utf8').catch(() => null);
    if (text === null) continue;
    const packages = /^\s*InstalledPackagesPath\s+"([^"]+)"/m.exec(text)?.[1] || null;
    const community = packages ? path.join(packages, 'Community') : null;
    const names = community ? await fs.readdir(community).catch(() => []) : [];
    const tools = TOOLS.filter((tool) => names.some((name) => tool.match.test(name))).map((tool) => ({ id: tool.id, name: tool.name, packages: names.filter((name) => tool.match.test(name)) }));
    out.push({ label, year, settingsFile: file, community, tools });
  }
  return out;
}

module.exports = { communityFolders, SIM_SETTINGS };
