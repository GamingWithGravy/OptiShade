'use strict';

// Every choice the install review takes from the window must be let through by the preload: a choice the preload
// drops reaches the installer as "not asked", and the tick in the window does nothing (the tone mapper's and the DLSS
// swap choice were dropped like that before 1.0.149).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'install-ipc.cjs'), 'utf8');
const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload', 'index.cjs'), 'utf8');

test('every install choice the review takes is forwarded by the preload', () => {
  const signature = /async function review\(\{([^}]*)\}\)/.exec(main);
  assert.ok(signature, 'the review takes its choices as one object');
  const taken = signature[1].split(',').map((part) => part.trim().split(':')[0].trim()).filter((name) => name && name !== 'gameId');
  const picker = /function pickInstallOptions\(options\) \{([\s\S]*?)\n\}/.exec(preload);
  assert.ok(picker, 'the preload has one place that picks install options');
  const missing = taken.filter((name) => !new RegExp(`out\\.${name}\\s*=`).test(picker[1]));
  assert.deepEqual(missing, [], `the preload drops: ${missing.join(', ')}`);
});
