'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const engine = require('@optishade/fusion-engine');
const { buildExactInventory } = require('./inventory.cjs');
const { acquireLock } = require('./lock.cjs');
const { hashFile, ensureParentDirectories, inspectTargetFile, isInside, openDataRoot, openRoot, resolveWithinRoot } = require('./path-guard.cjs');
const { canonical } = require('./plan-utils.cjs');
const { loadReceipt, listReceipts, readJournals, removeJournal, writeJournal } = require('./receipt-repository.cjs');

async function prepareRepair({ targetRoot, dataRoot: dataRootPath, componentId, manifest } = {}) {
  const root = await openRoot(targetRoot);
  const dataRoot = await openDataRoot(dataRootPath);
  if (!dataRoot) return { status: 'blocked', error: 'No local ownership receipt exists for this target.' };
  if (isInside(root.rootPath, dataRoot.rootPath) || isInside(dataRoot.rootPath, root.rootPath)) {
    return { status: 'blocked', error: 'Local receipts and backups must remain outside the selected target.' };
  }
  const receipt = await loadReceipt(dataRoot, root.scopeId, componentId);
  if (!receipt) return { status: 'blocked', error: 'No valid ownership receipt exists for this component and target.' };
  if (!manifest || manifest.id !== receipt.componentId || manifest.version !== receipt.version) {
    return { status: 'blocked', error: 'The repair manifest does not match the selected ownership receipt.' };
  }
  const receipts = await listReceipts(dataRoot, root.scopeId);
  const inventory = await buildExactInventory({ targetRoot: root.rootPath, paths: receipt.files.map((file) => file.path), receipts });
  const integrity = engine.assessIntegrity({ receipt, inventory });
  const plan = engine.buildRecoveryPlan({ intent: 'repair', receipt, inventory, manifest });
  return { status: plan.status, scopeId: root.scopeId, receipt, inventory, integrity, plan };
}

async function inspectFileComponent({ targetRoot, dataRoot: dataRootPath, componentId, manifest } = {}) {
  const prepared = await prepareRepair({ targetRoot, dataRoot: dataRootPath, componentId, manifest });
  if (!prepared.integrity) return prepared;
  return {
    status: prepared.integrity.status,
    componentId,
    receiptId: prepared.receipt.id,
    scopeId: prepared.scopeId,
    entries: prepared.integrity.entries,
    preservedOtherOwnedFiles: prepared.integrity.otherOwnedFiles || [],
    preservedUnknownFiles: prepared.integrity.unknownFiles || [],
    errors: prepared.integrity.errors,
  };
}

function stagingPath(root, relativePath, transactionId, index) {
  const target = resolveWithinRoot(root, relativePath);
  const suffix = `${transactionId.slice(-12)}-${index}`;
  const stagePath = path.join(path.dirname(target.absolutePath), `.__os-stage-${suffix}.tmp`);
  if (!isInside(root.rootPath, stagePath)) throw new Error('Repair staging path escaped the selected target.');
  return stagePath;
}

async function stagePayload(file, payload, stagePath) {
  if (!Buffer.isBuffer(payload) && !(payload instanceof Uint8Array)) throw new Error(`A verified local repair payload is missing for ${file.path}.`);
  const bytes = Buffer.from(payload);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== file.size || digest !== file.sha256.toLowerCase()) throw new Error(`Repair payload verification failed for ${file.path}.`);
  await fs.writeFile(stagePath, bytes, { flag: 'wx' });
  if (await hashFile(stagePath) !== file.sha256.toLowerCase()) throw new Error(`Staged repair file failed verification for ${file.path}.`);
}

async function rollbackRepair({ root, dataRoot, journal, journalPath }) {
  const issues = [];
  journal.phase = 'rolling-back';
  await writeJournal(dataRoot, journal).catch(() => {});
  for (let index = journal.entries.length - 1; index >= 0; index -= 1) {
    const entry = journal.entries[index];
    try {
      const target = await inspectTargetFile(root, entry.path);
      if (target.status === 'file') {
        if (await hashFile(target.absolutePath) === entry.newSha256.toLowerCase()) await fs.unlink(target.absolutePath);
        else throw new Error(`A changed repair target was preserved: ${entry.path}.`);
      }
      const stagePath = stagingPath(root, entry.path, journal.id, index);
      const stage = await fs.lstat(stagePath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (stage) {
        if (!stage.isFile() || await hashFile(stagePath) !== entry.newSha256.toLowerCase()) throw new Error(`An unverified staged repair file was preserved: ${entry.path}.`);
        await fs.unlink(stagePath);
      }
    } catch (error) { issues.push(error.message); }
  }
  if (issues.length === 0) await removeJournal(dataRoot, journal.relativePath).catch((error) => issues.push(error.message));
  return issues;
}

async function applyFileRepair({ targetRoot, dataRoot: dataRootPath, receipt, manifest, plan, inventory, payloads = {}, confirmation = {}, failureAfterAction } = {}) {
  const blocked = (error) => ({ status: 'blocked', changed: false, repaired: [], preserved: [], receipt: receipt || null, error });
  if (!receipt || !manifest || !plan || plan.intent !== 'repair' || !['ready', 'review-required'].includes(plan.status)) {
    return blocked('Only a reviewed receipt-based repair plan can be applied.');
  }
  if (confirmation.confirmedReceiptId !== receipt.id || confirmation.confirmedScopeId !== plan.scopeId || confirmation.repairConfirmed !== true) {
    return blocked('Confirm the exact ownership receipt and target scope before continuing.');
  }
  if (plan.reviewRequired && confirmation.reviewConfirmed !== true) return blocked('Review modified and unowned files before continuing.');

  let root;
  let dataRoot;
  try {
    root = await openRoot(targetRoot);
    dataRoot = await openDataRoot(dataRootPath);
    if (!dataRoot || root.scopeId !== receipt.scopeId || root.scopeId !== plan.scopeId) return blocked('The selected target changed after review. Create a fresh repair plan.');
    if (isInside(root.rootPath, dataRoot.rootPath) || isInside(dataRoot.rootPath, root.rootPath)) return blocked('Local receipts and backups must remain outside the selected target.');
  } catch (error) { return blocked(error.message); }

  let releaseLock;
  try { releaseLock = await acquireLock(dataRoot, root.scopeId); }
  catch (error) { return blocked(error.message); }
  let journal = null;
  let journalPath = null;
  const repaired = [];
  try {
    if ((await readJournals(dataRoot, root.scopeId)).length) return blocked('An unfinished transaction needs recovery before repair can start.');
    const current = await prepareRepair({ targetRoot: root.rootPath, dataRoot: dataRootPath, componentId: receipt.componentId, manifest });
    if (!current.plan || canonical(current.receipt) !== canonical(receipt) || canonical(current.inventory) !== canonical(inventory) || canonical(current.plan) !== canonical(plan)) {
      return blocked('The selected files, receipt, or repair plan changed after review. Create a fresh plan.');
    }
    if (current.plan.status === 'blocked') return blocked(current.plan.blockers.join(' '));
    const missing = current.plan.actions.filter((action) => action.kind === 'restore-if-absent');
    const preserved = current.plan.actions.filter((action) => action.kind === 'preserve-and-review').map((action) => action.path);
    if (missing.length === 0) {
      return { status: preserved.length ? 'preserved-with-review' : 'verified', changed: false, repaired, preserved, receipt, integrity: current.integrity };
    }

    const transactionId = `txn-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
    const manifestFiles = new Map(manifest.files.map((file) => [file.path.toLowerCase(), file]));
    const entries = missing.map((action) => {
      const file = manifestFiles.get(action.path.toLowerCase());
      if (!file || file.sha256.toLowerCase() !== action.sha256.toLowerCase()) throw new Error(`Repair plan does not match the verified manifest: ${action.path}.`);
      return { path: action.path, kind: 'create-if-absent', newSha256: file.sha256.toLowerCase(), previousSha256: null, backupPath: null, status: 'planned' };
    });
    journal = { schemaVersion: 1, id: transactionId, scopeId: root.scopeId, componentId: receipt.componentId, planId: plan.planId, type: 'repair', phase: 'staging', entries };
    journal.relativePath = `transactions/${transactionId}.json`;
    journalPath = resolveWithinRoot(dataRoot, journal.relativePath).absolutePath;
    await writeJournal(dataRoot, journal);

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const file = manifestFiles.get(entry.path.toLowerCase());
      await ensureParentDirectories(root, entry.path);
      const stage = stagingPath(root, entry.path, transactionId, index);
      await stagePayload(file, payloads[entry.path], stage);
      entry.status = 'staged';
      await writeJournal(dataRoot, journal);
      const target = await inspectTargetFile(root, entry.path);
      if (target.status !== 'absent') throw new Error(`A target appeared during repair and was preserved: ${entry.path}.`);
      const destination = resolveWithinRoot(root, entry.path).absolutePath;
      await fs.link(stage, destination);
      await fs.unlink(stage);
      entry.status = 'committed';
      journal.phase = 'committing';
      await writeJournal(dataRoot, journal);
      repaired.push(entry.path);
      if (typeof failureAfterAction === 'function') await failureAfterAction({ index: repaired.length, entry: { ...entry } });
    }

    await removeJournal(dataRoot, journal.relativePath);
    const verification = await inspectFileComponent({ targetRoot, dataRoot: dataRootPath, componentId: receipt.componentId, manifest });
    const stillDrifted = verification.entries.some((entry) => entry.status !== 'intact');
    return {
      status: stillDrifted ? 'repaired-with-preserved-files' : 'repaired',
      changed: true,
      repaired,
      preserved: verification.entries.filter((entry) => entry.status !== 'intact').map((entry) => entry.path),
      receipt,
      integrity: verification,
    };
  } catch (error) {
    if (journal && journalPath) {
      const issues = await rollbackRepair({ root, dataRoot, journal, journalPath });
      if (issues.length) return { status: 'needs-recovery', changed: false, repaired: [], preserved: [], receipt, error: `${error.message} ${issues.join(' ')}` };
    }
    return { status: 'rolled-back', changed: false, repaired: [], preserved: [], receipt, error: error.message };
  } finally { await releaseLock(); }
}

module.exports = { applyFileRepair, inspectFileComponent, previewFileRepair: prepareRepair };
