'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { validateReceipt, validId } = require('@optishade/fusion-engine');
const { ensureParentDirectories, inspectDirectoryChain, inspectTargetFile, openDataRoot, resolveWithinRoot } = require('./path-guard.cjs');

async function readJson(dataRoot, relativePath) {
  const observed = await inspectTargetFile(dataRoot, relativePath);
  if (observed.status === 'absent') return null;
  let value;
  try { value = JSON.parse(await fs.readFile(observed.absolutePath, 'utf8')); }
  catch { throw new Error(`Local state is unreadable and requires review: ${relativePath}`); }
  return value;
}

async function atomicWrite(dataRoot, relativePath, contents) {
  const { absolutePath } = resolveWithinRoot(dataRoot, relativePath);
  await ensureParentDirectories(dataRoot, relativePath);
  const suffix = crypto.randomBytes(12).toString('hex');
  const tempRelative = `${relativePath}.tmp-${suffix}`;
  const temp = resolveWithinRoot(dataRoot, tempRelative).absolutePath;
  const handle = await fs.open(temp, 'wx');
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  const existing = await inspectTargetFile(dataRoot, relativePath);
  if (existing.status === 'file') {
    await fs.rename(temp, absolutePath);
  } else {
    await fs.link(temp, absolutePath);
    await fs.unlink(temp);
  }
}

function receiptPath(scopeId, componentId) {
  if (!validId(scopeId) || !validId(componentId)) throw new TypeError('Receipt keys must be safe identifiers.');
  return `receipts/${scopeId}/${componentId}.json`;
}

async function listReceipts(dataRoot, scopeId) {
  if (!dataRoot) return [];
  const relativeDirectory = `receipts/${scopeId}`;
  if (!await inspectDirectoryChain(dataRoot, relativeDirectory)) return [];
  const directory = resolveWithinRoot(dataRoot, relativeDirectory).absolutePath;
  let entries;
  try { entries = await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const receipts = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const relativePath = `receipts/${scopeId}/${entry.name}`;
    const receipt = await readJson(dataRoot, relativePath);
    if (validateReceipt(receipt).valid && receipt.scopeId === scopeId) receipts.push(receipt);
  }
  return receipts;
}

async function loadReceipts(dataRootPath, scopeId) {
  const dataRoot = await openDataRoot(dataRootPath);
  return { dataRoot, receipts: await listReceipts(dataRoot, scopeId) };
}

async function loadReceipt(dataRoot, scopeId, componentId) {
  if (!dataRoot) return null;
  const receipt = await readJson(dataRoot, receiptPath(scopeId, componentId));
  if (!receipt || !validateReceipt(receipt).valid || receipt.scopeId !== scopeId || receipt.componentId !== componentId) return null;
  return receipt;
}

async function saveReceipt(dataRoot, receipt) {
  const validation = validateReceipt(receipt);
  if (!validation.valid) throw new Error(`Refusing to save an invalid receipt: ${validation.errors.join('; ')}`);
  await atomicWrite(dataRoot, receiptPath(receipt.scopeId, receipt.componentId), `${JSON.stringify(receipt, null, 2)}\n`);
}

async function deleteReceipt(dataRoot, scopeId, componentId) {
  const relativePath = receiptPath(scopeId, componentId);
  const observed = await inspectTargetFile(dataRoot, relativePath);
  if (observed.status === 'file') await fs.unlink(observed.absolutePath);
}

async function writeJournal(dataRoot, journal) {
  if (!validId(journal.id) || !validId(journal.scopeId) || !Array.isArray(journal.entries)) throw new TypeError('Invalid transaction journal.');
  await atomicWrite(dataRoot, `transactions/${journal.id}.json`, `${JSON.stringify(journal, null, 2)}\n`);
}

async function readJournals(dataRoot, scopeId) {
  if (!await inspectDirectoryChain(dataRoot, 'transactions')) return [];
  const directory = resolveWithinRoot(dataRoot, 'transactions').absolutePath;
  let entries;
  try { entries = await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const journals = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('state-backup-')) continue;
    const relativePath = `transactions/${entry.name}`;
    const journal = await readJson(dataRoot, relativePath);
    if (journal && journal.scopeId === scopeId) journals.push({ ...journal, relativePath });
  }
  return journals;
}

async function removeJournal(dataRoot, relativePath) {
  const observed = await inspectTargetFile(dataRoot, relativePath);
  if (observed.status === 'file') await fs.unlink(observed.absolutePath);
}

module.exports = { atomicWrite, deleteReceipt, listReceipts, loadReceipt, loadReceipts, readJournals, removeJournal, saveReceipt, writeJournal };
