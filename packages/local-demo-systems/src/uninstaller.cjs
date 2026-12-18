'use strict';

const { buildRecoveryPlan, validateReceipt } = require('../../fusion-engine/src/index.cjs');
const { MemoryFixtureStore } = require('./memory-store.cjs');

function uninstallFromFixture({ receipt, inventory, store, confirmReceiptId, confirmedLocalDemoOnly, reviewConfirmed = false } = {}) {
  const blocked = (reason) => ({ status: 'blocked', removed: [], preserved: [], error: reason });
  if (!(store instanceof MemoryFixtureStore) || store.kind !== 'memory-fixture') return blocked('Only the in-memory local demo store is enabled.');
  if (!validateReceipt(receipt).valid || receipt.scopeId !== store.scopeId || confirmReceiptId !== receipt.id || confirmedLocalDemoOnly !== true) return blocked('Confirm the exact ownership receipt and local demo scope before continuing.');

  const currentInventory = store.getInventory();
  if (JSON.stringify(currentInventory) !== JSON.stringify(inventory)) return blocked('The fixture inventory changed after review.');
  const plan = buildRecoveryPlan({ intent: 'remove', receipt, inventory: currentInventory });
  if (plan.status === 'blocked') return blocked(plan.blockers.join(' '));
  if (plan.reviewRequired && reviewConfirmed !== true) return blocked('Review modified and unowned files before continuing.');

  const snapshot = store.snapshot();
  const removed = [];
  const preserved = [];
  try {
    for (const action of plan.actions) {
      if (action.kind === 'remove-if-hash-matches') {
        if (!store.deleteIfHashMatches(action.path, { ownerComponentId: receipt.componentId, expectedSha256: action.expectedSha256.toLowerCase() })) {
          throw new Error(`Owned fixture changed during removal: ${action.path}`);
        }
        removed.push(action.path);
      } else if (action.kind === 'preserve-and-review' || action.kind === 'preserve-unowned-file' || action.kind === 'preserve-other-owned-file') {
        preserved.push(action.path);
      }
    }
    const remainingOwned = receipt.files.some((file) => store.read(file.path) !== null);
    if (!remainingOwned) store.deleteReceipt(receipt.componentId);
    return { status: plan.reviewRequired ? 'removed-with-preserved-files' : 'removed-from-demo', removed, preserved, receiptRetained: remainingOwned };
  } catch (error) {
    store.restore(snapshot);
    return { status: 'rolled-back', removed: [], preserved: [], error: error.message };
  }
}

module.exports = { uninstallFromFixture };
