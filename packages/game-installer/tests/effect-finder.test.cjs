'use strict';

// Missing effects: found by name and by the look's technique, fetched with only what they need, checked, and taken out again.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { findEffects, fetchEffects, foundPacks, missingHeaders, readCatalogue, gitHash } = require('../src/effect-finder.cjs');
const { readEffectsInventory } = require('../src/effects-inventory.cjs');
const { removeFromLibrary } = require('../src/effects-library.cjs');
const { gameProcesses, readProcessList } = require('../src/game-process.cjs');
const { choicesFrom, pairsFrom } = require('../src/nvidia-settings.cjs');

const COMMIT = 'c'.repeat(40);
const FILES = {
  'https://github.com/one/shaders': {
    'Shaders/Glow.fx': '#include "ReShade.fxh"\n#include "Lib/glow.fxh"\n// #include "not-this.fxh"\n#define PIC "dirt.png"\ntexture t < source = PIC; >;\ntechnique Glow { }\n',
    'Shaders/Lib/glow.fxh': '#include "deeper.fxh"\n',
    'Shaders/Lib/deeper.fxh': 'float a;\n',
    'Textures/dirt.png': 'picture',
    'Shaders/Unrelated.fx': 'technique Unrelated { }\n',
  },
  'https://github.com/two/fx': {
    'Glow.fx': 'technique OtherGlow { }\n',
    'Shaders/Broken.fx': 'technique Broken { }\n',
    'Shaders/Far.fx': '#include "deeper.fxh"\n#include "nowhere.fxh"\ntechnique Far { }\n',
  },
};

function catalogue() {
  return Object.entries(FILES).map(([repository, files], index) => ({
    id: ['one-shaders', 'two-fx'][index], author: ['One', 'Two'][index], repository, commit: COMMIT,
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, gitHash(Buffer.from(text))])),
  }));
}

function server(calls, change = {}) {
  return async (url) => {
    calls.push(url);
    const match = new RegExp(`^https://raw.githubusercontent.com/([^/]+/[^/]+)/${COMMIT}/(.+)$`).exec(url);
    const text = change[match[2]] ?? FILES[`https://github.com/${match[1]}`]?.[decodeURIComponent(match[2])];
    if (text === undefined) return { ok: false, status: 404 };
    return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(text) };
  };
}

function place() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-finder-'));
  const pack = path.join(dir, 'runtimes', 'effect-packs', 'standard');
  fs.mkdirSync(path.join(pack, 'Shaders'), { recursive: true });
  const files = { 'Shaders/ReShade.fxh': 'shared', 'Shaders/Standard.fx': 'technique Standard { }' };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(pack, name), text);
  fs.writeFileSync(path.join(pack, 'files.json'), JSON.stringify({ id: 'standard', files: Object.entries(files).map(([name, text]) => ({ path: name, size: text.length, sha256: crypto.createHash('sha256').update(text).digest('hex') })) }));
  return { dir, runtimesDir: path.join(dir, 'runtimes'), libraryDir: path.join(dir, 'library') };
}

test('an effect is fetched with the headers and textures it needs, and nothing else', async () => {
  const at = place();
  const calls = [];
  const found = await findEffects({ missing: [{ file: 'glow.fx', techniques: ['Glow'] }, { file: 'Paid.fx' }], runtimesDir: at.runtimesDir, catalogue: catalogue() });
  const result = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server(calls) });
  assert.deepEqual(result.added.map((item) => [item.file, item.from, item.files, item.needs]), [['glow.fx', 'Effects by One', 4, []]]);
  assert.deepEqual(result.failed, [{ file: 'Paid.fx', reason: 'not in any free collection OptiShade knows', notInCollections: true }]);
  for (const name of ['Shaders/Found/one-shaders/Glow.fx', 'Shaders/Found/one-shaders/Lib/glow.fxh', 'Shaders/Found/one-shaders/Lib/deeper.fxh', 'Textures/Found/one-shaders/dirt.png', 'Shaders/ReShade.fxh']) assert.ok(fs.existsSync(path.join(at.libraryDir, name)), name);
  assert.ok(!calls.some((url) => /Unrelated|not-this|ReShade/.test(url)));
  const [pack] = await foundPacks(at.libraryDir);
  assert.deepEqual([pack.id, pack.name, pack.files.length], ['found-one-shaders', 'Effects by One', 4]);
  // Taken out again, without touching anything else.
  fs.writeFileSync(path.join(at.libraryDir, 'Shaders', 'mine.fx'), 'mine');
  assert.equal((await removeFromLibrary(at.libraryDir, pack.id)).removed, 4);
  assert.ok(!fs.existsSync(path.join(at.libraryDir, 'Shaders', 'Found')));
  assert.ok(fs.existsSync(path.join(at.libraryDir, 'Shaders', 'mine.fx')) && fs.existsSync(path.join(at.libraryDir, 'Shaders', 'ReShade.fxh')));
});

test('two collections with an effect of that name: the one with the look\'s technique', async () => {
  const at = place();
  const found = await findEffects({ missing: [{ file: 'Glow.fx', techniques: ['OtherGlow'] }], runtimesDir: at.runtimesDir, catalogue: catalogue() });
  assert.equal(found[0].places.length, 2);
  const result = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([]) });
  assert.equal(result.added[0].from, 'Effects by Two');
});

test('a changed file is refused, an effect that failed leaves nothing, and trying again works', async () => {
  const at = place();
  const found = await findEffects({ missing: [{ file: 'Broken.fx' }, { file: 'Glow.fx' }], runtimesDir: at.runtimesDir, catalogue: catalogue() });
  const first = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([], { 'Shaders/Broken.fx': 'something else', 'Shaders/Lib/deeper.fxh': 'changed' }) });
  assert.equal(first.added.length, 0);
  assert.match(first.failed.find((item) => item.file === 'Broken.fx').reason, /isn't the version OptiShade knows/);
  assert.ok(!fs.existsSync(path.join(at.libraryDir, 'Shaders', 'Found')));
  const second = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([]) });
  assert.deepEqual(second.added.map((item) => item.file), ['Broken.fx', 'Glow.fx']);
});

test('a header of another collection is fetched too, and one that is nowhere is named', async () => {
  const at = place();
  const found = await findEffects({ missing: [{ file: 'Far.fx' }], runtimesDir: at.runtimesDir, catalogue: catalogue() });
  const result = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([]) });
  assert.deepEqual(result.added[0].needs, ['nowhere.fxh']);
  assert.ok(fs.existsSync(path.join(at.libraryDir, 'Shaders', 'Found', 'one-shaders', 'Lib', 'deeper.fxh')));
  assert.deepEqual(missingHeaders([{ reason: "Far.fx(1, 10): preprocessor error: could not open included file 'sub/nowhere.fxh'" }, { reason: 'Other.fx(2, 1): error X3000' }]), ['nowhere.fxh']);
});

test('an effect of one of OptiShade\'s own packs comes from that pack', async () => {
  const at = place();
  const found = await findEffects({ missing: [{ file: 'Standard.fx' }], runtimesDir: at.runtimesDir, catalogue: catalogue() });
  assert.equal(found[0].pack, 'standard');
  const result = await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([]) });
  assert.deepEqual([result.added.length, result.added[0].pack], [1, 'standard']);
});

test('what the tester\'s look needed is known, and the inventory has it afterwards', async () => {
  const sources = await readCatalogue();
  for (const file of ['AdaptiveSharpen.fx', 'AmbientLight.fx']) assert.ok((await findEffects({ missing: [{ file }], runtimesDir: path.join(os.tmpdir(), 'none'), catalogue: sources }))[0].places.length, file);
  assert.ok(sources.every((source) => /^[0-9a-f]{40}$/.test(source.commit) && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(source.repository)));
  assert.ok(sources.every((source) => Object.entries(source.files).every(([name, hash]) => /^[0-9a-f]{40}$/.test(hash) && !name.split('/').includes('..'))));
  const at = place();
  const exeDir = path.join(at.dir, 'game');
  fs.mkdirSync(path.join(exeDir, 'OptiShade', 'Looks'), { recursive: true });
  fs.writeFileSync(path.join(exeDir, 'OptiShade', 'Looks', 'A.ini'), 'Techniques=OtherGlow@Glow.fx,Standard@Standard.fx\r\n');
  const before = await readEffectsInventory({ exeDir, receipt: { files: [] }, libraryDir: at.libraryDir });
  const gone = before.usedByLooks.filter((item) => item.from === 'missing');
  assert.deepEqual(gone.map((item) => [item.file, item.techniques]), [['Glow.fx', ['OtherGlow']], ['Standard.fx', ['Standard']]]);
  const found = await findEffects({ missing: gone, runtimesDir: at.runtimesDir, catalogue: catalogue() });
  await fetchEffects({ found, ...at, catalogue: catalogue(), fetchImpl: server([]) });
  const after = await readEffectsInventory({ exeDir, receipt: { files: [] }, libraryDir: at.libraryDir });
  assert.equal(after.usedByLooks.filter((item) => item.from === 'missing').length, 0);
  assert.equal(after.usedByLooks.find((item) => item.file === 'Glow.fx').detail, 'Effects by Two');
});

test('a game that has ended but is still in Windows\' list isn\'t running', async () => {
  const line = (name, pid, memory) => `"${name}","${pid}","Console","1","${memory}"`;
  const list = (text) => readProcessList(text, 'X-Plane.exe');
  assert.deepEqual(list(line('X-Plane.exe', 4120, '8 K')), [{ pid: 4120, kb: 8, ended: true }]);
  // German and Finnish Windows write thousands with a point or a space.
  for (const memory of ['5,943,212 K', '5.943.212 K', '5\u00a0943\u00a0212 kt']) assert.deepEqual(list(line('X-Plane.exe', 1, memory)), [{ pid: 1, kb: 5943212, ended: false }]);
  assert.deepEqual(list('INFO: No tasks are running which match the specified criteria.'), []);
  assert.deepEqual(list(line('X-Plane.exe', 1, 'N/A')).map((item) => item.ended), [false]);
  const both = await gameProcesses('E:\\X-Plane 12\\X-Plane.exe', (_file, _args, _options, done) => done(null, `${line('X-Plane.exe', 1, '12 K')}\r\n${line('X-Plane.exe', 2, '900,000 K')}\r\n`));
  assert.deepEqual(both.map((item) => item.ended), [true, false]);
});

test('NVIDIA frame generation preset C can be read and saved', () => {
  const own = (value) => ({ own: true, value });
  assert.equal(choicesFrom({ fgOverride: own(1), fgPreset: own(3) }).fg, 'C');
  assert.equal(choicesFrom({ fgOverride: own(1), fgPreset: own(4) }).fg, 'other:4');
  assert.deepEqual(pairsFrom({ fg: 'C' }, { fg: 'default' }), [['fgOverride', '1'], ['fgPreset', '3']]);
});
