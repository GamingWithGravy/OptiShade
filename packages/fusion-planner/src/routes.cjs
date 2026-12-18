'use strict';

// Which loader file Fusion Engine uses for each graphics API and bitness.
// Order is preference: the first free slot wins. "full" routes load the
// upscaling runtime first, which then loads the effects runtime and OptiMFG
// itself, so only one file ever sits in a loader slot.
// importedSlots: names used only when the game's EXE loads that file itself at
// start and none of the usual names. Vulkan games load their driver by name, so
// a loader the EXE doesn't ask for can come too late (X-Plane 12 loads dxgi.dll).

const ROUTES = Object.freeze({
  x64: {
    dx12: { mode: 'full', slots: ['dxgi.dll', 'winmm.dll', 'version.dll', 'dbghelp.dll'] },
    dx11: { mode: 'full', slots: ['dxgi.dll', 'winmm.dll', 'version.dll', 'd3d11.dll'] },
    dx10: { mode: 'effects', slots: ['dxgi.dll', 'd3d10.dll'] },
    dx9: { mode: 'effects', slots: ['d3d9.dll'] },
    opengl: { mode: 'effects', slots: ['opengl32.dll'] },
    vulkan: { mode: 'full', slots: ['winmm.dll', 'version.dll'], importedSlots: ['dxgi.dll', 'dbghelp.dll'], effectsLater: true },
  },
  x86: {
    dx11: { mode: 'effects', slots: ['dxgi.dll', 'd3d11.dll'] },
    dx10: { mode: 'effects', slots: ['dxgi.dll', 'd3d10.dll'] },
    dx9: { mode: 'effects', slots: ['d3d9.dll'] },
    opengl: { mode: 'effects', slots: ['opengl32.dll'] },
  },
});

const API_NAME = Object.freeze({
  dx9: 'DirectX 9', dx10: 'DirectX 10', dx11: 'DirectX 11', dx12: 'DirectX 12', vulkan: 'Vulkan', opengl: 'OpenGL',
});

function routeFor(api, bitness, imported = []) {
  const table = bitness === 64 ? ROUTES.x64 : bitness === 32 ? ROUTES.x86 : null;
  const route = table?.[api] || null;
  if (!route?.importedSlots || !imported.length || route.slots.some((slot) => imported.includes(slot))) return route;
  const own = route.importedSlots.filter((slot) => imported.includes(slot));
  return own.length ? { ...route, slots: [...own, ...route.slots], mustImport: own } : route;
}

module.exports = { routeFor, API_NAME, ROUTES };
