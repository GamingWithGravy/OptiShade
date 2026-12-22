'use strict';

// One game's NVIDIA driver settings (DLSS presets, frame limit, power mode), changed through
// "OptiShade NVIDIA Settings.exe", which uses NVIDIA's own driver interface. Run only when the
// user opens or saves the NVIDIA settings page, or removes OptiShade. What each setting was
// before OptiShade changed it is kept, so it can be put back. If the driver only lets an
// administrator save, Windows shows its own prompt.

const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { t } = require('@optishade/i18n');

const LATEST = 0x00ffffff;
const PRESETS = {
  sr: { override: 'srOverride', preset: 'srPreset', values: { latest: LATEST, J: 10, K: 11, L: 12, M: 13 } },
  rr: { override: 'rrOverride', preset: 'rrPreset', values: { latest: LATEST, D: 4, E: 5 } },
  fg: { override: 'fgOverride', preset: 'fgPreset', values: { latest: LATEST, A: 1, B: 2, C: 3 } },
};
const POWER = { adaptive: 0, max: 1, optimal: 5 };
// Every choice the page can send: the ones choicesFrom() and pairsFrom() know.
const CHOICES = Object.freeze([...Object.keys(PRESETS), 'maxFps', 'smoothMotion', 'powerMode']);
const NEEDS_ADMIN = 3;
const DECLINED = 4;

/** What the page shows, from the driver's values: a choice name, or the raw value when it's another one. */
function choicesFrom(values) {
  const out = {};
  for (const [id, item] of Object.entries(PRESETS)) {
    const on = values[item.override];
    const preset = values[item.preset];
    if (!preset?.own || !preset.value) out[id] = 'default';
    else out[id] = Object.entries(item.values).find(([, value]) => value === preset.value)?.[0] || `other:${preset.value}`;
    if (out[id] !== 'default' && on?.own && on.value === 0) out[id] = 'default';
  }
  out.maxFps = values.maxFps?.own && values.maxFps.value ? String(values.maxFps.value) : 'default';
  // NVIDIA Smooth Motion is kept out of this game the way NVIDIA keeps it out of programs it mustn't run in: no
  // graphics API allowed for it. With OptiShade in the game it left the screen black for many players.
  out.smoothMotion = values.smoothMotionApis?.own && values.smoothMotionApis.value === 0 ? 'blocked' : 'default';
  out.powerMode = values.powerMode?.own ? Object.entries(POWER).find(([, value]) => value === values.powerMode.value)?.[0] || `other:${values.powerMode.value}` : 'default';
  return out;
}

/** The driver settings a set of choices means: [['srPreset', '11'], ...]. Throws on anything else. */
function pairsFrom(choices, current = {}) {
  const pairs = [];
  for (const [id, item] of Object.entries(PRESETS)) {
    const choice = choices[id];
    if (choice === undefined || choice === current[id]) continue;
    if (choice === 'default') pairs.push([item.override, 'default'], [item.preset, 'default']);
    else if (Object.hasOwn(item.values, choice)) pairs.push([item.override, '1'], [item.preset, String(item.values[choice])]);
    else throw new Error(t('Unknown DLSS preset.'));
  }
  if (choices.maxFps !== undefined && choices.maxFps !== current.maxFps) {
    const fps = choices.maxFps === 'default' ? null : Number(choices.maxFps);
    if (fps !== null && !(Number.isInteger(fps) && fps >= 20 && fps <= 1000)) throw new Error(t('The frame limit can be {min} to {max}, or off.', { min: 20, max: 1000 }));
    pairs.push(['maxFps', fps === null ? 'default' : String(fps)]);
  }
  if (choices.smoothMotion !== undefined && choices.smoothMotion !== current.smoothMotion) {
    if (!['default', 'blocked'].includes(choices.smoothMotion)) throw new Error(t('Unknown Smooth Motion choice.'));
    pairs.push(['smoothMotionApis', choices.smoothMotion === 'blocked' ? '0' : 'default']);
  }
  if (choices.powerMode !== undefined && choices.powerMode !== current.powerMode) {
    if (choices.powerMode !== 'default' && !Object.hasOwn(POWER, choices.powerMode)) throw new Error(t('Unknown power mode.'));
    pairs.push(['powerMode', choices.powerMode === 'default' ? 'default' : String(POWER[choices.powerMode])]);
  }
  return pairs;
}

function runHelper(helperPath, args) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(helperPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 90_000);
    child.stdout.on('data', (chunk) => { if (out.length < 256 * 1024) out += chunk; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: 1, out: '', error }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

function parse(text) {
  try { return JSON.parse(String(text).trim().split('\n').pop()); } catch { return null; }
}

function createNvidiaSettings({ helperPath, recordFile, tempDir, run = (args) => runHelper(helperPath, args), available = () => fsSync.existsSync(helperPath) }) {
  async function records() {
    const value = await fs.readFile(recordFile, 'utf8').then(JSON.parse).catch(() => ({}));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  async function save(value) {
    await fs.mkdir(path.dirname(recordFile), { recursive: true });
    if (Object.keys(value).length) await fs.writeFile(recordFile, `${JSON.stringify(value, null, 2)}\n`);
    else await fs.rm(recordFile, { force: true });
  }
  const keyOf = (exe) => path.win32.normalize(exe).toLowerCase();

  function check(result) {
    if (result.error?.code === 'ENOENT' || !available()) throw new Error(t("OptiShade's driver settings helper is missing. If your antivirus removed it, allow it, then install OptiShade again."));
    const answer = parse(result.out);
    if (!answer?.ok) throw Object.assign(new Error(answer?.error || t("The NVIDIA driver didn't answer.")), { code: result.code });
    return answer;
  }

  // If the driver wants an administrator, asks through Windows' own prompt.
  const apply = (args) => withAdmin(['apply', ...args]);
  async function withAdmin(args) {
    const first = await run(args);
    if (first.code !== NEEDS_ADMIN) return check(first);
    await fs.mkdir(tempDir, { recursive: true });
    const outFile = path.join(tempDir, `nvidia-settings-${process.pid}-${Date.now()}.json`);
    try {
      const second = await run(['elevated', outFile, ...args]);
      if (second.code === DECLINED) throw new Error(t("Windows' administrator prompt was declined, so nothing was changed."));
      return check({ code: second.code, out: await fs.readFile(outFile, 'utf8').catch(() => second.out) });
    } finally {
      await fs.rm(outFile, { force: true }).catch(() => {});
    }
  }

  async function read(exe) {
    const answer = check(await run(['read', exe]));
    const record = (await records())[keyOf(exe)] || null;
    const choices = choicesFrom(answer.values);
    // Smooth Motion as the game gets it (its own setting, or the one for every game) and not kept out by OptiShade;
    // and whether OptiShade is what turned it off here (put back on removal).
    const smoothMotionOn = Boolean(answer.values?.smoothMotion?.known && answer.values.smoothMotion.value !== 0 && choices.smoothMotion !== 'blocked');
    const smoothMotionOffByOptiShade = Boolean(record && record.before.smoothMotionApis !== undefined && choices.smoothMotion === 'blocked');
    return { profile: answer.profile, driver: answer.driver ? `${Math.floor(answer.driver / 100)}.${String(answer.driver % 100).padStart(2, '0')}` : null, choices, values: answer.values, smoothMotionOn, smoothMotionOffByOptiShade, changed: record ? { at: record.at, keys: Object.keys(record.before) } : null };
  }

  /** Saves the user's choices for one game and checks them with a fresh read. */
  async function change({ exe, name, choices }) {
    const now = await read(exe);
    const pairs = pairsFrom(choices, now.choices);
    if (!pairs.length) return { ...now, saved: false };
    const answer = await apply([exe, `OptiShade - ${name}`.slice(0, 120), ...pairs.map(([key, value]) => `${key}=${value}`)]);
    const done = answer.games[0];
    const all = await records();
    const record = all[keyOf(exe)] || { exe, name, created: done.created, before: {} };
    // Only what it was before OptiShade's first change is kept.
    for (const [key] of pairs) {
      if (record.before[key] === undefined) record.before[key] = done.before[key]?.own ? String(done.before[key].value) : 'default';
    }
    record.name = name;
    record.at = new Date().toISOString();
    all[keyOf(exe)] = record;
    await save(all);
    const after = await read(exe);
    const wrong = pairs.filter(([key, value]) => (value === 'default' ? after.values[key]?.own && after.values[key].value !== now.values[key]?.value : after.values[key]?.value !== Number(value)));
    if (wrong.length) throw new Error(t('The driver saved the settings but reads back something different. Check this game in the NVIDIA App.'));
    return { ...after, saved: true };
  }

  /** Puts back what each game had before OptiShade changed it. exes: some games, or every one. */
  async function restore(exes = null) {
    const all = await records();
    const keys = exes ? exes.map(keyOf).filter((key) => all[key]) : Object.keys(all);
    if (!keys.length) return { restored: [] };
    const args = [];
    for (const key of keys) {
      const record = all[key];
      if (args.length) args.push('+');
      args.push(record.exe, `OptiShade - ${record.name}`.slice(0, 120), ...Object.entries(record.before).map(([id, value]) => `${id}=${value}`), ...(record.created ? ['profile=forget'] : []));
    }
    await apply(args);
    for (const key of keys) delete all[key];
    await save(all);
    return { restored: keys.length };
  }

  return {
    read,
    change,
    restore,
    available,
    list: async () => Object.values(await records()).map(({ exe, name, at }) => ({ exe, name, at })),
    power: async () => check(await run(['power'])).cards,
    /** The card's own power limit (watts, or null for its default). Lower than its default only; lasts until the PC restarts. */
    setPowerLimit: async (index, watts) => {
      const card = check(await run(['power'])).cards.find((item) => item.index === Number(index));
      if (!card) throw new Error(t("That card wasn't found."));
      if (watts !== null && !(Number.isInteger(watts) && watts >= card.min && watts <= card.default)) throw new Error(t("This card's limit can be {min} to {max} W.", { min: card.min, max: card.default }));
      await withAdmin(['limit', String(card.index), watts === null || watts === card.default ? 'default' : String(watts)]);
      const now = check(await run(['power'])).cards;
      if (now.find((item) => item.index === card.index)?.limit !== (watts ?? card.default)) throw new Error(t('The driver kept another limit. Another tool may be setting it.'));
      return now;
    },
  };
}

module.exports = { createNvidiaSettings, choicesFrom, pairsFrom, CHOICES };
