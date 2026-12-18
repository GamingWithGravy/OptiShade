'use strict';

// Turns a list of imported DLL names into graphics API candidates.
// Imports only show what a game *can* use; the in-game add-on confirms the
// API that is actually running. Priority favours the newest Direct3D version
// so a leftover d3d9 import never outranks a real DX11/DX12 renderer.

const API_BY_MODULE = Object.freeze({
  'd3d9.dll': 'dx9',
  'd3d10.dll': 'dx10',
  'd3d10_1.dll': 'dx10',
  'd3d11.dll': 'dx11',
  'd3d12.dll': 'dx12',
  'vulkan-1.dll': 'vulkan',
  'opengl32.dll': 'opengl',
});

const PRIORITY = Object.freeze(['dx12', 'dx11', 'dx10', 'vulkan', 'dx9', 'opengl']);

const API_LABEL = Object.freeze({
  dx9: 'DirectX 9',
  dx10: 'DirectX 10',
  dx11: 'DirectX 11',
  dx12: 'DirectX 12',
  vulkan: 'Vulkan',
  opengl: 'OpenGL',
  'dxgi-unknown': 'DirectX 11 or 12',
  unknown: 'Unknown',
});

/**
 * @param {string[]} moduleNames imported and delay-imported DLL names, any case
 * @returns {{primary: string, candidates: string[], usesDxgi: boolean, confidence: 'high'|'medium'|'low'}}
 */
function classifyGraphicsApi(moduleNames) {
  const lower = new Set(moduleNames.map((name) => String(name).toLowerCase()));
  const found = new Set();
  for (const name of lower) if (API_BY_MODULE[name]) found.add(API_BY_MODULE[name]);
  const candidates = PRIORITY.filter((api) => found.has(api));
  const usesDxgi = lower.has('dxgi.dll');

  if (candidates.length === 0) {
    // dxgi alone usually means D3D11/12 is loaded at runtime by name.
    return usesDxgi
      ? { primary: 'dxgi-unknown', candidates: [], usesDxgi, confidence: 'low' }
      : { primary: 'unknown', candidates: [], usesDxgi, confidence: 'low' };
  }
  const modernCount = candidates.filter((api) => api === 'dx12' || api === 'dx11' || api === 'vulkan').length;
  return {
    primary: candidates[0],
    candidates,
    usesDxgi,
    // Several modern APIs means the game's own setting picks one at runtime.
    confidence: modernCount > 1 ? 'medium' : 'high',
  };
}

module.exports = { classifyGraphicsApi, API_LABEL, PRIORITY };
