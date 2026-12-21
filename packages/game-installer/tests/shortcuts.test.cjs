'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readShortcuts, writeShortcuts, checkShortcuts, readNeuralAtStart, writeNeuralAtStart, readBenchmarkAtStart, writeBenchmarkAtStart } = require('../src/shortcuts.cjs');

function game({ prefs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-keys-'));
  fs.mkdirSync(path.join(dir, 'OptiShade'));
  fs.writeFileSync(path.join(dir, 'OptiShade', 'OptiShade.ini'), '[Menu]\nKey=45,0,0,0\n');
  if (prefs !== undefined) fs.writeFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(prefs, 'utf16le')]));
  return dir;
}

const key = (vk, ctrl = false, shift = false, alt = false) => ({ vk, ctrl, shift, alt });

test('shortcuts: defaults when the user has chosen nothing', async () => {
  const { keys, installed } = await readShortcuts(game());
  assert.deepEqual(installed, key(45));
  assert.deepEqual(keys.menu, key(45));
  assert.deepEqual(keys.recovery, key(0x4f, true, true));
  assert.equal(keys.snapshot, null);
});

test('shortcuts: saved into [Keys] in UTF-16, other lines kept, the install key not repeated', async () => {
  const dir = game({ prefs: '; mine\r\n[Appearance]\r\nAccent=2\r\n[Keys]\r\nSnapshot=0,0,0,0\r\nOther=1\r\n[LookSwap]\r\nLook1=C:\\a.ini\r\n' });
  await writeShortcuts(dir, { menu: key(45), recovery: key(0x4f, true, true), snapshot: key(0x7b), lookSwap: key(0x77, true) });
  const bytes = fs.readFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini'));
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
  const text = bytes.toString('utf16le');
  assert.match(text, /Accent=2/);
  assert.match(text, /Other=1/);
  assert.match(text, /Look1=C:\\a\.ini/);
  assert.match(text, /Snapshot=123,0,0,0/);
  assert.match(text, /LookSwap=119,1,0,0/);
  assert.doesNotMatch(text, /^Menu=/m, 'the install key stays in OptiShade.ini only');
  const back = await readShortcuts(dir);
  assert.deepEqual(back.keys.snapshot, key(0x7b));
  await writeShortcuts(dir, { ...back.keys, menu: key(0x24, true) });
  assert.deepEqual((await readShortcuts(dir)).keys.menu, key(0x24, true));
});

test('shortcuts: clashes and unusable keys are refused', async () => {
  assert.deepEqual(checkShortcuts({ menu: key(45), recovery: key(45), snapshot: null, lookSwap: null }), ['Menu and Recovery use the same key.']);
  assert.match(checkShortcuts({ menu: key(0x10), recovery: null, snapshot: null, lookSwap: null }).join(), /can't be used/);
  await assert.rejects(writeShortcuts(game(), { menu: key(45), recovery: null, snapshot: key(45), lookSwap: null }), /same key/);
});

test('start with neural rendering on: no choice yet, then [Neural] StartOn in UTF-16 with the rest kept', async () => {
  const dir = game({ prefs: '[Appearance]\r\nAccent=2\r\n[Keys]\r\nNeural=78,0,0,0\r\n' });
  assert.equal(await readNeuralAtStart(dir), null);
  await writeNeuralAtStart(dir, true);
  assert.equal(await readNeuralAtStart(dir), true);
  const bytes = fs.readFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini'));
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
  const text = bytes.subarray(2).toString('utf16le');
  assert.match(text, /\[Neural\]\r\nStartOn=1/);
  assert.match(text, /Accent=2/);
  assert.match(text, /Neural=78,0,0,0/);
  await writeNeuralAtStart(dir, false);
  assert.equal(await readNeuralAtStart(dir), false);
  assert.equal((fs.readFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini')).subarray(2).toString('utf16le').match(/StartOn=/g) || []).length, 1);
});

test('start with neural rendering on: a game without OptiShade is refused, a new prefs file is made', async () => {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-keys-'));
  await assert.rejects(writeNeuralAtStart(bare, true));
  const dir = game();
  await writeNeuralAtStart(dir, true);
  assert.equal(await readNeuralAtStart(dir), true);
});

test('benchmark at the next start: asked for with a goal, kept apart from the rest, taken back', async () => {
  const dir = game({ prefs: '[Neural]\r\nStartOn=1\r\n' });
  assert.equal(await readBenchmarkAtStart(dir), null);
  await writeBenchmarkAtStart(dir, 2);
  assert.equal(await readBenchmarkAtStart(dir), 2);
  await writeBenchmarkAtStart(dir, 9);
  assert.equal(await readBenchmarkAtStart(dir), 2, 'goals beyond the three are held to the last one');
  const text = fs.readFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini')).subarray(2).toString('utf16le');
  assert.match(text, /\[Benchmark\][\r\n]+RunAtStart=2/);
  assert.match(text, /StartOn=1/);
  await writeBenchmarkAtStart(dir, null);
  assert.equal(await readBenchmarkAtStart(dir), null);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'OptiShade', 'OptiShadePrefs.ini')).subarray(2).toString('utf16le'), /RunAtStart/);
});

test('shortcuts: a joystick button set in game is read, kept when saving and never refused', async () => {
  const dir = game({ prefs: '[Keys]\r\nSnapshot=65541,0,0,0\r\nNeural=65568,0,0,0\r\n' });
  const { keys } = await readShortcuts(dir);
  assert.deepEqual(keys.snapshot, key(65541));
  assert.deepEqual(keys.neural, key(65568));
  assert.deepEqual(checkShortcuts(keys), []);
  await writeShortcuts(dir, keys);
  const again = await readShortcuts(dir);
  assert.deepEqual(again.keys.snapshot, key(65541));
  assert.deepEqual(again.keys.neural, key(65568));
});
