'use strict';

const crypto = require('node:crypto');
const { buildInstallPlan } = require('../../fusion-engine/src/index.cjs');
const { digest, MemoryFixtureStore } = require('./memory-store.cjs');

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function installInFixture({ plan, profile, manifest, inventory, installedComponents = [], claimedSlots = [], store, payloads, confirmPlanId, confirmedLocalDemoOnly, reviewConfirmed = false } = {}) {
  const blocked = (reason) => ({ status: 'blocked', changed: false, receipt: null, error: reason });
  if (!(store instanceof MemoryFixtureStore) || store.kind !== 'memory-fixture') return blocked('Only the in-memory local demo store is enabled.');
  if (!plan || !['ready', 'review-required'].includes(plan.status) || plan.executable !== false || plan.scopeId !== store.scopeId) return blocked('The supplied plan is not eligible for this demo scope.');
  if (confirmPlanId !== plan.planId || confirmedLocalDemoOnly !== true) return blocked('Confirm the exact plan and local demo scope before continuing.');
  if (plan.reviewRequired && reviewConfirmed !== true) return blocked('Review all synthetic evidence notes before continuing.');

  const currentInventory = store.getInventory();
  const currentPlan = buildInstallPlan({ profile, manifest, inventory: currentInventory, installedComponents, claimedSlots });
  if (canonical(currentInventory) !== canonical(inventory) || canonical(currentPlan) !== canonical(plan)) return blocked('The plan or fixture inventory changed after preview. Review a fresh plan.');
  if (!payloads || typeof payloads !== 'object' || Array.isArray(payloads)) return blocked('Synthetic component content is missing.');

  const payloadByPath = new Map();
  for (const file of manifest.files) {
    const supplied = payloads[file.path];
    if (supplied === undefined) continue;
    const bytes = Buffer.from(supplied);
    if (digest(bytes) !== file.sha256.toLowerCase() || bytes.length !== file.size) return blocked(`Synthetic package verification failed for ${file.path}.`);
    payloadByPath.set(file.path.toLowerCase(), bytes);
  }

  const snapshot = store.snapshot();
  try {
    for (const action of plan.actions) {
      if (action.kind === 'keep-identical-owned-file') {
        const existing = store.read(action.path);
        if (!existing || digest(existing) !== action.sha256.toLowerCase()) throw new Error(`Owned fixture changed during verification: ${action.path}`);
        continue;
      }
      if (!['create-if-absent', 'replace-owned-file'].includes(action.kind)) throw new Error('The plan contains an unsupported action.');
      const bytes = payloadByPath.get(action.path.toLowerCase());
      if (!bytes) throw new Error(`Verified synthetic content is missing for ${action.path}.`);
      store.write(action.path, bytes, {
        ownerComponentId: manifest.id,
        expectedSha256: action.kind === 'replace-owned-file' ? action.previousSha256.toLowerCase() : null,
      });
    }
    const receipt = {
      schemaVersion: 1,
      id: `receipt-${manifest.id}-${profile.gameId}`,
      scopeId: profile.install.scopeId,
      componentId: manifest.id,
      version: manifest.version,
      files: manifest.files.map(({ path, sha256 }) => ({ path, sha256: sha256.toLowerCase() })),
    };
    store.setReceipt(receipt);
    return { status: 'installed-in-demo', changed: plan.actions.some((item) => ['create-if-absent', 'replace-owned-file'].includes(item.kind)), receipt, planId: plan.planId };
  } catch (error) {
    store.restore(snapshot);
    return { status: 'rolled-back', changed: false, receipt: null, error: error.message };
  }
}

function createPlanFingerprint(plan) {
  return crypto.createHash('sha256').update(canonical(plan)).digest('hex');
}

module.exports = { canonical, createPlanFingerprint, installInFixture };
