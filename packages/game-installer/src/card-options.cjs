'use strict';

// What a game does differently on an AMD or Intel graphics card, kept in its Fusion.ini: which upscaler OptiShade
// uses and whether the game is shown an NVIDIA card. The in-game menu's switch writes the same keys.

const { applyIniSettings } = require('./ini-settings.cjs');

// As Fusion Engine writes them itself when the menu saves.
const UPSCALERS = { auto: 'auto', fsr: 'ffx', xess: 'xess' };
const upscalerOf = (value) => (/^(ffx|fsr)/i.test(value || '') ? 'fsr' : /^xess/i.test(value || '') ? 'xess' : 'auto');
const SPOOF = { auto: 'auto', on: 'true', off: 'false' };

function valueOf(text, section, key) {
  let found = null;
  applyIniSettings(String(text), [{ section, key, update: (current) => { found = current; return current; } }]);
  return found;
}

const nameOf = (table, value) => Object.keys(table).find((name) => table[name] === String(value ?? 'auto').toLowerCase()) || 'auto';

/** @returns {{upscaler: 'auto'|'fsr'|'xess', spoof: 'auto'|'on'|'off'}} */
function readCardOptions(text) {
  return { upscaler: upscalerOf(valueOf(text, 'Upscalers', 'Dx12Upscaler')), spoof: nameOf(SPOOF, valueOf(text, 'Spoofing', 'Dxgi')) };
}

/** The settings text with these choices in it; what is chosen already, or unknown, is left as it was written. */
function applyCardOptions(text, { upscaler, spoof } = {}) {
  const settings = [];
  const now = readCardOptions(text);
  if (upscaler === now.upscaler) upscaler = null;
  if (spoof === now.spoof) spoof = null;
  if (Object.hasOwn(UPSCALERS, upscaler)) for (const key of ['Dx12Upscaler', 'VulkanUpscaler']) settings.push({ section: 'Upscalers', key, update: () => UPSCALERS[upscaler] });
  if (Object.hasOwn(SPOOF, spoof)) settings.push({ section: 'Spoofing', key: 'Dxgi', update: () => SPOOF[spoof] });
  return applyIniSettings(String(text), settings);
}

module.exports = { readCardOptions, applyCardOptions };
