'use strict';

const { HASH, isRecord, normalizeRelativePath, validateReceipt, validId } = require('./validation.cjs');

function assessIntegrity({ receipt, inventory } = {}) {
  const receiptCheck = validateReceipt(receipt);
  const errors = receiptCheck.errors.slice();
  if (!isRecord(inventory) || inventory.status !== 'complete' || !validId(inventory.scopeId) || !Array.isArray(inventory.files)) errors.push('a complete observed inventory with a safe scopeId is required');
  else if (receiptCheck.valid && inventory.scopeId !== receipt.scopeId) errors.push('observed inventory scopeId does not match the receipt');
  if (errors.length) return { status: 'needs-review', receiptId: receipt && receipt.id || null, entries: [], unknownFiles: [], errors };

  const observedByPath = new Map();
  for (const item of inventory.files) {
    if (!item || typeof item !== 'object' || !normalizeRelativePath(item.path) || !HASH.test(item.sha256 || '')) {
      errors.push('observed inventory contains an invalid file record');
      continue;
    }
    if (item.ownership !== undefined && !['owned', 'foreign', 'unknown'].includes(item.ownership)) errors.push(`observed inventory has an invalid ownership label: ${item.path}`);
    if (item.ownership === 'owned' && (!validId(item.ownerComponentId) || !HASH.test(item.receiptHash || ''))) errors.push(`observed managed file lacks valid receipt evidence: ${item.path}`);
    const key = item.path.toLowerCase();
    const list = observedByPath.get(key) || [];
    list.push(item);
    observedByPath.set(key, list);
  }
  if (errors.length) return { status: 'needs-review', receiptId: receipt.id, entries: [], unknownFiles: [], errors };

  const ownedKeys = new Set(receipt.files.map((item) => item.path.toLowerCase()));
  const entries = receipt.files.map((owned) => {
    const matches = observedByPath.get(owned.path.toLowerCase()) || [];
    if (matches.length === 0) return { path: owned.path, status: 'missing', expectedSha256: owned.sha256 };
    if (matches.length > 1) return { path: owned.path, status: 'ambiguous', expectedSha256: owned.sha256, observedCount: matches.length };
    const observed = matches[0];
    return {
      path: owned.path,
      status: observed.sha256.toLowerCase() === owned.sha256.toLowerCase() ? 'intact' : 'modified',
      expectedSha256: owned.sha256,
      observedSha256: observed.sha256.toLowerCase(),
    };
  });
  const otherOwnedFiles = [];
  const unknownFiles = [];
  for (const item of inventory.files) {
    if (ownedKeys.has(item.path.toLowerCase())) continue;
    if (item.ownership === 'owned' && item.sha256.toLowerCase() === item.receiptHash.toLowerCase()) {
      otherOwnedFiles.push({ path: item.path, componentId: item.ownerComponentId, status: 'owned-by-another-component-preserve' });
    } else {
      unknownFiles.push({ path: item.path, status: 'unowned-preserve' });
    }
  }
  const status = entries.every((item) => item.status === 'intact') ? 'intact' : entries.some((item) => item.status === 'ambiguous') ? 'needs-review' : 'drift-detected';
  return { status, receiptId: receipt.id, componentId: receipt.componentId, scopeId: receipt.scopeId, entries, otherOwnedFiles, unknownFiles, errors: [] };
}

module.exports = { assessIntegrity };
