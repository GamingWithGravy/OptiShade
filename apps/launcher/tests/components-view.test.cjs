'use strict';

// The Components page around the chosen game: what is downloaded and what is installed stay two things, and what is
// ticked turns into the right install choices.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fill = (text, values = {}) => text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? values[key] : all));
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'components-view.js'), 'utf8'), {
  window, t: fill, th: fill, tn: (one, other, count, values) => fill(count === 1 ? one : other, values), thn: (one, other, count, values) => fill(count === 1 ? one : other, values),
});
const view = window.OptiShadeComponentsView;
const plain = (value) => JSON.parse(JSON.stringify(value));

const yes = { state: 'available' };
const no = { state: 'unavailable', reason: 'For Microsoft Flight Simulator 2024 only.' };
const sim = { id: 'sim', name: 'Sim', installed: true, mode: 'full', imageEffects: false, optimfg: true, toneMapper: 'none', versions: {}, offers: { optimfg: yes, nvidia: yes, neural: yes, glassFix: yes, atmosphere: yes } };
const other = { id: 'other', name: 'Other', installed: true, mode: 'effects', imageEffects: true, toneMapper: null, versions: {}, offers: { optimfg: no, nvidia: no, neural: no, glassFix: no, atmosphere: no } };
const data = (games) => ({
  games, addons: [], ownAddons: [], core: [{ id: 'upscaling-runtime', icon: 'x', name: 'Fusion Engine', what: '' }, { id: 'effects-runtime', icon: 'x', name: 'Image Effects', what: '' }],
  store: ['optimfg', 'upscalers', 'nvidia', 'neural', 'glassFix', 'atmosphere', 'toneMapper'].map((id) => ({ id, state: id === 'glassFix' ? 'ready' : 'missing', version: '1.0', bytes: id === 'glassFix' ? 2000000 : 0 })),
});
const card = (html, id) => html.split('<article').find((part) => part.includes(`data-component="${id}"`)) || '';

test('components: the game is never guessed when there is more than one', () => {
  assert.equal(view.chosenGame(data([sim, other]), null), null);
  assert.equal(view.chosenGame(data([sim]), null).id, 'sim');
  assert.equal(view.chosenGame(data([sim, { ...other, installed: false }]), 'other').id, 'sim');
  const html = view.componentsPage(data([sim, other]), {});
  assert.match(html, /Choose a game first/);
  assert.doesNotMatch(html, /component-into-game/);
});

test('components: downloaded and installed are shown apart', () => {
  const html = view.componentsPage(data([sim]), { gameId: 'sim' });
  assert.match(card(html, 'glassFix'), /Downloaded, not installed/);
  assert.match(card(html, 'glassFix'), /data-action="component-into-game"/);
  assert.match(card(html, 'nvidia'), /Download and install/);
  // In the game though this PC's download is gone: it can still be taken out.
  assert.match(card(html, 'optimfg'), /In this game/);
  assert.match(card(html, 'optimfg'), /data-action="component-out-of-game"/);
});

test('components: what is ticked becomes the right install choices', () => {
  const all = data([sim]);
  const ticked = view.pickedParts(all, 'sim', new Set(['neural', 'glassFix', 'optimfg']));
  assert.deepEqual(plain(ticked.install), ['neural', 'glassFix']);
  assert.deepEqual(plain(ticked.remove), ['optimfg']);
  // Neural rendering's choice has its own name, and GlassFix brings the Image Effects it needs.
  assert.deepEqual(plain(view.installOptions(all, sim, ticked.install, true)), { dlss5: true, glassFix: true, imageEffects: true });
  assert.deepEqual(plain(view.installOptions(all, sim, ticked.remove, false)), { optimfg: false });
});

test('components: what a game can\'t have or OptiShade doesn\'t own has no button', () => {
  assert.equal(view.inGame(data([other]), other, 'imageEffects').removable, false);
  assert.equal(view.inGame(data([other]), other, 'glassFix').can, false);
  const own = { ...sim, toneMapper: 'own' };
  const html = view.componentsPage(data([own]), { gameId: 'sim' });
  assert.doesNotMatch(card(html, 'toneMapper'), /component-(into|out-of)-game/);
});

test('components: an add-on installed from elsewhere is said, with nothing to do when it\'s up to date', () => {
  const found = (item) => ({ ...sim, imageEffects: true, elsewhere: { atmosphere: item } });
  const good = found({ text: 'Up to date.', works: true, offer: false });
  let html = card(view.componentsPage(data([good]), { gameId: 'sim' }), 'atmosphere');
  assert.match(html, /Detected/);
  assert.match(html, /Up to date\./);
  assert.doesNotMatch(html, /component-(into|out-of)-game|component-tick/);
  assert.match(view.gameParts(data([good]), 'sim'), /AtmosphereMod[\s\S]*Up to date\./);
  // An older one, or one that doesn't run: OptiShade's copy is offered, never ticked with "all".
  const old = found({ text: 'Older.', works: true, offer: true });
  html = card(view.componentsPage(data([old]), { gameId: 'sim' }), 'atmosphere');
  assert.match(html, /component-into-game[\s\S]*Let OptiShade look after it/);
  assert.deepEqual(plain(view.pickedParts(data([old]), 'sim', new Set(['atmosphere']))).install, []);
  html = card(view.componentsPage(data([found({ text: 'Not running.', works: false, offer: true })]), { gameId: 'sim' }), 'atmosphere');
  assert.match(html, /component-into-game[^>]*>Install</);
  // OptiShade's own copy in the game: nothing about another one.
  assert.doesNotMatch(card(view.componentsPage(data([{ ...good, atmosphere: true }]), { gameId: 'sim' }), 'atmosphere'), /Detected/);
  const tone = { ...sim, toneMapper: 'own', elsewhere: { toneMapper: { text: 'Older tone.', works: true, offer: true } } };
  assert.match(card(view.componentsPage(data([tone]), { gameId: 'sim' }), 'toneMapper'), /Older tone\.[\s\S]*component-into-game/);
  assert.match(view.addonsPage({ ...data([good]), addons: [{ id: 'atmosphere', icon: 'x', name: 'AtmosphereMod', by: 'tomwhoca', what: '', available: true, latest: '1' }] }, 'sim').body, /Up to date\./);
});

test('components: AMD and Intel cards don\'t get the RTX-only ones, unless there is one to take out', () => {
  const amd = { dlss: false }, ids = (value) => view.storeFor(value, amd).map((item) => item.id);
  assert.deepEqual(ids(data([sim])).filter((id) => ['neural', 'nvidia'].includes(id)), []);
  assert.equal(view.storeFor(data([sim]), { dlss: true }).length, 7);
  assert.equal(view.storeFor(data([sim]), null).length, 7);
  const kept = data([sim]);
  kept.store.find((item) => item.id === 'neural').state = 'ready';
  assert.ok(ids(kept).includes('neural'));
  assert.equal(card(view.componentsPage(data([sim]), { gameId: 'sim', card: amd }), 'nvidia'), '');
});
