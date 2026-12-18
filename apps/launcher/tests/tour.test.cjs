'use strict';

// The launcher tour stays in step with the launcher: every page in the rail has a step, every step opens a page
// that exists, and the answer to the first-start question is kept.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../src/renderer/demo-model.js');

function loadTour() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'tour-view.js'), 'utf8'), { window, document: {}, setTimeout, clearInterval, setInterval, requestAnimationFrame: () => 0 });
  return window.OptiShadeTour;
}

test('tour: a step for every page in the rail, and only pages that exist', () => {
  const tour = loadTour();
  const pages = model.NAVIGATION.flatMap((group) => group.items.map((item) => item.id));
  // Every page is opened by a step, or named by one (Keys and Snapshots, alongside the game's own tabs).
  const covered = new Set(tour.STEPS.flatMap((step) => [step.page, ...(step.mentions || [])]).filter(Boolean));
  for (const page of pages) assert.ok(covered.has(page), `no tour step opens or names ${page}`);
  for (const step of tour.STEPS) if (step.page) assert.ok(pages.includes(step.page), `${step.id} opens a page that isn't in the rail: ${step.page}`);
  // A step the user does says what to do, can be skipped, and knows when it's done; skips land on real steps.
  const ids = new Set(tour.STEPS.map((step) => step.id));
  for (const step of tour.STEPS.filter((item) => item.do)) {
    assert.ok(step.do.hint && typeof step.do.wait === 'function', `${step.id} says what to do`);
    for (const s of [{ installedId: 'x' }, { installedId: null }]) {
      const to = typeof step.skip === 'function' ? step.skip(s) : step.skip;
      assert.ok(ids.has(to), `${step.id} skips to ${to}`);
    }
  }
  // The install is walked through: pick, install, review, customise, install, ready, then the game's tabs.
  for (const id of ['pick', 'install', 'review', 'customise', 'install-go', 'ready', 'tab-parts', 'tab-looks', 'tab-keys', 'tab-snapshots', 'uninstall', 'components', 'fx-library']) assert.ok(ids.has(id), `no ${id} step`);
  assert.equal(new Set(tour.STEPS.map((step) => step.id)).size, tour.STEPS.length, 'step ids are different');
  for (const step of tour.STEPS) assert.ok(step.title && step.text, `${step.id} has its words`);
});

test('tour: the first-start question is offered with yes and not now, which the launcher handles', () => {
  const tour = loadTour();
  const prompt = tour.promptMarkup();
  assert.match(prompt.actions, /data-action="tour-start"/);
  assert.match(prompt.actions, /data-action="tour-later"/);
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');
  for (const action of ['tour-start', 'tour-later', 'tour-replay']) assert.match(renderer, new RegExp(`case '${action}':`));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8'), /<script src="\.\/tour-view\.js" defer><\/script>\s*<script src="\.\/renderer\.js"/);
});

test('tour: taken or turned down is remembered; a new launcher asks', () => {
  assert.equal(model.createDefaultState().settings.tourDone, false);
  const saved = model.createDefaultState();
  saved.settings.tourDone = true;
  const storage = new Map();
  const fake = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) };
  model.saveDemoState(saved, fake);
  assert.equal(model.loadDemoState(fake).settings.tourDone, true);
  // A new install (nothing saved yet) is asked; a launcher updated from before the tour (saved, no answer) isn't.
  storage.clear();
  assert.equal(model.loadDemoState(fake).settings.tourDone, false);
  const older = model.createDefaultState();
  delete older.settings.tourDone;
  storage.set('optishade-stage1-demo-v1', JSON.stringify(older));
  assert.equal(model.loadDemoState(fake).settings.tourDone, true);
  // It's marked as offered the moment it's asked, so closing the question any way doesn't bring it back.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8'), /tourOffered = true;\s*\/\/[^\n]*\n\s*tourAnswered\(\);/);
});
