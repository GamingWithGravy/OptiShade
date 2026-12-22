'use strict';

// Add-ons for Microsoft Flight Simulator 2024 that the player installed from elsewhere (their author's installer,
// flightsim.to): what is there, its version, whether it's the newest, and whether it runs beside OptiShade. Reads only.
//
// AtmosphereMod: its own installer puts the add-on beside the game EXE and its settings in the other effects mod's
// file there. OptiShade's effects runtime loads it from there (GameFolderAddons) with those settings, and never when
// OptiShade's own copy is in the game: one of each name.
// FS24 Native Tonemapper: runs where its own installer put it.
// GlassFix: goes in with OptiShade; a copy beside the game EXE isn't loaded.

const fs = require('node:fs/promises');
const path = require('node:path');
const { readVersionInfo } = require('@optishade/pe-inspect');
const i18n = require('@optishade/i18n');
const atmosphere = require('./atmosphere.cjs');
const { compareVersions } = require('./addon-updates.cjs');

const ATMOSPHERE = 'AtmosphereMod.addon64';
const FILES = Object.freeze({
  glassFix: { file: 'glass-cockpit-dlss-fix.addon64', role: 'glass-cockpit-fix' },
  atmosphere: { file: ATMOSPHERE, role: 'atmosphere-mod' },
  toneMapper: { file: 'FS24NativeTonemapper.addon64', role: 'fs24-tonemapper' },
});
const EFFECTS_INI = path.join('OptiShade', 'OptiShadeEffects.ini');

const isFile = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);
const readText = (file) => fs.readFile(file, 'utf8').catch(() => '');

/** The keys of one section of a settings file. */
function section(text, name) {
  const out = {};
  let inside = false;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const head = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (head) inside = head[1].toLowerCase() === name.toLowerCase();
    else if (inside) {
      const pair = /^\s*([^=;]+?)\s*=\s*(.*?)\s*$/.exec(line);
      if (pair) out[pair[1]] = pair[2];
    }
  }
  return out;
}

/** The settings AtmosphereMod's own installer left for it (its data folder, its register space), else its defaults. */
async function atmosphereOwnSettings(exeDir, env = process.env) {
  const own = section(await readText(path.join(exeDir, 'ReShade.ini')), 'ATMOSPHEREMOD');
  const dataDir = own.DataPath && path.isAbsolute(own.DataPath) ? own.DataPath : atmosphere.atmosphereDataDir(env);
  const tunables = own.TunablesPath && path.isAbsolute(own.TunablesPath) ? own.TunablesPath : path.join(dataDir, 'tunables.ini');
  const record = await fs.readFile(path.join(dataDir, 'install.json'), 'utf8').then(JSON.parse).catch(() => null);
  const space = [own.RegisterSpace, record?.register_space].map(Number).find((value) => Number.isInteger(value) && value > 0);
  return { dataDir, tunables, registerSpace: space || 50 };
}

/**
 * The add-ons in this game that OptiShade didn't install.
 * @param {{exeDir: string, receipt?: object|null, latest?: Record<string, string>, env?: object, community?: string|null}} options
 *   latest: the newest version of each add-on OptiShade knows of
 * @returns {Promise<Record<string, {present: boolean, version: string|null, latest: string|null, state: string, listed: boolean, shaders: boolean}>>}
 *   state: newest, older, unknown, or app-only (AtmosphereMod's tablet app without its add-on)
 *   listed: OptiShade's effects runtime loads it from beside the game EXE
 */
async function addonsElsewhere({ exeDir, receipt = null, latest = {}, env = process.env, community }) {
  const out = {};
  const listed = (section(await readText(path.join(exeDir, EFFECTS_INI)), 'ADDON').GameFolderAddons || '').split(',').map((name) => name.trim().toLowerCase());
  for (const [id, { file, role }] of Object.entries(FILES)) {
    const ours = (receipt?.files || []).some((item) => item.role === role);
    if (ours || (id === 'toneMapper' && (await isFile(path.join(exeDir, 'OptiShade', 'fs24-tonemapper.json'))))) continue;
    const newest = latest[id] || null;
    if (await isFile(path.join(exeDir, file))) {
      const said = (await readVersionInfo(path.join(exeDir, file)).catch(() => null))?.productVersion || '';
      const version = /^v?(\d+(?:\.\d+)+)/.exec(said.trim())?.[1] || null;
      const settings = id === 'atmosphere' ? await atmosphereOwnSettings(exeDir, env) : null;
      out[id] = {
        present: true,
        version,
        latest: newest,
        state: !version || !newest ? 'unknown' : compareVersions(newest, version) > 0 ? 'older' : 'newest',
        listed: listed.includes(file.toLowerCase()),
        shaders: !settings || (await fs.readdir(path.join(settings.dataDir, 'shaders')).catch(() => [])).some((name) => name.toLowerCase().endsWith('.cso')),
      };
    } else if (id === 'atmosphere') {
      const folder = community === undefined ? await atmosphere.communityFolder(exeDir, env).catch(() => null) : community;
      if (folder && (await isFile(path.join(folder, 'atmospheremod-weather', 'manifest.json')))) out[id] = { present: false, version: null, latest: newest, state: 'app-only', listed: false, shaders: false };
    }
  }
  return out;
}

/**
 * What to tell the player about one of them, in their language.
 * @param {string} id  @param {object} found from addonsElsewhere
 * @param {{runtime: boolean, shared?: boolean, planned?: boolean, t?: Function}} game runtime: OptiShade's effects runtime is in the
 *   game (or will be); shared: the player's own effects mod is kept, and loads it; planned: this is about the install
 *   under review, which lists it; t: the language to say it in, when it isn't the window's
 * @returns {{text: string, works: boolean, offer: boolean}} works: it runs; offer: OptiShade's own copy would help
 */
function describeElsewhere(id, found, { runtime, shared = false, planned = false, t = i18n.t }) {
  if (found.state === 'app-only') return { works: false, offer: true, text: t('Its tablet app is in your Community folder, but the add-on itself isn’t in this game, so it does nothing. Install it here to put it back.') };
  const lead = t('Detected, but not installed by OptiShade.');
  const say = (text, works, offer) => ({ text: `${lead} ${text}`, works, offer });
  if (id === 'glassFix' && !shared) return say(t('OptiShade doesn’t load the copy in the game folder. Install it here to use it.'), false, true);
  if (!found.shaders) return say(t('Its shaders are missing, so it does nothing. Run its own installer again, or install it here.'), false, true);
  if (!shared && !runtime) return say(t('It needs Image Effects, which is off in this game, so it isn’t running.'), false, false);
  if (!shared && !planned && !found.listed) return say(t('Press Update for this game in the Library once, so OptiShade runs it.'), false, false);
  if (found.state === 'older') return say(t('It runs, but version {version} is there and {latest} is out. Update it the way you installed it, or install it here to let OptiShade look after it.', { version: found.version, latest: found.latest }), true, true);
  if (found.state === 'newest') return say(t('Version {version} is up to date, so there’s nothing to do.', { version: found.version }), true, false);
  return say(t('It runs, but OptiShade can’t tell whether it’s up to date.'), true, true);
}

module.exports = { addonsElsewhere, describeElsewhere, atmosphereOwnSettings, ATMOSPHERE_ADDON: ATMOSPHERE };
