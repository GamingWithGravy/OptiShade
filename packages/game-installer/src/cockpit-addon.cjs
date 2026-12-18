'use strict';

// GlassFix by IFreemz (Glass Cockpit DLSS Fix) is the author's official release,
// used unmodified; the author allows OptiShade to install it. It isn't shipped in
// OptiShade's package: when a game gets it, the release's .addon64 is downloaded
// from GitHub on the user's PC, checked against the pin in
// components/glass-cockpit-fix/component.json and kept in OptiShade's data folder.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const manifest = require('../../../components/glass-cockpit-fix/component.json');
const { t } = require('@optishade/i18n');
const FILE = 'glass-cockpit-dlss-fix.addon64';
const URL_PREFIX = 'https://github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix/releases/download/';
const TIMEOUT_MS = 60_000;
const SETTLE_MS = 1500;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

async function readRelease(file, releases) {
  try {
    const hash = sha256(await fs.readFile(file));
    return releases.find((release) => release.addon.sha256 === hash) || null;
  } catch {
    return null;
  }
}

async function download(url, fetchImpl) {
  if (!url.startsWith(URL_PREFIX)) throw new Error(t('unexpected download address'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(t('the server answered {status}', { status: response.status }));
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Makes GlassFix available and returns where it is and which release it is.
 * @param {{fetchedRuntimesDir: string, fetchImpl?: Function, settleMs?: number, releases?: object[]}} options
 * @returns {Promise<{path: string, version: string}>}
 */
async function ensureCockpitAddon({ fetchedRuntimesDir, fetchImpl = globalThis.fetch, settleMs = SETTLE_MS, releases = manifest.releases }) {
  const target = path.join(fetchedRuntimesDir, 'glass-cockpit-fix', FILE);
  const existing = await readRelease(target, releases);
  if (existing && existing === releases[0]) return { path: target, version: existing.version };

  const notes = [];
  for (const release of releases) {
    try {
      const bytes = await download(release.addon.url, fetchImpl);
      if (bytes.length !== release.addon.bytes || sha256(bytes) !== release.addon.sha256) throw new Error(t("the download doesn't match the official release"));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes);
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      if ((await readRelease(target, releases)) !== release) throw Object.assign(new Error(t('it was blocked or removed as soon as it was saved, most likely by antivirus')), { antivirus: true });
      return { path: target, version: release.version };
    } catch (error) {
      notes.push(t('GlassFix {version}: {reason}.', { version: release.version, reason: error.name === 'AbortError' ? t('the download took too long') : error.message }));
    }
  }
  // An older pinned copy already here still works.
  if (existing) return { path: target, version: existing.version };
  await fs.rm(target, { force: true }).catch(() => {});
  throw new Error(t("GlassFix couldn't be set up. {notes} Check your internet connection.", { notes: notes.join(' ') }));
}

module.exports = { ensureCockpitAddon, COCKPIT_ADDON_FILE: FILE, COCKPIT_ATTRIBUTION: manifest.attribution };
