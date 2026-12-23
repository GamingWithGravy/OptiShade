(function attachDemoModel(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.OptiShadeDemoModel = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function createDemoModel() {
  'use strict';

  // Marks text for translation (the launcher shows it with t(label)); the text itself stays English here, so this file
  // also runs in Node for the tests, where there is no translator.
  const N_ = (text) => text;

  const NAVIGATION = Object.freeze([
    { group: 'Workspace', items: [
      { id: 'home', label: N_('Home'), icon: '⌂' },
      { id: 'library', label: N_('Library'), icon: '▦' },
      { id: 'gallery', label: N_('Snapshots'), icon: '▣' },
    ] },
    { group: 'OptiShade', items: [
      { id: 'components', label: N_('Components'), icon: '◈' },
      { id: 'image-effects', label: N_('Image Effects'), icon: '✧' },
      { id: 'addons', label: N_('Add-ons'), icon: '＋' },
      { id: 'updates', label: N_('Updates'), icon: '↻' },
      { id: 'nvidia', label: N_('Driver settings'), icon: '◧' },
      { id: 'performance', label: N_('Performance'), icon: '◔' },
    ] },
    { group: 'Manage', items: [
      { id: 'keybinds', label: N_('Keys'), icon: '⌨' },
      { id: 'settings', label: N_('Settings'), icon: '⚙' },
      { id: 'cleanup', label: N_('Clean up'), icon: '~' },
      { id: 'support', label: N_('Help'), icon: '?' },
    ] },
  ]);

  const GAMES = Object.freeze([
    { id: 'msfs24', name: 'Microsoft Flight Simulator 2024', shortName: 'Flight Simulator 2024', genre: 'Flight simulation', platform: 'Microsoft Store / Steam', description: 'Large-scale aviation and world exploration.', mockRoute: 'Sample game · not scanned', thumbnail: './assets/games/flight-sim.svg' },
    { id: 'msfs20', name: 'Microsoft Flight Simulator 2020', shortName: 'Flight Simulator 2020', genre: 'Flight simulation', platform: 'Microsoft Store / Steam', description: 'A broad catalogue of aircraft and destinations.', mockRoute: 'Sample game · not scanned', thumbnail: './assets/games/flight-sunset.svg' },
    { id: 'xplane12', name: 'X-Plane 12', shortName: 'X-Plane 12', genre: 'Flight simulation', platform: 'Laminar Research', description: 'A detailed desktop flight simulation.', mockRoute: 'Sample game · not scanned', thumbnail: './assets/games/flight-clouds.svg' },
    { id: 'cyberpunk2077', name: 'Cyberpunk 2077', shortName: 'Cyberpunk 2077', genre: 'Open-world RPG', platform: 'PC game profile', description: 'A narrative action role-playing game.', mockRoute: 'Sample game · not scanned', thumbnail: './assets/games/open-world.svg' },
    { id: 'beamng', name: 'BeamNG.drive', shortName: 'BeamNG.drive', genre: 'Driving simulation', platform: 'PC game profile', description: 'A vehicle-focused driving sandbox.', mockRoute: 'Sample game · not scanned', thumbnail: './assets/games/driving.svg' },
  ]);

  const COMPONENTS = Object.freeze([
    { id: 'core', name: 'OptiShade Core', version: '1.0 demo', description: 'The base every other part needs. Install it first for the selected game.', badge: 'Required', tone: 'success', icon: '◈', includes: ['Core files', 'Local game profiles'] },
    { id: 'image-effects', name: 'Image Effects', version: '1.0 demo', description: 'Optional. Pick the effect packs you want now, or add more later in Image Effects.', badge: 'Optional', tone: 'neutral', icon: '✧' },
    { id: 'optimfg', name: 'OptiMFG', version: '—', description: 'Optional frame generation. This demo doesn\'t check whether your game supports it.', badge: 'Optional', tone: 'neutral', icon: '◌' },
    { id: 'unannounced', name: 'Unannounced component', version: 'Coming soon', description: 'More soon.', badge: 'Coming soon', tone: 'neutral', icon: '＋', unavailable: true },
  ]);

  const ADDONS = Object.freeze([
    { id: 'glassfix', name: 'Glass Cockpit Fix', description: 'Clearer cockpit screens in supported flight sims.', included: true, version: 'Included with OptiShade', icon: '▱' },
    { id: 'atmosphere', name: 'AtmosphereMod', description: 'Better sky and haze in supported flight sims.', included: true, version: 'Included with OptiShade', icon: '☼' },
  ]);

  const FX_PACKAGES = Object.freeze([
    { id: 'cinematic-bloom', name: 'Cinematic Bloom', version: '2.1.0', author: 'OptiShade samples', origin: 'Sample pack', digest: '6519179c8700e5a482c5ef0306c6aa4629e0333aacb7771c3eedcf635905d3d3', files: ['OptiShade/ImageEffects/Shaders/CinematicBloom.fixture'], conflict: false, status: 'Sample pack · not a real effect' },
    { id: 'cloud-contrast', name: 'Cloud Contrast', version: '1.4.2', author: 'OptiShade samples', origin: 'Sample pack', digest: '911fdf1ddefbd16c86c06d5a99aa14c7f9d997da44c076c2752c3ba41500ae0d', files: ['OptiShade/ImageEffects/Shaders/CloudContrast.fixture'], conflict: false, status: 'Sample pack · not a real effect' },
    { id: 'runway-detail', name: 'Runway Detail', version: '1.0.3', author: 'OptiShade samples', origin: 'Sample pack', digest: '0b81d352418afc1a05a602879aee5f57dde1e1901bf6e8011faa66cb520df7cc', files: ['OptiShade/ImageEffects/Shaders/RunwayDetail.fixture'], conflict: false, status: 'Sample pack · not a real effect' },
  ]);

  const OPERATION_KINDS = Object.freeze([
    'install-game', 'remove-game', 'repair-game', 'install-component', 'remove-component', 'repair-component',
    'install-addon', 'remove-addon', 'install-fx', 'remove-fx-package', 'update-demo', 'uninstall-demo',
  ]);
  const OPERATION_STEPS = Object.freeze(['preflight', 'stage-demo', 'verify-demo', 'complete']);
  const THEMES = Object.freeze(['plum', 'graphite', 'pearl', 'airborne']);
  const DENSITIES = Object.freeze(['comfortable', 'compact']);
  // Text and controls size in the launcher, in percent.
  const TEXT_SIZES = Object.freeze([90, 100, 115, 130, 150]);
  const START_PAGES = Object.freeze(['home', 'last']);
  const EFFECTS_TABS = Object.freeze(['presets', 'fx']);
  const GAME_IDS = new Set(GAMES.map((game) => game.id));
  const PAGE_IDS = new Set(NAVIGATION.flatMap((group) => group.items.map((item) => item.id)));
  const LEGACY_PAGE_ALIASES = Object.freeze({ presets: 'image-effects', fx: 'image-effects', look: 'image-effects' });
  const COMPONENT_IDS = new Set(COMPONENTS.map((component) => component.id));
  const ADDON_IDS = new Set(ADDONS.map((addon) => addon.id));
  const FX_PACKAGE_IDS = new Set(FX_PACKAGES.map((item) => item.id));

  function createDefaultState() {
    return {
      schemaVersion: 4,
      page: 'home',
      selectedGameId: 'msfs24',
      installedGameIds: ['msfs24'],
      componentsByGame: Object.fromEntries(GAMES.map((game) => [game.id, { core: false, 'image-effects': false, optimfg: false, unannounced: false }])),
      fxPackagesByGame: Object.fromEntries(GAMES.map((game) => [game.id, {}])),
      addonsByGame: Object.fromEntries(GAMES.map((game) => [game.id, { glassfix: false, atmosphere: false }])),
      imageEffectsTab: 'presets',
      presets: [
        { id: 'preset-harbor', name: 'Harbor Morning', gameId: 'msfs24', slot: 'Main view', author: 'OptiShade demo', updated: 'Today', requiredFxPackages: ['cloud-contrast'] },
        { id: 'preset-evening', name: 'Evening Approach', gameId: 'msfs24', slot: 'Main view', author: 'OptiShade demo', updated: 'Yesterday', requiredFxPackages: ['cinematic-bloom'] },
        { id: 'preset-window', name: 'Instrument Window', gameId: 'msfs20', slot: 'Secondary window', author: 'OptiShade demo', updated: '2 days ago', requiredFxPackages: ['runway-detail'] },
      ],
      importedFxFiles: [],
      importedAddons: [],
      settings: { theme: 'plum', motion: true, density: 'comfortable', textSize: 100, startPage: 'home', tourDone: false, christmas: true },
      activity: [
        { id: 'activity-1', title: 'Demo ready', detail: 'Your demo library is ready to explore.', ago: 'Just now' },
        { id: 'activity-2', title: 'Image Effects ready', detail: 'Sample looks and effect packs are ready to try.', ago: 'Today' },
        { id: 'activity-3', title: 'Artwork loaded', detail: 'This demo library uses sample artwork.', ago: 'Today' },
      ],
    };
  }

  function normalizePreset(preset, index, preserveIdentity = false) {
    if (!preset || typeof preset !== 'object') return null;
    const name = typeof preset.name === 'string' ? preset.name.trim().slice(0, 48) : '';
    if (!name || !GAME_IDS.has(preset.gameId)) return null;
    const slot = preset.slot === 'Secondary window' ? 'Secondary window' : 'Main view';
    const author = typeof preset.author === 'string' ? preset.author.trim().slice(0, 48) : 'Imported locally';
    const storedId = preserveIdentity && typeof preset.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(preset.id) ? preset.id : '';
    const storedUpdated = preserveIdentity && typeof preset.updated === 'string' ? preset.updated.slice(0, 24) : 'Imported now';
    return {
      id: storedId || `import-${Date.now()}-${index}`,
      name,
      gameId: preset.gameId,
      slot,
      author: author || 'Imported locally',
      updated: storedUpdated,
      requiredFxPackages: Array.isArray(preset.requiredFxPackages)
        ? [...new Set(preset.requiredFxPackages.filter((id) => FX_PACKAGE_IDS.has(id)))].slice(0, FX_PACKAGES.length)
        : [],
    };
  }

  function safeFileName(value, maxLength = 120) {
    if (typeof value !== 'string') return '';
    const leaf = value.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return leaf.slice(0, maxLength);
  }

  function normalizeImportedFx(file, index, preserveIdentity = false) {
    if (!file || typeof file !== 'object') return null;
    const fileName = safeFileName(file.fileName || file.name);
    const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
    const bytes = Number(file.bytes || file.size || 0);
    if (!fileName || !['.fx', '.fxh', '.zip'].includes(extension) || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 250 * 1024 * 1024) return null;
    return {
      id: preserveIdentity && typeof file.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(file.id) ? file.id : `fx-${Date.now()}-${index}`,
      fileName,
      bytes,
      extension,
    };
  }

  function normalizeImportedAddon(file, index, preserveIdentity = false) {
    if (!file || typeof file !== 'object') return null;
    const fileName = safeFileName(file.fileName || file.name);
    const architecture = file.architecture === 'x64' ? 'x64' : file.architecture === 'x86' ? 'x86' : '';
    const bytes = Number(file.bytes || file.size || 0);
    if (!fileName || !fileName.toLowerCase().endsWith('.dll') || !architecture || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 250 * 1024 * 1024) return null;
    return {
      id: preserveIdentity && typeof file.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(file.id) ? file.id : `addon-${Date.now()}-${index}`,
      fileName,
      bytes,
      architecture,
    };
  }

  function sanitizeState(raw) {
    const state = createDefaultState();
    if (!raw || typeof raw !== 'object') return state;

    if (PAGE_IDS.has(raw.page)) state.page = raw.page;
    else if (LEGACY_PAGE_ALIASES[raw.page]) state.page = LEGACY_PAGE_ALIASES[raw.page];
    if (GAME_IDS.has(raw.selectedGameId)) state.selectedGameId = raw.selectedGameId;
    if (Array.isArray(raw.installedGameIds)) state.installedGameIds = [...new Set(raw.installedGameIds.filter((id) => GAME_IDS.has(id)))];
    if (EFFECTS_TABS.includes(raw.imageEffectsTab)) state.imageEffectsTab = raw.imageEffectsTab;

    if (raw.settings && typeof raw.settings === 'object') {
      const themeMigration = { midnight: 'graphite', lavender: 'pearl' };
      const storedTheme = raw.schemaVersion < 4 && raw.settings.theme === 'graphite' ? 'plum' : raw.settings.theme;
      const migratedTheme = themeMigration[storedTheme] || storedTheme;
      if (THEMES.includes(migratedTheme)) state.settings.theme = migratedTheme;
      if (typeof raw.settings.motion === 'boolean') state.settings.motion = raw.settings.motion;
      if (typeof raw.settings.christmas === 'boolean') state.settings.christmas = raw.settings.christmas;
      if (DENSITIES.includes(raw.settings.density)) state.settings.density = raw.settings.density;
      if (TEXT_SIZES.includes(raw.settings.textSize)) state.settings.textSize = raw.settings.textSize;
      if (START_PAGES.includes(raw.settings.startPage)) state.settings.startPage = raw.settings.startPage;
      // The launcher tour was offered: it isn't offered again by itself.
      if (typeof raw.settings.tourDone === 'boolean') state.settings.tourDone = raw.settings.tourDone;
    }
    // Saved by a launcher from before the tour: an update, not a new install. The tour is offered on new installs only.
    if (typeof raw.settings?.tourDone !== 'boolean') state.settings.tourDone = true;

    for (const game of GAMES) {
      const sourceComponents = raw.componentsByGame && raw.componentsByGame[game.id];
      if (sourceComponents && typeof sourceComponents === 'object') {
        for (const componentId of COMPONENT_IDS) {
          if (typeof sourceComponents[componentId] === 'boolean') state.componentsByGame[game.id][componentId] = sourceComponents[componentId];
        }
      }
      const sourceAddons = raw.addonsByGame && raw.addonsByGame[game.id];
      if (sourceAddons && typeof sourceAddons === 'object') {
        for (const addonId of ADDON_IDS) {
          if (typeof sourceAddons[addonId] === 'boolean') state.addonsByGame[game.id][addonId] = sourceAddons[addonId];
        }
      }
      const sourceFxPackages = raw.fxPackagesByGame && raw.fxPackagesByGame[game.id];
      if (sourceFxPackages && typeof sourceFxPackages === 'object') {
        for (const packageId of FX_PACKAGE_IDS) {
          if (typeof sourceFxPackages[packageId] === 'boolean') state.fxPackagesByGame[game.id][packageId] = sourceFxPackages[packageId];
        }
      }
    }

    if (Array.isArray(raw.presets)) state.presets = raw.presets.slice(0, 100).map((preset, index) => normalizePreset(preset, index, true)).filter(Boolean);
    if (Array.isArray(raw.importedFxFiles)) state.importedFxFiles = raw.importedFxFiles.slice(0, 100).map((file, index) => normalizeImportedFx(file, index, true)).filter(Boolean);
    if (Array.isArray(raw.importedAddons)) state.importedAddons = raw.importedAddons.slice(0, 50).map((file, index) => normalizeImportedAddon(file, index, true)).filter(Boolean);
    if (Array.isArray(raw.activity)) {
      state.activity = raw.activity.slice(0, 30).filter((item) => item && typeof item.title === 'string' && typeof item.detail === 'string')
        .map((item, index) => ({
          id: typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(item.id) ? item.id : `saved-${index}`,
          title: item.title.slice(0, 70),
          detail: item.detail.slice(0, 150),
          ago: String(item.ago || 'Earlier').slice(0, 24),
        }));
    }
    return state;
  }

  function loadDemoState(storage) {
    try {
      const rawValue = storage && storage.getItem('optishade-stage1-demo-v1');
      if (!rawValue) return createDefaultState();
      const state = sanitizeState(JSON.parse(rawValue));
      if (state.settings.startPage === 'home') state.page = 'home';
      return state;
    } catch {
      return createDefaultState();
    }
  }

  function saveDemoState(state, storage) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem('optishade-stage1-demo-v1', JSON.stringify(sanitizeState(state)));
      return true;
    } catch {
      return false;
    }
  }

  function validatePresetExport(data) {
    const errors = [];
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { valid: false, errors: ['Choose a look file exported from OptiShade (.json).'], presets: [] };
    if (data.kind !== 'optishade-preset-export' || ![1, 2].includes(data.schemaVersion)) errors.push('This isn\'t a look file OptiShade can read.');
    if (!Array.isArray(data.presets) || data.presets.length < 1 || data.presets.length > 20) errors.push('The file needs between 1 and 20 looks.');
    const presets = Array.isArray(data.presets) ? data.presets.map((preset, index) => normalizePreset(preset, index)).filter(Boolean) : [];
    if (Array.isArray(data.presets) && presets.length !== data.presets.length) errors.push('Some looks in this file are incomplete or can\'t be read.');
    return { valid: errors.length === 0, errors, presets };
  }

  function validateAddonImport(addon64, addon32) {
    const errors = [];
    const entries = [];
    for (const [file, architecture] of [[addon64, 'x64'], [addon32, 'x86']]) {
      if (!file) continue;
      const normalized = normalizeImportedAddon({ ...file, architecture }, entries.length);
      if (!normalized) errors.push(`The ${architecture === 'x64' ? 'Addon64' : 'Addon32'} file must be a .dll under 250 MB.`);
      else entries.push(normalized);
    }
    if (!addon64 && !addon32) errors.push('Choose an Addon64 file, an Addon32 file or both.');
    return { valid: errors.length === 0, errors, entries };
  }

  function validateFxImport(files) {
    const errors = [];
    if (!Array.isArray(files) || files.length < 1 || files.length > 40) return { valid: false, errors: ['Choose between 1 and 40 effect files.'], entries: [] };
    const entries = files.map((file, index) => normalizeImportedFx(file, index)).filter(Boolean);
    if (entries.length !== files.length) errors.push('Only .fx, .fxh and .zip files up to 250 MB each work here.');
    return { valid: errors.length === 0, errors, entries };
  }

  function createOperation(kind, targetId, gameId) {
    if (!OPERATION_KINDS.includes(kind)) throw new TypeError('Unsupported demo operation.');
    if (!GAME_IDS.has(gameId)) throw new TypeError('Unknown demo game.');
    return { kind, targetId: String(targetId || gameId).slice(0, 80), gameId, step: 'preview', outcome: null, demoOnly: true };
  }

  function advanceOperation(operation) {
    if (!operation || operation.demoOnly !== true) throw new TypeError('Invalid demo operation.');
    if (operation.step === 'complete' || operation.outcome) return { ...operation };
    const index = OPERATION_STEPS.indexOf(operation.step);
    const nextStep = OPERATION_STEPS[Math.min(index + 1, OPERATION_STEPS.length - 1)];
    return { ...operation, step: nextStep };
  }

  function applyDemoOutcome(currentState, operation, outcome) {
    if (!operation || operation.demoOnly !== true) throw new TypeError('Invalid demo operation.');
    if (!['success', 'cancel', 'failure'].includes(outcome)) throw new TypeError('Unsupported demo outcome.');
    const state = sanitizeState(currentState);
    let status = 'demo-success';
    if (outcome === 'cancel') status = 'cancelled-and-rolled-back';
    if (outcome === 'failure') status = 'failed-and-rolled-back';

    if (outcome === 'success') {
      const { kind, targetId, gameId } = operation;
      if (kind === 'install-game' && !state.installedGameIds.includes(gameId)) state.installedGameIds.push(gameId);
      if (kind === 'remove-game') state.installedGameIds = state.installedGameIds.filter((id) => id !== gameId);
      if (kind === 'install-component' && COMPONENT_IDS.has(targetId)) state.componentsByGame[gameId][targetId] = true;
      if (kind === 'remove-component' && COMPONENT_IDS.has(targetId)) state.componentsByGame[gameId][targetId] = false;
      if (kind === 'install-fx' && FX_PACKAGE_IDS.has(targetId)) state.fxPackagesByGame[gameId][targetId] = true;
      if (kind === 'remove-fx-package' && FX_PACKAGE_IDS.has(targetId)) state.fxPackagesByGame[gameId][targetId] = false;
      if (kind === 'install-addon' && ADDON_IDS.has(targetId)) state.addonsByGame[gameId][targetId] = true;
      if (kind === 'remove-addon' && ADDON_IDS.has(targetId)) state.addonsByGame[gameId][targetId] = false;
      const actionLabel = kind.replaceAll('-', ' ');
      state.activity.unshift({ id: `demo-${Date.now()}`, title: `${actionLabel[0].toUpperCase()}${actionLabel.slice(1)} demo`, detail: `Demo updated for ${GAMES.find((item) => item.id === gameId).shortName}.`, ago: 'Just now' });
      state.activity = state.activity.slice(0, 30);
    }
    return { state, status, changedRealFiles: false, changedGames: false };
  }

  function getGame(gameId) {
    return GAMES.find((game) => game.id === gameId) || GAMES[0];
  }

  return Object.freeze({
    ADDONS,
    COMPONENTS,
    DENSITIES,
    TEXT_SIZES,
    EFFECTS_TABS,
    FX_PACKAGES,
    GAMES,
    NAVIGATION,
    OPERATION_STEPS,
    START_PAGES,
    THEMES,
    advanceOperation,
    applyDemoOutcome,
    createDefaultState,
    createOperation,
    getGame,
    loadDemoState,
    saveDemoState,
    sanitizeState,
    validateAddonImport,
    validateFxImport,
    validatePresetExport,
  });
});
