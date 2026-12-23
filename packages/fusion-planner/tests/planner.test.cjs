'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planGame } = require('../src/index.cjs');

const RTX50 = { hasNvidiaRtx: true, bestRtxSeries: 50 };
const RTX30 = { hasNvidiaRtx: true, bestRtxSeries: 30 };
const RTX40 = { hasNvidiaRtx: true, bestRtxSeries: 40 };
const AMD = { hasNvidiaRtx: false, bestRtxSeries: null };
const FG_GAME = { dlss: true, dlssFrameGeneration: true, fsr: true, xess: false, antiCheat: false };

function game(overrides = {}) {
  return {
    exeConfirmed: true,
    bitness: 64,
    api: { primary: 'dx12' },
    loaders: { slots: [], companions: [] },
    features: FG_GAME,
    ...overrides,
  };
}

test('DX12 game with DLSS Frame Generation on RTX 50: everything available via dxgi.dll', () => {
  const plan = planGame(game(), RTX50);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.mode, 'full');
  assert.deepEqual(plan.loader, { file: 'dxgi.dll', automatic: true });
  assert.equal(plan.components.imageEffects.state, 'available');
  assert.equal(plan.components.upscaling.state, 'available');
  assert.match(plan.components.upscaling.reason, /DLSS/);
  assert.equal(plan.components.optimfg.state, 'available');
});

test("a game with NVIDIA's older Streamline (MSFS 2020) gets frames from Fusion Engine's own newer one on RTX 40 and 50, never OptiMFG", () => {
  const OLD = { ...FG_GAME, streamline: true, streamlineOld: true, streamlineVersion: '2.2.1.0' };
  const rtx50 = planGame(game({ features: OLD }), RTX50).components.optimfg;
  assert.equal(rtx50.state, 'available');
  assert.equal(rtx50.detail, 'route:dlssg-own');
  assert.match(rtx50.reason, /up to 6x on your RTX 50.*older version \(2\.2\.1\.0\).*2x at most.*newer one instead.*aren't changed.*DLSS Frame Generation in the game/);
  const rtx40 = planGame(game({ features: OLD }), RTX40).components.optimfg;
  assert.equal(rtx40.detail, 'route:dlssg-own-ada');
  assert.match(rtx40.reason, /unlocked for RTX 40 cards/);
  // Without DLSS Frame Generation in the game there are no inputs to make frames from: not this route.
  assert.notEqual(planGame(game({ features: { ...OLD, dlssFrameGeneration: false } }), RTX50).components.optimfg.detail, 'route:dlssg-own');
  // No NVIDIA RTX card: neither NVIDIA's frame generation nor OptiMFG.
  const amd = planGame(game({ features: OLD }), AMD).components.optimfg;
  assert.equal(amd.state, 'unavailable');
  assert.match(amd.reason, /older version \(2\.2\.1\.0\).*2x at most/);
  const current = planGame(game({ features: { ...FG_GAME, streamline: true, streamlineOld: false, streamlineVersion: '2.7.30.0' } }), RTX50).components.optimfg;
  assert.equal(current.state, 'available');
});

test("RTX 20 and 30 cards keep the community package in a game with NVIDIA's older Streamline, marked as maybe 2x", () => {
  const old = planGame(game({ features: { ...FG_GAME, streamline: true, streamlineOld: true, streamlineVersion: '2.2.1.0' } }), RTX30).components.optimfg;
  assert.equal(old.state, 'available');
  assert.equal(old.detail, 'route:dlssg-compat');
  assert.match(old.reason, /RTX 30 series.*older version \(2\.2\.1\.0\).*may stay at 2x/);
});

test('OptiMFG picks DLSS MFG on RTX cards when the game ships DLSS Frame Generation', () => {
  const rtx50 = planGame(game(), RTX50).components.optimfg;
  assert.equal(rtx50.state, 'available');
  assert.equal(rtx50.detail, 'route:dlss-mfg');
  // Built into the card: the game's own works either way, and it says so.
  assert.match(rtx50.reason, /RTX 50 series card has Multi Frame Generation built in.*works without OptiMFG.*instead of pausing the game/);
  // RTX 20 and 30 cards: the community package in games with DLSS Frame Generation, XeSS otherwise.
  const rtx30 = planGame(game(), RTX30).components.optimfg;
  assert.equal(rtx30.detail, 'route:dlssg-compat');
  assert.match(rtx30.reason, /community package/);
  const rtx30NoFg = planGame(game({ features: { ...FG_GAME, dlssFrameGeneration: false } }), RTX30).components.optimfg;
  assert.equal(rtx30NoFg.detail, 'route:xemfg');
  assert.match(rtx30NoFg.reason, /needs an RTX 40 or 50/);
  assert.equal(planGame(game(), RTX30).components.nvidia.detail, 'without-frame-generation');
  assert.equal(planGame(game(), RTX50).components.nvidia.detail, 'with-frame-generation');
});

test('OptiMFG falls back to XeSS MFG on AMD or without DLSS Frame Generation', () => {
  const amd = planGame(game(), { ...AMD, vendors: ['amd'] }).components.optimfg;
  assert.equal(amd.state, 'available');
  assert.equal(amd.detail, 'route:xemfg');
  const noDlssFg = planGame(game({ features: { ...FG_GAME, dlssFrameGeneration: false } }), RTX50).components.optimfg;
  assert.equal(noDlssFg.detail, 'route:xemfg');
});

test('OptiMFG is unavailable in 32-bit games and with no frame input at all', () => {
  assert.notEqual(planGame(game({ bitness: 32, api: { primary: 'dx11' } }), RTX50).components.optimfg?.state, 'available');
  // No upscaler and no neural rendering feed (a card without it): nothing to make frames from.
  const noFeed = { hasNvidiaRtx: false, bestRtxSeries: null };
  const bare = planGame(game({ features: { antiCheat: false } }), noFeed).components.optimfg;
  assert.equal(bare.state, 'unavailable');
  assert.match(bare.reason, /can't be added here: OptiShade found no DLSS, FSR or XeSS.*frame generation of its own, it keeps working/);
  assert.match(planGame(game({ features: { antiCheat: false, unread: true } }), noFeed).components.optimfg.reason, /folder couldn't be read/);
});

test('AMD cards get FSR and XeSS but not DLSS', () => {
  const plan = planGame(game(), AMD);
  assert.equal(plan.components.upscaling.state, 'available');
  assert.doesNotMatch(plan.components.upscaling.reason, /DLSS/);
});

test('64-bit DX9 and OpenGL games get their own loader, never dxgi.dll', () => {
  const dx9 = planGame(game({ api: { primary: 'dx9' } }), RTX50);
  assert.equal(dx9.loader.file, 'd3d9.dll');
  assert.equal(dx9.mode, 'effects');
  assert.equal(dx9.components.upscaling.state, 'unavailable');
  assert.equal(planGame(game({ api: { primary: 'opengl' } }), RTX50).loader.file, 'opengl32.dll');
});

test("a game's own Windows file in a loader slot only moves the install to the next slot", () => {
  const plan = planGame(game({ loaders: { slots: [{ file: 'dxgi.dll', owner: 'unknown', company: 'Microsoft Corporation' }], companions: [] } }), RTX50);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.loader.file, 'winmm.dll');
  assert.match(plan.notes[0], /winmm\.dll instead/);
});

test('an unknown mod in a loader slot blocks a second loader, and can be moved aside', () => {
  const blocked = planGame(game({ loaders: { slots: [{ file: 'dxgi.dll', owner: 'unknown', company: 'Someone' }], companions: [] } }), RTX50);
  assert.equal(blocked.status, 'conflict');
  assert.deepEqual(blocked.setAsideOffer, ['dxgi.dll']);
  const aside = planGame(game({ loaders: { slots: [{ file: 'dxgi.dll', owner: 'unknown', company: null }], companions: [] } }), RTX50, { setAside: true });
  assert.equal(aside.status, 'ready');
  assert.deepEqual(aside.setAside, ['dxgi.dll']);
  assert.equal(aside.loader.file, 'dxgi.dll');
});

test('an unknown mod in dxgi.dll can be kept, with OptiShade loading as winmm.dll beside it', () => {
  const slots = [{ file: 'dxgi.dll', owner: 'unknown', company: 'Someone' }];
  const blocked = planGame(game({ loaders: { slots, companions: [] } }), RTX50);
  assert.equal(blocked.besideOffer, 'winmm.dll', 'the choice names the file OptiShade would use');
  assert.ok(!blocked.notes.some((note) => /winmm\.dll instead/.test(note)), 'no claim of winmm.dll while the choice is open');
  const beside = planGame(game({ loaders: { slots, companions: [] } }), RTX50, { loadBeside: true });
  assert.equal(beside.status, 'ready');
  assert.equal(beside.loadBeside, true);
  assert.equal(beside.loader.file, 'winmm.dll');
  assert.deepEqual(beside.setAside, [], 'nothing of the other mod is moved');
  assert.deepEqual(beside.conflicts, []);
  assert.equal(beside.notes.filter((note) => /winmm\.dll/.test(note)).length, 1, 'one note, not two');
  // Setting aside wins when both are asked for.
  const both = planGame(game({ loaders: { slots, companions: [] } }), RTX50, { setAside: true, loadBeside: true });
  assert.deepEqual(both.setAside, ['dxgi.dll']);
  assert.equal(both.loadBeside, undefined);
  assert.equal(both.loader.file, 'dxgi.dll');
  // Kept with the install: an update plans the same way without being asked again.
  const update = planGame(game({ installed: { loader: 'winmm.dll', loadBeside: true }, loaders: { slots: [{ file: 'winmm.dll', owner: 'optishade' }, ...slots], companions: [] } }), RTX50);
  assert.equal(update.status, 'installed');
  assert.equal(update.loadBeside, true);
  assert.equal(update.loader.file, 'winmm.dll');
});

test('another upscaler mod can be kept beside OptiShade, and stays kept on update', () => {
  const slots = [{ file: 'dxgi.dll', owner: 'upscaler-mod' }];
  const blocked = planGame(game({ loaders: { slots, companions: [] } }), RTX50);
  assert.equal(blocked.status, 'conflict');
  assert.equal(blocked.besideOffer, 'winmm.dll');
  const beside = planGame(game({ loaders: { slots, companions: [] } }), RTX50, { loadBeside: true });
  assert.equal(beside.status, 'ready');
  assert.equal(beside.loader.file, 'winmm.dll');
  assert.deepEqual(beside.setAsideOffer, ['dxgi.dll'], 'it can still be set aside later');
  const update = planGame(game({ installed: { loader: 'winmm.dll', loadBeside: true }, loaders: { slots: [{ file: 'winmm.dll', owner: 'optishade' }, ...slots], companions: [] } }), RTX50);
  assert.equal(update.status, 'installed');
});

test('load beside is not offered when every other loader file is taken too', () => {
  const slots = ['dxgi.dll', 'winmm.dll', 'version.dll', 'dbghelp.dll'].map((file) => ({ file, owner: 'unknown', company: 'Someone' }));
  const plan = planGame(game({ loaders: { slots, companions: [] } }), RTX50, { loadBeside: true });
  assert.equal(plan.status, 'conflict');
  assert.equal(plan.besideOffer, undefined);
  assert.equal(plan.loadBeside, undefined);
});

test('another upscaler mod blocks the install with a clear reason', () => {
  const upscaler = planGame(game({ loaders: { slots: [{ file: 'winmm.dll', owner: 'upscaler-mod' }], companions: [] } }), RTX50);
  assert.equal(upscaler.status, 'conflict');
  assert.match(upscaler.headline, /upscaler mod/);
});

test('another frame generation mod only turns OptiMFG off', () => {
  const plan = planGame(game({ loaders: { slots: [{ file: 'version.dll', owner: 'framegen-mod' }], companions: [] } }), RTX50);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.components.optimfg.state, 'conflict');
  assert.equal(plan.loader.file, 'dxgi.dll');
});

test('an unknown mod beside an existing install is named, and updates and removal still go ahead', () => {
  const plan = planGame(game({ installed: { loader: 'winmm.dll' }, loaders: { slots: [{ file: 'winmm.dll', owner: 'optishade' }, { file: 'dxgi.dll', owner: 'unknown', company: 'Someone' }], companions: [] } }), RTX50);
  assert.equal(plan.status, 'installed');
  assert.deepEqual(plan.setAsideOffer, ['dxgi.dll']);
  assert.ok(plan.notes.some((note) => /dxgi\.dll beside OptiShade/.test(note)));
});

test('another effects mod beside an install is named as what keeps Image Effects off, and only that file is offered; one OptiShade was installed beside is not', () => {
  const foreign = { file: 'dxgi.dll', asLoader: true, version: '6.8.0', supportsAddons: true, menuKey: null };
  const slots = [{ file: 'winmm.dll', owner: 'optishade' }, { file: 'dxgi.dll', owner: 'effects-injector' }];
  const later = planGame(game({ installed: { loader: 'winmm.dll' }, loaders: { slots, companions: [] }, effects: { legacy: null, foreign } }), RTX50);
  assert.equal(later.status, 'installed', 'updates, repairs and removal carry on');
  assert.deepEqual(later.setAsideOffer, ['dxgi.dll']);
  assert.equal(later.effectsBlocked.file, 'dxgi.dll');
  assert.match(later.effectsBlocked.message, /\(dxgi\.dll\) starts before OptiShade's Image Effects/);
  assert.ok(later.notes.includes(later.effectsBlocked.message));
  // The game page's button: that file alone, not another mod's that also loads beside.
  const more = [...slots, { file: 'version.dll', owner: 'grading-mod' }];
  const one = planGame(game({ installed: { loader: 'winmm.dll' }, loaders: { slots: more, companions: [] }, effects: { legacy: null, foreign } }), RTX50, { effectsChoice: 'set-aside' });
  assert.deepEqual([one.status, one.setAside, one.effectsBlocked, one.loader.file], ['installed', ['dxgi.dll'], undefined, 'winmm.dll']);
  // Image Effects isn't in this game: theirs is the only one, and nothing is wrong.
  const without = planGame(game({ installed: { loader: 'winmm.dll', imageEffects: false }, loaders: { slots, companions: [] }, effects: { legacy: null, foreign } }), RTX50);
  assert.deepEqual([without.effectsBlocked, without.setAsideOffer], [undefined, undefined]);
  const asideNow = planGame(game({ installed: { loader: 'winmm.dll' }, loaders: { slots, companions: [] }, effects: { legacy: null, foreign } }), RTX50, { setAside: true });
  assert.ok(asideNow.setAside.includes('dxgi.dll'));
  const beside = planGame(game({ installed: { loader: 'winmm.dll', sharedEffects: true }, loaders: { slots, companions: [] }, effects: { legacy: null, foreign } }), RTX50);
  assert.equal(beside.setAsideOffer, undefined);
});

test('frame generation with Windows\' GPU scheduling off: the user is told how to turn it on', () => {
  const off = planGame(game({ features: { dlss: true, dlssFrameGeneration: true } }), { ...RTX50, hags: 'off' });
  assert.equal(off.components.optimfg.state, 'available');
  assert.ok(off.notes.some((note) => /GPU scheduling is off/.test(note)));
  const on = planGame(game({ features: { dlss: true, dlssFrameGeneration: true } }), { ...RTX50, hags: 'on' });
  assert.ok(!on.notes.some((note) => /GPU scheduling/.test(note)));
});

test('a DirectX 12 game without an upscaler (Euro Truck Simulator 2): XeSS frame generation from the neural feed, never ticked by itself', () => {
  const plan = planGame(game({ features: {} }), RTX50);
  assert.equal(plan.components.neuralFeed.state, 'available');
  assert.deepEqual([plan.components.optimfg.state, plan.components.optimfg.detail], ['available', 'route:xemfg-feed']);
  assert.match(plan.components.optimfg.reason, /neural rendering is on/);
  // Without the feed (no neural rendering on this card) it isn't offered.
  assert.notEqual(planGame(game({ features: {} }), { hasNvidiaRtx: false, bestRtxSeries: null }).components.optimfg.detail, 'route:xemfg-feed');
  // A game with an upscaler of its own keeps its own route.
  assert.notEqual(planGame(game(), RTX50).components.optimfg.detail, 'route:xemfg-feed');
});

test('a Vulkan game with NVIDIA\'s own frame generation (No Man\'s Sky): OptiMFG\'s experimental Vulkan path on RTX 40 and 50', () => {
  const nms = (system) => planGame(game({ api: { primary: 'vulkan' }, features: { dlss: true, dlssFrameGeneration: true, xess: true, streamline: true } }), system).components.optimfg;
  assert.deepEqual([nms(RTX50).state, nms(RTX50).detail], ['available', 'route:dlss-mfg-vulkan']);
  assert.match(nms(RTX50).reason, /experimental/);
  assert.notEqual(nms(RTX30).detail, 'route:dlss-mfg-vulkan', 'RTX 20 and 30 can\'t run DLSS frame generation');
  // Vulkan with an upscaler but no frame generation of its own: still not offered.
  assert.equal(planGame(game({ api: { primary: 'vulkan' }, features: { dlss: true } }), RTX50).components.optimfg.state, 'unavailable');
});

test('an existing OptiShade install is reported as installed', () => {
  const plan = planGame(game({ installed: { loader: 'winmm.dll' }, loaders: { slots: [{ file: 'winmm.dll', owner: 'optishade' }], companions: [] } }), RTX50);
  assert.equal(plan.status, 'installed');
  assert.equal(plan.loader.file, 'winmm.dll');
});

test('no guessing: unconfirmed EXE or API, anti-cheat and unsupported routes stop the plan', () => {
  assert.equal(planGame(game({ exeConfirmed: false }), RTX50).status, 'needs-exe');
  assert.equal(planGame(game({ api: { primary: 'unknown' } }), RTX50).status, 'needs-api');
  assert.equal(planGame(game({ api: { primary: 'dxgi-unknown' } }), RTX50).status, 'needs-api');
  assert.equal(planGame(game({ features: { ...FG_GAME, antiCheat: true } }), RTX50).status, 'blocked');
  assert.equal(planGame(game({ bitness: 32, api: { primary: 'vulkan' } }), RTX50).status, 'unsupported');
});

test('32-bit DX11 games get Image Effects only', () => {
  const plan = planGame(game({ bitness: 32, api: { primary: 'dx11' } }), RTX50);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.mode, 'effects');
  assert.equal(plan.components.upscaling.state, 'unavailable');
  assert.equal(plan.components.optimfg.state, 'unavailable');
});

// ---- someone's own effects mod -------------------------------------------

const HOME = { vk: 36, ctrl: false, shift: false, alt: false };
const INSERT = { vk: 45, ctrl: false, shift: false, alt: false };
function withEffectsMod({ version = '6.4.1', menuKey = HOME, asLoader = true, api = 'dx12', bitness = 64 } = {}) {
  return game({
    api: { primary: api },
    bitness,
    loaders: { slots: asLoader ? [{ file: api === 'dx9' ? 'd3d9.dll' : 'dxgi.dll', owner: 'effects-injector' }] : [], companions: [] },
    effects: { legacy: null, foreign: { file: asLoader ? 'dxgi.dll' : 'ReShade64.dll', asLoader, version, supportsAddons: Number(version.split('.')[0]) >= 5, menuKey } },
  });
}

test('an existing effects mod asks the user to choose, never blocks silently', () => {
  const plan = planGame(withEffectsMod(), RTX50);
  assert.equal(plan.status, 'choice-needed');
  assert.equal(plan.existingEffects.options.alongside.available, true);
  assert.equal(plan.existingEffects.options['remove-first'].available, true);
});

test('keeping it alongside: Fusion Engine moves to a free slot and no second effects runtime is planned', () => {
  const plan = planGame(withEffectsMod(), RTX50, { effectsChoice: 'alongside' });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.sharedEffects, true);
  assert.equal(plan.loader.file, 'winmm.dll');
  assert.equal(plan.components.imageEffects.state, 'external');
  assert.deepEqual(plan.menuKey, INSERT);
  assert.ok(plan.notes.some((note) => /Home.*Insert/.test(note)));
});

test('menu keys never clash: if the other mod uses Insert, OptiShade uses Ctrl+Shift+O', () => {
  const plan = planGame(withEffectsMod({ menuKey: INSERT }), RTX50, { effectsChoice: 'alongside' });
  assert.deepEqual(plan.menuKey, { vk: 79, ctrl: true, shift: true, alt: false });
  assert.ok(plan.notes.some((note) => /Ctrl\+Shift\+O/.test(note)));
});

test('alongside is unavailable for old versions, mods loaded by other mods and effects-only games', () => {
  assert.match(planGame(withEffectsMod({ version: '4.9.1' }), RTX50).existingEffects.options.alongside.reason, /too old/);
  assert.match(planGame(withEffectsMod({ asLoader: false }), RTX50).existingEffects.options.alongside.reason, /loaded by another mod/);
  const dx9 = planGame(withEffectsMod({ api: 'dx9' }), RTX50, { effectsChoice: 'alongside' });
  assert.equal(dx9.existingEffects.options.alongside.available, false);
  assert.equal(dx9.status, 'conflict');
});

test('remove-first keeps the install blocked until the other mod is gone', () => {
  const plan = planGame(withEffectsMod(), RTX50, { effectsChoice: 'remove-first' });
  assert.equal(plan.status, 'conflict');
  assert.match(plan.headline, /Uninstall your effects mod/);
});

test('an older OptiShade is recognised as OptiShade, not as someone else\'s mod', () => {
  const plan = planGame(game({
    loaders: { slots: [{ file: 'dxgi.dll', owner: 'optishade' }], companions: [] },
    effects: { legacy: { evidence: ['OptiShadeData folder'] }, foreign: null },
  }), RTX50);
  assert.equal(plan.status, 'legacy');
  assert.match(plan.headline, /older OptiShade/);
  assert.equal(plan.conflicts.length, 0);
});

test('an install that kept the user effects mod keeps that mode on update', () => {
  const key = { vk: 79, ctrl: true, shift: true, alt: false };
  const plan = planGame(game({
    installed: { loader: 'winmm.dll', sharedEffects: true, menuKey: key },
    loaders: { slots: [{ file: 'dxgi.dll', owner: 'effects-injector' }, { file: 'winmm.dll', owner: 'optishade' }], companions: [] },
  }), RTX50);
  assert.equal(plan.status, 'installed');
  assert.equal(plan.sharedEffects, true);
  assert.deepEqual(plan.menuKey, key);
  assert.equal(plan.components.imageEffects.state, 'external');
});

test('GlassFix: offered for Microsoft Flight Simulator 2024 only, and not beside the user\'s own effects mod', () => {
  const msfs = String.raw`D:\Games\MSFS2024\FlightSimulator2024.exe`;
  assert.equal(planGame(game({ exePath: msfs }), RTX50).components.glassFix.state, 'available');
  assert.equal(planGame(game({ exePath: String.raw`D:\Games\Other\Game.exe` }), RTX50).components.glassFix.state, 'unavailable');
  assert.equal(planGame(game({ exePath: 'D:/Games/MSFS2024/flightsimulator2024.exe' }), RTX50).components.glassFix.state, 'available');
});

test('anti-cheat: names what was found and why, and blocks online anti-cheat', () => {
  const plan = planGame(game({ features: { ...FG_GAME, antiCheat: true, antiCheatFound: [{ id: 'eac', name: 'Easy Anti-Cheat', evidence: 'EasyAntiCheat folder' }] } }), RTX50);
  assert.equal(plan.status, 'blocked');
  assert.match(plan.headline, /Easy Anti-Cheat/);
  assert.deepEqual(plan.antiCheat.evidence, ['Easy Anti-Cheat: EasyAntiCheat folder']);
});

test('anti-cheat outside the game folder (VAC, Vanguard) comes from the known list', () => {
  const plan = planGame(game({ exePath: 'C:/Games/cs2.exe', antiCheatKnown: { id: 'vac', name: 'Valve Anti-Cheat (VAC)', game: 'Counter-Strike 2', offlineExe: null, offline: null } }), RTX50);
  assert.equal(plan.status, 'blocked');
  assert.match(plan.headline, /Valve Anti-Cheat/);
});

test('anti-cheat with a known offline EXE: asks first, installs for offline play once agreed', () => {
  const known = { id: 'eac', name: 'Easy Anti-Cheat', game: 'ELDEN RING', offlineExe: 'eldenring.exe', offline: 'Starting eldenring.exe directly plays offline.' };
  const features = { ...FG_GAME, antiCheat: true, antiCheatFound: [{ id: 'eac', name: 'Easy Anti-Cheat', evidence: 'start_protected_game.exe' }] };
  const elden = game({ exePath: 'D:/ELDEN RING/Game/eldenring.exe', features, antiCheatKnown: known });
  assert.equal(planGame(elden, RTX50).status, 'anti-cheat');
  const agreed = planGame(elden, RTX50, { offlineOnly: true });
  assert.equal(agreed.status, 'ready');
  assert.ok(agreed.notes.some((note) => /Offline only/.test(note)));
  // Without Steam's ID beside it, the EXE would ask Steam to start the protected launcher: the install writes it.
  assert.equal(planGame(game({ exePath: 'D:/ELDEN RING/Game/eldenring.exe', features, antiCheatKnown: { ...known, steamAppId: '1245620' } }), RTX50, { offlineOnly: true }).antiCheat.steamAppId, '1245620');
  assert.equal(agreed.antiCheat.steamAppId, undefined);
  // The protected launcher is never offered offline.
  assert.equal(planGame(game({ exePath: 'D:/ELDEN RING/Game/start_protected_game.exe', features, antiCheatKnown: known }), RTX50, { offlineOnly: true }).status, 'blocked');
});

test('anti-cheat launcher beside the game: offline only swaps it for a copy of the game, and only with Fusion Engine', () => {
  const known = { id: 'eac', name: 'Easy Anti-Cheat', game: 'ELDEN RING', offlineExe: 'eldenring.exe', launcher: 'start_protected_game.exe', steamAppId: '1245620', offline: 'Without start_protected_game.exe, ELDEN RING plays offline.' };
  const features = { ...FG_GAME, antiCheat: true, antiCheatFound: [{ id: 'eac', name: 'Easy Anti-Cheat', evidence: 'start_protected_game.exe' }] };
  const exePath = 'D:/ELDEN RING/Game/eldenring.exe';
  const plan = planGame(game({ exePath, features, antiCheatKnown: known }), RTX50, { offlineOnly: true });
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.antiCheat.swap, { launcher: 'start_protected_game.exe', exePath });
  assert.ok(plan.setAside.includes('start_protected_game.exe'));
  assert.equal(plan.antiCheat.steamAppId, undefined, 'Steam starts the copy itself');
  assert.ok(plan.notes.some((note) => /Repair/.test(note)));
  // Without Fusion Engine nothing would check the anti-cheat didn't start the game.
  const dx9 = planGame({ ...game({ exePath, features, antiCheatKnown: known }), api: { primary: 'dx9' }, bitness: 32 }, RTX50, { offlineOnly: true });
  assert.equal(dx9.status, 'blocked');
  // A name that isn't a plain file name is never used.
  assert.equal(planGame(game({ exePath, features, antiCheatKnown: { ...known, launcher: '../start.exe' } }), RTX50, { offlineOnly: true }).antiCheat.swap, undefined);
});

test('anti-cheat that the game never loads to start: offline only sets its files aside', () => {
  const known = { id: 'eac', name: 'Easy Anti-Cheat', game: 'Project CARS 2', offlineAside: ['EasyAntiCheat_x64.dll', 'EasyAntiCheat_x86.dll'], offline: 'It plays offline without them.' };
  const features = { ...FG_GAME, antiCheat: true, antiCheatFound: [{ id: 'eac', name: 'Easy Anti-Cheat', evidence: 'EasyAntiCheat_x64.dll' }] };
  const pc2 = game({ exePath: 'E:/Project CARS 2/pCARS2AVX.exe', api: { primary: 'dx11' }, features, antiCheatKnown: known });
  assert.equal(planGame(pc2, RTX50).status, 'anti-cheat', 'asks first');
  const plan = planGame(pc2, RTX50, { offlineOnly: true });
  assert.equal(plan.status, 'ready', plan.headline);
  assert.deepEqual(plan.antiCheat.swap, { aside: ['EasyAntiCheat_x64.dll', 'EasyAntiCheat_x86.dll'] });
  assert.ok(['EasyAntiCheat_x64.dll', 'EasyAntiCheat_x86.dll'].every((file) => plan.setAside.includes(file)));
  // Another anti-cheat found as well: no.
  const both = { ...features, antiCheatFound: [...features.antiCheatFound, { id: 'battleye', name: 'BattlEye', evidence: 'BEClient_x64.dll' }] };
  assert.equal(planGame(game({ ...pc2, features: both, antiCheatKnown: known }), RTX50, { offlineOnly: true }).status, 'blocked');
});

test('AtmosphereMod: Microsoft Flight Simulator 2024 on DirectX 12 only', () => {
  const msfs = 'E:/Xbox games/Microsoft Flight Simulator 2024/Content/FlightSimulator2024.exe';
  assert.equal(planGame(game({ exePath: msfs }), RTX50).components.atmosphere.state, 'available');
  assert.equal(planGame(game({ exePath: msfs, api: { primary: 'dx11' } }), RTX50).components.atmosphere.state, 'unavailable');
  assert.equal(planGame(game({ exePath: 'D:/Other/Game.exe' }), RTX50).components.atmosphere.state, 'unavailable');
});

test('a Vulkan game without an upscaler: neural rendering through DirectX 12, ticked by itself only in known games', () => {
  const vulkan = (extra, system = RTX50) => planGame({ ...game(), api: { primary: 'vulkan' }, features: {}, ...extra }, system);
  const plan = vulkan({});
  assert.equal(plan.status, 'ready');
  assert.equal(plan.vulkanPresent, true);
  assert.equal(plan.components.neural.state, 'available');
  assert.equal(plan.components.neuralFeed.detail, 'opt-in');
  assert.equal(vulkan({ knownGameId: 'xplane12' }).components.neuralFeed.detail, null);
  // NVIDIA's DLSS files go with it, without frame generation or Streamline.
  assert.equal(plan.components.nvidia.detail, 'without-frame-generation');
  // Every RTX series gets it; other cards don't.
  for (const bestRtxSeries of [20, 30, 40]) assert.equal(vulkan({}, { hasNvidiaRtx: true, bestRtxSeries }).components.neuralFeed.state, 'available');
  assert.equal(vulkan({}, AMD).components.neural.state, 'unavailable');
  assert.equal(vulkan({}, AMD).vulkanPresent, undefined);
  assert.ok(plan.notes.some((note) => /Vulkan game/.test(note)));
  // With DLSS of its own, a Vulkan game still gets it.
  assert.equal(planGame({ ...game(), api: { primary: 'vulkan' } }, RTX50).components.neural.state, 'available');
});

test('a settings file left over from another upscaler mod does not block an install or update', () => {
  const ini = { file: 'OptiScaler.ini', owner: 'upscaler-mod' };
  const left = planGame(game({ loaders: { slots: [], companions: [ini] } }), RTX50);
  assert.equal(left.status, 'ready');
  assert.ok(left.notes.some((note) => /left over/.test(note)));
  const installed = planGame(game({ installed: { loader: 'dxgi.dll' }, loaders: { slots: [{ file: 'dxgi.dll', owner: 'optishade' }], companions: [ini] } }), RTX50);
  assert.equal(installed.status, 'installed');
  // With a DLL that could be that mod, it still blocks.
  assert.equal(planGame(game({ loaders: { slots: [{ file: 'winmm.dll', owner: 'unknown' }], companions: [ini] } }), RTX50).status, 'conflict');
  assert.equal(planGame(game({ loaders: { slots: [], companions: [{ file: 'OptiScaler.dll', owner: 'upscaler-mod' }] } }), RTX50).status, 'conflict');
});

test('a Vulkan game gets the loader its own EXE loads at start', () => {
  const vulkan = (imported, extra = {}) => planGame({ ...game(), api: { primary: 'vulkan' }, features: {}, loaders: { slots: [], companions: [], imported }, ...extra }, RTX50);
  assert.equal(vulkan([]).loader.file, 'winmm.dll');
  assert.equal(vulkan(['winmm.dll', 'dxgi.dll']).loader.file, 'winmm.dll');
  assert.equal(vulkan(['dxgi.dll', 'dbghelp.dll', 'd3d11.dll']).loader.file, 'dxgi.dll');
  assert.equal(vulkan(['d3d11.dll']).loader.file, 'winmm.dll');
});

test('an installed loader the game never loads moves to one it does, and OptiShade without a receipt is adopted', () => {
  const vulkan = (extra) => planGame({ ...game(), api: { primary: 'vulkan' }, features: {}, ...extra }, RTX50);
  const slots = [{ file: 'winmm.dll', owner: 'optishade' }];
  const moved = vulkan({ installed: { loader: 'winmm.dll' }, loaders: { slots, companions: [], imported: ['dxgi.dll'] } });
  assert.equal(moved.status, 'installed');
  assert.equal(moved.loader.file, 'dxgi.dll');
  assert.ok(moved.notes.some((note) => /doesn't load winmm.dll/.test(note)));
  assert.equal(vulkan({ installed: { loader: 'winmm.dll' }, loaders: { slots, companions: [], imported: ['winmm.dll'] } }).loader.file, 'winmm.dll');
  const leftover = planGame(game({ loaders: { slots: [{ file: 'dxgi.dll', owner: 'optishade' }], companions: [] } }), RTX50);
  assert.deepEqual(leftover.loader, { file: 'dxgi.dll', automatic: true, adopt: true });
});

test('OptiMFG in a DirectX 11 game needs its upscaler, as an experiment', () => {
  const plan = (features) => planGame({ ...game(), api: { primary: 'dx11' }, features }, RTX50).components.optimfg;
  assert.equal(plan({ dlss: true, fsr: false, xess: false, dlssFrameGeneration: false }).detail, 'route:xemfg-dx11');
  assert.match(plan({ dlss: true }).reason, /experimental/);
  assert.equal(plan({ dlss: false, fsr: false, xess: false }).state, 'unavailable');
  // A game with DLSS Frame Generation of its own (it runs it in DirectX 12): told to switch, never the experimental route.
  const msfs2020 = plan({ dlss: true, dlssFrameGeneration: true });
  assert.equal(msfs2020.state, 'unavailable');
  assert.match(msfs2020.reason, /DirectX 12/);
  assert.equal(planGame({ ...game(), api: { primary: 'dx11' }, features: { dlss: true, dlssFrameGeneration: true } }, RTX30).components.optimfg.detail, 'route:xemfg-dx11', 'RTX 30 can\'t run DLSS FG: XeSS stays');
});

test('OptiMFG in a Vulkan game without an upscaler, as an experiment', () => {
  const plan = (extra) => planGame({ ...game(), api: { primary: 'vulkan' }, features: {}, ...extra }, RTX50);
  // With DLSS frame generation of its own: the unlocker's experimental Vulkan path, not the XeSS one.
  assert.equal(plan({ features: FG_GAME }).components.optimfg.detail, 'route:dlss-mfg-vulkan');
  const xplane = plan({});
  assert.equal(xplane.components.optimfg.state, 'available');
  assert.equal(xplane.components.optimfg.detail, 'route:xemfg-vulkan');
  assert.match(xplane.components.optimfg.reason, /experimental/);
  assert.match(xplane.components.optimfg.reason, /Smooth Motion off/);
  assert.ok(xplane.notes.some((note) => /experimental there/.test(note)));
});

test('neural rendering feed: RTX games without an upscaler of their own, and standing by in DirectX 11/12 games with one', () => {
  const noUpscaler = game({ features: { dlss: false, fsr: false, xess: false, dlssFrameGeneration: false } });
  assert.equal(planGame(noUpscaler, RTX50).components.neuralFeed.state, 'available');
  // A game with DLSS uses its real inputs; the feed stands by for when it is set to TAA.
  assert.equal(planGame(game(), RTX50).components.neuralFeed.state, 'available');
  assert.equal(planGame(game(), RTX50).components.neuralFeed.detail, 'stands-by');
  assert.notEqual(planGame(noUpscaler, RTX50).components.neuralFeed.detail, 'stands-by');
  assert.equal(planGame(noUpscaler, { ...AMD, vendors: ['amd'] }).components.neuralFeed.state, 'unavailable', 'no RTX card');
});

test('FS24 Native Tonemapper: found beside the MSFS 2024 EXE, named for the effects runtime, never shipped', () => {
  const msfs = 'E:/SteamLibrary/steamapps/common/MSFS2024/FlightSimulator2024.exe';
  const tone = { file: 'FS24NativeTonemapper.addon64', owner: 'tone-mapper', version: '1.1.3' };
  const plain = planGame(game({ exePath: msfs }), RTX50);
  assert.deepEqual(plain.gameFolderAddons, ['FS24NativeTonemapper.addon64', 'AtmosphereMod.addon64'], 'named in every MSFS 2024 install, so one installed later runs');
  assert.equal(plain.toneMapper, undefined);
  const found = planGame(game({ exePath: msfs, loaders: { slots: [], companions: [tone] } }), RTX50);
  assert.deepEqual(found.toneMapper, { file: 'FS24NativeTonemapper.addon64', version: '1.1.3' });
  assert.ok(found.notes.some((note) => /FS24 Native Tonemapper 1\.1\.3 is installed.*also with Image Effects off/.test(note)));
  assert.equal(found.status, 'ready', 'not a conflict');
  const camera = planGame(game({ exePath: msfs, loaders: { slots: [], companions: [tone, { file: 'msfs2024-camera-fx-off.addon64', owner: 'camera-mod' }] } }), RTX50);
  assert.ok(camera.notes.some((note) => /msfs2024-camera-fx-off\.addon64 is installed too/.test(note)));
  const own = planGame(game({ exePath: msfs, installed: { ownAddons: ['FS24NativeTonemapper.addon64'] } }), RTX50);
  assert.ok(own.notes.some((note) => /one of your own add-ons/.test(note)));
  const other = planGame(game({ exePath: 'D:/Other/Game.exe', loaders: { slots: [], companions: [tone] } }), RTX50);
  assert.equal(other.toneMapper, undefined);
  assert.equal(other.gameFolderAddons, undefined);
});

test("anti-cheat with its maker's own launch option (GTA V's -nobattleye): offline only once agreed, Play passes the option", () => {
  const { knownAntiCheat } = require('../../pe-inspect/src/game-features.cjs');
  const legacy = knownAntiCheat({ store: 'steam', storeId: '271590', exePath: 'D:/GTAV/GTA5.exe' });
  assert.equal(legacy.offlineArg, '-nobattleye');
  const features = { ...FG_GAME, antiCheat: true, antiCheatFound: [{ id: 'battleye', name: 'BattlEye', evidence: 'BattlEye folder' }] };
  const gta = game({ exePath: 'D:/GTAV/GTA5.exe', features, antiCheatKnown: legacy });
  const asked = planGame(gta, RTX50);
  assert.equal(asked.status, 'anti-cheat', 'asks first');
  assert.match(asked.headline, /BattlEye.*-nobattleye.*offline play only.*Play button.*-nobattleye.*launch options/);
  const agreed = planGame(gta, RTX50, { offlineOnly: true });
  assert.equal(agreed.status, 'ready');
  assert.deepEqual(agreed.launchArgs, ['-nobattleye']);
  assert.ok(agreed.notes.some((note) => /Offline only: .*-nobattleye/.test(note)));
  // Another anti-cheat found too: the option turns only one off, so it stays blocked.
  const both = game({ exePath: 'D:/GTAV/GTA5.exe', features: { ...features, antiCheatFound: [...features.antiCheatFound, { id: 'eac', name: 'Easy Anti-Cheat', evidence: 'x' }] }, antiCheatKnown: legacy });
  assert.equal(planGame(both, RTX50, { offlineOnly: true }).status, 'blocked');
  // GTA V Enhanced: no launch option confirmed, so it stays blocked.
  const enhanced = knownAntiCheat({ store: 'steam', storeId: '3240220', exePath: 'D:/GTAV/GTA5_Enhanced.exe' });
  assert.equal(enhanced.offlineArg, null);
  assert.equal(planGame(game({ exePath: 'D:/GTAV/GTA5_Enhanced.exe', features, antiCheatKnown: enhanced }), RTX50, { offlineOnly: true }).status, 'blocked');
});

test('a colour grading mod in dxgi.dll (FS Studio Ozone): OptiShade loads beside it by itself, and it can still be set aside', () => {
  const slots = [{ file: 'dxgi.dll', owner: 'grading-mod' }];
  const plan = planGame(game({ loaders: { slots, companions: [] } }), RTX50);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.loadBeside, true);
  assert.equal(plan.loader.file, 'winmm.dll');
  assert.deepEqual(plan.setAsideOffer, ['dxgi.dll']);
  assert.ok(plan.notes.some((note) => /colour grading mod \(dxgi\.dll\) stays where it is/.test(note)));
  const aside = planGame(game({ loaders: { slots, companions: [] } }), RTX50, { setAside: true });
  assert.equal(aside.status, 'ready');
  assert.deepEqual(aside.setAside, ['dxgi.dll']);
  assert.equal(aside.loader.file, 'dxgi.dll');
});

test('Microsoft Flight Simulator 2024 added by hand from another file in its folder still gets its add-ons', () => {
  const helper = game({ exePath: String.raw`C:\XboxGames\Microsoft Flight Simulator 2024\Content\gamelaunchhelper.exe` });
  assert.equal(planGame(helper, RTX50).components.glassFix.state, 'unavailable', 'not without the scan saying so');
  const seen = { ...helper, features: { ...(helper.features || {}), msfs2024: true } };
  assert.equal(planGame(seen, RTX50).components.glassFix.state, 'available');
});
