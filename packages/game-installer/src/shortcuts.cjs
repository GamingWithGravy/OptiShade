'use strict';

// A game's OptiShade shortcuts, as the in-game menu reads them:
//   OptiShade\OptiShade.ini        [Menu] Key   the menu key chosen at install (OptiShade's)
//   OptiShade\OptiShadePrefs.ini   [Keys] ...   the user's own choices (UTF-16, kept on update)
// The launcher's Keybinds page reads and changes the user's file only; every other
// line in it is kept as it is.

const fs = require('node:fs/promises');
const path = require('node:path');

const NAMES = Object.freeze(['menu', 'recovery', 'snapshot', 'lookSwap', 'neural', 'frameGen', 'fps', 'fpsCycle', 'navigation']);
const ENTRY = Object.freeze({ menu: 'Menu', recovery: 'Recovery', snapshot: 'Snapshot', lookSwap: 'LookSwap', neural: 'Neural', frameGen: 'FrameGen', fps: 'Fps', fpsCycle: 'FpsCycle', navigation: 'Navigation' });
// A joystick, throttle or controller button, set in game (the in-game Keys page): 65536 + device * 32 + button.
const JOYSTICK_FIRST = 0x10000;
const JOYSTICK_LAST = JOYSTICK_FIRST + 16 * 32 - 1;
const isJoystickButton = (vk) => Number.isInteger(vk) && vk >= JOYSTICK_FIRST && vk <= JOYSTICK_LAST;

const DEFAULTS = Object.freeze({ recovery: { vk: 0x4f, ctrl: true, shift: true, alt: false }, snapshot: null, lookSwap: null });
// Keys that can't be a shortcut on their own: mouse buttons and the modifiers.
const NOT_A_KEY = new Set([0x01, 0x02, 0x04, 0x05, 0x06, 0x10, 0x11, 0x12, 0x5b, 0x5c, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5]);

function parseKey(text) {
  const parts = String(text || '').split(',').map((part) => Number.parseInt(part.trim(), 10));
  if (!(parts[0] > 0 && parts[0] < 256) && !isJoystickButton(parts[0])) return null;
  if (isJoystickButton(parts[0])) return { vk: parts[0], ctrl: false, shift: false, alt: false };
  return { vk: parts[0], ctrl: parts[1] === 1, shift: parts[2] === 1, alt: parts[3] === 1 };
}

const keyValue = (key) => (key ? `${key.vk},${key.ctrl ? 1 : 0},${key.shift ? 1 : 0},${key.alt ? 1 : 0}` : '0,0,0,0');
const sameKey = (a, b) => Boolean(a && b && a.vk === b.vk && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt);

function readSection(text, section) {
  const values = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) { current = header[1].toLowerCase(); continue; }
    if (current !== section.toLowerCase()) continue;
    const eq = line.indexOf('=');
    if (eq > 0) values[line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim();
  }
  return values;
}

async function readText(file, utf16) {
  try {
    const bytes = await fs.readFile(file);
    if (utf16 || (bytes[0] === 0xff && bytes[1] === 0xfe)) return bytes.toString('utf16le').replace(/^﻿/, '');
    return bytes.toString('utf8').replace(/^﻿/, '');
  } catch {
    return null;
  }
}

/**
 * @returns {Promise<{installed: object, keys: {menu: object, recovery: object|null, snapshot: object|null, lookSwap: object|null}, custom: {menu: boolean}}>}
 */
async function readShortcuts(exeDir) {
  const folder = path.join(exeDir, 'OptiShade');
  const ini = await readText(path.join(folder, 'OptiShade.ini'), false);
  if (ini === null) throw new Error(t('OptiShade’s settings file isn’t in this game. Use Check files in the Library.'));
  const installed = parseKey(readSection(ini, 'Menu').key) || { vk: 0x2d, ctrl: false, shift: false, alt: false };
  const prefs = readSection((await readText(path.join(folder, 'OptiShadePrefs.ini'), true)) || '', 'Keys');
  const chosenMenu = parseKey(prefs.menu);
  const keys = {
    menu: chosenMenu || installed,
    recovery: 'recovery' in prefs ? parseKey(prefs.recovery) : DEFAULTS.recovery,
    snapshot: parseKey(prefs.snapshot),
    lookSwap: parseKey(prefs.lookswap),
    neural: parseKey(prefs.neural),
    frameGen: parseKey(prefs.framegen),
    fps: parseKey(prefs.fps),
    fpsCycle: parseKey(prefs.fpscycle),
    navigation: parseKey(prefs.navigation),
  };
  return { installed, keys, custom: { menu: Boolean(chosenMenu) } };
}

/** Problems with a set of shortcuts: unusable keys, or two sharing one. Empty when fine. */
function checkShortcuts(keys) {
  const problems = [];
  if (!keys.menu) problems.push(t('The menu needs a key.'));
  for (const name of NAMES) {
    const key = keys[name];
    if (!key) continue;
    if (isJoystickButton(key.vk)) continue;
    if (!Number.isInteger(key.vk) || key.vk < 1 || key.vk > 254 || NOT_A_KEY.has(key.vk)) problems.push(t("{shortcut}: that key can't be used.", { shortcut: ENTRY[name] }));
  }
  for (let i = 0; i < NAMES.length; i += 1) {
    for (let j = i + 1; j < NAMES.length; j += 1) {
      if (sameKey(keys[NAMES[i]], keys[NAMES[j]])) problems.push(t('{first} and {second} use the same key.', { first: ENTRY[NAMES[i]], second: ENTRY[NAMES[j]] }));
    }
  }
  return problems;
}

/** Writes the user's shortcuts into OptiShadePrefs.ini [Keys], keeping everything else in the file. */
async function writeShortcuts(exeDir, keys) {
  const problems = checkShortcuts(keys);
  if (problems.length) throw new Error(problems.join(' '));
  const { installed } = await readShortcuts(exeDir);
  const file = path.join(exeDir, 'OptiShade', 'OptiShadePrefs.ini');
  const text = (await readText(file, true)) ?? '; Your OptiShade menu choices: colours, size, keys and look hot-swap.\r\n';
  const values = {
    // The install's own menu key isn't repeated here, so a later install's choice still applies.
    Menu: sameKey(keys.menu, installed) ? null : keyValue(keys.menu),
    Recovery: keyValue(keys.recovery),
    Snapshot: keyValue(keys.snapshot),
    LookSwap: keyValue(keys.lookSwap),
    Neural: keyValue(keys.neural),
    FrameGen: keyValue(keys.frameGen),
    Fps: keyValue(keys.fps),
    FpsCycle: keyValue(keys.fpsCycle),
    Navigation: keyValue(keys.navigation),
  };
  await fs.writeFile(file, setSection(text, 'Keys', values));
}

// Sets keys in one section of the menu's UTF-16 INI text, keeping everything else; a null value removes the key.
function setSection(text, section, values) {
  const lines = text.split(/\r?\n/);
  const header = new RegExp(`^\\s*\\[${section}\\]\\s*$`, 'i');
  let start = lines.findIndex((line) => header.test(line));
  if (start < 0) {
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push(`[${section}]`);
    start = lines.length - 1;
  }
  let end = lines.findIndex((line, i) => i > start && /^\s*\[.+\]\s*$/.test(line));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end).filter((line) => {
    const name = line.split('=')[0].trim().toLowerCase();
    return !Object.keys(values).some((key) => key.toLowerCase() === name);
  });
  for (const [name, value] of Object.entries(values)) if (value !== null) body.push(`${name}=${value}`);
  const next = [...lines.slice(0, start + 1), ...body.filter((line, i) => line !== '' || i < body.length - 1), ...lines.slice(end)];
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${next.join('\r\n').replace(/(\r\n)*$/, '')}\r\n`, 'utf16le')]);
}

const { normaliseLanguage, t } = require('@optishade/i18n');

/** The in-game menu's language, in OptiShadePrefs.ini [Appearance] Language (the menu only reads it). */
async function readMenuLanguage(exeDir) {
  const text = await readText(path.join(exeDir, 'OptiShade', 'OptiShadePrefs.ini'), true);
  return normaliseLanguage(readSection(text || '', 'Appearance').language);
}

/** Sets the in-game menu's language. Only for a language on OptiShade's list; the folder must already be OptiShade's. */
async function writeMenuLanguage(exeDir, code) {
  const folder = path.join(exeDir, 'OptiShade');
  if (!(await fs.stat(folder).then((stat) => stat.isDirectory()).catch(() => false))) throw new Error(t("OptiShade isn't in this game."));
  const file = path.join(folder, 'OptiShadePrefs.ini');
  const text = (await readText(file, true)) ?? '; Your OptiShade menu choices: colours, size, keys and look hot-swap.\r\n';
  await fs.writeFile(file, setSection(text, 'Appearance', { Language: normaliseLanguage(code) }));
}

/**
 * "Start with neural rendering on", in OptiShadePrefs.ini [Neural] StartOn (the in-game menu's Settings and the
 * launcher both set it). True or false, or null when the game has no choice saved yet.
 */
async function readNeuralAtStart(exeDir) {
  const text = await readText(path.join(exeDir, 'OptiShade', 'OptiShadePrefs.ini'), true);
  const value = readSection(text || '', 'Neural').starton;
  return value === undefined ? null : value === '1';
}

/** Sets "Start with neural rendering on" for one game; the folder must already be OptiShade's. */
async function writeNeuralAtStart(exeDir, on) {
  const folder = path.join(exeDir, 'OptiShade');
  if (!(await fs.stat(folder).then((stat) => stat.isDirectory()).catch(() => false))) throw new Error(t("OptiShade isn't in this game."));
  const file = path.join(folder, 'OptiShadePrefs.ini');
  const text = (await readText(file, true)) ?? '; Your OptiShade menu choices: colours, size, keys and look hot-swap.\r\n';
  await fs.writeFile(file, setSection(text, 'Neural', { StartOn: on === true ? '1' : '0' }));
}

/**
 * "Run the benchmark next time this game starts": OptiShadePrefs.ini [Benchmark] RunAtStart=<goal 0..2>. The in-game
 * menu reads it once at the start and removes it before the run. null when nothing is asked for.
 */
async function readBenchmarkAtStart(exeDir) {
  const text = await readText(path.join(exeDir, 'OptiShade', 'OptiShadePrefs.ini'), true);
  const value = readSection(text || '', 'Benchmark').runatstart;
  return /^[0-2]$/.test(value || '') ? Number(value) : null;
}

/** Asks for the benchmark at the game's next start (goal 0..2), or takes the request back (null). */
async function writeBenchmarkAtStart(exeDir, goal) {
  const folder = path.join(exeDir, 'OptiShade');
  if (!(await fs.stat(folder).then((stat) => stat.isDirectory()).catch(() => false))) throw new Error(t("OptiShade isn't in this game."));
  const file = path.join(folder, 'OptiShadePrefs.ini');
  const text = (await readText(file, true)) ?? '; Your OptiShade menu choices: colours, size, keys and look hot-swap.\r\n';
  await fs.writeFile(file, setSection(text, 'Benchmark', { RunAtStart: goal === null ? null : String(Math.max(0, Math.min(2, Number(goal) || 0))) }));
}

module.exports = { readShortcuts, writeShortcuts, checkShortcuts, readMenuLanguage, writeMenuLanguage, readNeuralAtStart, writeNeuralAtStart, readBenchmarkAtStart, writeBenchmarkAtStart, SHORTCUT_DEFAULTS: DEFAULTS };
