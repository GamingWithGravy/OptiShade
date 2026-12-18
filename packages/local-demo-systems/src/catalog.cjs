'use strict';

const crypto = require('node:crypto');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const GAME_IDS = Object.freeze(['msfs24', 'msfs20', 'xplane12', 'cyberpunk2077', 'beamng']);

const DEFINITIONS = Object.freeze({
  core: {
    displayName: 'OptiShade Core', version: '1.0.0', path: 'OptiShade/Core/foundation.fixture',
    content: 'synthetic fixture: OptiShade Core foundation', slot: 'graphics-core', exclusive: true, dependencies: [],
  },
  'image-effects': {
    displayName: 'Image Effects', version: '1.0.0', path: 'OptiShade/ImageEffects/component.fixture',
    content: 'synthetic fixture: optional Image Effects component', slot: 'image-effects', exclusive: false, dependencies: ['core'],
  },
  optimfg: {
    displayName: 'OptiMFG', version: '1.0.0', path: 'OptiShade/OptiMFG/provider.fixture',
    content: 'synthetic fixture: OptiMFG provider', slot: 'frame-generation', exclusive: true, dependencies: ['core'],
  },
  glassfix: {
    displayName: 'Glass Cockpit Fix', version: '1.0.0', path: 'OptiShade/Addons/GlassCockpitFix.fixture',
    content: 'synthetic fixture: Glass Cockpit Fix', slot: 'addon-glass-fix', exclusive: false, dependencies: ['core'],
  },
  atmosphere: {
    displayName: 'AtmosphereMod', version: '1.0.0', path: 'OptiShade/Addons/AtmosphereMod.fixture',
    content: 'synthetic fixture: AtmosphereMod', slot: 'addon-atmosphere', exclusive: false, dependencies: ['core'],
  },
  'fx-cinematic-bloom': {
    displayName: 'Cinematic Bloom', version: '2.1.0', path: 'OptiShade/ImageEffects/Shaders/CinematicBloom.fixture',
    content: 'synthetic shader-package fixture: Cinematic Bloom', slot: 'shader-cinematic-bloom', exclusive: false, dependencies: ['image-effects'],
  },
  'fx-cloud-contrast': {
    displayName: 'Cloud Contrast', version: '1.4.2', path: 'OptiShade/ImageEffects/Shaders/CloudContrast.fixture',
    content: 'synthetic shader-package fixture: Cloud Contrast', slot: 'shader-cloud-contrast', exclusive: false, dependencies: ['image-effects'],
  },
  'fx-runway-detail': {
    displayName: 'Runway Detail', version: '1.0.3', path: 'OptiShade/ImageEffects/Shaders/RunwayDetail.fixture',
    content: 'synthetic shader-package fixture: Runway Detail', slot: 'shader-runway-detail', exclusive: false, dependencies: ['image-effects'],
  },
});

function getComponentIds() {
  return Object.keys(DEFINITIONS);
}

function getDefinition(componentId) {
  return DEFINITIONS[componentId] || null;
}

function getPayload(componentId) {
  const definition = getDefinition(componentId);
  return definition ? Buffer.from(definition.content, 'utf8') : null;
}

function getManifest(componentId) {
  const definition = getDefinition(componentId);
  if (!definition) return null;
  const payload = getPayload(componentId);
  const routeId = 'd3d12-primary';
  return {
    schemaVersion: 1,
    id: componentId,
    version: definition.version,
    displayName: definition.displayName,
    architecture: 'x64',
    channel: 'stable',
    supportedGameIds: [...GAME_IDS],
    supportedBuilds: GAME_IDS.map((gameId) => ({ gameId, buildIds: ['fixture-build-1'] })),
    dependencies: [...definition.dependencies],
    conflicts: [],
    provenance: { kind: 'synthetic-fixture', sourceId: 'local-demo-catalog', verified: true },
    license: { status: 'fixture-only', sourceId: 'synthetic-package-note' },
    files: [{ path: definition.path, sha256: digest(payload), size: payload.length }],
    routes: [{ id: routeId, api: 'd3d12', slot: definition.slot, exclusive: definition.exclusive, filePaths: [definition.path] }],
  };
}

function createProfile(gameId) {
  if (!GAME_IDS.includes(gameId)) return null;
  const selectedRoutes = Object.fromEntries(getComponentIds().map((id) => [id, 'd3d12-primary']));
  return {
    schemaVersion: 1,
    id: `demo-${gameId}-profile`,
    gameId,
    displayName: `${gameId} local demo fixture`,
    architecture: { status: 'observed', value: 'x64', sourceId: 'synthetic-architecture' },
    build: { status: 'observed', value: 'fixture-build-1', sourceId: 'synthetic-build' },
    install: { status: 'selected', scopeId: `demo-${gameId}-scope` },
    process: { status: 'closed' },
    runtime: { status: 'observed', api: 'd3d12', sourceId: 'synthetic-runtime' },
    selectedRoutes,
  };
}

module.exports = { GAME_IDS, createProfile, getComponentIds, getDefinition, getManifest, getPayload };
