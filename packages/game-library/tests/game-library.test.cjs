'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createGameLibrary, findSteamGames, findXboxGames, findEpicGames, findGogGames, findLaminarGames, resolveExecutable, parseVdf,
} = require('../src/index.cjs');
const { parseGamingRoot, parseGameConfig } = require('../src/stores/xbox.cjs');
const { parseRegOutput } = require('@optishade/win-registry');
const { parseAppInfo } = require('../src/stores/steam-appinfo.cjs');
const { buildPe } = require('../../pe-inspect/tests/pe-builder.cjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-lib-'));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test('parses Valve KeyValues with nesting, escapes and comments', () => {
  const parsed = parseVdf('"LibraryFolders"\n{\n // note\n "0" { "path" "D:\\\\SteamLibrary" }\n}');
  assert.equal(parsed.libraryfolders['0'].path, 'D:\\SteamLibrary');
});

test('finds Steam games across libraries and skips runtimes', async () => {
  const root = tempDir();
  const second = tempDir();
  write(path.join(root, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${root.replace(/\\/g, '\\\\')}" } "1" { "path" "${second.replace(/\\/g, '\\\\')}" } }`);
  write(path.join(root, 'steamapps', 'appmanifest_2537590.acf'), '"AppState" { "appid" "2537590" "name" "Microsoft Flight Simulator 2024" "installdir" "MSFS2024" }');
  fs.mkdirSync(path.join(root, 'steamapps', 'common', 'MSFS2024'), { recursive: true });
  write(path.join(second, 'steamapps', 'appmanifest_228980.acf'), '"AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" "installdir" "Steamworks Shared" }');
  fs.mkdirSync(path.join(second, 'steamapps', 'common', 'Steamworks Shared'), { recursive: true });
  write(path.join(second, 'steamapps', 'appmanifest_1091500.acf'), '"AppState" { "appid" "1091500" "name" "Cyberpunk 2077" "installdir" "Cyberpunk 2077" }');
  fs.mkdirSync(path.join(second, 'steamapps', 'common', 'Cyberpunk 2077'), { recursive: true });
  write(path.join(second, 'steamapps', 'appmanifest_999.acf'), '"AppState" { "appid" "999" "name" "Removed Game" "installdir" "Gone" }');

  const games = await findSteamGames({ steamRoot: root });
  assert.deepEqual(games.map((game) => game.storeId).sort(), ['1091500', '2537590']);
});

test('reads Xbox .GamingRoot and MicrosoftGame.config', async () => {
  const header = Buffer.from('RGBX\x01\x00\x00\x00', 'latin1');
  assert.deepEqual(parseGamingRoot(Buffer.concat([header, Buffer.from('XboxGames\0', 'utf16le')])), ['XboxGames']);
  const config = parseGameConfig('<Game><Identity Name="Microsoft.Limitless"/><ShellVisuals DefaultDisplayName="Microsoft Flight Simulator 2024"/><Executable Name="FlightSimulator2024.exe" Id="Game"/></Game>');
  assert.equal(config.displayName, 'Microsoft Flight Simulator 2024');
  assert.deepEqual(config.executables, ['FlightSimulator2024.exe']);

  const root = tempDir();
  write(path.join(root, 'Microsoft Flight Simulator 2024', 'Content', 'MicrosoftGame.config'), '<Game><Identity Name="Microsoft.Limitless"/><ShellVisuals DefaultDisplayName="ms-resource:Title"/><Executable Name="FlightSimulator2024.exe"/></Game>');
  const games = await findXboxGames({ roots: [root] });
  assert.equal(games.length, 1);
  assert.equal(games[0].name, 'Microsoft Flight Simulator 2024'); // falls back to the folder name
  assert.ok(games[0].installDir.endsWith('Content'));
});

test('reads Epic manifests and ignores non-games', async () => {
  const manifests = tempDir();
  const install = tempDir();
  write(path.join(manifests, 'a.item'), JSON.stringify({ DisplayName: 'Some Game', AppName: 'Fox', InstallLocation: install, LaunchExecutable: 'Bin/Game.exe', AppCategories: ['public', 'games'] }));
  write(path.join(manifests, 'b.item'), JSON.stringify({ DisplayName: 'Editor', AppName: 'UE', InstallLocation: install, AppCategories: ['engines'] }));
  const games = await findEpicGames({ manifestDir: manifests });
  assert.deepEqual(games.map((game) => game.name), ['Some Game']);
  assert.deepEqual(games[0].exeHints, ['Bin/Game.exe']);
});

test('parses reg.exe output and builds GOG entries', async () => {
  const install = tempDir();
  const output = `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1207658924\r\n    gameName    REG_SZ    The Witcher\r\n    path    REG_SZ    ${install}\r\n    exe    REG_SZ    ${path.join(install, 'bin', 'witcher.exe')}\r\n    gameID    REG_SZ    1207658924\r\n`;
  const tree = parseRegOutput(output);
  const games = await findGogGames({ tree });
  assert.equal(games[0].name, 'The Witcher');
  assert.deepEqual(games[0].exeHints, [path.join('bin', 'witcher.exe')]);
});

test('X-Plane copies listed by its own installer are found, each once', async () => {
  const listDir = tempDir();
  const install = path.join(tempDir(), 'X-Plane 12');
  write(path.join(install, 'X-Plane.exe'), 'exe');
  write(path.join(listDir, 'x-plane_install_12.txt'), `${install.split(path.sep).join('/')}/
${install}
${path.join(listDir, 'gone')}
relative
`);
  const games = await findLaminarGames({ listDir });
  assert.equal(games.length, 1);
  assert.equal(games[0].installDir, path.resolve(install));
  assert.equal(games[0].name, 'X-Plane 12');
  assert.deepEqual(await findLaminarGames({ listDir: path.join(listDir, 'none') }), []);
});

test('picks the Unreal shipping binary over launchers and crash reporters', async () => {
  const install = tempDir();
  write(path.join(install, 'GameLauncher.exe'), Buffer.alloc(5_000_000));
  write(path.join(install, 'Engine', 'Binaries', 'Win64', 'CrashReportClient.exe'), Buffer.alloc(9_000_000));
  write(path.join(install, 'Space', 'Binaries', 'Win64', 'Space-Win64-Shipping.exe'), Buffer.alloc(1_000_000));
  const result = await resolveExecutable({ store: 'epic', storeId: 'x', name: 'Space Game', installDir: install });
  assert.equal(path.basename(result.exePath), 'Space-Win64-Shipping.exe');
  assert.equal(result.source, 'verified');
  assert.equal(result.confirmed, true);
});

test('skips a store launcher entry in favour of the EXE that renders', async () => {
  const install = tempDir();
  write(path.join(install, 'redprelauncher.exe'), buildPe({ imports: ['KERNEL32.dll', 'USER32.dll'] }));
  write(path.join(install, 'bin', 'x64', 'Game.exe'), buildPe({ imports: ['d3d12.dll', 'dxgi.dll'] }));
  const result = await resolveExecutable({
    store: 'steam', storeId: '1', name: 'Some RPG', installDir: install, exeHints: ['redprelauncher.exe', 'bin\\x64\\Game.exe'],
  });
  assert.equal(path.basename(result.exePath), 'Game.exe');
  assert.equal(result.source, 'store');
});

test('a game known to render with Vulkan is Vulkan, whatever else its EXE imports', async () => {
  const root = tempDir();
  const install = path.join(root, 'X-Plane 12');
  write(path.join(install, 'X-Plane.exe'), buildPe({ imports: ['d3d11.dll', 'opengl32.dll'] }));
  const library = createGameLibrary({ dataFile: path.join(root, 'library.json'), stores: { steam: async () => [{ store: 'steam', storeId: '2014780', name: 'X-Plane 12', installDir: install }] } });
  const result = await library.scan();
  assert.equal(result.games[0].knownGameId, 'xplane12');
  assert.equal(result.games[0].api.primary, 'vulkan');
  assert.equal(result.games[0].api.source, 'known');
});

test('a known game has what its settings offer, where its folder doesn\'t show it', async () => {
  const install = tempDir();
  write(path.join(install, 'FlightSimulator2024.exe'), buildPe({ imports: ['d3d12.dll'] }));
  const entry = { store: 'xbox', storeId: 'Microsoft.Limitless', name: 'Microsoft Flight Simulator 2024', installDir: install, exeHints: ['FlightSimulator2024.exe'] };
  const scan = async (inspect) => (await createGameLibrary({ dataFile: path.join(tempDir(), 'library.json'), stores: { xbox: async () => [entry] }, ...(inspect ? { inspect } : {}) }).scan()).games[0].features;
  const bare = await scan();
  assert.deepEqual([bare.dlss, bare.dlssFrameGeneration, bare.fsr, bare.xess], [true, true, true, false]);
  assert.deepEqual(bare.known, ['dlss', 'dlssFrameGeneration', 'fsr']);
  // The EXE can't be read at all (protected by the store).
  const unread = await scan(async () => { throw new Error('EACCES'); });
  assert.deepEqual([unread.unread, unread.dlss], [true, true]);
  // Its files show it: nothing is added.
  for (const name of ['nvngx_dlss.dll', 'nvngx_dlssg.dll', 'amd_fidelityfx_dx12.dll']) fs.writeFileSync(path.join(install, name), '');
  assert.equal((await scan()).known, undefined);
});

test('never guesses: two rendering EXEs leave the choice to the user', async () => {
  const install = tempDir();
  write(path.join(install, 'GameDX11.exe'), buildPe({ imports: ['d3d11.dll'] }));
  write(path.join(install, 'GameVK.exe'), buildPe({ imports: ['vulkan-1.dll'] }));
  write(path.join(install, 'unins000.exe'), buildPe({ imports: ['d3d9.dll'] }));
  const result = await resolveExecutable({ store: 'gog', storeId: '1', name: 'Dual', installDir: install });
  assert.equal(result.exePath, null);
  assert.equal(result.confirmed, false);
  assert.deepEqual(result.candidates.map((item) => path.basename(item)).sort(), ['GameDX11.exe', 'GameVK.exe']);
});

test('a single store EXE that loads its renderer at runtime is accepted', async () => {
  const install = tempDir();
  write(path.join(install, 'Sim.exe'), buildPe({ imports: ['KERNEL32.dll'] }));
  write(path.join(install, 'Tool.exe'), buildPe({ imports: ['KERNEL32.dll'] }));
  const result = await resolveExecutable({ store: 'epic', storeId: '1', name: 'Sim', installDir: install, exeHints: ['Sim.exe'] });
  assert.equal(path.basename(result.exePath), 'Sim.exe');
  assert.equal(result.confirmed, true);
});

test('reads launch executables from binary Steam appinfo (v29 key table)', () => {
  // Builds: { appinfo: { config: { launch: { 0: {executable, type}, 1: {executable, type, config:{oslist}} } } } }
  const keys = ['appinfo', 'config', 'launch', '0', 'executable', 'type', '1', 'oslist'];
  const parts = [];
  const nested = (key) => parts.push(Buffer.from([0x00]), u32(keys.indexOf(key)));
  const str = (key, value) => parts.push(Buffer.from([0x01]), u32(keys.indexOf(key)), Buffer.from(`${value}\0`, 'utf8'));
  const end = () => parts.push(Buffer.from([0x08]));
  function u32(value) { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; }
  nested('appinfo'); nested('config'); nested('launch');
  nested('0'); str('executable', 'launcher.exe'); str('type', 'default'); end();
  nested('1'); str('executable', 'bin/game_mac'); str('type', 'default'); nested('config'); str('oslist', 'macos'); end(); end();
  end(); end(); end(); end();
  const kv = Buffer.concat(parts);
  const entryHeader = Buffer.alloc(60);
  const entry = Buffer.concat([u32(4242), u32(kv.length + 60), entryHeader, kv]);
  const header = Buffer.alloc(16);
  header.writeUInt32LE(0x07564429, 0);
  const body = Buffer.concat([entry, u32(0)]);
  header.writeBigInt64LE(BigInt(16 + body.length), 8);
  const table = Buffer.concat([u32(keys.length), ...keys.map((key) => Buffer.from(`${key}\0`))]);
  const result = parseAppInfo(Buffer.concat([header, body, table]));
  assert.deepEqual(result.get('4242').map((item) => item.executable), ['launcher.exe']);
});

test('known games resolve to their exact executable', async () => {
  const install = tempDir();
  write(path.join(install, 'FlightSimulator2024.exe'), buildPe({ imports: ['dxgi.dll'] }));
  write(path.join(install, 'Bigger.exe'), Buffer.alloc(3_000_000));
  const result = await resolveExecutable({ store: 'steam', storeId: '2537590', name: 'MSFS', installDir: install });
  assert.equal(path.basename(result.exePath), 'FlightSimulator2024.exe');
  assert.equal(result.known.id, 'msfs2024');
});

test('library scan combines stores, inspects EXEs, dedupes and supports manual games', async () => {
  const install = tempDir();
  const exe = path.join(install, 'FlightSimulator2024.exe');
  write(exe, buildPe({ imports: ['KERNEL32.dll', 'dxgi.dll'] }));
  const extra = tempDir();
  const extraExe = path.join(extra, 'Indie.exe');
  write(extraExe, buildPe({ machine: 'x86', imports: ['d3d9.dll', 'd3d11.dll'] }));

  const entry = { store: 'steam', storeId: '2537590', name: 'Microsoft Flight Simulator 2024', installDir: install };
  const library = createGameLibrary({
    dataFile: path.join(tempDir(), 'library.json'),
    stores: { steam: async () => [entry], xbox: async () => [{ ...entry, store: 'xbox' }], broken: async () => { throw new Error('store offline'); } },
  });

  let result = await library.scan();
  assert.equal(result.games.length, 1, 'same EXE from two stores is listed once');
  const msfs = result.games[0];
  assert.equal(msfs.knownGameId, 'msfs2024');
  assert.equal(msfs.bitness, 64);
  assert.equal(msfs.api.primary, 'dx12', 'known-game data decides when imports only show dxgi');
  assert.equal(msfs.api.source, 'known');
  assert.equal(result.storeErrors.broken, 'store offline');

  result = await library.addManualGame(extraExe, 'Indie');
  const indie = result.games.find((game) => game.store === 'manual');
  assert.equal(indie.bitness, 32);
  assert.equal(indie.api.primary, 'dx11');
  assert.equal(result.games[0].knownGameId, 'msfs2024', 'primary games are listed first');

  await assert.rejects(library.setExecutable(msfs.installKey, extraExe), /inside the game/);
  await assert.rejects(library.addManualGame('C:\\Program Files\\WindowsApps\\Microsoft.Limitless_1.0_x64\\FlightSimulator2024.exe', 'Store game'), /WindowsApps/);
  result = await library.hideGame(indie.id);
  assert.equal(result.games.some((game) => game.store === 'manual'), false);

  // Hidden games are listed apart, and each comes back: from the list, or by adding it again.
  assert.deepEqual(result.hidden, [{ id: indie.id, name: 'Indie', store: 'manual' }]);
  result = await library.showGame(indie.id);
  assert.deepEqual(result.hidden, []);
  assert.ok(result.games.some((game) => game.id === indie.id), 'a game added by hand comes back');
  result = await library.hideGame(msfs.id);
  assert.deepEqual(result.hidden.map((game) => game.name), ['Microsoft Flight Simulator 2024'], 'hidden once, though two stores have it');
  assert.equal(result.games.some((game) => game.id === msfs.id), false);
  result = await library.scan();
  assert.equal(result.hidden.length, 1, 'still hidden after another scan');
  result = await library.addManualGame(exe);
  assert.deepEqual(result.hidden, []);
  assert.equal(result.games.filter((game) => game.id === msfs.id).length, 1, 'adding a hidden game by hand shows it again, once');
});

test('EXE chooser: the game in its 64-bit folder is recommended over the launcher beside it', async () => {
  const { rankCandidates } = require('../src/exe-resolver.cjs');
  const install = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-rank-'));
  const put = (rel, bytes) => { fs.mkdirSync(path.dirname(path.join(install, rel)), { recursive: true }); fs.writeFileSync(path.join(install, rel), bytes); };
  put('BeamNG.drive.exe', buildPe({ imports: ['KERNEL32.dll', 'd3d11.dll'] }));
  put(path.join('Bin64', 'BeamNG.drive.x64.exe'), buildPe({ imports: ['d3d11.dll', 'dxgi.dll'] }));
  put(path.join('Bin64', 'BeamNG.launcher.exe'), buildPe({ imports: ['d3d11.dll'] }));
  put(path.join('Bin32', 'BeamNG.drive.x86.exe'), buildPe({ machine: 'x86', imports: ['d3d11.dll'] }));
  const files = ['BeamNG.drive.exe', path.join('Bin64', 'BeamNG.drive.x64.exe'), path.join('Bin64', 'BeamNG.launcher.exe'), path.join('Bin32', 'BeamNG.drive.x86.exe')].map((rel) => path.join(install, rel));
  const ranked = await rankCandidates({ installDir: install, name: 'BeamNG.drive' }, files);
  assert.equal(ranked[0].relative, path.join('Bin64', 'BeamNG.drive.x64.exe'));
  assert.equal(ranked[0].recommended, true);
  assert.equal(ranked.filter((item) => item.recommended).length, 1, 'never more than one recommendation');
  assert.equal(ranked.at(-1).relative, path.join('Bin64', 'BeamNG.launcher.exe'));
  assert.ok(ranked[0].reasons.includes('In the 64-bit game folder'));
  fs.rmSync(install, { recursive: true, force: true });
});

test('EXE chooser: no recommendation when two EXEs are equally likely', async () => {
  const { rankCandidates } = require('../src/exe-resolver.cjs');
  const install = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-rank-'));
  fs.writeFileSync(path.join(install, 'GameDX11.exe'), buildPe({ imports: ['d3d11.dll'] }));
  fs.writeFileSync(path.join(install, 'GameDX12.exe'), buildPe({ imports: ['d3d12.dll'] }));
  const ranked = await rankCandidates({ installDir: install, name: 'Some Game' }, ['GameDX11.exe', 'GameDX12.exe'].map((name) => path.join(install, name)));
  assert.equal(ranked.some((item) => item.recommended), false);
  fs.rmSync(install, { recursive: true, force: true });
});

test('a game moved to another drive: its old place is no longer used, its new place is', async () => {
  const oldDir = tempDir();
  const newDir = tempDir();
  const oldExe = path.join(oldDir, 'Game', 'Sun.exe');
  const newExe = path.join(newDir, 'Game', 'Sun.exe');
  write(oldExe, buildPe({ imports: ['KERNEL32.dll', 'd3d11.dll'] }));
  write(newExe, buildPe({ imports: ['KERNEL32.dll', 'd3d11.dll'] }));
  let installDir = path.join(oldDir, 'Game');
  const library = createGameLibrary({ dataFile: path.join(tempDir(), 'library.json'), stores: { steam: async () => [{ store: 'steam', storeId: '1', name: 'Sun', installDir }] } });
  // Added by hand and its EXE chosen, both at the old place.
  let result = await library.addManualGame(oldExe, 'Sun by hand');
  const steamGame = result.games.find((game) => game.store === 'steam');
  result = await library.setExecutable(steamGame.installKey, oldExe);
  // The game is reinstalled on another drive: the old folder is gone and the store names the new one.
  fs.rmSync(oldDir, { recursive: true, force: true });
  installDir = path.join(newDir, 'Game');
  result = await library.scan();
  assert.deepEqual(result.games.map((game) => game.exePath), [newExe], 'only the new place is listed');
  result = await library.addManualGame(newExe, 'Sun by hand');
  assert.ok(result.games.every((game) => game.exePath === newExe));
});

test('a game whose files have not changed is not read again at the next start; a changed EXE, a new loader DLL or a fresh scan is', async () => {
  const root = tempDir();
  const install = path.join(root, 'Game');
  const exe = path.join(install, 'Game.exe');
  write(exe, buildPe({ bitness: 64, imports: ['d3d12.dll', 'dxgi.dll'] }));
  const entry = { store: 'steam', storeId: '1', name: 'Game', installDir: install, exeHints: ['Game.exe'] };
  const { inspectGame } = require('@optishade/pe-inspect');
  let inspected = 0;
  const inspect = (...args) => { inspected += 1; return inspectGame(...args); };
  const open = () => createGameLibrary({ dataFile: path.join(root, 'library.json'), stores: { steam: async () => [entry] }, inspect });
  const first = (await open().scan()).games;
  assert.equal(inspected, 1);
  assert.ok(fs.existsSync(path.join(root, 'game-library-cache.json')));
  // The next start (a new library object): nothing read again, the same result.
  const again = (await open().scan()).games;
  assert.equal(inspected, 1, 'unchanged game reused');
  assert.deepEqual(again, first);
  // A fresh scan (the Library's button) looks again.
  await open().scan({ fresh: true });
  assert.equal(inspected, 2);
  // The game updated: its EXE changed.
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(exe, later, later);
  await open().scan();
  assert.equal(inspected, 3, 'changed EXE read again');
  await open().scan();
  assert.equal(inspected, 3);
  // Another mod's loader DLL put beside the EXE.
  write(path.join(install, 'dxgi.dll'), buildPe({ bitness: 64, imports: [] }));
  await open().scan();
  assert.equal(inspected, 4, 'new file beside the EXE read again');
});
