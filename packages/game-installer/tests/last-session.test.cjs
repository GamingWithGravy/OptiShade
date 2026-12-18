'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readLastSession, startNotice } = require('../src/last-session.cjs');

function game(log) {
  const exeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-last-'));
  fs.mkdirSync(path.join(exeDir, 'OptiShade'));
  if (log !== null) fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Fusion.log'), log);
  return exeDir;
}

test('last session: a start with no picture, Smooth Motion and lost cards are read from Fusion Engine\'s log', async () => {
  const exeDir = game([
    '[10:00:01.0] [W] NVIDIA Smooth Motion is on for this game (NvPresent64.dll loaded): Fusion Engine stands aside',
    '[10:00:40.0] [W] No frame shown for 15 seconds with the game in front: every thread\'s stack is in OptiShade\\Fusion-stall.dmp',
    '[10:01:00.0] [W] Neural rendering is off from now on: the GPU was lost (887A0006) while it ran. Turn it on again in the OptiShade menu',
  ].join('\r\n'));
  const last = await readLastSession(exeDir);
  assert.deepEqual(last.problems.sort(), ['nrGpuLost', 'smoothMotion', 'stalled']);
  assert.equal(last.stalledSeconds, 15);
  const notice = startNotice({ name: 'Sim', last });
  assert.deepEqual(notice.lines.map((line) => line.id), ['stalled-smooth-motion', 'nr-gpu-lost']);
  assert.equal(notice.lines[0].fix, 'nvidia');
});

test('last session: nothing to say after a good start, without a log, or once the user went past it', async () => {
  assert.equal(await readLastSession(game(null)), null);
  const good = await readLastSession(game('[10:00:01.0] [W] Neural rendering started: 2580x1080'));
  assert.deepEqual(good.problems, []);
  assert.equal(startNotice({ name: 'Sim', last: good }), null);
  const stalled = await readLastSession(game('[10:00:40.0] [W] No frame shown for 20 seconds with the game in front: x'));
  assert.equal(startNotice({ name: 'Sim', last: stalled }).lines[0].fix, 'without');
  assert.equal(startNotice({ name: 'Sim', last: stalled, seen: new Date(Date.parse(stalled.at) + 1000).toISOString() }), null, 'already seen');
  assert.equal(startNotice({ name: 'Sim', last: stalled, installedAt: new Date(Date.parse(stalled.at) + 1000).toISOString() }), null, 'a log from before this install');
});

test('last session: a wait the game came back from (a long load) is not a black start; one at the end is', async () => {
  const back = await readLastSession(game([
    '[10:00:40.0] [W] OptiShadeStall::Write No frame shown for 15 seconds with the game in front: x',
    '[10:00:45.0] [W] Neural rendering started: 2580x1080',
    '[10:05:00.0] [W] Neural rendering in the last 5 seconds: 2580x1080 changed 300 of 300',
  ].join('\r\n')));
  assert.deepEqual(back.problems, []);
  assert.equal(back.stalledSeconds, null);
  const midnight = await readLastSession(game(['[23:59:50.0] [W] No frame shown for 15 seconds with the game in front: x', '[00:01:30.0] [W] still going'].join('\n')));
  assert.deepEqual(midnight.problems, [], 'past midnight');
  const black = await readLastSession(game(['[13:31:57.0] [W] The game shows 2 frame(s) for each it makes', '[13:32:14.1] [W] OptiShadeStall::Write No frame shown for 15 seconds with the game in front: x'].join('\r\n')));
  assert.deepEqual(black.problems, ['stalled']);
});

test('last session: Smooth Motion on its own is said once for a game, not before every start', async () => {
  const last = await readLastSession(game('[10:00:01.0] [W] NVIDIA Smooth Motion is on for this game (NvPresent64.dll loaded): stands aside'));
  assert.equal(startNotice({ name: 'Sim', last }).lines[0].id, 'smooth-motion');
  assert.equal(startNotice({ name: 'Sim', last, smoothSeen: true }), null);
});

test('last session: GPU scheduling off is said once for a game with frame generation', () => {
  assert.equal(startNotice({ name: 'Sim', last: null, hags: 'off', usesFrameGeneration: true }).lines[0].id, 'hags-off');
  assert.equal(startNotice({ name: 'Sim', last: null, hags: 'off', usesFrameGeneration: true, hagsSeen: true }), null);
  assert.equal(startNotice({ name: 'Sim', last: null, hags: 'off', usesFrameGeneration: false }), null);
  assert.equal(startNotice({ name: 'Sim', last: null, hags: 'on', usesFrameGeneration: true }), null);
});

test('last session: a game that ran in another DirectX than OptiShade was set up for is told so, with that one to set up', async () => {
  const last = await readLastSession(game([
    '[21:43:30.0] [W] OptiShade Fusion Engine loaded',
    '[21:43:36.0] [W] LogPictureSettings The game draws with DirectX 12',
  ].join('\r\n')));
  assert.equal(last.drewWith, 'dx12');
  const notice = startNotice({ name: 'Sim', last, installedApi: 'DirectX 11' });
  assert.equal(notice.lines[0].id, 'api-changed');
  assert.equal(notice.lines[0].fix, 'api');
  assert.equal(notice.lines[0].api, 'dx12');
  assert.match(notice.lines[0].text, /ran in DirectX 12 last time, but OptiShade is set up for DirectX 11/);
  assert.equal(startNotice({ name: 'Sim', last, installedApi: 'DirectX 12' }), null, 'the same one: nothing to say');
  assert.equal(startNotice({ name: 'Sim', last, installedApi: null }), null, 'no record of what it was set up for');
  assert.equal(startNotice({ name: 'Sim', last, installedApi: 'DirectX 11', installedAt: new Date(Date.parse(last.at) + 1000).toISOString() }), null, 'set up again since');
  const switched = await readLastSession(game(['[10:00:00.0] [W] LogPictureSettings The game draws with DirectX 11', '[10:05:00.0] [W] LogPictureSettings The game draws with DirectX 12'].join('\n')));
  assert.equal(switched.drewWith, 'dx12', 'the last one counts');
  const older = await readLastSession(game('[10:00:00.0] [W] OptiShade Fusion Engine loaded'));
  assert.equal(older.drewWith, null, "an older Fusion Engine doesn't say");
});
