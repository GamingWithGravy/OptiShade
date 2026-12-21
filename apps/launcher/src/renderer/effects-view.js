// Image Effects page: looks included with OptiShade, per installed game.
// Exposes window.OptiShadeEffectsView for renderer.js.
(function defineEffectsView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  // Games where OptiShade's own effects runtime is installed (looks apply there).
  function effectsGames(library) {
    return (library?.games || []).filter((game) => game.installed && !game.installed.sharedEffects);
  }

  function lookState(look, game) {
    if (!game) return 'no-game';
    if (game.installed.imageEffects === false) return 'no-effects';
    if (game.installed.looks?.includes(look.id)) return 'installed';
    return 'not-added';
  }

  // Looks made for particular games only show there (and where they already are).
  function looksFor(looks, game) {
    const exe = String(game?.exePath || '').split(/[\\/]/).pop().toLowerCase();
    return looks.filter((look) => !look.games || look.games.includes(exe) || game?.installed?.looks?.includes(look.id));
  }

  // Same art panel as the preset cards: the look's logo when it has one.
  function cover(look) {
    const label = `<span class="preset-art-label">${th('Included')}</span>`;
    if (look.cover) {
      const src = `./assets/looks/${escapeHtml(look.cover)}.png`;
      return `<div class="preset-art included-art">${label}<img class="included-art-logo" src="${src}" alt="${escapeHtml(t('{author} logo', { author: look.author }))}"></div>`;
    }
    return `<div class="preset-art">${label}<div class="preview-horizon"></div><span class="preset-art-symbol" aria-hidden="true">✧</span></div>`;
  }

  // Laid out like the preset cards below it on the Image Effects page.
  function lookCard(look, game) {
    const state = lookState(look, game);
    const id = escapeHtml(look.id);
    const gameId = escapeHtml(game?.id || '');
    const status = { installed: t('Installed'), 'not-added': t('Not added to this game'), 'no-effects': t('Image Effects is off in this game') }[state] || t('Included with OptiShade');
    const change = state === 'installed'
      ? `<button class="text-action danger-text" data-action="look-remove" data-id="${id}" data-game-id="${gameId}">${th('Remove')}</button>`
      : state === 'not-added'
        ? `<button class="text-action" data-action="look-add" data-id="${id}" data-game-id="${gameId}">${th('Add')}</button>`
        : `<button class="text-action" disabled title="${state === 'no-effects' ? th('Turn on Image Effects for this game first') : th('Install OptiShade in a game first')}">${th('Add')}</button>`;
    const links = look.links.map((link) => `<button class="button secondary" data-action="look-link" data-id="${id}" data-link="${escapeHtml(link.id)}">▶ ${escapeHtml(link.label)}</button>`).join('');
    return `
      <article class="preset-card included-look" data-look="${id}">
        ${cover(look)}
        <div class="preset-card-body">
          <div class="preset-title-row"><div><h3>${escapeHtml(look.displayName)}</h3><p>${th('by {author}', { author: escapeHtml(look.author) })}</p></div></div>
          <div class="preset-meta"><span>${escapeHtml(look.file)}</span><span class="${state === 'installed' ? 'included-on' : ''}">${escapeHtml(status)}</span></div>
          <small class="preset-fx-note">${escapeHtml(look.description)}</small>
          <div class="preset-card-actions">${links || '<span></span>'}${change}</div>
        </div>
      </article>`;
  }

  /**
   * @param {{library: object|null, looks: object[]|null, gameId: string|null}} view
   * @returns {{html: string, gameId: string|null}}
   */
  function includedSection(view) {
    const games = effectsGames(view.library);
    const game = games.find((item) => item.id === view.gameId) || games[0] || null;
    const picker = games.length && !view.single
      ? `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="effectsGameSelect" class="select-control">${games.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === game?.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>`
      : '';
    const note = game
      ? t('Looks that come with OptiShade. Add one to {game}, then pick it in the menu.', { game: game.name })
      : t('These come with Image Effects. Install OptiShade in a game from the Library to manage them.');
    const cards = view.looks === null
      ? `<div class="empty-state compact is-loading"><span>✧</span><h3>${th('Loading looks…')}</h3></div>`
      : `<section class="preset-grid included-grid">${looksFor(view.looks, game).map((look) => lookCard(look, game)).join('')}</section>`;
    return {
      gameId: game?.id || null,
      html: `
        <div class="effects-toolbar included-head"><div><strong>${th('Included with OptiShade')}</strong><small>${escapeHtml(note)}</small></div>${picker}</div>
        ${cards}`,
    };
  }

  // What failed to compile the last time the game ran, and whose looks have it.
  function failedNotice(inv) {
    if (!inv.failed?.length) return '';
    const rows = inv.failed.map((item) => `<li class="fx-list-row is-failed"><div><strong>${escapeHtml(item.file)}</strong><small>${escapeHtml(item.looks.length ? t('Used by {looks}', { looks: item.looks.join(', ') }) : t('None of your looks use it'))}</small>${item.reason ? `<small>${escapeHtml(item.reason)}</small>` : ''}</div>${item.looks.length ? `<span class="fx-chip failed">${th('In your looks')}</span>` : ''}</li>`).join('');
    const when = inv.failedAt
      ? th('The last time this game ran ({date}). They won\'t work until the file is fixed or replaced. Your looks still keep them.', { date: escapeHtml(new Date(inv.failedAt).toLocaleString()) })
      : th('The last time this game ran. They won\'t work until the file is fixed or replaced. Your looks still keep them.');
    return `<article class="surface-card fx-failed"><div class="surface-head"><div><h3>${thn('{count} effect failed to compile', '{count} effects failed to compile', inv.failed.length)}</h3><p>${when}</p></div></div><ul class="fx-rows">${rows}</ul></article>`;
  }

  // Effects the looks need and that aren't there: one button finds and fetches them.
  function missingNotice(inv, gameId) {
    const gone = inv.usedByLooks.filter((item) => item.from === 'missing');
    if (!gone.length) return '';
    const names = gone.slice(0, 6).map((item) => item.file).join(', ');
    const list = gone.length > 6 ? tn('{names} and {count} more', '{names} and {count} more', gone.length - 6, { names }) : names;
    return `<article class="surface-card fx-failed fx-missing"><div class="surface-head"><div><h3>${thn('{count} effect your looks use is missing', '{count} effects your looks use are missing', gone.length)}</h3><p>${thn('{list}. The looks still work, but not quite as their author made them. OptiShade can search the free collections it knows for it.', '{list}. The looks still work, but not quite as their author made them. OptiShade can search the free collections it knows for them.', gone.length, { list: escapeHtml(list) })}</p></div><button class="button primary" data-action="effects-find" data-id="${escapeHtml(gameId)}">${th('Find missing effects…')}</button></div></article>`;
  }

  // ---- FX tab ------------------------------------------------------------

  function gamePicker(games, game) {
    if (!games.length) return '';
    return `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="effectsGameSelect" class="select-control">${games.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === game?.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>`;
  }

  function fxRow(file, detail, extra = '', tone = '', searchExtra = '') {
    const search = `${file} ${detail || ''} ${searchExtra}`.toLowerCase();
    return `<li class="fx-list-row ${tone}" data-fx-search="${escapeHtml(search)}"><div><strong>${escapeHtml(file)}</strong>${detail ? `<small>${escapeHtml(detail)}</small>` : ''}</div>${extra}</li>`;
  }

  function fxColumn(title, note, count, body, empty) {
    return `
      <section class="fx-column">
        <header><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(note)}</p></div><span class="fx-count">${count}</span></header>
        <div class="fx-scroll">${count ? body : `<p class="fx-empty">${escapeHtml(empty)}</p>`}<p class="fx-empty fx-no-match" hidden>${th('No matches.')}</p></div>
      </section>`;
  }

  const SOURCE_CHIP = {
    optishade: (detail) => `<span class="fx-chip">${escapeHtml(detail)}</span>`,
    you: () => `<span class="fx-chip you">${th('Added by you')}</span>`,
    missing: () => `<span class="fx-chip missing">${th('Missing')}</span>`,
  };

  /**
   * @param {{library: object|null, gameId: string|null, inventory: object|null, error: string|null}} view
   */
  function fxSection(view) {
    const games = effectsGames(view.library);
    const game = games.find((item) => item.id === view.gameId) || games[0] || null;
    const head = (note) => `<div class="effects-toolbar included-head"><div><strong>${th('Effect files')}</strong><small>${escapeHtml(note)}</small></div><label class="search-field"><span aria-hidden="true">⌕</span><input id="fxSearch" type="search" placeholder="${th('Search effects')}" autocomplete="off"></label>${gamePicker(games, game)}</div>`;
    if (!game) return { gameId: null, html: `${head(t('Install OptiShade in a game from the Library to see its effects.'))}<div class="empty-state compact"><span>✧</span><h3>${th('No game with OptiShade yet')}</h3></div>` };
    if (view.error) return { gameId: game.id, html: `${head(game.name)}<div class="empty-state compact"><span>!</span><h3>${th('Couldn\'t read this game\'s effects')}</h3><p>${escapeHtml(view.error)}</p></div>` };
    if (!view.inventory) return { gameId: game.id, html: `${head(game.name)}<div class="empty-state compact is-loading"><span>✧</span><h3>${th('Reading effects…')}</h3></div>` };
    const inv = view.inventory;
    if (inv.sharedEffects) return { gameId: game.id, html: `${head(game.name)}<div class="empty-state compact"><span>✧</span><h3>${th('Your own effects mod handles effects in {game}', { game: escapeHtml(game.name) })}</h3><p>${th('OptiShade\'s effect files aren\'t used in this game.')}</p></div>` };

    const failed = new Set((inv.failed || []).map((item) => item.file.toLowerCase()));
    const bad = (file) => failed.has(file.toLowerCase());
    const failedChip = `<span class="fx-chip failed">${th('Failed to compile')}</span>`;
    const shipped = inv.withOptiShade.reduce((sum, pack) => sum + pack.files.length, 0);
    const shippedBody = inv.withOptiShade.map((pack) => `
      <h4 class="fx-group" data-fx-group>${escapeHtml(pack.name)} <span>${pack.files.length}</span></h4>
      <ul class="fx-rows">${pack.files.map((item) => fxRow(item.file, null, `${bad(item.file) ? failedChip : ''}${item.library ? `<button class="text-action danger-text" data-action="fx-remove-lib" data-id="${escapeHtml(game.id)}" data-pack="${escapeHtml(pack.pack)}" data-file="${escapeHtml(item.file)}">${th('Remove')}</button>` : ''}`, bad(item.file) ? 'is-failed' : '', pack.name)).join('')}</ul>`).join('');
    const missing = inv.usedByLooks.filter((item) => item.from === 'missing').length;
    const usedBody = `<ul class="fx-rows">${[...inv.usedByLooks].sort((a, b) => bad(b.file) - bad(a.file)).map((item) => fxRow(item.file, t('Used by {looks}', { looks: item.looks.join(', ') }), bad(item.file) ? failedChip : SOURCE_CHIP[item.from](item.detail), bad(item.file) ? 'is-failed' : item.from === 'missing' ? 'is-missing' : '')).join('')}</ul>`;
    // Each with a way out: to the Recycle Bin, after asking (it says which looks use it).
    const removeAdded = (item) => `<button class="text-action danger-text" data-action="fx-remove-added" data-id="${escapeHtml(game.id)}" data-file="${escapeHtml(item.file)}" data-folder="${escapeHtml(item.folder || '')}">${th('Remove')}</button>`;
    const yoursBody = `<ul class="fx-rows">${inv.yours.map((item) => fxRow(item.file, item.library ? item.folder : item.folder ? `Shaders/${item.folder}` : 'Shaders', `${bad(item.file) ? failedChip : ''}${removeAdded(item)}`, bad(item.file) ? 'is-failed' : '')).join('')}</ul>`;
    // Each part is a whole phrase, joined with ' · '.
    const note = [
      game.name,
      tn('{count} look', '{count} looks', inv.looks),
      failed.size ? tn('{count} failed to compile', '{count} failed to compile', failed.size) : '',
      missing ? tn('{count} effect missing', '{count} effects missing', missing) : '',
    ].filter(Boolean).join(' · ');
    return {
      gameId: game.id,
      total: shipped + inv.yours.length,
      html: `${head(note)}
        <div class="included-folders fx-folders"><button class="button primary" data-action="fx-get-missing" data-id="${escapeHtml(game.id)}">${missing ? th('Download missing FX ({count})', { count: missing }) : th('Download missing FX')}</button><button class="button secondary" data-action="fx-remove-unused">${th('Remove unused FX')}</button><button class="button secondary" data-action="effects-import-fx" data-id="${escapeHtml(game.id)}">${th('Add effect files to your library')}</button>${folderButtons(game.id, ['Shaders'])}</div>
        ${missingNotice(inv, game.id)}
        ${failedNotice(inv)}
        ${packsCard(view)}
        <div class="fx-columns">
          ${fxColumn(t('FX in your library'), t('Effect packs shared by every game with Image Effects'), shipped, shippedBody, t('Image Effects isn\'t installed in this game.'))}
          ${fxColumn(t('FX your looks use'), t('Every effect your looks turn on'), inv.usedByLooks.length, usedBody, t('Your looks don\'t turn on any effects yet.'))}
          ${fxColumn(t('FX you added'), t('Effect files you added to your library or to this game'), inv.yours.length, yoursBody, t('You haven\'t added any effect files.'))}
        </div>${inv.capped ? `<p class="fx-empty">${th('Showing the first 5,000 files.')}</p>` : ''}`,
    };
  }

  // ---- Presets tab: the user's own looks ------------------------------------

  // Effect packs are in the shared library or not; every game with Image Effects reads all of it.
  function packsCard(view) {
    const packs = view.packs || [];
    if (!packs.length) return '';
    const rows = packs.map((pack) => {
      const id = escapeHtml(pack.id);
      const used = pack.usedBy.length > 0;
      const action = pack.inLibrary
        ? `<button class="text-action danger-text" data-action="pack-remove" data-id="${id}" ${used ? `disabled title="${th('Used by {looks}', { looks: escapeHtml(pack.usedBy.join(', ')) })}"` : ''}>${th('Remove')}</button>`
        : `<button class="button secondary" data-action="pack-add" data-id="${id}" ${view.packBusy === pack.id ? 'disabled' : ''}>${view.packBusy === pack.id ? th('Downloading…') : pack.downloadMb >= 0.1 ? th('Add ({mb} MB)', { mb: pack.downloadMb }) : th('Add')}</button>`;
      // Each part is a whole phrase, joined with ' · '.
      const where = pack.inLibrary
        ? [pack.found ? t('Found for your looks') : t('In your library'), used ? (pack.usedBy.length > 1 ? tn('used by {name} and {count} more', 'used by {name} and {count} more', pack.usedBy.length - 1, { name: pack.usedBy[0] }) : t('used by {name}', { name: pack.usedBy[0] })) : ''].filter(Boolean).join(' · ')
        : t('Not in your library');
      return `<div class="install-pack pack-row"><span>${escapeHtml(pack.name)}<small>${escapeHtml(where)}</small></span>${action}</div>`;
    }).join('');
    // Several at once: what the looks need and isn't here, every pack, or every pack no look uses.
    const busy = Boolean(view.packBusy);
    const needed = packs.filter((pack) => !pack.inLibrary && !pack.found && pack.usedBy.length).length;
    const addable = packs.filter((pack) => !pack.inLibrary && !pack.found).length;
    const unused = packs.filter((pack) => pack.inLibrary && !pack.usedBy.length && pack.id !== 'standard').length;
    const bulk = [
      needed ? `<button class="button primary" data-action="packs-needed" ${busy ? 'disabled' : ''}>${th('Get what your looks need ({count})', { count: needed })}</button>` : '',
      addable ? `<button class="button secondary" data-action="packs-all" ${busy ? 'disabled' : ''}>${th('Add all ({count})', { count: addable })}</button>` : '',
      unused ? `<button class="button secondary" data-action="packs-unused" ${busy ? 'disabled' : ''}>${th('Remove unused ({count})', { count: unused })}</button>` : '',
    ].join('');
    return `<article class="surface-card fx-packs-card">
        <div class="surface-head"><div><h3>${th('Effect packs')}</h3><p>${th('Add a pack once and every game with Image Effects gets it.')}</p></div>${bulk ? `<div class="fx-pack-bulk">${bulk}</div>` : ''}</div>
        <div class="install-pack-grid">${rows}</div>
      </article>`;
  }

  function folderButtons(gameId, folders) {
    return folders.map((folder) => `<button class="button secondary" data-action="effects-open-folder" data-id="${escapeHtml(gameId)}" data-folder="${folder}">${th('Open {folder} folder', { folder })}</button>`).join('');
  }

  function userLookCard(look, gameId) {
    const missing = look.missing.length;
    const failed = look.failed || [];
    const label = look.starter ? th('Starter') : th('Your look');
    const status = failed.length ? tn('{count} effect failed to compile', '{count} effects failed to compile', failed.length) : look.effects === 0 ? t('Empty, ready to build') : missing ? tn('{count} effect missing', '{count} effects missing', missing) : t('All effects installed');
    const note = failed.length
      ? t('Failed to compile: {effects}. See the FX files tab.', { effects: failed.join(', ') })
      : missing
      ? t('Missing: {effects}.', { effects: look.missing.join(', ') })
      : look.starter ? t('Your starter look. Press Insert in game and use the Look editor to build it.') : t('Edit it in game: press Insert, then open the Look editor.');
    return `
      <article class="preset-card included-look ${failed.length ? 'has-failed' : ''}" data-preset-name="${escapeHtml(look.name.toLowerCase())}">
        <div class="preset-art ${look.starter ? 'art-crisp' : ''}"><span class="preset-art-label">${label}</span><div class="preview-horizon"></div><span class="preset-art-symbol" aria-hidden="true">✧</span></div>
        <div class="preset-card-body">
          <div class="preset-title-row"><div><h3>${escapeHtml(look.name)}</h3><p>${escapeHtml(tn('{count} effect on', '{count} effects on', look.effects))}</p></div></div>
          <div class="preset-meta"><span>${th('Changed {date}', { date: escapeHtml(new Date(look.modified).toLocaleDateString()) })}</span><span class="${failed.length ? 'warning-text' : missing ? 'danger-text' : look.effects ? 'included-on' : ''}">${escapeHtml(status)}</span></div>
          <small class="preset-fx-note">${escapeHtml(note)}</small>
          <div class="preset-card-actions">${missing ? `<button class="button primary" data-action="effects-find" data-id="${escapeHtml(gameId)}">${th('Find missing effects…')}</button>` : ''}${folderButtons(gameId, ['Looks'])}<span></span></div>
        </div>
      </article>`;
  }

  /**
   * @param {{library: object|null, gameId: string|null, inventory: object|null, error: string|null}} view
   */
  function yourLooksSection(view) {
    const games = effectsGames(view.library);
    const game = games.find((item) => item.id === view.gameId) || games[0] || null;
    if (!game) return '';
    const head = (note) => `<div class="effects-toolbar included-head"><div><strong>${th('Your looks')}</strong><small>${escapeHtml(note)}</small></div><label class="search-field"><span aria-hidden="true">⌕</span><input id="presetSearch" type="search" placeholder="${th('Search looks')}" autocomplete="off"></label><div class="included-folders"><button class="button primary" data-action="effects-import-looks" data-id="${escapeHtml(game.id)}">${th('Install looks')}</button>${folderButtons(game.id, ['Looks'])}</div></div>`;
    if (view.error) return `${head(game.name)}<div class="empty-state compact"><span>!</span><h3>${th('Couldn\'t read this game\'s looks')}</h3><p>${escapeHtml(view.error)}</p></div>`;
    if (!view.inventory) return `${head(game.name)}<div class="empty-state compact is-loading"><span>✧</span><h3>${th('Reading looks…')}</h3></div>`;
    if (view.inventory.sharedEffects) return '';
    const own = view.inventory.lookList.filter((look) => !look.included);
    return `${head(t('Looks you saved in {game}. Create and edit them in game with the Look editor.', { game: game.name }))}
      ${own.length ? `<section class="preset-grid included-grid">${own.map((look) => userLookCard(look, game.id)).join('')}</section>` : `<div class="empty-state compact"><span>▤</span><h3>${th('No looks of your own yet')}</h3><p>${th('Save a look in game and it appears here.')}</p></div>`}`;
  }

  /** Confirmation for adding or removing one included look. */
  function lookChange({ look, game, include, review }) {
    const lookActions = review.actions.filter((action) => action.path.endsWith(`/Looks/${look.file}`));
    const others = review.actions.filter((action) => !lookActions.includes(action) && action.action !== 'keep');
    const line = (action) => {
      if (action.action === 'release') return t('You\'ve changed this look, so it stays in the game folder as your own.');
      if (action.action === 'remove') return t('{file} is removed from the game\'s Looks folder.', { file: look.file });
      if (action.action === 'create') return t('{file} is added to the game\'s Looks folder.', { file: look.file });
      if (action.action === 'replace') return t('Your own copy of {file} is backed up and the included look goes in its place. Removing the look puts yours back.', { file: look.file });
      return t('{file} is already there and stays as it is.', { file: look.file });
    };
    const body = `
      <div class="plan-summary">
        ${lookActions.map((action) => `<div class="plan-summary-row"><span>${include ? th('Add') : th('Remove')}</span><strong>${escapeHtml(line(action))}</strong></div>`).join('') || `<div class="plan-summary-row"><span>${th('Look')}</span><strong>${th('Nothing to change in the game folder.')}</strong></div>`}
        ${others.length ? `<div class="plan-summary-row"><span>${th('Also')}</span><strong>${escapeHtml(tn('{count} other OptiShade file will be updated too.', '{count} other OptiShade files will be updated too.', others.length))}</strong></div>` : ''}
      </div>
      ${review.running ? `<div class="game-attention"><p>${th('Close {game} first.', { game: escapeHtml(game.name) })}</p></div>` : ''}`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button>
      <button class="button primary" data-action="look-confirm" data-id="${escapeHtml(look.id)}" data-game-id="${escapeHtml(game.id)}" data-include="${include ? '1' : '0'}" data-fingerprint="${escapeHtml(review.fingerprint)}" ${review.running || review.conflicts.length ? 'disabled' : ''}>${include ? th('Add look') : th('Remove look')}</button>`;
    return { body, actions };
  }

  window.OptiShadeEffectsView = Object.freeze({ includedSection, yourLooksSection, fxSection, lookChange, effectsGames });
})();
