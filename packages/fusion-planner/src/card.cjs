'use strict';

// What the player's graphics card can do, in one list. The planner asks this instead of asking whose card it is, so a
// card gains something by one line here.

/**
 * @param {{hasNvidiaRtx?: boolean, bestRtxSeries?: number|null, vendors?: string[], primaryGpu?: {vendor?: string}}} system
 * @returns {{vendor: string|null, series: number|null, upscalers: string[], dlss: boolean, vulkanEffects: boolean,
 *   vendorFiles: 'with-frame-generation'|'without-frame-generation'|null,
 *   neural: {engine: string, adapted: boolean}|null,
 *   gameFrameGeneration: 'native'|'unlocked'|'community'|null, frameGenerationExperimental: boolean}}
 */
function cardAbilities(system = {}) {
  const vendors = system.vendors || [];
  const series = system.bestRtxSeries || null; // RTX 20, 30, 40, 50
  const dlss = Boolean(system.hasNvidiaRtx);
  return {
    vendor: system.primaryGpu?.vendor || vendors[0] || null,
    series,
    dlss,
    // FSR and XeSS run on every card.
    upscalers: dlss ? ['DLSS', 'FSR', 'XeSS'] : ['FSR', 'XeSS'],
    // Image Effects in Vulkan games shown through DirectX 12.
    vulkanEffects: dlss,
    // The vendor's newest files, in place of a game's older ones.
    vendorFiles: !dlss ? null : series >= 40 ? 'with-frame-generation' : 'without-frame-generation',
    // Which neural rendering engine runs here.
    neural: series >= 20 ? { engine: 'nvidia-model', adapted: series < 50 } : null,
    // The game's own frame generation: built into the card, unlocked by OptiMFG, or a community package.
    gameFrameGeneration: series >= 50 ? 'native' : series >= 40 ? 'unlocked' : series >= 20 ? 'community' : null,
    // XeSS frame generation runs on every card; only cards nobody has tried it on say so.
    frameGenerationExperimental: !series && (system.primaryGpu?.vendor || (vendors.length === 1 ? vendors[0] : null)) === 'intel',
  };
}

module.exports = { cardAbilities };
