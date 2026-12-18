'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const i18n = require('../src/index.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test('the language list: English first and the default, each named in its own words; anything else is English', () => {
  assert.equal(i18n.LANGUAGES[0].code, 'en');
  assert.equal(i18n.LANGUAGES.length, 13);
  assert.equal(new Set(i18n.LANGUAGES.map((item) => item.code)).size, 13);
  for (const bad of ['xx', '../en', 'qps', '', null, 7]) assert.equal(i18n.normaliseLanguage(bad), 'en');
  assert.equal(i18n.normaliseLanguage('qps', { allowPseudo: true }), 'qps');
  assert.equal(i18n.normaliseLanguage('pt-BR'), 'pt-BR');
});

test('text not translated shows in English; placeholders are filled; plurals follow each language', () => {
  const de = i18n.createTranslator('de', { dictionary: { 'Hello {name}': 'Hallo {name}' } });
  assert.equal(de.t('Hello {name}', { name: 'Gravy' }), 'Hallo Gravy');
  assert.equal(de.t('Not here'), 'Not here');
  const ru = i18n.createTranslator('ru', { dictionary: { '{count} games': { one: '{count} игра', few: '{count} игры', many: '{count} игр', other: '{count} игры' } } });
  assert.deepEqual([1, 2, 5, 11, 21, 22].map((n) => ru.tn('{count} game', '{count} games', n)), ['1 игра', '2 игры', '5 игр', '11 игр', '21 игра', '22 игры']);
  const ja = i18n.createTranslator('ja', { dictionary: { '{count} games': { other: '{count} 本' } } });
  assert.equal(ja.tn('{count} game', '{count} games', 1), '1 本');
  const en = i18n.createTranslator('en');
  assert.equal(en.tn('{count} game', '{count} games', 1), '1 game');
  assert.equal(en.tn('{count} game', '{count} games', 3), '3 games');
});

test('a translation is refused for different placeholders, printf codes, or markup the English has not', () => {
  const catalogue = { 'Use %ux': {}, 'Hello {name}': {}, 'Plain': {}, '{count} games': { one: '{count} game' } };
  assert.deepEqual(i18n.validate({ 'Use %ux': 'Nutze %ux', 'Hello {name}': 'Hallo {name}', Plain: 'Einfach' }, catalogue), []);
  assert.equal(i18n.validate({ 'Use %ux': 'Nutze %dx' }, catalogue).length, 1);
  assert.equal(i18n.validate({ 'Use %ux': 'Nutze' }, catalogue).length, 1);
  assert.equal(i18n.validate({ 'Hello {name}': 'Hallo {nom}' }, catalogue).length, 1);
  assert.equal(i18n.validate({ Plain: '<b>Einfach</b>' }, catalogue).length, 1);
  assert.equal(i18n.validate({ Gone: 'x' }, catalogue).length, 1);
  assert.deepEqual(i18n.validate({ '{count} games': { one: 'ein Spiel', other: '{count} Spiele' } }, catalogue), []);
});

test('the English list is current and every language file passes its checks', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'i18n-extract.cjs'), '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('every window has the same translator as packages/i18n/renderer/i18n.js', () => {
  const source = fs.readFileSync(path.join(ROOT, 'packages', 'i18n', 'renderer', 'i18n.js'), 'utf8');
  for (const folder of ['apps/launcher/src/renderer', 'apps/launcher/src/splash', 'apps/setup/src/renderer', 'apps/uninstaller/src/renderer']) {
    assert.equal(fs.readFileSync(path.join(ROOT, folder, 'i18n.js'), 'utf8'), source, `${folder}/i18n.js differs`);
    const page = fs.readFileSync(path.join(ROOT, folder, 'index.html'), 'utf8');
    assert.ok(page.indexOf('i18n.js') > 0 && page.indexOf('i18n.js') < page.search(/<script src="\.\/(?!i18n)/), `${folder}: i18n.js loads first`);
  }
});

test('the pseudo-language is longer and keeps placeholders, printf codes and tags', () => {
  const text = i18n.pseudo('Save {name} as %d <b>now</b>');
  assert.ok(text.includes('{name}') && text.includes('%d') && text.includes('<b>'));
  assert.ok(text.length > 'Save {name} as %d <b>now</b>'.length * 1.3);
});
