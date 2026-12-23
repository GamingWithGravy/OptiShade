'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createInGameInfo, inGameInfo } = require('../src/main/in-game-info.cjs');

const root = path.join(__dirname, '..', '..', '..');

test('the note for the in-game menu names the version, the setting and the games with older files', () => {
  const text = inGameInfo({ version: '1.0.156', checkUpdates: true, behind: ['df450240b2d2228c', 'bad]\r\n[Launcher', ''] });
  assert.match(text, /\[Launcher\]\r\nVersion=1\.0\.156\r\nCheckUpdates=1\r\n/);
  assert.match(text, /\[Behind\]\r\ndf450240b2d2228c=1\r\n$/);
  assert.match(inGameInfo({ version: '1.0.156', checkUpdates: false }), /CheckUpdates=0/);
});

test('the note follows the setting and the games, and a failed look at the games keeps the rest', async () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-in-game-'));
  try {
    let on = true;
    let games = [{ installKey: 'aaaa' }];
    const info = createInGameInfo({ dataRoot, version: '1.0.156', settings: { read: async () => ({ checkUpdates: on }) }, gamesBehind: async ({ addons }) => { assert.equal(addons, false); if (!games) throw new Error('no'); return games; } });
    await info.refresh();
    assert.match(fs.readFileSync(info.file, 'utf8'), /CheckUpdates=1[\s\S]*aaaa=1/);
    on = false; games = null;
    await info.refresh();
    const text = fs.readFileSync(info.file, 'utf8');
    assert.match(text, /CheckUpdates=0/);
    assert.doesNotMatch(text, /aaaa/);
    assert.deepEqual(fs.readdirSync(dataRoot), ['in-game.ini']);
  } finally {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('the in-game menu asks the same repository, and reads the note where the launcher leaves it', () => {
  const header = fs.readFileSync(path.join(root, 'native', 'ingame-ui', 'src', 'update_check.h'), 'utf8');
  const code = fs.readFileSync(path.join(root, 'native', 'ingame-ui', 'src', 'update_check.cpp'), 'utf8');
  const { repository } = require('../../../packages/app-update/src/source.json');
  assert.equal(`https://github.com/${/REPOSITORY = "([^"]+)"/.exec(header)[1]}`, repository.replace(/\.git$/, ''));
  const { getLocalPaths } = require('../src/main/local-paths.cjs');
  const data = getLocalPaths({ isPackaged: true, projectRoot: 'E:\\x', localAppData: 'C:\\Local', platform: 'win32' }).root;
  assert.ok(code.includes(`L"${path.win32.basename(data)}"`));
  assert.ok(code.includes('L"in-game.ini"'));
});
