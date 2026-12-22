'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readCardOptions, applyCardOptions } = require('../src/card-options.cjs');

test('card options: read, changed and put back, with everything else kept', () => {
  const before = '[DlssNr]\r\nEnabled=false\r\n[Spoofing]\r\nDxgi=auto\r\nVulkan=false\r\n';
  assert.deepEqual(readCardOptions(before), { upscaler: 'auto', spoof: 'auto' });
  const after = applyCardOptions(before, { upscaler: 'fsr', spoof: 'off' });
  assert.deepEqual(readCardOptions(after), { upscaler: 'fsr', spoof: 'off' });
  assert.match(after, /Vulkan=false/);
  assert.match(after, /\[DlssNr\]\r\nEnabled=false/);
  assert.match(after, /Dx12Upscaler=ffx/);
  assert.deepEqual(readCardOptions(applyCardOptions(after, { upscaler: 'auto', spoof: 'auto' })), { upscaler: 'auto', spoof: 'auto' });
});

test('card options: as Fusion Engine writes the file itself, and only what changed is touched', () => {
  const text = '[Upscalers]\r\nDx12Upscaler = ffx\r\nVulkanUpscaler = fsr22\r\n[Spoofing]\r\nDxgi = true\r\n';
  assert.deepEqual(readCardOptions(text), { upscaler: 'fsr', spoof: 'on' });
  assert.equal(applyCardOptions(text, { upscaler: 'fsr', spoof: 'on' }), text);
  const off = applyCardOptions(text, { upscaler: 'fsr', spoof: 'off' });
  assert.match(off, /VulkanUpscaler = fsr22/);
  assert.equal(readCardOptions(off).spoof, 'off');
});

test('card options: values that aren\'t choices change nothing', () => {
  const text = '[Spoofing]\nDxgi=true\n';
  assert.equal(applyCardOptions(text, { upscaler: 'x\n[Bad]', spoof: '__proto__' }), text);
  assert.equal(readCardOptions('').spoof, 'auto');
});
