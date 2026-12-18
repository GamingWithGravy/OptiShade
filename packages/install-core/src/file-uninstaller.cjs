'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const engine = require('@optishade/fusion-engine');
const { buildExactInventory } = require('./inventory.cjs');
const { ensureParentDirectories, hashFile, inspectTargetFile, isInside, openDataRoot, openRoot, resolveWithinRoot } = require('./path-guard.cjs');
const { canonical } = require('./plan-utils.cjs');
const { acquireLock } = require('./lock.cjs');
const { deleteReceipt, listReceipts, loadReceipt, readJournals, saveReceipt, writeJournal } = require('./receipt-repository.cjs');

async function previewFileRemoval({ targetRoot, dataRoot, componentId } = {}) {
  const root = await openRoot(targetRoot);
  const state = await openDataRoot(dataRoot);
  if (!state) return { status: 'blocked', error: 'No local ownership receipt exists for this target.' };
  const receipt = await loadReceipt(state, root.scopeId, componentId);
  if (!receipt) return { status: 'blocked', error: 'No valid ownership receipt exists for this component and target.' };
  const receipts = await listReceipts(state, root.scopeId);
  const paths = receipt.files.map((file) => file.path);
  const inventory = await buildExactInventory({ targetRoot: root.rootPath, paths, receipts });
  const plan = engine.buildRecoveryPlan({ intent: 'remove', receipt, inventory });
  return { status: plan.status, scopeId: root.scopeId, receipt, inventory, plan };
}

async function restoreRemoval({ root, dataRoot, journal, journalPath }) {
  const issues = [];
  journal.phase = 'rolling-back';
  await writeJournal(dataRoot, journal).catch(() => {});
  for (let index = journal.entries.length - 1; index >= 0; index -= 1) {
    const entry = journal.entries[index];
    if (!entry.backupPath) continue;
    try {
      const target = await inspectTargetFile(root, entry.path);
      if (target.status === 'file') {
        const currentHash = await hashFile(target.absolutePath);
        if (currentHash === entry.sha256.toLowerCase()) continue;
        throw new Error(`A target changed during rollback and was preserved: ${entry.path}.`);
      }
      const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
      const backupStat = await fs.lstat(backup).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (!backupStat && entry.status === 'planned') continue;
      if (!backupStat && ['backed-up', 'removed'].includes(entry.status)) throw new Error(`The verified rollback copy is missing for ${entry.path}.`);
      if (await hashFile(backup) !== entry.sha256.toLowerCase()) throw new Error(`The verified rollback copy is missing for ${entry.path}.`);
      await ensureParentDirectories(root, entry.path);
      const destination = resolveWithinRoot(root, entry.path).absolutePath;
      const temporary = `${destination}.os-restore-${journal.id.slice(-8)}-${index}.tmp`;
      await fs.copyFile(backup, temporary, constants.COPYFILE_EXCL);
      if (await hashFile(temporary) !== entry.sha256.toLowerCase()) throw new Error(`The restored copy failed verification for ${entry.path}.`);
      await fs.link(temporary, destination);
      await fs.unlink(temporary);
    } catch (error) { issues.push(error.message); }
  }
  if (issues.length === 0) {
    try { await saveReceipt(dataRoot, journal.receipt); }
    catch (error) { issues.push(error.message); }
  }
  if (issues.length === 0) {
    for (const entry of journal.entries) {
      if (!entry.backupPath) continue;
      const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
      await fs.unlink(backup).catch((error) => { if (error.code !== 'ENOENT') issues.push(error.message); });
    }
  }
  if (issues.length === 0) await fs.unlink(journalPath).catch((error) => { if (error.code !== 'ENOENT') issues.push(error.message); });
  return issues;
}

async function finalizeRemoval({ dataRoot, journal, journalPath }) {
  const issues = [];
  for (const entry of journal.entries) {
    if (!entry.backupPath) continue;
    const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
    const stat = await fs.lstat(backup).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!stat) continue;
    if (!stat.isFile() || !entry.sha256 || await hashFile(backup) !== entry.sha256.toLowerCase()) {
      issues.push(`An unverified removal backup was preserved: ${entry.path}.`);
      continue;
    }
    await fs.unlink(backup).catch((error) => issues.push(error.message));
  }
  if (issues.length === 0) await fs.unlink(journalPath).catch((error) => { if (error.code !== 'ENOENT') issues.push(error.message); });
  return issues;
}

async function recoverInterruptedRemovals({ targetRoot, dataRoot: dataRootPath } = {}) {
  const root = await openRoot(targetRoot);
  const dataRoot = await openDataRoot(dataRootPath);
  if (!dataRoot) return { status: 'clean', recovered: [], issues: [] };
  if (isInside(root.rootPath, dataRoot.rootPath) || isInside(dataRoot.rootPath, root.rootPath)) {
    throw new Error('Local receipts and backups must remain outside the selected game directory.');
  }
  const journals = (await readJournals(dataRoot, root.scopeId)).filter((item) => item.type === 'uninstall');
  const recovered = [];
  const issues = [];
  for (const journal of journals) {
    const release = await acquireLock(dataRoot, root.scopeId);
    try {
      const journalPath = resolveWithinRoot(dataRoot, journal.relativePath).absolutePath;
      const receipt = await loadReceipt(dataRoot, journal.scopeId, journal.componentId);
      const committed = journal.phase === 'receipt-retained'
        ? Boolean(receipt && receipt.id === journal.receipt?.id)
        : journal.phase === 'receipt-deleted'
          ? !receipt
          : !receipt;

      if (journal.phase === 'receipt-deleted' && receipt) {
        issues.push({ transactionId: journal.id, issues: ['The removal journal says its receipt was deleted, but the receipt still exists.'] });
        continue;
      }
      if (journal.phase === 'receipt-retained' && !receipt) {
        issues.push({ transactionId: journal.id, issues: ['The removal journal says the receipt was retained, but it is missing.'] });
        continue;
      }

      if (committed) {
        const cleanupIssues = await finalizeRemoval({ dataRoot, journal, journalPath });
        if (cleanupIssues.length) issues.push({ transactionId: journal.id, issues: cleanupIssues });
        else recovered.push({ transactionId: journal.id, action: 'finalized' });
      } else {
        const rollbackIssues = await restoreRemoval({ root, dataRoot, journal, journalPath });
        if (rollbackIssues.length) issues.push({ transactionId: journal.id, issues: rollbackIssues });
        else recovered.push({ transactionId: journal.id, action: 'rolled-back' });
      }
    } catch (error) {
      issues.push({ transactionId: journal.id, issues: [error.message] });
    } finally { await release(); }
  }
  return { status: issues.length ? 'needs-review' : recovered.length ? 'recovered' : 'clean', recovered, issues };
}

async function applyFileRemoval({ targetRoot, dataRoot: dataRootPath, receipt, plan, inventory, confirmation = {}, failureAfterAction } = {}) {
  const blocked = (error) => ({ status: 'blocked', changed: false, removed: [], preserved: [], receipt: null, error });
  if (!receipt || !plan || plan.intent !== 'remove' || !['ready', 'review-required'].includes(plan.status)) return blocked('Only a valid receipt-based removal plan can be applied.');
  if (confirmation.confirmedReceiptId !== receipt.id || confirmation.confirmedScopeId !== plan.scopeId || confirmation.removeConfirmed !== true) return blocked('Confirm the exact ownership receipt and target scope before continuing.');
  if (plan.reviewRequired && confirmation.reviewConfirmed !== true) return blocked('Review modified and unowned files before continuing.');

  let root;
  let dataRoot;
  try {
    root = await openRoot(targetRoot);
    dataRoot = await openDataRoot(dataRootPath);
    if (!dataRoot || root.scopeId !== receipt.scopeId || root.scopeId !== plan.scopeId) return blocked('The selected target changed after review. Create a fresh removal plan.');
    if (isInside(root.rootPath, dataRoot.rootPath) || isInside(dataRoot.rootPath, root.rootPath)) return blocked('Local receipts and backups must remain outside the selected game directory.');
  } catch (error) { return blocked(error.message); }

  let releaseLock;
  try { releaseLock = await acquireLock(dataRoot, root.scopeId); }
  catch (error) { return blocked(error.message); }
  let journal = null;
  let journalPath = null;
  const removed = [];
  const preserved = [];
  try {
    if ((await readJournals(dataRoot, root.scopeId)).length) return blocked('An unfinished transaction needs recovery before removal can start.');
    const currentReceipt = await loadReceipt(dataRoot, root.scopeId, receipt.componentId);
    if (canonical(currentReceipt) !== canonical(receipt)) return blocked('The ownership receipt changed after review. Create a fresh removal plan.');
    const receipts = await listReceipts(dataRoot, root.scopeId);
    const currentInventory = await buildExactInventory({ targetRoot: root.rootPath, paths: receipt.files.map((file) => file.path), receipts });
    const currentPlan = engine.buildRecoveryPlan({ intent: 'remove', receipt: currentReceipt, inventory: currentInventory });
    if (canonical(currentInventory) !== canonical(inventory) || canonical(currentPlan) !== canonical(plan)) return blocked('The selected files or receipt state changed after review. Create a fresh removal plan.');
    if (currentPlan.status === 'blocked') return blocked(currentPlan.blockers.join(' '));

    const transactionId = `txn-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
    const entries = currentPlan.actions.map((action, index) => ({
      path: action.path,
      kind: action.kind,
      sha256: currentReceipt.files.find((file) => file.path.toLowerCase() === action.path.toLowerCase())?.sha256.toLowerCase() || null,
      backupPath: action.kind === 'remove-if-hash-matches' ? `transactions/${transactionId}/remove-${index}.bin` : null,
      status: 'planned',
    }));
    journal = { schemaVersion: 1, id: transactionId, scopeId: root.scopeId, componentId: receipt.componentId, type: 'uninstall', phase: 'removing', receipt: currentReceipt, entries };
    const relativeJournal = `transactions/${transactionId}.json`;
    journalPath = resolveWithinRoot(dataRoot, relativeJournal).absolutePath;
    await writeJournal(dataRoot, journal);

    for (const entry of entries) {
      if (entry.kind === 'preserve-and-review' || entry.kind === 'preserve-unowned-file' || entry.kind === 'preserve-other-owned-file') {
        preserved.push(entry.path);
        continue;
      }
      if (entry.kind === 'already-absent') continue;
      if (entry.kind !== 'remove-if-hash-matches' || !entry.sha256) throw new Error(`Unsupported receipt action for ${entry.path}.`);
      const observed = await inspectTargetFile(root, entry.path);
      if (observed.status === 'absent') continue;
      if (await hashFile(observed.absolutePath) !== entry.sha256) throw new Error(`A managed file changed during removal and was preserved: ${entry.path}.`);
      const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
      await ensureParentDirectories(dataRoot, entry.backupPath);
      await fs.copyFile(observed.absolutePath, backup, constants.COPYFILE_EXCL);
      if (await hashFile(backup) !== entry.sha256) throw new Error(`A rollback copy failed verification: ${entry.path}.`);
      entry.status = 'backed-up';
      await writeJournal(dataRoot, journal);
      const current = await inspectTargetFile(root, entry.path);
      if (current.status !== 'file' || await hashFile(current.absolutePath) !== entry.sha256) throw new Error(`A managed file changed during removal and was preserved: ${entry.path}.`);
      await fs.unlink(current.absolutePath);
      entry.status = 'removed';
      removed.push(entry.path);
      await writeJournal(dataRoot, journal);
      if (typeof failureAfterAction === 'function') await failureAfterAction({ index: removed.length, entry: { ...entry } });
    }

    const remainingFiles = [];
    for (const file of currentReceipt.files) {
      const observed = await inspectTargetFile(root, file.path);
      if (observed.status === 'file') remainingFiles.push(file.path);
    }
    if (remainingFiles.length === 0) {
      await deleteReceipt(dataRoot, root.scopeId, currentReceipt.componentId);
      journal.phase = 'receipt-deleted';
    } else {
      journal.phase = 'receipt-retained';
    }
    await writeJournal(dataRoot, journal);
    const cleanupIssues = await finalizeRemoval({ dataRoot, journal, journalPath });
    if (cleanupIssues.length) return { status: 'needs-recovery', changed: removed.length > 0, removed, preserved, receiptRetained: remainingFiles.length > 0, receipt: remainingFiles.length ? currentReceipt : null, error: cleanupIssues.join(' ') };
    return {
      status: preserved.length ? 'removed-with-preserved-files' : 'removed',
      changed: removed.length > 0,
      removed,
      preserved,
      receiptRetained: remainingFiles.length > 0,
      receipt: remainingFiles.length ? currentReceipt : null,
    };
  } catch (error) {
    if (journal && journalPath) {
      const issues = await restoreRemoval({ root, dataRoot, journal, journalPath });
      if (issues.length) return { status: 'needs-recovery', changed: false, removed: [], preserved, receipt: journal.receipt, error: `${error.message} ${issues.join(' ')}` };
    }
    return { status: 'rolled-back', changed: false, removed: [], preserved, receipt: journal?.receipt || null, error: error.message };
  } finally { await releaseLock(); }
}

module.exports = { applyFileRemoval, previewFileRemoval, recoverInterruptedRemovals };
