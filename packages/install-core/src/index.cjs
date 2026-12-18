'use strict';

const { buildExactInventory } = require('./inventory.cjs');
const { applyFileInstall, previewFileInstall, recoverInterruptedInstalls } = require('./file-installer.cjs');
const { applyFileRemoval, previewFileRemoval, recoverInterruptedRemovals } = require('./file-uninstaller.cjs');
const { applyFileRepair, inspectFileComponent, previewFileRepair } = require('./file-repairer.cjs');
const { acquireLock } = require('./lock.cjs');
const { assertEPath, openDataRoot, openRoot } = require('./path-guard.cjs');
const { listReceipts } = require('./receipt-repository.cjs');

async function getScopeReceipts({ targetRoot, dataRoot } = {}) {
  const root = await openRoot(targetRoot);
  const state = await openDataRoot(dataRoot);
  return state ? listReceipts(state, root.scopeId) : [];
}

module.exports = Object.freeze({
  applyFileInstall,
  applyFileRemoval,
  applyFileRepair,
  assertEPath,
  buildExactInventory,
  getScopeReceipts,
  inspectFileComponent,
  openRoot,
  previewFileInstall,
  previewFileRemoval,
  previewFileRepair,
  recoverInterruptedRemovals,
  recoverInterruptedInstalls,
});
