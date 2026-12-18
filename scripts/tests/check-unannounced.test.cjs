'use strict';

// The guard against names that aren't announced, with a made-up one.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { checkFolder, hashOf } = require('../check-unannounced.cjs');

const word = ['opti', 'sample', 'thing'].join('');
const list = { salt: 's', lengths: [word.length], hashes: [hashOf('s', word)] };

function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-names-'));
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  return dir;
}

test('a name that is not announced is found in text, spaced text, UTF-16, the middle of a binary and a file name', () => {
  const cap = 'OptiSampleThing';
  const dir = folder({
    'plain.txt': `a ${cap}Layer b`, 'spaced.md': 'the Opti Sample-Thing plan', 'wide.bin': Buffer.from(cap, 'utf16le'),
    'middle.bin': Buffer.concat([Buffer.alloc(100000, 7), Buffer.from(word), Buffer.alloc(10)]), [`${word}.txt`]: 'x', 'fine.txt': 'OptiShade, OptiMFG and options',
  });
  assert.deepEqual(checkFolder(dir, list).map((file) => path.basename(file)).sort(), ['middle.bin', 'plain.txt', 'spaced.md', 'wide.bin', `${word}.txt`].sort());
});

test('without a list nothing is checked', () => {
  assert.deepEqual(checkFolder(folder({ 'a.txt': word }), null), []);
});
