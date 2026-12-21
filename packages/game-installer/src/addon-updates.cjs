'use strict';

// Update checks for the add-ons OptiShade installs from their authors' official
// GitHub releases (GlassFix by IFreemz, AtmosphereMod by tomwhoca).
//
// When the launcher starts it asks GitHub for each add-on's latest release. A newer
// release is offered only when GitHub publishes the SHA-256 digest of its file, so
// the download is still checked byte for byte before anything is installed, exactly
// like the releases pinned in components/. Nothing is installed by the check
// itself: the user updates each game through the reviewed install.

const fs = require('node:fs/promises');
const path = require('node:path');

const glassManifest = require('../../../components/glass-cockpit-fix/component.json');
const atmosphereManifest = require('../../../components/atmosphere-mod/component.json');
const toneMapperManifest = require('../../../components/fs24-tonemapper/component.json');
const { t } = require('@optishade/i18n');

const TIMEOUT_MS = 15_000;

const SOURCES = Object.freeze([
  {
    id: 'glassFix',
    name: 'GlassFix by IFreemz',
    repo: 'IFreemz/msfs2024-glass-cockpit-dlss-fix',
    role: 'glass-cockpit-fix',
    asset: /^glass-cockpit-dlss-fix\.addon64$/i,
    pinned: glassManifest.releases,
    toRelease: (tag, version, asset) => ({ version, tag, published: null, addon: asset }),
  },
  {
    id: 'atmosphere',
    name: 'AtmosphereMod by tomwhoca',
    repo: 'tomwhoca/AtmosphereMod',
    role: 'atmosphere-mod',
    asset: /^AtmosphereMod-[\d.]+\.zip$/i,
    pinned: atmosphereManifest.releases,
    toRelease: (tag, version, asset) => ({ version, tag, published: null, zip: asset, folder: `AtmosphereMod-${version}`, addon: { name: 'AtmosphereMod.addon64', sha256: null } }),
  },
  {
    id: 'toneMapper',
    name: 'FS24 Native Tonemapper by Lupo',
    repo: 'SVitalini/FS24-Native-Tonemapper',
    role: 'fs24-tonemapper',
    asset: /^FS24_Native_Tonemapper_[\d.]+\.zip$/i,
    pinned: toneMapperManifest.releases,
    toRelease: (tag, version, asset) => ({ version, tag, published: null, zip: asset, folder: `FS24_Native_Tonemapper_${version}`, addon: { name: 'FS24NativeTonemapper.addon64', sha256: null } }),
  },
]);

/** Compares dotted version numbers: positive when a is newer. */
function compareVersions(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function latestRelease(source, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${source.repo}/releases/latest`, {
      signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OptiShade' },
    });
    if (!response.ok) throw new Error(t('GitHub answered {status}', { status: response.status }));
    const body = await response.json();
    if (body.draft || body.prerelease) return null;
    const version = String(body.tag_name || '').replace(/^v/, '');
    const asset = (body.assets || []).find((item) => source.asset.test(item.name));
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || '')?.[1];
    if (!version || !asset || !digest) return null; // no checkable file: not offered
    const prefix = `https://github.com/${source.repo}/releases/download/`;
    if (!String(asset.browser_download_url).startsWith(prefix)) return null;
    const release = source.toRelease(body.tag_name, version, { name: asset.name, url: asset.browser_download_url, bytes: asset.size, sha256: digest.toLowerCase() });
    release.published = body.published_at || null;
    return release;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks GitHub for each add-on's latest release and saves what it found.
 * @returns {Promise<{checkedAt: string, addons: Array<{id: string, name: string, pinned: string, latest: object|null, newer: boolean, error: string|null}>}>}
 */
async function checkAddonUpdates({ stateFile, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  const addons = [];
  for (const source of SOURCES) {
    const pinned = source.pinned[0].version;
    try {
      const latest = await latestRelease(source, fetchImpl);
      addons.push({ id: source.id, name: source.name, pinned, latest, newer: Boolean(latest && compareVersions(latest.version, pinned) > 0), error: null });
    } catch (error) {
      addons.push({ id: source.id, name: source.name, pinned, latest: null, newer: false, error: error.name === 'AbortError' ? t('GitHub didn’t answer in time') : error.message });
    }
  }
  const state = { checkedAt: now().toISOString(), addons };
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  return state;
}

async function readUpdateState(stateFile) {
  try {
    return JSON.parse(await fs.readFile(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The releases to install from, newest first: the latest checked release from GitHub
 * (when it's newer than the pins), then the pinned ones.
 */
async function releasesFor(id, stateFile) {
  const source = SOURCES.find((item) => item.id === id);
  if (!source) throw new Error(`unknown add-on ${id}`);
  const state = await readUpdateState(stateFile);
  const latest = state?.addons.find((item) => item.id === id && item.newer)?.latest;
  return latest ? [latest, ...source.pinned] : [...source.pinned];
}

/**
 * The version of an add-on file in a game, from its SHA-256: the pins, the latest
 * checked release, and AtmosphereMod releases OptiShade has unpacked (their add-on's
 * hash is recorded when the checked zip is unpacked). null when it isn't known.
 */
async function installedVersion(id, sha256, { stateFile, fetchedRuntimesDir }) {
  if (!sha256) return null;
  const releases = await releasesFor(id, stateFile);
  for (const release of releases) if (release.addon?.sha256 === sha256) return release.version;
  if (id === 'atmosphere' && fetchedRuntimesDir) {
    const dir = path.join(fetchedRuntimesDir, 'atmosphere-mod');
    for (const version of await fs.readdir(dir).catch(() => [])) {
      const record = await fs.readFile(path.join(dir, version, 'verified.json'), 'utf8').then(JSON.parse).catch(() => null);
      if (record?.addonSha256 === sha256) return record.version;
    }
  }
  return null;
}

module.exports = { checkAddonUpdates, readUpdateState, releasesFor, installedVersion, compareVersions, ADDON_UPDATE_SOURCES: SOURCES };
