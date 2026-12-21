'use strict';

/**
 * Frame generation in this install. OptiMFG's file (or the RTX 20 and 30 package) is in the game; or, on the route
 * where Fusion Engine makes the frames itself with NVIDIA's newer Streamline (games with NVIDIA's older one, such as
 * Microsoft Flight Simulator 2020), only OptiMFG's settings file goes in: that route never has OptiMFG's file or its
 * menu settings, which an install whose OptiMFG file was taken away (antivirus) still has.
 */
function framesByFusion(receipt) {
  const roles = new Set((receipt?.files || []).map((file) => file.role));
  return roles.has('optimfg-settings') && !roles.has('optimfg-menu-settings') && !roles.has('optimfg') && !roles.has('dlssg-compat');
}
function hasFrameGeneration(receipt) {
  return (receipt?.files || []).some((file) => file.role === 'optimfg' || file.role === 'dlssg-compat') || framesByFusion(receipt);
}

/**
 * Files listed in OptiShade's install receipt are OptiShade's, whatever the
 * folder scan guessed from their contents. Returns the game entry with owned
 * loader slots marked and an `installed` summary.
 */
function applyReceiptOwnership(game, receipt) {
  if (!receipt) return game;
  const owned = new Set(receipt.files.map((file) => file.path.toLowerCase()));
  const mark = (items) => items.map((item) => (owned.has(item.file.toLowerCase()) ? { ...item, owner: 'optishade' } : item));
  // A part is in the game when OptiShade put its file there, or found the very same file already there and used it
  // (alreadyThereRoles; installs from before that was kept: the neural model is known by its name).
  const thereRoles = new Set(Object.values(receipt.alreadyThereRoles || {}));
  if ((receipt.alreadyThere || []).some((item) => /(^|\/)nvngx_dlssnr\.dll$/i.test(item))) thereRoles.add('dlss5-file');
  const has = (role) => receipt.files.some((file) => file.role === role) || thereRoles.has(role);
  return {
    ...game,
    installed: { at: receipt.installedAt, loader: receipt.loader, files: receipt.files.length, optimfg: hasFrameGeneration(receipt), framesByFusion: framesByFusion(receipt), dlssgCompat: has('dlssg-compat'), glassFix: has('glass-cockpit-fix'), atmosphere: has('atmosphere-mod'), sharedEffects: Boolean(receipt.sharedEffects), menuKey: receipt.menuKey || null, removedLooks: receipt.removedLooks || [], imageEffects: receipt.imageEffects !== false, dlss5: has('dlss5-file'), nvidia: has('nvidia-dlss'), upscalers: has('upscaler-library'), xplane: has('xplane-camera'), headset: has('headset-view'), wanted: receipt.wanted || {}, setAside: (receipt.setAside || []).map((item) => item.path), packs: Array.isArray(receipt.effectPacks) ? [...receipt.effectPacks] : [...new Set(receipt.files.filter((file) => file.role?.startsWith('effect-pack:')).map((file) => file.role.slice('effect-pack:'.length)))], offlineOnly: Boolean(receipt.offlineOnly), loadBeside: Boolean(receipt.loadBeside), ownAddons: receipt.files.filter((file) => file.role === 'own-addon').map((file) => file.path.split('/').pop()), looks: receipt.files.filter((file) => file.role?.startsWith('included-look:')).map((file) => file.role.slice('included-look:'.length)) },
    loaders: { ...game.loaders, slots: mark(game.loaders.slots), companions: mark(game.loaders.companions) },
  };
}

module.exports = { applyReceiptOwnership, framesByFusion, hasFrameGeneration };
