'use strict';

// The user's own DLSS 5 file (nvngx_dlssnr.dll). NVIDIA doesn't publish it for
// download, so OptiShade doesn't fetch it: the user picks the file they have, it is
// checked (a 64-bit NVIDIA DLSS library), and a copy is kept in OptiShade's data
// folder. Installs then place it beside the game EXE, where Fusion Engine looks for
// it, as one of OptiShade's recorded files (removed again with the install).

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readPeFile, readStringValue } = require('@optishade/pe-inspect');
const { t } = require('@optishade/i18n');

const FILE = 'nvngx_dlssnr.dll';
const MAX_BYTES = 2 * 1024 * 1024 * 1024;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const folderOf = (dataDir) => path.join(dataDir, 'dlss5');

/** The kept DLSS 5 file, checked against its record; null when there's none. */
async function readDlss5File(dataDir) {
  const record = await fs.readFile(path.join(folderOf(dataDir), 'dlss5.json'), 'utf8').then(JSON.parse).catch(() => null);
  if (!record) return null;
  const file = path.join(folderOf(dataDir), FILE);
  const bytes = await fs.readFile(file).catch(() => null);
  if (!bytes || sha256(bytes) !== record.sha256) return null;
  return { ...record, path: file };
}

/** Checks a file the user picked and keeps a copy. Throws with a plain reason when it isn't one. */
async function addDlss5File(dataDir, source) {
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size < 1024 || stat.size > MAX_BYTES) throw new Error(t("That file isn't a DLSS 5 file."));
  const pe = await readPeFile(source).catch(() => null);
  if (!pe || !pe.isDll || pe.bitness !== 64) throw new Error(t("That file can't be NVIDIA's DLSS 5 file."));
  const bytes = await fs.readFile(source);
  const product = readStringValue(bytes, 'ProductName') || '';
  const description = readStringValue(bytes, 'FileDescription') || '';
  const version = (readStringValue(bytes, 'ProductVersion') || readStringValue(bytes, 'FileVersion') || '').replace(/,\s*/g, '.');
  if (!/nvidia/i.test(`${product} ${description}`) || !/dlss|neural|ngx/i.test(`${product} ${description}`)) {
    throw new Error(t("That file isn't NVIDIA's DLSS 5 file. Pick {file} from NVIDIA's DLSS 5 release.", { file: 'nvngx_dlssnr.dll' }));
  }
  // The DLSS upscaler and frame generation files are NVIDIA DLSS too, but not DLSS 5.
  if (!/dlssnr/i.test(path.basename(source)) && !/neural/i.test(`${product} ${description}`)) {
    throw new Error(t("That's {file}, one of NVIDIA's other DLSS files. DLSS 5 is {dlss5}.", { file: path.basename(source), dlss5: 'nvngx_dlssnr.dll' }));
  }
  await fs.mkdir(folderOf(dataDir), { recursive: true });
  const target = path.join(folderOf(dataDir), FILE);
  await fs.writeFile(target, bytes);
  const record = { sha256: sha256(bytes), size: bytes.length, version: version || null, product, description, from: path.basename(source), addedAt: new Date().toISOString() };
  await fs.writeFile(path.join(folderOf(dataDir), 'dlss5.json'), `${JSON.stringify(record, null, 2)}\n`);
  return { ...record, path: target };
}

/** Forgets the kept copy (games that have it keep theirs until they're updated or uninstalled). */
async function removeDlss5File(dataDir) {
  await fs.rm(folderOf(dataDir), { recursive: true, force: true });
}

module.exports = { readDlss5File, addDlss5File, removeDlss5File, DLSS5_FILE: FILE };
