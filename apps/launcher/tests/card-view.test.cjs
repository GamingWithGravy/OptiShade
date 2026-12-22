'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { summariseGpus } = require('@optishade/system-info');

function view() {
  const plain = (text, values = {}) => String(text).replace(/\{(\w+)\}/g, (all, key) => (key in values ? values[key] : all));
  const context = { window: {}, t: plain, th: plain };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/card-view.js'), 'utf8'), context);
  return context.window.OptiShadeCardView;
}
const hardware = (vendor, dlss, name = 'Card') => ({ gpu: { vendor, name, driver: '1' }, capabilities: { dlss } });
const driver = { id: 'nvidia', label: 'Driver settings' };

test('each card gets its own pages, and an unknown card gets all of them', () => {
  const { cardOf, pageShown, pageLabel } = view();
  const nvidia = cardOf(hardware('nvidia', true));
  const amd = cardOf(hardware('amd', false));
  const unknown = cardOf(null);
  assert.equal(pageShown(nvidia, 'performance'), true);
  assert.equal(pageShown(amd, 'performance'), false);
  assert.equal(pageShown(unknown, 'performance'), true);
  assert.equal(pageLabel(nvidia, driver), 'Driver settings');
  assert.equal(pageLabel(amd, driver), 'AMD options');
  assert.equal(pageLabel(cardOf(hardware('intel', false)), driver), 'Intel options');
  assert.equal(pageLabel(unknown, driver), 'Driver settings');
});

test('the dedicated card decides, never the processor\'s own graphics', () => {
  const onboard = (vendor, name) => ({ name, vendor, integrated: true, vramGb: 1 });
  const nvidia = summariseGpus([onboard('amd', 'AMD Radeon(TM) Graphics'), { name: 'NVIDIA GeForce RTX 5090', vendor: 'nvidia', integrated: false, vramGb: 32, rtxSeries: 50 }]);
  assert.equal(nvidia.primaryGpu.vendor, 'nvidia');
  const amd = summariseGpus([onboard('intel', 'Intel(R) UHD Graphics'), { name: 'AMD Radeon RX 7800 XT', vendor: 'amd', integrated: false, vramGb: 16 }]);
  assert.equal(amd.primaryGpu.vendor, 'amd');
});

test('the AMD page: the game\'s choices, missing files said, NVIDIA words only where they\'re meant', () => {
  const { cardOf, page } = view();
  const pc = hardware('amd', false, 'AMD Radeon RX 7800 XT');
  const list = [{ id: 'a', name: 'Sim <1>', upscaler: 'fsr', spoof: 'auto', upscalers: false, optimfg: true }];
  const html = page({ list, gameId: 'a', draft: {} }, cardOf(pc), pc);
  assert.match(html, /RX 7800 XT/);
  assert.match(html, /value="fsr" selected/);
  assert.match(html, /aren't in this game yet|aren&#39;t in this game yet/);
  assert.match(html, /Sim &lt;1&gt;/);
  assert.match(html, /data-action="card-save" disabled/);
  assert.doesNotMatch(page({ list, gameId: 'a', draft: { spoof: 'off' } }, cardOf(pc), pc), /data-action="card-save" disabled/);
});
