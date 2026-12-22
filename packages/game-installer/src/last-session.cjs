'use strict';

// What went wrong the last time a game ran with OptiShade, from Fusion Engine's own log (OptiShade\Fusion.log,
// written fresh at each start). Read when Play is pressed, so the next start can be told about it before it
// happens again: a start that showed no frames (a black screen), the graphics card lost, NVIDIA Smooth Motion in
// the way, or NVIDIA's frame generation catching a crash. Only the log's last part is read.

const fs = require('node:fs/promises');
const path = require('node:path');
const { t, tn } = require('@optishade/i18n');

const TAIL_BYTES = 512 * 1024;
const PATTERNS = {
  // Fusion Engine's stall record (no frame for 15 seconds with the game in front).
  stalled: /No frame shown for (\d+) seconds with the game in front/i,
  smoothMotion: /NVIDIA Smooth Motion is on for this game/i,
  fgGpuLost: /Frame generation is off from now on: the GPU was lost/i,
  nrGpuLost: /Neural rendering is off from now on: the GPU was lost/i,
  streamlineCrash: /writeMiniDump\] Exception detected/i,
};
// What the game drew with (Fusion Engine says it at the start, and again if it changes): the last one counts.
const DRAWS_WITH = /The game draws with (DirectX 11|DirectX 12|Vulkan)/g;
const DRAWS_WITH_ANY = /The game draws with /;
const API_IDS = { 'DirectX 11': 'dx11', 'DirectX 12': 'dx12', Vulkan: 'vulkan' };
const API_NAMES = { dx11: 'DirectX 11', dx12: 'DirectX 12', vulkan: 'Vulkan' };

async function tail(file) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size, mtime } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return { text: buffer.toString('utf8'), at: mtime };
  } finally {
    await handle.close();
  }
}

// Long enough that a start still going on isn't called stuck.
const START_STUCK_MS = 45_000;
const SAME_START_MS = 10 * 60_000;

/**
 * The game's first DirectX call is the last thing Image Effects wrote at the last start: the game froze there, before
 * any picture (a start that works makes its graphics device within a second of it).
 * @returns {Promise<boolean>} false without that log, or while the start may still be going on
 */
async function stoppedAtFirstCall(exeDir, now = Date.now()) {
  const log = await tail(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'));
  if (!log || now - log.at.getTime() < START_STUCK_MS) return false;
  // The same start as Fusion Engine's log: an older one (Image Effects taken out since) says nothing about it.
  const fusion = await tail(path.join(exeDir, 'OptiShade', 'Fusion.log'));
  if (fusion && (DRAWS_WITH_ANY.test(fusion.text) || Math.abs(fusion.at - log.at) > SAME_START_MS)) return false;
  return (log.text.match(/Redirecting CreateDXGIFactory/g) || []).length === 1 && /Redirecting CreateDXGIFactory\d?\([^\r\n]*\s*$/.test(log.text) && !/Redirecting D3D1[0-2]\w*CreateDevice/.test(log.text);
}

// Seconds since midnight of a log line's "[hh:mm:ss.ffffff]" time, or null.
function secondsOf(line) {
  const time = /^﻿?\s*\[(\d{2}):(\d{2}):(\d{2})/.exec(line);
  return time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : null;
}

// Did the log go on for a minute or more after the stall line (frames came back)?
function recovered(text, at) {
  const lines = text.slice(text.lastIndexOf('\n', at) + 1).split(/\r?\n/); // from the start of the stall's line
  const start = secondsOf(lines[0]);
  if (start === null) return false;
  for (let i = lines.length - 1; i > 0; i -= 1) {
    const time = secondsOf(lines[i]);
    if (time === null) continue;
    return (time - start + 86400) % 86400 >= 60;
  }
  return false;
}

/**
 * @param {string} exeDir the game's folder (where OptiShade's folder is)
 * @returns {Promise<{at: string, problems: string[], stalledSeconds: number|null}|null>} null without a log
 */
async function readLastSession(exeDir) {
  const log = await tail(path.join(exeDir, 'OptiShade', 'Fusion.log'));
  if (!log) return null;
  const problems = Object.entries(PATTERNS).filter(([, pattern]) => pattern.test(log.text)).map(([name]) => name);
  const stalled = PATTERNS.stalled.exec(log.text);
  // A wait the game came back from (a long load) isn't a black start: the log goes on for a minute or more after it.
  if (stalled && recovered(log.text, stalled.index)) problems.splice(problems.indexOf('stalled'), 1);
  if (await stoppedAtFirstCall(exeDir)) problems.push('stoppedAtStart');
  const drawn = [...log.text.matchAll(DRAWS_WITH)].pop();
  return { at: log.at.toISOString(), problems, stalledSeconds: stalled && problems.includes('stalled') ? Number(stalled[1]) : null, drewWith: drawn ? API_IDS[drawn[1]] : null };
}

// The API an install was made for, from its record ("DirectX 11", "dx11"...), as an id.
function apiId(value) {
  const text = String(value || '').toLowerCase();
  if (/vulkan/.test(text)) return 'vulkan';
  if (/12/.test(text)) return 'dx12';
  if (/11/.test(text)) return 'dx11';
  return null;
}

/**
 * The notice shown before the next start, or null when nothing needs saying.
 * @param {{name: string, last: object|null, seen?: string|null, installedAt?: string|null, hags?: string|null, usesFrameGeneration?: boolean, hagsSeen?: boolean}} input
 *   seen: when the user last went past a notice for this game; installedAt: the install the log must be newer than;
 *   hagsSeen, smoothSeen: the GPU scheduling or Smooth Motion line was already shown for this game (said once: a
 *   player who uses Smooth Motion happily isn't asked before every start)
 */
function startNotice({ name, last, seen = null, installedAt = null, hags = null, usesFrameGeneration = false, hagsSeen = false, smoothSeen = false, installedApi = null }) {
  const lines = [];
  const fresh = last && (!seen || Date.parse(last.at) > Date.parse(seen)) && (!installedAt || Date.parse(last.at) >= Date.parse(installedAt));
  const had = (problem) => Boolean(fresh && last.problems.includes(problem));
  // The game drew with another API than OptiShade was set up for (its DirectX version is a setting in the game):
  // OptiShade's files for the other one can keep it from loading. First, since it explains the rest.
  const madeFor = apiId(installedApi);
  if (fresh && last.drewWith && madeFor && last.drewWith !== madeFor) {
    lines.push({ id: 'api-changed', text: t('{game} ran in {api} last time, but OptiShade is set up for {madeFor} there. Set it up for {api} before you start, or the game may not load.', { game: name, api: API_NAMES[last.drewWith], madeFor: API_NAMES[madeFor] }), fix: 'api', api: last.drewWith });
  }
  if (had('stalled') && had('smoothMotion')) lines.push({ id: 'stalled-smooth-motion', text: tn('Last time {game} showed no picture for {count} seconds with NVIDIA Smooth Motion on. Block Smooth Motion for this game on the Driver settings page, then start it.', 'Last time {game} showed no picture for {count} seconds with NVIDIA Smooth Motion on. Block Smooth Motion for this game on the Driver settings page, then start it.', last.stalledSeconds, { game: name }), fix: 'nvidia' });
  else if (had('stalled')) lines.push({ id: 'stalled', text: tn('Last time {game} showed no picture for {count} seconds. If the screen was black, start it once without OptiShade to see if OptiShade is the cause, and send your logs from Help.', 'Last time {game} showed no picture for {count} seconds. If the screen was black, start it once without OptiShade to see if OptiShade is the cause, and send your logs from Help.', last.stalledSeconds, { game: name }), fix: 'without' });
  else if (had('stoppedAtStart')) lines.push({ id: 'stopped-at-start', text: t('Last time {game} stopped before it showed a picture. Restart your PC first, so no stuck copy of it is left. If it happens again, start it once without OptiShade to see if OptiShade is the cause, and send your logs from Help.', { game: name }), fix: 'without' });
  else if (had('smoothMotion') && !smoothSeen) lines.push({ id: 'smooth-motion', text: t('NVIDIA Smooth Motion was on in {game} last time. With OptiShade it can leave the screen black while the sound plays. If that happens, block it on the Driver settings page.', { game: name }), fix: 'nvidia' });
  if (had('nrGpuLost')) lines.push({ id: 'nr-gpu-lost', text: t('The graphics card stopped responding while neural rendering ran, so OptiShade turned neural rendering off for this game. Turn it back on in the menu whenever you like. A lower strength or the power guard puts less load on the card.') });
  if (had('fgGpuLost')) lines.push({ id: 'fg-gpu-lost', text: t('The graphics card stopped responding while frame generation ran, so OptiShade turned it off for this game. To try again, turn it on in the menu at 2x first.') });
  if (had('streamlineCrash') && !had('stalled')) lines.push({ id: 'streamline-crash', text: t('The game crashed last time, and NVIDIA Streamline saved a crash dump. If it happens again, send your logs from Help with crash dumps ticked.') });
  // Windows' GPU scheduling: frame generation needs it. Said once for each game, until it is turned on.
  if (hags === 'off' && usesFrameGeneration && !hagsSeen) lines.push({ id: 'hags-off', text: t('Hardware-accelerated GPU scheduling is off in Windows, and frame generation needs it. Turn it on in Settings > System > Display > Graphics > Change default graphics settings, then restart your PC.') });
  return lines.length ? { lines, at: last?.at || null } : null;
}

module.exports = { readLastSession, stoppedAtFirstCall, startNotice, LAST_SESSION_PATTERNS: PATTERNS };
