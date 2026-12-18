'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { uploadLogPackage, checkRelay } = require('../src/upload.cjs');

const root = path.join(__dirname, '..', '..', '..', 'delete when work is complete', 'test-results', 'upload');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// A relay on this PC that keeps reports the way OptiShade's diagnostics service does, and can fail on cue.
function relay({ failPartOnce = null, dropAfterParts = null } = {}) {
  const reports = new Map();
  const calls = [];
  let failed = false;
  let partsSeen = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      calls.push(`${req.method} ${req.url}`);
      const auth = (report) => req.headers.authorization === `Bearer ${report.pass}`;
      if (req.method === 'POST' && req.url === '/v1/reports') {
        const meta = JSON.parse(body.toString());
        if (meta.schema !== 1 || !Array.isArray(meta.partSha256) || meta.partSha256.length !== meta.parts) return send(400, { error: 'bad_request', message: 'bad' });
        const id = `r${reports.size + 1}`;
        reports.set(id, { meta, pass: `pass-${id}`, parts: new Map(), complete: false });
        return send(201, { reportId: id, uploadPass: `pass-${id}`, expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
      }
      const match = /^\/v1\/reports\/([^/]+)(?:\/(parts)\/(\d+)|\/(complete))?$/.exec(req.url);
      const report = match && reports.get(match[1]);
      if (!report) return send(404, { error: 'not_found', message: 'No such report.' });
      if (!auth(report)) return send(401, { error: 'unauthorised', message: 'Wrong pass.' });
      if (req.method === 'GET' && !match[2] && !match[4]) return send(200, { parts: [...report.parts.keys()].map((part) => ({ part, state: 'verified' })) });
      if (req.method === 'PUT' && match[2]) {
        const n = Number(match[3]);
        if (failPartOnce === n && !failed) { failed = true; return send(503, { error: 'busy', message: 'Try again.' }); }
        if (dropAfterParts !== null && partsSeen >= dropAfterParts) { req.socket.destroy(); return undefined; }
        if (sha(body) !== req.headers['x-part-sha256'] || sha(body) !== report.meta.partSha256[n]) return send(409, { error: 'part_hash_mismatch', message: 'Hash.' });
        report.parts.set(n, body);
        partsSeen += 1;
        return send(200, { part: n, state: 'verified' });
      }
      if (req.method === 'POST' && match[4]) {
        if (report.parts.size !== report.meta.parts) return send(409, { error: 'report_incomplete', message: 'Parts missing.' });
        const whole = Buffer.concat([...Array(report.meta.parts).keys()].map((n) => report.parts.get(n)));
        if (sha(whole) !== report.meta.sha256) return send(409, { error: 'bad_hash', message: 'Whole hash.' });
        report.complete = true;
        return send(200, { complete: true });
      }
      return send(405, { error: 'method', message: 'No.' });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, reports, calls, close: () => new Promise((done) => server.close(done)) })));
}

function zipFile(name, bytes) {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(fs.mkdtempSync(path.join(root, 'run-')), name);
  fs.writeFileSync(file, crypto.randomBytes(bytes));
  return file;
}

test('logs go to the relay in checked parts, and the relay confirms the whole report', async () => {
  const mock = await relay({ failPartOnce: 1 });
  try {
    const file = zipFile('logs.zip', 250_000);
    const steps = [];
    const result = await uploadLogPackage({ file, description: 'Crashed on landing.', game: 'MSFS 2024', version: '1.0.138', relay: mock.url, partBytes: 100_000, wait: async () => {}, onProgress: (sent, total, stage) => steps.push(stage) });
    const report = mock.reports.get(result.reportId);
    assert.equal(report.complete, true);
    assert.equal(report.meta.parts, 3);
    assert.equal(report.meta.description, 'Crashed on landing.');
    assert.equal(report.meta.client, 'OptiShade 1.0.138');
    assert.deepEqual(Buffer.concat([0, 1, 2].map((n) => report.parts.get(n))), fs.readFileSync(file), 'every byte arrived, in order');
    assert.ok(steps.includes('sending') && steps.at(-1) === 'done');
    // Sent again: nothing goes, the same number comes back.
    const calls = mock.calls.length;
    const again = await uploadLogPackage({ file, relay: mock.url, partBytes: 100_000 });
    assert.equal(again.reportId, result.reportId);
    assert.equal(again.already, true);
    assert.equal(mock.calls.length, calls);
  } finally { await mock.close(); }
});

test('a send that stops carries on where it stopped', async () => {
  const mock = await relay({ dropAfterParts: 1 });
  const file = zipFile('logs.zip', 250_000);
  try {
    await assert.rejects(uploadLogPackage({ file, relay: mock.url, partBytes: 100_000, wait: async () => {} }), /couldn't be reached|answered/);
  } finally { await mock.close(); }
  // Same relay state, new server process: the report and its first part are still there.
  const mock2 = await relay();
  mock2.reports.set('r1', [...mock.reports.values()][0]);
  try {
    const result = await uploadLogPackage({ file, relay: mock2.url, partBytes: 100_000, wait: async () => {} });
    assert.equal(result.reportId, 'r1');
    assert.equal(result.resumed, true);
    assert.equal(mock2.calls.filter((call) => call.startsWith('PUT')).length, 2, 'only the parts not stored yet');
    assert.equal(mock2.reports.get('r1').complete, true);
  } finally { await mock2.close(); }
});

test('only HTTPS, apart from this PC itself', () => {
  assert.throws(() => checkRelay('http://example.com'), /HTTPS/);
  assert.equal(checkRelay('https://optishade-diagnostics.optishadedev.workers.dev/'), 'https://optishade-diagnostics.optishadedev.workers.dev');
  assert.equal(checkRelay('http://127.0.0.1:9000'), 'http://127.0.0.1:9000');
});
