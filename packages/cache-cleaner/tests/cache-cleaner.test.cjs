'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { findItems, clearItems, inside } = require('../src/index.cjs');

function profile() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-clean-'));
  const env = { LOCALAPPDATA: path.join(root, 'AppData', 'Local'), APPDATA: path.join(root, 'AppData', 'Roaming') };
  const write = (rel, bytes = 10) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(bytes, 1));
    return file;
  };
  return { root, env, write };
}

test('shader caches and MSFS 2024 caches are found with their sizes; nothing is changed by looking', async () => {
  const { root, env, write } = profile();
  try {
    write('AppData/Local/D3DSCache/a/b.bin', 100);
    write('AppData/Local/NVIDIA/DXCache/x.toc', 50);
    write('AppData/Roaming/NVIDIA/ComputeCache/c.bin', 25);
    const store = 'AppData/Local/Packages/Microsoft.Limitless_8wekyb3d8bbwe';
    write(`${store}/LocalCache/ROLLINGCACHE.CCC`, 1000);
    write(`${store}/LocalCache/SceneryIndexes/i.idx`, 30);
    write(`${store}/LocalState/WASM/MSFS2024/addon/x.dll`, 40);
    write(`${store}/LocalState/WASM/MSFS2024/addon/work/settings.json`, 5);
    write(`${store}/LocalCache/Microsoft Flight Simulator 2024-1.nv-gpudmp`, 70);
    write(`${store}/LocalCache/UserCfg.opt`, 0);
    const items = await findItems({ env });
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    assert.equal(byId['shaders-windows'].bytes, 100);
    assert.equal(byId['shaders-nvidia'].bytes, 75);
    assert.equal(byId['msfs2024-store-rolling'].bytes, 1000);
    assert.equal(byId['msfs2024-store-scenery'].bytes, 30);
    assert.equal(byId['msfs2024-store-wasm'].bytes, 40, 'the work folder is not counted');
    assert.equal(byId['msfs2024-store-crashes'].bytes, 70);
    assert.ok(!byId['msfs2020-store-rolling'], 'a sim that is not on this PC is not listed');
    assert.ok(fs.existsSync(path.join(root, store, 'LocalCache', 'ROLLINGCACHE.CCC')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('clearing removes the contents and keeps the folders, the WASM work folders, and what a link points to', async () => {
  const { root, env, write } = profile();
  try {
    write('AppData/Local/NVIDIA/DXCache/x.toc', 50);
    write('AppData/Local/NVIDIA/DXCache/sub/y.bin', 50);
    const store = 'AppData/Local/Packages/Microsoft.Limitless_8wekyb3d8bbwe';
    write(`${store}/LocalState/WASM/MSFS2024/addon/x.dll`, 40);
    const kept = write(`${store}/LocalState/WASM/MSFS2024/addon/work/settings.json`, 5);
    // A junction inside a cache folder pointing elsewhere: what it points to is left alone.
    const outside = write('Elsewhere/precious.txt', 9);
    fs.symlinkSync(path.join(root, 'Elsewhere'), path.join(env.LOCALAPPDATA, 'NVIDIA', 'DXCache', 'link'), 'junction');
    const log = [];
    const result = await clearItems({ ids: ['shaders-nvidia', 'msfs2024-store-wasm', 'not-a-thing'], env, isRunning: async () => false, log: (line) => log.push(line) });
    assert.deepEqual(result.cleared.map((item) => item.id).sort(), ['msfs2024-store-wasm', 'shaders-nvidia']);
    assert.equal(result.bytes, 140);
    assert.ok(fs.existsSync(path.join(env.LOCALAPPDATA, 'NVIDIA', 'DXCache')), 'the cache folder itself stays');
    assert.ok(!fs.existsSync(path.join(env.LOCALAPPDATA, 'NVIDIA', 'DXCache', 'x.toc')));
    assert.ok(!fs.existsSync(path.join(env.LOCALAPPDATA, 'NVIDIA', 'DXCache', 'sub')), 'empty folders inside are removed');
    assert.ok(fs.existsSync(kept), 'an add-on\'s work folder (its settings) is kept');
    assert.ok(!fs.existsSync(path.join(root, store, 'LocalState', 'WASM', 'MSFS2024', 'addon', 'x.dll')));
    assert.ok(fs.existsSync(outside), 'a link is never followed');
    assert.equal(log.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('MSFS items are refused while the sim is running; shader caches are not', async () => {
  const { root, env, write } = profile();
  try {
    write('AppData/Local/D3DSCache/a.bin', 10);
    write('AppData/Local/Packages/Microsoft.Limitless_8wekyb3d8bbwe/LocalCache/ROLLINGCACHE.CCC', 100);
    const result = await clearItems({ ids: ['shaders-windows', 'msfs2024-store-rolling'], env, isRunning: async (exe) => exe === 'FlightSimulator2024.exe' });
    assert.deepEqual(result.blocked.map((item) => item.id), ['msfs2024-store-rolling']);
    assert.deepEqual(result.cleared.map((item) => item.id), ['shaders-windows']);
    assert.ok(fs.existsSync(path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'ROLLINGCACHE.CCC')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a rolling cache moved to another drive is found at its top level; Steam shader caches by library', async () => {
  const { root, env, write } = profile();
  try {
    write('Drive/MSFS Cache/ROLLINGCACHE.CCC', 500);
    write('Steam/steamapps/shadercache/2537590/fozpipelinesv6/x.foz', 60);
    const items = await findItems({ env, drives: [path.join(root, 'Drive')], steamLibraries: [path.join(root, 'Steam')] });
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    assert.equal(byId['msfs-rolling-moved'].bytes, 500);
    assert.equal(byId['shaders-steam'].bytes, 60);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('settings are never removed: settings files and work folders stay wherever they are', async () => {
  const { root, env, write } = profile();
  try {
    const store = 'AppData/Local/Packages/Microsoft.Limitless_8wekyb3d8bbwe';
    const keep = [
      write(`${store}/LocalCache/SceneryIndexes/Content.xml`, 3),
      write(`${store}/LocalCache/SceneryIndexes/controls.cfg`, 3),
      write(`${store}/LocalState/cache/layout.ini`, 3),
      write(`${store}/LocalState/cache/profile.json`, 3),
      write(`${store}/LocalState/cache/work/anything.bin`, 3),
      write(`${store}/LocalState/WASM/MSFS2024/fnx-aircraft-320/work/Fenix/settings.dat`, 3),
      write(`${store}/LocalCache/UserCfg.opt`, 3),
      write(`${store}/LocalCache/FlightSimulator2024.CFG`, 3),
    ];
    const gone = [
      write(`${store}/LocalCache/SceneryIndexes/a.idx`, 3),
      write(`${store}/LocalState/cache/0000/x.psocache`, 3),
      write(`${store}/LocalState/WASM/MSFS2024/fnx-aircraft-320/fnx.dll`, 3),
      write(`${store}/LocalCache/MSFS-1.nv-gpudmp`, 3),
      write(`${store}/LocalCache/MSFS-1.nv-gpudmp.json`, 3),
    ];
    const all = (await findItems({ env })).filter((item) => item.group === 'msfs2024-store').map((item) => item.id);
    await clearItems({ ids: all, env, isRunning: async () => false });
    for (const file of keep) assert.ok(fs.existsSync(file), `kept: ${path.basename(file)}`);
    for (const file of gone) assert.ok(!fs.existsSync(file), `cleared: ${path.basename(file)}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('inside() only accepts a path in its folder', () => {
  assert.ok(inside('C:\\a\\b', 'C:\\a\\b\\c'));
  assert.ok(inside('C:\\a\\b', 'c:\\A\\B'));
  assert.ok(!inside('C:\\a\\b', 'C:\\a\\bc'));
  assert.ok(!inside('C:\\a\\b', 'C:\\a'));
});
