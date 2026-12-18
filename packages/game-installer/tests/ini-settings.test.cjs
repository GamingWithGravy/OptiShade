'use strict';

// A settings file the user owns keeps everything of theirs; only OptiShade's keys are brought up to date.

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { applyIniSettings, listUpdate } = require('../src/ini-settings.cjs');
const { createInstaller } = require('../src/transaction.cjs');

const feed = (on) => [{ section: 'GENERAL', key: 'PreprocessorDefinitions', update: listUpdate(on ? { add: ['DLSS5_MV_PROVIDER=5'], drop: (item) => /^DLSS5_MV_PROVIDER\s*=/i.test(item) && item !== 'DLSS5_MV_PROVIDER=5' } : { drop: (item) => item === 'DLSS5_MV_PROVIDER=5' }) }];

test('an empty value gets the feed setting and the user\'s own definitions stay', () => {
  const text = '[GENERAL]\r\nPreprocessorDefinitions=\r\nPresetPath=.\\Looks\\MyLook.ini\r\n\r\n[INPUT]\r\nKeyOverlay=45,0,0,0\r\n';
  const merged = applyIniSettings(text, feed(true));
  assert.match(merged, /\r\nPreprocessorDefinitions=DLSS5_MV_PROVIDER=5\r\n/);
  assert.match(merged, /KeyOverlay=45,0,0,0/);
  const mine = applyIniSettings('[GENERAL]\nPreprocessorDefinitions=MY_SETTING=1,DLSS5_MV_PROVIDER=0\n', feed(true));
  assert.match(mine, /PreprocessorDefinitions=MY_SETTING=1,DLSS5_MV_PROVIDER=5/);
  assert.equal(applyIniSettings(merged, feed(true)), merged, 'nothing more to do the second time');
});

test('without the feed only OptiShade\'s own value is taken out', () => {
  assert.match(applyIniSettings('[GENERAL]\nPreprocessorDefinitions=MY_SETTING=1,DLSS5_MV_PROVIDER=5\n', feed(false)), /PreprocessorDefinitions=MY_SETTING=1\n/);
  const untouched = '[GENERAL]\nPresetPath=x\n';
  assert.equal(applyIniSettings(untouched, feed(false)), untouched);
});

test('a missing key or section is added', () => {
  assert.match(applyIniSettings('[GENERAL]\nPresetPath=x\n', feed(true)), /^\[GENERAL\]\nPreprocessorDefinitions=DLSS5_MV_PROVIDER=5\nPresetPath=x/);
  assert.match(applyIniSettings('[INPUT]\nKey=1\n', feed(true)), /\[INPUT\]\nKey=1\n\n\[GENERAL\]\nPreprocessorDefinitions=DLSS5_MV_PROVIDER=5\n/);
});

test('an update merges OptiShade\'s keys into a kept settings file', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'optishade-ini-'));
  const exeDir = path.join(base, 'game');
  await fs.mkdir(exeDir);
  const installer = createInstaller({ settleMs: 0, dataDir: path.join(base, 'data') });
  const make = (text, on) => {
    const content = Buffer.from(text);
    return { path: 'OptiShade/OptiShadeEffects.ini', kind: 'config', role: 'effects-settings', managed: false, content, size: content.length, sha256: require('node:crypto').createHash('sha256').update(content).digest('hex'), settings: feed(on) };
  };
  const plan = { mode: 'full', loader: { file: 'dxgi.dll' } };
  const first = await installer.install({ gameKey: 'g', gameName: 'Game', exeDir, files: [make('[GENERAL]\r\nPreprocessorDefinitions=\r\n', false)], plan });
  assert.equal(first.status, 'installed');
  const target = path.join(exeDir, 'OptiShade', 'OptiShadeEffects.ini');
  await fs.writeFile(target, '[GENERAL]\r\nPreprocessorDefinitions=\r\nFontSize=20\r\n');
  const second = await installer.install({ gameKey: 'g', gameName: 'Game', exeDir, files: [make('[GENERAL]\r\nPreprocessorDefinitions=DLSS5_MV_PROVIDER=5\r\n', true)], plan });
  assert.equal(second.status, 'installed');
  assert.equal(await fs.readFile(target, 'utf8'), '[GENERAL]\r\nPreprocessorDefinitions=DLSS5_MV_PROVIDER=5\r\nFontSize=20\r\n');
  const third = await installer.install({ gameKey: 'g', gameName: 'Game', exeDir, files: [make('[GENERAL]\r\n', true)], plan });
  assert.equal(third.changed, 0, 'already up to date');
  await fs.rm(base, { recursive: true, force: true });
});
