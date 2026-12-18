'use strict';

// Works out a game's graphics API and bitness from the other files in its
// folder. Used when the EXE itself can't be opened (Xbox app games protect
// their executables) or when the EXE loads its renderer by name at runtime.

const fs = require('node:fs/promises');
const path = require('node:path');
const { readPeFile } = require('./pe-reader.cjs');
const { classifyGraphicsApi, PRIORITY } = require('./graphics-api.cjs');

// File-name evidence. weight 3 = shipped only for that API; 1 = hint.
const NAME_RULES = Object.freeze([
  { test: /^d3d12[\\/]d3d12core\.dll$/i, api: 'dx12', weight: 3 },
  { test: /^d3d12core\.dll$/i, api: 'dx12', weight: 3 },
  { test: /_dx12\.dll$|dx12/i, api: 'dx12', weight: 2 },
  { test: /^dxcompiler\.dll$|^dxil\.dll$/i, api: 'dx12', weight: 1 },
  { test: /_(vk|vulkan)\.dll$/i, api: 'vulkan', weight: 2 },
  { test: /^vulkan-1\.dll$/i, api: 'vulkan', weight: 2 },
  { test: /_dx11\.dll$/i, api: 'dx11', weight: 2 },
  { test: /^d3dcompiler_4[3-7]\.dll$/i, api: 'dx11', weight: 1 },
  { test: /^d3dx9_\d+\.dll$/i, api: 'dx9', weight: 1 },
]);

const MAX_DLLS = 80;
// UI, web-view and system composition libraries draw their own windows with
// Direct3D; their imports say nothing about the game's renderer.
// libGLESv2 / libEGL: the embedded browser's own graphics layer (ANGLE). VR and eye-tracking SDKs (openvr_api, openxr_loader,
// LibOVR, StarVR, Tobii) link every API they can hand frames to. None of them says what the game draws with.
const UI_LIBRARY = /^(microsoft\.|dcomp|dwm|coremessaging|cohtml|coherent|renoir|v8|libcef|cef|chrome_|webview|mrm|d3dcompiler|dxcompiler|qt\d|imgui|steam_api|galaxy|eossdk|libglesv2|libegl|openvr_api|openxr_loader|libovr|starvr|tobii)/i;

async function listDlls(folder) {
  const found = [];
  const visit = async (dir, prefix, depth) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isFile() && /\.dll$/i.test(entry.name)) found.push(relative);
      else if (entry.isDirectory() && depth < 1 && /^(d3d12|vulkan|x64|win64|bin)$/i.test(entry.name)) {
        await visit(path.join(dir, entry.name), relative, depth + 1);
      }
    }
  };
  await visit(folder, '', 0);
  return found;
}

/**
 * @param {string} folder folder that holds the game executable
 * @param {{loaderNames?: string[]}} [options] DLL names to ignore (mods in loader slots)
 */
async function inspectFolder(folder, { loaderNames = [] } = {}) {
  const ignore = new Set(loaderNames.map((name) => name.toLowerCase()));
  const dlls = (await listDlls(folder)).filter((name) => !ignore.has(name.toLowerCase()));
  const scores = {};
  const evidence = [];
  const add = (api, weight, file) => {
    scores[api] = (scores[api] || 0) + weight;
    evidence.push({ file, api });
  };

  for (const name of dlls) {
    const rule = NAME_RULES.find((item) => item.test.test(name));
    if (rule) add(rule.api, rule.weight, name);
  }

  // Imports of the game's own DLLs, plus their bitness.
  const bitnessVotes = { 32: 0, 64: 0 };

  for (const name of dlls.slice(0, MAX_DLLS)) {
    try {
      const pe = await readPeFile(path.join(folder, name));
      if (pe.bitness) bitnessVotes[pe.bitness] += 1;
      if (UI_LIBRARY.test(path.basename(name))) continue;
      const api = classifyGraphicsApi([...pe.imports, ...pe.delayImports]);
      for (const candidate of api.candidates) add(candidate, 1, name);
    } catch {
      // protected or not a PE file
    }
  }

  const candidates = PRIORITY.filter((api) => scores[api]).sort((a, b) => scores[b] - scores[a] || PRIORITY.indexOf(a) - PRIORITY.indexOf(b));
  const best = candidates[0];
  const bitness = bitnessVotes[64] || bitnessVotes[32] ? (bitnessVotes[64] >= bitnessVotes[32] ? 64 : 32) : null;
  if (!best) return { primary: 'unknown', candidates: [], confidence: 'low', bitness, evidence };
  const runnerUp = candidates[1] ? scores[candidates[1]] : 0;
  // High confidence needs a file that only ships with that API, not just imports.
  const hasNameEvidence = evidence.some((item) => item.api === best && NAME_RULES.some((rule) => rule.test.test(item.file)));
  const confidence = hasNameEvidence && scores[best] >= 3 && scores[best] >= runnerUp * 2 ? 'high' : 'medium';
  return { primary: best, candidates, confidence, bitness, evidence: evidence.filter((item) => item.api === best).slice(0, 5) };
}

module.exports = { inspectFolder };
