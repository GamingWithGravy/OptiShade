'use strict';

// DLSS frame generation on RTX 20 and 30 series cards: a community package (see
// components/dlssg-compat/component.json), downloaded on the user's PC from the author's
// official release, checked file by file, and loaded by Fusion Engine as a plugin from
// OptiShade\Plugins (its loader renamed, so the game folder keeps one loader). Used
// instead of OptiMFG on those cards, in games that have DLSS frame generation.

const fs = require('node:fs/promises');
const path = require('node:path');
const winTar = require('@optishade/win-tar');
const { downloadTo, hashFile } = require('./nvidia-runtime.cjs');

const manifest = require('../../../components/dlssg-compat/component.json');
const { t } = require('@optishade/i18n');
const ALLOWED = ['https://github.com/sdli1995/dlssg_for_sm86/releases/download/'];
const folderFor = (fetchedRuntimesDir) => path.join(fetchedRuntimesDir, 'dlssg-compat', manifest.version);

/** Every file with where it's kept, where it goes under OptiShade\Plugins, and its pinned hash. */
function dlssgCompatFiles(fetchedRuntimesDir) {
  return manifest.files.map((file) => ({ install: file.install, path: path.join(folderFor(fetchedRuntimesDir), ...file.install.split('/')), bytes: file.bytes, sha256: file.sha256 }));
}

async function hasDlssgCompat(fetchedRuntimesDir) {
  for (const file of dlssgCompatFiles(fetchedRuntimesDir)) if ((await hashFile(file.path)) !== file.sha256) return false;
  return true;
}

/** The package's settings: its factory values, with the frame count chosen (1 = 2X ... 5 = 6X). */
function dlssgCompatSettings(generatedFrames = 3) {
  const frames = Math.min(5, Math.max(1, Math.round(Number(generatedFrames) || 3)));
  return [
    '; RTX 20 and 30 frame generation settings. Managed by OptiShade (the frame count is set from the in-game Performance page).',
    '[General]', 'Enabled=1', '',
    '[FrameGeneration]', 'Engine=DLSS', `MaxGeneratedFrames=${frames}`, '',
    // Its factory values: since 0.4.3 a value it doesn't take leaves frame generation off, so only these.
    '[DLSSG]', 'Optimized=1', 'Mode=Quality', 'Preset=A', '',
    '[Logging]', 'Level=1', 'Directory=dlssg_sm86\\logs', '',
    '[Runtime]', 'Mode=Bundled', '',
    '[SuperResolution]', 'Mode=Off', '',
  ].join('\n');
}

/** Downloads the release once (about 139 MB) and keeps the four files it needs. */
async function ensureDlssgCompat({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, onStep = null, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') }) {
  if (await hasDlssgCompat(fetchedRuntimesDir)) {
    onStep?.('dlssg-compat', 'done', t('Version {version}, already downloaded and checked', { version: manifest.version }));
    return { files: dlssgCompatFiles(fetchedRuntimesDir) };
  }
  const dir = folderFor(fetchedRuntimesDir);
  const zip = path.join(dir, 'download.zip');
  const work = path.join(dir, 'unpack');
  const mb = (value) => `${Math.round(value / (1024 * 1024))} MB`;
  try {
    await fs.mkdir(dir, { recursive: true });
    await downloadTo(manifest.archive.url, zip, manifest.archive, fetchImpl, (got) => onStep?.('dlssg-compat', 'running', t("{done} of {total} from the author's official GitHub release", { done: mb(got), total: mb(manifest.archive.bytes) })), ALLOWED);
    await fs.rm(work, { recursive: true, force: true });
    await fs.mkdir(work, { recursive: true });
    try {
      winTar.unpack({ zip, into: work, entries: manifest.files.map((file) => file.entry), tarPath });
    } catch {
      throw new Error(t("the files couldn't be taken out of the download"));
    }
    for (const file of manifest.files) {
      const from = path.join(work, ...file.entry.split('/'));
      if ((await hashFile(from)) !== file.sha256) throw new Error(t("{file} in the download doesn't match the checked file", { file: path.basename(file.entry) }));
      const to = path.join(dir, ...file.install.split('/'));
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(from, to);
    }
  } catch (error) {
    throw new Error(t("Couldn't set up OptiMFG for RTX 20 and 30: {reason}. Check your internet connection and try again.", { reason: error.name === 'AbortError' ? t('the download took too long') : error.message }));
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    await fs.rm(zip, { force: true }).catch(() => {});
  }
  onStep?.('dlssg-compat', 'done', t("Version {version}, from the author's official GitHub release, checked", { version: manifest.version }));
  return { files: dlssgCompatFiles(fetchedRuntimesDir) };
}

module.exports = { ensureDlssgCompat, hasDlssgCompat, dlssgCompatFiles, dlssgCompatSettings, DLSSG_COMPAT: manifest };
