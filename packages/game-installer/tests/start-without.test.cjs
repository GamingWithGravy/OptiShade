'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStartWithout } = require('../src/start-without.cjs');

function setUp() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-without-'));
  const exeDir = path.join(base, 'Game');
  fs.mkdirSync(exeDir);
  fs.writeFileSync(path.join(exeDir, 'Game.exe'), 'game');
  fs.writeFileSync(path.join(exeDir, 'dxgi.dll'), 'OptiShade loader');
  let running = false;
  const pauser = createStartWithout({ stateFile: path.join(base, 'paused.json'), isRunning: async () => running });
  return { base, exeDir, exePath: path.join(exeDir, 'Game.exe'), pauser, setRunning: (value) => { running = value; } };
}

test('a start without OptiShade sets its loader aside, and it comes back once the game has closed', async () => {
  const fx = setUp();
  await fx.pauser.pause({ name: 'Game', exePath: fx.exePath, exeDir: fx.exeDir, loader: 'dxgi.dll' });
  assert.ok(!fs.existsSync(path.join(fx.exeDir, 'dxgi.dll')));
  assert.equal((await fx.pauser.read()).length, 1);
  fx.setRunning(true);
  assert.equal((await fx.pauser.restore()).waiting.length, 1, 'never while the game runs');
  assert.ok(!fs.existsSync(path.join(fx.exeDir, 'dxgi.dll')));
  fx.setRunning(false);
  assert.equal((await fx.pauser.restore()).back.length, 1);
  assert.equal(fs.readFileSync(path.join(fx.exeDir, 'dxgi.dll'), 'utf8'), 'OptiShade loader');
  assert.deepEqual(await fx.pauser.read(), []);
});

test('never while the game is running, never without OptiShade in it; a reinstall meanwhile wins', async () => {
  const fx = setUp();
  fx.setRunning(true);
  await assert.rejects(fx.pauser.pause({ name: 'Game', exePath: fx.exePath, exeDir: fx.exeDir, loader: 'dxgi.dll' }), /still running/);
  fx.setRunning(false);
  await assert.rejects(fx.pauser.pause({ name: 'Game', exePath: fx.exePath, exeDir: fx.exeDir, loader: null }), /isn't installed/);
  await assert.rejects(fx.pauser.pause({ name: 'Game', exePath: fx.exePath, exeDir: fx.exeDir, loader: '..\\x.dll' }), /isn't installed/);
  await fx.pauser.pause({ name: 'Game', exePath: fx.exePath, exeDir: fx.exeDir, loader: 'dxgi.dll' });
  fs.writeFileSync(path.join(fx.exeDir, 'dxgi.dll'), 'newer OptiShade loader');
  await fx.pauser.restore();
  assert.equal(fs.readFileSync(path.join(fx.exeDir, 'dxgi.dll'), 'utf8'), 'newer OptiShade loader');
  assert.ok(!fs.existsSync(path.join(fx.exeDir, 'dxgi.dll.optishade-paused')));
});
