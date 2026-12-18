'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { allowGameWrites } = require('../src/folder-access.cjs');

const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-access-')), 'OptiShade');
fs.mkdirSync(folder);
test.after(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));

const tool = (groups, calls) => (file, args) => {
  calls.push([path.basename(file), ...args]);
  return { status: 0, stdout: /whoami/.test(file) ? groups : '' };
};

test('without administrator rights nothing is changed', async () => {
  const calls = [];
  assert.equal(await allowGameWrites(folder, { runTool: tool('"Mandatory Label","Label","S-1-16-8192",""', calls) }), 'not-needed');
  assert.deepEqual(calls.map(([name]) => name), ['whoami.exe']);
});

test('as administrator the game\'s OptiShade folder, and only it, can be written by the game', async () => {
  const calls = [];
  assert.equal(await allowGameWrites(folder, { runTool: tool('"x","Label","S-1-16-12288",""', calls) }), 'allowed');
  assert.deepEqual(calls[1], ['icacls.exe', folder, '/grant', '*S-1-5-32-545:(OI)(CI)M', '/C', '/Q']);
  await assert.rejects(allowGameWrites(path.dirname(folder), { runTool: tool('', calls) }), /Only a game's OptiShade folder/);
  assert.equal(await allowGameWrites(path.join(folder, 'missing', 'OptiShade'), { runTool: tool('"S-1-16-12288"', calls) }), 'not-needed');
});
