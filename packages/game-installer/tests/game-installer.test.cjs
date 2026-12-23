'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildFileSet, createInstaller } = require('../src/index.cjs');

function tempDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `optishade-${label}-`));
}

// Fake built runtimes: small files standing in for the real DLLs.
function fakeRuntimes() {
  const dir = tempDir('runtimes');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put('upscaling-runtime/64/OptiShadeFusion.dll', 'fusion-runtime-bytes');
  put('effects-runtime/64/OptiShadeEffects64.dll', 'effects64-bytes');
  put('effects-runtime/32/OptiShadeEffects32.dll', 'effects32-bytes');
  put('framegen-runtime/64/OptiMFG.asi', 'optimfg-bytes');
  put('ingame-ui/64/OptiShade.addon64', 'menu64-bytes');
  put('ingame-ui/64/OptiShadeMenu.dll', 'fusion-menu-bytes');
  put('ingame-ui/32/OptiShade.addon32', 'menu32-bytes');
  // Two small effect packs, staged the way scripts/fetch-effect-packs.cjs does.
  const pack = (id, entries) => {
    const files = entries.map(([rel, text]) => {
      put(`effect-packs/${id}/${rel}`, text);
      return { kind: rel.startsWith('Shaders') ? 'shaders' : 'textures', path: rel, size: text.length, sha256: require('node:crypto').createHash('sha256').update(text).digest('hex') };
    });
    put(`effect-packs/${id}/files.json`, JSON.stringify({ id, files }));
  };
  pack('standard', [['Shaders/CAS.fx', 'cas'], ['Textures/Noise.png', 'noise']]);
  pack('sweetfx', [['Shaders/SweetFX/Vibrance.fx', 'vibrance']]);
  return dir;
}

const PACK_FILES = ['OptiShade/Shaders/CAS.fx', 'OptiShade/Textures/Noise.png', 'OptiShade/Shaders/SweetFX/Vibrance.fx'];
const LOOK = 'OptiShade/Looks/MyLook.ini';
const INCLUDED = ['OptiShade/Looks/AirborneGeek_v4.ini', 'OptiShade/Looks/Gravy - Fusion Cinema Custom v1.ini'];
const PREFS = 'OptiShade/OptiShadePrefs.ini';
const BOTH_LOOKS = ['airbornegeek', 'fusion-cinema'];
const CONTROL_FILE = require('../../../components/framegen-runtime/component.json').integration.controlFile;

const FULL_PLAN = {
  status: 'ready', mode: 'full', apiName: 'DirectX 12', bitness: 64,
  loader: { file: 'dxgi.dll', automatic: true },
  components: { optimfg: { state: 'available', detail: 'route:dlss-mfg' } },
};

function setup({ plan = FULL_PLAN, optimfg = true } = {}) {
  const runtimesDir = fakeRuntimes();
  const exeDir = tempDir('game');
  fs.writeFileSync(path.join(exeDir, 'Game.exe'), 'game');
  const installer = createInstaller({ settleMs: 0, dataDir: tempDir('data') });
  const files = buildFileSet(plan, { runtimesDir, components: { optimfg, includedLooks: BOTH_LOOKS } });
  return { runtimesDir, exeDir, installer, files, request: { gameKey: 'game1', gameName: 'Test Game', exeDir, files, plan } };
}

const listGame = (exeDir) => {
  const out = [];
  const walk = (dir, prefix = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { out.push(`${rel}/`); walk(path.join(dir, entry.name), rel); } else out.push(rel);
    }
  };
  walk(exeDir);
  return out.sort();
};

test('file set: one loader beside the EXE, everything else in the OptiShade folder', () => {
  const { files } = setup();
  assert.deepEqual(files.map((file) => file.path), [
    'dxgi.dll',
    'OptiShade/OptiShadeEffects64.dll',
    'OptiShade/Fusion.ini',
    'OptiShade/OptiShadeMenu.dll',
    'OptiShade/Plugins/OptiMFG.asi',
    require('../../../components/framegen-runtime/component.json').integration.controlFile,
    'RTX40MFG-UI.ini',
    'OptiShade/OptiShadeEffects.ini',
    ...PACK_FILES,
    LOOK,
    ...INCLUDED,
    'OptiShade/OptiShade.addon64',
    'OptiShade/OptiShade.ini',
    PREFS,
  ]);
  assert.equal(files.find((file) => file.path === LOOK).kind, 'look');
  const fusion = files.find((file) => file.path === 'OptiShade/Fusion.ini').content.toString();
  assert.match(fusion, /LoadAsiPlugins=true/);
  assert.match(fusion, /ShortcutKey=-1/, "OptiShade's key opens the menu, not Fusion Engine's own");
  assert.match(fusion, /Path=OptiShade\\Plugins/);
  assert.match(files.find((file) => file.path === require('../../../components/framegen-runtime/component.json').integration.controlFile).content.toString(), /"optiScalerUi": "rtxmfg"/);
  assert.match(files.find((file) => file.path === 'RTX40MFG-UI.ini').content.toString(), /ToggleKey=135/);
});

test('file set: effects-only and 32-bit games use the effects runtime as the loader', () => {
  const runtimesDir = fakeRuntimes();
  const files = buildFileSet({ ...FULL_PLAN, mode: 'effects', bitness: 32, loader: { file: 'd3d9.dll' } }, { runtimesDir });
  assert.deepEqual(files.map((file) => file.path), ['d3d9.dll', 'OptiShade/OptiShadeEffects.ini', ...PACK_FILES, LOOK, 'OptiShade/OptiShade.addon32', 'OptiShade/OptiShade.ini', PREFS]);
  assert.equal(files[0].sha256, require('node:crypto').createHash('sha256').update('effects32-bytes').digest('hex'));
});

test('file set: HDR brightness for neural rendering starts automatic, and neural rendering itself stays off', () => {
  const { runtimesDir } = setup();
  const ini = String(buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: false, imageEffects: true } }).find((file) => file.path === 'OptiShade/Fusion.ini').content);
  assert.match(ini, /DlssNr][^[]*WhitePointSource=3/);
  // Written out as off: the neural feed add-on fills in Enabled=true when the key is missing.
  assert.match(ini, /DlssNr][^[]*Enabled=false/);
});

test('file set: OptiMFG on the XeSS route gives frame generation its input and starts off', () => {
  const { runtimesDir } = setup();
  const plan = (detail) => ({ ...FULL_PLAN, components: { ...FULL_PLAN.components, optimfg: { state: 'available', detail } } });
  const ini = (detail) => String(buildFileSet(plan(detail), { runtimesDir, components: { optimfg: true, imageEffects: true } }).find((file) => file.path === 'OptiShade/Fusion.ini').content);
  assert.match(ini('route:xemfg'), /FGInput=upscaler/);
  assert.match(ini('route:xemfg'), /FGOutput=XeFG/);
  assert.doesNotMatch(ini('route:xemfg'), /FrameGen][^[]*Enabled=true/, 'off until the user turns it on');
  assert.doesNotMatch(ini('route:dlss-mfg'), /FGInput=/);
  assert.match(ini('route:xemfg-dx11'), /FrameGen][^[]*FGInput=upscaler[^[]*FGOutput=XeFG/);
  assert.doesNotMatch(ini('route:xemfg-dx11'), /VulkanPresent|FrameGen][^[]*Enabled=true/);
  // A DirectX 12 game without an upscaler: frames from the neural feed's picture, shown as it is (no Vulkan step).
  assert.match(ini('route:xemfg-feed'), /FrameGen][^[]*FGInput=upscaler[^[]*FGOutput=XeFG/);
  assert.doesNotMatch(ini('route:xemfg-feed'), /VulkanPresent|FrameGen][^[]*Enabled=true/);
  assert.match(ini('route:xemfg-vulkan'), /FrameGen][^[]*VulkanPresent=true[^[]*FGOutput=XeFG/);
  assert.doesNotMatch(ini('route:xemfg-vulkan'), /FrameGen][^[]*Enabled=true/);
  assert.doesNotMatch(ini('route:xemfg'), /VulkanPresent/, 'DirectX games keep their own presenting');
});

test("file set: the older-Streamline route makes frames in Fusion Engine's own Streamline, on from the start, without OptiMFG", () => {
  const { runtimesDir } = setup();
  const nvidiaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-nvidia-'));
  const plan = (detail, nvidia = 'with-frame-generation') => ({ ...FULL_PLAN, components: { ...FULL_PLAN.components, optimfg: { state: 'available', detail }, nvidia: { state: 'available', detail: nvidia } } });
  const set = (detail, components = {}, nvidia) => buildFileSet(plan(detail, nvidia), { runtimesDir, nvidiaDir, components: { optimfg: true, imageEffects: true, nvidia: true, ...components } });
  const ini = (files) => String(files.find((file) => file.path === 'OptiShade/Fusion.ini').content);
  const rtx50 = set('route:dlssg-own');
  assert.match(ini(rtx50), /FrameGen][^[]*Enabled=true[^[]*FGInput=dlssg[^[]*FGOutput=dlssg/);
  assert.doesNotMatch(ini(rtx50), /AdaMfgUnlock/);
  assert.ok(rtx50.some((file) => file.path === 'streamline/sl.interposer.dll'), "NVIDIA's newer Streamline is in Fusion Engine's folder");
  assert.ok(!rtx50.some((file) => /OptiMFG\.asi$/.test(file.path)), 'OptiMFG is never added');
  assert.ok(rtx50.some((file) => file.role === 'optimfg-settings'), "OptiMFG's settings file, so the menu shows the card");
  assert.match(ini(set('route:dlssg-own-ada')), /DLSSG][^[]*AdaMfgUnlock=true/);
  // Without NVIDIA's Streamline files the game keeps its own frame generation: nothing is switched.
  for (const files of [set('route:dlssg-own', { nvidia: false }), set('route:dlssg-own', { nvidiaStreamline: false })]) {
    assert.doesNotMatch(ini(files), /FGInput=dlssg|FrameGen][^[]*Enabled=true/);
    assert.ok(!files.some((file) => /OptiMFG/.test(file.path)));
  }
});

test('file set: neural rendering in a Vulkan game shows it through DirectX 12, with or without OptiMFG', () => {
  const { runtimesDir } = setup();
  fs.mkdirSync(path.join(runtimesDir, 'nr-feeder'), { recursive: true });
  for (const name of ['OptiShadeNeuralFeed.addon64', 'DLSS5_Feed.fx']) fs.writeFileSync(path.join(runtimesDir, 'nr-feeder', name), name);
  const plan = { ...FULL_PLAN, vulkanPresent: true, components: { ...FULL_PLAN.components, neuralFeed: { state: 'available' } } };
  const ini = (components) => String(buildFileSet(plan, { runtimesDir, components }).find((file) => file.path === 'OptiShade/Fusion.ini').content);
  assert.match(ini({ optimfg: false, imageEffects: true, neuralFeed: true }), /VulkanPresent=true/);
  assert.doesNotMatch(ini({ optimfg: false, imageEffects: true, neuralFeed: false }), /VulkanPresent/);
});

test('a file already there without a receipt does not stop the install: same bytes, OptiShade\'s own, or the user\'s own copy', async () => {
  const { runtimesDir } = setup();
  const dir = fs.mkdtempSync(path.join(path.dirname(runtimesDir), 'adopt-'));
  const exeDir = path.join(dir, 'Game');
  fs.mkdirSync(path.join(exeDir, 'OptiShade'), { recursive: true });
  const { createInstaller } = require('../src/transaction.cjs');
  const installer = createInstaller({ settleMs: 0, dataDir: path.join(dir, 'data') });
  const file = (p, text, role, extra = {}) => ({ path: p, kind: 'runtime', role, content: Buffer.from(text), size: text.length, sha256: require('node:crypto').createHash('sha256').update(text).digest('hex'), ...extra });
  const files = [file('dxgi.dll', 'new loader', 'loader', { adopt: true }), file('OptiShade/OptiShadeMenu.dll', 'new menu', 'menu'), file('nvngx_dlssnr.dll', 'our model', 'dlss5-file'), file('nvngx_dlssg.dll', 'NVIDIA newer', 'game-dlssg'), file('other.dll', 'ours', 'optimfg')];
  fs.writeFileSync(path.join(exeDir, 'dxgi.dll'), 'old loader');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeMenu.dll'), 'old menu');
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'their model');
  // The game's own older frame generation file (RTX 20/30 with OptiMFG): replaced without asking, put back on removal.
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlssg.dll'), 'game older');
  const review = await installer.preview({ gameKey: 'g', exeDir, files });
  assert.deepEqual(review.conflicts, []);
  const result = await installer.install({ gameKey: 'g', gameName: 'Game', exeDir, files, plan: { loader: { file: 'dxgi.dll' } } });
  assert.equal(result.status, 'installed');
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'our model', 'the model the user chose for this card');
  assert.equal((await installer.install({ gameKey: 'g', gameName: 'Game', exeDir, files: files.slice(0, 4), plan: { loader: { file: 'dxgi.dll' } } })).status, 'installed', 'an update keeps where the original is');
  assert.equal(fs.readFileSync(path.join(exeDir, 'dxgi.dll'), 'utf8'), 'new loader');
  const originals = path.join(dir, 'data', 'installs', 'originals', 'g');
  const tx = fs.readdirSync(originals)[0];
  assert.equal(fs.readFileSync(path.join(originals, tx, 'dxgi.dll'), 'utf8'), 'old loader');
  assert.equal(fs.readFileSync(path.join(originals, tx, 'OptiShade', 'OptiShadeMenu.dll'), 'utf8'), 'old menu');
  await installer.uninstall({ gameKey: 'g' });
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlssnr.dll'), 'utf8'), 'their model', 'put back');
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlssg.dll'), 'utf8'), 'game older', 'the game\'s own frame generation file put back');
  // A file that belongs to another mod still stops it.
  fs.writeFileSync(path.join(exeDir, 'other.dll'), 'another mod');
  assert.deepEqual((await installer.preview({ gameKey: 'g', exeDir, files })).conflicts, ['other.dll']);
});

test('an update keeps what the user set in the menu and brings OptiShade\'s own Fusion Engine settings up to date', () => {
  const { runtimesDir } = setup();
  const { applyIniSettings } = require('../src/ini-settings.cjs');
  const fusion = (components) => buildFileSet(FULL_PLAN, { runtimesDir, components }).find((file) => file.path === 'OptiShade/Fusion.ini');
  const users = '[DlssNr]\r\nEnabled=true\r\nStyle=1\r\nIntensity=0.55\r\nWhitePointSource=1\r\n[Plugins]\r\nLoadReShade=false\r\nLoadAsiPlugins=true\r\n[FrameGen]\r\nVulkanPresent=true\r\nFGInput=upscaler\r\nEnabled=true\r\n[Upscalers]\r\nDx12Upscaler=dlss\r\n';
  const kept = applyIniSettings(users, fusion({ optimfg: false, imageEffects: true }).settings);
  for (const line of ['Style=1', 'Intensity=0.55', 'WhitePointSource=1', 'Dx12Upscaler=dlss', 'LoadReShade=true', 'LoadAsiPlugins=false', 'VulkanPresent=auto', 'FGInput=auto']) assert.ok(kept.split('\r\n').includes(line), line);
  assert.match(kept, /\[DlssNr\]\r\n(?:CoolTarget=75\r\n)?Enabled=true/);
  // Power: Balanced (75%) where the player never set it; their own level (Off too) is kept.
  assert.ok(kept.split('\r\n').includes('CoolTarget=75'));
  assert.match(applyIniSettings('[DlssNr]\r\nCoolTarget=0\r\n', fusion({ optimfg: false, imageEffects: true }).settings), /CoolTarget=0/);
  assert.match(applyIniSettings('[DlssNr]\r\nCoolTarget=55\r\n', fusion({ optimfg: false, imageEffects: true }).settings), /CoolTarget=55/);
  assert.match(applyIniSettings('[DlssNr]\r\nWhitePointSource=auto\r\n', fusion({ optimfg: false, imageEffects: true }).settings), /WhitePointSource=3/);
  // Neural rendering: set off only where the game has no choice yet (the player's "true" above is kept).
  assert.match(applyIniSettings('[DlssNr]\r\nWhitePointSource=3\r\n', fusion({ optimfg: false, imageEffects: true }).settings), /Enabled=false/);
  assert.equal(applyIniSettings(kept, fusion({ optimfg: false, imageEffects: true }).settings), kept, 'nothing left to do');
});

test('an upscaler saved by mistake on an NVIDIA card goes back to automatic once, and one written there afterwards is kept', () => {
  const { fusionConfig, fusionSettings } = require('../src/file-set.cjs');
  const { applyIniSettings } = require('../src/ini-settings.cjs');
  const update = (text, nvidia) => applyIniSettings(text, fusionSettings(fusionConfig({ ownEffects: true, nvidia })));
  const upscaler = (text) => /Dx12Upscaler ?= ?(\w+)/.exec(text)[1];
  const stuck = '[Upscalers]\r\nDx12Upscaler = xess\r\n';
  const first = update(stuck, true);
  assert.equal(upscaler(first), 'auto');
  assert.equal(upscaler(update(first.replace('Dx12Upscaler=auto', 'Dx12Upscaler=xess'), true)), 'xess', 'theirs from now on');
  assert.equal(upscaler(update('[Upscalers]\r\nDx12Upscaler = dlss\r\n', true)), 'dlss');
  for (const key of ['Dx11Upscaler', 'VulkanUpscaler']) assert.match(update(`[Upscalers]\r\n${key} = xess\r\n`, true), new RegExp(`${key}=auto`), key);
  // AMD and Intel cards choose theirs in the launcher.
  assert.equal(upscaler(update('[Upscalers]\r\nDx12Upscaler = ffx\r\n', false)), 'ffx');
  assert.equal(upscaler(update(stuck, false)), 'xess');
  // A new install is marked already, and has nothing to change at its first update.
  const fresh = fusionConfig({ ownEffects: true, nvidia: true });
  assert.equal(update(fresh, true), fresh);
});

test('file set: no Image Effects files where they arrive later (Vulkan games)', () => {
  const { runtimesDir } = setup();
  const plan = { ...FULL_PLAN, components: { ...FULL_PLAN.components, imageEffects: { state: 'later' } } };
  const files = buildFileSet(plan, { runtimesDir, components: { optimfg: false, imageEffects: true } });
  assert.ok(!files.some((file) => /Effects64|addon64|Shaders|Looks/.test(file.path)), files.map((file) => file.path).join(', '));
  assert.match(String(files.find((file) => file.path === 'OptiShade/Fusion.ini').content), /LoadReShade=false/);
});

test('file set: keeping the user effects mod adds no second effects runtime', () => {
  const runtimesDir = fakeRuntimes();
  const plan = { ...FULL_PLAN, loader: { file: 'winmm.dll' }, sharedEffects: true, menuKey: { vk: 79, ctrl: true, shift: true, alt: false } };
  const files = buildFileSet(plan, { runtimesDir, components: { optimfg: false } });
  assert.deepEqual(files.map((file) => file.path), ['winmm.dll', 'OptiShade/Fusion.ini', 'OptiShade/OptiShadeMenu.dll', 'OptiShade.addon64', 'OptiShade/OptiShade.ini', PREFS]);
  assert.match(files[1].content.toString(), /LoadReShade=false/);
  const menu = files[4].content.toString();
  assert.match(menu, /Key=79,1,1,0/);
  assert.match(menu, /SharedEffects=1/);
});

test('file set: Image Effects off is DLSS 5 only: no effects runtime, packs, looks or add-on', () => {
  const files = buildFileSet(FULL_PLAN, { runtimesDir: fakeRuntimes(), components: { optimfg: false, imageEffects: false } });
  assert.deepEqual(files.map((file) => file.path), ['dxgi.dll', 'OptiShade/Fusion.ini', 'OptiShade/OptiShadeMenu.dll', 'OptiShade/OptiShade.ini', PREFS]);
  assert.match(files[1].content.toString(), /LoadReShade=false/);
});

test('file set: looks included with OptiShade are added only when chosen', () => {
  const runtimesDir = fakeRuntimes();
  const none = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: false } });
  assert.equal(none.some((file) => INCLUDED.includes(file.path)), false);
  assert.ok(none.some((file) => file.path === LOOK), 'the empty starting look is always there');
  const one = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: false, includedLooks: ['airbornegeek'] } });
  assert.deepEqual(one.filter((file) => INCLUDED.includes(file.path)).map((file) => file.path), [INCLUDED[0]]);
});

test('file set: a pack file that changed after staging is refused', () => {
  const runtimesDir = fakeRuntimes();
  fs.writeFileSync(path.join(runtimesDir, 'effect-packs', 'standard', 'Shaders', 'CAS.fx'), 'tampered');
  assert.throws(() => buildFileSet(FULL_PLAN, { runtimesDir }), /changed since it was staged/);
});

test('file set refuses games that are not ready', () => {
  assert.throws(() => buildFileSet({ status: 'conflict', headline: 'Another mod.' }, { runtimesDir: fakeRuntimes() }), /Another mod/);
});

test('install writes exactly the file set, folders and a receipt', async () => {
  const { exeDir, installer, request } = setup();
  const preview = await installer.preview(request);
  assert.equal(preview.ok, true);
  assert.equal(preview.actions.filter((item) => item.action === 'create').length, 17);

  const result = await installer.install(request);
  assert.equal(result.status, 'installed');
  assert.deepEqual(listGame(exeDir), [
    'Game.exe', 'OptiShade/', 'OptiShade/Fusion.ini', 'OptiShade/Looks/', `${LOOK}`, ...INCLUDED, 'OptiShade/OptiShade.addon64', 'OptiShade/OptiShade.ini', PREFS, 'OptiShade/OptiShadeEffects.ini',
    'OptiShade/OptiShadeEffects64.dll', 'OptiShade/OptiShadeMenu.dll', 'OptiShade/Plugins/', 'OptiShade/Plugins/OptiMFG.asi', 'OptiShade/Shaders/', 'OptiShade/Shaders/CAS.fx',
    'OptiShade/Shaders/SweetFX/', 'OptiShade/Shaders/SweetFX/Vibrance.fx', 'OptiShade/Textures/', 'OptiShade/Textures/Noise.png', CONTROL_FILE, 'RTX40MFG-UI.ini', 'dxgi.dll',
  ].sort());
  const verify = await installer.verify('game1');
  assert.equal(verify.healthy, true);
});

test('a file OptiShade does not own blocks the install and nothing is written', async () => {
  const { exeDir, installer, request } = setup();
  fs.writeFileSync(path.join(exeDir, 'dxgi.dll'), 'someone else');
  const result = await installer.install(request);
  assert.equal(result.status, 'blocked');
  assert.match(result.error, /dxgi\.dll/);
  assert.deepEqual(listGame(exeDir), ['Game.exe', 'dxgi.dll']);
  assert.equal(fs.readFileSync(path.join(exeDir, 'dxgi.dll'), 'utf8'), 'someone else');
});

test('a failure partway through rolls everything back', async () => {
  const { exeDir, installer, request } = setup();
  const result = await installer.install({ ...request, failAfterStep: 3 });
  assert.equal(result.status, 'rolled-back');
  assert.deepEqual(listGame(exeDir), ['Game.exe']);
  assert.equal((await installer.verify('game1')).installed, false);
});

test('an install interrupted by a crash is rolled back on next start', async () => {
  const { exeDir, installer, request } = setup();
  // Simulate a crash: the journal survives but the process never finished.
  const dataDir = tempDir('data-crash');
  const crashing = createInstaller({ settleMs: 0, dataDir });
  const originalRm = fs.promises.rm;
  let calls = 0;
  fs.promises.rm = async (...args) => {
    // Let the journal survive by refusing to delete it once committed steps exist.
    if (String(args[0]).includes(`${path.sep}journals${path.sep}`)) { calls += 1; return undefined; }
    return originalRm(...args);
  };
  try {
    await crashing.install({ ...request, failAfterStep: 2 });
  } finally {
    fs.promises.rm = originalRm;
  }
  assert.ok(calls > 0);
  const recovered = await crashing.recoverInterrupted();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].recovered, true);
  assert.deepEqual(listGame(exeDir), ['Game.exe']);
  void installer;
});

test('verify spots changed and missing files; repair restores them', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'OptiShadeEffects64.dll'), 'damaged');
  fs.rmSync(path.join(exeDir, 'OptiShade', 'Plugins', 'OptiMFG.asi'));
  const before = await installer.verify('game1');
  assert.equal(before.healthy, false);
  assert.deepEqual(before.files.filter((file) => file.state !== 'ok').map((file) => `${file.path}:${file.state}`).sort(),
    ['OptiShade/OptiShadeEffects64.dll:changed', 'OptiShade/Plugins/OptiMFG.asi:missing']);
  const repaired = await installer.repair(request);
  assert.equal(repaired.status, 'installed');
  assert.equal((await installer.verify('game1')).healthy, true);
});

test('settings rewritten by the runtimes are kept on update, not overwritten', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  fs.writeFileSync(path.join(exeDir, require('../../../components/framegen-runtime/component.json').integration.controlFile), '{"multiplier": 4}');
  await installer.install(request);
  assert.equal(fs.readFileSync(path.join(exeDir, require('../../../components/framegen-runtime/component.json').integration.controlFile), 'utf8'), '{"multiplier": 4}');
});

test('turning OptiMFG off on update removes only its files', async () => {
  const { exeDir, installer, request, runtimesDir } = setup();
  await installer.install(request);
  const withoutMfg = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: false } });
  const result = await installer.install({ ...request, files: withoutMfg });
  assert.equal(result.status, 'installed');
  assert.equal(fs.existsSync(path.join(exeDir, 'OptiShade', 'Plugins', 'OptiMFG.asi')), false);
  assert.equal(fs.existsSync(path.join(exeDir, require('../../../components/framegen-runtime/component.json').integration.controlFile)), false);
  assert.match(fs.readFileSync(path.join(exeDir, 'OptiShade', 'Fusion.ini'), 'utf8'), /LoadAsiPlugins=false/, 'OptiShade-managed settings follow the update');
});

test('uninstall removes OptiShade files and folders but keeps looks and changed files', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Looks', 'My Look.ini'), 'user look');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Plugins', 'OptiMFG.asi'), 'user replaced this');
  const result = await installer.uninstall({ gameKey: 'game1' });
  assert.equal(result.status, 'uninstalled');
  assert.deepEqual(result.kept.map((item) => item.path), ['OptiShade/Plugins/OptiMFG.asi']);
  assert.deepEqual(listGame(exeDir), [
    'Game.exe', 'OptiShade/', 'OptiShade/Looks/', 'OptiShade/Looks/My Look.ini', 'OptiShade/Plugins/', 'OptiShade/Plugins/OptiMFG.asi',
  ]);
  assert.equal((await installer.verify('game1')).installed, false);
});

test('uninstall on a clean game leaves the folder exactly as it was', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  await installer.uninstall({ gameKey: 'game1' });
  assert.deepEqual(listGame(exeDir), ['Game.exe']);
});

test('the starting look is never overwritten on update and is kept on uninstall once edited', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  const lookPath = path.join(exeDir, ...LOOK.split('/'));
  fs.writeFileSync(lookPath, 'Techniques=Vibrance@Vibrance.fx');
  const update = await installer.preview(request);
  assert.equal(update.actions.find((item) => item.path === LOOK).action, 'keep');
  await installer.install(request);
  assert.equal(fs.readFileSync(lookPath, 'utf8'), 'Techniques=Vibrance@Vibrance.fx');
  assert.equal((await installer.verify('game1')).healthy, true);
  const result = await installer.uninstall({ gameKey: 'game1' });
  assert.deepEqual(result.kept.map((item) => item.path), [LOOK]);
  assert.deepEqual(listGame(exeDir), ['Game.exe', 'OptiShade/', 'OptiShade/Looks/', LOOK]);
});

test('an edited look kept by uninstall does not block the next install, and stays the user\'s', async () => {
  const { exeDir, installer, request } = setup();
  await installer.install(request);
  const lookPath = path.join(exeDir, ...LOOK.split('/'));
  fs.writeFileSync(lookPath, 'Techniques=Vibrance@Vibrance.fx');
  await installer.uninstall({ gameKey: 'game1' });
  const preview = await installer.preview(request);
  assert.deepEqual(preview.conflicts, []);
  const again = await installer.install(request);
  assert.equal(again.status, 'installed');
  assert.equal(fs.readFileSync(lookPath, 'utf8'), 'Techniques=Vibrance@Vibrance.fx');
  assert.equal(again.receipt.files.some((file) => file.path === LOOK), false, 'not recorded as OptiShade\'s');
  assert.equal((await installer.install(request)).status, 'installed', 'updates keep it too');
  // Even restored to exactly what OptiShade writes, it is the user's file now.
  fs.writeFileSync(lookPath, request.files.find((file) => file.path === LOOK).content);
  await installer.uninstall({ gameKey: 'game1' });
  assert.equal(fs.existsSync(lookPath), true);
});

test('settings kept by uninstall are used again by the next install', async () => {
  const { exeDir, installer, request, files } = setup();
  await installer.install(request);
  const settings = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.ini');
  fs.appendFileSync(settings, '\r\n[MINE]\r\nKept=1\r\n');
  const removed = await installer.uninstall({ gameKey: 'game1', keepSettings: true });
  const managed = files.filter((file) => file.kind === 'config' && file.managed).map((file) => file.path);
  assert.ok(managed.length > 0);
  for (const item of managed) assert.equal(fs.existsSync(path.join(exeDir, ...item.split('/'))), false, item);
  assert.ok(removed.kept.some((item) => item.path === 'OptiShade/OptiShadeEffects.ini'));
  const again = await installer.install(request);
  assert.equal(again.status, 'installed');
  assert.match(fs.readFileSync(settings, 'utf8'), /Kept=1/);
});

test('turning Image Effects off removes the packs but hands an edited look to the user', async () => {
  const { exeDir, installer, request, runtimesDir } = setup();
  await installer.install(request);
  fs.writeFileSync(path.join(exeDir, ...LOOK.split('/')), 'edited');
  const without = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: true, imageEffects: false } });
  const result = await installer.install({ ...request, files: without });
  assert.equal(result.status, 'installed');
  assert.equal(fs.existsSync(path.join(exeDir, 'OptiShade', 'Shaders', 'CAS.fx')), false);
  assert.equal(fs.readFileSync(path.join(exeDir, ...LOOK.split('/')), 'utf8'), 'edited');
  assert.equal(result.receipt.files.some((file) => file.path === LOOK), false);
});

test('menu preferences: created once in UTF-16, kept on update, removed on uninstall', async () => {
  const { exeDir, installer, request, files } = setup();
  const prefs = files.find((file) => file.path === PREFS);
  assert.deepEqual([...prefs.content.subarray(0, 2)], [0xff, 0xfe], 'UTF-16 so look paths in any language survive');
  assert.equal(prefs.managed, false);
  await installer.install(request);
  const target = path.join(exeDir, ...PREFS.split('/'));
  fs.writeFileSync(target, Buffer.from('﻿[Keys]\r\nSnapshot=123,0,0,0\r\n', 'utf16le'));
  await installer.install(request);
  assert.match(fs.readFileSync(target, 'utf16le'), /Snapshot=123/);
  await installer.uninstall({ gameKey: 'game1' });
  assert.equal(fs.existsSync(target), false);
});

test('effects settings: snapshots go to OptiShade\\Snapshots as PNG and the runtime\'s own screenshot key is off', () => {
  const text = setup().files.find((file) => file.role === 'effects-settings').content.toString();
  assert.match(text, /KeyScreenshot=0,0,0,0/);
  assert.match(text, /SavePath=\.\\Snapshots/);
  assert.match(text, /FileFormat=1/);
  assert.match(text, /ShowScreenshotMessage=0/);
});

test('MyLook is the active look: empty, and the effects runtime starts on it', () => {
  const { files } = setup();
  assert.equal(files.find((file) => file.path === LOOK).content.toString(), 'Techniques=\r\nTechniqueSorting=\r\n');
  assert.ok(files.find((file) => file.role === 'effects-settings').content.toString().includes(String.raw`PresetPath=.\Looks\MyLook.ini`));
});

test('included looks: removed per game, the choice is kept in the receipt, an edited one is handed over', async () => {
  const { exeDir, installer, request, runtimesDir } = setup();
  await installer.install(request);
  const [airborne, cinema] = INCLUDED;
  fs.writeFileSync(path.join(exeDir, ...cinema.split('/')), 'edited by the user');
  const without = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: true, includedLooks: BOTH_LOOKS, removedLooks: ['airbornegeek', 'fusion-cinema'] } });
  const preview = await installer.preview({ ...request, files: without });
  assert.equal(preview.actions.find((item) => item.path === airborne).action, 'remove');
  assert.equal(preview.actions.find((item) => item.path === cinema).action, 'release');
  const result = await installer.install({ ...request, files: without, choices: { removedLooks: ['airbornegeek', 'fusion-cinema'] } });
  assert.equal(result.status, 'installed');
  assert.equal(fs.existsSync(path.join(exeDir, ...airborne.split('/'))), false);
  assert.equal(fs.readFileSync(path.join(exeDir, ...cinema.split('/')), 'utf8'), 'edited by the user');
  assert.deepEqual(result.receipt.removedLooks, ['airbornegeek', 'fusion-cinema']);
  // Adding one back.
  const back = buildFileSet(FULL_PLAN, { runtimesDir, components: { optimfg: true, includedLooks: BOTH_LOOKS, removedLooks: ['fusion-cinema'] } });
  const again = await installer.install({ ...request, files: back, choices: { removedLooks: ['fusion-cinema'] } });
  assert.equal(again.status, 'installed');
  assert.ok(fs.existsSync(path.join(exeDir, ...airborne.split('/'))));
  assert.equal(require('../src/ownership.cjs').applyReceiptOwnership({ loaders: { slots: [], companions: [] } }, again.receipt).installed.looks.join(), 'airbornegeek');
});

test('effects that failed to compile: the last word in the log counts, with why and the looks that have them', async () => {
  const { readEffectsInventory } = require('../src/effects-inventory.cjs');
  const exeDir = tempDir('game');
  const looks = path.join(exeDir, 'OptiShade', 'Looks');
  const shaders = path.join(exeDir, 'OptiShade', 'Shaders');
  fs.mkdirSync(looks, { recursive: true });
  fs.mkdirSync(shaders, { recursive: true });
  for (const name of ['Glow.fx', 'Alone.fx', 'Mended.fx', 'Edited.fx']) fs.writeFileSync(path.join(shaders, name), 'x');
  fs.writeFileSync(path.join(looks, 'Evening.ini'), 'Techniques=Glow@Glow.fx,Fine@Fine.fx\n');
  fs.writeFileSync(path.join(looks, 'Plain.ini'), 'Techniques=Fine@Fine.fx\n');
  const at = (name) => path.join(shaders, name);
  const log = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.log');
  fs.writeFileSync(log, [
    `19:36:11:438 [19576] | ERROR | Failed to compile '${at('Glow.fx')}':`,
    `${at('Glow.fx')}(1, 2): warning X1: something`,
    `${at('Glow.fx')}(2, 76): error X3004: undeclared identifier 'nothing_here'`,
    '',
    `19:36:11:500 [19576] | ERROR | Failed to compile '${at('Alone.fx')}'!`,
    `19:36:11:600 [19576] | ERROR | Failed to compile '${at('Mended.fx')}':`,
    `${at('Mended.fx')}(1, 1): error X1: bad`,
    `19:36:20:000 [19576] | INFO  | Successfully compiled '${at('Mended.fx')}' in 0.01 s.`,
    `19:36:21:000 [19576] | ERROR | Failed to compile '${at('Edited.fx')}':`,
  ].join('\r\n'));
  const past = new Date(Date.now() - 60_000);
  for (const name of ['Glow.fx', 'Alone.fx', 'Mended.fx']) fs.utimesSync(at(name), past, past);
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(at('Edited.fx'), later, later);
  const inventory = await readEffectsInventory({ exeDir, receipt: null });
  assert.deepEqual(inventory.failed, [
    { file: 'Glow.fx', reason: 'Glow.fx(2, 76): error X3004: undeclared identifier \'nothing_here\'', looks: ['Evening'] },
    { file: 'Alone.fx', reason: '', looks: [] },
  ], 'mended ones and ones changed since aren\'t in it');
  assert.ok(inventory.failedAt);
  assert.deepEqual(inventory.lookList.map((look) => [look.name, look.failed]), [['Evening', ['Glow.fx']], ['Plain', []]]);
  fs.rmSync(log);
  assert.deepEqual((await readEffectsInventory({ exeDir, receipt: null })).failed, [], 'no log, nothing to say');
});

test('effects inventory: OptiShade packs, effects the looks use (missing first) and files the user added', async () => {
  const { readEffectsInventory, lookEffects } = require('../src/effects-inventory.cjs');
  const { exeDir, installer, request } = setup();
  const result = await installer.install(request);
  const optishade = path.join(exeDir, 'OptiShade');
  fs.mkdirSync(path.join(optishade, 'Shaders', 'Mine'), { recursive: true });
  fs.writeFileSync(path.join(optishade, 'Shaders', 'Mine', 'Glow.fx'), 'user effect');
  fs.writeFileSync(path.join(optishade, 'Looks', 'MyLook.ini'), 'Techniques=Glow@Glow.fx,CAS@CAS.fx,Lost@Lost.fx\r\n');
  fs.mkdirSync(path.join(optishade, 'Looks', 'Snapshots'), { recursive: true });
  fs.writeFileSync(path.join(optishade, 'Looks', 'Snapshots', 'Old.ini'), 'Techniques=Ignored@Ignored.fx\r\n');

  const inventory = await readEffectsInventory({ exeDir, receipt: result.receipt });
  assert.deepEqual(inventory.withOptiShade.map((pack) => [pack.pack, pack.files.map((file) => file.file)]), [['standard', ['CAS.fx']], ['sweetfx', ['Vibrance.fx']]]);
  assert.deepEqual(inventory.yours, [{ file: 'Glow.fx', folder: 'Mine' }]);
  const used = Object.fromEntries(inventory.usedByLooks.map((item) => [item.file, item.from]));
  const firstFound = inventory.usedByLooks.findIndex((item) => item.from !== 'missing');
  assert.ok(inventory.usedByLooks.slice(firstFound).every((item) => item.from !== 'missing'), 'missing effects are listed first');
  assert.equal(used['Lost.fx'], 'missing');
  assert.equal(used['CAS.fx'], 'optishade');
  assert.equal(used['Glow.fx'], 'you');
  assert.equal(used['Ignored.fx'], undefined, 'Snapshots folders are not looks');
  assert.deepEqual(lookEffects('\uFEFFPreprocessorDefinitions=X\nTechniques=A@a.fx, B@B.fx ,Old\n'), ['a.fx', 'B.fx']);
});

test('effects inventory: OptiShade\'s own effect (the neural feed) is OptiShade\'s, never missing or the user\'s', async () => {
  const { readEffectsInventory } = require('../src/effects-inventory.cjs');
  const exeDir = tempDir('game');
  const optishade = path.join(exeDir, 'OptiShade');
  fs.mkdirSync(path.join(optishade, 'Shaders', 'OptiShade'), { recursive: true });
  fs.mkdirSync(path.join(optishade, 'Looks'), { recursive: true });
  fs.writeFileSync(path.join(optishade, 'Shaders', 'OptiShade', 'DLSS5_Feed.fx'), 'feed');
  fs.writeFileSync(path.join(optishade, 'Looks', 'MyLook.ini'), 'Techniques=DLSS5_Feed@DLSS5_Feed.fx\r\n');
  const receipt = { files: [{ path: 'OptiShade/Shaders/OptiShade/DLSS5_Feed.fx', role: 'neural-feed' }] };
  const inventory = await readEffectsInventory({ exeDir, receipt });
  assert.equal(inventory.usedByLooks.find((item) => item.file === 'DLSS5_Feed.fx').from, 'optishade');
  assert.deepEqual(inventory.yours, []);
  assert.deepEqual(inventory.withOptiShade.map((pack) => [pack.name, pack.files.map((file) => file.file)]), [['OptiShade', ['DLSS5_Feed.fx']]]);
});

test('file set: GlassFix goes beside the OptiShade add-on only when chosen and available', () => {
  const runtimesDir = fakeRuntimes();
  const addon = path.join(tempDir('glassfix'), 'glass-cockpit-dlss-fix.addon64');
  fs.writeFileSync(addon, 'glassfix-bytes');
  const plan = { ...FULL_PLAN, components: { ...FULL_PLAN.components, glassFix: { state: 'available' } } };
  const files = buildFileSet(plan, { runtimesDir, cockpitAddonPath: addon, components: { optimfg: false, glassFix: true } });
  const entry = files.find((file) => file.role === 'glass-cockpit-fix');
  assert.equal(entry.path, 'OptiShade/glass-cockpit-dlss-fix.addon64');
  assert.equal(buildFileSet(plan, { runtimesDir, cockpitAddonPath: addon, components: { optimfg: false } }).some((file) => file.role === 'glass-cockpit-fix'), false);
  assert.equal(buildFileSet(FULL_PLAN, { runtimesDir, cockpitAddonPath: addon, components: { optimfg: false, glassFix: true } }).some((file) => file.role === 'glass-cockpit-fix'), false, 'not for other games');
  assert.equal(buildFileSet(plan, { runtimesDir, cockpitAddonPath: addon, components: { optimfg: false, glassFix: true, imageEffects: false } }).some((file) => file.role === 'glass-cockpit-fix'), false, 'needs Image Effects');
});

test('GlassFix download: checked against the pin, wrong bytes refused', async () => {
  const { ensureCockpitAddon } = require('../src/cockpit-addon.cjs');
  const crypto = require('node:crypto');
  const good = Buffer.from('official-addon');
  const releases = [{ version: '9.9.9', addon: { name: 'glass-cockpit-dlss-fix.addon64', url: 'https://github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix/releases/download/v9.9.9/glass-cockpit-dlss-fix.addon64', bytes: good.length, sha256: crypto.createHash('sha256').update(good).digest('hex') } }];
  const fetchOf = (bytes) => async () => ({ ok: true, arrayBuffer: async () => bytes });
  const dir = tempDir('fetched');
  await assert.rejects(ensureCockpitAddon({ fetchedRuntimesDir: dir, fetchImpl: fetchOf(Buffer.from('tampered')), settleMs: 0, releases }), /doesn't match/);
  const result = await ensureCockpitAddon({ fetchedRuntimesDir: dir, fetchImpl: fetchOf(good), settleMs: 0, releases });
  assert.equal(result.version, '9.9.9');
  assert.equal(fs.readFileSync(result.path, 'utf8'), 'official-addon');
});

test('file set: AtmosphereMod puts its add-on in the OptiShade folder and its settings in OptiShadeEffects.ini', () => {
  const runtimesDir = fakeRuntimes();
  const addon = path.join(tempDir('atmo'), 'AtmosphereMod.addon64');
  fs.writeFileSync(addon, 'atmosphere-bytes');
  const plan = { ...FULL_PLAN, components: { ...FULL_PLAN.components, atmosphere: { state: 'available' } } };
  const spec = { addonPath: addon, dataDir: 'C:\Users\me\AppData\Local\AtmosphereMod', tunables: 'C:\Users\me\AppData\Local\AtmosphereMod\tunables.ini' };
  const files = buildFileSet(plan, { runtimesDir, atmosphere: spec, components: { optimfg: false, atmosphere: true } });
  assert.equal(files.find((file) => file.role === 'atmosphere-mod').path, 'OptiShade/AtmosphereMod.addon64');
  const settings = files.find((file) => file.role === 'effects-settings').content.toString();
  assert.match(settings, /\[ATMOSPHEREMOD\]/);
  assert.match(settings, /RegisterSpace=50/);
  assert.equal(files.some((file) => /^[^/]*\.addon64$/i.test(file.path) && file.role === 'atmosphere-mod'), false, 'never beside the game EXE');
  const without = buildFileSet(plan, { runtimesDir, atmosphere: spec, components: { optimfg: false } });
  assert.doesNotMatch(without.find((file) => file.role === 'effects-settings').content.toString(), /ATMOSPHEREMOD/);
  assert.equal(buildFileSet(plan, { runtimesDir, atmosphere: spec, components: { optimfg: false, atmosphere: true, imageEffects: false } }).some((file) => file.role === 'atmosphere-mod'), false, 'needs Image Effects');

  // A settings file the game already had (Image Effects installed before AtmosphereMod) is kept on update: the
  // mod's section must still reach it, or the add-on finds no shaders and does nothing.
  const { applyIniSettings } = require('../src/ini-settings.cjs');
  const effectsFile = files.find((file) => file.role === 'effects-settings');
  const users = '[GENERAL]\r\nPresetPath=.\\Looks\\Mine.ini\r\n[INPUT]\r\nKeyOverlay=45,0,0,0\r\n';
  const updated = applyIniSettings(users, effectsFile.settings);
  assert.match(updated, /\[ATMOSPHEREMOD\]/);
  assert.match(updated, /DataPath=\S*AtmosphereMod\r\n/);
  assert.match(updated, /TunablesPath=\S*AtmosphereMod/);
  assert.match(updated, /\[ATMOSPHEREMOD\]\r\nDataPath=/, 'in the order the add-on documents them');
  assert.match(updated, /RegisterSpace=50/);
  assert.match(updated, /PresetPath=\.\\Looks\\Mine\.ini/, "the user's look is kept");
  const withoutFile = without.find((file) => file.role === 'effects-settings');
  assert.doesNotMatch(applyIniSettings(users, withoutFile.settings), /ATMOSPHEREMOD/);
});

test('frame generation made by Fusion Engine (own Streamline route) counts as OptiMFG in the game; a removed OptiMFG file does not', () => {
  const { applyReceiptOwnership, framesByFusion } = require('../src/ownership.cjs');
  const game = { loaders: { slots: [], companions: [] } };
  const receipt = (roles) => ({ installedAt: 'now', loader: 'dxgi.dll', files: roles.map((role, index) => ({ path: `f${index}`, role })) });
  const own = receipt(['loader', 'nvidia-streamline', 'optimfg-settings']);
  assert.equal(framesByFusion(own), true);
  assert.equal(applyReceiptOwnership(game, own).installed.optimfg, true, 'the Components tab shows it in the game');
  const takenAway = receipt(['loader', 'nvidia-streamline', 'optimfg-settings', 'optimfg-menu-settings']);
  assert.equal(framesByFusion(takenAway), false);
  assert.equal(applyReceiptOwnership(game, takenAway).installed.optimfg, false, 'antivirus took OptiMFG.asi: still not in the game');
  assert.equal(applyReceiptOwnership(game, receipt(['loader', 'optimfg', 'optimfg-settings', 'optimfg-menu-settings'])).installed.optimfg, true);
  assert.equal(applyReceiptOwnership(game, receipt(['loader'])).installed.optimfg, false);
});

test('file set: FS24 Native Tonemapper is named for the effects runtime, and with Image Effects off the runtime stays, add-ons only', () => {
  const plan = { ...FULL_PLAN, gameFolderAddons: ['FS24NativeTonemapper.addon64'] };
  const withEffects = buildFileSet(plan, { runtimesDir: fakeRuntimes(), components: { optimfg: false } });
  const effectsIni = withEffects.find((file) => file.path === 'OptiShade/OptiShadeEffects.ini');
  assert.match(effectsIni.content.toString(), /\[ADDON\]\r\nGameFolderAddons=FS24NativeTonemapper\.addon64/);
  assert.doesNotMatch(effectsIni.content.toString(), /AddonsOnly/);
  assert.ok(effectsIni.settings.some((item) => item.section === 'ADDON' && item.key === 'GameFolderAddons' && item.update('Other.addon64') === 'Other.addon64,FS24NativeTonemapper.addon64'));
  assert.equal(effectsIni.settings.find((item) => item.key === 'AddonsOnly').update('1'), '0', 'Image Effects back in: effects load again');
  assert.equal(effectsIni.settings.find((item) => item.key === 'AddonsOnly').update(null), null);
  assert.equal(withEffects.some((file) => file.path.endsWith('FS24NativeTonemapper.addon64')), false, 'OptiShade never ships it');

  // Image Effects off, no tone mapper: DLSS 5 only as before.
  const off = buildFileSet(plan, { runtimesDir: fakeRuntimes(), components: { optimfg: false, imageEffects: false } });
  assert.equal(off.some((file) => file.role === 'effects-runtime'), false);

  // Image Effects off with the tone mapper: the runtime and its settings, nothing to compile, no packs, looks or menu add-on.
  const addonsOnly = buildFileSet({ ...plan, toneMapper: { file: 'FS24NativeTonemapper.addon64', version: '1.1.3' } }, { runtimesDir: fakeRuntimes(), components: { optimfg: false, imageEffects: false } });
  assert.deepEqual(addonsOnly.map((file) => file.path), ['dxgi.dll', 'OptiShade/OptiShadeEffects64.dll', 'OptiShade/Fusion.ini', 'OptiShade/OptiShadeMenu.dll', 'OptiShade/OptiShadeEffects.ini', 'OptiShade/OptiShade.ini', PREFS]);
  assert.match(addonsOnly.find((file) => file.path === 'OptiShade/Fusion.ini').content.toString(), /LoadReShade=true/);
  const ini = addonsOnly.find((file) => file.path === 'OptiShade/OptiShadeEffects.ini');
  assert.match(ini.content.toString(), /GameFolderAddons=FS24NativeTonemapper\.addon64\r\n\r\n\[OPTISHADE\]\r\nAddonsOnly=1/);
  assert.equal(ini.settings.find((item) => item.key === 'AddonsOnly').update('0'), '1');
  assert.equal(ini.settings.find((item) => item.key === 'AddonsOnly').update(null), '1');

  // The user's own effects mod loads it from the game folder already: nothing of OptiShade's is named.
  const shared = buildFileSet({ ...plan, sharedEffects: true, toneMapper: { file: 'FS24NativeTonemapper.addon64' } }, { runtimesDir: fakeRuntimes(), components: { optimfg: false } });
  assert.equal(shared.some((file) => /GameFolderAddons/.test(String(file.content || ''))), false);
});

test('a part whose file was already there, the very same, shows as in the game (the neural model an earlier install left)', () => {
  const { applyReceiptOwnership } = require('../src/ownership.cjs');
  const base = { schemaVersion: 1, installedAt: '2026-12-18T00:00:00Z', loader: 'dxgi.dll', files: [{ path: 'dxgi.dll', kind: 'runtime', role: 'loader', sha256: 'a', size: 1 }] };
  const game = { name: 'Game', loaders: { slots: [], companions: [] } };
  assert.equal(applyReceiptOwnership(game, base).installed.dlss5, false);
  // Recorded now: which part each file found already there belongs to.
  assert.equal(applyReceiptOwnership(game, { ...base, alreadyThere: ['nvngx_dlssnr.dll'], alreadyThereRoles: { 'nvngx_dlssnr.dll': 'dlss5-file' } }).installed.dlss5, true);
  // Installs from before that: the model is known by its name.
  assert.equal(applyReceiptOwnership(game, { ...base, alreadyThere: ['nvngx_dlssnr.dll'] }).installed.dlss5, true);
  // Another file already there doesn't make the model count.
  assert.equal(applyReceiptOwnership(game, { ...base, alreadyThere: ['readme.txt'] }).installed.dlss5, false);
});

test('DLSS files another tool swapped: set aside with their backups, the game\'s own back, all as it was after removal', async () => {
  const dlssSwaps = require('../src/dlss-swaps.cjs');
  const { exeDir, installer, files, request } = setup();
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlss.dll'), 'swapped by another tool');
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlss.dll.dlsss'), 'the game\'s own DLSS');
  // A swap inside OptiShade's own folder is left to OptiShade's update; one with the same content isn't a swap.
  fs.mkdirSync(path.join(exeDir, 'OptiShade'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'nvngx_dlssg.dll'), 'x');
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'nvngx_dlssg.dll.dlsss'), 'y');
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlssd.dll'), 'same');
  fs.writeFileSync(path.join(exeDir, 'nvngx_dlssd.dll.dlsss'), 'same');
  const swaps = await dlssSwaps.findSwappedDlss(exeDir);
  assert.deepEqual(swaps, [{ path: 'nvngx_dlss.dll', backup: 'nvngx_dlss.dll.dlsss' }]);
  fs.rmSync(path.join(exeDir, 'OptiShade'), { recursive: true, force: true });

  const originals = await dlssSwaps.originalsToRestore(exeDir, swaps, tempDir('originals'));
  const setAside = swaps.flatMap((swap) => [swap.path, swap.backup]);
  const result = await installer.install({ ...request, files: [...files, ...originals], setAside });
  assert.equal(result.status, 'installed', result.error);
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlss.dll'), 'utf8'), 'the game\'s own DLSS');
  assert.ok(!fs.existsSync(path.join(exeDir, 'nvngx_dlss.dll.dlsss')), 'the backup is set aside');
  assert.equal((await dlssSwaps.findSwappedDlss(exeDir)).length, 0);

  // An update with nothing swapped any more keeps the game's own file as part of the install.
  const receipt = await installer.readReceipt('game1');
  const carried = receipt.files.filter((file) => file.role === dlssSwaps.DLSS_ORIGINAL_ROLE).map((file) => ({ ...file, carried: true }));
  assert.equal(carried.length, 1);
  const again = await installer.install({ ...request, files: [...files, ...carried] });
  assert.equal(again.status === 'installed' || again.status === 'unchanged', true, again.error);
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlss.dll'), 'utf8'), 'the game\'s own DLSS');

  const removed = await installer.uninstall({ gameKey: 'game1' });
  assert.equal(removed.status, 'uninstalled', removed.error);
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlss.dll'), 'utf8'), 'swapped by another tool');
  assert.equal(fs.readFileSync(path.join(exeDir, 'nvngx_dlss.dll.dlsss'), 'utf8'), 'the game\'s own DLSS');
});

test('adding an included look again: a deleted copy comes back; one of the user\'s own is backed up and put back on removal', async () => {
  const { exeDir, installer, files, request } = setup();
  const look = files.find((file) => file.role === 'included-look:fusion-cinema');
  assert.ok(look, 'the file set has Fusion Cinema');
  const target = path.join(exeDir, ...look.path.split('/'));

  // The user's own file under that name, before OptiShade: kept as theirs unless they add the look.
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'my own version');
  let result = await installer.install(request);
  assert.equal(result.status, 'installed', result.error);
  assert.equal(fs.readFileSync(target, 'utf8'), 'my own version');
  let receipt = await installer.readReceipt('game1');
  assert.ok(!receipt.files.some((file) => file.role === 'included-look:fusion-cinema'), 'not recorded while it is theirs');

  // Added by name: theirs is backed up, the included look goes in and is recorded.
  result = await installer.install({ ...request, restoreLooks: [look.path] });
  assert.equal(result.status === 'installed' || result.status === 'unchanged', true, result.error);
  assert.notEqual(fs.readFileSync(target, 'utf8'), 'my own version');
  receipt = await installer.readReceipt('game1');
  assert.ok(receipt.files.some((file) => file.role === 'included-look:fusion-cinema'));

  // Deleted by the user: an update leaves it deleted, adding it by name brings it back.
  fs.rmSync(target);
  await installer.install(request);
  assert.ok(!fs.existsSync(target));
  await installer.install({ ...request, restoreLooks: [look.path] });
  assert.ok(fs.existsSync(target));

  // Removing OptiShade puts the user's own version back.
  const removed = await installer.uninstall({ gameKey: 'game1' });
  assert.equal(removed.status, 'uninstalled', removed.error);
  assert.equal(fs.readFileSync(target, 'utf8'), 'my own version');
});

test('a file identical to an included look, already there, is taken as that look', async () => {
  const { exeDir, installer, files, request } = setup();
  const look = files.find((file) => file.role === 'included-look:fusion-cinema');
  const target = path.join(exeDir, ...look.path.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, look.content);
  const result = await installer.install(request);
  assert.equal(result.status, 'installed', result.error);
  const receipt = await installer.readReceipt('game1');
  assert.ok(receipt.files.some((file) => file.role === 'included-look:fusion-cinema'));
});
