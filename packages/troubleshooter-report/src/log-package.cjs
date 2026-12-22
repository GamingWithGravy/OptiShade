'use strict';

// "Send logs": one zip the user saves and shares where they choose (nothing is
// uploaded). It holds the Troubleshooter report (text and data), what the user says
// happened, a short list of questions that help, every OptiShade log from each game
// and from the launcher, the PC summary from the hardware check, and, when the user
// ticks it, the game's newest crash dumps. The Windows user folder is written as
// %USERPROFILE% in every text file. Zipped with Windows' own tar.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const winTar = require('@optishade/win-tar');
const { formatReport } = require('./index.cjs');
const { gpuCrashSummaries } = require('./gpu-crash-summary.cjs');
const i18n = require('@optishade/i18n');

const { t } = i18n;
// The files in the zip are for whoever helps, so they're in English; the messages the window shows follow the launcher.
const ENGLISH = i18n.createTranslator(i18n.DEFAULT_LANGUAGE);

const LOG_BYTES = 4 * 1024 * 1024;   // per log: its last 4 MB
const DUMP_BYTES = 160 * 1024 * 1024; // crash dumps, all together (they zip to a fraction)
const NEWEST_DUMP_BYTES = 400 * 1024 * 1024; // ...and the newest one on its own
const DUMP_DAYS = 14;
const MAX_PACKAGE = 400 * 1024 * 1024;

const QUESTIONS = [
  'What were you doing just before it happened (menu, loading, in flight, changing a setting)?',
  'Does it happen every time? If not, how often?',
  'What did you expect, and what happened instead?',
  'Did it start after a change (an update, a new look, another mod, a driver)?',
].map((line) => `- ${line}\r\n`).join('');

function scrub(text, home) {
  if (!home) return String(text);
  // Plain, and as JSON writes it (backslashes doubled).
  return String(text).split(home).join('%USERPROFILE%').split(home.replace(/\\/g, '\\\\')).join('%USERPROFILE%');
}

async function tail(file, limit) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return { text: buffer.toString('utf8'), cut: size > limit, size };
  } finally {
    await handle.close();
  }
}

const safeName = (name) => String(name).replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(0, 80) || 'file';

// The settings in use, so a report about the picture can be compared with an earlier one. UTF-16 files are written as UTF-8.
const SETTINGS = ['OptiShade/Fusion.ini', 'OptiShade/OptiShadeEffects.ini', 'OptiShade/OptiShadePrefs.ini', 'OptiShade/OptiShade.ini', 'OptiShade/View.ini', 'OptiShade/dlss5-feed.cfg', 'OptiShade/glass-cockpit-dlss-fix.ini', 'OptiShade/Plugins/dlssg_sm86.ini', 'RTXMFG-Universal.json', 'RTXMFG-Universal.status.json', 'FS24NativeTonemapper.ini'];
const SETTINGS_BYTES = 256 * 1024;

async function settingsFiles(exeDir) {
  const found = [];
  const read = async (file, name) => {
    const bytes = await fs.readFile(file).catch(() => null);
    if (!bytes || bytes.length > SETTINGS_BYTES) return null;
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8').replace(/^\ufeff/, '');
    found.push({ name, text });
    return text;
  };
  let effects = null;
  for (const name of SETTINGS) {
    const text = await read(path.join(exeDir, ...name.split('/')), path.basename(name));
    if (name.endsWith('OptiShadeEffects.ini')) effects = text;
  }
  // The look in use, when it is one of the game's own.
  const preset = effects && /^PresetPath=(.+)$/m.exec(effects)?.[1].trim();
  if (preset) {
    const folder = path.join(exeDir, 'OptiShade');
    const file = path.resolve(folder, preset);
    if (/\.ini$/i.test(file) && file.toLowerCase().startsWith(`${folder.toLowerCase()}${path.sep}`)) await read(file, `Look in use - ${path.basename(file)}`);
  }
  return found;
}

// Games whose own log is plain text in a known place.
function gameLogFiles(game, home) {
  const exe = String(game.exeName || '').toLowerCase();
  if (exe === 'x-plane.exe') return [path.join(game.exeDir, 'Log.txt')];
  if (exe === 'dcs.exe') return ['DCS', 'DCS.openbeta'].map((name) => path.join(home, 'Saved Games', name, 'Logs', 'dcs.log'));
  return [];
}

// The first dump NVIDIA frame generation wrote for a crash named in the report (its folder only).
async function streamlineDumps(report, streamlineDir) {
  const found = [];
  for (const game of report.games || []) {
    for (const { streamlineCrash } of game.logs || []) {
      if (!streamlineCrash) continue;
      const file = path.resolve(streamlineCrash.dump);
      if (!file.toLowerCase().startsWith(`${path.resolve(streamlineDir).toLowerCase()}${path.sep}`) || !/\.dmp$/i.test(file)) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) found.push({ name: `Streamline crash dump - ${game.name} - ${path.basename(path.dirname(file))}.dmp`, file, size: stat.size, at: Infinity });
    }
  }
  return found;
}

// What Fusion Engine wrote when a game stopped showing frames with its window in front: its threads, for a hang.
async function stallDumps(report) {
  const found = [];
  for (const game of report.games || []) {
    if (!game.exeDir) continue;
    // Fusion Engine's own dump of a hang, and the neural feed add-on's dump of a crash it caught.
    for (const [name, label] of [['Fusion-stall.dmp', 'Stopped showing frames'], ['dlss5-feed-crash.dmp', 'Neural feed crash']]) {
      const file = path.join(game.exeDir, 'OptiShade', name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile() && stat.mtimeMs >= Date.now() - DUMP_DAYS * 86_400_000) found.push({ name: `${label} - ${game.name}.dmp`, file, size: stat.size, at: Infinity });
    }
  }
  return found;
}

// The game's crash dumps from Windows' crash dump folder, newest first, within the size budget.
async function crashDumps(exeNames, crashDir, first = []) {
  const since = Date.now() - DUMP_DAYS * 86_400_000;
  const stems = exeNames.map((name) => path.basename(name, path.extname(name)).toLowerCase()).filter(Boolean);
  const found = [...first];
  for (const name of await fs.readdir(crashDir).catch(() => [])) {
    if (!/\.dmp$/i.test(name) || !stems.some((stem) => name.toLowerCase().startsWith(stem))) continue;
    const stat = await fs.stat(path.join(crashDir, name)).catch(() => null);
    if (stat && stat.mtimeMs >= since) found.push({ name, file: path.join(crashDir, name), size: stat.size, at: stat.mtimeMs });
  }
  found.sort((a, b) => b.at - a.at);
  const picked = [];
  const skipped = [];
  let total = 0;
  for (const dump of found) {
    if (total + dump.size <= DUMP_BYTES || (!picked.length && dump.size <= NEWEST_DUMP_BYTES)) { picked.push(dump); total += dump.size; } else skipped.push(dump);
  }
  return { picked, skipped };
}

/**
 * Builds the zip at `destination`.
 * @param {{report: object, destination: string, description?: string, includeDumps?: boolean, exeNames?: string[],
 *   launcherLogsDir?: string, hardware?: object|null, workDir: string, home?: string, crashDir?: string, tarPath?: string,
 *   translator?: {t: Function, tn: Function}}} input translator: Report.txt's labels (English by default)
 * @returns {Promise<{file: string, size: number, logs: number, dumps: number, dumpsSkipped: number}>}
 */
// The traffic livery tool for VATSIM (FSLTL): where each Flight Simulator's settings file says its packages are,
// whether the tool's base package is in that Community folder (and whether it is a link to elsewhere), and the tool's
// own settings and newest logs. Its common problems are a Community folder it can't find (two sims' settings files)
// and packages installed in two different ways. Null when the tool isn't on this PC.
const SIM_SETTINGS = [
  ['MSFS 2020 (Microsoft Store)', ['LOCALAPPDATA', 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt']],
  ['MSFS 2020 (Steam)', ['APPDATA', 'Microsoft Flight Simulator', 'UserCfg.opt']],
  ['MSFS 2024 (Microsoft Store)', ['LOCALAPPDATA', 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt']],
  ['MSFS 2024 (Steam)', ['APPDATA', 'Microsoft Flight Simulator 2024', 'UserCfg.opt']],
];
async function trafficLiveries(env = process.env) {
  const injector = path.join(env.APPDATA || '', 'fsltl-trafic-injector');
  const lines = [];
  let found = Boolean(await fs.stat(injector).catch(() => null));
  let settingsFiles = 0;
  for (const [label, [base, ...rest]] of SIM_SETTINGS) {
    if (!env[base]) continue;
    const file = path.join(env[base], ...rest);
    const text = await fs.readFile(file, 'utf8').catch(() => null);
    if (text === null) continue;
    settingsFiles += 1;
    const packages = /^\s*InstalledPackagesPath\s+"([^"]+)"/m.exec(text)?.[1] || null;
    lines.push(`${label}: ${file}`, `  packages: ${packages || '(not set in the file)'}`);
    if (!packages) continue;
    const community = path.join(packages, 'Community');
    for (const name of ['fsltl-traffic-base', 'fsltl-traffic-liveries-v2', 'fsltl-traffic-liveries']) {
      const stat = await fs.lstat(path.join(community, name)).catch(() => null);
      if (!stat) continue;
      found = true;
      lines.push(`  ${name}: ${stat.isSymbolicLink() ? `a link to ${await fs.readlink(path.join(community, name)).catch(() => '?')}` : 'a folder in Community'}`);
    }
    const count = (await fs.readdir(community).catch(() => [])).length;
    lines.push(`  Community folder: ${count} entries`);
  }
  if (!found) return null;
  if (settingsFiles > 1) lines.push('', 'Note: more than one Flight Simulator settings file. The traffic tool can pick the wrong one and miss its liveries (its own help says to rename the one of the sim not in use).');
  const files = [];
  const config = await fs.readFile(path.join(injector, 'fsltl-trafficinjector-config.json'), 'utf8').catch(() => null);
  if (config !== null) files.push({ name: 'fsltl-trafficinjector-config.json', text: config });
  const logDir = path.join(injector, 'Logs');
  const logs = [];
  for (const name of await fs.readdir(logDir).catch(() => [])) {
    const stat = await fs.stat(path.join(logDir, name)).catch(() => null);
    if (stat?.isFile()) logs.push({ name, at: stat.mtimeMs });
  }
  for (const { name } of logs.sort((a, b) => b.at - a.at).slice(0, 2)) {
    const part = await tail(path.join(logDir, name), LOG_BYTES);
    if (part) files.push({ name, text: part.text });
  }
  return { summary: `Traffic liveries (FSLTL), as found on this PC (read only):\n\n${lines.join('\n')}\n`, files };
}

async function createLogPackage({ report, destination, description = '', includeDumps = false, exeNames = [], launcherLogsDir = null, hardware = null, workDir, home = os.homedir(),
  crashDir = path.join(process.env.LOCALAPPDATA || '', 'CrashDumps'), streamlineDir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'NVIDIA', 'Streamline'), tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), translator = ENGLISH }) {
  if (String(description).length > 12000) throw new Error(t('That description is too long. Keep it under {count} characters.', { count: '12,000' }));
  const stage = path.join(workDir, `logs-${Date.now()}`);
  await fs.mkdir(stage, { recursive: true });
  const write = async (relative, text) => {
    const file = path.join(stage, ...relative.split('/'));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `\ufeff${scrub(text, home).replace(/\r?\n/g, '\r\n')}`, 'utf8');
  };
  try {
    const said = String(description || '').trim();
    await write('What happened.txt', said ? `What the user says happened (not checked by OptiShade):\n\n${said}\n` : 'The user didn\'t describe what happened.\n');
    await write('Questions that help.txt', `If you can, answer these when you share this file:\n\n${QUESTIONS}`);
    // NVIDIA's GPU crash summary from the game's newest crash dumps: a few lines, sent even when the dumps aren't.
    const { picked: gameDumps, skipped: bigDumps } = await crashDumps(exeNames, crashDir);
    const gpuCrashes = await gpuCrashSummaries([...gameDumps, ...bigDumps].sort((a, b) => b.at - a.at).slice(0, 6));
    const gpuSection = gpuCrashes.length ? `\n== NVIDIA GPU crash summaries (from the game's crash dumps)\n${gpuCrashes.map((item) => `-- ${item.name}\n${item.lines.map((line) => `  ${line}`).join('\n')}`).join('\n')}\n` : '';
    await write('Report.txt', formatReport(report, home, translator) + gpuSection);
    for (const item of gpuCrashes) await write(`Crash dumps/GPU crash summary - ${safeName(item.name)}.json.txt`, item.json);
    await write('Report.json', JSON.stringify(report, null, 2));
    if (hardware) await write('PC.json', JSON.stringify(hardware, null, 2));

    // Every OptiShade log, from each game and from the launcher.
    let logs = 0;
    const sources = report.games.map((game) => ({ folder: path.join(game.exeDir, 'OptiShade'), into: `Logs/${safeName(game.name)}` }));
    if (launcherLogsDir) sources.push({ folder: launcherLogsDir, into: 'Logs/Launcher' });
    for (const { folder, into } of sources) {
      for (const name of await fs.readdir(folder).catch(() => [])) {
        if (!/\.log$/i.test(name)) continue;
        const part = await tail(path.join(folder, name), LOG_BYTES);
        // A log the game still holds can't be read: said, so a missing log isn't taken for one never written.
        if (!part) {
          await write(`${into}/${safeName(name)}.txt`, `[${name} is there but couldn't be read: the game, or another program, still had it open. Close the game and send logs again to include it.]\n`);
          continue;
        }
        await write(`${into}/${safeName(name)}.txt`, `${part.cut ? `[The last ${LOG_BYTES / 1048576} MB of ${Math.round(part.size / 1048576)} MB]\n` : ''}${part.text}`);
        logs += 1;
      }
    }

    // The RTX 20 and 30 frame generation package's own logs (the newest two): they say why the game's DLSS Frame
    // Generation stayed off (another frame generation mod seen, GPU scheduling off, a driver too old, a load error).
    for (const game of report.games) {
      const folder = path.join(game.exeDir, 'OptiShade', 'Plugins', 'dlssg_sm86', 'logs');
      const found = [];
      for (const name of await fs.readdir(folder).catch(() => [])) {
        const stat = await fs.stat(path.join(folder, name)).catch(() => null);
        if (stat?.isFile()) found.push({ name, at: stat.mtimeMs });
      }
      for (const { name } of found.sort((a, b) => b.at - a.at).slice(0, 2)) {
        const part = await tail(path.join(folder, name), LOG_BYTES);
        if (!part) continue;
        await write(`Logs/${safeName(game.name)}/RTX 20-30 frame generation - ${safeName(name)}.txt`, part.text);
        logs += 1;
      }
    }

    // The depth pictures X-Plane's check saves (greys only, small).
    for (const game of report.games) {
      const folder = path.join(game.exeDir, 'OptiShade', 'XPlane');
      for (const name of (await fs.readdir(folder).catch(() => [])).filter((item) => /^depth-\d+-\d+\.bmp$/i.test(item)).slice(0, 8)) {
        const into = path.join(stage, 'Logs', safeName(game.name), 'XPlane');
        await fs.mkdir(into, { recursive: true });
        await fs.copyFile(path.join(folder, name), path.join(into, safeName(name)));
      }
    }

    for (const game of report.games) {
      for (const { name, text } of await settingsFiles(game.exeDir)) await write(`Settings/${safeName(game.name)}/${safeName(name)}.txt`, text);
    }

    // The game's own log, where it is known: a crash often says why there.
    for (const game of report.games) {
      for (const file of gameLogFiles(game, home)) {
        const part = await tail(file, LOG_BYTES);
        if (!part) continue;
        await write(`Logs/${safeName(game.name)}/Game - ${safeName(path.basename(file))}.txt`, part.text);
        logs += 1;
      }
    }

    // AtmosphereMod's own install log (its shader build), when a game has it.
    if (report.games.some((game) => game.atmosphere)) {
      const part = await tail(path.join(process.env.LOCALAPPDATA || '', 'AtmosphereMod', 'logs', 'install.log'), LOG_BYTES);
      if (part) { await write('Logs/AtmosphereMod/install.log.txt', part.text); logs += 1; }
    }

    // FS24 Native Tonemapper's own diagnostics (beside the game EXE, where its installer puts it), when it is there.
    for (const game of report.games) {
      const part = await tail(path.join(game.exeDir, 'FS24NativeTonemapper-diagnostics.txt'), LOG_BYTES);
      if (!part) continue;
      await write(`Logs/${safeName(game.name)}/FS24NativeTonemapper-diagnostics.txt`, part.text);
      logs += 1;
    }

    // The traffic livery tool for VATSIM, when a Flight Simulator is in the report and the tool is on this PC.
    if (report.games.some((game) => /Flight Simulator/i.test(game.name))) {
      const traffic = await trafficLiveries().catch(() => null);
      if (traffic) {
        await write('Logs/Traffic liveries/Community folders.txt', traffic.summary);
        for (const file of traffic.files) { await write(`Logs/Traffic liveries/${safeName(file.name)}.txt`, file.text); logs += 1; }
      }
    }

    // Crash dumps (only when ticked): copied as they are, they can contain memory contents.
    let dumps = { picked: [], skipped: [] };
    if (includeDumps) {
      dumps = await crashDumps(exeNames, crashDir, [...await stallDumps(report), ...await streamlineDumps(report, streamlineDir)]);
      for (const dump of dumps.picked) {
        await fs.mkdir(path.join(stage, 'Crash dumps'), { recursive: true });
        await fs.copyFile(dump.file, path.join(stage, 'Crash dumps', safeName(dump.name)));
      }
      if (dumps.skipped.length) await write('Crash dumps/Left out.txt', `Too big to include (over ${DUMP_BYTES / 1048576} MB together):\n${dumps.skipped.map((dump) => `${dump.name} (${Math.round(dump.size / 1048576)} MB)`).join('\n')}\n`);
    }

    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temp = `${destination}.${process.pid}.tmp.zip`;
    await fs.rm(temp, { force: true });
    try {
      winTar.pack({ from: stage, zip: temp, tarPath });
    } catch {
      throw new Error(t("The logs couldn't be zipped."));
    }
    const { size } = await fs.stat(temp);
    if (size > MAX_PACKAGE) { await fs.rm(temp, { force: true }); throw new Error(t('The logs came to more than {size}. Try again without crash dumps.', { size: '400 MB' })); }
    await fs.rm(destination, { force: true });
    await fs.rename(temp, destination);
    return { file: destination, size, logs, dumps: dumps.picked.length, dumpsSkipped: dumps.skipped.length };
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { createLogPackage, trafficLiveries };
