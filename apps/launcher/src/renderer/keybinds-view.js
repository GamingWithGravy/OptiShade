// Keybinds page: one installed game's OptiShade shortcuts, like the release's page.
// Exposes window.OptiShadeKeybindsView for renderer.js.
(function defineKeybindsView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  // Windows key codes to names (the in-game menu shows the same names).
  const NAMES = {
    8: 'Backspace', 9: 'Tab', 13: 'Enter', 19: 'Pause', 20: 'Caps Lock', 27: 'Esc', 32: 'Space', 33: 'Page Up', 34: 'Page Down',
    35: 'End', 36: 'Home', 37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down', 44: 'Print Screen', 45: 'Insert', 46: 'Delete',
    96: 'Num 0', 97: 'Num 1', 98: 'Num 2', 99: 'Num 3', 100: 'Num 4', 101: 'Num 5', 102: 'Num 6', 103: 'Num 7', 104: 'Num 8', 105: 'Num 9',
    106: 'Num *', 107: 'Num +', 109: 'Num -', 110: 'Num .', 111: 'Num /', 144: 'Num Lock', 145: 'Scroll Lock',
    186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
  };

  function keyName(key) {
    if (!key) return t('Not set');
    // A joystick, throttle or controller button, set in game.
    if (key.vk >= 0x10000 && key.vk < 0x10000 + 16 * 32) return t('Joystick {device}, button {button}', { device: Math.floor((key.vk - 0x10000) / 32) + 1, button: ((key.vk - 0x10000) % 32) + 1 });
    let name = NAMES[key.vk];
    if (!name && key.vk >= 112 && key.vk <= 135) name = `F${key.vk - 111}`;
    if (!name && ((key.vk >= 48 && key.vk <= 57) || (key.vk >= 65 && key.vk <= 90))) name = String.fromCharCode(key.vk);
    if (!name) name = t('Key {code}', { code: key.vk });
    return [key.ctrl && 'Ctrl', key.shift && 'Shift', key.alt && 'Alt', name].filter(Boolean).join(' + ');
  }

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const ROWS = [
    { id: 'menu', title: N_('Open / close menu'), text: N_('Opens and closes the OptiShade menu in game.'), clearable: false },
    { id: 'recovery', title: N_('Recovery shortcut'), text: N_('A second way to open the menu, for when the game already uses the main key.'), clearable: true },
    { id: 'snapshot', title: N_('Snapshot'), text: N_('Takes a screenshot with your look on.'), clearable: true },
    { id: 'lookSwap', title: N_('Look hot-swap'), text: N_('Switches between your two hot-swap looks.'), clearable: true },
    { id: 'neural', title: N_('Neural rendering on / off'), text: N_('Turns DLSS 5 neural rendering on or off.'), clearable: true },
    { id: 'frameGen', title: N_('Frame generation'), text: N_('Switches OptiMFG between the game\'s setting and your own multiplier.'), clearable: true },
    { id: 'fps', title: N_('FPS counter on / off'), text: N_('Shows or hides the FPS counter.'), clearable: true },
    { id: 'fpsCycle', title: N_('Hardware monitor detail'), text: N_('Cycles through off, simple, normal and advanced.'), clearable: true },
    { id: 'navigation', title: N_('Keyboard / controller navigation'), text: N_('Turns menu control with the arrow keys or a controller on or off.'), clearable: true },
  ];

  const same = (a, b) => (!a && !b) || Boolean(a && b && a.vk === b.vk && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt);

  function page({ games, state, single = false, neural = true }) {
    if (!games.length) {
      return `<div class="empty-state compact"><span>⌨</span><h3>${th('No games with OptiShade yet')}</h3><p>${th('Install OptiShade in a game from the Library, then set its shortcuts here.')}</p></div>`;
    }
    const picker = `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="keysGame" class="select-control">${games.map((game) => `<option value="${escapeHtml(game.id)}" ${game.id === state.gameId ? 'selected' : ''}>${escapeHtml(game.name)}</option>`).join('')}</select></label>`;
    const head = `<div class="effects-toolbar included-head"><div><strong>${single ? th('Shortcuts') : th('Selected game')}</strong><small>${th('Each game has its own shortcuts.')}</small></div>${single ? '' : picker}<button class="button secondary" data-action="keys-reload">${th('Reload from game')}</button></div>`;
    if (state.loading) return `${head}<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Reading shortcuts…')}</h3></div>`;
    if (state.error) return `${head}<div class="game-attention danger"><p>${escapeHtml(state.error)}</p></div>`;
    if (!state.draft) return head;

    // Two shortcuts on one key are shown before saving.
    const clashes = new Set();
    for (const a of ROWS) for (const b of ROWS) if (a.id !== b.id && state.draft[a.id] && same(state.draft[a.id], state.draft[b.id])) clashes.add(a.id);
    const changed = ROWS.some((row) => !same(state.draft[row.id], state.saved.keys[row.id]));

    const rows = ROWS.filter((row) => neural || row.id !== 'neural').map((row) => {
      const capturing = state.capturing === row.id;
      const key = state.draft[row.id];
      return `<div class="setting-row keybind-row ${clashes.has(row.id) ? 'has-clash' : ''}">
          <div><strong>${escapeHtml(t(row.title))}</strong><p>${escapeHtml(t(row.text))}${clashes.has(row.id) ? ` <span class="danger-text">${th('Same key as another shortcut.')}</span>` : ''}</p></div>
          <div class="keybind-controls">
            <span class="keycap ${capturing ? 'is-capturing' : ''}">${capturing ? th('Press a key… (Esc cancels)') : escapeHtml(keyName(key))}</span>
            <button class="button secondary" data-action="keys-change" data-id="${row.id}">${capturing ? th('Cancel') : th('Change')}</button>
            ${row.clearable ? `<button class="button secondary" data-action="keys-clear" data-id="${row.id}" ${key ? '' : 'disabled'}>${th('Clear')}</button>` : ''}
          </div>
        </div>`;
    }).join('');

    return `${head}
      <article class="surface-card keybinds-card">
        <div class="surface-head"><div><h3>${th('Set your keys')}</h3><p>${th('Click Change and press a key. Ctrl, Shift and Alt combinations work. Then click Save shortcuts.')}</p></div></div>
        ${rows}
        <div class="keybind-footer">
          <button class="button secondary" data-action="keys-defaults">${th('Reset to defaults')}</button>
          <button class="button primary" data-action="keys-save" ${changed && !clashes.size ? '' : 'disabled'}>${th('Save shortcuts')}</button>
        </div>
      </article>
      <article class="surface-card keybinds-card">
        <div class="surface-head"><div><h3>${th('Snapshots')}</h3><p>${th('Snapshots you take are saved in the game\'s {folder} folder.', { folder: 'OptiShade\\Snapshots' })}</p></div><button class="button secondary" data-action="keys-snapshots">${th('Browse snapshots')}</button></div>
      </article>
      <aside class="notice-card"><span class="notice-icon">ⓘ</span><div><strong>${th('Good to know')}</strong><p>${th('The game or another overlay might use the same keys. Restart the game after changing shortcuts. The recovery shortcut always opens the menu too.')}</p></div></aside>`;
  }

  window.OptiShadeKeybindsView = Object.freeze({ page, keyName });
})();
