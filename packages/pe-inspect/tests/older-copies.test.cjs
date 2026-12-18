'use strict';

// The exact-copy check against the published releases is scripts/test-older-releases.cjs (it needs the releases);
// here: the settings files that name an older release's parts, and nothing else taken for one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findOlderCopies } = require('../src/older-copies.cjs');
const { files } = require('../data/old-release-files.json');

function game(entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-older-'));
  for (const [name, content] of Object.entries(entries)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

test('the match data lists exact files, each once', () => {
  assert.ok(files.length > 20);
  assert.equal(new Set(files.map((item) => item.sha256)).size, files.length);
  assert.ok(files.every((item) => /^[0-9a-f]{64}$/.test(item.sha256) && item.size > 0));
});

test('settings that name an older release\'s frame generation or its own file list are found; others are not', async () => {
  const dir = game({
    'version.ini': '[GlobalSets]\r\nLoadPlugins=1\r\nLoadExtraPlugins=RTX40MFG.asi\r\n',
    'files.json': '[{"Path":"OptiShadeData/Engine/x.dll","Hash":"00"}]',
    'plugins/readme.txt': 'not a plugin',
  });
  const found = await findOlderCopies(dir);
  assert.deepEqual(found.exact, []);
  assert.deepEqual(found.settings.sort(), ['files.json', 'version.ini']);

  const other = game({
    'version.ini': '[GlobalSets]\r\nLoadPlugins=1\r\n',
    'dinput8.ini': '[GlobalSets]\r\nLoadExtraPlugins=SomethingElse.asi\r\n',
    'files.json': '[{"Path":"textures/sky.dds"}]',
    'dxgi.dll': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4096, 7)]),
  });
  assert.deepEqual(await findOlderCopies(other), { exact: [], settings: [] });
});
