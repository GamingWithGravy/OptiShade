'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { addOwnDlssFiles, readOwnDlssFiles, removeOwnDlssFile } = require('../src/own-dlss-files.cjs');
const { buildFileSet } = require('../src/file-set.cjs');

const cleanup = path.join(__dirname, '..', '..', '..', 'delete when work is complete');
const pinned = path.join(cleanup, 'component-downloads', 'nvidia-pin', 'dlss');
const runtimes = path.join(cleanup, 'runtime-builds');
const skip = !fs.existsSync(path.join(pinned, 'nvngx_dlssd.dll')) && 'NVIDIA files not downloaded on this PC';

function dir() {
  fs.mkdirSync(path.join(cleanup, 'test-results', 'own-dlss'), { recursive: true });
  return fs.mkdtempSync(path.join(cleanup, 'test-results', 'own-dlss', 'run-'));
}

test('NVIDIA\'s DLSS files are recognised from the file itself, even renamed', { skip }, async () => {
  const work = dir();
  const renamed = path.join(work, 'dlss_rr_backup.dll');
  fs.copyFileSync(path.join(pinned, 'nvngx_dlssd.dll'), renamed);
  const result = await addOwnDlssFiles(work, [path.join(pinned, 'nvngx_dlss.dll'), renamed, path.join(pinned, 'nvngx_dlssg.dll')]);
  assert.deepEqual(result.added.map((item) => item.name).sort(), ['nvngx_dlss.dll', 'nvngx_dlssd.dll', 'nvngx_dlssg.dll']);
  assert.equal(result.added.find((item) => item.name === 'nvngx_dlssd.dll').label, 'Ray reconstruction');
  assert.equal(result.added[0].version, '310.9.16');
  const own = await readOwnDlssFiles(work);
  assert.equal(Object.keys(own).length, 3);
  await removeOwnDlssFile(work, 'nvngx_dlssg.dll');
  assert.deepEqual(Object.keys(await readOwnDlssFiles(work)).sort(), ['nvngx_dlss.dll', 'nvngx_dlssd.dll']);
});

test('a DLL that isn\'t NVIDIA\'s is refused with a reason', async () => {
  const work = dir();
  const other = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'version.dll');
  const result = await addOwnDlssFiles(work, [other]);
  assert.equal(result.added.length, 0);
  assert.match(result.refused[0].reason, /isn't from NVIDIA/);
});

test('an install uses your own DLSS file in place of NVIDIA\'s pinned one', { skip: (skip || !fs.existsSync(path.join(runtimes, 'upscaling-runtime'))) && 'not built on this PC' }, () => {
  const plan = { status: 'ready', mode: 'full', bitness: 64, loader: { file: 'dxgi.dll' }, components: { nvidia: { state: 'available', detail: 'with-frame-generation' } } };
  const files = buildFileSet(plan, { runtimesDir: runtimes, nvidiaDir: path.join(dir(), 'nvidia'), nvidiaOwn: { 'nvngx_dlss.dll': path.join(pinned, 'nvngx_dlss.dll') }, components: { optimfg: false, imageEffects: false, nvidia: true } });
  const dlss = files.find((file) => file.path === 'OptiShade/NVIDIA/nvngx_dlss.dll');
  assert.equal(dlss.source, path.join(pinned, 'nvngx_dlss.dll'));
  const rr = files.find((file) => file.path === 'OptiShade/NVIDIA/nvngx_dlssd.dll');
  assert.notEqual(rr.source, path.join(pinned, 'nvngx_dlssd.dll'));
});
