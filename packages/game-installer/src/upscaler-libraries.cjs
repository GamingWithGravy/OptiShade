'use strict';

// Intel's XeSS and AMD's FidelityFX runtime files (upscaling and frame generation) that
// Fusion Engine uses for XeSS, FSR and their frame generation, from the vendors' own
// GitHub releases and repositories, unmodified. Not shipped in OptiShade's package: a
// Fusion Engine install downloads them on the user's PC, checks every file against the
// hash pinned in components/upscaler-libraries/component.json, and keeps one copy for
// every game.
//
//   <fetchedRuntimesDir>/upscaler-libraries/<version>/<file>.dll

const fs = require('node:fs/promises');
const path = require('node:path');
const winTar = require('@optishade/win-tar');
const { downloadTo, hashFile } = require('./nvidia-runtime.cjs');

const manifest = require('../../../components/upscaler-libraries/component.json');
const { t } = require('@optishade/i18n');
const ALLOWED = ['https://github.com/intel/xess/releases/download/', 'https://raw.githubusercontent.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK/', 'https://api.nuget.org/v3-flatcontainer/microsoft.direct3d.d3d12/'];

const folderFor = (fetchedRuntimesDir) => path.join(fetchedRuntimesDir, 'upscaler-libraries', manifest.version);
const allFiles = () => manifest.sources.flatMap((source) => source.files);

/** Every file, where it is kept (for the file list), with its pinned size and hash. */
function upscalerLibraryFiles(fetchedRuntimesDir) {
  // folder: where it goes under OptiShade (Upscalers, or D3D12 for the Agility SDK).
  return allFiles().map((file) => ({ name: file.name, folder: file.folder || 'Upscalers', path: path.join(folderFor(fetchedRuntimesDir), file.name), bytes: file.bytes, sha256: file.sha256 }));
}

async function missing(fetchedRuntimesDir) {
  const out = [];
  for (const file of upscalerLibraryFiles(fetchedRuntimesDir)) if ((await hashFile(file.path)) !== file.sha256) out.push(file.name);
  return out;
}

/** True when every file is here and unchanged. */
async function hasUpscalerLibraries(fetchedRuntimesDir) {
  return (await missing(fetchedRuntimesDir)).length === 0;
}

/**
 * Downloads what's missing. onStep(id, state, detail) reports to the install checklist ('upscalers').
 * @param {{fetchedRuntimesDir: string, fetchImpl?: Function, onStep?: Function, tarPath?: string}} options
 */
async function ensureUpscalerLibraries({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, onStep = null, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') }) {
  const dir = folderFor(fetchedRuntimesDir);
  const need = new Set(await missing(fetchedRuntimesDir));
  if (!need.size) {
    onStep?.('upscalers', 'done', t('{name}, already downloaded and checked', { name: manifest.label }));
    return { dir, files: upscalerLibraryFiles(fetchedRuntimesDir) };
  }
  await fs.mkdir(dir, { recursive: true });
  const mb = (value) => `${Math.round(value / (1024 * 1024))} MB`;
  for (const source of manifest.sources) {
    const wanted = source.files.filter((file) => need.has(file.name));
    if (!wanted.length) continue;
    try {
      if (source.archive) {
        // A release zip: downloaded once, the files taken out with Windows' own tar, the zip deleted.
        const zip = path.join(dir, `${source.id}.zip`);
        const work = path.join(dir, `${source.id}-unpack`);
        try {
          await downloadTo(source.archive.url, zip, source.archive, fetchImpl, (got) => onStep?.('upscalers', 'running', t('{vendor}: {done} of {total}', { vendor: source.vendor, done: mb(got), total: mb(source.archive.bytes) })), ALLOWED);
          await fs.rm(work, { recursive: true, force: true });
          await fs.mkdir(work, { recursive: true });
          try {
            winTar.unpack({ zip, into: work, entries: wanted.map((file) => file.entry), tarPath });
          } catch {
            throw new Error(t("the files couldn't be taken out of the download"));
          }
          for (const file of wanted) {
            const from = path.join(work, ...file.entry.split('/'));
            if ((await hashFile(from)) !== file.sha256) throw new Error(t("{file} in the download doesn't match the checked file", { file: file.name }));
            await fs.rename(from, path.join(dir, file.name));
          }
        } finally {
          await fs.rm(work, { recursive: true, force: true }).catch(() => {});
          await fs.rm(zip, { force: true }).catch(() => {});
        }
      } else {
        // Files in the vendor's repository at the pinned commit.
        for (const file of wanted) {
          const url = `https://raw.githubusercontent.com/${source.repository.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '')}/${source.commit}/${file.entry}`;
          await downloadTo(url, path.join(dir, file.name), file, fetchImpl, (got) => onStep?.('upscalers', 'running', `${source.vendor}: ${file.name} ${mb(got)}`), ALLOWED);
        }
      }
    } catch (error) {
      throw new Error(t("Couldn't download {vendor}'s {what} files: {reason}. Check your internet connection and try again.", { vendor: source.vendor, what: source.what, reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
    }
  }
  onStep?.('upscalers', 'done', t("{name}, from the vendors' official releases, checked", { name: manifest.label }));
  return { dir, files: upscalerLibraryFiles(fetchedRuntimesDir) };
}

module.exports = { ensureUpscalerLibraries, hasUpscalerLibraries, upscalerLibraryFiles, UPSCALER_LIBRARIES: manifest };
