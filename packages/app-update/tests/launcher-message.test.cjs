'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { messagesFrom, fetchMessageFile, createLauncherMessages } = require('../src/message.cjs');

const now = new Date('2026-12-10T12:00:00Z');

test('only well-formed messages for this version and date are shown, at most three, as plain text', () => {
  const shown = messagesFrom({
    messages: [
      { id: 'vr-not-yet', level: 'warning', title: 'VR isn\'t recommended yet', text: 'Line one\r\nline two\u0007' },
      { id: 'Bad Id', title: 'no' },
      { id: 'no-title', text: 'x' },
      { id: 'vr-not-yet', title: 'the same id again' },
      { id: 'too-new', title: 'from later', fromVersion: '1.0.200' },
      { id: 'too-old', title: 'fixed by now', untilVersion: '1.0.110' },
      { id: 'ended', title: 'expired', expires: '2026-12-01' },
      { id: 'odd-level', level: 'shout', title: 'shown as info', expires: '2027-01-31' },
      { id: 'third', level: 'good', title: 'third' },
      { id: 'fourth', title: 'one too many' },
    ],
  }, { currentVersion: '1.0.113', now });
  assert.deepEqual(shown.map((message) => message.id), ['vr-not-yet', 'odd-level', 'third']);
  assert.equal(shown[0].text, 'Line one\nline two');
  assert.equal(shown[1].level, 'info');
  assert.equal(shown[0].from, '');
  assert.equal(messagesFrom({ messages: [{ id: 'x', title: 'x', from: 'From the OptiShade developer\n' }] }, { currentVersion: '1.0.113', now })[0].from, 'From the OptiShade developer');
  assert.deepEqual(messagesFrom(null, { currentVersion: '1.0.113', now }), []);
  assert.deepEqual(messagesFrom({ messages: 'no' }, { currentVersion: '1.0.113', now }), []);
});

test('a link only goes to OptiShade\'s own sites over https', () => {
  const links = messagesFrom({
    messages: [
      { id: 'a', title: 'a', link: { label: 'Read', url: 'https://github.com/GamingWithGravy/OptiShade/issues/1' } },
      { id: 'b', title: 'b', link: { url: 'http://github.com/x' } },
      { id: 'c', title: 'c', link: { url: 'https://evil.example/x' } },
      { id: 'd', title: 'd', link: { url: 'javascript:alert(1)' } },
      { id: 'e', title: 'e', link: { url: 'https://user:pw@github.com/x' } },
    ],
  }, { currentVersion: '1.0.113', now }).map((message) => message.link);
  assert.equal(links[0].url, 'https://github.com/GamingWithGravy/OptiShade/issues/1');
  assert.deepEqual(links.slice(1), [null, null]);
});

test('the file is only fetched from OptiShade\'s own repository', async () => {
  await assert.rejects(fetchMessageFile({ url: 'https://example.com/x.json', fetchImpl: async () => { throw new Error('should not be asked'); } }), /no message source/);
  const asked = [];
  const data = await fetchMessageFile({
    url: 'https://raw.githubusercontent.com/GamingWithGravy/OptiShade/main/launcher-message.json',
    fetchImpl: async (url) => { asked.push(url); return { ok: true, status: 200, text: async () => '{"messages":[]}' }; },
  });
  assert.deepEqual(data, { messages: [] });
  assert.equal(asked.length, 1);
  const missing = await fetchMessageFile({ url: 'https://raw.githubusercontent.com/GamingWithGravy/OptiShade/main/launcher-message.json', fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.deepEqual(missing, { messages: [] });
});

test('the last good message is kept on this PC and stays when GitHub can\'t be reached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optishade-message-'));
  try {
    const cacheFile = path.join(dir, 'launcher-message.json');
    const url = 'https://raw.githubusercontent.com/GamingWithGravy/OptiShade/main/launcher-message.json';
    const file = { messages: [{ id: 'vr-not-yet', level: 'warning', title: 'VR', link: { label: 'More', url: 'https://github.com/GamingWithGravy/OptiShade' } }] };
    const online = createLauncherMessages({ cacheFile, currentVersion: '1.0.113', url, fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(file) }) });
    assert.deepEqual(await online.readKept(), []);
    assert.equal((await online.refresh())[0].id, 'vr-not-yet');
    assert.equal(online.linkFor('vr-not-yet'), 'https://github.com/GamingWithGravy/OptiShade');
    assert.equal(online.linkFor('not-shown'), null);

    const offline = createLauncherMessages({ cacheFile, currentVersion: '1.0.113', url, fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal((await offline.readKept())[0].title, 'VR');
    await assert.rejects(offline.refresh());
    assert.equal(offline.shown()[0].id, 'vr-not-yet');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the message file in this repository is valid and shows', () => {
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'launcher-message.json'), 'utf8'));
  const shown = messagesFrom(file, { currentVersion: require('../../../package.json').version, now });
  assert.ok(shown.length >= 1);
});
