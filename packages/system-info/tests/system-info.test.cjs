'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyGpu, gpusFromRegistryTree, summariseGpus } = require('../src/index.cjs');

test('classifies NVIDIA RTX series, AMD and Intel cards', () => {
  assert.deepEqual(classifyGpu('NVIDIA GeForce RTX 5090'), { name: 'NVIDIA GeForce RTX 5090', vendor: 'nvidia', rtxSeries: 50, supportsDlss: true });
  assert.equal(classifyGpu('NVIDIA GeForce RTX 4070 Laptop GPU').rtxSeries, 40);
  assert.equal(classifyGpu('NVIDIA GeForce GTX 1080').supportsDlss, false);
  assert.equal(classifyGpu('AMD Radeon RX 7900 XTX').vendor, 'amd');
  assert.equal(classifyGpu('Intel(R) Arc(TM) A770 Graphics').vendor, 'intel');
});

test('reads adapters from the registry and skips virtual displays', () => {
  const base = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
  const gpus = gpusFromRegistryTree({
    [`${base}\\0000`]: { driverdesc: 'AMD Radeon(TM) Graphics' },
    [`${base}\\0001`]: { driverdesc: 'NVIDIA GeForce RTX 5090', driverversion: '32.0.16.1742' },
    [`${base}\\0002`]: { driverdesc: 'Parsec Virtual Display Adapter' },
    [`${base}\\0003`]: { driverdesc: 'Microsoft Basic Render Driver' },
    [`${base}\\0004`]: { driverdesc: 'Duet Display' },
  });
  assert.deepEqual(gpus.map((gpu) => gpu.name), ['AMD Radeon(TM) Graphics', 'NVIDIA GeForce RTX 5090']);
  const summary = summariseGpus(gpus);
  assert.equal(summary.hasNvidiaRtx, true);
  assert.equal(summary.bestRtxSeries, 50);
});

test('GPU scheduling from the registry: 2 on, 1 off, anything else unknown', () => {
  const { hagsFrom } = require('../src/index.cjs');
  assert.equal(hagsFrom(2), 'on');
  assert.equal(hagsFrom('0x2'), 'on');
  assert.equal(hagsFrom('1'), 'off');
  assert.equal(hagsFrom(null), null);
});
