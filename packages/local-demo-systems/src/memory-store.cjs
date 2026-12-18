'use strict';

const crypto = require('node:crypto');
const { normalizeRelativePath, validId } = require('../../fusion-engine/src/validation.cjs');

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

class MemoryFixtureStore {
  constructor(scopeId, options = {}) {
    if (!validId(scopeId)) throw new TypeError('A safe fixture scope id is required.');
    this.kind = 'memory-fixture';
    this.scopeId = scopeId;
    this.files = new Map();
    this.receipts = new Map();
    this.writeCount = 0;
    this.failAfterWrites = Number.isSafeInteger(options.failAfterWrites) && options.failAfterWrites > 0 ? options.failAfterWrites : null;
  }

  seed(path, contents, ownerComponentId = null) {
    const safePath = normalizeRelativePath(path);
    if (!safePath) throw new TypeError('Unsafe fixture path.');
    if (ownerComponentId !== null && !validId(ownerComponentId)) throw new TypeError('Unsafe component id.');
    const bytes = Buffer.from(contents);
    const sha256 = digest(bytes);
    this.files.set(safePath.toLowerCase(), {
      path: safePath,
      bytes,
      sha256,
      ownerComponentId,
      receiptHash: ownerComponentId ? sha256 : null,
    });
    return { path: safePath, sha256, size: bytes.length };
  }

  read(path) {
    const safePath = normalizeRelativePath(path);
    const entry = safePath && this.files.get(safePath.toLowerCase());
    return entry ? Buffer.from(entry.bytes) : null;
  }

  write(path, contents, { ownerComponentId, expectedSha256 = null } = {}) {
    const safePath = normalizeRelativePath(path);
    if (!safePath || !validId(ownerComponentId)) throw new TypeError('Unsafe fixture write request.');
    const key = safePath.toLowerCase();
    const existing = this.files.get(key);
    if (expectedSha256 === null && existing) throw new Error('Target already exists.');
    if (expectedSha256 !== null) {
      if (!existing || existing.ownerComponentId !== ownerComponentId || existing.sha256 !== expectedSha256 || existing.receiptHash !== expectedSha256) {
        throw new Error('Existing fixture content no longer matches its ownership receipt.');
      }
    }
    const bytes = Buffer.from(contents);
    const sha256 = digest(bytes);
    this.writeCount += 1;
    if (this.failAfterWrites !== null && this.writeCount === this.failAfterWrites) throw new Error('Synthetic write interruption.');
    this.files.set(key, { path: safePath, bytes, sha256, ownerComponentId, receiptHash: sha256 });
    return { path: safePath, sha256, size: bytes.length };
  }

  deleteIfHashMatches(path, { ownerComponentId, expectedSha256 } = {}) {
    const safePath = normalizeRelativePath(path);
    const key = safePath && safePath.toLowerCase();
    const existing = key && this.files.get(key);
    if (!existing || existing.ownerComponentId !== ownerComponentId || existing.sha256 !== expectedSha256 || existing.receiptHash !== expectedSha256) return false;
    this.writeCount += 1;
    if (this.failAfterWrites !== null && this.writeCount === this.failAfterWrites) throw new Error('Synthetic delete interruption.');
    this.files.delete(key);
    return true;
  }

  modifyForFixture(path, contents) {
    const safePath = normalizeRelativePath(path);
    const key = safePath && safePath.toLowerCase();
    const existing = key && this.files.get(key);
    if (!existing) throw new Error('Fixture file does not exist.');
    const bytes = Buffer.from(contents);
    this.files.set(key, { ...existing, bytes, sha256: digest(bytes) });
  }

  setReceipt(receipt) {
    this.receipts.set(receipt.componentId, structuredClone(receipt));
  }

  getReceipt(componentId) {
    const receipt = this.receipts.get(componentId);
    return receipt ? structuredClone(receipt) : null;
  }

  deleteReceipt(componentId) {
    return this.receipts.delete(componentId);
  }

  getReceipts() {
    return [...this.receipts.values()].map((receipt) => structuredClone(receipt));
  }

  getInventory() {
    const files = [...this.files.values()].map((entry) => ({
      path: entry.path,
      sha256: entry.sha256,
      ownership: entry.ownerComponentId ? 'owned' : 'foreign',
      ...(entry.ownerComponentId ? { ownerComponentId: entry.ownerComponentId, receiptHash: entry.receiptHash } : {}),
    })).sort((left, right) => left.path.localeCompare(right.path));
    return { status: 'complete', scopeId: this.scopeId, files };
  }

  snapshot() {
    return {
      files: new Map([...this.files].map(([key, entry]) => [key, { ...entry, bytes: Buffer.from(entry.bytes) }])),
      receipts: new Map([...this.receipts].map(([key, value]) => [key, structuredClone(value)])),
    };
  }

  restore(snapshot) {
    this.files = new Map([...snapshot.files].map(([key, entry]) => [key, { ...entry, bytes: Buffer.from(entry.bytes) }]));
    this.receipts = new Map([...snapshot.receipts].map(([key, value]) => [key, structuredClone(value)]));
  }
}

module.exports = { MemoryFixtureStore, digest };
