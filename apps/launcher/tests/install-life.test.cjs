'use strict';

// The launcher's own install code from the window's request to the files in a made-up game folder: review, install,
// update, repair and removal, each through the channel the window uses. Nothing is downloaded (the network is refused)
// and no real game is touched.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..', '..');
const runtimesDir = path.join(root, 'delete when work is complete', 'runtime-builds');
const skip = fs.existsSync(path.join(runtimesDir, 'upscaling-runtime', '64')) ? false : 'the runtimes aren\'t built on this PC';

// Electron's part of it: the channels are kept here and called directly.
const channels = new Map();
const load = Module._load;
Module._load = function patched(name, ...rest) {
  if (name === 'electron') return { ipcMain: { handle: (channel, handler) => channels.set(channel, handler) }, shell: {}, dialog: {}, BrowserWindow: { getFocusedWindow: () => null } };
  return load.call(this, name, ...rest);
};
global.fetch = async () => { throw new Error('no network in this test'); };

const installerPackage = require('@optishade/game-installer');
// A game open on this PC (its EXE has the made-up one's name) doesn't change the result.
installerPackage.isGameRunning = async () => false;
const { planGame } = require('@optishade/fusion-planner');
const { registerInstallHandlers } = require('../src/main/install-ipc.cjs');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `optishade-life-${name}-`));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');

// A made-up release of the tone mapper, as its real zip unpacks.
function toneRelease() {
  const dir = temp('tone');
  write(path.join(dir, 'game', 'FS24NativeTonemapper.addon64'), 'the full release');
  write(path.join(dir, 'game', 'FS24NativeTonemapper', 'defaults.ini'), '[Defaults]\r\n');
  write(path.join(dir, 'game', 'FS24NativeTonemapper', 'Tools', 'PrepareShaders.exe'), 'tool');
  write(path.join(dir, 'app', 'manifest.json'), '{}');
  return { version: '1.1.3', gameFolder: path.join(dir, 'game'), communityApp: path.join(dir, 'app') };
}

async function life({ exe = 'FlightSimulator2024.exe', community = null, system = { hasNvidiaRtx: true, bestRtxSeries: 50, primaryGpu: { vendor: 'nvidia' } }, features = {} } = {}) {
  channels.clear();
  const data = temp('data');
  // Never this PC's own app data: removing OptiShade clears what it built for AtmosphereMod there.
  process.env.LOCALAPPDATA = path.join(data, 'Local');
  process.env.APPDATA = path.join(data, 'Roaming');
  const exeDir = temp('game');
  write(path.join(exeDir, exe), 'game');
  const installer = installerPackage.createInstaller({ dataDir: path.join(data, 'installs') });
  const base = { id: 'g1', installKey: 'steam-1', name: 'A game', store: 'steam', exePath: path.join(exeDir, exe), installDir: exeDir, exeConfirmed: true, bitness: 64, api: { primary: 'dx12' }, loaders: { slots: [], companions: [] }, features: { dlss: true, dlssFrameGeneration: true, fsr: false, xess: false, antiCheat: false, ...features } };
  const planned = async (options = {}) => {
    const owned = installerPackage.applyReceiptOwnership(structuredClone(base), await installer.readReceipt(base.installKey));
    return { ...owned, plan: planGame(owned, system, options) };
  };
  const library = { getPlannedGame: planned.bind(null, {}), planWithChoices: (_id, options) => planned(options), getPlanned: async () => ({ games: [await planned()] }), refresh: async () => ({ games: [await planned()] }) };
  const tone = installerPackage.toneMapper;
  const kept = { ensure: tone.ensureToneMapperRelease, install: tone.installToneMapper, community: installerPackage.atmosphere.communityFolder };
  const release = toneRelease();
  tone.ensureToneMapperRelease = async () => release;
  tone.installToneMapper = (options) => kept.install({ ...options, run: async () => ({ code: 0, output: 'COMPLETE failures=0' }) });
  installerPackage.atmosphere.communityFolder = async () => community;
  registerInstallHandlers({ installer, runtimesDir, fetchedPacksDir: path.join(data, 'effect-packs'), fetchedRuntimesDir: path.join(data, 'runtimes'), updateStateFile: null, library, requireTrustedRenderer: () => {} });
  const event = { sender: { isDestroyed: () => false, send: () => {} } };
  const call = async (channel, payload) => {
    const answer = await channels.get(channel)(event, payload);
    assert.equal(answer.ok, true, `${channel}: ${answer.error}`);
    return answer;
  };
  const bare = { gameId: 'g1', optimfg: false, nvidia: false, dlss5: false, upscalers: false, glassFix: false };
  const apply = async (choices = {}) => {
    const payload = { ...bare, ...choices };
    const { review } = await call('install:review', payload);
    assert.deepEqual(review.conflicts, []);
    const done = await call('install:apply', { ...payload, fingerprint: review.fingerprint });
    assert.ok(done.result, done.reason);
    return { review, result: done.result };
  };
  const file = (...parts) => path.join(exeDir, ...parts);
  const restore = () => { tone.ensureToneMapperRelease = kept.ensure; tone.installToneMapper = kept.install; installerPackage.atmosphere.communityFolder = kept.community; };
  return { installer, base, exeDir, data, call, apply, file, restore, bare, receipt: () => installer.readReceipt('steam-1') };
}

// The add-on on its own, as an earlier version put it in from "Your own add-ons".
async function addLoneCopy(game) {
  const bytes = 'one file on its own';
  write(game.file('OptiShade', 'FS24NativeTonemapper.addon64'), bytes);
  const receiptFile = fs.readdirSync(path.join(game.data, 'installs'), { recursive: true }).map((name) => path.join(game.data, 'installs', String(name))).find((name) => name.endsWith('.json') && read(name).includes('"loader"'));
  assert.ok(receiptFile, 'the receipt is on disk');
  const receipt = JSON.parse(read(receiptFile));
  receipt.files.push({ path: 'OptiShade/FS24NativeTonemapper.addon64', role: 'own-addon', kind: 'binary', size: bytes.length, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') });
  receipt.wanted = { ...receipt.wanted, ownAddons: ['FS24NativeTonemapper.addon64'] };
  write(receiptFile, JSON.stringify(receipt));
  assert.ok((await game.receipt()).files.some((item) => item.role === 'own-addon'));
}
const copies = (game) => fs.readdirSync(game.exeDir, { recursive: true }).map(String).filter((name) => /FS24NativeTonemapper\.addon64$/i.test(name));

test('tone mapper added as a single file: an update puts the full release in, with its tablet app, and one copy stays', { skip }, async () => {
  const community = temp('community');
  const game = await life({ community });
  try {
    await game.apply();
    await addLoneCopy(game);
    const { review, result } = await game.apply();
    assert.equal(review.toneMapperChosen, true);
    assert.equal(review.toneMapperEfb, path.join(community, 'fs24-native-tonemapper'), 'the review says where the tablet app goes');
    assert.ok(review.actions.some((item) => item.action === 'remove' && /FS24NativeTonemapper\.addon64$/.test(item.path)), 'and that the single file goes');
    assert.equal(result.status, 'installed');
    assert.deepEqual(copies(game), ['FS24NativeTonemapper.addon64']);
    assert.equal(read(game.file('FS24NativeTonemapper.addon64')), 'the full release');
    assert.ok(fs.existsSync(path.join(community, 'fs24-native-tonemapper', 'manifest.json')));
    // It stays with the next update and with a repair.
    await game.apply();
    await game.call('install:repair', { gameId: 'g1' });
    assert.deepEqual(copies(game), ['FS24NativeTonemapper.addon64']);
  } finally { game.restore(); }
});

test('tone mapper added as a single file beside the author\'s own install: only the author\'s stays, untouched', { skip }, async () => {
  const community = temp('community');
  const game = await life({ community });
  try {
    await game.apply();
    await addLoneCopy(game);
    write(game.file('FS24NativeTonemapper.addon64'), 'from the author\'s installer');
    const { review } = await game.apply();
    assert.equal(review.toneMapperOwn, true);
    assert.equal(review.toneMapperChosen, false);
    assert.deepEqual(copies(game), ['FS24NativeTonemapper.addon64']);
    assert.equal(read(game.file('FS24NativeTonemapper.addon64')), 'from the author\'s installer');
  } finally { game.restore(); }
});

test('repair never takes a single-file tone mapper away without the full one going in', { skip }, async () => {
  const game = await life({ community: temp('community') });
  try {
    await game.apply();
    await addLoneCopy(game);
    await game.call('install:repair', { gameId: 'g1' });
    assert.equal(copies(game).length, 1, 'still in the game');
    // Nor does an update while the full release can't be downloaded.
    installerPackage.toneMapper.ensureToneMapperRelease = async () => { throw new Error('offline'); };
    const { review } = await game.apply();
    assert.match(review.toneMapperProblem, /offline/);
    assert.equal(copies(game).length, 1, 'still in the game');
  } finally { game.restore(); }
});

test('what the player set in the launcher and the menu survives an update and a repair', { skip }, async () => {
  const game = await life({ exe: 'Game.exe', system: { hasNvidiaRtx: false, bestRtxSeries: null, primaryGpu: { vendor: 'amd' }, vendors: ['amd'] } });
  try {
    await game.apply();
    const fusion = game.file('OptiShade', 'Fusion.ini');
    const { applyCardOptions, readCardOptions } = installerPackage.cardOptions;
    let text = applyCardOptions(read(fusion), { upscaler: 'xess', spoof: 'off' });
    const mine = { Intensity: '0.6', Style: '2', CoolTarget: '0', Passes: '2' };
    text = installerPackage.cardOptions.applyCardOptions(text, {});
    for (const [key, value] of Object.entries(mine)) text = new RegExp(`^${key}\\s*=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}\\s*=.*$`, 'm'), `${key}=${value}`) : text.replace('[DlssNr]', `[DlssNr]\r\n${key}=${value}`);
    fs.writeFileSync(fusion, text);
    write(game.file('OptiShade', 'OptiShadePrefs.ini'), '[Appearance]\r\nAccent=3\r\n');
    for (const step of ['update', 'repair']) {
      if (step === 'update') await game.apply(); else await game.call('install:repair', { gameId: 'g1' });
      const now = read(fusion);
      assert.deepEqual(readCardOptions(now), { upscaler: 'xess', spoof: 'off' }, step);
      for (const [key, value] of Object.entries(mine)) assert.match(now, new RegExp(`^${key}\\s*=\\s*${value}\\s*$`, 'm'), `${key} after ${step}`);
      assert.match(read(game.file('OptiShade', 'OptiShadePrefs.ini')), /Accent=3/);
    }
  } finally { game.restore(); }
});

test('every on/off choice of the install page is taken, remembered and can be taken back', { skip }, async () => {
  const game = await life();
  try {
    await game.apply();
    const looks = (await game.call('install:review', game.bare)).review.lookOptions.map((look) => look.id);
    assert.ok(looks.length > 1);
    const saved = async (choice, name, value) => {
      const { review } = await game.apply(choice);
      assert.deepEqual(review.wanted[name], value, `${name} in the review`);
      const plain = (await game.call('install:review', { gameId: 'g1' })).review;
      assert.deepEqual(plain.wanted[name], value, `${name} remembered for the next update`);
    };
    for (const name of ['imageEffects', 'neural', 'nvidia', 'upscalers', 'glassFix', 'atmosphere']) {
      const asked = { neural: 'dlss5' }[name] || name;
      // Only switched off and back in the review where turning it on needs a download.
      await saved({ [asked]: false }, name, false);
      const on = (await game.call('install:review', { ...game.bare, [asked]: true })).review;
      assert.equal(on.wanted[name], true, `${name} can be switched on again`);
    }
    await game.apply({ imageEffects: false });
    assert.ok(!(await game.receipt()).files.some((item) => item.role === 'effects-runtime'), 'Image Effects off leaves its runtime out');
    await saved({ imageEffects: true, includedLooks: [looks[1]] }, 'includedLooks', [looks[1]]);
  } finally { game.restore(); }
});

test('removing OptiShade leaves the game folder as it was', { skip }, async () => {
  const game = await life({ community: temp('community') });
  try {
    write(game.file('notes.txt'), 'the player\'s');
    await game.apply({ toneMapper: true });
    const verify = (await game.call('install:verify', { gameId: 'g1' })).verify;
    assert.equal(verify.healthy, true);
    const { result } = await game.call('install:uninstall', { gameId: 'g1', keepSettings: false });
    assert.equal(result.status, 'uninstalled');
    const left = fs.readdirSync(game.exeDir, { recursive: true }).map(String).filter((name) => fs.statSync(game.file(name)).isFile()).sort();
    assert.deepEqual(left.filter((name) => !/^FS24NativeTonemapper-backup/.test(name)), ['FlightSimulator2024.exe', 'notes.txt']);
  } finally { game.restore(); }
});

test('removing it from all games takes only the ticked ones, tablet app included, and keeps settings when asked', { skip }, async () => {
  const community = temp('community');
  const game = await life({ community });
  try {
    await game.apply({ toneMapper: true });
    assert.ok(fs.existsSync(path.join(community, 'fs24-native-tonemapper')));
    write(game.file('OptiShade', 'OptiShadePrefs.ini'), '[Appearance]\r\nAccent=3\r\n');
    const { games } = await game.call('install:uninstall-all-review');
    assert.deepEqual(games.map((item) => [item.key, item.running]), [['steam-1', false]]);
    assert.deepEqual((await game.call('install:uninstall-all', { keys: ['another'], keepSettings: true })).results, []);
    assert.ok(await game.receipt(), 'a game that isn\'t ticked stays');
    const kept = await game.call('install:uninstall-all', { keys: ['steam-1'], keepSettings: true });
    assert.deepEqual(kept.results.map((item) => item.ok), [true]);
    assert.equal(kept.library.games[0].installed ?? null, null);
    assert.ok(!fs.existsSync(path.join(community, 'fs24-native-tonemapper')), 'the tablet app goes too');
    assert.match(read(game.file('OptiShade', 'OptiShadePrefs.ini')), /Accent=3/);
    // Put back in: the kept settings are the game's again. Then everything goes.
    await game.apply();
    assert.match(read(game.file('OptiShade', 'OptiShadePrefs.ini')), /Accent=3/);
    await game.call('install:uninstall-all', { keys: ['steam-1'], keepSettings: false });
    const left = fs.readdirSync(game.exeDir, { recursive: true }).map(String).filter((name) => fs.statSync(game.file(name)).isFile());
    assert.deepEqual(left.filter((name) => !/^FS24NativeTonemapper/.test(name)), ['FlightSimulator2024.exe']);
  } finally { game.restore(); }
});

test('another effects mod beside an install: the game page\'s button moves only that file, AtmosphereMod from elsewhere keeps running, and removal puts it back', { skip }, async () => {
  const game = await life({ community: temp('community') });
  const dataDir = temp('atmosphere');
  const foreign = { file: 'dxgi.dll', asLoader: true, version: '6.8.0', supportsAddons: true, menuKey: null };
  try {
    // OptiShade loads through winmm.dll here, as beside a mod that has dxgi.dll.
    game.base.loaders.slots = [{ file: 'dxgi.dll', owner: 'grading-mod' }];
    write(game.file('dxgi.dll'), 'a mod');
    await game.apply({});
    assert.equal((await game.receipt()).loader, 'winmm.dll');
    // Then the author's installer of AtmosphereMod brings an effects mod of its own.
    write(game.file('dxgi.dll'), 'their effects mod');
    write(game.file('AtmosphereMod.addon64'), 'the add-on');
    write(path.join(dataDir, 'shaders', 'one.cso'), 'x');
    write(game.file('ReShade.ini'), `[ATMOSPHEREMOD]\r\nDataPath=${dataDir}\r\nTunablesPath=${path.join(dataDir, 'tunables.ini')}\r\nRegisterSpace=51\r\n`);
    game.base.loaders.slots = [{ file: 'dxgi.dll', owner: 'effects-injector' }, { file: 'winmm.dll', owner: 'unknown' }];
    game.base.effects = { legacy: null, foreign };
    const { review } = await game.call('install:review', { ...game.bare, effectsChoice: 'set-aside' });
    assert.deepEqual(review.actions.filter((item) => item.action === 'set-aside').map((item) => item.path), ['dxgi.dll']);
    const { result } = await game.apply({ effectsChoice: 'set-aside' });
    assert.equal(result.status, 'installed');
    assert.ok(!fs.existsSync(game.file('dxgi.dll')));
    const ini = read(game.file('OptiShade', 'OptiShadeEffects.ini'));
    assert.match(ini, /GameFolderAddons=.*AtmosphereMod\.addon64/);
    assert.ok(ini.includes(`DataPath=${dataDir}`));
    assert.equal(read(game.file('AtmosphereMod.addon64')), 'the add-on');
    // The next update doesn't forget it.
    game.base.loaders.slots = [{ file: 'winmm.dll', owner: 'unknown' }];
    game.base.effects = { legacy: null, foreign: null };
    await game.apply({});
    await game.call('install:uninstall', { gameId: 'g1', keepSettings: false });
    assert.equal(read(game.file('dxgi.dll')), 'their effects mod');
  } finally { game.restore(); }
});

test('another effects mod put over OptiShade\'s own loader is kept when it is set aside, and removal puts it back', { skip }, async () => {
  const game = await life({ community: temp('community') });
  try {
    await game.apply({});
    const { loader } = await game.receipt();
    const ours = fs.readFileSync(game.file(loader));
    write(game.file(loader), 'their effects mod');
    game.base.loaders.slots = [{ file: loader, owner: 'effects-injector' }];
    game.base.effects = { legacy: null, foreign: { file: loader, asLoader: true, version: '6.8.0', supportsAddons: true, menuKey: null } };
    // A plain update does the same: the mod's file is never just replaced.
    const plain = (await game.call('install:review', game.bare)).review;
    assert.deepEqual(plain.actions.filter((item) => item.path === loader).map((item) => item.action), ['set-aside', 'create']);
    const { review } = await game.call('install:review', { ...game.bare, effectsChoice: 'set-aside' });
    assert.deepEqual(review.actions.filter((item) => item.path === loader).map((item) => item.action), ['set-aside', 'create']);
    const { result } = await game.apply({});
    assert.equal(result.status, 'installed');
    assert.ok(fs.readFileSync(game.file(loader)).equals(ours));
    game.base.loaders.slots = [];
    game.base.effects = { legacy: null, foreign: null };
    await game.call('install:uninstall', { gameId: 'g1', keepSettings: false });
    assert.equal(read(game.file(loader)), 'their effects mod');
  } finally { game.restore(); }
});

test('the game\'s folder was deleted first: the tone mapper\'s tablet app still goes, but not files changed since', { skip }, async () => {
  const community = temp('community');
  const app = path.join(community, 'fs24-native-tonemapper');
  const game = await life({ community });
  try {
    await game.apply({ toneMapper: true });
    assert.ok(fs.existsSync(path.join(app, 'manifest.json')));
    write(path.join(app, 'mine.txt'), 'the player\'s');
    fs.rmSync(game.exeDir, { recursive: true, force: true });
    const done = await game.call('install:uninstall-all', { keys: ['steam-1'], keepSettings: false });
    assert.deepEqual(done.results.map((item) => [item.ok, item.problems]), [[true, []]]);
    assert.deepEqual(fs.readdirSync(app), ['mine.txt']);
    assert.ok(!fs.existsSync(path.join(game.data, 'runtimes', 'fs24-tonemapper-app.json')));
  } finally { game.restore(); }
});

test('a tone mapper that can\'t be removed is said in words, not counted as a kept file', { skip }, async () => {
  const game = await life({ community: temp('community') });
  const tone = installerPackage.toneMapper;
  const remove = tone.removeToneMapper;
  try {
    await game.apply();
    tone.removeToneMapper = async () => { throw new Error('in use'); };
    const { result } = await game.call('install:uninstall', { gameId: 'g1', keepSettings: false });
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0], /couldn't be removed: in use/);
    assert.deepEqual(result.kept, []);
  } finally { tone.removeToneMapper = remove; game.restore(); }
});

// An add-on file with a version, as its version resource holds it.
const versioned = (version) => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(14), Buffer.from('ProductVersion\0', 'utf16le'), Buffer.alloc(2), Buffer.from(`${version}\0`, 'utf16le')]);

test('AtmosphereMod installed from elsewhere: it runs beside OptiShade with its own settings, is never touched, and its state is said', { skip }, async () => {
  const community = temp('community');
  const game = await life({ community });
  const newest = require('../../../components/atmosphere-mod/component.json').releases[0].version;
  const dataDir = temp('atmosphere');
  const addon = game.file('AtmosphereMod.addon64');
  const said = async () => (await game.call('install:review', game.bare)).review.atmosphereElsewhere;
  try {
    // Only its tablet app: the add-on itself isn't in the game.
    write(path.join(community, 'atmospheremod-weather', 'manifest.json'), '{}');
    assert.match((await said()).text, /tablet app is in your Community folder, but the add-on itself/);
    fs.writeFileSync(addon, versioned(newest));
    write(game.file('ReShade.ini'), `[GENERAL]\r\nX=1\r\n[ATMOSPHEREMOD]\r\nDataPath=${dataDir}\r\nTunablesPath=${path.join(dataDir, 'tunables.ini')}\r\nRegisterSpace=51\r\n`);
    assert.match((await said()).text, /shaders are missing/);
    write(path.join(dataDir, 'shaders', 'one.cso'), 'x');
    const good = await said();
    assert.equal(good.works, true);
    assert.equal(good.offer, false);
    assert.match(good.text, new RegExp(`not installed by OptiShade\\. Version ${newest.replaceAll('.', '\\.')} is up to date`));

    await game.apply();
    const ini = read(game.file('OptiShade', 'OptiShadeEffects.ini'));
    assert.match(ini, /GameFolderAddons=.*AtmosphereMod\.addon64/);
    assert.ok(ini.includes(`DataPath=${dataDir}`), 'with the settings its own installer wrote');
    assert.match(ini, /RegisterSpace=51/);
    assert.ok(fs.readFileSync(addon).equals(versioned(newest)));
    assert.ok(!(await game.receipt()).files.some((item) => /AtmosphereMod/.test(item.path)), 'it isn\'t OptiShade\'s');
    const { addonsElsewhere, describeElsewhere } = installerPackage.addonsElsewhere;
    const now = async () => (await addonsElsewhere({ exeDir: game.exeDir, receipt: await game.receipt(), latest: { atmosphere: newest }, community })).atmosphere;
    assert.equal(describeElsewhere('atmosphere', await now(), { runtime: true }).works, true);
    assert.match(describeElsewhere('atmosphere', await now(), { runtime: false }).text, /needs Image Effects/);

    // An older one and one that doesn't say its version.
    fs.writeFileSync(addon, versioned('0.1.0'));
    assert.match((await said()).text, new RegExp(`version 0\\.1\\.0 is there and ${newest.replaceAll('.', '\\.')} is out`));
    fs.writeFileSync(addon, 'no version');
    assert.match((await said()).text, /can’t tell whether it’s up to date/);
    await game.call('install:uninstall-all', { keys: ['steam-1'], keepSettings: false });
    assert.equal(fs.readFileSync(addon, 'utf8'), 'no version', 'it stays when OptiShade goes');
  } finally { game.restore(); }
});
