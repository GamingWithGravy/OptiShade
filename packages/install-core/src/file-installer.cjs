'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const engine = require('@optishade/fusion-engine');
const { buildExactInventory } = require('./inventory.cjs');
const { acquireLock } = require('./lock.cjs');
const { ensureParentDirectories, hashFile, inspectTargetFile, isInside, openDataRoot, openRoot, resolveWithinRoot } = require('./path-guard.cjs');
const { canonical, getPlanPaths } = require('./plan-utils.cjs');
const { listReceipts, readJournals, saveReceipt, writeJournal } = require('./receipt-repository.cjs');

function sha256Bytes(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function expectedProfileMatches(profile, root) {
  return profile && profile.install && profile.install.status === 'selected' && profile.install.scopeId === root.scopeId;
}

async function getExistingState(dataRootPath, scopeId) {
  const dataRoot = await openDataRoot(dataRootPath);
  return { dataRoot, receipts: dataRoot ? await listReceipts(dataRoot, scopeId) : [] };
}

async function previewFileInstall({ targetRoot, dataRoot, profile, manifest, installedComponents = [], claimedSlots = [] } = {}) {
  const root = await openRoot(targetRoot);
  if (!expectedProfileMatches(profile, root)) return { status: 'blocked', error: 'The selected game profile is not bound to this exact target scope.' };
  const state = await getExistingState(dataRoot, root.scopeId);
  const paths = getPlanPaths(manifest, profile.selectedRoutes?.[manifest.id]);
  const inventory = await buildExactInventory({ targetRoot: root.rootPath, paths, receipts: state.receipts });
  const plan = engine.buildInstallPlan({ profile, manifest, inventory, installedComponents, claimedSlots });
  return { status: plan.status, scopeId: root.scopeId, targetPaths: paths, inventory, plan };
}

async function copyPayloadToStage(file, payload, stagePath) {
  if (Buffer.isBuffer(payload) || payload instanceof Uint8Array) {
    const bytes = Buffer.from(payload);
    if (bytes.length !== file.size || sha256Bytes(bytes) !== file.sha256.toLowerCase()) throw new Error(`Payload verification failed for ${file.path}.`);
    await fs.writeFile(stagePath, bytes, { flag: 'wx' });
  } else if (payload && typeof payload === 'object' && typeof payload.rootPath === 'string' && typeof payload.relativePath === 'string') {
    const sourceRoot = await openRoot(payload.rootPath);
    const source = await inspectTargetFile(sourceRoot, payload.relativePath);
    if (source.status !== 'file' || source.size !== file.size || await hashFile(source.absolutePath) !== file.sha256.toLowerCase()) throw new Error(`Local package file does not match the signed manifest: ${file.path}.`);
    await fs.copyFile(source.absolutePath, stagePath, constants.COPYFILE_EXCL);
  } else {
    throw new Error(`A local package source is missing for ${file.path}.`);
  }
  if (await hashFile(stagePath) !== file.sha256.toLowerCase()) throw new Error(`Staged package file failed verification: ${file.path}.`);
}

function tempPaths(root, relativePath, transactionId, index) {
  const target = resolveWithinRoot(root, relativePath);
  const parent = path.dirname(target.absolutePath);
  const suffix = `${transactionId.slice(-12)}-${index}`;
  const stageName = `.__os-stage-${suffix}.tmp`;
  const oldName = `.__os-old-${suffix}.tmp`;
  const stagePath = path.join(parent, stageName);
  const oldPath = path.join(parent, oldName);
  if (!isInside(root.rootPath, stagePath) || !isInside(root.rootPath, oldPath)) throw new Error('Temporary operation path escapes the selected scope.');
  return {
    stagePath,
    oldPath,
    stageName,
    oldName,
    parentRelative: path.relative(root.rootPath, parent).split(path.sep).filter(Boolean).join('/'),
  };
}

async function safeUnlinkIfHash(root, relativePath, expectedSha256) {
  const observed = await inspectTargetFile(root, relativePath);
  if (observed.status !== 'file' || await hashFile(observed.absolutePath) !== expectedSha256.toLowerCase()) return false;
  await fs.unlink(observed.absolutePath);
  return true;
}

async function cleanupInstallBackups(dataRoot, entries) {
  const issues = [];
  for (const entry of entries) {
    if (!entry.backupPath) continue;
    const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
    const stat = await fs.lstat(backup).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!stat) continue;
    if (!stat.isFile() || !entry.previousSha256 || await hashFile(backup) !== entry.previousSha256.toLowerCase()) {
      issues.push(`An unverified rollback backup was preserved: ${entry.path}.`);
      continue;
    }
    await fs.unlink(backup).catch((error) => issues.push(error.message));
  }
  return issues;
}

async function rollbackInstall({ root, dataRoot, journal, journalPath }) {
  const issues = [];
  journal.phase = 'rolling-back';
  await writeJournal(dataRoot, journal).catch(() => {});
  for (let index = journal.entries.length - 1; index >= 0; index -= 1) {
    const entry = journal.entries[index];
    try {
      const target = await inspectTargetFile(root, entry.path);
      const names = tempPaths(root, entry.path, journal.id, index);
      const stageStat = await fs.lstat(names.stagePath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (target.status === 'file') {
        const currentHash = await hashFile(target.absolutePath);
        if (currentHash === entry.newSha256.toLowerCase()) {
          if (entry.previousSha256) {
            const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
            if (await hashFile(backup) !== entry.previousSha256.toLowerCase()) throw new Error(`Verified rollback backup is missing for ${entry.path}.`);
            const restorePath = names.stagePath;
            await fs.copyFile(backup, restorePath, constants.COPYFILE_EXCL);
            const oldObserved = await inspectTargetFile(root, entry.path);
            if (oldObserved.status === 'file' && await hashFile(oldObserved.absolutePath) === entry.newSha256.toLowerCase()) await fs.unlink(oldObserved.absolutePath);
            await fs.link(restorePath, target.absolutePath);
            await fs.unlink(restorePath);
          } else {
            await fs.unlink(target.absolutePath);
          }
        } else if (entry.previousSha256 && currentHash !== entry.previousSha256.toLowerCase()) {
          throw new Error(`The target changed during rollback and was preserved: ${entry.path}.`);
        }
      } else if (entry.previousSha256) {
        const oldPath = path.join(path.dirname(resolveWithinRoot(root, entry.path).absolutePath), names.oldName);
        const oldStat = await fs.lstat(oldPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
        if (oldStat) {
          if (!oldStat.isFile() || await hashFile(oldPath) !== entry.previousSha256.toLowerCase()) throw new Error(`The interrupted replacement could not be restored safely: ${entry.path}.`);
          await fs.rename(oldPath, resolveWithinRoot(root, entry.path).absolutePath);
        } else {
          const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
          const backupStat = await fs.lstat(backup).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
          if (backupStat && await hashFile(backup) === entry.previousSha256.toLowerCase()) await fs.copyFile(backup, resolveWithinRoot(root, entry.path).absolutePath, constants.COPYFILE_EXCL);
        }
      }
      if (stageStat) {
        const currentStageHash = await hashFile(names.stagePath);
        if (currentStageHash === entry.newSha256.toLowerCase()) await fs.unlink(names.stagePath);
        else throw new Error(`An unexpected staging file was preserved: ${entry.path}.`);
      }
      const oldPath = path.join(path.dirname(resolveWithinRoot(root, entry.path).absolutePath), names.oldName);
      const oldObserved = await fs.lstat(oldPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (oldObserved) {
        if (!entry.previousSha256 || !oldObserved.isFile() || await hashFile(oldPath) !== entry.previousSha256.toLowerCase()) {
          throw new Error(`An unexpected previous-file staging entry was preserved: ${entry.path}.`);
        }
        await fs.unlink(oldPath);
      }
    } catch (error) {
      issues.push(error.message);
    }
  }
  if (issues.length === 0) issues.push(...await cleanupInstallBackups(dataRoot, journal.entries));
  if (issues.length === 0) {
    await fs.unlink(journalPath).catch((error) => { if (error.code !== 'ENOENT') issues.push(error.message); });
  }
  return issues;
}

async function applyFileInstall({ targetRoot, dataRoot: dataRootPath, profile, manifest, plan, inventory, installedComponents = [], claimedSlots = [], payloads = {}, confirmation = {}, failureAfterAction } = {}) {
  const blocked = (error) => ({ status: 'blocked', changed: false, receipt: null, error });
  if (!plan || !['ready', 'review-required'].includes(plan.status) || plan.executable !== false) return blocked('Only a non-executable reviewed plan can be applied.');
  if (confirmation.confirmedPlanId !== plan.planId || confirmation.confirmedScopeId !== plan.scopeId || confirmation.installConfirmed !== true) return blocked('Confirm the exact plan and selected game scope before continuing.');
  if (plan.reviewRequired && confirmation.reviewConfirmed !== true) return blocked('Review the warnings and conflicts before continuing.');

  let root;
  let dataRoot;
  try {
    root = await openRoot(targetRoot);
    if (!expectedProfileMatches(profile, root) || plan.scopeId !== root.scopeId) return blocked('The selected target changed after review. Create a fresh plan.');
    dataRoot = await openDataRoot(dataRootPath, { create: true });
    if (isInside(root.rootPath, dataRoot.rootPath) || isInside(dataRoot.rootPath, root.rootPath)) return blocked('Local receipts and backups must be stored outside the selected game directory.');
  } catch (error) { return blocked(error.message); }

  let releaseLock;
  try { releaseLock = await acquireLock(dataRoot, root.scopeId); }
  catch (error) { return blocked(error.message); }
  let journal = null;
  let journalPath = null;
  let receipt = null;
  let receiptCommitted = false;
  try {
    const pending = await readJournals(dataRoot, root.scopeId);
    if (pending.length) return blocked('An unfinished transaction needs recovery before a new install can start.');
    const currentReceipts = await listReceipts(dataRoot, root.scopeId);
    const paths = getPlanPaths(manifest, profile.selectedRoutes?.[manifest.id]);
    const currentInventory = await buildExactInventory({ targetRoot: root.rootPath, paths, receipts: currentReceipts });
    const currentPlan = engine.buildInstallPlan({ profile, manifest, inventory: currentInventory, installedComponents, claimedSlots });
    if (canonical(currentInventory) !== canonical(inventory) || canonical(currentPlan) !== canonical(plan)) return blocked('The selected files or plan changed after review. Create a fresh plan.');
    if (currentPlan.status === 'blocked') return blocked(currentPlan.blockers.join(' '));

    const txSuffix = crypto.randomUUID().replaceAll('-', '').slice(0, 24);
    const transactionId = `txn-${txSuffix}`;
    const plannedByPath = new Map(manifest.files.map((file) => [file.path.toLowerCase(), file]));
    const entries = currentPlan.actions.filter((action) => action.kind !== 'keep-identical-owned-file').map((action, index) => {
      const file = plannedByPath.get(action.path.toLowerCase());
      if (!file || file.sha256.toLowerCase() !== action.sha256.toLowerCase()) throw new Error(`Plan action does not match a declared payload: ${action.path}.`);
      return {
        path: action.path,
        kind: action.kind,
        newSha256: file.sha256.toLowerCase(),
        previousSha256: action.kind === 'replace-owned-file' ? action.previousSha256.toLowerCase() : null,
        backupPath: action.kind === 'replace-owned-file' ? `transactions/${transactionId}/backup-${index}.bin` : null,
        status: 'planned',
      };
    });
    journal = { schemaVersion: 1, id: transactionId, scopeId: root.scopeId, componentId: manifest.id, planId: plan.planId, phase: 'staging', entries };
    journalPath = resolveWithinRoot(dataRoot, `transactions/${transactionId}.json`).absolutePath;
    await writeJournal(dataRoot, journal);

    let completedActions = 0;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const file = plannedByPath.get(entry.path.toLowerCase());
      const target = resolveWithinRoot(root, entry.path);
      await ensureParentDirectories(root, entry.path);
      const names = tempPaths(root, entry.path, transactionId, index);
      const payload = payloads[entry.path];
      await copyPayloadToStage(file, payload, names.stagePath);
      entry.status = 'staged';
      await writeJournal(dataRoot, journal);

      const currentTarget = await inspectTargetFile(root, entry.path);
      if (entry.kind === 'create-if-absent') {
        if (currentTarget.status !== 'absent') throw new Error(`A target appeared during installation and was preserved: ${entry.path}.`);
        await fs.link(names.stagePath, target.absolutePath);
        await fs.unlink(names.stagePath);
      } else if (entry.kind === 'replace-owned-file') {
        if (currentTarget.status !== 'file' || await hashFile(currentTarget.absolutePath) !== entry.previousSha256) throw new Error(`An owned target changed during installation: ${entry.path}.`);
        const backup = resolveWithinRoot(dataRoot, entry.backupPath).absolutePath;
        await ensureParentDirectories(dataRoot, entry.backupPath);
        await fs.copyFile(currentTarget.absolutePath, backup, constants.COPYFILE_EXCL);
        if (await hashFile(backup) !== entry.previousSha256) throw new Error(`Rollback backup failed verification: ${entry.path}.`);
        await fs.rename(currentTarget.absolutePath, names.oldPath);
        try { await fs.rename(names.stagePath, target.absolutePath); }
        catch (error) {
          await fs.rename(names.oldPath, target.absolutePath).catch(() => {});
          throw error;
        }
        await fs.unlink(names.oldPath);
      } else {
        throw new Error(`Unsupported plan action: ${entry.kind}.`);
      }
      entry.status = 'committed';
      journal.phase = 'committing';
      await writeJournal(dataRoot, journal);
      completedActions += 1;
      if (typeof failureAfterAction === 'function') await failureAfterAction({ index: completedActions, entry: { ...entry } });
    }

    receipt = {
      schemaVersion: 1,
      id: `receipt-${manifest.id}-${profile.gameId}`,
      scopeId: root.scopeId,
      componentId: manifest.id,
      version: manifest.version,
      files: manifest.files.map(({ path: filePath, sha256 }) => ({ path: filePath, sha256: sha256.toLowerCase() })),
      planId: plan.planId,
      transactionId,
    };
    await saveReceipt(dataRoot, receipt);
    receiptCommitted = true;
    journal.phase = 'receipt-written';
    await writeJournal(dataRoot, journal);
    const cleanupIssues = await cleanupInstallBackups(dataRoot, entries);
    if (cleanupIssues.length) return { status: 'installed-needs-recovery', changed: true, receipt, error: cleanupIssues.join(' ') };
    await fs.unlink(journalPath);
    return { status: 'installed', changed: entries.length > 0, receipt };
  } catch (error) {
    if (receiptCommitted) return { status: 'installed-needs-recovery', changed: true, receipt, error: error.message };
    if (journal && journalPath) {
      const issues = await rollbackInstall({ root, dataRoot, journal, journalPath });
      if (issues.length) return { status: 'needs-recovery', changed: false, receipt: null, error: `${error.message} ${issues.join(' ')}` };
    }
    return { status: 'rolled-back', changed: false, receipt: null, error: error.message };
  } finally {
    await releaseLock();
  }
}

async function recoverInterruptedInstalls({ targetRoot, dataRoot: dataRootPath } = {}) {
  const root = await openRoot(targetRoot);
  const dataRoot = await openDataRoot(dataRootPath);
  if (!dataRoot) return { status: 'clean', recovered: [], issues: [] };
  const journals = await readJournals(dataRoot, root.scopeId);
  const recovered = [];
  const issues = [];
  for (const journal of journals.filter((item) => item.type !== 'uninstall')) {
    const release = await acquireLock(dataRoot, root.scopeId);
    try {
      const receipt = await require('./receipt-repository.cjs').loadReceipt(dataRoot, journal.scopeId, journal.componentId);
      const receiptCommitted = receipt?.transactionId === journal.id && receipt?.planId === journal.planId;
      if (receiptCommitted) {
        const invalidTargets = [];
        for (const entry of journal.entries) {
          const names = tempPaths(root, entry.path, journal.id, journal.entries.indexOf(entry));
          const target = await inspectTargetFile(root, entry.path);
          if (target.status !== 'file' || await hashFile(target.absolutePath) !== entry.newSha256.toLowerCase()) {
            invalidTargets.push(`The committed target no longer matches its receipt: ${entry.path}.`);
            continue;
          }
          const stageStat = await fs.lstat(names.stagePath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
          if (stageStat) {
            if (!stageStat.isFile() || await hashFile(names.stagePath) !== entry.newSha256.toLowerCase()) invalidTargets.push(`An unexpected staging file was preserved: ${entry.path}.`);
            else await fs.unlink(names.stagePath);
          }
          const oldStat = await fs.lstat(names.oldPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
          if (oldStat) {
            if (!entry.previousSha256 || !oldStat.isFile() || await hashFile(names.oldPath) !== entry.previousSha256.toLowerCase()) invalidTargets.push(`An unexpected prior-file entry was preserved: ${entry.path}.`);
            else await fs.unlink(names.oldPath);
          }
        }
        invalidTargets.push(...await cleanupInstallBackups(dataRoot, journal.entries));
        if (invalidTargets.length) issues.push({ transactionId: journal.id, issues: invalidTargets });
        else {
          await fs.unlink(resolveWithinRoot(dataRoot, journal.relativePath).absolutePath);
          recovered.push({ transactionId: journal.id, action: 'finalized' });
        }
      } else {
        const problems = await rollbackInstall({ root, dataRoot, journal, journalPath: resolveWithinRoot(dataRoot, journal.relativePath).absolutePath });
        if (problems.length) issues.push({ transactionId: journal.id, issues: problems });
        else recovered.push({ transactionId: journal.id, action: 'rolled-back' });
      }
    } finally { await release(); }
  }
  return { status: issues.length ? 'needs-review' : 'recovered', recovered, issues };
}

module.exports = { applyFileInstall, previewFileInstall, recoverInterruptedInstalls };
