'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const renderer = path.join(__dirname, '..', 'src', 'renderer');
const christmas = require(path.join(renderer, 'christmas.js'));
const model = require(path.join(renderer, 'demo-model.js'));
const css = fs.readFileSync(path.join(renderer, 'christmas.css'), 'utf8');

test('the Christmas theme ends by itself after its last day', () => {
  assert.equal(christmas.inSeason(new Date(2026, 11, 23)), true);
  assert.equal(christmas.inSeason(new Date(2027, 0, 6, 23, 59)), true);
  assert.equal(christmas.inSeason(new Date(2027, 0, 7)), false);
  assert.equal(christmas.inSeason(new Date(2027, 11, 24)), false);
  // The day the Settings text names is the day in the code.
  assert.deepEqual({ ...christmas.LAST_DAY }, { year: 2027, month: 1, day: 6 });
  assert.match(fs.readFileSync(path.join(renderer, 'renderer.js'), 'utf8'), /ends by itself after 6 January/);
});

test('it can be turned off, that is remembered, and the player\'s own theme is never changed', () => {
  const sanitize = model.sanitizeState;
  const saved = sanitize({ schemaVersion: 4, settings: { theme: 'airborne', christmas: false } });
  assert.deepEqual([saved.settings.theme, saved.settings.christmas], ['airborne', false]);
  assert.equal(sanitize({ schemaVersion: 4, settings: { theme: 'pearl' } }).settings.theme, 'pearl');
});

test('it is on for a new install and after an update, whatever theme was picked before', () => {
  assert.equal(model.createDefaultState().settings.christmas, true);
  for (const theme of ['graphite', 'plum', 'pearl', 'airborne']) {
    // As 1.0.154 saved it: nothing about Christmas in it.
    const before = model.createDefaultState();
    before.settings.theme = theme;
    delete before.settings.christmas;
    const after = model.sanitizeState(JSON.parse(JSON.stringify(before))).settings;
    assert.deepEqual([after.theme, after.christmas], [theme, true]);
  }
});

test('its styles only apply while it is on, and nothing moves without motion', () => {
  for (const line of css.split('\n').filter((text) => /^\S.*\{/.test(text) && /\.os-/.test(text))) assert.match(line, /data-christmas="on"/, line);
  const moving = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.match(moving, /data-motion="on"\] \.christmas-snow \{ display: block; \}/);
});

test('the snow is mostly small dots, the ornaments keep to the sides, and every picture is there', () => {
  const all = christmas.flakes();
  const pictures = all.filter((item) => item.tile !== null);
  assert.ok(pictures.length < all.length / 2);
  // Baubles, hats, stockings and snowballs: off the middle, where the text is.
  for (const item of pictures.filter((one) => one.tile >= 2 && one.tile <= 8)) assert.ok(Math.abs(item.x - 960) >= 425, `x ${item.x}`);
  const assets = path.join(renderer, '..', 'assets', 'christmas');
  const sheet = fs.readFileSync(path.join(assets, 'ornaments.png'));
  assert.deepEqual([sheet.readUInt32BE(16), sheet.readUInt32BE(20)], [1280, 128]);
  for (const item of pictures) assert.ok(item.tile >= 0 && item.tile < 10);
  for (const name of [...css.matchAll(/assets\/christmas\/([\w-]+\.svg)/g)].map((match) => match[1])) assert.ok(fs.existsSync(path.join(assets, name)), name);
});

test('the sleigh takes the widest free space beside the heading, and stays away when there is none', () => {
  const { openSpace } = christmas;
  assert.deepEqual(openSpace([[0, 300]], 0, 900), [300, 900]);
  assert.deepEqual(openSpace([[700, 900], [0, 300], [100, 250]], 0, 900), [300, 700]);
  assert.deepEqual(openSpace([], 0, 900), [0, 900]);
  assert.equal(openSpace([[0, 750]], 0, 900), null);
});

test('the mark that says which page is open can\'t be taken for a button that opens one', () => {
  const code = fs.readFileSync(path.join(renderer, 'renderer.js'), 'utf8');
  assert.match(code, /closest\('\[data-page\]'\)/);
  assert.doesNotMatch(code, /(documentElement|\broot|body)\.dataset\.page\s*=/);
  assert.match(code, /root\.dataset\.showing = state\.page/);
});

// The theme in a made-up window, with only what the snow uses: what the window says (in front, visible) is set by hand.
function windowWithSnow() {
  const heard = new Map();
  const listen = (name, handler) => heard.set(name, [...(heard.get(name) || []), handler]);
  const state = { focus: true, hidden: false, frames: [], timers: [], drawn: 0, now: 0 };
  const pen = new Proxy({ clearRect: () => { state.drawn += 1; } }, { get: (object, key) => object[key] || (() => {}), set: () => true });
  const element = () => ({ style: {}, dataset: {}, classList: { toggle() {}, remove() {} }, setAttribute() {}, append() {}, clientWidth: 800, clientHeight: 600, naturalWidth: 1280, naturalHeight: 128, getContext: () => pen });
  const document = {
    documentElement: { dataset: { motion: 'on', theme: 'plum' } },
    hasFocus: () => state.focus,
    get hidden() { return state.hidden; },
    createElement: element,
    getElementById: () => null,
    querySelector: () => element(),
    querySelectorAll: () => [],
    addEventListener: listen,
  };
  const root = {
    document, addEventListener: listen, devicePixelRatio: 1, performance: { now: () => state.now },
    matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
    Image: class { constructor() { Object.assign(this, element()); } decode() { return Promise.resolve(); } },
    requestAnimationFrame: (run) => state.frames.push(run), setTimeout: (run) => state.timers.push(run),
  };
  const code = fs.readFileSync(path.join(renderer, 'christmas.js'), 'utf8');
  new Function('window', 'module', code)(root, undefined);
  return {
    state,
    api: root.OptiShadeChristmas,
    say: (name) => { for (const handler of heard.get(name) || []) handler({}); },
    // As a browser does it: nothing is drawn while the window can't be seen.
    play(count = 5) {
      const before = state.drawn;
      for (let index = 0; index < count && !state.hidden; index += 1) { state.now += 40; for (const run of state.frames.splice(0)) run(state.now); }
      return state.drawn - before;
    },
  };
}

test('the snow falls again when the launcher is back in front, in whichever order Windows says so', async () => {
  const { state, api, say, play } = windowWithSnow();
  assert.equal(api.show(true), api.inSeason());
  if (!api.inSeason()) return;
  await new Promise((done) => { setImmediate(done); });
  assert.ok(play() >= 4, 'it falls at first');

  // Another window in front: it rests.
  state.focus = false; say('blur'); play();
  assert.equal(play(), 0);
  // Back, and seen the whole time.
  state.focus = true; say('focus');
  assert.ok(play() >= 4, 'after another window');

  // Covered or minimised, then in front a moment before it counts as visible.
  state.focus = false; say('blur'); play(); state.hidden = true; say('visibilitychange');
  state.focus = true; say('focus'); state.hidden = false; say('visibilitychange'); play(1);
  assert.ok(play() >= 4, 'in front first, visible second');

  // The other way round.
  state.focus = false; say('blur'); play(); state.hidden = true; say('visibilitychange');
  state.hidden = false; say('visibilitychange'); play(); state.focus = true; say('focus');
  assert.ok(play() >= 4, 'visible first, in front second');

  // Told before the window itself knows it: it looks again a moment later.
  state.focus = false; say('blur'); play(); state.timers.length = 0; say('focus'); state.focus = true;
  for (const run of state.timers.splice(0)) run();
  assert.ok(play() >= 4, 'told too early');
});
