'use strict';

// Troubleshooter report: checks every game OptiShade is installed in and writes
// a plain-text report on this PC. It reads only (receipts, the game's OptiShade
// folder, OptiShade's logs) and sends nothing anywhere. The user's profile
// folder is written as %USERPROFILE% so a report can be shared privately.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const i18n = require('@optishade/i18n');
const crashWhere = require('./crash-where.cjs');

// Marks text for translation where it's written; it is translated with t() where it's shown.
const N_ = (text) => text;

// A saved report is for whoever helps: English unless the caller asks for another language.
const ENGLISH = i18n.createTranslator(i18n.DEFAULT_LANGUAGE);

const LOG_TAIL_BYTES = 64 * 1024;
const LOG_HEAD_BYTES = 16 * 1024;

// DLSS Swapper keeps each DLL it swaps as "<file>.dlsss" beside it; it looks through the whole game folder, OptiShade's
// own DLSS copies (OptiShade\NVIDIA) included. Looked for a few folders down, with a limit on how much is read.
const SWAPPER_DEPTH = 4;
const SWAPPER_ENTRIES = 20000;
async function findDlssSwapper(root) {
  const found = [];
  let read = 0;
  async function walk(dir, depth) {
    if (depth > SWAPPER_DEPTH || read > SWAPPER_ENTRIES || found.length >= 10) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    read += entries.length;
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isFile() && /\.dll\.dlsss$/i.test(entry.name)) found.push(path.relative(root, full).split(path.sep).join('/'));
      else if (entry.isDirectory()) await walk(full, depth + 1);
    }
  }
  await walk(root, 0);
  return found;
}
const LOG_LINES = 40;
// Fusion Engine marks its own errors with [E].
const ERROR_LINE = /\] \[E\] |\|\s*ERROR\s*\||\berror\b|\bfailed\b|\bexception\b/i;
// The neural rendering search in OptiShade's DLSS folder (before 1.0.14): it goes on to the next folder.
// 87A0001: the game's window was hidden, which is not an error.
// The neural rendering feed's question about feature 18: the library has no answer, on any PC.
// Lines logged as errors that aren't ones: the effects runtime's SteamVR dashboard with another VR runtime (Virtual
// Desktop), NVIDIA's DLSS query in a game that has none, the FSR 4 model hook on a card that doesn't run FSR 4, and the
// neural feed trying one way of sharing a picture before the other that works.
const IGNORED_ERROR = /NR compatibility: equivalent|NGX feature requirements: (feature 18|SuperSampling)|present result: 87A0001|ignored when delivered via a <meta>|DEBUG\s*\||, middle error [\d.]+%|Check done: \d+ pictures copied, \d+ left out, 0 failed|Failed to create VR dashboard overlay because SteamVR is not loaded|FSR4ModelSelection::Hook Couldn't hook model selection|path failed at .*trying the other direction|IDirectInput8\w*::CreateDevice failed/i;
// The game's own Streamline messages, which Fusion Engine copies into its log: the game's, not OptiShade's.
const GAME_STREAMLINE = /streamlineLogCallback/i;
// Fusion Engine's own line when NVIDIA's driver frame generation is on for the game.
// ...and when the GPU was lost while frame generation ran.
const FG_GPU_LOST = /Frame generation is off from now on: the GPU was lost/i;
const NR_GPU_LOST = /Neural rendering is off from now on: the GPU was lost/i;
// NVIDIA's frame generation (Streamline) caught a crash on its own thread and wrote a dump; it can repeat for as long as the game is frozen.
const STREAMLINE_CRASH = /^\uFEFF?\[(\S+)\].*writeMiniDump\] Exception detected.*?mini-dump '([^']+)/i;
const SMOOTH_MOTION = /NVIDIA Smooth Motion is on for this game/i;
// NVIDIA's frame generation asked for in a game running DirectX 11 (Streamline says so when it starts).
const FG_DX11 = /sl\.dlss_g is not supported on D3D11/i;
// Fusion Engine's DirectX 11 upscaler bridge failing frame after frame: the game's picture isn't made, the world goes black.
const DX11_BRIDGE_FAILING = /Can't process Dx11 textures/i;
// Streamline's own warning when the game has more graphics memory than Windows lets it have; and its numbers.
const OVER_BUDGET = /Exceeded VRAM budget|more than allowed by the VRAM budget/i;
// The game's DLSS refusing frame after frame (before 1.0.149 the picture could go dark: no fallback).
const DLSS_FAILURE = /_EvaluateFeature result: BAD0000[0-9A-F]/i;
// The menu's five-minute graphics memory line. The first ones are the loading screen, a few hundred MB, so a flight
// with flat memory looked as if it climbed by 9 GB: what counts is from the most it had 10 to 30 minutes in, to the
// middle of its last three readings.
const MEMORY_OVER_TIME = /Graphics memory over time: (\d+) MB \(([+-]\d+) MB since the first\), budget (\d+) MB, neural rendering (on|off), (\d+) min in/;
function memoryGrowthOf(lines) {
  let readings = [];
  for (const line of lines) {
    const match = MEMORY_OVER_TIME.exec(line);
    if (!match) continue;
    const reading = { used: Number(match[1]), budget: Number(match[3]), neural: match[4] === 'on', minutes: Number(match[5]) };
    if (reading.minutes === 0) readings = []; // a new start of the game
    readings.push(reading);
  }
  if (readings.length < 2) return null;
  const last = readings[readings.length - 1];
  const settled = readings.filter((item) => item !== last && item.minutes >= 10 && item.minutes <= 30).sort((a, b) => b.used - a.used)[0];
  const from = settled || readings[0];
  const end = settled ? readings.slice(-3).map((item) => item.used).sort((a, b) => a - b)[1] : last.used;
  return { ...last, used: end, grew: end - from.used, minutes: last.minutes - from.minutes };
}
// The game's picture is HDR (HDR10 or scRGB): from the neural feed, the tone mapper's diagnostics or the colour space the
// game asked Windows for (1: scRGB, 12: HDR10). The last one said counts. A 10-bit picture alone says nothing: Microsoft
// Flight Simulator uses one in SDR too.
const COLOUR_SPACE = /swapchain colour space: (\S+)|colour space (HDR10) PQ|SetColorSpace1\([^)]*ColorSpace = (\d+)\)/i;
function hdrOutput(lines) {
  let hdr = false;
  for (const line of lines) {
    const found = COLOUR_SPACE.exec(line);
    if (found) hdr = found[1] ? /^PQ$/i.test(found[1]) : found[2] ? true : ['1', '12'].includes(found[3]);
  }
  return hdr;
}
// VSync forced on for the game in NVIDIA's driver (Streamline reports it against the game's own setting).
const VSYNC_FORCED = /DRS VSync mode=0x[0-9a-f]+ \(Force ON\)/i;
// The game's VSync at half the refresh rate while frame generation runs.
const VSYNC_HALF = /VSync interval 2 not supported with FG/i;
// Programs that put themselves into the game (the effects runtime names their files as they load).
const HOOKS = [
  { id: 'nahimic', name: 'Nahimic', match: /A-Volute|Nahimic/i },
  { id: 'rtss', name: 'RivaTuner Statistics Server (RTSS)', match: /RTSSHooks64|RTSSHooks\.dll/i },
  { id: 'obs', name: 'OBS Studio', match: /graphics-hook(64|32)\.dll/i },
  { id: 'discord', name: 'Discord overlay', match: /DiscordHook(64)?\.dll/i },
  { id: 'overwolf', name: 'Overwolf', match: /ow-graphics|OWClient|overwolf/i },
];
// The neural feed's crash note names the file the game fell in: a program that draws over games, by that file.
const CRASHED_IN = /### CRASH RECORDED ###.*? in ([A-Za-z]:\\[^;]+?\.dll)/i;
const OVERLAYS = [
  { name: 'ASUS GPU Tweak III', match: /\\GTIII-OSD(64)?\.dll$/i },
  { name: 'MSI Afterburner / RivaTuner Statistics Server (RTSS)', match: /\\RTSSHooks(64)?\.dll$/i },
  { name: 'Nahimic', match: /A-Volute|Nahimic/i },
  { name: 'Discord', match: /\\DiscordHook(64)?\.dll$/i },
  { name: 'Overwolf', match: /\\ow-graphics|\\OWClient/i },
  { name: 'OBS Studio', match: /\\graphics-hook(64|32)\.dll$/i },
];
// Fusion Engine's own line (1.0.149+): once each time the game goes over, at most once a minute.
const OWN_OVER_BUDGET = /Graphics memory over the game's limit: (\d+) MB of (\d+) MB/;
const OVER_BUDGET_MB = /Allocated ([\d.]+)MB which is more than allowed by the VRAM budget ([\d.]+)MB/i;

// The RTX 20 and 30 frame generation package's newest log: the reasons it gives for leaving frame generation off.
async function frameCompatNotes(exeDir) {
  const folder = path.join(exeDir, 'OptiShade', 'Plugins', 'dlssg_sm86', 'logs');
  let newest = null;
  for (const name of await fs.readdir(folder).catch(() => [])) {
    const stat = await fs.stat(path.join(folder, name)).catch(() => null);
    if (stat?.isFile() && (!newest || stat.mtimeMs > newest.at)) newest = { name, at: stat.mtimeMs };
  }
  if (!newest) return { log: false };
  // The last game start only: an earlier one's refusal (before Update put NVIDIA's newer file in) isn't today's.
  const lines = ((await logTail(path.join(folder, newest.name))) || { lines: [] }).lines;
  const start = lines.map((line) => /"event":"log_session"/.test(line)).lastIndexOf(true);
  const last = lines.slice(Math.max(0, start));
  const text = last.join('\n');
  return {
    log: true,
    // Fusion Engine itself is recognised as one ("kind":"optiscaler"): not another mod.
    otherMod: last.some((line) => /foreign_fg_mod/i.test(line) && !/"kind":"optiscaler"/i.test(line)),
    hagsOff: /fg_gate_hags_disabled/i.test(text),
    oldRuntime: /game_runtime_generation/i.test(text) && /frame_generation_not_enabled/i.test(text),
  };
}

// The colour space is said once, as the game sets its picture up: in a long log that's neither in its first lines nor its
// last ones, so the whole log is read for it.
const WHOLE_LOG_BYTES = 32 * 1024 * 1024;
async function hdrInLog(file, tail) {
  if (tail.size <= LOG_TAIL_BYTES || tail.size > WHOLE_LOG_BYTES) return hdrOutput([...(tail.size > LOG_TAIL_BYTES ? tail.head : []), ...tail.lines]);
  const text = await fs.readFile(file, 'utf8').catch(() => null);
  return hdrOutput(text === null ? tail.lines : text.split(/\r?\n/));
}

async function logTail(file) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').split(/\r?\n/).filter(Boolean);
    if (size > length) lines.shift(); // first line may be cut
    // The start of a long log too: what went wrong as the game started is only said there.
    const first = Buffer.alloc(Math.min(size, LOG_HEAD_BYTES));
    await handle.read(first, 0, first.length, 0);
    return { size, lines, head: first.toString('utf8').split(/\r?\n/) };
  } finally {
    await handle.close();
  }
}

// The effects runtime writes an entry's level once, at its first line; the lines under it (a compiler's messages) carry
// none. Those under a warning are warnings: an effect that compiled with a message in it works, whatever the message
// calls itself.
// NVIDIA's own DLSS file (part of its driver) wasn't found when the game asked for DLSS.
// Fusion Engine's own newer Streamline didn't load (Microsoft Flight Simulator 2020 on RTX 40 and 50). Versions before
// 1.0.150 only say that frame generation has no output; from then on Windows' error is there too.
const OWN_STREAMLINE_FAILED = /newer frame generation didn't load: Windows error (\d+)|FGOutput doesn't have any FG active/;
function ownStreamlineFailed(lines) {
  const found = lines.map((line) => OWN_STREAMLINE_FAILED.exec(line)).filter(Boolean);
  return found.length ? { code: found.map((m) => m[1]).find(Boolean) || null } : null;
}
const DLSS_CORE_MISSING = /NVNGXModule or NVNGXProxy::D3D1[12]_Init\w* is nullptr/;
const ENTRY_LEVEL = /^\d\d:\d\d:\d\d:\d{3} \[\s*\d+\] \| (\w+)\s*\|/;
function errorLines(lines) {
  let level = null;
  return lines.filter((line) => {
    const entry = ENTRY_LEVEL.exec(line);
    if (entry) level = entry[1].toUpperCase();
    else if (line.trim() === '') level = null;
    const underNotice = !entry && (level === 'WARN' || level === 'INFO');
    return !underNotice && ERROR_LINE.test(line) && !IGNORED_ERROR.test(line);
  });
}

// A log last written before this install says nothing about it: it is kept in the report, not judged.
// Many warnings: the game was over its memory budget for minutes, not a moment while loading. The worst numbers seen.
function overBudgetOf(lines) {
  const own = lines.map((line) => OWN_OVER_BUDGET.exec(line)).filter(Boolean);
  if (own.length >= 3) {
    let worst = null;
    for (const m of own) if (!worst || Number(m[1]) - Number(m[2]) > worst.used - worst.budget) worst = { used: Number(m[1]), budget: Number(m[2]) };
    return { count: own.length, worst, own: true };
  }
  const over = lines.filter((line) => OVER_BUDGET.test(line));
  if (over.length < 20) return null;
  let worst = null;
  for (const line of over) {
    const m = OVER_BUDGET_MB.exec(line);
    if (m && (!worst || Number(m[1]) > worst.used)) worst = { used: Math.round(Number(m[1])), budget: Math.round(Number(m[2])) };
  }
  return { count: over.length, worst };
}

// Fusion Engine making the frames with the game's own Streamline (FGOutput=dlssg): OptiMFG's settings go in without OptiMFG.asi.
async function ownFrameGeneration(exeDir) {
  const text = await fs.readFile(path.join(exeDir, 'OptiShade', 'Fusion.ini'), 'utf8').catch(() => '');
  return /^\s*FGOutput\s*=\s*dlssg\s*$/im.test(text);
}

async function readLogs(exeDir, installedAt = null) {
  const folder = path.join(exeDir, 'OptiShade');
  const names = (await fs.readdir(folder).catch(() => [])).filter((name) => /\.log$/i.test(name)).sort();
  const logs = [];
  for (const name of names) {
    const tail = await logTail(path.join(folder, name));
    if (!tail) continue;
    const stat = await fs.stat(path.join(folder, name)).catch(() => null);
    const before = Boolean(installedAt && stat && stat.mtimeMs < Date.parse(installedAt));
    if (before) tail.lines.unshift('[Written before OptiShade was installed or updated here]');
    const flagged = before ? [] : errorLines(tail.lines);
    const errors = flagged.filter((line) => !GAME_STREAMLINE.test(line));
    const gameMessages = flagged.filter((line) => GAME_STREAMLINE.test(line));
    const crashes = before ? [] : tail.lines.map((line) => STREAMLINE_CRASH.exec(line)).filter(Boolean);
    // OptiShade's GPU crash recorder (Fusion Engine): what hadn't finished when the graphics device was lost.
    const gpuCrash = !before && /^gpu crash\.log$/i.test(name)
      ? { reason: tail.lines.find((line) => /graphics device was lost/i.test(line)) || '', first: tail.lines.find((line) => /^Not finished:/.test(line)) || '', fault: tail.lines.find((line) => /memory fault at/i.test(line)) || '' }
      : null;
    logs.push({ name, before, size: tail.size, gpuCrash, streamlineCrash: crashes.length ? { count: crashes.length, at: crashes[0][1], dump: crashes[0][2] } : null, errors: errors.slice(-20), gameMessages: gameMessages.slice(-20), gameMessageCount: gameMessages.length, smoothMotion: !before && tail.lines.some((line) => SMOOTH_MOTION.test(line)), fgDx11: !before && tail.lines.some((line) => FG_DX11.test(line)), ownStreamlineFailed: !before ? ownStreamlineFailed(tail.head) : null, dx11BridgeFailing: !before && tail.lines.filter((line) => DX11_BRIDGE_FAILING.test(line)).length >= 10, overBudget: !before ? overBudgetOf(tail.lines) : null, fgGpuLost: !before && tail.lines.some((line) => FG_GPU_LOST.test(line)), nrGpuLost: !before && tail.lines.some((line) => NR_GPU_LOST.test(line)), dlssCoreMissing: !before && tail.lines.some((line) => DLSS_CORE_MISSING.test(line)), secondWindow: !before && tail.lines.some((line) => /supports only one DXGISwapChain/i.test(line)), dlssFailures: before ? 0 : tail.lines.filter((line) => DLSS_FAILURE.test(line)).length, hdr: !before && await hdrInLog(path.join(folder, name), tail), vsyncForced: !before && tail.lines.some((line) => VSYNC_FORCED.test(line)), vsyncHalf: !before && tail.lines.some((line) => VSYNC_HALF.test(line)), hooks: before ? [] : HOOKS.filter((hook) => tail.lines.some((line) => hook.match.test(line))).map((hook) => hook.id), dlssRefused: !before ? (tail.lines.find((line) => /DLSS refused its first frame/.test(line)) || null) : null, dlssFellBack: !before && tail.lines.some((line) => /DLSS keeps failing \(/.test(line)), memoryGrowth: before ? null : memoryGrowthOf(tail.lines), last: tail.lines.slice(-LOG_LINES) });
  }
  return logs;
}

// Whether Image Effects took the game's picture at its last start. Its log is written afresh at each start, so the start
// of the file is that start. Skipped with nothing taken means no looks and no neural feed in that session.
const EFFECTS_HEAD_BYTES = 512 * 1024;
async function effectsStart(exeDir) {
  const handle = await fs.open(path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log'), 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, EFFECTS_HEAD_BYTES));
    await handle.read(buffer, 0, buffer.length, 0);
    const text = buffer.toString('utf8');
    return {
      // Another effects mod had started first, so Image Effects stopped at once.
      blockedBy: /instance was already loaded from '([^'\r\n]+)'/.exec(text)?.[1].split(/[\\/]/).pop() || null,
      queue: /The swap chain's Direct3D 12 queue has no proxy: ([^\r\n]{1,80}?)\.?\r?$/m.exec(text)?.[1] || null,
      skipped: /Skipping swap chain because it was created without a proxy/.test(text),
      viaOriginal: /Swap chain made with (?:the original Direct3D 12 queue|a Direct3D 12 queue from outside)/.test(text),
      attached: /Recreated runtime environment on runtime/.test(text),
    };
  } finally {
    await handle.close();
  }
}

// What else stood between the game and Image Effects in the last session, from Fusion Engine's log.
async function gameStreamlineGotPlainQueue(exeDir) {
  const tail = await logTail(path.join(exeDir, 'OptiShade', 'Fusion.log'));
  return Boolean(tail?.lines.some((line) => /Detected base interface 'ID3D12CommandQueue' while expecting SL prox/.test(line)));
}

// The game's own crash dumps Windows kept (the newest few, of the last two weeks).
const CRASH_DUMP_DAYS = 14;
async function windowsCrashDumps(exeName, env, now) {
  const folder = path.join(env.LOCALAPPDATA || '', 'CrashDumps');
  const stem = path.basename(exeName || '', path.extname(exeName || '')).toLowerCase();
  if (!env.LOCALAPPDATA || !stem) return [];
  const found = [];
  for (const name of await fs.readdir(folder).catch(() => [])) {
    if (!/\.dmp$/i.test(name) || !name.toLowerCase().startsWith(`${stem}.`)) continue;
    const stat = await fs.stat(path.join(folder, name)).catch(() => null);
    if (stat?.isFile() && stat.mtimeMs >= now.getTime() - CRASH_DUMP_DAYS * 86_400_000) found.push({ file: path.join(folder, name), at: stat.mtimeMs });
  }
  return found.sort((a, b) => b.at - a.at).slice(0, 3);
}

// The neural rendering model beside the game: OptiShade's, another one, or none.
async function modelState(receipt) {
  if ((receipt.files || []).some((file) => file.role === 'dlss5-file')) return 'installed';
  if ((receipt.alreadyThere || []).includes('nvngx_dlssnr.dll')) return 'installed';
  return (await fs.stat(path.join(receipt.exeDir, 'nvngx_dlssnr.dll')).catch(() => null)) ? 'other' : 'missing';
}

/**
 * Collects the report. `tools` are injected so the launcher passes its own
 * installer and the tests can pass fakes.
 * @param {{appVersion: string, library: {games: object[], system?: {gpus: string[]}}, tools: {readReceipt: Function, verify: Function, inventory: Function, isRunning: Function, behind?: Function, stoppedAtStart?: Function, elsewhere?: Function}, now?: Date, translator?: {t: Function, tn: Function}}} input
 * @param {{t: Function, tn: Function}} [translator] the findings' language (the launcher's own by default; English for a
 *   saved report). Also accepted as input.translator.
 */
// FS24 Native Tonemapper (Microsoft Flight Simulator 2024): its shaders are prepared for the sim's shader packages; after
// a sim update it adapts them while the sim loads, which makes loading crawl. The same stamp OptiShade's installer
// records when it prepares them (game-installer tone-mapper.cjs).
async function toneMapperState(exeDir) {
  if (!(await fs.stat(path.join(exeDir, 'FS24NativeTonemapper.addon64')).catch(() => null))) return null;
  const record = await fs.readFile(path.join(exeDir, 'OptiShade', 'fs24-tonemapper.json'), 'utf8').then(JSON.parse).catch(() => null);
  if (!record) return 'own';
  const parts = [];
  for (const dir of [exeDir, path.join(exeDir, 'Shaders')]) {
    for (const name of (await fs.readdir(dir).catch(() => [])).sort()) {
      if (!/^SHADERSPAK\..*\.PAK$/i.test(name)) continue;
      const stat = await fs.stat(path.join(dir, name)).catch(() => null);
      if (stat?.isFile()) parts.push(`${name}:${stat.size}:${Math.round(stat.mtimeMs)}`);
    }
  }
  // As tone-mapper.cjs stamps it: the sim's own program too.
  const program = parts.length ? await fs.stat(path.join(exeDir, 'FlightSimulator2024.exe')).catch(() => null) : null;
  if (program?.isFile()) parts.push(`FlightSimulator2024.exe:${program.size}:${Math.round(program.mtimeMs)}`);
  const stamp = parts.length ? require('node:crypto').createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16) : null;
  return stamp && record.prepared !== stamp ? 'stale' : 'ok';
}

// AtmosphereMod's shaders are built by OptiShade for the sim's shader pack: after a sim update (a new pack) or a run
// of the author's own installer (same folder), they no longer match.
async function atmosphereState(exeDir, dataDir = path.join(process.env.LOCALAPPDATA || '', 'AtmosphereMod')) {
  const stamp = await fs.readFile(path.join(dataDir, 'optishade-compiled.json'), 'utf8').then(JSON.parse).catch(() => null);
  const builtAt = await fs.stat(path.join(dataDir, 'optishade-compiled.json')).then((stat) => stat.mtimeMs).catch(() => 0);
  const authorAt = await fs.stat(path.join(dataDir, 'install.json')).then((stat) => stat.mtimeMs).catch(() => 0);
  const shaders = await fs.readdir(path.join(dataDir, 'shaders')).then((names) => names.length).catch(() => 0);
  let pack = null;
  for (const dir of [exeDir, path.join(exeDir, 'Shaders')]) {
    for (const name of await fs.readdir(dir).catch(() => [])) {
      if (!/^SHADERSPAK\..*\.SM6\.PC\.PAK$/i.test(name)) continue;
      const stat = await fs.stat(path.join(dir, name)).catch(() => null);
      if (stat && (!pack || stat.mtimeMs > pack.modified)) pack = { name, size: stat.size, modified: stat.mtimeMs };
    }
  }
  if (!stamp || !shaders) return 'missing';
  if (authorAt > builtAt) return 'author';
  if (pack && (pack.name !== stamp.pak || pack.size !== stamp.size || Math.abs(pack.modified - stamp.modified) > 2000)) return 'old';
  return 'ok';
}

// What each DLL in a loader's place beside the game is: OptiShade's own (this install), an older OptiShade release
// (matched exactly), another mod by its kind, Windows' own copy the game ships, or, for one that names no known mod,
// what its file says about itself. Reads only.
const LOADER_KINDS = {
  'effects-injector': N_('Another effects injector'),
  'upscaler-mod': N_('Another upscaling mod'),
  'framegen-mod': N_('A frame generation mod'),
  'overlay-mod': N_('An overlay mod'),
  'translation-layer': N_('A graphics translation layer'),
  'plugin-loader': N_('A plugin loader'),
  'grading-mod': N_('Another colour grading mod'),
};
async function describeLoaders(exeDir, receipt) {
  const inspect = require('@optishade/pe-inspect');
  const { slots } = await inspect.scanLoaderSlots(exeDir);
  if (!slots.length) return [];
  const owned = new Set((receipt.files || []).map((file) => file.path.toLowerCase()));
  const older = new Set(((await inspect.findOlderCopies(exeDir).catch(() => ({ exact: [] }))).exact || []).map((file) => file.toLowerCase()));
  const out = [];
  for (const slot of slots) {
    const lower = slot.file.toLowerCase();
    let from;
    let foreign = true;
    if (owned.has(lower)) { from = { text: N_('OptiShade (this install)') }; foreign = false; }
    else if (older.has(lower)) from = { text: N_('An older OptiShade release') };
    else if (slot.owner === 'optishade') from = { text: N_('OptiShade, but not this install\'s file') };
    else if (LOADER_KINDS[slot.owner]) from = { text: LOADER_KINDS[slot.owner] };
    else if (/^Microsoft\b/i.test(String(slot.company || ''))) { from = { text: N_('Windows\' own copy, shipped with the game') }; foreign = false; }
    else {
      const info = await inspect.readVersionInfo(path.join(exeDir, slot.file)).catch(() => ({}));
      const name = [info.productName, info.fileDescription].find((value) => value && value.trim());
      const company = slot.company && slot.company.trim();
      from = name && company ? { text: N_('Unknown mod: "{name}" by {company}'), name: name.trim(), company }
        : name ? { text: N_('Unknown mod: "{name}"'), name: name.trim() }
        : company ? { text: N_('Unknown mod by {company}'), company }
        : { text: N_('Unknown mod (its file gives no name)') };
    }
    out.push({ file: slot.file, size: slot.size, from, foreign });
  }
  return out;
}

async function collectReport({ appVersion, library, tools, now = new Date(), translator: given = null, env = process.env }, translator = given || i18n) {
  const { t, tn } = translator;
  const findings = [];
  const games = [];
  const behind = new Map((await tools.behind?.().catch(() => []) || []).map((game) => [game.id, game.parts]));
  const communities = await require('./community.cjs').communityFolders(env).catch(() => []);
  const installed = (library?.games || []).filter((game) => game.installed);

  for (const game of installed) {
    const receipt = await tools.readReceipt(game.installKey).catch(() => null);
    if (!receipt) continue;
    const verify = await tools.verify(game.installKey).catch((error) => ({ healthy: false, files: [], error: error.message }));
    const inventory = receipt.sharedEffects ? null : await tools.inventory({ exeDir: receipt.exeDir, receipt }).catch(() => null);
    const running = await tools.isRunning(game.exePath).catch(() => false);
    const logs = await readLogs(receipt.exeDir, receipt.installedAt);
    const swapper = await findDlssSwapper(receipt.exeDir).catch(() => []);
    const loaders = await describeLoaders(receipt.exeDir, receipt).catch(() => []);
    const entry = {
      name: game.name,
      store: game.store,
      exeName: game.exePath ? path.basename(game.exePath) : null,
      exeDir: receipt.exeDir,
      api: game.plan?.apiName || receipt.api || t('Unknown'),
      bitness: game.plan?.bitness || receipt.bitness || null,
      mode: receipt.mode,
      loader: receipt.loader,
      sharedEffects: Boolean(receipt.sharedEffects),
      installedAt: receipt.installedAt,
      optimfg: receipt.files.some((file) => file.role === 'optimfg'),
      frameCompat: receipt.files.some((file) => file.role === 'dlssg-compat'),
      atmosphere: receipt.files.some((file) => /atmosphere/i.test(file.role || '')),
      // Fusion Engine makes the frames with NVIDIA's newer Streamline (games with NVIDIA's older one): no OptiMFG file.
      framesByFusion: !receipt.files.some((file) => ['optimfg', 'dlssg-compat'].includes(file.role)) && receipt.files.some((file) => file.role === 'optimfg-settings') && (await ownFrameGeneration(receipt.exeDir)),
      neural: typeof receipt.neural === 'boolean' ? receipt.neural : null,
      neuralModel: await modelState(receipt),
      removedLooks: receipt.removedLooks || [],
      files: verify.files || [],
      healthy: Boolean(verify.healthy),
      missingEffects: inventory ? inventory.usedByLooks.filter((item) => item.from === 'missing') : [],
      running,
      logs,
      conflicts: (game.plan?.conflicts || []).map((item) => item.message),
      loaders: loaders.map((item) => ({ file: item.file, size: item.size, from: t(item.from.text, item.from) })),
    };
    games.push(entry);
    // Tools beside a Flight Simulator, from its Community folder.
    const year = /Flight Simulator 2024/i.test(game.name) ? 2024 : /Flight Simulator/i.test(game.name) ? 2020 : 0;
    const besideTools = year ? [...new Map(communities.filter((item) => item.year === year).flatMap((item) => item.tools).map((tool) => [tool.id, tool])).values()] : [];
    entry.tools = besideTools.map((tool) => ({ name: tool.name, packages: tool.packages }));
    if (besideTools.some((tool) => tool.id === 'glassout')) {
      findings.push({ level: 'info', game: game.name, title: t('GlassOut is installed'), detail: t('Its hook is in the Community folder. GlassOut shows a general warning for any game with an effects injector, OptiShade or AtmosphereMod.'), fix: t('If the sim freezes with GlassOut, set its capture method to Standard, or try one flight without it, and send this report. OptiShade leaves pop-out panels alone.') });
    }
    // Another loader beside OptiShade's: both load, and the game can crash or go black.
    const others = loaders.filter((item) => item.foreign);
    if (others.length) {
      findings.push({ level: 'warning', game: game.name, title: t('Other files load beside OptiShade'), detail: others.map((item) => `${item.file}: ${t(item.from.text, item.from)}`).join('; '), fix: t('If the game crashes or goes black, press Update in the Library: OptiShade offers to set them aside (they come back when you remove OptiShade).') });
    }

    const broken = entry.files.filter((file) => !['ok', 'deleted'].includes(file.state));
    if (!entry.healthy) {
      findings.push({ level: 'problem', game: game.name, title: t('OptiShade files are missing or changed'), detail: broken.length ? broken.map((file) => `${file.path} (${file.state})`).join(', ') : (verify.error || t("Couldn't check the files.")), fix: t('Open the Library and press Update to put them back.') });
    }
    // OptiMFG is the file antivirus most often removes: its own finding, with what to do.
    if (broken.some((file) => /\/OptiMFG\.asi$/i.test(file.path))) {
      findings.push({ level: 'problem', game: game.name, title: t('OptiMFG was removed or changed'), detail: t('Your antivirus most likely removed it. OptiMFG is the official MFG Unlocker release, and OptiShade checked it before installing it.'), fix: t('Check Windows Security > Protection history and allow it, then press Update in the Library.') });
    } else if (!entry.optimfg && receipt.files.some((file) => file.role === 'optimfg-settings') && !receipt.files.some((file) => file.role === 'dlssg-compat') && !(await ownFrameGeneration(receipt.exeDir))) {
      // OptiMFG's settings went in but OptiMFG itself didn't: its file was taken away while it was being put in.
      findings.push({ level: 'problem', game: game.name, title: t("OptiMFG was chosen but isn't in the game"), detail: t("Its settings are there but {file} isn't. Your antivirus most likely removed it while it was being downloaded or copied. OptiMFG is the official MFG Unlocker release, and OptiShade checks it before installing it.", { file: 'OptiMFG.asi' }), fix: t('Check Windows Security > Protection history (or your antivirus quarantine), allow {file}, then press Update in the Library with OptiMFG ticked.', { file: 'OptiMFG.asi' }) });
    }
    if (swapper.length) {
      const ours = swapper.some((file) => /^optishade\//i.test(file));
      const shown = swapper.slice(0, 5).join(', ');
      const files = swapper.length > 5 ? tn('{files} and {count} more', '{files} and {count} more', swapper.length - 5, { files: shown }) : shown;
      const detail = [
        t('{files} (its backups are beside them).', { files }),
        ...(ours ? [t("That includes OptiShade's own DLSS copies, which Fusion Engine uses.")] : []),
        t("Two tools managing the same DLSS files can leave versions that don't match."),
      ].join(' ');
      findings.push({ level: 'warning', game: game.name, title: t('DLSS Swapper changed DLSS files in this game'), detail, fix: t("Press Update for this game in the Library: OptiShade offers to set DLSS Swapper's files aside and put the game's own back (they return when you remove OptiShade). Then pick DLSS versions on OptiShade's Driver settings page.") });
    }
    // Every game that started with OptiShade has a Fusion Engine log: without one it wasn't started, or couldn't write it.
    if (receipt.mode === 'full' && !logs.some((log) => /^fusion\.log$/i.test(log.name))) {
      findings.push({ level: 'info', game: game.name, title: t('No log from this game'), detail: t("Either you haven't started it since installing OptiShade, or it can't write to its OptiShade folder (then your settings and looks can't be saved either)."), fix: t('If you have started it, run OptiShade as administrator once and press Update for this game.') });
    }
    if (entry.neural && entry.neuralModel !== 'installed') {
      const model = { file: 'nvngx_dlssnr.dll' };
      findings.push({ level: 'warning', game: game.name, title: entry.neuralModel === 'other' ? t('Another neural rendering model is beside the game') : t('The neural rendering model is missing'), detail: entry.neuralModel === 'other' ? t("The {file} there isn't OptiShade's, and one made for other cards won't run.", model) : t("{file} isn't beside the game.", model), fix: t('Press Update for this game with the neural rendering model ticked.') });
    }
    {
      const tone = await toneMapperState(receipt.exeDir).catch(() => null);
      // Its settings are in an app on the sim's tablet, which goes into the Community folder.
      if (!tone && (receipt.files || []).some((file) => file.role === 'own-addon' && /(^|\/)FS24NativeTonemapper\.addon64$/i.test(file.path))) findings.push({ level: 'warning', game: game.name, title: t('FS24 Native Tonemapper is only half installed'), detail: t('It was added as a single add-on file, which leaves out its EFB tablet app, settings and shader tools.'), fix: t('Press Update for this game in the Library: OptiShade installs the complete official release.') });
      const toneFolder = tone === 'ok' || tone === 'stale' ? (await fs.readFile(path.join(receipt.exeDir, 'OptiShade', 'fs24-tonemapper.json'), 'utf8').then(JSON.parse).catch(() => null))?.community : null;
      const toneApp = toneFolder && (await fs.stat(path.join(toneFolder, 'fs24-native-tonemapper', 'manifest.json')).catch(() => null));
      if ((tone === 'ok' || tone === 'stale') && !toneApp && !besideTools.some((tool) => tool.id === 'tonemapper')) findings.push({ level: 'warning', game: game.name, title: t("FS24 Native Tonemapper's tablet app isn't installed"), detail: t("Its settings are in an app on the EFB tablet, and that app isn't in the sim's Community folder."), fix: t("Press Update for this game in the Library. If your Community folder isn't found, start the sim once first.") });
      if (tone === 'stale') findings.push({ level: 'warning', game: game.name, title: t("FS24 Native Tonemapper's shaders are for an older sim version"), detail: t('The sim has been updated since they were prepared, so the tone mapper adapts them while the sim loads, and loading can take very long.'), fix: t('Press Play in the launcher: OptiShade prepares them again before the sim starts (one to three minutes).') });
      else if (tone === 'own') findings.push({ level: 'info', game: game.name, title: t('FS24 Native Tonemapper was installed with its own installer'), detail: t('After each sim update its shaders need preparing again, or the sim loads very slowly.'), fix: t("Run Prepare FS24 Native Tonemapper.cmd in the game folder after sim updates, or let OptiShade look after it: Update in the Library, Customise, and tick it.") });
    }
    // Add-ons the player installed from elsewhere (their author's installer, flightsim.to): their version, and whether
    // they run beside OptiShade.
    for (const item of await tools.elsewhere?.(game, receipt, t).catch(() => []) || []) {
      findings.push({ level: item.works || !item.matters ? 'info' : 'warning', game: game.name, title: t('{name} was installed from elsewhere', { name: item.name }), detail: item.text, fix: '' });
    }
    if (entry.atmosphere) {
      const state = await atmosphereState(receipt.exeDir).catch(() => 'ok');
      const update = t('Press Update for this game in the Library: OptiShade builds the shaders again.');
      if (state === 'missing') findings.push({ level: 'problem', game: game.name, title: t("AtmosphereMod's shaders aren't there"), detail: t('The add-on is installed but the shaders OptiShade builds for it are missing, so it does nothing.'), fix: update });
      else if (state === 'old') findings.push({ level: 'warning', game: game.name, title: t("AtmosphereMod's shaders are for an older sim version"), detail: t('The sim has been updated since OptiShade built them, so AtmosphereMod may not work or may look wrong.'), fix: update });
      else if (state === 'author') findings.push({ level: 'warning', game: game.name, title: t("AtmosphereMod's own installer has run since"), detail: t("It shares AtmosphereMod's data folder with OptiShade, so the shaders there are now its version's and may not match OptiShade's add-on. Use one or the other."), fix: update });
    }
    for (const message of entry.conflicts) findings.push({ level: 'warning', game: game.name, title: t('Another mod in the game folder'), detail: message, fix: t('Remove the other mod, or keep it and check both work.') });
    for (const item of entry.missingEffects) findings.push({ level: 'warning', game: game.name, title: t('Effect missing: {file}', { file: item.file }), detail: t('Used by {looks}.', { looks: item.looks.join(', ') }), fix: t('Open Image Effects > FX for this game and press Find missing effects to search the free collections OptiShade knows. You can also add the file yourself with Add effect files, or switch to another look.') });
    // Settings and programs the player can change before sending logs (found in 1.0.148's uploads).
    const dlssFailures = logs.reduce((most, item) => Math.max(most, item.dlssFailures || 0), 0);
    if (dlssFailures >= 200 && !logs.some((item) => item.dlssRefused || item.dlssFellBack)) {
      findings.push({ level: 'warning', game: game.name, title: t("The game's DLSS failed on every frame"), detail: t('{count} failures in the log. The world can turn black (with a blue ring in Microsoft Flight Simulator 2024).', { count: dlssFailures }), fix: t("Press Update in the Library: OptiShade then switches that session to XeSS by itself when it happens. Until then, set the game's upscaler to TAA, or turn neural rendering off.") });
    }
    if (logs.some((item) => item.hdr)) {
      const steps = Boolean(await fs.stat(path.join(receipt.exeDir, 'OptiShade', 'Shaders', 'OptiShade', 'OptiShade_HDR10.fx')).catch(() => null));
      if (!steps && !receipt.sharedEffects && receipt.imageEffects !== false) findings.push({ level: 'warning', game: game.name, title: t('The game shows HDR, but its looks are set up for SDR'), detail: t('Looks made for SDR pictures shift colours and brightness on an HDR picture, and can flicker.'), fix: t('Press Update in the Library: OptiShade then turns the HDR picture into an SDR one for the look and back. Or turn HDR off in the game.') });
      else if (steps) findings.push({ level: 'info', game: game.name, title: t('The game shows HDR'), detail: t('Your look runs between OptiShade\'s HDR steps.'), fix: t('If the look\'s colours or brightness look off, match Paper white and Peak brightness in the Look editor (OptiShade HDR10 in) to the game\'s HDR settings.') });
    }
    // Graphics memory that kept climbing over a long session (4 GB or more over an hour or more).
    const growth = logs.map((item) => item.memoryGrowth).filter(Boolean).sort((a, b) => b.grew - a.grew)[0];
    if (growth && growth.grew >= 4000 && growth.minutes >= 60) {
      findings.push({ level: 'warning', game: game.name, title: t('Graphics memory kept climbing during the session'), detail: t('Up {grew} MB in {minutes} minutes, to {used} MB of the {budget} MB Windows lets the game have.', { grew: growth.grew, minutes: growth.minutes, used: growth.used, budget: growth.budget }), fix: t('Send logs from the same session (before restarting the game) so the team can see what grows. Until then, restart the game every few hours on long flights.') });
    }
    if (logs.some((item) => item.vsyncForced)) findings.push({ level: 'warning', game: game.name, title: t('VSync is forced on for this game in the NVIDIA driver'), detail: t('Forced VSync works against frame generation and can add stutter.'), fix: t('In the NVIDIA App (Graphics, then the game) or the NVIDIA Control Panel, set Vertical sync to Use the 3D application setting.') });
    if (logs.some((item) => item.vsyncHalf)) findings.push({ level: 'info', game: game.name, title: t("The game's VSync is set to half the refresh rate"), detail: t("Frame generation can't use half rate, so it runs at full rate anyway."), fix: t("Set the game's VSync to Off or to full refresh.") });
    const hooks = [...new Set(logs.flatMap((item) => item.hooks || []))];
    if (hooks.includes('nahimic')) findings.push({ level: 'warning', game: game.name, title: t('Nahimic audio software is hooked into the game'), detail: t('It puts itself into games and is known to make games with graphics add-ons crash.'), fix: t('Close Nahimic, or turn off its service, then start the game again. Uninstall it if crashes go on.') });
    const hookedIn = HOOKS.filter((hook) => hooks.includes(hook.id) && hook.id !== 'nahimic').map((hook) => hook.name);
    if (hookedIn.length) findings.push({ level: 'info', game: game.name, title: t('Other programs are hooked into the game'), detail: hookedIn.join(', '), fix: t('If the game crashes or stutters, try once with them closed.') });
    // The game's DLSS refusing every frame (the dark ground in Microsoft Flight Simulator 2024): Fusion Engine moves the
    // session to another upscaler, and says what DLSS was given.
    for (const log of logs.filter((item) => item.dlssRefused || item.dlssFellBack)) {
      const given = /Given: (.*)$/.exec(log.dlssRefused || '')?.[1] || '';
      findings.push({ level: 'warning', game: game.name, title: t("The game's DLSS refused its pictures"), detail: (log.dlssFellBack ? t('Fusion Engine switched this session to XeSS so the game stays visible. ') : '') + (given ? t('What DLSS was given: {given}', { given: given.slice(0, 600) }) : ''), fix: t('Nothing to do: the next start tries DLSS again. Send this report so the cause can be found.') });
    }
    for (const log of logs.filter((item) => item.errors.length)) findings.push({ level: 'warning', game: game.name, title: t('Errors in {file}', { file: log.name }), detail: log.errors.slice(-3).join(' / '), fix: t('Send this report so we can look at the errors.') });
    for (const log of logs.filter((item) => item.gameMessageCount)) findings.push({ level: 'info', game: game.name, title: tn("The game's own Streamline reported {count} message", "The game's own Streamline reported {count} messages", log.gameMessageCount), detail: t('Fusion Engine copies these into {file}. They come from the game, not OptiShade. Latest: {message}', { file: log.name, message: log.gameMessages.slice(-1)[0] }), fix: t('Nothing to do, unless frame generation or Reflex acts up. Then send this report.') });
    for (const { gpuCrash } of logs.filter((item) => item.gpuCrash)) {
      findings.push({ level: 'problem', game: game.name, title: t('The graphics card was lost, and the GPU crash recorder wrote down where'), detail: [gpuCrash.reason, gpuCrash.first, gpuCrash.fault].filter(Boolean).join(' / ') || t('{file} is in the logs.', { file: 'GPU crash.log' }), fix: t('Send these logs, which include {file}. Once the crash is found, turn the recorder off again on the Monitoring page, as it costs a little performance.', { file: 'GPU crash.log' }) });
    }
    const overlayCrash = logs.flatMap((item) => item.errors).map((line) => CRASHED_IN.exec(line)?.[1]).filter(Boolean)
      .map((file) => ({ file, program: OVERLAYS.find((item) => item.match.test(file))?.name })).filter((item) => item.program).pop();
    if (overlayCrash) findings.push({ level: 'problem', game: game.name, title: t("The game crashed in {program}'s overlay", { program: overlayCrash.program }), detail: t('It fell in {file}, a file that program puts into games to draw over them.', { file: overlayCrash.file }), fix: t("Close {program}, or turn off its on-screen display, then start the game again.", { program: overlayCrash.program }) });
    // Where each crash happened, from its dump: a crash a newer OptiShade fixes is said so, and otherwise whose file it was.
    const older = behind.get(game.id);
    if (older) findings.push({ level: 'warning', game: game.name, title: t("This game doesn't have the newest OptiShade files yet"), detail: t('Older in it: {parts}. A new OptiShade reaches a game when you press Update for it.', { parts: older.join(', ') }), fix: t('Close the game, then press Update for this game in the Library.') });
    const crashGame = { exeName: entry.exeName, exeDir: receipt.exeDir, loader: receipt.loader };
    const crashPlace = (where) => {
      const owner = crashWhere.ownerOf(where, crashGame);
      const place = `${where.module.name}+0x${where.module.offset.toString(16)}`;
      if (owner === 'optishade') return t("It happened in {place}, one of OptiShade's own files.", { place });
      if (owner === 'nvidia') return t("It happened in {place}, one of NVIDIA's files.", { place });
      if (owner === 'game') return t('It happened in {place}, the game itself.', { place });
      if (owner === 'windows') return t('It happened in {place}, a Windows file (often where a problem elsewhere shows up).', { place });
      return t('It happened in {place}.', { place });
    };
    const dumps = [
      ...logs.filter((item) => item.streamlineCrash).map((item) => item.streamlineCrash.dump),
      ...(await windowsCrashDumps(entry.exeName, env, now).catch(() => [])).map((item) => item.file),
    ];
    const fixedSeen = new Set();
    const placesSeen = new Set();
    for (const dump of dumps) {
      const where = await crashWhere.readDump(dump).catch(() => null);
      const fix = crashWhere.knownFix(where);
      if (!fix && !where?.module) continue;
      if (fix) {
        if (fixedSeen.has(fix)) continue;
        fixedSeen.add(fix);
        findings.push({ level: 'problem', game: game.name, title: t('A crash OptiShade {version} fixes', { version: fix.fixedIn }), detail: t("The crash dump is from OptiShade {release}'s {file}: {what}.", { release: fix.release, file: fix.module || 'Fusion Engine', what: t(fix.what) }), fix: t('Update OptiShade, then press Update for this game in the Library.') });
        continue;
      }
      const place = `${where.module.name}+${where.module.offset}`;
      if (placesSeen.has(place)) continue;
      placesSeen.add(place);
      findings.push({ level: 'info', game: game.name, title: t('Where the game crashed'), detail: crashPlace(where), fix: t('Send logs with crash dumps ticked, so the OptiShade team can look at it.') });
    }
    // Image Effects turned the game's picture away at the last start: no looks and no neural feed in that session.
    const effects = receipt.imageEffects !== false ? await effectsStart(receipt.exeDir).catch(() => null) : null;
    if (logs.some((item) => item.name === 'OptiShadeEffects.log' && !item.before) && (await tools.stoppedAtStart?.(receipt.exeDir).catch(() => false))) {
      findings.push({ level: 'problem', game: game.name, title: t('The last start stopped at the very beginning'), detail: t('The game made its first DirectX call and then nothing more, so it never showed a picture. OptiShade can\'t tell yet what stopped it.'), fix: t('Restart your PC, so no stuck copy of the game is left. If it happens again, press Play and choose Start once without OptiShade. If the game starts that way but not with OptiShade, send logs right after it gets stuck and say so.') });
    }
    if (effects?.blockedBy && !receipt.sharedEffects) {
      const there = await fs.stat(path.join(receipt.exeDir, effects.blockedBy)).then((stat) => stat.isFile(), () => false);
      // Said here in full: not a second time as a file that loads beside OptiShade.
      if (others.length === 1 && others[0].file.toLowerCase() === effects.blockedBy.toLowerCase()) findings.splice(findings.findIndex((item) => item.game === game.name && item.title === t('Other files load beside OptiShade')), 1);
      findings.push({ level: there ? 'problem' : 'info', game: game.name, title: t('Another effects mod keeps Image Effects from starting'), detail: t('At the last start {file} was there first, and only one effects mod can run. So your looks and Image Effects were off, and neural rendering on the finished picture too.', { file: effects.blockedBy }), fix: there ? t('Open this game in the Library and press Set aside {file}. OptiShade puts it back when you remove OptiShade.', { file: effects.blockedBy }) : t('That file is gone now, so the next start should be fine.') });
    } else if (effects?.skipped && !effects.attached) {
      const between = [
        ...(entry.framesByFusion ? [t('frame generation made by Fusion Engine')] : []),
        ...(await gameStreamlineGotPlainQueue(receipt.exeDir).catch(() => false) ? [t("the game's NVIDIA Streamline")] : []),
        ...others.map((item) => `${item.file} (${t(item.from.text, item.from)})`),
        ...(effects.queue ? [`Direct3D 12 queue (${effects.queue})`] : []),
      ];
      findings.push({ level: 'problem', game: game.name, title: t("Image Effects didn't take the game's picture"), detail: [t('At the last start the game made its picture through another layer, and Image Effects stepped aside, so looks and neural rendering on the finished picture couldn\'t run.'), ...(between.length ? [t('In between: {list}.', { list: between.join(', ') })] : [])].join(' '), fix: t('Update OptiShade, then press Update for this game in the Library. If it stays like this, send logs from the Help page.') });
    } else if (effects?.viaOriginal && effects.attached) {
      findings.push({ level: 'info', game: game.name, title: t('Image Effects took the game\'s picture through another layer'), detail: t('A layer between the game and Image Effects passed the picture on without Image Effects\' wrapper. OptiShade recognised it, so looks and neural rendering ran.'), fix: '' });
    }
    for (const { streamlineCrash: crash } of logs.filter((item) => item.streamlineCrash)) {
      findings.push({ level: 'problem', game: game.name, title: t('The game crashed, and NVIDIA Streamline saved a crash dump'), detail: tn("First seen {at}, {count} time in the log. Streamline saves a dump for any crash in the game, so frame generation didn't necessarily cause it. The log alone can't say what did.", "First seen {at}, {count} times in the log. Streamline saves a dump for any crash in the game, so frame generation didn't necessarily cause it. The log alone can't say what did.", crash.count, { at: crash.at }), fix: t('Send logs with crash dumps ticked, or send this file too: {file}. To find where the graphics card stopped next time, turn on the GPU crash recorder (OptiShade menu > Monitoring), press Save settings and play until it happens again.', { file: path.win32.normalize(crash.dump) }) });
    }
    if (logs.some((item) => item.dlssCoreMissing) && (library?.system?.gpus || []).some((name) => /nvidia|geforce/i.test(name))) findings.push({ level: 'problem', game: game.name, title: t("Part of the NVIDIA driver is missing"), detail: t("The driver's own DLSS file ({file}) wasn't found, so the game can't offer DLSS and neural rendering can't start.", { file: '_nvngx.dll' }), fix: t("Install the newest driver from NVIDIA's website, with Clean installation ticked. If you use a tool that removes parts of the driver, keep NGX (DLSS). Then restart the PC.") });
    if (logs.some((item) => item.secondWindow)) findings.push({ level: 'warning', game: game.name, title: t('A second game window stopped frame generation'), detail: t("NVIDIA's frame generation works with one window only. When the game opened another (a pop-out instrument panel or a second screen view), frames from it were skipped."), fix: t('Keep pop-out windows closed while you use frame generation, or turn frame generation off when you need them.') });
    if (logs.some((item) => item.nrGpuLost)) findings.push({ level: 'problem', game: game.name, title: t('The graphics card stopped responding while neural rendering was on'), detail: t('OptiShade turned neural rendering off for this game so it starts normally.'), fix: t('Send this report. To try again, turn it on in the OptiShade menu. A lower strength or the power guard puts less load on the card.') });
    if (logs.some((item) => item.fgGpuLost)) findings.push({ level: 'problem', game: game.name, title: t('The graphics card stopped responding while frame generation was on'), detail: t('OptiShade turned frame generation off for this game so it starts normally.'), fix: t('Send this report. To try again, turn it on in the OptiShade menu at 2x first.') });
    for (const { overBudget: over } of logs.filter((item) => item.overBudget)) {
      const detail = over.own
        ? tn("The game went over it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", "The game went over it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", over.count, { used: over.worst.used, budget: over.worst.budget })
        : over.worst
        ? tn("NVIDIA Streamline warned about it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", "NVIDIA Streamline warned about it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", over.count, { used: over.worst.used, budget: over.worst.budget })
        : tn("NVIDIA Streamline warned about it {count} times. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", "NVIDIA Streamline warned about it {count} times. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", over.count);
      findings.push({ level: 'warning', game: game.name, title: t('The game used more graphics memory than Windows lets it have'), detail, fix: t("Lower the game's texture and terrain detail, and in VR the headset's resolution. Neural rendering and the look in the headset use memory too, so in VR turn them off first if the frame rate drops over time.") });
    }
    if (logs.some((item) => item.dx11BridgeFailing)) findings.push({ level: 'warning', game: game.name, title: t('The upscaler failed frame after frame in DirectX 11'), detail: t("Fusion Engine runs a DirectX 11 game's DLSS, FSR or XeSS through DirectX 12, and that failed on every frame. The result is a black world under the menus and cockpit screens. Version {version} and later recover from this.", { version: '1.0.76' }), fix: t("Update OptiShade, then press Update in the Library. If the game can run in DirectX 12, switch to that. If not, turn the game's upscaler off.") });
    if (logs.some((item) => item.fgDx11)) findings.push({ level: 'warning', game: game.name, title: t("The game ran in DirectX 11, where DLSS Frame Generation doesn't work"), detail: t("NVIDIA's frame generation, and OptiMFG with it, only runs in DirectX 12. The game's own Frame Generation switch stays on in DirectX 11 but makes no frames."), fix: t('Switch the game to DirectX 12 in its graphics settings, then restart it.') });
    // The latest start only: the log before it may be from a start that has since been put right.
    const newerFailed = entry.framesByFusion ? logs.find((item) => /^fusion\.log$/i.test(item.name) && item.ownStreamlineFailed) : null;
    if (newerFailed) findings.push({ level: 'problem', game: game.name, title: t("NVIDIA's newer frame generation didn't start with the game"), detail: [t("Windows couldn't load OptiShade's newer copy of it, so the multipliers in the menu did nothing."), newerFailed.ownStreamlineFailed.code ? t('Windows error {code}.', { code: newerFailed.ownStreamlineFailed.code }) : ''].filter(Boolean).join(' '), fix: t("Press Update for this game in the Library, restart the PC and try once more. If your antivirus blocked a file from OptiShade, allow it. If it still doesn't start, send this report.") });
    if (logs.some((item) => item.smoothMotion)) findings.push({ level: 'warning', game: game.name, title: t('NVIDIA Smooth Motion, RTX HDR or RTX Dynamic Vibrance was on the last time the game ran'), detail: t("All three work through NVIDIA's present layer, which can't run together with Fusion Engine, so Fusion Engine stepped aside: the menu it hosts, its frame generation and neural rendering on the finished picture were off."), fix: t('Open Driver settings in OptiShade, pick this game and set NVIDIA Smooth Motion to Blocked (Windows will ask for permission), or turn it off in the NVIDIA App (Graphics > the game > Smooth Motion). Turn off RTX HDR and RTX Dynamic Vibrance for the game there too. Then start the game again. With OptiShade in the game, Smooth Motion is the most common cause of a black screen with the sound still playing.') });
    if (entry.frameCompat) {
      const notes = await frameCompatNotes(receipt.exeDir).catch(() => ({ log: false }));
      if (notes.otherMod) findings.push({ level: 'problem', game: game.name, title: t('RTX 20/30 frame generation stepped aside for another frame generation mod'), detail: t("The package found another frame generation mod in the game and left the game's DLSS Frame Generation off, so the game doesn't offer it."), fix: t('Send logs so the OptiShade team can see which one. Remove other frame generation mods from the game folder (only one can run).') });
      if (notes.hagsOff) findings.push({ level: 'problem', game: game.name, title: t('RTX 20/30 frame generation needs hardware-accelerated GPU scheduling'), detail: t("It's off in Windows, so the game's DLSS Frame Generation stays off."), fix: t('Turn on Hardware-accelerated GPU scheduling in Windows Settings > System > Display > Graphics, restart the PC, then start the game again.') });
      if (notes.oldRuntime) findings.push({ level: 'info', game: game.name, title: t("OptiMFG's RTX 20/30 engine left this game's frame generation as it was"), detail: t("The NVIDIA frame generation file the game was given is an older kind that OptiMFG's RTX 20/30 engine doesn't take over (often the driver's own copy)."), fix: t("Press Update for this game in OptiShade's Library: it then gets NVIDIA's newer frame generation file, which the engine does take over.") });
    }
    if (running) findings.push({ level: 'info', game: game.name, title: t('The game is running'), detail: t("Files can't be repaired or removed while it runs."), fix: t('Close the game before Update or Uninstall.') });
  }

  const gpus = library?.system?.gpus || [];
  if (!installed.length) findings.push({ level: 'info', game: null, title: t("OptiShade isn't installed in any game yet"), detail: t('Nothing to check.'), fix: t('Install it from the Library.') });
  if (!gpus.length) findings.push({ level: 'info', game: null, title: t("Couldn't identify your graphics card"), detail: t('OptiMFG needs an NVIDIA RTX card it can confirm.'), fix: '' });
  if (installed.length && !findings.some((item) => item.level !== 'info')) findings.unshift({ level: 'ok', game: null, title: t('No problems found'), detail: tn('{count} game checked.', '{count} games checked.', games.length), fix: '' });

  return {
    createdAt: now.toISOString(),
    appVersion,
    windows: `${os.version()} (${os.release()})`,
    gpus,
    // The graphics driver in use (NVIDIA's version number), from the PC's own details.
    driver: library?.system?.hardware?.gpu?.driver || null,
    gamesFound: library?.games?.length || 0,
    games,
    findings,
  };
}

/**
 * Plain-text report with the user's profile folder replaced by %USERPROFILE%.
 * @param {{t: Function, tn: Function}} [translator] the labels' language (the launcher's own by default; pass English for
 *   a saved report, with a report collected in English)
 */
function formatReport(report, home = os.homedir(), translator = i18n) {
  const { t, tn } = translator;
  const LEVEL = { problem: t('PROBLEM'), warning: t('WARNING'), info: t('INFO'), ok: t('OK') };
  const lines = [
    t('OptiShade Troubleshooter report'),
    t('Created: {date}', { date: report.createdAt }),
    `OptiShade: ${report.appVersion}`,
    t('Windows: {version}', { version: report.windows }),
    report.gpus.length ? t('Graphics: {cards}', { cards: report.gpus.join(', ') }) : t('Graphics: not identified'),
    ...(report.driver ? [t('Graphics driver: {version}', { version: report.driver })] : []),
    `${t('Games found: {count}', { count: report.gamesFound })} · ${t('OptiShade installed in: {count}', { count: report.games.length })}`,
    '',
    `== ${t('Findings')}`,
    ...report.findings.map((item) => `[${LEVEL[item.level]}] ${item.game ? `${item.game}: ` : ''}${item.title}${item.detail ? `. ${item.detail}` : ''}${item.fix ? `\n          ${t('What to do: {fix}', { fix: item.fix })}` : ''}`),
  ];
  for (const game of report.games) {
    const optimfg = game.optimfg ? t('OptiMFG: installed') : game.frameCompat ? t('OptiMFG: RTX 20/30 package') : game.framesByFusion ? t('OptiMFG: frames made by Fusion Engine') : t('OptiMFG: not installed');
    const neural = typeof game.neural !== 'boolean' ? t('Neural rendering: not recorded') : game.neural ? t('Neural rendering: chosen') : t('Neural rendering: not chosen');
    const notOk = game.files.filter((file) => file.state !== 'ok').length;
    lines.push('', `== ${game.name}`,
      [t('Store: {store}', { store: game.store }), game.bitness ? t('API: {api} {bits}-bit', { api: game.api, bits: game.bitness }) : t('API: {api}', { api: game.api }), t('Mode: {mode}', { mode: game.mode }), t('Loader: {file}', { file: game.loader })].join(' · '),
      t('Folder: {folder}', { folder: game.exeDir }),
      [t('Installed: {date}', { date: game.installedAt }), optimfg, game.sharedEffects ? t('Own effects mod kept: yes') : t('Own effects mod kept: no')].join(' · '),
      [neural, game.neuralModel ? t('model: {model}', { model: game.neuralModel }) : t('model: unknown')].join(' · '),
      [t('Files: {count}', { count: game.files.length }), game.healthy ? t('all OK') : tn('{count} not OK', '{count} not OK', notOk)].join(' · '),
      game.removedLooks.length ? t('Removed included looks: {looks}', { looks: game.removedLooks.join(', ') }) : t('Removed included looks: none'),
      game.running ? t('Running now: yes') : t('Running now: no'));
    for (const file of game.files.filter((item) => item.state !== 'ok')) lines.push(`  ${file.state}: ${file.path}`);
    if ((game.tools || []).length) lines.push(t('Other tools in the Community folder: {tools}', { tools: game.tools.map((tool) => `${tool.name} (${tool.packages.join(', ')})`).join('; ') }));
    if ((game.loaders || []).length) {
      lines.push(t('Loader files beside the game:'));
      for (const item of game.loaders) lines.push(`  ${item.file} (${item.size} bytes): ${item.from}`);
    }
    for (const log of game.logs) {
      lines.push('', `-- ${tn('{file} ({size} bytes), last {count} lines', '{file} ({size} bytes), last {count} lines', log.last.length, { file: log.name, size: log.size })}`);
      lines.push(...log.last.map((line) => `  ${line}`));
    }
  }
  lines.push('', t('This report was made on this PC. It is only sent when you choose Send logs.'));
  let text = lines.join('\r\n');
  if (home) text = text.split(home).join('%USERPROFILE%');
  return text;
}

/** Writes the report to `dir` and returns its path. translator: the labels' language (English by default; see formatReport). */
async function writeReport(dir, report, translator = ENGLISH) {
  await fs.mkdir(dir, { recursive: true });
  const stamp = report.createdAt.replace(/[:.]/g, '-').replace('T', ' ').slice(0, 19);
  const file = path.join(dir, `OptiShade report ${stamp}.txt`);
  await fs.writeFile(file, `﻿${formatReport(report, os.homedir(), translator)}`, { encoding: 'utf8', flag: 'wx' });
  return file;
}

module.exports = { collectReport, formatReport, writeReport };
// Loaded after the exports above: it uses formatReport.
module.exports.createLogPackage = require('./log-package.cjs').createLogPackage;
module.exports.uploadLogPackage = require('./upload.cjs').uploadLogPackage;
