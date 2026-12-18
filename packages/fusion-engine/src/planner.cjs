'use strict';

const crypto = require('node:crypto');
const { evaluateCompatibility } = require('./compatibility.cjs');
const { HASH, isRecord, normalizeRelativePath, validId, validateComponentManifest, validateGameProfile } = require('./validation.cjs');

function canonical(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function buildInstallPlan({ profile, manifest, installedComponents = [], claimedSlots = [], inventory } = {}) {
  const profileCheck = validateGameProfile(profile);
  const manifestCheck = validateComponentManifest(manifest);
  const compatibility = evaluateCompatibility({ profile, manifest, installedComponents, claimedSlots });
  const blockers = [];
  let selectedRoute = null;
  if (!profileCheck.valid) blockers.push(...profileCheck.errors.map((item) => `Profile: ${item}`));
  if (!manifestCheck.valid) blockers.push(...manifestCheck.errors.map((item) => `Manifest: ${item}`));
  if (compatibility.status === 'unsupported' || compatibility.status === 'conflicting') blockers.push(...compatibility.reasons);
  if (compatibility.status === 'needs-runtime-verification') blockers.push(...compatibility.reasons);
  if (profileCheck.valid && profile.process.status !== 'closed') blockers.push('Close the game and confirm that its process is not running.');
  if (!isRecord(inventory) || inventory.status !== 'complete' || inventory.scopeId !== (profileCheck.valid && profile.install.scopeId) || !Array.isArray(inventory.files)) blockers.push('A complete inventory for the selected scope is required before planning.');
  else {
    const seenPaths = new Set();
    for (const entry of inventory.files) {
      const path = entry && normalizeRelativePath(entry.path);
      if (!path || !HASH.test(entry.sha256 || '') || !['owned', 'foreign', 'unknown'].includes(entry.ownership)) {
        blockers.push('Inventory contains an invalid path, hash, or ownership label.');
        break;
      }
      const key = path.toLowerCase();
      if (seenPaths.has(key)) {
        blockers.push(`Inventory contains duplicate target paths: ${path}`);
        break;
      }
      seenPaths.add(key);
      if (entry.ownership === 'owned' && (!validId(entry.ownerComponentId) || !HASH.test(entry.receiptHash || ''))) {
        blockers.push(`Owned inventory entry lacks valid receipt evidence: ${path}`);
        break;
      }
    }
    if (manifestCheck.valid) {
      selectedRoute = manifest.routes.find((route) => route.id === compatibility.routeId) || null;
      const requiredPaths = [
        ...manifest.files.map((file) => normalizeRelativePath(file.path)),
        ...(selectedRoute && Array.isArray(selectedRoute.conflictPaths) ? selectedRoute.conflictPaths.map(normalizeRelativePath) : []),
      ].filter(Boolean);
      if (inventory.coverage !== undefined) {
        const coverage = inventory.coverage;
        if (!isRecord(coverage) || coverage.kind !== 'exact-paths' || coverage.complete !== true || !Array.isArray(coverage.paths)) {
          blockers.push('Scoped inventory coverage is invalid or incomplete.');
        } else {
          const covered = new Set();
          for (const item of coverage.paths) {
            const safePath = normalizeRelativePath(item);
            if (!safePath || covered.has(safePath.toLowerCase())) {
              blockers.push('Scoped inventory coverage contains an unsafe or duplicate path.');
              break;
            }
            covered.add(safePath.toLowerCase());
          }
          if (requiredPaths.some((item) => !covered.has(item.toLowerCase()))) blockers.push('Scoped inventory does not cover every declared destination and conflict path.');
        }
      }
      if (selectedRoute && Array.isArray(selectedRoute.conflictPaths)) {
        for (const conflictPath of selectedRoute.conflictPaths) {
          const existing = inventory.files.find((entry) => entry.path.toLowerCase() === conflictPath.toLowerCase());
          if (existing) blockers.push(`Known conflicting target path already exists and must be reviewed before installation: ${conflictPath}`);
        }
      }
    }
  }

  const actions = [];
  if (!blockers.length) {
    for (const file of manifest.files) {
      const path = normalizeRelativePath(file.path);
      const existing = inventory.files.find((entry) => entry && typeof entry.path === 'string' && entry.path.toLowerCase() === path.toLowerCase());
      if (!existing) {
        actions.push({ kind: 'create-if-absent', path, sha256: file.sha256, size: file.size, ownerComponentId: manifest.id });
        continue;
      }
      const ownedExact = existing.ownership === 'owned'
        && existing.ownerComponentId === manifest.id
        && typeof existing.receiptHash === 'string'
        && existing.sha256.toLowerCase() === existing.receiptHash.toLowerCase();
      if (!ownedExact) {
        blockers.push(`Target already exists and is not proven unchanged ownership by ${manifest.id}: ${path}`);
        continue;
      }
      if (existing.sha256.toLowerCase() === file.sha256.toLowerCase()) actions.push({ kind: 'keep-identical-owned-file', path, sha256: file.sha256, ownerComponentId: manifest.id });
      else actions.push({ kind: 'replace-owned-file', path, sha256: file.sha256, previousSha256: existing.sha256, size: file.size, ownerComponentId: manifest.id });
    }
  }

  const status = blockers.length ? 'blocked' : compatibility.status === 'experimental' ? 'review-required' : 'ready';
  const plan = {
    schemaVersion: 1,
    status,
    scopeId: profileCheck.valid && profile.install.status === 'selected' ? profile.install.scopeId : null,
    profileId: profileCheck.valid ? profile.id : null,
    componentId: manifestCheck.valid ? manifest.id : null,
    componentVersion: manifestCheck.valid ? manifest.version : null,
    selectedRouteId: compatibility.routeId,
    compatibility,
    preconditions: ['Selected game scope remains unchanged.', 'Game process is closed.', 'Observed target inventory still matches this plan.'],
    actions: blockers.length ? [] : actions,
    blockers,
    reviewRequired: status !== 'ready' || compatibility.reviewRequired,
    executable: false,
    note: 'Decision record only. It contains no absolute destination, shell command, or executable file operation.',
  };
  const fingerprintInput = { plan, profile, manifest, inventory, installedComponents, claimedSlots };
  const planFingerprint = crypto.createHash('sha256').update(canonical(fingerprintInput), 'utf8').digest('hex');
  const planLabel = `plan-${manifestCheck.valid ? manifest.id : 'invalid'}-${profileCheck.valid ? profile.id : 'invalid'}-${manifestCheck.valid ? manifest.version.replace(/[^a-zA-Z0-9.-]/g, '-') : 'invalid'}`;
  return { ...plan, planId: `${planLabel}-${planFingerprint.slice(0, 20)}`, planFingerprint };
}

module.exports = { buildInstallPlan };
