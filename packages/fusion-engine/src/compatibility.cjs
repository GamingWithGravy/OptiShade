'use strict';

const { validId, validateComponentManifest, validateGameProfile } = require('./validation.cjs');

function result(status, reasons, route = null, reviewItems = []) {
  return { status, routeId: route ? route.id : null, slot: route ? route.slot : null, reasons, reviewItems, reviewRequired: status !== 'supported' || reviewItems.length > 0 };
}

function evaluateCompatibility({ profile, manifest, installedComponents = [], claimedSlots = [] } = {}) {
  const profileCheck = validateGameProfile(profile);
  const manifestCheck = validateComponentManifest(manifest);
  if (!profileCheck.valid || !manifestCheck.valid) {
    return result('unsupported', [...profileCheck.errors.map((item) => `profile: ${item}`), ...manifestCheck.errors.map((item) => `manifest: ${item}`)]);
  }

  if (profile.install.status !== 'selected') return result('needs-runtime-verification', ['Select a game installation scope before planning.']);
  if (!manifest.supportedGameIds.includes(profile.gameId)) return result('unsupported', [`${profile.gameId} is not listed for this component.`]);
  if (!Array.isArray(installedComponents) || !Array.isArray(claimedSlots)) return result('unsupported', ['Installed component and route evidence must be arrays.']);
  const invalidInstalled = installedComponents.some((item) => {
    if (typeof item === 'string') return !validId(item);
    return !item || typeof item !== 'object' || !validId(item.id) || (item.conflicts !== undefined && (!Array.isArray(item.conflicts) || item.conflicts.some((id) => !validId(id))));
  });
  const invalidClaim = claimedSlots.some((item) => !item || typeof item !== 'object' || !validId(item.componentId) || !validId(item.slot) || typeof item.exclusive !== 'boolean');
  if (invalidInstalled || invalidClaim) return result('needs-runtime-verification', ['Installed component or route evidence is malformed.']);
  const buildSupport = manifest.supportedBuilds.find((item) => item.gameId === profile.gameId);
  if (profile.build.status !== 'observed') return result('needs-runtime-verification', ['The game build is unknown; no title-wide support is inferred.']);
  if (!buildSupport || !buildSupport.buildIds.includes(profile.build.value)) return result('unsupported', [`Build ${profile.build.value} is not listed for this component.`]);
  if (profile.architecture.status !== 'observed') return result('needs-runtime-verification', ['The game architecture is unknown.']);
  if (manifest.architecture !== 'any' && profile.architecture.value !== manifest.architecture) {
    return result('unsupported', [`Component architecture ${manifest.architecture} does not match the profile architecture ${profile.architecture.value}.`]);
  }
  if (profile.runtime.status === 'unknown' || profile.runtime.api === 'unknown') {
    return result('needs-runtime-verification', ['The graphics API is unknown; no route will be inferred from the game title.']);
  }

  const routes = manifest.routes.filter((route) => route.api === profile.runtime.api);
  if (routes.length === 0) return result('unsupported', [`No declared route supports ${profile.runtime.api}.`]);
  const selectedRouteId = profile.selectedRoutes && profile.selectedRoutes[manifest.id];
  if (!selectedRouteId) return result('needs-runtime-verification', ['Select the matching route explicitly before planning.']);
  const route = routes.find((item) => item.id === selectedRouteId);
  if (!route) return result('unsupported', ['The selected route does not match the recorded runtime API.']);

  const installedIds = new Set(installedComponents.map((item) => typeof item === 'string' ? item : item.id));
  const declaredConflicts = manifest.conflicts.filter((id) => installedIds.has(id));
  const reverseConflicts = installedComponents
    .filter((item) => item && typeof item === 'object' && Array.isArray(item.conflicts) && item.conflicts.includes(manifest.id))
    .map((item) => item.id);
  if (declaredConflicts.length || reverseConflicts.length) {
    return result('conflicting', [`Conflicts with installed components: ${[...new Set([...declaredConflicts, ...reverseConflicts])].join(', ')}.`], route);
  }

  const missingDependencies = manifest.dependencies.filter((id) => !installedIds.has(id) && id !== manifest.id);
  if (missingDependencies.length) return result('unsupported', [`Required components are not recorded as installed: ${missingDependencies.join(', ')}.`], route);

  const routeSlotConflict = claimedSlots.find((item) => item && item.slot === route.slot && (item.exclusive || route.exclusive) && item.componentId !== manifest.id);
  if (routeSlotConflict) return result('conflicting', [`Exclusive route slot ${route.slot} is already claimed by ${routeSlotConflict.componentId}.`], route);

  const reviewItems = [];
  if (profile.runtime.status === 'documented') reviewItems.push('Runtime API is based on documentation rather than a local observation.');
  if (!manifest.provenance.verified || manifest.provenance.kind !== 'signed-catalog') reviewItems.push('Component provenance has not been verified by a trusted catalog source.');
  if (manifest.license.status !== 'confirmed' && manifest.license.status !== 'fixture-only') reviewItems.push('Redistribution license evidence needs review.');
  if (manifest.channel === 'experimental') reviewItems.push('This component is marked experimental.');
  if (manifest.provenance.kind === 'synthetic-fixture' || manifest.license.status === 'fixture-only') reviewItems.push('Synthetic fixture result; it is not product or game validation.');

  const status = reviewItems.length ? 'experimental' : 'supported';
  return result(status, ['Game, API, architecture, route, and declared conflicts passed the supplied evidence checks.'], route, reviewItems);
}

module.exports = { evaluateCompatibility };
