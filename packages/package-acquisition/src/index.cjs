'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeRelativePath, validateComponentManifest } = require('@optishade/fusion-engine');

const FORMAT_ID = 'optishade-component-package';
const FORMAT_VERSION = 1;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_CHANNEL_ENVELOPE_BYTES = 4 * 1024 * 1024;
const MAX_CHANNEL_PAYLOAD_BYTES = 3 * 1024 * 1024;
const MAX_FILES = 2048;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function assertEPath(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new TypeError(`${label} must be an absolute local path.`);
  const absolute = path.resolve(value);
  if (process.platform === 'win32' && path.parse(absolute).root.toLowerCase() !== 'e:\\') {
    throw new Error(`${label} must remain on the E: drive.`);
  }
  return absolute;
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function exactKeys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  const missing = allowed.filter((key) => !Object.hasOwn(value, key));
  if (extra.length || missing.length) throw new Error(`${label} has unsupported fields.`);
}

function decodeBase64(value, label) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(`${label} must be canonical base64.`);
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error(`${label} must be canonical base64.`);
  return bytes;
}

function validateSignedChannelPayload(payload, { expectedChannelId, allowedHosts, minimumSequence } = {}) {
  exactKeys(payload, ['schemaVersion', 'channelId', 'sequence', 'publishedUtc', 'packages'], 'Signed channel payload');
  if (payload.schemaVersion !== 1) throw new Error('Signed channel schema is not supported.');
  if (typeof payload.channelId !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(payload.channelId)) throw new Error('Signed channel id is invalid.');
  if (expectedChannelId && payload.channelId !== expectedChannelId) throw new Error('Signed channel id does not match the requested channel.');
  if (!Number.isSafeInteger(payload.sequence) || payload.sequence < 1) throw new Error('Signed channel sequence is invalid.');
  if (minimumSequence != null && (!Number.isSafeInteger(minimumSequence) || minimumSequence < 1)) throw new TypeError('A valid minimum channel sequence is required.');
  if (minimumSequence != null && payload.sequence < minimumSequence) throw new Error('Signed channel sequence is older than the locally accepted sequence.');
  if (typeof payload.publishedUtc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(payload.publishedUtc) || !Number.isFinite(Date.parse(payload.publishedUtc))) {
    throw new Error('Signed channel publication time is invalid.');
  }
  if (!Array.isArray(payload.packages) || payload.packages.length < 1 || payload.packages.length > 64) throw new Error('Signed channel package list is invalid.');

  const hosts = new Set((Array.isArray(allowedHosts) ? allowedHosts : []).map((host) => String(host).toLowerCase()));
  const ids = new Set();
  for (const item of payload.packages) {
    exactKeys(item, ['packageId', 'version', 'bytes', 'sha256', 'url'], 'Signed package record');
    if (typeof item.packageId !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(item.packageId)) throw new Error('Signed package id is invalid.');
    if (ids.has(item.packageId)) throw new Error('Signed channel contains a duplicate package id.');
    ids.add(item.packageId);
    if (typeof item.version !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(item.version)) throw new Error('Signed package version is invalid.');
    if (!Number.isSafeInteger(item.bytes) || item.bytes < 1 || item.bytes > MAX_TOTAL_BYTES) throw new Error('Signed package size is invalid.');
    if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)) throw new Error('Signed package SHA-256 is invalid.');
    let url;
    try { url = new URL(item.url); } catch { throw new Error('Signed package URL is invalid.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || url.hash || !hosts.has(url.hostname.toLowerCase())) {
      throw new Error('Signed package URL is outside the approved HTTPS host list.');
    }
  }
  return structuredClone(payload);
}

function verifySignedChannelEnvelope({ envelopeBytes, trustedKeys, expectedChannelId, allowedHosts, minimumSequence } = {}) {
  if (!Buffer.isBuffer(envelopeBytes) && !(envelopeBytes instanceof Uint8Array)) throw new TypeError('Signed channel envelope bytes are required.');
  const bytes = Buffer.from(envelopeBytes);
  if (bytes.length < 1 || bytes.length > MAX_CHANNEL_ENVELOPE_BYTES) throw new Error('Signed channel envelope exceeds the size limit.');

  let envelope;
  try { envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('Signed channel envelope is not valid UTF-8 JSON.'); }
  exactKeys(envelope, ['formatId', 'formatVersion', 'keyId', 'payload', 'signature'], 'Signed channel envelope');
  if (envelope.formatId !== 'optishade-signed-channel' || envelope.formatVersion !== 1) throw new Error('Signed channel envelope format is not supported.');
  if (typeof envelope.keyId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(envelope.keyId)) throw new Error('Signed channel key id is invalid.');

  const keyValue = trustedKeys instanceof Map ? trustedKeys.get(envelope.keyId) : trustedKeys?.[envelope.keyId];
  if (!keyValue) throw new Error(`Signed channel key is not trusted: ${envelope.keyId}.`);
  let publicKey;
  if (keyValue instanceof crypto.KeyObject) {
    if (keyValue.type !== 'public') throw new Error('Private keys cannot be used as signed channel trust keys.');
    publicKey = keyValue;
  } else if (typeof keyValue === 'string' && keyValue.includes('-----BEGIN PUBLIC KEY-----')) {
    publicKey = crypto.createPublicKey(keyValue);
  } else {
    throw new Error('Signed channel trust keys must be public-key material only.');
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('Signed channel trust key must use Ed25519.');

  const payloadBytes = decodeBase64(envelope.payload, 'Signed channel payload');
  if (payloadBytes.length < 1 || payloadBytes.length > MAX_CHANNEL_PAYLOAD_BYTES) throw new Error('Signed channel payload exceeds the size limit.');
  const signature = decodeBase64(envelope.signature, 'Signed channel signature');
  if (signature.length !== 64 || !crypto.verify(null, payloadBytes, publicKey, signature)) throw new Error('Signed channel signature is invalid.');

  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes)); }
  catch { throw new Error('Signed channel payload is not valid UTF-8 JSON.'); }
  const channel = validateSignedChannelPayload(payload, { expectedChannelId, allowedHosts, minimumSequence });
  return Object.freeze({
    channel,
    report: Object.freeze({
      signatureStatus: 'valid',
      keyId: envelope.keyId,
      packageCount: channel.packages.length,
      packagePayloadStatus: 'not-downloaded',
      authenticity: 'trusted-signature-valid',
    }),
  });
}

async function ensureDirectoryTree(absolutePath) {
  const target = assertEPath(absolutePath, 'Package staging root');
  const volumeRoot = path.parse(target).root;
  if (target.toLowerCase() === volumeRoot.toLowerCase()) throw new Error('Package staging cannot use the E: drive root.');
  let current = volumeRoot;
  for (const segment of path.relative(volumeRoot, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try { await fs.mkdir(current); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Package staging path contains a link or non-directory: ${current}`);
    const real = await fs.realpath(current);
    if (!isWithin(volumeRoot, real)) throw new Error('Package staging path resolved outside E:.');
  }
  return target;
}

async function assertPlainTree(rootPath, expectedEntries) {
  const foundFiles = [];
  async function walk(currentPath, relativePath = '') {
    const children = await fs.readdir(currentPath, { withFileTypes: true });
    for (const child of children) {
      const childRelative = relativePath ? `${relativePath}/${child.name}` : child.name;
      const childPath = path.join(currentPath, child.name);
      const stat = await fs.lstat(childPath);
      if (stat.isSymbolicLink()) throw new Error(`Package folders cannot contain symbolic links: ${childRelative}`);
      if (stat.isDirectory()) {
        if (!expectedEntries.directories.has(childRelative.toLowerCase())) throw new Error(`Package contains an undeclared directory: ${childRelative}`);
        await walk(childPath, childRelative);
      } else if (stat.isFile()) {
        if (!expectedEntries.files.has(childRelative.toLowerCase())) throw new Error(`Package contains an undeclared file: ${childRelative}`);
        foundFiles.push(childRelative);
      } else {
        throw new Error(`Package contains an unsupported filesystem entry: ${childRelative}`);
      }
    }
  }
  await walk(rootPath);
  if (foundFiles.length !== expectedEntries.files.size) throw new Error('Package is missing one or more declared files.');
  return foundFiles;
}

function packageStructure(manifest) {
  const files = new Set(['manifest.json']);
  const directories = new Set(['payload']);
  for (const entry of manifest.files) {
    const normalized = normalizeRelativePath(entry.path);
    if (!normalized) throw new Error(`Unsafe package target path: ${String(entry.path)}`);
    const segments = normalized.split('/');
    let relative = 'payload';
    for (const segment of segments.slice(0, -1)) {
      relative = `${relative}/${segment}`;
      directories.add(relative.toLowerCase());
    }
    files.add(`payload/${normalized}`.toLowerCase());
  }
  return { files, directories };
}

function validateDescriptor(descriptor, expectedPackageId) {
  exactKeys(descriptor, ['formatId', 'formatVersion', 'manifest'], 'Package descriptor');
  if (descriptor.formatId !== FORMAT_ID || descriptor.formatVersion !== FORMAT_VERSION) throw new Error('This package format is not supported.');
  const manifestResult = validateComponentManifest(descriptor.manifest);
  if (!manifestResult.valid) throw new Error(`Component manifest rejected: ${manifestResult.errors.join('; ')}`);
  if (descriptor.manifest.id !== expectedPackageId) throw new Error(`Expected the ${expectedPackageId} component package.`);
  if (!descriptor.manifest.supportedGameIds.includes('msfs24')) throw new Error('The package does not declare Flight Simulator 2024 support.');
  return structuredClone(descriptor.manifest);
}

async function inspectPackageDirectory({ sourcePath, expectedPackageId = 'core' } = {}) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(expectedPackageId)) throw new TypeError('A safe package id is required.');
  const sourceRoot = assertEPath(sourcePath, 'Package source folder');
  const rootStat = await fs.lstat(sourceRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Choose a real package folder, not a link or file.');
  const sourceRealPath = await fs.realpath(sourceRoot);
  if (sourceRealPath !== sourceRoot) throw new Error('Package source folder must not resolve through a link.');

  const manifestPath = path.join(sourceRoot, 'manifest.json');
  const manifestStat = await fs.lstat(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile() || manifestStat.size > MAX_MANIFEST_BYTES) throw new Error('Package manifest is missing, linked, or too large.');
  const manifestBytes = await fs.readFile(manifestPath);
  let descriptor;
  try { descriptor = JSON.parse(manifestBytes.toString('utf8')); }
  catch { throw new Error('Package manifest is not valid UTF-8 JSON.'); }
  const manifest = validateDescriptor(descriptor, expectedPackageId);
  if (manifest.files.length > MAX_FILES) throw new Error(`Package exceeds the ${MAX_FILES} file limit.`);
  const expectedEntries = packageStructure(manifest);
  const found = await assertPlainTree(sourceRoot, expectedEntries);
  const foundKeys = new Set(found.map((item) => item.toLowerCase()));
  for (const expected of expectedEntries.files) if (!foundKeys.has(expected)) throw new Error(`Package is missing ${expected}.`);

  let totalBytes = 0;
  const payloads = {};
  const files = [];
  for (const file of manifest.files) {
    const sourceFile = path.resolve(sourceRoot, 'payload', ...file.path.split('/'));
    if (!isWithin(sourceRoot, sourceFile)) throw new Error(`Package path escaped its source folder: ${file.path}`);
    const stat = await fs.lstat(sourceFile);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`Package payload is not a regular file: ${file.path}`);
    if (stat.size !== file.size) throw new Error(`Package size does not match its manifest: ${file.path}`);
    totalBytes += stat.size;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Package exceeds the 1 GiB staging limit.');
    const bytes = await fs.readFile(sourceFile);
    const digest = sha256(bytes);
    if (digest.toLowerCase() !== file.sha256.toLowerCase()) throw new Error(`Package hash does not match its manifest: ${file.path}`);
    payloads[file.path] = bytes;
    files.push({ path: file.path, size: bytes.length, sha256: digest });
  }

  const packageDigest = sha256(Buffer.concat([
    manifestBytes,
    Buffer.from('\n'),
    Buffer.from(files.map((file) => `${file.path}\t${file.size}\t${file.sha256}`).sort().join('\n'), 'utf8'),
  ]));
  const importedManifest = {
    ...manifest,
    provenance: { kind: 'user-import', sourceId: 'local-package-import', verified: false },
    license: { status: 'review-required', sourceId: 'local-package-import' },
  };
  return {
    manifest: importedManifest,
    payloads,
    report: {
      packageId: manifest.id,
      version: manifest.version,
      displayName: manifest.displayName,
      packageDigest,
      fileCount: files.length,
      totalBytes,
      sourceLabel: path.basename(sourceRoot),
      files,
      integrity: 'manifest-hashes-matched',
      authenticity: 'unverified-local-import',
      signatureStatus: 'not-checked',
      installEligibility: 'sandbox-only',
    },
    descriptorBytes: manifestBytes,
  };
}

async function verifyStagedPackageAt(stagePath, expectedPackageId) {
  const parsed = await inspectPackageDirectory({ sourcePath: stagePath, expectedPackageId });
  return parsed;
}

async function stagePackage({ sourcePath, stagingRoot, expectedPackageId = 'core', expectedPackageDigest } = {}) {
  const root = await ensureDirectoryTree(stagingRoot);
  const reviewed = await inspectPackageDirectory({ sourcePath, expectedPackageId });
  if (expectedPackageDigest && reviewed.report.packageDigest !== expectedPackageDigest) {
    throw new Error('Package contents changed after review. Inspect the package again before staging.');
  }
  const stagePath = path.resolve(root, reviewed.manifest.id, reviewed.manifest.version, reviewed.report.packageDigest);
  if (!isWithin(root, stagePath) || stagePath === root) throw new Error('Package staging path escaped its E: root.');
  await ensureDirectoryTree(path.dirname(stagePath));
  try {
    await fs.lstat(stagePath);
    const existing = await verifyStagedPackageAt(stagePath, expectedPackageId);
    if (existing.report.packageDigest !== reviewed.report.packageDigest) throw new Error('Existing staged package failed integrity verification.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const temporaryPath = path.join(path.dirname(stagePath), `.stage-${crypto.randomUUID()}`);
    await fs.mkdir(temporaryPath);
    try {
      await fs.mkdir(path.join(temporaryPath, 'payload'));
      await fs.writeFile(path.join(temporaryPath, 'manifest.json'), reviewed.descriptorBytes, { flag: 'wx' });
      for (const file of reviewed.manifest.files) {
        const targetPath = path.resolve(temporaryPath, 'payload', ...file.path.split('/'));
        if (!isWithin(temporaryPath, targetPath)) throw new Error(`Staged path escaped the package directory: ${file.path}`);
        await ensureDirectoryTree(path.dirname(targetPath));
        await fs.writeFile(targetPath, reviewed.payloads[file.path], { flag: 'wx' });
      }
      const verified = await verifyStagedPackageAt(temporaryPath, expectedPackageId);
      if (verified.report.packageDigest !== reviewed.report.packageDigest) throw new Error('Staged package bytes changed during copy.');
      await fs.rename(temporaryPath, stagePath);
    } catch (stageError) {
      await fs.rm(temporaryPath, { recursive: true, force: true });
      throw stageError;
    }
  }

  const pointer = { schemaVersion: 1, packageId: reviewed.manifest.id, version: reviewed.manifest.version, packageDigest: reviewed.report.packageDigest };
  const pointerPath = path.join(root, 'selected-core.json');
  const pointerTemp = path.join(root, `.selected-core-${crypto.randomUUID()}.tmp`);
  await fs.writeFile(pointerTemp, `${JSON.stringify(pointer, null, 2)}\n`, { flag: 'wx' });
  try { await fs.rm(pointerPath, { force: true }); } catch {}
  await fs.rename(pointerTemp, pointerPath);
  const reportRoot = await ensureDirectoryTree(path.join(root, 'reports'));
  await fs.writeFile(path.join(reportRoot, `${reviewed.report.packageDigest}.json`), `${JSON.stringify(reviewed.report, null, 2)}\n`, { flag: 'w' });
  return { ...reviewed.report, stageStatus: 'staged-and-reverified' };
}

async function readSelectedPackage({ stagingRoot, expectedPackageId = 'core' } = {}) {
  const root = assertEPath(stagingRoot, 'Package staging root');
  const pointerPath = path.join(root, 'selected-core.json');
  let pointer;
  try { pointer = JSON.parse(await fs.readFile(pointerPath, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('The selected package pointer is unreadable.');
  }
  exactKeys(pointer, ['schemaVersion', 'packageId', 'version', 'packageDigest'], 'Selected package pointer');
  if (pointer.schemaVersion !== 1 || pointer.packageId !== expectedPackageId || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(pointer.version) || !/^[a-f0-9]{64}$/i.test(pointer.packageDigest)) {
    throw new Error('The selected package pointer is invalid.');
  }
  const stagePath = path.resolve(root, pointer.packageId, pointer.version, pointer.packageDigest);
  if (!isWithin(root, stagePath)) throw new Error('The selected package pointer escaped its staging root.');
  const staged = await verifyStagedPackageAt(stagePath, expectedPackageId);
  if (staged.report.packageDigest !== pointer.packageDigest || staged.manifest.version !== pointer.version) throw new Error('The selected staged package no longer matches its verification record.');
  return staged;
}

module.exports = { FORMAT_ID, FORMAT_VERSION, inspectPackageDirectory, readSelectedPackage, stagePackage, verifySignedChannelEnvelope };
