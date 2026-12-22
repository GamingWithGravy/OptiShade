'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectGame, readPeFile, classifyGraphicsApi, PeFormatError } = require('../src/index.cjs');
const { buildPe } = require('./pe-builder.cjs');
const signatures = require('../data/mod-signatures.json');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-pe-'));
}

test('reads bitness and imports of a 64-bit executable', async () => {
  const dir = tempDir();
  const exe = path.join(dir, 'Game.exe');
  fs.writeFileSync(exe, buildPe({ machine: 'x64', imports: ['KERNEL32.dll', 'd3d12.dll', 'dxgi.dll'] }));
  const pe = await readPeFile(exe);
  assert.equal(pe.machine, 'x64');
  assert.equal(pe.bitness, 64);
  assert.equal(pe.isDll, false);
  assert.deepEqual(pe.imports, ['KERNEL32.dll', 'd3d12.dll', 'dxgi.dll']);
});

test('reads delay imports in both descriptor formats', async () => {
  const dir = tempDir();
  const modern = path.join(dir, 'modern.exe');
  const legacy = path.join(dir, 'legacy.exe');
  fs.writeFileSync(modern, buildPe({ machine: 'x64', delayImports: ['d3d11.dll'] }));
  fs.writeFileSync(legacy, buildPe({ machine: 'x86', delayImports: ['opengl32.dll'], oldDelayFormat: true }));
  assert.deepEqual((await readPeFile(modern)).delayImports, ['d3d11.dll']);
  const old = await readPeFile(legacy);
  assert.equal(old.bitness, 32);
  assert.deepEqual(old.delayImports, ['opengl32.dll']);
});

test('rejects files that are not executables', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'notes.exe');
  fs.writeFileSync(file, 'plain text, not a program');
  await assert.rejects(readPeFile(file), PeFormatError);
});

test('newer Direct3D outranks a leftover DX9 import', () => {
  const result = classifyGraphicsApi(['d3d9.dll', 'D3D11.dll', 'dxgi.dll']);
  assert.equal(result.primary, 'dx11');
  assert.deepEqual(result.candidates, ['dx11', 'dx9']);
  assert.equal(result.confidence, 'high');
});

test('DX12 plus Vulkan is flagged as decided by the game setting', () => {
  const result = classifyGraphicsApi(['vulkan-1.dll', 'd3d12.dll']);
  assert.equal(result.primary, 'dx12');
  assert.equal(result.confidence, 'medium');
});

test('64-bit OpenGL and DX9 games are reported as such, not as DXGI', () => {
  assert.equal(classifyGraphicsApi(['OPENGL32.dll', 'kernel32.dll']).primary, 'opengl');
  assert.equal(classifyGraphicsApi(['d3d9.dll']).primary, 'dx9');
});

test('dxgi-only imports are reported as low-confidence DX11/12', () => {
  const result = classifyGraphicsApi(['dxgi.dll']);
  assert.equal(result.primary, 'dxgi-unknown');
  assert.equal(result.confidence, 'low');
});

test('inspectGame merges UnityPlayer.dll imports and lists mods in loader slots', async () => {
  const dir = tempDir();
  const exe = path.join(dir, 'UnityGame.exe');
  fs.writeFileSync(exe, buildPe({ imports: ['KERNEL32.dll', 'UnityPlayer.dll'] }));
  fs.writeFileSync(path.join(dir, 'UnityPlayer.dll'), buildPe({ imports: ['d3d11.dll', 'dxgi.dll'], dll: true }));
  const injector = buildPe({ dll: true });
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), Buffer.concat([injector, Buffer.from(signatures.productStrings.find((s) => s.owner === 'effects-injector').text, 'utf16le')]));
  fs.writeFileSync(path.join(dir, 'version.dll'), buildPe({ dll: true }));
  fs.writeFileSync(path.join(dir, Object.keys(signatures.companionFiles)[0]), '');

  const result = await inspectGame(exe);
  assert.equal(result.api.primary, 'dx11');
  assert.deepEqual(result.api.sources, ['UnityGame.exe', 'UnityPlayer.dll']);
  const owners = Object.fromEntries(result.loaders.slots.map((slot) => [slot.file.toLowerCase(), slot.owner]));
  assert.equal(owners['dxgi.dll'], 'effects-injector');
  assert.equal(owners['version.dll'], 'unknown');
  assert.deepEqual(result.loaders.companions, [{ file: Object.keys(signatures.companionFiles)[0], owner: 'effects-injector' }]);
});

test('folder files identify DX12 when the EXE gives nothing away', async () => {
  const { inspectFolder } = require('../src/index.cjs');
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'D3D12'));
  fs.writeFileSync(path.join(dir, 'D3D12', 'D3D12Core.dll'), buildPe({ dll: true }));
  fs.writeFileSync(path.join(dir, 'amd_fidelityfx_dx12.dll'), buildPe({ dll: true }));
  fs.writeFileSync(path.join(dir, 'Microsoft.UI.Xaml.dll'), buildPe({ dll: true, imports: ['d3d11.dll'] }));
  const result = await inspectFolder(dir);
  assert.equal(result.primary, 'dx12');
  assert.equal(result.confidence, 'high');
  assert.equal(result.bitness, 64);
});

test('UI framework DLLs alone do not decide the API', async () => {
  const { inspectFolder } = require('../src/index.cjs');
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'Microsoft.UI.Xaml.dll'), buildPe({ dll: true, imports: ['d3d11.dll'] }));
  fs.writeFileSync(path.join(dir, 'dcompi.dll'), buildPe({ dll: true, imports: ['d3d11.dll'] }));
  assert.equal((await inspectFolder(dir)).primary, 'unknown');
});

test('a dxgi-only EXE is resolved from folder evidence', async () => {
  const dir = tempDir();
  const exe = path.join(dir, 'Sim.exe');
  fs.writeFileSync(exe, buildPe({ imports: ['dxgi.dll'] }));
  fs.mkdirSync(path.join(dir, 'D3D12'));
  fs.writeFileSync(path.join(dir, 'D3D12', 'D3D12Core.dll'), buildPe({ dll: true }));
  const result = await inspectGame(exe);
  assert.equal(result.api.primary, 'dx12');
  assert.equal(result.api.method, 'game-files');
  assert.equal(result.exeProtected, false);
});

// ---- existing effects installs -------------------------------------------

const { detectEffectsInstalls } = require('../src/index.cjs');
const EFFECTS_TEXT = signatures.productStrings.find((item) => item.owner === 'effects-injector').text;

function versionedDll(product, version) {
  // A PE with UTF-16 version strings appended, as a version resource would hold them.
  const pad = (text) => Buffer.from(`${text}\0`, 'utf16le');
  return Buffer.concat([buildPe({ dll: true }), pad('ProductName'), pad(product), pad('ProductVersion'), pad(version)]);
}

test('detects someone\'s own effects mod with its version and menu key', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), versionedDll(EFFECTS_TEXT, '6.4.1.1914'));
  fs.writeFileSync(path.join(dir, signatures.effectsConfigFile), '[GENERAL]\nX=1\n[INPUT]\nKeyOverlay=45,0,0,0\n');
  const scan = await require('../src/loader-scan.cjs').scanLoaderSlots(dir);
  const result = await detectEffectsInstalls(dir, scan);
  assert.equal(result.legacy, null);
  assert.equal(result.foreign.file, 'dxgi.dll');
  assert.equal(result.foreign.version, '6.4.1.1914');
  assert.equal(result.foreign.supportsAddons, true);
  assert.deepEqual(result.foreign.menuKey, { vk: 45, ctrl: false, shift: false, alt: false });
});

test('a missing menu key setting means the default key', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'd3d9.dll'), versionedDll(EFFECTS_TEXT, '4.9.1'));
  const scan = await require('../src/loader-scan.cjs').scanLoaderSlots(dir);
  const result = await detectEffectsInstalls(dir, scan);
  assert.equal(result.foreign.supportsAddons, false);
  assert.equal(result.foreign.menuKey.vk, 36);
});

test('an older OptiShade release is recognised and not reported as someone else\'s mod', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'OptiShadeData'));
  fs.writeFileSync(path.join(dir, 'OptiShadeData', 'BuildIdentity.json'), '{}');
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), versionedDll(EFFECTS_TEXT, '6.8.0'));
  fs.writeFileSync(path.join(dir, 'ReShade64.dll'), versionedDll(EFFECTS_TEXT, '6.8.0'));
  const scan = await require('../src/loader-scan.cjs').scanLoaderSlots(dir);
  const result = await detectEffectsInstalls(dir, scan);
  assert.deepEqual(result.legacy.evidence, ['OptiShadeData folder']);
  assert.equal(result.foreign, null);
});

test('looks left behind by an older OptiShade that was removed are not an install', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'OptiShadeData', 'Presets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'OptiShadeData', 'Presets', 'Mine.ini'), 'Techniques=');
  const { scanLoaderSlots } = require('../src/loader-scan.cjs');
  const left = await detectEffectsInstalls(dir, await scanLoaderSlots(dir));
  assert.equal(left.legacy, null);
  assert.equal(left.leftFromOld, 1);
  // Effects settings that still use that folder mean it is installed.
  fs.writeFileSync(path.join(dir, signatures.effectsConfigFile), '[GENERAL]\nEffectSearchPaths=.\\OptiShadeData\\Shaders\n');
  assert.ok((await detectEffectsInstalls(dir, await scanLoaderSlots(dir))).legacy);
});

test('OptiShade 1.0\'s own layout is neither legacy nor foreign', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'OptiShade'));
  fs.writeFileSync(path.join(dir, 'dxgi.dll'), Buffer.concat([buildPe({ dll: true }), Buffer.from('OptiShadeEffects.ini', 'utf16le')]));
  const scan = await require('../src/loader-scan.cjs').scanLoaderSlots(dir);
  const result = await detectEffectsInstalls(dir, scan);
  assert.equal(result.legacy, null);
  assert.equal(result.foreign, null);
});

test('game features: Unreal Engine plugin folders are searched (frame generation deep under Engine\Plugins)', async () => {
  const { detectGameFeatures } = require('../src/game-features.cjs');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-ue-'));
  const put = (rel) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), ''); };
  put('Windows/Orca/Binaries/Win64/Orca-Win64-Shipping.exe');
  put('Windows/Engine/Plugins/Marketplace/StreamlineCore/Binaries/ThirdParty/Win64/sl.dlss_g.dll');
  put('Windows/Engine/Plugins/Marketplace/DLSS/Binaries/ThirdParty/Win64/nvngx_dlss.dll');
  put('Windows/Orca/Binaries/Win64/EasyAntiCheat/EasyAntiCheat_EOS_Setup.exe');
  const found = await detectGameFeatures(path.join(root, 'Windows/Orca/Binaries/Win64'), root);
  assert.equal(found.dlssFrameGeneration, true);
  assert.equal(found.dlss, true);
  assert.equal(found.antiCheat, true);
  assert.equal(found.antiCheatFound[0].name, 'Easy Anti-Cheat');
  fs.rmSync(root, { recursive: true, force: true });
});

test('game features: OptiShade\'s own files never count as the game\'s', async () => {
  const { detectGameFeatures } = require('../src/game-features.cjs');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-own-'));
  const put = (rel) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), ''); };
  put('Bin64/Game.exe');
  put('Bin64/nvngx_dlss.dll'); // the game's own
  put('Bin64/OptiShade/NVIDIA/nvngx_dlssg.dll');
  put('Bin64/OptiShade/Upscalers/libxess_fg.dll');
  put('Bin64/OptiShade/Upscalers/amd_fidelityfx_framegeneration_dx12.dll');
  const found = await detectGameFeatures(path.join(root, 'Bin64'), root);
  assert.equal(found.dlss, true);
  assert.equal(found.dlssFrameGeneration, false);
  assert.equal(found.xessFrameGeneration, false);
  assert.equal(found.fsrFrameGeneration, false);
  assert.equal(found.ffxApi, false, 'OptiShade\'s FidelityFX files are not the game\'s');
  put('Bin64/amd_fidelityfx_dx12.dll');
  assert.equal((await detectGameFeatures(path.join(root, 'Bin64'), root)).ffxApi, true, 'the game\'s own FidelityFX API beside its EXE');
  fs.rmSync(root, { recursive: true, force: true });
});

test("game features: the game's own Streamline version, and whether it is NVIDIA's older one", async () => {
  const { detectGameFeatures } = require('../src/game-features.cjs');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-sl-'));
  fs.writeFileSync(path.join(root, 'FlightSimulator.exe'), '');
  // A version resource's string table, as far as the reader needs it: the key, padding, the value.
  const versioned = (version) => Buffer.concat([Buffer.alloc(16), Buffer.from('FileVersion\0', 'utf16le'), Buffer.alloc(2), Buffer.from(`${version}\0`, 'utf16le')]);
  fs.writeFileSync(path.join(root, 'sl.interposer.dll'), versioned('2.2.1.0'));
  const old = await detectGameFeatures(root, root);
  assert.equal(old.streamline, true);
  assert.equal(old.streamlineVersion, '2.2.1.0');
  assert.equal(old.streamlineOld, true);
  fs.writeFileSync(path.join(root, 'sl.interposer.dll'), versioned('2, 7, 30, 0'));
  const current = await detectGameFeatures(root, root);
  assert.equal(current.streamlineVersion, '2.7.30.0');
  assert.equal(current.streamlineOld, false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('FS24 Native Tonemapper beside the game EXE is recognised with its own version; a camera mod by its file', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'FS24NativeTonemapper.addon64'), versionedDll('FS24 Native Tonemapper', '1.1.3'));
  fs.writeFileSync(path.join(dir, 'msfs2024-camera-fx-off.addon64'), buildPe({ dll: true }));
  const scan = await require('../src/loader-scan.cjs').scanLoaderSlots(dir);
  assert.deepEqual(scan.slots, []);
  assert.deepEqual(scan.companions.find((item) => item.owner === 'tone-mapper'), { file: 'FS24NativeTonemapper.addon64', owner: 'tone-mapper', version: '1.1.3' });
  assert.deepEqual(scan.companions.find((item) => item.owner === 'camera-mod'), { file: 'msfs2024-camera-fx-off.addon64', owner: 'camera-mod' });
});

test('NVIDIA frame generation file beside the EXE: the game keeps its own only when it is as new as OptiShade\'s or newer', async () => {
  const { detectGameFeatures } = require('../src/game-features.cjs');
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-dlssg-'));
  const file = path.join(exeDir, 'nvngx_dlssg.dll');
  const versioned = (version) => Buffer.concat([Buffer.from('MZ'), Buffer.from('FileVersion\0', 'utf16le'), Buffer.from(`${version}\0`, 'utf16le')]);
  assert.equal((await detectGameFeatures(exeDir)).dlssgBesideExe, false);
  // Older (the Steam sim's), or a version that can't be read: replaced.
  fs.writeFileSync(file, versioned('310.2.1.0'));
  assert.equal((await detectGameFeatures(exeDir)).dlssgBesideExe, false);
  fs.writeFileSync(file, 'no version');
  assert.equal((await detectGameFeatures(exeDir)).dlssgBesideExe, false);
  // As new or newer: the game's own is kept.
  fs.writeFileSync(file, versioned('310.9.16.0'));
  assert.equal((await detectGameFeatures(exeDir)).dlssgBesideExe, true);
  fs.writeFileSync(file, versioned('310,10,0,0'));
  assert.equal((await detectGameFeatures(exeDir)).dlssgBesideExe, true);
});
