// Library page: the real installed-game list from the main process, as cards.
// Each card opens the game's own page (game-view.js).
// Exposes window.OptiShadeLibraryView for renderer.js.
(function defineLibraryView() {
  'use strict';

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  // Labels are English here (marked with N_) and translated where shown: t(STORE_LABEL[store]), t(STATUS[status].label).
  const STORE_LABEL = { steam: 'Steam', xbox: N_('Xbox app'), epic: 'Epic Games', gog: 'GOG', laminar: 'Laminar Research', manual: N_('Added by you') };
  // Install status from the Fusion planner.
  const STATUS = {
    ready: { label: N_('Ready to install'), tone: 'neutral' },
    installed: { label: N_('Installed'), tone: 'success' },
    conflict: { label: N_('Needs attention'), tone: 'warning' },
    'needs-exe': { label: N_('Choose the EXE'), tone: 'warning' },
    'choice-needed': { label: N_('Needs your choice'), tone: 'warning' },
    legacy: { label: N_('Older OptiShade'), tone: 'warning' },
    'needs-api': { label: N_('Choose the API'), tone: 'warning' },
    blocked: { label: N_('Anti-cheat'), tone: 'danger' },
    'anti-cheat': { label: N_('Anti-cheat · offline'), tone: 'warning' },
    unsupported: { label: N_('Not supported'), tone: 'neutral' },
  };
  const ATTENTION = new Set(['conflict', 'needs-exe', 'choice-needed', 'legacy', 'needs-api', 'anti-cheat']);
  const GROUPS = [
    { id: 'installed', title: N_('With OptiShade'), test: (game) => Boolean(game.installed) },
    { id: 'ready', title: N_('Ready to install'), test: (game) => !game.installed && game.plan?.status === 'ready' },
    { id: 'attention', title: N_('Waiting on you'), test: (game) => !game.installed && ATTENTION.has(game.plan?.status) },
    { id: 'other', title: N_('Can\'t be used here'), test: () => true },
  ];
  // What OptiShade can do in a game, in a few words.
  const CHIPS = [
    ['imageEffects', N_('Looks & effects')],
    ['neural', N_('Neural rendering')],
    ['upscaling', N_('Upscaling')],
    ['optimfg', N_('Frame generation')],
  ];
  const storeLabel = (store) => (STORE_LABEL[store] ? t(STORE_LABEL[store]) : store);

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function badge(label, tone = 'neutral') {
    return `<span class="badge ${tone}"><i></i>${escapeHtml(label)}</span>`;
  }

  function detectedLine(plan) {
    if (!plan?.apiName) return null;
    return `${plan.apiName}${plan.bitness === 32 ? ` · ${t('32-bit')}` : ''}`;
  }

  function groupOf(game) {
    return GROUPS.find((group) => group.test(game)).id;
  }

  /** The one thing to do next with a game. */
  function mainAction(game) {
    const plan = game.plan;
    const id = escapeHtml(game.id);
    const key = escapeHtml(game.installKey);
    const button = (action, label, target = id) => `<button class="button primary" data-action="${action}" data-id="${target}">${label}</button>`;
    if (game.installed) return button('game-play', `▶ ${th('Play')}`);
    if (plan?.status === 'needs-exe') return button('library-choose-exe', th('Choose the game EXE'), key);
    if (plan?.status === 'needs-api') return button('api-choose', th('Choose its graphics API'));
    if (plan?.status === 'legacy') return button('older-review', th('Replace the older OptiShade'));
    if (plan?.status === 'conflict' && plan.setAsideOffer?.length) return button('install-review', plan.besideOffer ? th('Choose how to install') : th('Set it aside and install'));
    if (plan?.status === 'anti-cheat') return button('install-review', th('Install for offline play'));
    if (plan?.status === 'choice-needed') return button('install-review', th('Choose how to install'));
    if (plan?.status === 'ready') return button('install-review', th('Install'));
    return '';
  }

  function chips(game) {
    const parts = game.plan?.components || {};
    const on = CHIPS.filter(([id]) => ['available', 'external'].includes(parts[id]?.state)).map(([, label]) => `<span>${escapeHtml(t(label))}</span>`).join('');
    return on ? `<div class="game-chips">${on}</div>` : '';
  }

  function gameCard(game) {
    const plan = game.plan;
    const status = game.installed ? STATUS.installed : STATUS[plan?.status] || STATUS.unsupported;
    const id = escapeHtml(game.id);
    const line = [storeLabel(game.store), detectedLine(plan)].filter(Boolean).join(' · ');
    const search = `${game.name} ${STORE_LABEL[game.store] ? t(STORE_LABEL[game.store]) : ''} ${plan?.apiName || ''}`.toLowerCase();
    const note = !game.installed && plan && !['ready', 'installed'].includes(plan.status) ? `<p class="game-card-note">${escapeHtml(plan.headline)}</p>` : chips(game);
    return `
      <article class="game-card real-game" data-game-name="${escapeHtml(search)}" data-game-genre="${escapeHtml(game.store)}" data-game-group="${groupOf(game)}">
        <button class="game-art" data-action="game-open" data-id="${id}" data-art="${id}" aria-label="${escapeHtml(t('Open {game}', { game: game.name }))}"><span class="game-art-name">${escapeHtml(game.name)}</span>${badge(t(status.label), status.tone)}</button>
        <div class="game-card-body">
          <div class="game-card-title"><div><h3>${escapeHtml(game.name)}</h3><p>${escapeHtml(line)}</p></div></div>
          ${note}
          <div class="game-card-actions">${mainAction(game)}<button class="button secondary" data-action="game-open" data-id="${id}">${game.installed ? th('Manage') : th('Details')}</button></div>
        </div>
      </article>`;
  }

  // Games the user hid, closed until asked for: each can be shown again.
  function hiddenGames(list) {
    if (!list?.length) return '';
    const rows = list.map((game) => `<div class="hidden-game"><div><strong>${escapeHtml(game.name)}</strong><small>${escapeHtml(storeLabel(game.store))}</small></div><button class="button secondary" data-action="library-show" data-id="${escapeHtml(game.id)}" aria-label="${escapeHtml(t('Show {game} again', { game: game.name }))}">${th('Show again')}</button></div>`).join('');
    return `<details class="hidden-games"><summary>${th('Hidden games')} <span>${list.length}</span></summary>${rows}</details>`;
  }

  /**
   * @param {{library: {scannedAt: string|null, games: object[], storeErrors: object}|null, scanning: boolean, search: string, store: string, filter: string, pageIntro: Function}} view
   */
  function render(view) {
    const library = view.library || { scannedAt: null, games: [], storeErrors: {} };
    const games = library.games;
    const stores = [...new Set(games.map((game) => game.store))];
    const actions = `<button class="button secondary" data-action="library-scan" ${view.scanning ? 'disabled' : ''}>${view.scanning ? th('Scanning…') : library.scannedAt ? th('Rescan') : th('Scan library')}</button><button class="button primary" data-action="library-add">${th('Add a game')}</button>`;
    const intro = view.pageIntro(t('Every game on this PC'), t('Library'), t('Pick a game to install OptiShade, play it or change its setup.'), actions);

    if (!library.scannedAt) {
      return `${intro}
        <div class="empty-state"><span>▦</span><h3>${view.scanning ? th('Finding your games…') : th('Find your games')}</h3><p>${th('OptiShade looks through your store libraries to find your games, which graphics API each one uses and any mods already in them. Nothing is changed.')}</p>${view.scanning ? '' : `<button class="button primary" data-action="library-scan">${th('Scan library')}</button>`}</div>`;
    }

    const counts = Object.fromEntries(GROUPS.map((group) => [group.id, games.filter((game) => groupOf(game) === group.id).length]));
    const filters = [['all', N_('All'), games.length], ['installed', N_('Installed'), counts.installed], ['ready', N_('Ready'), counts.ready], ['attention', N_('Needs you'), counts.attention]]
      .map(([id, label, count]) => `<button class="filter-chip ${view.filter === id ? 'active' : ''}" data-action="library-filter" data-id="${id}" aria-pressed="${view.filter === id}">${escapeHtml(t(label))} <span>${count}</span></button>`).join('');
    const storeErrors = Object.keys(library.storeErrors || {});
    const sections = GROUPS.map((group) => {
      const list = games.filter((game) => groupOf(game) === group.id);
      if (!list.length) return '';
      return `<section class="game-section" data-game-section="${group.id}"><h2>${escapeHtml(t(group.title))} <span>${list.length}</span></h2><div class="game-grid">${list.map(gameCard).join('')}</div></section>`;
    }).join('');
    return `${intro}
      <div class="library-toolbar"><label class="search-field"><span aria-hidden="true">⌕</span><input id="gameSearch" type="search" placeholder="${escapeHtml(t('Search your library'))}" value="${escapeHtml(view.search)}" autocomplete="off"></label><div class="filter-chips">${filters}</div><label class="select-wrap"><span class="visually-hidden">${th('Filter by store')}</span><select id="gameGenre" class="select-control"><option value="all">${th('All stores')}</option>${stores.map((store) => `<option value="${escapeHtml(store)}" ${view.store === store ? 'selected' : ''}>${escapeHtml(storeLabel(store))}</option>`).join('')}</select></label><span id="libraryCount" class="small-label">${escapeHtml(tn('{count} GAME', '{count} GAMES', games.length))}</span></div>
      ${games.length ? sections : `<div class="empty-state"><span>▦</span><h3>${th('No games found')}</h3><p>${th('Use Add a game to pick a game\'s EXE yourself.')}</p></div>`}
      ${hiddenGames(library.hidden)}
      <div id="noGamesMatch" class="empty-state compact" hidden><span>⌕</span><h3>${th('No matching games')}</h3><p>${th('Try another title, store or filter.')}</p></div>
      ${storeErrors.length ? `<aside class="notice-card"><span class="notice-icon">!</span><div><strong>${th('Some stores couldn\'t be read')}</strong><p>${escapeHtml(storeErrors.join(', '))}</p></div></aside>` : ''}
      <div class="page-footer"><span>${escapeHtml(tn('{count} games · scanned {date}', '{count} games · scanned {date}', games.length, { date: new Date(library.scannedAt).toLocaleString() }))}</span><span>${th('Scanning never changes game files')}</span></div>`;
  }

  window.OptiShadeLibraryView = Object.freeze({ render, mainAction, badge, STATUS, STORE_LABEL, ATTENTION, detectedLine });
})();
