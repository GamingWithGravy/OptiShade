// OptiShade's own line icons for the studio rail and shelf: drawn for OptiShade, 24-unit grid, 1.7 stroke.
// Exposes window.OptiShadeIcons.svg(name) for the renderer.
(function defineIcons() {
  'use strict';

  // Each icon is a list of SVG path data, drawn as strokes.
  const PATHS = {
    // Today: a sun rising over a horizon line.
    today: ['M4 18h16', 'M7.5 18a4.5 4.5 0 0 1 9 0', 'M12 6.5v2', 'M5.8 9.6l1.4 1.4', 'M18.2 9.6l-1.4 1.4'],
    // Performance: a gauge with its needle.
    performance: ['M4.5 16.5a7.5 7.5 0 1 1 15 0', 'M12 16.5l3.6-4.6', 'M12 16.5m-1.1 0a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0', 'M6.9 11.4l1 .8', 'M12 9v1.3', 'M17.1 11.4l-1 .8'],
    // Clean up: a broom sweeping, with a spark.
    cleanup: ['M14.5 4.5l-5 7', 'M7.2 10.6l4.2 3-1.9 5.9-6-4.3z', 'M5.6 16.6l2.4 1.7', 'M18 13.5v3', 'M16.5 15h3', 'M19 6.5v2', 'M18 7.5h2'],
    // Library: three upright cases, one leaning.
    library: ['M5 5h3v14H5z', 'M10 5h3v14h-3z', 'M15.2 6.2l2.8-.9 2.4 12.9-2.8.9z'],
    // Gallery (snapshots): a frame with a lens corner.
    gallery: ['M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5z', 'M8 14l2.5-3 2.2 2.4 1.6-1.6L17 14', 'M16.5 9.5h.01'],
    // Components: a hexagon split into facets.
    components: ['M12 3.5l7.5 4.3v8.4L12 20.5l-7.5-4.3V7.8z', 'M12 12l7.5-4.2', 'M12 12v8.5', 'M12 12L4.5 7.8'],
    // Image Effects: a prism splitting a beam.
    effects: ['M10 5l6 13H4z', 'M2.5 11.5L8 12', 'M14 11.2l7.5-2.2', 'M14.6 12.6l6.9.4', 'M15.2 14l6 2.4'],
    // Add-ons: a plug.
    addons: ['M9 3.5v4', 'M15 3.5v4', 'M7 7.5h10v3a5 5 0 0 1-10 0z', 'M12 15.5v5'],
    // Updates: two arcs chasing.
    updates: ['M19 9a7.5 7.5 0 0 0-13.6-1.6', 'M5 15a7.5 7.5 0 0 0 13.6 1.6', 'M5.2 4.5v3.3h3.3', 'M18.8 19.5v-3.3h-3.3'],
    // NVIDIA settings: a graphics card with a fan.
    nvidia: ['M3.5 7h17v10h-17z', 'M9.5 12m-2.8 0a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0-5.6 0', 'M15 10h3', 'M15 13h3', 'M6 17v2.5', 'M10 17v2.5'],
    // Keybinds: a key cap.
    keybinds: ['M5.5 6.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M8 14.5h8', 'M8 10.5h.01', 'M12 10.5h.01', 'M16 10.5h.01'],
    // Settings: three sliders.
    settings: ['M5 6h14', 'M5 12h14', 'M5 18h14', 'M9 4.5v3', 'M15 10.5v3', 'M8 16.5v3'],
    // Support: a lifebuoy.
    support: ['M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0', 'M12 12m-3.4 0a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0', 'M6.3 6.3l3.3 3.3', 'M17.7 6.3l-3.3 3.3', 'M6.3 17.7l3.3-3.3', 'M17.7 17.7l-3.3-3.3'],
    search: ['M11 11m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0', 'M15.5 15.5L20 20'],
    plus: ['M12 5v14', 'M5 12h14'],
    rescan: ['M20 12a8 8 0 1 1-2.4-5.7', 'M20 4.5v4h-4'],
    theme: ['M12 12m-7.5 0a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0', 'M12 4.5v15', 'M12 8l4.5-2.6', 'M12 12.5l7-2', 'M12 17l6-.5'],
    play: ['M8 5.5v13l10.5-6.5z'],
    chevron: ['M10 7l5 5-5 5'],
  };

  function svg(name, size = 20) {
    const paths = PATHS[name] || PATHS.today;
    return `<svg class="os-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.map((d) => `<path d="${d}"/>`).join('')}</svg>`;
  }

  window.OptiShadeIcons = Object.freeze({ svg, names: Object.keys(PATHS) });
})();
