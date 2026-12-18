'use strict';

const { normalizeRelativePath, validateReceipt } = require('@optishade/fusion-engine');
const { hashFile, inspectTargetFile, openRoot } = require('./path-guard.cjs');

function key(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

async function buildExactInventory({ targetRoot, paths, receipts = [] } = {}) {
  const root = await openRoot(targetRoot);
  if (!Array.isArray(paths) || paths.length === 0) throw new TypeError('At least one exact target path is required.');
  const normalized = [];
  const requested = new Set();
  for (const item of paths) {
    const safePath = normalizeRelativePath(item);
    if (!safePath || requested.has(key(safePath))) throw new TypeError('Target paths must be safe and unique.');
    requested.add(key(safePath));
    normalized.push(safePath);
  }
  normalized.sort((left, right) => left.localeCompare(right));

  const ownedByPath = new Map();
  for (const receipt of receipts) {
    if (!validateReceipt(receipt).valid || receipt.scopeId !== root.scopeId) continue;
    for (const file of receipt.files) {
      const pathKey = key(file.path);
      if (requested.has(pathKey)) {
        const owners = ownedByPath.get(pathKey) || [];
        owners.push({ componentId: receipt.componentId, receiptHash: file.sha256.toLowerCase() });
        ownedByPath.set(pathKey, owners);
      }
    }
  }

  const files = [];
  for (const relativePath of normalized) {
    const observed = await inspectTargetFile(root, relativePath);
    if (observed.status === 'absent') continue;
    const sha256 = await hashFile(observed.absolutePath);
    const owners = ownedByPath.get(key(relativePath)) || [];
    const matchingOwners = owners.filter((owner) => owner.receiptHash === sha256);
    const uniqueOwners = [...new Map(matchingOwners.map((owner) => [owner.componentId, owner])).values()];
    if (uniqueOwners.length === 1) {
      files.push({ path: relativePath, sha256, ownership: 'owned', ownerComponentId: uniqueOwners[0].componentId, receiptHash: uniqueOwners[0].receiptHash });
    } else if (uniqueOwners.length > 1) {
      files.push({ path: relativePath, sha256, ownership: 'unknown' });
    } else {
      files.push({ path: relativePath, sha256, ownership: 'foreign' });
    }
  }
  return {
    status: 'complete',
    scopeId: root.scopeId,
    coverage: { kind: 'exact-paths', complete: true, paths: normalized },
    files,
  };
}

module.exports = { buildExactInventory };
