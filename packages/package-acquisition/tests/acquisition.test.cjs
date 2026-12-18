'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const acquisition = require('../src/index.cjs');

const workspaceRoot = path.resolve(__dirname, '..', '..', '..');
const fixtureRoot = path.join(__dirname, '..', 'fixtures', 'core-synthetic');
const resultsRoot = path.join(workspaceRoot, 'delete when work is complete', 'test-results');

async function makeWorkspace(t) {
  await fs.mkdir(resultsRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(resultsRoot, 'package-acquisition-'));
  const relative = path.relative(workspaceRoot, root);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  t.after(async () => {
    const cleanupRelative = path.relative(resultsRoot, root);
    if (!cleanupRelative || cleanupRelative === '..' || cleanupRelative.startsWith(`..${path.sep}`) || path.isAbsolute(cleanupRelative)) {
      throw new Error('Refusing to remove a package test directory outside test-results.');
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

async function copiedFixture(root) {
  const sourcePath = path.join(root, 'source');
  await fs.cp(fixtureRoot, sourcePath, { recursive: true });
  return sourcePath;
}

test('local Core package folder validates hashes and reports authenticity separately', async (t) => {
  const root = await makeWorkspace(t);
  const sourcePath = await copiedFixture(root);
  const inspected = await acquisition.inspectPackageDirectory({ sourcePath, expectedPackageId: 'core' });

  assert.equal(inspected.report.integrity, 'manifest-hashes-matched');
  assert.equal(inspected.report.authenticity, 'unverified-local-import');
  assert.equal(inspected.report.signatureStatus, 'not-checked');
  assert.equal(inspected.report.installEligibility, 'sandbox-only');
  assert.equal(inspected.manifest.provenance.verified, false);
  assert.equal(inspected.manifest.license.status, 'review-required');
});

test('verified package stages to E: workspace cache and survives selected-package reread', async (t) => {
  const root = await makeWorkspace(t);
  const sourcePath = await copiedFixture(root);
  const stagingRoot = path.join(root, 'staging');
  const staged = await acquisition.stagePackage({ sourcePath, stagingRoot, expectedPackageId: 'core' });
  const selected = await acquisition.readSelectedPackage({ stagingRoot, expectedPackageId: 'core' });

  assert.equal(staged.stageStatus, 'staged-and-reverified');
  assert.equal(selected.report.packageDigest, staged.packageDigest);
  assert.equal(selected.payloads['OptiShade/Core/foundation.fixture'].toString('utf8'), 'synthetic fixture: OptiShade Core foundation\n');
});

test('package source rejects a different drive and undeclared files', async (t) => {
  const root = await makeWorkspace(t);
  await assert.rejects(
    acquisition.inspectPackageDirectory({ sourcePath: 'C:\\not-a-package', expectedPackageId: 'core' }),
    /E: drive/i,
  );
  const sourcePath = await copiedFixture(root);
  await fs.writeFile(path.join(sourcePath, 'unexpected.txt'), 'extra');
  await assert.rejects(acquisition.inspectPackageDirectory({ sourcePath, expectedPackageId: 'core' }), /undeclared file/i);
});

test('package manifest and payload path tampering is rejected before staging', async (t) => {
  const root = await makeWorkspace(t);
  const sourcePath = await copiedFixture(root);
  const payloadPath = path.join(sourcePath, 'payload', 'OptiShade', 'Core', 'foundation.fixture');
  await fs.appendFile(payloadPath, 'tampered');
  await assert.rejects(acquisition.inspectPackageDirectory({ sourcePath, expectedPackageId: 'core' }), /size does not match/i);

  const sourcePath2 = path.join(root, 'source-traversal');
  await fs.cp(fixtureRoot, sourcePath2, { recursive: true });
  const manifestPath = path.join(sourcePath2, 'manifest.json');
  const descriptor = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  descriptor.manifest.files[0].path = '../outside.fixture';
  await fs.writeFile(manifestPath, JSON.stringify(descriptor));
  await assert.rejects(acquisition.inspectPackageDirectory({ sourcePath: sourcePath2, expectedPackageId: 'core' }), /unsafe relative path/i);
});

test('staging rejects a package that no longer matches its reviewed digest', async (t) => {
  const root = await makeWorkspace(t);
  const sourcePath = await copiedFixture(root);
  const stagingRoot = path.join(root, 'staging');
  await assert.rejects(acquisition.stagePackage({
    sourcePath,
    stagingRoot,
    expectedPackageId: 'core',
    expectedPackageDigest: '0'.repeat(64),
  }), /changed after review/i);
  await assert.rejects(fs.access(path.join(stagingRoot, 'selected-core.json')), { code: 'ENOENT' });
});

function signedChannelFixture(keyPair) {
  const channel = {
    schemaVersion: 1,
    channelId: 'core-stable',
    sequence: 17,
    publishedUtc: '2026-11-16T12:00:00Z',
    packages: [{
      packageId: 'core',
      version: '1.2.3',
      bytes: 2048,
      sha256: 'a'.repeat(64),
      url: 'https://packages.example.test/core-1.2.3.tar',
    }],
  };
  const payload = Buffer.from(JSON.stringify(channel));
  const envelope = {
    formatId: 'optishade-signed-channel',
    formatVersion: 1,
    keyId: 'test-release-1',
    payload: payload.toString('base64'),
    signature: crypto.sign(null, payload, keyPair.privateKey).toString('base64'),
  };
  return { channel, payload, envelope, envelopeBytes: Buffer.from(JSON.stringify(envelope)) };
}

test('signed channel accepts only a valid Ed25519 signature from a pinned key', () => {
  const keyPair = crypto.generateKeyPairSync('ed25519');
  const fixture = signedChannelFixture(keyPair);
  const verified = acquisition.verifySignedChannelEnvelope({
    envelopeBytes: fixture.envelopeBytes,
    trustedKeys: { 'test-release-1': keyPair.publicKey },
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
  });

  assert.deepEqual(verified.channel, fixture.channel);
  assert.equal(verified.report.signatureStatus, 'valid');
  assert.equal(verified.report.keyId, 'test-release-1');
  assert.equal(verified.report.packagePayloadStatus, 'not-downloaded');
});

test('signed channel rejects unknown keys, altered payloads, and host substitutions', () => {
  const keyPair = crypto.generateKeyPairSync('ed25519');
  const fixture = signedChannelFixture(keyPair);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: fixture.envelopeBytes,
    trustedKeys: {},
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
  }), /key is not trusted/i);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: fixture.envelopeBytes,
    trustedKeys: { 'test-release-1': keyPair.privateKey },
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
  }), /private keys cannot/i);

  const changedEnvelope = { ...fixture.envelope, payload: Buffer.from(JSON.stringify({ ...fixture.channel, channelId: 'other' })).toString('base64') };
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: Buffer.from(JSON.stringify(changedEnvelope)),
    trustedKeys: { 'test-release-1': keyPair.publicKey },
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
  }), /signature is invalid/i);

  const wrongHostChannel = { ...fixture.channel, packages: [{ ...fixture.channel.packages[0], url: 'https://elsewhere.example.test/core.tar' }] };
  const wrongHostPayload = Buffer.from(JSON.stringify(wrongHostChannel));
  const wrongHostEnvelope = {
    ...fixture.envelope,
    payload: wrongHostPayload.toString('base64'),
    signature: crypto.sign(null, wrongHostPayload, keyPair.privateKey).toString('base64'),
  };
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: Buffer.from(JSON.stringify(wrongHostEnvelope)),
    trustedKeys: { 'test-release-1': keyPair.publicKey },
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
  }), /approved HTTPS host/i);
});

test('signed channel rejects wrong channel ids and malformed envelopes', () => {
  const keyPair = crypto.generateKeyPairSync('ed25519');
  const fixture = signedChannelFixture(keyPair);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: fixture.envelopeBytes,
    trustedKeys: { 'test-release-1': keyPair.publicKey },
    expectedChannelId: 'image-effects-stable',
    allowedHosts: ['packages.example.test'],
  }), /does not match/i);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({
    envelopeBytes: fixture.envelopeBytes,
    trustedKeys: { 'test-release-1': keyPair.publicKey },
    expectedChannelId: 'core-stable',
    allowedHosts: ['packages.example.test'],
    minimumSequence: 18,
  }), /older than the locally accepted sequence/i);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({ envelopeBytes: Buffer.from('{not json'), trustedKeys: {} }), /not valid UTF-8 JSON/i);
  assert.throws(() => acquisition.verifySignedChannelEnvelope({ envelopeBytes: Buffer.alloc(4 * 1024 * 1024 + 1), trustedKeys: {} }), /size limit/i);
});
