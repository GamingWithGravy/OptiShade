'use strict';

// What OptiShade can do when a game already has someone's own effects mod.
//
//   alongside    — keep it. OptiShade installs Fusion Engine in another file
//                  slot and doesn't add a second effects runtime (two copies
//                  can't run in one game: the second one refuses to start).
//                  The OptiShade menu runs inside the existing effects mod, so
//                  both menus are available; OptiShade picks a menu key that
//                  doesn't clash with it.
//   remove-first — the user uninstalls their effects mod, then OptiShade
//                  installs its own effects runtime as usual.

const { t } = require('@optishade/i18n');

const INSERT = { vk: 45, ctrl: false, shift: false, alt: false };
const CTRL_SHIFT_O = { vk: 79, ctrl: true, shift: true, alt: false };

const KEY_NAMES = { 35: 'End', 36: 'Home', 45: 'Insert', 46: 'Delete', 33: 'Page Up', 34: 'Page Down', 19: 'Pause', 145: 'Scroll Lock', 8: 'Backspace' };

function keyLabel(key) {
  if (!key) return t('its default key');
  const name = KEY_NAMES[key.vk] || (key.vk >= 112 && key.vk <= 135 ? `F${key.vk - 111}` : key.vk >= 48 && key.vk <= 90 ? String.fromCharCode(key.vk) : t('key {number}', { number: key.vk }));
  return [key.ctrl && 'Ctrl', key.shift && 'Shift', key.alt && 'Alt', name].filter(Boolean).join('+');
}

function sameKey(a, b) {
  return Boolean(a && b) && a.vk === b.vk && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
}

/** OptiShade's menu key: Insert, unless the other menu already uses it. */
function chooseMenuKey(otherKey) {
  return sameKey(otherKey, INSERT) ? CTRL_SHIFT_O : INSERT;
}

/**
 * @param {{file: string, asLoader: boolean, version: string|null, supportsAddons: boolean, menuKey: object}} existing
 * @param {{mode: string}} route
 * @param {boolean} freeSlot whether Fusion Engine has a slot of its own
 */
function alongsideOption(existing, route, freeSlot) {
  if (route.mode !== 'full') return { available: false, reason: t('In this game OptiShade needs the same file your effects mod uses.') };
  if (!existing.asLoader) return { available: false, reason: t('Your effects mod ({file}) is loaded by another mod, so OptiShade can\'t add its menu to it.', { file: existing.file }) };
  if (!existing.supportsAddons) return { available: false, reason: existing.version
    ? t('Your effects mod is too old to show the OptiShade menu ({version}; needs 5.0 or newer).', { version: existing.version })
    : t('Your effects mod is too old to show the OptiShade menu (unknown version; needs 5.0 or newer).') };
  if (!freeSlot) return { available: false, reason: t('Other mods already use every file name Fusion Engine can install under.') };
  const menuKey = chooseMenuKey(existing.menuKey);
  return {
    available: true,
    reason: t('Keeps your effects mod. Its menu opens with {theirKey}, and OptiShade\'s with {ourKey}.', { theirKey: keyLabel(existing.menuKey), ourKey: keyLabel(menuKey) }),
    menuKey,
  };
}

module.exports = { alongsideOption, chooseMenuKey, keyLabel, INSERT, CTRL_SHIFT_O };
