'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGameLibrary, findArt, playTarget, publisherId, resolveExecutable } = require('../src/index.cjs');
const { buildPe } = require('../../pe-inspect/tests/pe-builder.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-lib-'));
function put(dir, relative, content = '') {
  const file = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

test('pictures come from what the store keeps on this PC', async () => {
  const steamRoot = temp();
  put(steamRoot, 'appcache/librarycache/42/aaaa/library_hero.jpg');
  const header = put(steamRoot, 'appcache/librarycache/42/bbbb/library_header.jpg');
  const steam = await findArt({ store: 'steam', storeId: '42', installDir: steamRoot }, { steamRoot });
  assert.equal(steam.banner, header);
  assert.match(steam.hero, /library_hero[.]jpg$/);
  const xbox = temp();
  put(xbox, 'MicrosoftGame.config', '<Game><Identity Name="Maker.Game" Publisher="CN=X" /><ExecutableList><Executable Name="gamelaunchhelper.exe" Id="Helper" /><Executable Name="Game.exe" Id="App" /></ExecutableList><ShellVisuals DefaultDisplayName="Game" SplashScreenImage="..\\outside.png" StoreLogo="Store.png" /></Game>');
  const logo = put(xbox, 'Store.png');
  assert.equal((await findArt({ store: 'xbox', storeId: 'x', installDir: xbox })).banner, logo, 'never outside the game folder');
  assert.deepEqual(await findArt({ store: 'manual', storeId: 'x', installDir: xbox }), { banner: null, hero: null });
});

test('a game is started the way its store does', async () => {
  // Windows' own id for Microsoft's publisher name.
  assert.equal(publisherId('CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US'), '8wekyb3d8bbwe');
  assert.deepEqual(await playTarget({ store: 'steam', storeId: '284160' }), { kind: 'url', target: 'steam://rungameid/284160' });
  assert.deepEqual(await playTarget({ store: 'epic', storeId: 'Fortnite' }), { kind: 'url', target: 'com.epicgames.launcher://apps/Fortnite?action=launch&silent=true' });
  assert.deepEqual(await playTarget({ store: 'manual', storeId: 'x', exePath: 'E:\\G\\g.exe' }), { kind: 'exe', target: 'E:\\G\\g.exe' });
  const xbox = temp();
  put(xbox, 'MicrosoftGame.config', '<Game><Identity Name="Microsoft.Limitless" Publisher="CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US" /><ExecutableList><Executable Name="FlightSimulator2024.exe" OverrideDisplayName="x" Id="App" /></ExecutableList></Game>');
  assert.deepEqual(await playTarget({ store: 'xbox', storeId: 'x', installDir: xbox }), { kind: 'app', target: 'shell:AppsFolder\\Microsoft.Limitless_8wekyb3d8bbwe!App' });
  // Nothing from a store's files is put in a link unless it is a plain id.
  assert.equal((await playTarget({ store: 'steam', storeId: '1&x', exePath: null })), null);
  assert.equal(await playTarget({ store: 'xbox', storeId: 'x', installDir: temp() }), null);
});

test('a game with an ARM build and a viewer beside it is found by its own name', async () => {
  const dir = temp();
  put(dir, 'Bin64/BeamNG.drive.x64.exe', buildPe({ machine: 'x64', imports: ['d3d11.dll', 'dxgi.dll'] }));
  put(dir, 'Bin64/perf_graph_viewer.exe', buildPe({ machine: 'x64', imports: ['d3d11.dll'] }));
  put(dir, 'BinArm64/BeamNG.drive.arm64.exe', buildPe({ machine: 'arm64', imports: ['d3d11.dll'] }));
  put(dir, 'BeamNG.drive.exe', buildPe({ machine: 'x86' }));
  const found = await resolveExecutable({ store: 'steam', storeId: '1', name: 'BeamNG.drive', installDir: dir, exeHints: ['BeamNG.drive.exe'] });
  assert.equal(path.basename(found.exePath || ''), 'BeamNG.drive.x64.exe');
  // Two that could be it: the user is asked.
  put(dir, 'Bin64/BeamNG.drive.dx12.exe', buildPe({ machine: 'x64', imports: ['d3d12.dll'] }));
  const asked = await resolveExecutable({ store: 'steam', storeId: '1', name: 'BeamNG.drive', installDir: dir, exeHints: ['BeamNG.drive.exe'] });
  assert.equal(asked.confirmed, false);
});

test('the user can say which graphics API a game uses, and take it back', async () => {
  const dir = temp();
  const exe = put(dir, 'game/Game.exe', buildPe({ machine: 'x64' }));
  const library = createGameLibrary({ dataFile: path.join(dir, 'library.json'), stores: { test: async () => [{ store: 'manual', storeId: exe, name: 'Game', installDir: path.dirname(exe), exeHints: [exe] }] } });
  const before = (await library.scan()).games[0];
  assert.equal(before.api.primary, 'unknown');
  const after = (await library.setApi(before.installKey, 'dx12')).games[0];
  assert.equal(after.api.primary, 'dx12');
  assert.equal(after.api.source, 'user');
  assert.equal(after.api.label, 'DirectX 12');
  assert.equal((await library.setApi(before.installKey, null)).games[0].api.primary, 'unknown');
  await assert.rejects(library.setApi(before.installKey, 'metal'), /can't be chosen/);
});

test('Play with a launch option: Steam and a game EXE take it, other stores leave it out so Play can say so', async () => {
  assert.deepEqual(await playTarget({ store: 'steam', storeId: '271590' }, { args: ['-nobattleye'] }), { kind: 'url', target: 'steam://run/271590//-nobattleye/', args: ['-nobattleye'] });
  assert.deepEqual(await playTarget({ store: 'epic', storeId: 'Fortnite' }, { args: ['-nobattleye'] }), { kind: 'url', target: 'com.epicgames.launcher://apps/Fortnite?action=launch&silent=true' });
  assert.deepEqual(await playTarget({ store: 'manual', exePath: 'D:/Games/GTA5.exe' }, { args: ['-nobattleye'] }), { kind: 'exe', target: 'D:/Games/GTA5.exe', args: ['-nobattleye'] });
  // Only plain switches: nothing that could run something else.
  assert.deepEqual(await playTarget({ store: 'steam', storeId: '271590' }, { args: ['-x & calc'] }), { kind: 'url', target: 'steam://rungameid/271590' });
});
