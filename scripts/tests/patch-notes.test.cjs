'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

test('the patch notes the launcher shows match the public changelog', () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, '..', 'make-patch-notes.cjs'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const notes = require('../../apps/launcher/src/main/patch-notes.json');
  assert.ok(notes.versions.length > 0 && notes.versions[0].items.length > 0);
});
