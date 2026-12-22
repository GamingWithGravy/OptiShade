'use strict';

// Every control of the launcher is connected: each button to its code, each tick box and list to something that reads
// it, each call through the window's bridge to a channel the main process answers, and each choice on a page to the
// settings it is saved as. (Driver settings' Smooth Motion choice was on the page and never saved: 1.0.51 to 1.0.149.)

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

const src = path.join(__dirname, '..', 'src');
const read = (...parts) => fs.readFileSync(path.join(src, ...parts), 'utf8');
const list = (dir, end) => fs.readdirSync(path.join(src, dir)).filter((name) => name.endsWith(end));
const windowFiles = list('renderer', '.js').filter((name) => name !== 'demo-model.js');
const windowCode = [...windowFiles.map((name) => read('renderer', name)), read('renderer', 'index.html')].join('\n');
const renderer = read('renderer', 'renderer.js');
const preload = read('preload', 'index.cjs');
const mainCode = list('main', '.cjs').map((name) => read('main', name)).join('\n');
const all = (text, pattern) => [...new Set([...text.matchAll(pattern)].map((match) => match[1]))];

const channels = new Map();
const load = Module._load;
Module._load = function patched(name, ...rest) {
  if (name === 'electron') {
    return {
      ipcMain: { handle: (channel, handler) => channels.set(channel, handler) },
      // As Electron passes it on: a copy, what can't be copied left behind.
      ipcRenderer: { on() {}, sendSync: () => ({}), invoke: async (channel, payload) => channels.get(channel)({}, payload === undefined ? undefined : structuredClone(payload)) },
      contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
      webUtils: {},
    };
  }
  return load.call(this, name, ...rest);
};
const exposed = {};
require('../src/preload/index.cjs');
// The window's own bridge, so a choice dropped on the way fails here too.
const bridge = exposed.optishadeBridge;

function view(file, name) {
  const plain = (text, values = {}) => String(text).replace(/\{(\w+)\}/g, (match, key) => (key in values ? values[key] : match));
  const context = { window: {}, t: plain, th: plain, tn: (one, many, count) => plain(count === 1 ? one : many, { count }), thn: (one, many, count) => plain(count === 1 ? one : many, { count }) };
  vm.runInNewContext(read('renderer', file), context);
  return context.window[name];
}

test('every button has code behind it', () => {
  const actions = all(windowCode, /data-action="([a-z][a-z0-9-]*)"/g);
  assert.ok(actions.length > 120, `only ${actions.length} buttons found`);
  const missing = actions.filter((action) => !renderer.includes(`case '${action}'`) && !renderer.includes(`=== '${action}'`) && !renderer.includes(`[data-action="${action}"]`));
  assert.deepEqual(missing, []);
});

test('every tick box, list and text box is read by something', () => {
  const tags = [...windowCode.matchAll(/<(?:select|input|textarea)\b[^>]*>/g)].map((match) => match[0]);
  assert.ok(tags.length > 35, `only ${tags.length} found`);
  const missing = [];
  for (const tag of tags) {
    const id = /\bid="([A-Za-z][\w-]*)"/.exec(tag)?.[1];
    const datas = [...tag.matchAll(/\bdata-([a-z][a-z-]*)=/g)].map((match) => match[1]);
    const generic = all(tag, /\b(data-(?:install-option|nvidia-power|preset-check|fx-check))\b/g);
    const name = /\bname="(\w+)"/.exec(tag)?.[1];
    const known = (name && windowCode.includes(`name="${name}"]`)) || (id && (new RegExp(`['"#]${id}['"]`).test(windowCode.replaceAll(tag, '')))) || generic.some((name) => renderer.includes(`[${name}]`))
      || datas.some((name) => windowCode.includes(`[data-${name}]`) || windowCode.includes(`dataset?.${name}`) || windowCode.includes(`dataset.${name.replace(/-(\w)/g, (match, letter) => letter.toUpperCase())}`));
    if (!known) missing.push(tag.slice(0, 160));
  }
  assert.deepEqual(missing, []);
});

test('every call the window makes reaches the main process', () => {
  const used = all(windowCode, /optishadeBridge\.(\w+)\(/g);
  const offered = new Set(all(preload, /^\s+(\w+):/gm));
  // Left from the first preview's pages: each looks first whether the call is there, and does nothing without it
  // (confirmComponentOperation only follows previewComponentOperation's answer).
  const leftover = used.filter((name) => !offered.has(name));
  assert.deepEqual(leftover.filter((name) => name !== 'confirmComponentOperation' && !renderer.includes(`optishadeBridge?.${name}`)), []);
  assert.ok(leftover.length <= 14, `a new call isn't in the preload: ${leftover.join(', ')}`);
  const asked = all(preload, /ipcRenderer\.invoke\(\s*'([^']+)'/g);
  assert.ok(asked.length > 90, `only ${asked.length} channels found`);
  const answered = new Set(all(mainCode, /(?:\bhandle|\bchange|\bipcMain\.handle)\(\s*'([^']+)'/g));
  assert.deepEqual(asked.filter((channel) => !answered.has(channel)), []);
});

test('Driver settings: every choice on the page reaches the driver, and shows as saved', async () => {
  const { registerNvidiaHandlers } = require('../src/main/nvidia-ipc.cjs');
  const { createNvidiaSettings, nvidiaChoices } = require('@optishade/game-installer');
  const page = view('nvidia-view.js', 'OptiShadeNvidiaView');
  assert.deepEqual([...page.FIELDS].sort(), [...nvidiaChoices].sort());

  // NVIDIA's helper, as it answers: one profile's own values.
  const driver = {};
  const KEYS = ['srOverride', 'srPreset', 'rrOverride', 'rrPreset', 'fgOverride', 'fgPreset', 'maxFps', 'smoothMotion', 'smoothMotionApis', 'powerMode'];
  const answer = () => JSON.stringify({ ok: true, profile: 'Game', driver: 61742, values: Object.fromEntries(KEYS.map((key) => [key, key in driver ? { own: true, known: true, value: driver[key] } : { own: false, known: key === 'smoothMotion', value: key === 'smoothMotion' ? 1 : 0 }])) });
  const run = async ([command, , , ...pairs]) => {
    if (command !== 'apply') return { code: 0, out: answer() };
    const before = JSON.parse(answer()).values;
    for (const pair of pairs) { const [key, value] = pair.split('='); if (value === 'default') delete driver[key]; else driver[key] = Number(value); }
    return { code: 0, out: JSON.stringify({ ok: true, games: [{ created: false, before }] }) };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-wiring-'));
  const nvidia = createNvidiaSettings({ helperPath: 'helper', recordFile: path.join(dir, 'record.json'), tempDir: dir, run, available: () => true });
  const game = { id: 'g', name: 'Game', exePath: path.join(dir, 'not-running.exe') };
  registerNvidiaHandlers({ nvidia, library: { getPlannedGame: async () => game, getPlanned: async () => ({ games: [game] }) }, requireTrustedRenderer: () => {} });

  // Each option of each list, straight from the page's own markup.
  const list0 = { games: [game], cards: [], nvidiaCards: ['GeForce'], helper: true };
  const first = await bridge.nvidiaRead('g');
  assert.ok(first.ok, first.error);
  const html = page.page({ list: list0, gameId: 'g', settings: first.settings, draft: { ...first.settings.choices }, dlss: null });
  let tried = 0;
  for (const field of page.FIELDS) {
    const markup = new RegExp(`data-nvidia-field="${field}">(.*?)</select>`).exec(html)[1];
    for (const value of all(markup, /<option value="([^"]+)"/g)) {
      const saved = await bridge.nvidiaSave('g', { ...first.settings.choices, [field]: value });
      assert.ok(saved.ok, `${field} ${value}: ${saved.error}`);
      assert.equal(saved.settings.choices[field], value, `${field} is saved as ${value}`);
      tried += 1;
    }
    const back = await bridge.nvidiaRestore('g');
    assert.ok(back.ok, back.error);
    assert.equal(back.settings.choices[field], 'default', `${field} is put back`);
  }
  assert.ok(tried > 35, `only ${tried} choices tried`);
  // What the window sends when it offers to turn Smooth Motion off.
  const off = await bridge.nvidiaSave('g', { smoothMotion: 'blocked' });
  assert.equal(off.settings.smoothMotionOn, false);
  assert.equal(off.settings.smoothMotionOffByOptiShade, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AMD and Intel options: every choice on the page is saved and read back', async () => {
  const { registerCardHandlers } = require('../src/main/card-ipc.cjs');
  const { page, cardOf } = view('card-view.js', 'OptiShadeCardView');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-wiring-'));
  const ini = path.join(dir, 'OptiShade', 'Fusion.ini');
  fs.mkdirSync(path.dirname(ini));
  fs.writeFileSync(ini, '[Upscalers]\r\nDx11Upscaler=auto\r\nDx12Upscaler=auto\r\nVulkanUpscaler=auto\r\n[Spoofing]\r\nDxgi=auto\r\n[Menu]\r\nMine=7\r\n');
  const game = { id: 'g', installKey: 'k', name: 'Game', exePath: path.join(dir, 'not-running.exe'), installed: { upscalers: true, optimfg: false }, plan: { mode: 'full', apiName: 'DirectX 12' } };
  registerCardHandlers({ installer: { readReceipt: async () => ({ exeDir: dir }) }, library: { getPlannedGame: async () => game, getPlanned: async () => ({ games: [game] }) }, requireTrustedRenderer: () => {} });
  const hardware = { gpu: { vendor: 'amd', name: 'Card', driver: '1' }, capabilities: { dlss: false } };
  let list = (await bridge.cardList()).games;
  const html = page({ list, gameId: 'g', draft: {}, error: null, busy: false }, cardOf(hardware), hardware);
  let tried = 0;
  for (const field of all(html, /data-card-field="(\w+)"/g)) {
    const markup = new RegExp(`data-card-field="${field}"[^>]*>(.*?)</select>`).exec(html)[1];
    for (const value of [...all(markup, /<option value="([^"]+)"/g), 'auto']) {
      const saved = await bridge.cardSave('g', { upscaler: list[0].upscaler, spoof: list[0].spoof, [field]: value });
      assert.ok(saved.ok, `${field} ${value}: ${saved.error}`);
      assert.equal(saved.games[0][field], value, `${field} is saved as ${value}`);
      list = saved.games;
      tried += 1;
    }
  }
  assert.equal(tried, 8);
  assert.match(fs.readFileSync(ini, 'utf8'), /Mine=7/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Install window: every choice it collects reaches the review and the install', async () => {
  const collect = /function installChoicesFromReview\(\) \{([\s\S]*?)\n  \}/.exec(renderer)[1];
  const ticks = all(collect, /take\('\w+', '(\w+)'\)/g);
  const lists = all(collect, /options\.(\w+) = \[/g);
  assert.ok(ticks.length >= 11 && lists.length === 3, `${ticks} / ${lists}`);
  const asked = { ...Object.fromEntries(ticks.map((name) => [name, false])), ...Object.fromEntries(lists.map((name) => [name, ['one']])), startLook: 'one', effectsChoice: 'one', setAside: true, loadBeside: true, offlineOnly: true };
  const got = {};
  for (const channel of ['install:review', 'install:apply']) channels.set(channel, async (_event, payload) => { got[channel] = payload; });
  await bridge.reviewInstall('g', asked);
  await bridge.applyInstall('g', 'print', asked);
  assert.deepEqual(got['install:review'], { ...asked, gameId: 'g' });
  assert.deepEqual(got['install:apply'], { ...asked, gameId: 'g', fingerprint: 'print' });
  // And the main process reads each of them.
  const taken = /async function review\(\{([^}]+)\}/.exec(read('main', 'install-ipc.cjs'))[1];
  const names = taken.split(',').map((part) => part.split(':')[0].split('=')[0].trim());
  assert.deepEqual(Object.keys(asked).filter((name) => !names.includes(name)), []);
});

test('Keys: every shortcut on the page is saved and read by the in-game menu', () => {
  const ids = all(read('renderer', 'keybinds-view.js'), /\{ id: '(\w+)', title/g).sort();
  const accepted = [.../for \(const name of \[([^\]]+)\]\) \{\s*const key = keys/.exec(read('main', 'install-ipc.cjs'))[1].matchAll(/'(\w+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(ids, accepted);
  const shortcuts = fs.readFileSync(require.resolve('../../../packages/game-installer/src/shortcuts.cjs'), 'utf8');
  const entries = Object.fromEntries([.../ENTRY = Object\.freeze\(\{([^}]+)\}/.exec(shortcuts)[1].matchAll(/(\w+): '(\w+)'/g)].map((match) => [match[1], match[2]]));
  assert.deepEqual(Object.keys(entries).sort(), ids);
  const menu = fs.readFileSync(path.join(__dirname, '../../../native/ingame-ui/src/settings.cpp'), 'utf8');
  for (const name of Object.values(entries)) assert.ok(menu.includes(`read_string(prefs, L"Keys", L"${name}"`), `the menu reads ${name}`);
});

test('the in-game menu and Fusion Engine use the same names for every setting', (context) => {
  const host = path.join(__dirname, '../../../delete when work is complete/component-sources/upscaling-runtime/OptiScaler/menu/optishade_menu_host.cpp');
  if (!fs.existsSync(host)) { context.skip('Fusion Engine\'s source isn\'t on this PC'); return; }
  const engine = fs.readFileSync(host, 'utf8');
  const at = engine.indexOf('__cdecl controlSet');
  const gets = new Set(all(engine.slice(0, at), /k == "([\w.]+)"/g));
  const sets = new Set(all(engine.slice(at), /k == "([\w.]+)"/g));
  const folder = path.join(__dirname, '../../../native/ingame-ui/src');
  const menu = fs.readdirSync(folder).filter((name) => name.endsWith('.cpp') || name === 'fusion_link.h').map((name) => fs.readFileSync(path.join(folder, name), 'utf8')).join('\n');
  const link = '(?:link(?:\\(\\))?|_link|host\\.fusion\\(\\))(?:\\.|->)';
  const asked = all(menu, new RegExp(`${link}get(?:_bool|_int|_float)?\\("([\\w.]+)"`, 'g'));
  const written = all(menu, new RegExp(`(?:${link}|_control->)set\\("([\\w.]+)"`, 'g'));
  assert.ok(asked.length > 60 && written.length > 25, `${asked.length} read, ${written.length} written`);
  assert.deepEqual(asked.filter((key) => !gets.has(key)), []);
  assert.deepEqual(written.filter((key) => !sets.has(key)), []);
});
