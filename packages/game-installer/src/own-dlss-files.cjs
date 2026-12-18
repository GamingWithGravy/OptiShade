'use strict';

// The user's own DLSS files, used instead of NVIDIA's pinned ones (for example an
// older or newer DLSS version they prefer). Each picked file is checked (a 64-bit
// NVIDIA DLSS library) and recognised from its own version information, not only
// its name: upscaling (nvngx_dlss.dll), ray reconstruction (nvngx_dlssd.dll) or
// frame generation (nvngx_dlssg.dll). A copy is kept in OptiShade's data folder;
// games get it on their next install or update, in place of NVIDIA's copy.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readPeFile, readStringValue } = require('@optishade/pe-inspect');
const { t } = require('@optishade/i18n');

// The labels are marked here and translated where they're handed out (t(label)); the records keep the English.
const N_ = (text) => text;
const KINDS = [
  { name: 'nvngx_dlssd.dll', label: N_('Ray reconstruction'), match: /ray reconstruction|dlss-?d\b/i },
  { name: 'nvngx_dlssg.dll', label: N_('Frame generation'), match: /dlss-?g\b|frame generation/i },
  { name: 'nvngx_dlss.dll', label: N_('Upscaling'), match: /super ?sampling|\bdlss\b/i },
];
const MAX_BYTES = 512 * 1024 * 1024;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const folderOf = (fetchedRuntimesDir) => path.join(fetchedRuntimesDir, 'nvidia', 'yours');
const recordFile = (fetchedRuntimesDir) => path.join(folderOf(fetchedRuntimesDir), 'yours.json');

async function readRecords(fetchedRuntimesDir) {
  return fs.readFile(recordFile(fetchedRuntimesDir), 'utf8').then(JSON.parse).catch(() => ({}));
}

/** The kept files that are still unchanged, by file name. */
async function readOwnDlssFiles(fetchedRuntimesDir) {
  const records = await readRecords(fetchedRuntimesDir);
  const out = {};
  for (const [name, record] of Object.entries(records)) {
    if (!KINDS.some((kind) => kind.name === name)) continue;
    const file = path.join(folderOf(fetchedRuntimesDir), name);
    const bytes = await fs.readFile(file).catch(() => null);
    if (bytes && sha256(bytes) === record.sha256) out[name] = { ...record, label: t(KINDS.find((kind) => kind.name === name).label), path: file };
  }
  return out;
}

/** Which DLSS file this is, from the file itself. Throws with a plain reason when it isn't one. */
async function identify(source) {
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size < 1024 || stat.size > MAX_BYTES) throw new Error(t("{file} isn't a DLSS file.", { file: path.basename(source) }));
  const pe = await readPeFile(source).catch(() => null);
  if (!pe || !pe.isDll || pe.bitness !== 64) throw new Error(t("{file} can't be one of NVIDIA's DLSS files.", { file: path.basename(source) }));
  const bytes = await fs.readFile(source);
  const product = readStringValue(bytes, 'ProductName') || '';
  const description = readStringValue(bytes, 'FileDescription') || '';
  const company = readStringValue(bytes, 'CompanyName') || '';
  const text = `${product} ${description}`;
  if (!/nvidia/i.test(`${company} ${text}`)) throw new Error(t("{file} isn't from NVIDIA.", { file: path.basename(source) }));
  if (/dlssnr|neural/i.test(`${path.basename(source)} ${text}`)) throw new Error(t('{file} is a DLSS 5 file: add it with "Add your DLSS 5 file" instead.', { file: path.basename(source) }));
  const kind = KINDS.find((item) => item.match.test(product)) || KINDS.find((item) => item.name === path.basename(source).toLowerCase());
  if (!kind) throw new Error(t("{file} isn't one of NVIDIA's DLSS upscaling, ray reconstruction or frame generation files.", { file: path.basename(source) }));
  const version = (readStringValue(bytes, 'FileVersion') || readStringValue(bytes, 'ProductVersion') || '').replace(/,\s*/g, '.').replace(/\.0$/, '');
  return { kind, bytes, version: version || null, product };
}

/** Checks and keeps the files the user picked. Returns what was added and what wasn't, with reasons. */
async function addOwnDlssFiles(fetchedRuntimesDir, sources) {
  const records = await readRecords(fetchedRuntimesDir);
  const added = [];
  const refused = [];
  for (const source of sources.slice(0, 10)) {
    try {
      const { kind, bytes, version, product } = await identify(source);
      await fs.mkdir(folderOf(fetchedRuntimesDir), { recursive: true });
      await fs.writeFile(path.join(folderOf(fetchedRuntimesDir), kind.name), bytes);
      records[kind.name] = { sha256: sha256(bytes), size: bytes.length, version, product, label: kind.label, from: path.basename(source), addedAt: new Date().toISOString() };
      added.push({ name: kind.name, label: t(kind.label), version });
    } catch (error) {
      refused.push({ file: path.basename(source), reason: error.message });
    }
  }
  await fs.mkdir(folderOf(fetchedRuntimesDir), { recursive: true });
  await fs.writeFile(recordFile(fetchedRuntimesDir), `${JSON.stringify(records, null, 2)}\n`);
  return { added, refused };
}

/** Back to NVIDIA's pinned file for this one (games change on their next update). */
async function removeOwnDlssFile(fetchedRuntimesDir, name) {
  if (!KINDS.some((kind) => kind.name === name)) throw new Error(t('Unknown DLSS file.'));
  const records = await readRecords(fetchedRuntimesDir);
  delete records[name];
  await fs.rm(path.join(folderOf(fetchedRuntimesDir), name), { force: true });
  await fs.mkdir(folderOf(fetchedRuntimesDir), { recursive: true });
  await fs.writeFile(recordFile(fetchedRuntimesDir), `${JSON.stringify(records, null, 2)}\n`);
}

/** The version written in a DLSS file (null when it can't be read or isn't one). */
async function dlssFileVersion(file) {
  try {
    return (await identify(file)).version;
  } catch {
    return null;
  }
}

module.exports = {
  dlssFileVersion, readOwnDlssFiles, addOwnDlssFiles, removeOwnDlssFile,
  // A getter, so the labels the Components page shows follow the launcher's language at the time.
  get OWN_DLSS_KINDS() { return KINDS.map(({ name, label }) => ({ name, label: t(label) })); },
};
