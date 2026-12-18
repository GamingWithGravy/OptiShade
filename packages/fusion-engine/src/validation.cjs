'use strict';

const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/;
const HASH = /^[a-f0-9]{64}$/i;
const APIS = new Set(['d3d11', 'd3d12', 'vulkan', 'opengl']);
const ARCHITECTURES = new Set(['x86', 'x64', 'arm64', 'any']);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validId(value) {
  return typeof value === 'string' && value.length <= 64 && ID.test(value);
}

function normalizeRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return null;
  if (value.startsWith('/') || value.includes('\\') || /[<>:"|?*]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const segments = value.split('/');
  if (segments.some((part) => part.length === 0 || part === '.' || part === '..')) return null;
  if (segments.some((part) => part.endsWith('.') || part.endsWith(' '))) return null;
  if (segments.some((part) => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) return null;
  return value;
}

function validateGameProfile(profile) {
  const errors = [];
  if (!isRecord(profile)) return { valid: false, errors: ['profile must be an object'] };
  if (profile.schemaVersion !== 1) errors.push('profile schemaVersion must be 1');
  if (!validId(profile.id)) errors.push('profile id must be a safe identifier');
  if (!validId(profile.gameId)) errors.push('gameId must be a safe identifier');
  if (typeof profile.displayName !== 'string' || profile.displayName.trim().length < 1 || profile.displayName.length > 120) errors.push('displayName must be 1 to 120 characters');

  if (!isRecord(profile.install) || !['selected', 'unresolved'].includes(profile.install.status)) {
    errors.push('install status must be selected or unresolved');
  } else if (profile.install.status === 'selected' && !validId(profile.install.scopeId)) {
    errors.push('a selected install requires a safe scopeId');
  }

  if (!isRecord(profile.process) || !['closed', 'running', 'unknown'].includes(profile.process.status)) {
    errors.push('process status must be closed, running, or unknown');
  }

  if (!isRecord(profile.runtime) || !['observed', 'documented', 'unknown'].includes(profile.runtime.status)) {
    errors.push('runtime status must be observed, documented, or unknown');
  } else if (profile.runtime.status === 'unknown') {
    if (profile.runtime.api !== 'unknown') errors.push('unknown runtime evidence must use api unknown');
  } else {
    if (!APIS.has(profile.runtime.api)) errors.push('runtime api is not supported by this schema');
    if (!validId(profile.runtime.sourceId)) errors.push('runtime evidence requires a safe sourceId');
  }

  if (!isRecord(profile.build) || !['observed', 'unknown'].includes(profile.build.status)) errors.push('build evidence must be observed or unknown');
  else if (profile.build.status === 'observed' && (!validId(profile.build.value) || !validId(profile.build.sourceId))) errors.push('observed build evidence requires a safe value and sourceId');
  if (!isRecord(profile.architecture) || !['observed', 'unknown'].includes(profile.architecture.status)) errors.push('architecture evidence must be observed or unknown');
  else if (profile.architecture.status === 'observed' && (!['x86', 'x64', 'arm64'].includes(profile.architecture.value) || !validId(profile.architecture.sourceId))) errors.push('observed architecture requires a supported value and sourceId');
  else if (profile.architecture.status === 'unknown' && profile.architecture.value !== 'unknown') errors.push('unknown architecture evidence must use value unknown');

  if (profile.selectedRoutes !== undefined) {
    if (!isRecord(profile.selectedRoutes)) errors.push('selectedRoutes must be an object');
    else {
      for (const [componentId, routeId] of Object.entries(profile.selectedRoutes)) {
        if (!validId(componentId) || !validId(routeId)) errors.push('selectedRoutes keys and values must be safe identifiers');
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function validateComponentManifest(manifest) {
  const errors = [];
  if (!isRecord(manifest)) return { valid: false, errors: ['manifest must be an object'] };
  if (manifest.schemaVersion !== 1) errors.push('manifest schemaVersion must be 1');
  if (!validId(manifest.id)) errors.push('manifest id must be a safe identifier');
  if (!VERSION.test(manifest.version || '')) errors.push('manifest version must use numeric major.minor.patch form');
  if (typeof manifest.displayName !== 'string' || manifest.displayName.trim().length < 1 || manifest.displayName.length > 120) errors.push('displayName must be 1 to 120 characters');
  if (!ARCHITECTURES.has(manifest.architecture)) errors.push('architecture is not supported by this schema');
  if (!['stable', 'experimental'].includes(manifest.channel)) errors.push('channel must be stable or experimental');

  for (const field of ['supportedGameIds', 'dependencies', 'conflicts']) {
    if (!Array.isArray(manifest[field]) || manifest[field].some((item) => !validId(item))) errors.push(`${field} must be an array of safe identifiers`);
    else if (new Set(manifest[field]).size !== manifest[field].length) errors.push(`${field} must not contain duplicates`);
  }

  if (!Array.isArray(manifest.supportedBuilds)) errors.push('supportedBuilds must be an array');
  else {
    const gameBuildIds = new Set();
    for (const entry of manifest.supportedBuilds) {
      if (!isRecord(entry) || !validId(entry.gameId) || !Array.isArray(entry.buildIds) || entry.buildIds.length === 0 || entry.buildIds.some((id) => !validId(id))) {
        errors.push('each supportedBuilds entry requires a gameId and one or more safe build ids');
        continue;
      }
      if (gameBuildIds.has(entry.gameId)) errors.push(`duplicate supported build entry: ${entry.gameId}`);
      gameBuildIds.add(entry.gameId);
      if (Array.isArray(manifest.supportedGameIds) && !manifest.supportedGameIds.includes(entry.gameId)) errors.push(`build entry is not listed as supported: ${entry.gameId}`);
      if (new Set(entry.buildIds).size !== entry.buildIds.length) errors.push(`duplicate build id for ${entry.gameId}`);
    }
    if (Array.isArray(manifest.supportedGameIds) && manifest.supportedGameIds.some((id) => !gameBuildIds.has(id))) errors.push('every supported game requires explicit build support entries');
  }

  if (!isRecord(manifest.provenance) || !['synthetic-fixture', 'signed-catalog', 'user-import'].includes(manifest.provenance.kind) || !validId(manifest.provenance.sourceId) || typeof manifest.provenance.verified !== 'boolean') {
    errors.push('provenance requires a known kind, safe sourceId, and verified boolean');
  }
  if (!isRecord(manifest.license) || !['confirmed', 'review-required', 'fixture-only'].includes(manifest.license.status) || !validId(manifest.license.sourceId)) {
    errors.push('license evidence requires a supported status and safe sourceId');
  }

  const paths = new Set();
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) errors.push('manifest files must contain at least one file');
  else {
    for (const file of manifest.files) {
      if (!isRecord(file)) { errors.push('each manifest file must be an object'); continue; }
      const normalized = normalizeRelativePath(file.path);
      if (!normalized) errors.push(`unsafe relative path: ${String(file.path)}`);
      else {
        const key = normalized.toLowerCase();
        if (paths.has(key)) errors.push(`duplicate case-insensitive target path: ${normalized}`);
        paths.add(key);
      }
      if (!HASH.test(file.sha256 || '')) errors.push(`file ${String(file.path)} requires a SHA-256 hash`);
      if (!Number.isSafeInteger(file.size) || file.size < 0) errors.push(`file ${String(file.path)} requires a non-negative integer size`);
    }
  }

  const routeIds = new Set();
  if (!Array.isArray(manifest.routes) || manifest.routes.length === 0) errors.push('manifest routes must contain at least one route');
  else {
    for (const route of manifest.routes) {
      if (!isRecord(route)) { errors.push('each route must be an object'); continue; }
      if (!validId(route.id)) errors.push('route id must be a safe identifier');
      else if (routeIds.has(route.id)) errors.push(`duplicate route id: ${route.id}`);
      else routeIds.add(route.id);
      if (!APIS.has(route.api)) errors.push(`route ${String(route.id)} has an unsupported api`);
      if (!validId(route.slot)) errors.push(`route ${String(route.id)} requires a safe slot`);
      if (typeof route.exclusive !== 'boolean') errors.push(`route ${String(route.id)} requires an exclusive boolean`);
      if (!Array.isArray(route.filePaths) || route.filePaths.length === 0 || route.filePaths.some((item) => !paths.has(String(item).toLowerCase()))) errors.push(`route ${String(route.id)} must reference declared file paths`);
      if (route.conflictPaths !== undefined) {
        if (!Array.isArray(route.conflictPaths)) errors.push(`route ${String(route.id)} conflictPaths must be an array when supplied`);
        else {
          const conflictPaths = new Set();
          for (const item of route.conflictPaths) {
            const safePath = normalizeRelativePath(item);
            if (!safePath) errors.push(`route ${String(route.id)} has an unsafe conflict path`);
            else if (conflictPaths.has(safePath.toLowerCase())) errors.push(`route ${String(route.id)} has duplicate conflict paths`);
            else if (Array.isArray(route.filePaths) && route.filePaths.some((ownedPath) => String(ownedPath).toLowerCase() === safePath.toLowerCase())) errors.push(`route ${String(route.id)} lists an owned file as a conflict path`);
            if (safePath) conflictPaths.add(safePath.toLowerCase());
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function validateReceipt(receipt) {
  const errors = [];
  if (!isRecord(receipt)) return { valid: false, errors: ['receipt must be an object'] };
  if (receipt.schemaVersion !== 1) errors.push('receipt schemaVersion must be 1');
  for (const field of ['id', 'scopeId', 'componentId']) if (!validId(receipt[field])) errors.push(`${field} must be a safe identifier`);
  if (!VERSION.test(receipt.version || '')) errors.push('receipt version must use numeric major.minor.patch form');
  if (!Array.isArray(receipt.files) || receipt.files.length === 0) errors.push('receipt files must contain at least one owned file');
  else {
    const paths = new Set();
    for (const file of receipt.files) {
      if (!isRecord(file)) { errors.push('receipt file entries must be objects'); continue; }
      const filePath = normalizeRelativePath(file.path);
      if (!filePath) errors.push(`unsafe receipt path: ${String(file.path)}`);
      else {
        const key = filePath.toLowerCase();
        if (paths.has(key)) errors.push(`duplicate receipt path: ${filePath}`);
        paths.add(key);
      }
      if (!HASH.test(file.sha256 || '')) errors.push(`receipt file ${String(file.path)} requires a SHA-256 hash`);
    }
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  APIS,
  ARCHITECTURES,
  HASH,
  isRecord,
  normalizeRelativePath,
  validId,
  validateComponentManifest,
  validateGameProfile,
  validateReceipt,
};
