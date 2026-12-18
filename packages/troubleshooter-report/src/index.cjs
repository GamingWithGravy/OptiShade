'use strict';

// Troubleshooter report: checks every game OptiShade is installed in and writes
// a plain-text report on this PC. It reads only (receipts, the game's OptiShade
// folder, OptiShade's logs) and sends nothing anywhere. The user's profile
// folder is written as %USERPROFILE% so a report can be shared privately.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const i18n = require('@optishade/i18n');

// A saved report is for whoever helps: English unless the caller asks for another language.
const ENGLISH = i18n.createTranslator(i18n.DEFAULT_LANGUAGE);

const LOG_TAIL_BYTES = 64 * 1024;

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
const IGNORED_ERROR = /NR compatibility: equivalent|NGX feature requirements: (feature 18|SuperSampling)|present result: 87A0001|ignored when delivered via a <meta>|DEBUG\s*\||, middle error [\d.]+%|Check done: \d+ pictures copied, \d+ left out, 0 failed|Failed to create VR dashboard overlay because SteamVR is not loaded|FSR4ModelSelection::Hook Couldn't hook model selection|path failed at .*trying the other direction/i;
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
const OVER_BUDGET_MB = /Allocated ([\d.]+)MB which is more than allowed by the VRAM budget ([\d.]+)MB/i;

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
    return { size, lines };
  } finally {
    await handle.close();
  }
}

// The effects runtime writes an entry's level once, at its first line; the lines under it (a compiler's messages) carry
// none. Those under a warning are warnings: an effect that compiled with a message in it works, whatever the message
// calls itself.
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
    logs.push({ name, size: tail.size, gpuCrash, streamlineCrash: crashes.length ? { count: crashes.length, at: crashes[0][1], dump: crashes[0][2] } : null, errors: errors.slice(-20), gameMessages: gameMessages.slice(-20), gameMessageCount: gameMessages.length, smoothMotion: !before && tail.lines.some((line) => SMOOTH_MOTION.test(line)), fgDx11: !before && tail.lines.some((line) => FG_DX11.test(line)), dx11BridgeFailing: !before && tail.lines.filter((line) => DX11_BRIDGE_FAILING.test(line)).length >= 10, overBudget: !before ? overBudgetOf(tail.lines) : null, fgGpuLost: !before && tail.lines.some((line) => FG_GPU_LOST.test(line)), nrGpuLost: !before && tail.lines.some((line) => NR_GPU_LOST.test(line)), last: tail.lines.slice(-LOG_LINES) });
  }
  return logs;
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
 * @param {{appVersion: string, library: {games: object[], system?: {gpus: string[]}}, tools: {readReceipt: Function, verify: Function, inventory: Function, isRunning: Function}, now?: Date, translator?: {t: Function, tn: Function}}} input
 * @param {{t: Function, tn: Function}} [translator] the findings' language (the launcher's own by default; English for a
 *   saved report). Also accepted as input.translator.
 */
async function collectReport({ appVersion, library, tools, now = new Date(), translator: given = null }, translator = given || i18n) {
  const { t, tn } = translator;
  const findings = [];
  const games = [];
  const installed = (library?.games || []).filter((game) => game.installed);

  for (const game of installed) {
    const receipt = await tools.readReceipt(game.installKey).catch(() => null);
    if (!receipt) continue;
    const verify = await tools.verify(game.installKey).catch((error) => ({ healthy: false, files: [], error: error.message }));
    const inventory = receipt.sharedEffects ? null : await tools.inventory({ exeDir: receipt.exeDir, receipt }).catch(() => null);
    const running = await tools.isRunning(game.exePath).catch(() => false);
    const logs = await readLogs(receipt.exeDir, receipt.installedAt);
    const swapper = await findDlssSwapper(receipt.exeDir).catch(() => []);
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
    };
    games.push(entry);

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
      findings.push({ level: 'warning', game: game.name, title: t('DLSS Swapper changed DLSS files in this game'), detail, fix: t("Pick DLSS versions on OptiShade's Driver settings page instead (file by file, for each game). Reset this game in DLSS Swapper, then press Update in the Library.") });
    }
    // Every game that started with OptiShade has a Fusion Engine log: without one it wasn't started, or couldn't write it.
    if (receipt.mode === 'full' && !logs.some((log) => /^fusion\.log$/i.test(log.name))) {
      findings.push({ level: 'info', game: game.name, title: t('No log from this game'), detail: t("Either you haven't started it since installing OptiShade, or it can't write to its OptiShade folder (then your settings and looks can't be saved either)."), fix: t('If you have started it, run OptiShade as administrator once and press Update for this game.') });
    }
    if (entry.neural && entry.neuralModel !== 'installed') {
      const model = { file: 'nvngx_dlssnr.dll' };
      findings.push({ level: 'warning', game: game.name, title: entry.neuralModel === 'other' ? t('Another neural rendering model is beside the game') : t('The neural rendering model is missing'), detail: entry.neuralModel === 'other' ? t("The {file} there isn't OptiShade's, and one made for other cards won't run.", model) : t("{file} isn't beside the game.", model), fix: t('Press Update for this game with the neural rendering model ticked.') });
    }
    for (const message of entry.conflicts) findings.push({ level: 'warning', game: game.name, title: t('Another mod in the game folder'), detail: message, fix: t('Remove the other mod, or keep it and check both work.') });
    for (const item of entry.missingEffects) findings.push({ level: 'warning', game: game.name, title: t('Effect missing: {file}', { file: item.file }), detail: t('Used by {looks}.', { looks: item.looks.join(', ') }), fix: t('Open Image Effects > FX for this game and press Find missing effects to search the free collections OptiShade knows. You can also add the file yourself with Add effect files, or switch to another look.') });
    for (const log of logs.filter((item) => item.errors.length)) findings.push({ level: 'warning', game: game.name, title: t('Errors in {file}', { file: log.name }), detail: log.errors.slice(-3).join(' / '), fix: t('Send this report so we can look at the errors.') });
    for (const log of logs.filter((item) => item.gameMessageCount)) findings.push({ level: 'info', game: game.name, title: tn("The game's own Streamline reported {count} message", "The game's own Streamline reported {count} messages", log.gameMessageCount), detail: t('Fusion Engine copies these into {file}. They come from the game, not OptiShade. Latest: {message}', { file: log.name, message: log.gameMessages.slice(-1)[0] }), fix: t('Nothing to do, unless frame generation or Reflex acts up. Then send this report.') });
    for (const { gpuCrash } of logs.filter((item) => item.gpuCrash)) {
      findings.push({ level: 'problem', game: game.name, title: t('The graphics card was lost, and the GPU crash recorder wrote down where'), detail: [gpuCrash.reason, gpuCrash.first, gpuCrash.fault].filter(Boolean).join(' / ') || t('{file} is in the logs.', { file: 'GPU crash.log' }), fix: t('Send these logs, which include {file}. Once the crash is found, turn the recorder off again on the Monitoring page, as it costs a little performance.', { file: 'GPU crash.log' }) });
    }
    for (const { streamlineCrash: crash } of logs.filter((item) => item.streamlineCrash)) {
      findings.push({ level: 'problem', game: game.name, title: t('The game crashed, and NVIDIA Streamline saved a crash dump'), detail: tn("First seen {at}, {count} time in the log. Streamline saves a dump for any crash in the game, so frame generation didn't necessarily cause it. The log alone can't say what did.", "First seen {at}, {count} times in the log. Streamline saves a dump for any crash in the game, so frame generation didn't necessarily cause it. The log alone can't say what did.", crash.count, { at: crash.at }), fix: t('Send logs with crash dumps ticked, or send this file too: {file}. To find where the graphics card stopped next time, turn on the GPU crash recorder (OptiShade menu > Monitoring), press Save settings and play until it happens again.', { file: path.win32.normalize(crash.dump) }) });
    }
    if (logs.some((item) => item.nrGpuLost)) findings.push({ level: 'problem', game: game.name, title: t('The graphics card stopped responding while neural rendering was on'), detail: t('OptiShade turned neural rendering off for this game so it starts normally.'), fix: t('Send this report. To try again, turn it on in the OptiShade menu. A lower strength or the power guard puts less load on the card.') });
    if (logs.some((item) => item.fgGpuLost)) findings.push({ level: 'problem', game: game.name, title: t('The graphics card stopped responding while frame generation was on'), detail: t('OptiShade turned frame generation off for this game so it starts normally.'), fix: t('Send this report. To try again, turn it on in the OptiShade menu at 2x first.') });
    for (const { overBudget: over } of logs.filter((item) => item.overBudget)) {
      const detail = over.worst
        ? tn("NVIDIA Streamline warned about it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", "NVIDIA Streamline warned about it {count} times, at worst {used} MB against {budget} MB. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", over.count, { used: over.worst.used, budget: over.worst.budget })
        : tn("NVIDIA Streamline warned about it {count} times. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", "NVIDIA Streamline warned about it {count} times. Past that, Windows moves textures into your PC's main memory, which causes stutters and a frame rate that drops the longer you play. VR hits this limit much sooner, because each eye has its own picture.", over.count);
      findings.push({ level: 'warning', game: game.name, title: t('The game used more graphics memory than Windows lets it have'), detail, fix: t("Lower the game's texture and terrain detail, and in VR the headset's resolution. Neural rendering and the look in the headset use memory too, so in VR turn them off first if the frame rate drops over time.") });
    }
    if (logs.some((item) => item.dx11BridgeFailing)) findings.push({ level: 'warning', game: game.name, title: t('The upscaler failed frame after frame in DirectX 11'), detail: t("Fusion Engine runs a DirectX 11 game's DLSS, FSR or XeSS through DirectX 12, and that failed on every frame. The result is a black world under the menus and cockpit screens. Version {version} and later recover from this.", { version: '1.0.76' }), fix: t("Update OptiShade, then press Update in the Library. If the game can run in DirectX 12, switch to that. If not, turn the game's upscaler off.") });
    if (logs.some((item) => item.fgDx11)) findings.push({ level: 'warning', game: game.name, title: t("The game ran in DirectX 11, where DLSS Frame Generation doesn't work"), detail: t("NVIDIA's frame generation, and OptiMFG with it, only runs in DirectX 12. The game's own Frame Generation switch stays on in DirectX 11 but makes no frames."), fix: t('Switch the game to DirectX 12 in its graphics settings, then restart it.') });
    if (logs.some((item) => item.smoothMotion)) findings.push({ level: 'warning', game: game.name, title: t('NVIDIA Smooth Motion was on the last time the game ran'), detail: t("The two can't run together, so Fusion Engine stepped aside: the menu it hosts, its frame generation and neural rendering on the finished picture were off."), fix: t('Open Driver settings in OptiShade, pick this game and set NVIDIA Smooth Motion to Blocked (Windows will ask for permission), or turn it off in the NVIDIA App (Graphics > the game > Smooth Motion). Then start the game again. With OptiShade in the game, Smooth Motion is the most common cause of a black screen with the sound still playing.') });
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
    `${t('Games found: {count}', { count: report.gamesFound })} · ${t('OptiShade installed in: {count}', { count: report.games.length })}`,
    '',
    `== ${t('Findings')}`,
    ...report.findings.map((item) => `[${LEVEL[item.level]}] ${item.game ? `${item.game}: ` : ''}${item.title}${item.detail ? `. ${item.detail}` : ''}${item.fix ? `\n          ${t('What to do: {fix}', { fix: item.fix })}` : ''}`),
  ];
  for (const game of report.games) {
    const optimfg = game.optimfg ? t('OptiMFG: installed') : game.framesByFusion ? t('OptiMFG: frames made by Fusion Engine') : t('OptiMFG: not installed');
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
    for (const log of game.logs) {
      lines.push('', `-- ${tn('{file} ({size} bytes), last {count} lines', '{file} ({size} bytes), last {count} lines', log.last.length, { file: log.name, size: log.size })}`);
      lines.push(...log.last.map((line) => `  ${line}`));
    }
  }
  lines.push('', t('This report was made on this PC. Nothing was sent anywhere.'));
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
