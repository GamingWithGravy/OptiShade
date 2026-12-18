'use strict';

// Windows' tar.exe can't open paths with letters outside the older code page; win-tar never gives it one.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { unpack, pack, TAR } = require('../src/index.cjs');

const skip = !fs.existsSync(TAR) && 'Windows\' tar.exe isn\'t on this PC';

test('packs and unpacks in folders named in Chinese, Cyrillic, Polish and German, with spaces', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-tar-'));
  try {
    const user = path.join(root, '张伟 Иван Łukasz Jürgen');
    const from = path.join(user, 'Quelle');
    fs.mkdirSync(path.join(from, 'OptiShade', 'Größe'), { recursive: true });
    fs.writeFileSync(path.join(from, 'OptiShade', 'a.txt'), 'a');
    fs.writeFileSync(path.join(from, 'OptiShade', 'Größe', 'b.txt'), 'b');
    const zip = path.join(user, 'Загрузки', 'update.zip');
    fs.mkdirSync(path.dirname(zip), { recursive: true });
    pack({ from, zip });
    assert.equal(fs.readFileSync(zip).subarray(0, 2).toString('latin1'), 'PK', 'a zip file');

    const into = path.join(user, 'AppData', 'Local', 'Temp', 'Aktualisierung');
    unpack({ zip, into });
    assert.equal(fs.readFileSync(path.join(into, 'OptiShade', 'Größe', 'b.txt'), 'utf8'), 'b');

    const one = path.join(user, 'eins');
    unpack({ zip, into: one, entries: ['OptiShade/a.txt'] });
    assert.deepEqual(fs.readdirSync(path.join(one, 'OptiShade')), ['a.txt']);

    assert.throws(() => unpack({ zip: path.join(user, 'missing.zip'), into: one }), /ENOENT/);
    fs.writeFileSync(path.join(user, 'not a zip.zip'), 'nothing');
    assert.throws(() => unpack({ zip: path.join(user, 'not a zip.zip'), into: one }), /couldn't be unpacked/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
