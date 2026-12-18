'use strict';

const { assessIntegrity } = require('./integrity.cjs');
const { validateComponentManifest } = require('./validation.cjs');

function buildRecoveryPlan({ intent, receipt, inventory, manifest } = {}) {
  if (!['remove', 'repair'].includes(intent)) {
    return { schemaVersion: 1, status: 'blocked', intent: intent || null, actions: [], blockers: ['Recovery intent must be remove or repair.'], executable: false };
  }

  const integrity = assessIntegrity({ receipt, inventory });
  const blockers = integrity.errors.slice();
  const manifestCheck = intent === 'repair' ? validateComponentManifest(manifest) : { valid: true, errors: [] };
  if (!manifestCheck.valid) blockers.push(...manifestCheck.errors.map((item) => `Manifest: ${item}`));
  if (intent === 'repair' && manifestCheck.valid && receipt && manifest.id !== receipt.componentId) blockers.push('Repair manifest component does not match the ownership receipt.');
  if (intent === 'repair' && manifestCheck.valid && receipt && manifest.version !== receipt.version) blockers.push('Repair manifest version does not match the ownership receipt.');
  if (blockers.length) return { schemaVersion: 1, status: 'blocked', intent, receiptId: receipt && receipt.id || null, actions: [], blockers, executable: false };

  const manifestFiles = new Map(intent === 'repair' ? manifest.files.map((file) => [file.path.toLowerCase(), file]) : []);
  const actions = integrity.entries.map((entry) => {
    if (intent === 'remove') {
      if (entry.status === 'intact') return { kind: 'remove-if-hash-matches', path: entry.path, expectedSha256: entry.expectedSha256 };
      if (entry.status === 'missing') return { kind: 'already-absent', path: entry.path };
      return { kind: 'preserve-and-review', path: entry.path, reason: 'Observed content differs from the ownership receipt.' };
    }
    if (entry.status === 'intact') return { kind: 'keep-intact-owned-file', path: entry.path, expectedSha256: entry.expectedSha256 };
    if (entry.status === 'missing') {
      const file = manifestFiles.get(entry.path.toLowerCase());
      if (file && file.sha256.toLowerCase() === entry.expectedSha256.toLowerCase()) {
        return { kind: 'restore-if-absent', path: entry.path, sha256: file.sha256, size: file.size };
      }
      return { kind: 'preserve-and-review', path: entry.path, reason: 'The matching repair file is not proven by the manifest.' };
    }
    return { kind: 'preserve-and-review', path: entry.path, reason: 'Modified or ambiguous content will not be overwritten.' };
  });
  for (const file of integrity.otherOwnedFiles) actions.push({ kind: 'preserve-other-owned-file', path: file.path, ownerComponentId: file.componentId });
  for (const file of integrity.unknownFiles) actions.push({ kind: 'preserve-unowned-file', path: file.path });

  const reviewRequired = actions.some((item) => item.kind === 'preserve-and-review') || integrity.unknownFiles.length > 0;
  return {
    schemaVersion: 1,
    status: reviewRequired ? 'review-required' : 'ready',
    intent,
    receiptId: receipt.id,
    componentId: receipt.componentId,
    scopeId: receipt.scopeId,
    integrityStatus: integrity.status,
    actions,
    blockers: [],
    reviewRequired,
    executable: false,
    note: 'Recovery proposal only. It does not inspect or modify files.',
  };
}

module.exports = { buildRecoveryPlan };
