(function startLauncher() {
  'use strict';

  const model = window.OptiShadeDemoModel;
  // Marks text kept in a table for translation; it's translated with t() where it's shown.
  const N_ = window.N_ || ((text) => text);
  const byId = (id) => document.getElementById(id);
  const storage = {
    getItem(key) {
      try { return window.localStorage.getItem(key); } catch { return null; }
    },
    setItem(key, value) {
      try { window.localStorage.setItem(key, value); return true; } catch { return false; }
    },
  };

  let state = model.loadDemoState(storage);
  // After a language change the window loads again: back on the page it was on.
  try {
    const back = window.sessionStorage.getItem('optishade-reopen');
    if (back) { window.sessionStorage.removeItem('optishade-reopen'); if (back === 'settings') state.page = 'settings'; }
  } catch { /* no session storage */ }
  let presetSearch = '';
  let gameSearch = '';
  let gameGenre = 'all';
  let pendingPresets = [];
  let pendingFxFiles = [];
  let pendingAddonFiles = { addon64: null, addon32: null };
  let activeOperation = null;
  let operationTimer = null;
  let operationCommitting = false;
  let systemSnapshot = null;
  let activeSupportReport = null;
  let environment = { appName: 'OptiShade', appVersion: '1.0.0', mode: 'local-testing', network: 'disabled' };

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function save() {
    model.saveDemoState(state, storage);
  }

  function syncFromSystemSnapshot(snapshot) {
    if (!snapshot || !['synthetic-fixture', 'local-test-sandbox', 'mixed-local'].includes(snapshot.evidenceClass)) return false;
    for (const item of model.GAMES) {
      if (snapshot.componentsByGame?.[item.id]) state.componentsByGame[item.id] = { ...snapshot.componentsByGame[item.id] };
      if (snapshot.addonsByGame?.[item.id]) state.addonsByGame[item.id] = { ...snapshot.addonsByGame[item.id] };
    }
    systemSnapshot = systemSnapshot
      ? {
        ...systemSnapshot,
        ...snapshot,
        evidenceClass: 'mixed-local',
        storageByGame: { ...systemSnapshot.storageByGame, ...snapshot.storageByGame },
        componentsByGame: { ...systemSnapshot.componentsByGame, ...snapshot.componentsByGame },
        addonsByGame: { ...systemSnapshot.addonsByGame, ...snapshot.addonsByGame },
        receiptsByGame: { ...systemSnapshot.receiptsByGame, ...snapshot.receiptsByGame },
        fxPackagesByGame: { ...systemSnapshot.fxPackagesByGame, ...snapshot.fxPackagesByGame },
        componentPackagesByGame: { ...systemSnapshot.componentPackagesByGame, ...snapshot.componentPackagesByGame },
      }
      : snapshot;
    return true;
  }

  function usesFileBackedSandbox(gameId = state.selectedGameId) {
    return systemSnapshot?.storageByGame?.[gameId] === 'file-backed-local-sandbox';
  }

  function game() {
    return model.getGame(state.selectedGameId);
  }

  function isInstalled(gameId) {
    return state.installedGameIds.includes(gameId);
  }

  // The rail: one stop per page, drawn with OptiShade's own icons; its name shows as a tip. Stops for the
  // whole PC sit apart from those for games, with a gap rather than a heading.
  const RAIL_ICON = { cleanup: 'cleanup', home: 'today', library: 'library', gallery: 'gallery', components: 'components', 'image-effects': 'effects', addons: 'addons', updates: 'updates', nvidia: 'nvidia', performance: 'performance', keybinds: 'keybinds', settings: 'settings', support: 'support' };
  // This PC's dedicated graphics card decides which pages and components are shown (unknown: all of them).
  const cardView = window.OptiShadeCardView;
  const thisCard = () => cardView.cardOf(realLibrary?.system?.hardware);
  function navMarkup() {
    const icons = window.OptiShadeIcons;
    const card = thisCard();
    return model.NAVIGATION.map((group, index) => `
      <div class="os-rail-set" data-set="${index}">
        ${group.items.filter((item) => cardView.pageShown(card, item.id)).map((item) => `
          <button class="os-rail-stop ${item.id === 'updates' && updatesFound.count ? 'has-news' : ''}" data-page="${item.id}" data-tip="${escapeHtml(cardView.pageLabel(card, item))}" aria-label="${escapeHtml(cardView.pageLabel(card, item))}">
            ${icons ? icons.svg(RAIL_ICON[item.id] || 'today', 21) : ''}${item.id === 'updates' && updatesFound.count ? `<b class="os-rail-count" aria-label="${escapeHtml(tn('{count} ready', '{count} ready', updatesFound.count))}">${updatesFound.count}</b>` : ''}
          </button>`).join('')}
      </div>`).join('');
  }

  // The shelf: every game, always in view. With OptiShade first, then the rest; the open one is lit.
  let shelfFind = '';
  function shelfMarkup() {
    const icons = window.OptiShadeIcons;
    const games = realLibrary?.games || [];
    const lib = window.OptiShadeLibraryView;
    const row = (item) => {
      const status = item.installed ? lib.STATUS.installed : lib.STATUS[item.plan?.status] || lib.STATUS.unsupported;
      const line = item.installed ? `OptiShade · ${item.plan?.apiName || ''}` : t(status.label);
      return `<button class="os-shelf-row tone-${status.tone}" data-action="game-open" data-id="${escapeHtml(item.id)}" data-find="${escapeHtml(item.name.toLowerCase())}">
          <span class="os-shelf-art" data-art="${escapeHtml(item.id)}"></span>
          <span class="os-shelf-name"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(line)}</small></span>
          <i class="os-shelf-dot" aria-hidden="true"></i>
        </button>`;
    };
    const withOptiShade = games.filter((item) => item.installed);
    const others = games.filter((item) => !item.installed);
    const list = games.length
      ? `${withOptiShade.length ? `<p class="os-shelf-split">${escapeHtml(t('With OptiShade · {count}', { count: withOptiShade.length }))}</p>${withOptiShade.map(row).join('')}` : ''}
         ${others.length ? `<p class="os-shelf-split">${escapeHtml(t('Found on this PC · {count}', { count: others.length }))}</p>${others.map(row).join('')}` : ''}`
      : `<p class="os-shelf-empty">${libraryScanning ? escapeHtml(t('Looking for your games…')) : escapeHtml(t('No games found yet.'))}</p>`;
    return `
      <div class="os-shelf-top">
        <button class="os-shelf-title" data-action="shelf-home"><span>${escapeHtml(t('Games'))}</span><em>${games.length}</em></button>
        <div class="os-shelf-tools">
          <button class="os-ghost-icon" data-action="library-add" aria-label="${escapeHtml(t('Add a game'))}" title="${escapeHtml(t('Add a game'))}">${icons ? icons.svg('plus', 17) : '+'}</button>
          <button class="os-ghost-icon" data-action="library-scan" aria-label="${escapeHtml(t('Look for games again'))}" title="${escapeHtml(t('Look for games again'))}">${icons ? icons.svg('rescan', 17) : '↻'}</button>
        </div>
      </div>
      <label class="os-shelf-find">${icons ? icons.svg('search', 15) : ''}<input id="shelfFind" type="search" placeholder="${escapeHtml(t('Find a game'))}" value="${escapeHtml(shelfFind)}" autocomplete="off"></label>
      <div class="os-shelf-list" role="list">${list}</div>`;
  }

  function applyShelfFind() {
    const query = shelfFind.trim().toLowerCase();
    for (const item of document.querySelectorAll('.os-shelf-row')) item.hidden = Boolean(query) && !item.dataset.find.includes(query);
  }

  // Where you are: the page, then the open game and its tab.
  function crumbMarkup() {
    const parts = [pageTitle()];
    const current = state.page === 'library' && openGameId ? libraryGame(openGameId) : null;
    if (current) {
      parts.push(current.name);
      const tab = (window.OptiShadeGameView?.TAB_LABELS || {})[gameTab];
      if (current.installed && tab && gameTab !== 'overview') parts.push(t(tab));
    }
    return parts.map((part, index) => `<span class="os-crumb ${index === parts.length - 1 ? 'is-last' : ''}">${escapeHtml(part)}</span>`).join('<i class="os-crumb-gap" aria-hidden="true">/</i>');
  }

  function setPage(pageId) {
    if (!model.NAVIGATION.some((group) => group.items.some((item) => item.id === pageId))) return;
    state.page = pageId;
    save();
    render();
    byId('mainContent').scrollTop = 0;
  }

  function pageTitle() {
    const stop = model.NAVIGATION.flatMap((group) => group.items).find((item) => item.id === state.page);
    const label = stop && cardView.pageLabel(thisCard(), stop);
    return label || t('Home');
  }

  function pageIntro(trail, title, description, actions = '') {
    return `<header class="os-head"><div class="os-head-text"><p class="os-head-trail">${escapeHtml(trail)}</p><h1>${escapeHtml(title)}</h1><p class="os-head-note">${escapeHtml(description)}</p></div>${actions ? `<div class="page-actions os-head-actions">${actions}</div>` : ''}</header>`;
  }

  function sectionHeading(title, note = '') {
    return `<div class="section-heading"><div><h3>${escapeHtml(title)}</h3>${note ? `<p>${escapeHtml(note)}</p>` : ''}</div></div>`;
  }

  function badge(label, tone = 'neutral') {
    return `<span class="badge ${tone}"><i></i>${escapeHtml(label)}</span>`;
  }

  function gameOptions(selectedId = state.selectedGameId) {
    return model.GAMES.map((item) => `<option value="${item.id}" ${item.id === selectedId ? 'selected' : ''}>${escapeHtml(item.shortName)}</option>`).join('');
  }

  function formatBytes(value) {
    if (!Number.isFinite(value) || value < 1) return '0 bytes';
    if (value < 1024) return `${value} bytes`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }

  function homePage() {
    return window.OptiShadeOverviewView.home({ library: realLibrary, scanning: libraryScanning, messages: teamMessages });
  }

  let realLibrary = null;
  // Updates that are ready now; Updates lights up while there are any.
  let updatesFound = { app: false, games: [], count: 0 };
  // The message from the OptiShade team on Home: the kept one at once, then GitHub's (once a launch).
  let teamMessages = [];
  function showMessages(result) {
    const list = Array.isArray(result?.messages) ? result.messages : null;
    if (!list || JSON.stringify(list) === JSON.stringify(teamMessages)) return;
    teamMessages = list;
    if (state.page === 'home') render();
  }
  let launcherSettings = null;
  let libraryScanning = false;
  let selectedLibraryGameId = storage.getItem('optishade.library.selected');
  // The game whose own page is open in the Library, and its tab.
  let openGameId = null;
  let gameTab = 'overview';
  let libraryFilter = 'all';

  // One game at a time, everywhere: every page that shows one game shows this one.
  function setCurrentGame(gameId) {
    selectedLibraryGameId = gameId;
    storage.setItem('optishade.library.selected', gameId);
    effectsGameId = gameId;
    addonGameId = gameId;
    storage.setItem('optishade.effects.game', gameId);
    storage.setItem('optishade.addons.game', gameId);
    storage.setItem('optishade.keys.game', gameId);
    storage.setItem('optishade.gallery.game', gameId);
    if (keysState.gameId !== gameId) keysState = { gameId, saved: null, draft: null, error: null, loading: false, capturing: null };
    if (galleryState.gameId !== gameId) galleryState = { ...galleryState, gameId, list: null };
  }

  function openGame(gameId, tab = 'overview') {
    if (!libraryGame(gameId)) return;
    if (byId('modal').open) closeModal();
    openGameId = gameId;
    gameTab = tab;
    setCurrentGame(gameId);
    if (state.page !== 'library') { state.page = 'library'; save(); }
    render();
    byId('mainContent').scrollTop = 0;
  }

  function gamePageBody(current) {
    if (gameTab === 'parts') return componentsState() || componentsView.gameParts(componentsData.data, current.id);
    if (gameTab === 'looks') {
      void loadIncludedLooks();
      if (current.installed.imageEffects === false) return `<div class="empty-state compact"><span>✧</span><h3>${th('Image Effects isn\'t in this game')}</h3><p>${th('Looks need it.')}</p><button class="button primary" data-action="addon-change" data-id="${escapeHtml(current.id)}" data-addon="imageEffects" data-include="1">${th('Add Image Effects')}</button></div>`;
      if (current.installed.sharedEffects) return `<div class="empty-state compact"><span>✧</span><h3>${th('Your own effects mod handles looks in this game')}</h3></div>`;
      const inventory = currentInventory();
      const view = { library: realLibrary, gameId: current.id, inventory: inventory.data, error: inventory.error, single: true };
      return `${effectsView.includedSection({ ...view, looks: includedLooks }).html}${effectsView.yourLooksSection(view)}`;
    }
    if (gameTab === 'keys') {
      if (keysState.gameId !== current.id) setCurrentGame(current.id);
      if (!keysState.saved && !keysState.loading && !keysState.error) void loadShortcuts(current.id);
      return keybindsView.page({ games: [current], state: keysState, single: true, neural: thisCard().dlss });
    }
    if (gameTab === 'snapshots') {
      if (!galleryState.games && !galleryState.loading && !galleryState.error) void loadGallery();
      else if (galleryState.games && galleryState.gameId !== current.id) void loadGalleryGame(current.id);
      return galleryView.page(galleryState, { only: current.id });
    }
    return '';
  }

  // Offline-only games with a swapped anti-cheat launcher: checked once each time the game's page opens.
  const offlineChecks = new Map();
  function offlineBanner(current) {
    if (!current.installed?.offlineOnly) return '';
    if (!offlineChecks.has(current.id)) {
      offlineChecks.set(current.id, null);
      void window.optishadeBridge.offlineCheck(current.id).then((result) => { offlineChecks.set(current.id, result?.ok ? result : null); if (openGameId === current.id) render(); });
    }
    const check = offlineChecks.get(current.id);
    if (!check || !['launcher-back', 'game-updated', 'files-back'].includes(check.state)) return '';
    const text = check.state === 'files-back'
      ? t('{files} is back in {game} (a game update or Steam\'s Verify files put it there), so its anti-cheat could run. Press Repair to make it offline only again. OptiShade stays off in the game until then.', { files: check.launcher, game: current.name })
      : check.state === 'launcher-back'
      ? t('{launcher} is back in {game} (a game update or Steam\'s Verify files put it there), so its anti-cheat would start. Press Repair to make it offline only again. OptiShade stays off in the game until then.', { launcher: check.launcher, game: current.name })
      : t('{game} has been updated since OptiShade set it up for offline play. Press Repair first. OptiShade stays off in the game until then.', { game: current.name });
    return `<div class="game-attention danger"><p>${escapeHtml(text)}</p><button class="button primary" data-action="install-repair" data-id="${escapeHtml(current.id)}">${th('Repair')}</button></div>`;
  }

  function libraryPage() {
    const current = openGameId ? libraryGame(openGameId) : null;
    if (current) return `${offlineBanner(current)}${window.OptiShadeGameView.page({ game: current, tab: current.installed ? gameTab : 'overview', body: current.installed ? gamePageBody(current) : '' })}`;
    return window.OptiShadeLibraryView.render({
      library: realLibrary,
      scanning: libraryScanning,
      search: gameSearch,
      store: gameGenre,
      filter: libraryFilter,
      pageIntro,
    });
  }

  // Is this page open, or that tab of the open game's page?
  function showing(page, tab) {
    return state.page === page || (state.page === 'library' && Boolean(openGameId) && gameTab === tab);
  }

  // Pictures for the cards: asked for once each, put in as they arrive.
  const artCache = new Map();
  function showArt() {
    for (const element of document.querySelectorAll('[data-art]')) {
      const id = element.dataset.art;
      const hero = element.dataset.artHero === '1';
      const key = `${id}|${hero ? 'hero' : 'banner'}`;
      const put = (result) => { if (!element.querySelector('img')) putInto(element, result); };
      if (artCache.has(key)) { const known = artCache.get(key); if (known) put(known); continue; }
      if (!window.optishadeBridge?.getArt) continue;
      artCache.set(key, null);
      void window.optishadeBridge.getArt(id, hero).then((result) => {
        if (!result?.ok) return;
        artCache.set(key, result);
        for (const same of document.querySelectorAll(`[data-art="${CSS.escape(id)}"]`)) if ((same.dataset.artHero === '1') === hero) { const image = same.querySelector('img'); if (!image) putInto(same, result); }
      }).catch(() => {});
    }
  }
  function putInto(element, result) {
    const source = result.picture || result.icon;
    if (!source) return;
    const image = document.createElement('img');
    image.alt = '';
    image.src = source;
    image.className = result.picture ? 'art-picture' : 'art-icon';
    element.prepend(image);
    element.classList.add(result.picture ? 'has-picture' : 'has-icon');
  }

  async function playGame(gameId, anyway = false, without = false, checked = false) {
    const result = await window.optishadeBridge.playGame(gameId, anyway, without, checked);
    const name = libraryGame(gameId)?.name || t('Your game');
    if (!result?.ok) { toast(t('Couldn\'t start the game'), result?.error || t('Something went wrong.')); return; }
    if (result.notice) {
      // Something went wrong last time: said once, with what to do, before the game starts.
      const fixes = new Set(result.notice.lines.map((line) => line.fix).filter(Boolean));
      const body = result.notice.lines.map((line) => `<p class="install-footnote">${escapeHtml(line.text)}</p>`).join('');
      const buttons = [
        `<button class="button secondary" data-action="close-modal">${th('Not now')}</button>`,
        fixes.has('nvidia') ? `<button class="button secondary" data-action="nvidia-for-game" data-id="${escapeHtml(gameId)}">${th('Driver settings')}</button>` : '',
        fixes.has('without') ? `<button class="button secondary" data-action="game-play-without" data-id="${escapeHtml(gameId)}">${th('Start once without OptiShade')}</button>` : '',
        ...result.notice.lines.filter((line) => line.fix === 'api').map((line) => `<button class="button primary" data-action="api-switch-update" data-id="${escapeHtml(gameId)}" data-api="${escapeHtml(line.api)}">${th('Set up for {api}', { api: line.api === 'dx12' ? 'DirectX 12' : line.api === 'dx11' ? 'DirectX 11' : 'Vulkan' })}</button>`),
        `<button class="button primary" data-action="game-play-checked" data-id="${escapeHtml(gameId)}">${th('Start {game}', { game: escapeHtml(name) })}</button>`,
      ].join('');
      showModal(t('Before {game} starts', { game: name }), t('Something went wrong last time.'), body, buttons);
      return;
    }
    if (result.already) {
      showModal(t('{game} looks open already', { game: name }), t('Windows still lists it as running.'), `<p class="install-footnote">${th('If you just closed it, Windows may still be shutting it down. You can try starting it again.')}</p>`, `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="game-play-anyway" data-id="${escapeHtml(gameId)}">${th('Start it anyway')}</button>`);
      return;
    }
    toast(without ? t('Starting without OptiShade') : t('Starting the game'), without ? t('{game} is starting without OptiShade, just this once. OptiShade is back next time you press Play or open the launcher.', { game: name }) : t('{game} is starting. Press Insert in game to open OptiShade.', { game: name }));
    const check = await window.optishadeBridge.checkPlay(gameId).catch(() => null);
    // Smooth Motion in a game OptiShade is in: the most common cause of a black screen with the sound playing.
    if (check?.ok && check.smoothMotion && !without && !byId('modal').open) {
      showModal(t('NVIDIA Smooth Motion is on in {game}', { game: name }), t('With OptiShade in the game, it can leave the screen black while the sound plays.'),
        `<p class="install-footnote">${th('If the game looks fine, you don\'t need to do anything. If the screen is black, close the game, turn Smooth Motion off for it in Driver settings (Windows will ask for permission), then start it again. OptiMFG or the game\'s own frame generation does the same job.')}</p>`,
        `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="nvidia-for-game" data-id="${escapeHtml(gameId)}">${th('Driver settings')}</button>`);
      return;
    }
    if (!check?.ok || check.started !== false || byId('modal').open) return;
    // Another game of the library started instead: OptiShade (and its menu) is in the one that was asked for.
    if (check.instead) {
      const other = check.instead;
      showModal(t('{other} started, not {game}', { other: other.name, game: name }), other.installed ? t('OptiShade is in both, so its menu is there too.') : t('OptiShade is in {game}, not in {other}: its menu doesn\'t open there.', { game: name, other: other.name }),
        `<p class="install-footnote">${other.installed ? th('Press Play on {other} next time, so OptiShade knows which game is running.', { other: escapeHtml(other.name) }) : th('To use OptiShade in {other}, install it there too from the Library. The two games have nearly the same name.', { other: escapeHtml(other.name) })}</p>`,
        other.installed ? closeButton() : `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="install-review" data-id="${escapeHtml(other.id)}">${th('Install OptiShade in {game}', { game: escapeHtml(other.name) })}</button>`);
      return;
    }
    // Closed straight away with OptiShade in it: once without tells OptiShade's part from the game's.
    const offerWithout = check.closed && !without && Boolean(libraryGame(gameId)?.installed);
    showModal(check.closed ? t('{game} closed straight away', { game: name }) : t('{game} didn\'t start', { game: name }), check.closed ? t('It opened, then closed within a few seconds.') : t('It still wasn\'t running after 3 minutes. Some games open their own launcher first. If yours is waiting there, or opens now, you\'re fine.'),
      offerWithout
        ? `<p class="install-footnote">${th('Start it once without OptiShade to see if OptiShade is the cause. Nothing is removed, and OptiShade is back next time you press Play or open the launcher. Either way, send your logs from Help so we can see what happened.')}</p>`
        : `<p class="install-footnote">${th('Try starting it once from its own shortcut or store. If it starts there but not here, send your logs from Help so we can see what happened.')}</p>`,
      offerWithout ? `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="game-play-without" data-id="${escapeHtml(gameId)}">${th('Start once without OptiShade')}</button>` : closeButton());
  }

  async function runLibraryAction(call, failureTitle) {
    if (!window.optishadeBridge?.scanLibrary) return;
    try {
      const result = await call();
      if (result?.library) realLibrary = result.library;
      if (result && !result.ok) toast(failureTitle, result.error || t('Something went wrong.'));
    } catch (error) {
      toast(failureTitle, error.message);
    }
    libraryScanning = false;
    if (['home', 'library'].includes(state.page)) render();
  }

  function scanLibrary() {
    if (libraryScanning) return;
    libraryScanning = true;
    if (['home', 'library'].includes(state.page)) render();
    // Asked for by the user: every game is looked at again, not only the ones whose files changed.
    void runLibraryAction(() => window.optishadeBridge.scanLibrary({ fresh: true }), t('Couldn\'t look for games'));
  }

  // ---- Game EXE chooser ---------------------------------------------------

  // Every EXE that could be the game, best first. One is marked recommended only
  // when it's clearly the game; the user always picks.
  async function openExeChooser(installKey) {
    const game = realLibrary?.games.find((item) => item.installKey === installKey);
    if (!game || !window.optishadeBridge?.getExeOptions) return;
    showModal(t('Choose the EXE for {game}', { game: game.name }), t('Looking through the game folder…'), '<div class="progress-track"><span class="progress-fill"></span></div>', '');
    const result = await window.optishadeBridge.getExeOptions(installKey);
    if (!result?.ok) {
      showModal(t('Couldn’t find the game’s EXE files'), result?.error || t('Something went wrong.'), '', closeButton());
      return;
    }
    const key = escapeHtml(installKey);
    const rows = result.options.map((option, index) => {
      const chips = [
        option.recommended ? `<span class="loader-chip success">${th('Recommended')}</span>` : '',
        option.current ? `<span class="loader-chip">${th('In use now')}</span>` : '',
      ].join('');
      return `<button class="choice-card exe-choice ${option.recommended ? 'is-recommended' : ''}" data-action="exe-pick" data-id="${key}" data-index="${index}">
          <strong>${escapeHtml(option.relative)} ${chips}</strong>
          <span>${escapeHtml(option.reasons.join(' · '))}</span>
        </button>`;
    }).join('');
    const body = result.options.length
      ? `<div class="choice-list exe-choice-list">${rows}</div><p class="install-footnote">${th('OptiShade only recommends one when it\'s clearly the game. Pick the one that starts the game itself, not a launcher.')}</p>`
      : `<div class="game-attention"><p>${th('There are no programs in the game folder. Browse for the game’s EXE instead.')}</p></div>`;
    showModal(t('Choose the EXE for {game}', { game: game.name }), t('Programs in {folder}', { folder: game.installDir }), body,
      `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button secondary" data-action="library-browse-exe" data-id="${key}">${th('Browse for another EXE…')}</button>`);
  }

  // ---- Install, check, repair, uninstall --------------------------------

  const installView = window.OptiShadeInstallView;
  let installBusy = false;

  function libraryGame(gameId) {
    return realLibrary?.games.find((item) => item.id === gameId) || null;
  }

  // The ticks in the open install review: OptiMFG, Image Effects and included looks.
  // Kept while the window is open, so a part that is off for a moment (and the ticks that need it) keeps its choice.
  let reviewChoices = { gameId: null, options: {}, customise: false };

  function installChoicesFromReview() {
    const options = reviewChoices.options;
    const take = (id, name) => { const box = byId(id); if (box && !box.disabled) options[name] = box.checked; };
    take('installOptimfg', 'optimfg');
    take('installNvidia', 'nvidia');
    take('installDlss5', 'dlss5');
    take('installUpscalers', 'upscalers');
    take('installXplane', 'xplane');
    take('installAtmosphere', 'atmosphere');
    take('installToneMapper', 'toneMapper');
    take('installDlssBack', 'dlssBack');
    take('installGlassFix', 'glassFix');
    take('installImageEffects', 'imageEffects');
    take('installOldLooks', 'oldLooks');
    const start = byId('installStartLook');
    if (start && start.dataset.touched === '1') options.startLook = start.value;
    const effectsOff = byId('installImageEffects') && !byId('installImageEffects').checked;
    // With Image Effects off the packs and looks aren't shown as chosen; what was chosen before stays chosen.
    const packBoxes = document.querySelectorAll('input[data-install-pack]');
    if (packBoxes.length && !effectsOff) options.effectPacks = [...packBoxes].filter((box) => box.checked).map((box) => box.dataset.installPack);
    const addons = document.querySelectorAll('input[data-install-addon]');
    if (addons.length && !effectsOff) options.ownAddons = [...addons].filter((box) => box.checked).map((box) => box.dataset.installAddon);
    const looks = document.querySelectorAll('input[data-install-look]');
    if (looks.length && !effectsOff) options.includedLooks = [...looks].filter((box) => box.checked).map((box) => box.dataset.installLook);
    return { ...options };
  }

  // Games the user agreed to play offline only (this session; the install keeps it after that).
  const offlineAgreed = new Set();

  // Each tick re-runs the review. While it runs, the shown review's Install button is
  // off (its fingerprint is about to be out of date), and only the newest answer is shown.
  let reviewSeq = 0;
  let reviewPending = false;
  function holdInstallButton(text) {
    const button = document.querySelector('[data-action="install-apply"]');
    if (!button) return;
    button.disabled = true;
    button.dataset.label = button.dataset.label || button.textContent;
    button.textContent = text;
  }

  // NVIDIA Smooth Motion on for a game OptiShade goes into with Fusion Engine: asked once per game and session, before
  // the review, whether to turn it off for that game only (they can't run together).
  const smoothMotionAsked = new Set();
  let smoothMotionResume = null;
  async function askSmoothMotion(game, options) {
    const card = thisCard();
    const nvidiaCard = card.known ? card.vendor === 'nvidia' : (realLibrary?.system?.gpus || []).some((gpu) => /nvidia/i.test(typeof gpu === 'string' ? gpu : gpu?.name || ''));
    if (!nvidiaCard || game.plan?.mode !== 'full' || game.installed?.sharedEffects || !window.optishadeBridge?.nvidiaRead) return false;
    const result = await window.optishadeBridge.nvidiaRead(game.id).catch(() => null);
    if (!result?.ok || !result.settings?.smoothMotionOn) return false;
    smoothMotionResume = { gameId: game.id, options };
    showModal(t('NVIDIA Smooth Motion is on for {game}', { game: game.name }), t('OptiShade needs it off in this game.'),
      `<p class="install-footnote">${th('Smooth Motion is NVIDIA\u2019s own frame generation. With it on, OptiShade\u2019s frame generation, neural rendering and in-game menu stay off, and some games show a black screen. Turn it off for {game} only? Your other games keep their setting, and removing OptiShade can turn it back on. Windows may ask for permission.', { game: escapeHtml(game.name) })}</p>`,
      `<button class="button secondary" data-action="smooth-motion-leave">${th('Leave it on')}</button><button class="button primary" data-action="smooth-motion-off">${th('Turn it off for this game')}</button>`);
    return true;
  }

  async function openInstallReview(gameId, options = {}) {
    const game = libraryGame(gameId);
    if (!game) return;
    if (!smoothMotionAsked.has(gameId) && !(byId('modal').open && reviewChoices.gameId === gameId)) {
      smoothMotionAsked.add(gameId);
      if (await askSmoothMotion(game, options)) return;
    }
    const seq = ++reviewSeq;
    reviewPending = true;
    const open = byId('modal').open && reviewChoices.gameId === gameId;
    if (!open) reviewChoices = { gameId, options: {}, customise: false };
    reviewChoices.options = { ...reviewChoices.options, ...options };
    options = { ...reviewChoices.options };
    holdInstallButton(t('Updating the review…'));
    if (offlineAgreed.has(gameId)) options = { ...options, offlineOnly: true };
    const result = await window.optishadeBridge.reviewInstall(gameId, options);
    if (seq !== reviewSeq) return; // a newer tick's review is on its way
    reviewPending = false;
    if (!result?.ok) {
      showModal(t('Can\'t install yet'), result?.error || t('Couldn\'t get the install ready.'), '', closeButton());
      return;
    }
    if (result.review.needsAntiCheatAgreement) {
      const view = installView.antiCheat(result.review);
      showModal(t('{game} has anti-cheat', { game: game.name }), t('Read this before you install.'), view.body, view.actions);
      return;
    }
    if (result.review.needsSetAside) {
      const view = installView.setAside(result.review);
      // Another upscaler mod, or another mod loaded through a loader's file: the planner says which.
      const upscaler = result.review.upscalerMod === true;
      showModal(upscaler ? t('Another upscaler mod is in {game}', { game: game.name }) : t('Another mod is in {game}', { game: game.name }), upscaler ? t('Two upscaler mods in one game will crash it.') : t('Two mods loading the same way can crash the game or leave it black.'), view.body, view.actions, { guard: true });
      return;
    }
    if (result.review.needsChoice) {
      if (result.review.choice === 'remove-first') {
        const removal = installView.removeFirst(result.review);
        showModal(t('Remove your effects mod from {game}', { game: game.name }), t('Then rescan to install OptiShade.'), removal.body, removal.actions);
      } else {
        const pick = installView.choice(result.review);
        showModal(t('{game} already has an effects mod', { game: game.name }), t('Choose how OptiShade works with it.'), pick.body, pick.actions, { guard: true });
      }
      return;
    }
    // "Start with neural rendering on" changes what the review says about neural rendering.
    await loadLauncherSettings();
    const view = installView.review({ ...result.review, neuralAtStart: launcherSettings?.neuralAtStart === true }, { customise: reviewChoices.customise });
    showModal(result.review.installed ? t('Update OptiShade in {game}', { game: game.name }) : t('Install OptiShade in {game}', { game: game.name }), result.review.installed ? t('Here\'s what the game will have after the update.') : t('Here\'s what goes in. Change anything under Customise.'), view.body, view.actions, { guard: true, keep: `install:${gameId}` });
  }

  // ---- Replacing an older OptiShade ---------------------------------------

  async function openOlderReview(gameId) {
    const game = libraryGame(gameId);
    if (!game) return;
    showModal(t('Replace the older OptiShade in {game}', { game: game.name }), t('Checking what it left in the game folder…'), '<div class="progress-track"><span class="progress-fill"></span></div>', '');
    const result = await window.optishadeBridge.reviewOlder(gameId);
    if (!byId('modal').open) return;
    if (!result?.ok) { showModal(t('Can\'t replace it yet'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
    const view = installView.older(result.review);
    showModal(t('Replace the older OptiShade in {game}', { game: game.name }), t('Nothing changes until you press Replace.'), view.body, view.actions, { guard: true });
  }

  function replaceOlder(gameId) {
    void runInstallTask(() => window.optishadeBridge.replaceOlder(gameId), t('Replacing the older OptiShade…'), t('Replacing the older OptiShade failed'), t('Older OptiShade replaced'),
      ({ result }) => `${[result.looks && tn('{count} look kept', '{count} looks kept', result.looks), result.restored && tn('{count} original file put back', '{count} original files put back', result.restored)].filter(Boolean).join(', ') || t('The game is back to how it was')}. ${t('Now install OptiShade 1.0.')}`,
      () => { if (libraryGame(gameId)) void openInstallReview(gameId); });
  }

  const closeButton = () => `<button class="button primary" data-action="close-modal">${th('Close')}</button>`;
  // A game under Program Files: OptiShade can start again with Windows' administrator prompt.
  const adminButtons = () => `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="restart-admin">${th('Restart as administrator')}</button>`;

  // Install steps as a checklist, like the splash screen: each one ticks to done.
  const STEP_LABELS = {
    'dlssg-compat': N_('OptiMFG for RTX 20 and 30'),
    'dlssg-compat-install': N_('Installing OptiMFG for RTX 20 and 30'),
    upscalers: N_('XeSS and FSR files'),
    'upscalers-install': N_('Installing XeSS and FSR files'),
    neural: N_('Neural rendering model'),
    'neural-install': N_('Installing the neural rendering model'),
    'nvidia-dlss': N_('NVIDIA\'s DLSS files'),
    'dlss-version': N_('Downloading DLSS from NVIDIA'),
    'nvidia-streamline': 'NVIDIA Streamline',
    'nvidia-install': N_('Installing neural rendering files'),
    packs: N_('Effect packs'),
    'mfg-download': 'OptiMFG',
    'glassfix-download': 'GlassFix',
    download: 'AtmosphereMod',
    install: N_('Installing AtmosphereMod'),
    shaders: N_('Building shaders'),
    efb: N_('Setting up the EFB app'),
    files: N_('Putting the files in the game'),
    game: N_('Game'),
    'mfg-install': N_('Installing OptiMFG'),
    'glassfix-install': N_('Installing GlassFix'),
    'tonemapper-download': N_('Downloading FS24 Native Tonemapper'),
    'tonemapper-install': N_('Installing FS24 Native Tonemapper'),
    'tonemapper-prepare': N_('Preparing its shaders'),
  };
  const STEP_ORDER = ['game', 'dlssg-compat', 'upscalers', 'dlss-version', 'neural', 'nvidia-dlss', 'nvidia-streamline', 'packs', 'mfg-download', 'glassfix-download', 'download', 'install', 'shaders', 'efb', 'files', 'dlssg-compat-install', 'upscalers-install', 'neural-install', 'nvidia-install', 'mfg-install', 'glassfix-install', 'tonemapper-download', 'tonemapper-install', 'tonemapper-prepare'];
  let installSteps = {};

  function renderInstallSteps() {
    const list = byId('installSteps');
    if (!list) return;
    list.innerHTML = STEP_ORDER.filter((id) => installSteps[id]).map((id) => {
      const step = installSteps[id];
      const state = step.state === 'done' ? 'done' : step.state === 'skipped' ? 'skipped' : 'working';
      const tail = state === 'done' ? t('done') : state === 'skipped' ? t('skipped') : '';
      return `<li class="${state}"><i></i><span><strong>${escapeHtml(STEP_LABELS[id] ? t(STEP_LABELS[id]) : id)}</strong><small>${escapeHtml(step.detail || '')}</small></span><b>${escapeHtml(tail)}</b></li>`;
    }).join('');
  }

  window.optishadeBridge?.onInstallProgress?.((step) => {
    installSteps[step.id] = step;
    renderInstallSteps();
  });

  // busyTitle while it runs, failedTitle if it doesn't work (each a whole sentence, so each can be translated).
  async function runInstallTask(task, busyTitle, failedTitle, doneTitle, doneText, after = null) {
    if (installBusy) return;
    installBusy = true;
    installSteps = {};
    showModal(busyTitle, t('Working on it. Keep the game closed.'), '<ul id="installSteps" class="install-steps"></ul><div class="progress-track"><span class="progress-fill"></span></div>', '', { busy: true });
    try {
      const result = await task();
      if (!result?.ok) {
        showModal(failedTitle, result?.error || t('Something went wrong.'), '', result?.needsAdmin ? adminButtons() : closeButton());
        return;
      }
      if (result.reviewAgain) { installBusy = false; return; }
      if (result.library) realLibrary = result.library;
      forgetEffectsInventory();
      forgetComponents();
      void findUpdates();
      galleryState = { ...galleryState, games: null, list: null, error: null };
      packsState = { list: null, busy: null, loading: false };
      closeModal();
      toast(doneTitle, doneText(result));
      render();
      // Parts that couldn't go in this time are named, not hidden in a toast.
      const warnings = result.result?.warnings || [];
      if (result.result?.first && after) { /* the ready window shows them */ }
      else if (warnings.length) showModal(t('{title}, except for:', { title: doneTitle }), t('Everything else is in and ready.'), `<div class="game-attention">${warnings.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>`, closeButton());
      installBusy = false;
      after?.(result);
    } catch (error) {
      showModal(t('Something went wrong'), error.message, '', closeButton());
    } finally {
      installBusy = false;
    }
  }

  function applyInstall(gameId, fingerprint, effectsChoice) {
    if (reviewPending) return;
    const options = { ...installChoicesFromReview(), effectsChoice: effectsChoice || undefined, offlineOnly: offlineAgreed.has(gameId) };
    const game = libraryGame(gameId);
    void runInstallTask(async () => {
      const result = await window.optishadeBridge.applyInstall(gameId, fingerprint, options);
      // Something in the game folder changed after the review: show the new one to confirm.
      if (result?.ok && result.changed) {
        setTimeout(() => { void openInstallReview(gameId, { ...options, effectsChoice: effectsChoice || undefined }).then(() => toast(t('Review updated'), result.reason || t('Something changed in the game folder. Check it over and install again.'))); }, 0);
        return { ok: true, reviewAgain: true };
      }
      return result;
    }, t('Installing OptiShade…'), t('Installing OptiShade failed'), t('OptiShade installed'),
      () => t('{game} is ready. Start the game and press Insert to open OptiShade.', { game: game?.name || t('Game') }),
      (result) => {
        if (!result.result?.first) return;
        setCurrentGame(gameId);
        const view = installView.ready({ ...result.result, gameId, neuralAtStart: launcherSettings?.neuralAtStart === true });
        showModal(t('{game} is ready', { game: game?.name || t('Your game') }), t('Start it and press Insert.'), view.body, view.actions);
      });
  }

  async function verifyInstall(gameId) {
    const result = await window.optishadeBridge.verifyInstall(gameId);
    if (!result?.ok) {
      toast(t('Couldn\'t check the files'), result?.error || t('Something went wrong.'));
      return;
    }
    const view = installView.verify(result.verify, gameId);
    showModal(t('OptiShade files in {game}', { game: libraryGame(gameId)?.name || t('this game') }), t('Each file checked against what OptiShade installed.'), view.body, view.actions);
  }

  function repairInstall(gameId) {
    const game = libraryGame(gameId);
    // The offline-only check is read again once Repair is done.
    void runInstallTask(() => window.optishadeBridge.repairInstall(gameId, Boolean(game?.installed?.optimfg)).finally(() => offlineChecks.delete(gameId)), t('Repairing OptiShade…'), t('Repairing OptiShade failed'), t('Repair complete'),
      () => t('Any missing or changed OptiShade files are back.'));
  }

  function openUninstall(gameId) {
    const game = libraryGame(gameId);
    if (!game) return;
    const changed = nvidiaState.list?.games.find((item) => item.id === gameId)?.changed ?? null;
    if (changed === null && window.optishadeBridge?.nvidiaList) { void loadNvidia().then(() => { if (nvidiaState.list) openUninstall(gameId); else showUninstall(game, false); }); return; }
    // OptiShade turned Smooth Motion off here: the put-back option says it goes back on.
    if (changed && window.optishadeBridge?.nvidiaRead) {
      void window.optishadeBridge.nvidiaRead(gameId).then((result) => showUninstall(game, true, Boolean(result?.ok && result.settings?.smoothMotionOffByOptiShade))).catch(() => showUninstall(game, true));
      return;
    }
    showUninstall(game, Boolean(changed));
  }

  function showUninstall(game, nvidia, smoothMotion = false) {
    const gameId = game.id;
    const view = installView.uninstall(game.name, gameId, { nvidia, smoothMotion });
    showModal(t('Remove OptiShade from {game}', { game: game.name }), t('Only OptiShade\'s own files are removed.'), view.body, view.actions);
  }

  function uninstallGame(gameId) {
    const keepSettings = Boolean(byId('uninstallKeepSettings')?.checked);
    const nvidiaBack = Boolean(byId('uninstallNvidia')?.checked);
    nvidiaState = { ...nvidiaState, list: null, settings: null };
    void runInstallTask(() => window.optishadeBridge.uninstallGame(gameId, keepSettings, nvidiaBack), t('Removing OptiShade…'), t('Removing OptiShade failed'), t('OptiShade removed'),
      (result) => [...(result.result.problems || []), result.result.kept.length ? tn('{count} of your changed files were left in place.', '{count} of your changed files were left in place.', result.result.kept.length) : result.result.problems?.length ? '' : t('The game folder is back to how it was.'), result.result.restored?.length ? t('Put back: {files}.', { files: result.result.restored.join(', ') }) : '', result.result.notPutBack?.length ? t('Not put back, because they belong to an older OptiShade: {files}.', { files: result.result.notPutBack.join(', ') }) : '', result.result.driver ? t('NVIDIA settings weren\'t put back: {reason}', { reason: result.result.driver }) : ''].filter(Boolean).join(' '));
  }

  // ---- Looks included with OptiShade ------------------------------------

  const effectsView = window.OptiShadeEffectsView;
  let includedLooks = null;
  let effectsGameId = storage.getItem('optishade.effects.game');

  async function loadIncludedLooks() {
    if (includedLooks || !window.optishadeBridge?.listIncludedLooks) return;
    const result = await window.optishadeBridge.listIncludedLooks();
    includedLooks = result?.ok ? result.looks : [];
    if (showing('image-effects', 'looks')) render();
  }

  function includedLooksAfter(game, lookId, include) {
    const looks = new Set(game.installed?.looks || []);
    if (include) looks.add(lookId); else looks.delete(lookId);
    return [...looks].sort();
  }

  async function reviewLookChange(gameId, lookId, include) {
    const game = libraryGame(gameId);
    const look = includedLooks?.find((item) => item.id === lookId);
    if (!game?.installed || !look) return;
    const result = await window.optishadeBridge.reviewInstall(gameId, { includedLooks: includedLooksAfter(game, lookId, include) });
    if (!result?.ok || result.review.needsChoice || result.review.needsSetAside) {
      showModal(t('Can\'t change looks yet'), result?.error || result?.review?.headline || t('Couldn\'t get the change ready.'), '', closeButton());
      return;
    }
    const view = effectsView.lookChange({ look, game, include, review: result.review });
    showModal(include ? t('Add {look} to {game}', { look: look.displayName, game: game.name }) : t('Remove {look} from {game}', { look: look.displayName, game: game.name }), t('Check what changes in the game folder.'), view.body, view.actions);
  }

  function applyLookChange(button) {
    const gameId = button.dataset.gameId;
    const game = libraryGame(gameId);
    const look = includedLooks?.find((item) => item.id === button.dataset.id);
    if (!game?.installed || !look) return;
    const include = button.dataset.include === '1';
    void runInstallTask(() => window.optishadeBridge.applyInstall(gameId, button.dataset.fingerprint, { includedLooks: includedLooksAfter(game, look.id, include) }),
      include ? t('Adding look…') : t('Removing look…'), include ? t('Adding look failed') : t('Removing look failed'), include ? t('Look added') : t('Look removed'),
      () => (include ? t('{look} is in {game}\'s looks again.', { look: look.displayName, game: game.name }) : t('{look} was removed from {game}.', { look: look.displayName, game: game.name })));
  }

  // FX tab: what's really in the selected game's OptiShade folder.
  let effectsInventory = { gameId: null, data: null, error: null, loading: false };

  function forgetEffectsInventory() {
    effectsInventory = { gameId: null, data: null, error: null, loading: false };
  }

  async function loadEffectsInventory(gameId) {
    effectsInventory = { gameId, data: null, error: null, loading: true };
    const result = await window.optishadeBridge.getEffectsInventory(gameId).catch((error) => ({ ok: false, error: error.message }));
    if (effectsInventory.gameId !== gameId) return;
    effectsInventory = { gameId, data: result?.ok ? result.inventory : null, error: result?.ok ? null : (result?.error || t('Something went wrong.')), loading: false };
    if (showing('image-effects', 'looks')) render();
  }

  // Inventory for the game shown on the Image Effects page, loading it when needed.
  function currentInventory() {
    const games = effectsView.effectsGames(realLibrary);
    const gameId = (games.find((item) => item.id === effectsGameId) || games[0])?.id || null;
    if (!gameId) return { gameId: null, data: null, error: null };
    if (effectsInventory.gameId !== gameId && window.optishadeBridge?.getEffectsInventory) void loadEffectsInventory(gameId);
    if (effectsInventory.gameId !== gameId || effectsInventory.loading) return { gameId, data: null, error: null };
    return effectsInventory;
  }

  // Effects a game's looks need and don't have: where each is, then fetched on one press.
  async function openEffectFinder(gameId) {
    const name = libraryGame(gameId)?.name || t('this game');
    showModal(t('Missing effects'), name, `<p class="install-footnote">${th('Looking…')}</p>`, '');
    const result = await window.optishadeBridge.findEffects(gameId).catch((error) => ({ ok: false, error: error.message }));
    if (!result?.ok) { showModal(t('Couldn\'t look for them'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
    if (!result.effects.length) { forgetEffectsInventory(); showModal(t('Nothing is missing'), t('{game}\'s looks have every effect they need.', { game: name }), '', closeButton()); render(); return; }
    const row = (item) => `<li class="fx-list-row ${item.from ? '' : 'is-missing'}"><div><strong>${escapeHtml(item.file)}</strong><small>${escapeHtml(item.from ? item.from : t('This isn\'t in any free collection OptiShade knows. Ask the look\'s author for it, then use Add effect files.'))}</small></div></li>`;
    const there = result.effects.filter((item) => item.from).length;
    showModal(there ? t('{found} of {count} found', { found: there, count: result.effects.length }) : t('None found'), name,
      `<ul class="fx-rows">${result.effects.map(row).join('')}</ul>${there ? `<p class="install-footnote">${th('Only these files are downloaded, straight from their authors on GitHub, and each one is checked. They go in your effects library, so every game can use them. Your game folders aren\'t changed.')}</p>` : ''}`,
      `<button class="button secondary" data-action="close-modal">${there ? th('Cancel') : th('Close')}</button>${there ? `<button class="button primary" data-action="effects-fetch" data-id="${escapeHtml(gameId)}">${there === result.effects.length ? th('Download') : th('Download {count}', { count: there })}</button>` : ''}`);
  }

  async function fetchMissingEffects(gameId) {
    showModal(t('Downloading effects'), libraryGame(gameId)?.name || '', `<p class="install-footnote" id="effectFetching">${th('Starting…')}</p><div class="progress-track"><span class="progress-fill"></span></div>`, '', { busy: true });
    const result = await window.optishadeBridge.fetchEffects(gameId).catch((error) => ({ ok: false, error: error.message }));
    forgetEffectsInventory();
    packsState = { list: null, busy: null, loading: false };
    if (!result?.ok) { showModal(t('Couldn\'t download the effects'), result?.error || t('Something went wrong.'), '', closeButton()); render(); return; }
    const rows = [
      ...result.added.map((item) => `<li class="fx-list-row"><div><strong>${escapeHtml(item.file)}</strong><small>${escapeHtml(item.needs.length ? t('Added, but it also needs {files}, which wasn\'t found', { files: item.needs.join(', ') }) : t('Added to your effects library'))}</small></div></li>`),
      ...result.failed.map((item) => `<li class="fx-list-row is-missing"><div><strong>${escapeHtml(item.file)}</strong><small>${escapeHtml(item.reason)}</small></div></li>`),
    ].join('');
    const again = result.failed.some((item) => !item.notInCollections);
    showModal(result.added.length ? tn('{count} effect added', '{count} effects added', result.added.length) : t('No effects were added'), result.added.length ? t('If the game is open, restart it or press Reload effects in the OptiShade menu.') : '',
      `<ul class="fx-rows">${rows}</ul>`, `${again ? `<button class="button secondary" data-action="effects-fetch" data-id="${escapeHtml(gameId)}">${th('Try again')}</button>` : ''}${closeButton()}`);
    render();
  }

  window.optishadeBridge?.onEffectFetching?.((file) => { const line = byId('effectFetching'); if (line) line.textContent = file; });

  async function openEffectsFolder(gameId, folder) {
    const result = await window.optishadeBridge.openEffectsFolder(gameId, folder);
    if (!result?.ok) toast(t('Couldn\'t open the folder'), result?.error || t('Something went wrong.'));
  }

  async function openLookLink(lookId, linkId) {
    const result = await window.optishadeBridge.openLookLink(lookId, linkId);
    if (!result?.ok) toast(t('Couldn\'t open the link'), result?.error || t('Something went wrong.'));
  }

  function selectLibraryGame(gameId) {
    selectedLibraryGameId = gameId;
    storage.setItem('optishade.library.selected', gameId);
    const selected = realLibrary?.games.find((item) => item.id === gameId);
    if (selected) toast(t('Game selected'), selected.name);
    render();
  }

  function gamePreflightCard() {
    if (game().id !== 'msfs24') return '';
    const snapshot = systemSnapshot?.gamePreflight || { selectionStatus: 'not-selected', selectedPath: null, report: null };
    const report = snapshot.report;
    const buildEvidence = snapshot.buildEvidence;
    const storefrontLabels = { steam: 'Steam', 'microsoft-store': 'Microsoft Store', 'xbox-app': 'Xbox app', other: 'Other / unsure' };
    const buildSourceLabels = { 'in-game-about': 'Simulator About screen', 'store-library': 'Store library details', 'user-note': 'Other / not checked' };
    const packageRows = (report?.packageEntries || []).map((entry) => `<li><code>${escapeHtml(entry.name)}</code><span>${entry.protected ? 'Protected content' : escapeHtml(entry.type)}</span></li>`).join('');
    const blockers = (report?.installBlockers || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
    const selectionText = snapshot.selectedPath
      ? `<div class="preflight-selected"><small>${report ? 'Selected package root' : 'Selected package root · not yet inspected'}</small><code>${escapeHtml(snapshot.selectedPath)}</code></div>`
      : '<div class="preflight-empty">No Community2024 package folder selected. Choosing it only records the path; it does not inspect its contents.</div>';
    const actions = snapshot.selectedPath
      ? `<button class="button primary" data-action="review-game-folder">${report ? 'Review package root again' : 'Review read-only inspection'}</button><button class="button secondary" data-action="clear-game-folder">Clear selection</button><button class="text-action" data-action="select-game-folder">Choose another package root</button>`
      : '<button class="button primary" data-action="select-game-folder">Select exact Community2024 folder</button>';
    const buildDetails = snapshot.selectedPath
      ? buildEvidence
        ? `<div class="preflight-build-evidence"><div><small>USER-PROVIDED BUILD · NOT VERIFIED</small><strong>${escapeHtml(buildEvidence.version)} · ${escapeHtml(storefrontLabels[buildEvidence.storefront] || 'Unknown storefront')}</strong><span>Source: ${escapeHtml(buildSourceLabels[buildEvidence.source] || 'Unspecified')}</span></div><button class="button secondary" data-action="record-game-build">Edit details</button></div>`
        : `<div class="preflight-build-evidence"><div><small>BUILD DETAILS</small><strong>Not recorded</strong><span>Manually enter the version shown in the simulator or store.</span></div><button class="button secondary" data-action="record-game-build">Add details</button></div>`
      : `<div class="preflight-build-evidence"><div><small>BUILD DETAILS</small><strong>Select the package root first</strong><span>The selection records a path only; it does not read files.</span></div><button class="button secondary" disabled>Select folder first</button></div>`;
    const findings = report
      ? `<div class="preflight-findings"><div class="preflight-summary">${badge('Read-only inspection complete', 'success')}<span>${report.entriesInspected} direct entries${report.entryLimitReached ? ' · entry cap reached' : ''}</span></div><div class="preflight-evidence-grid"><div><strong>Existing package entries</strong><ul>${packageRows || '<li><span>No existing package entries found.</span></li>'}</ul></div><div><strong>Inspection scope</strong><ul><li><code>Community2024</code><span>Direct child names and types only</span></li><li><span>Package contents and subfolders are not read.</span></li></ul></div></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Install remains blocked</strong><p>Folder names do not confirm the game build or graphics route. No approved Core package is available for this game install yet.</p><ul>${blockers}</ul></div></div></div>`
      : '';
    return `<section class="game-preflight-card"><div class="game-preflight-head"><div><p class="os-kicker">Read-only package check</p><h3>Flight Simulator 2024 add-on folder</h3><p>Select the exact Community2024 package root, review its path, then request a shallow read-only check.</p></div>${badge(report ? 'Inspected · read only' : snapshot.selectedPath ? 'Selected · not inspected' : 'Not selected', report ? 'success' : 'neutral')}</div>${selectionText}${buildDetails}<div class="preflight-actions">${actions}</div>${findings}</section>`;
  }

  // ---- Components and Add-ons (real data) ----------------------

  const componentsView = window.OptiShadeComponentsView;
  let componentsData = { data: null, error: null, loading: false };
  let addonGameId = storage.getItem('optishade.addons.game');
  let componentBusy = null;
  // The game chosen at the top of the Components page, and what's ticked there.
  let componentGameId = storage.getItem('optishade.components.game');
  const componentPicks = new Set();

  function forgetComponents() {
    componentPicks.clear();
    cardState = { ...cardState, list: null, draft: {}, error: null };
    componentsData = { data: null, error: null, loading: false };
  }

  async function loadComponents() {
    if (componentsData.loading || !window.optishadeBridge?.listComponents) return;
    componentsData = { data: null, error: null, loading: true };
    const result = await window.optishadeBridge.listComponents();
    componentsData = { data: result?.ok ? result : null, error: result?.ok ? null : (result?.error || t('Couldn\'t read your components.')), loading: false };
    if (['components', 'addons', 'image-effects', 'updates'].includes(state.page) || showing('', 'parts')) render();
  }

  // What is on this PC now, read again each time the Components page is opened; the page stays up meanwhile.
  async function refreshComponents() {
    if (!componentsData.data || componentBusy) return;
    const before = componentsData;
    const fresh = await window.optishadeBridge.listComponents().catch(() => null);
    if (!fresh?.ok || componentsData !== before || componentBusy) return;
    const changed = JSON.stringify(fresh) !== JSON.stringify(before.data);
    componentsData = { data: fresh, error: null, loading: false };
    if (changed && state.page === 'components') render();
  }

  function componentsState() {
    if (componentsData.data) return null;
    if (componentsData.error) return `<div class="game-attention danger"><p>${escapeHtml(componentsData.error)}</p></div>`;
    if (!componentsData.loading) void loadComponents();
    return `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Loading components…')}</h3></div>`;
  }

  // ---- Gallery -------------------------------------------------------------

  const galleryView = window.OptiShadeGalleryView;
  let galleryState = { games: null, gameId: storage.getItem('optishade.gallery.game'), list: null, error: null, loading: false };

  async function loadGallery() {
    galleryState.loading = true;
    const result = await window.optishadeBridge.galleryGames();
    galleryState.loading = false;
    if (!result?.ok) { galleryState.error = result?.error || t('Couldn\'t load your snapshots.'); render(); return; }
    galleryState.games = result.games;
    if (!result.games.some((game) => game.id === galleryState.gameId)) galleryState.gameId = result.games[0]?.id || null;
    if (galleryState.gameId) await loadGalleryGame(galleryState.gameId);
    else if (showing('gallery', 'snapshots')) render();
  }

  async function loadGalleryGame(gameId) {
    galleryState.gameId = gameId;
    galleryState.list = null;
    storage.setItem('optishade.gallery.game', gameId);
    if (showing('gallery', 'snapshots')) render();
    const result = await window.optishadeBridge.galleryList(gameId);
    galleryState.list = result?.ok ? result : { name: '', total: 0, pictures: [] };
    if (showing('gallery', 'snapshots')) render();
  }

  function galleryPage() {
    if (!galleryState.games && !galleryState.loading && !galleryState.error) void loadGallery();
    return `${pageIntro(t('Taken in game'), t('Snapshots'), t('Pictures you took in game with OptiShade, sorted by game.'), `<button class="button secondary" data-action="gallery-refresh">${th('Refresh')}</button>`)}${galleryView.page(galleryState)}`;
  }

  // ---- Updates ------------------------------------------------------

  let updatesState = { status: null, busy: false, loading: false };
  // What is ready, without going online.
  async function findUpdates(call = () => window.optishadeBridge.updatesFound?.()) {
    const result = await Promise.resolve(call()).catch(() => null);
    if (!result?.ok) return;
    const before = JSON.stringify(updatesFound);
    updatesFound = { app: result.app, games: result.games, count: result.count };
    if (JSON.stringify(updatesFound) !== before || state.page === 'updates') render();
  }
  // Update all. OptiShade and components: OptiShade closes, updates and opens again, then updates the components by
  // itself. OptiShade only: it closes, updates and opens again. Components only: they update here, OptiShade stays open.
  async function updateEverything() {
    const appState = updatesState.status?.app;
    const appReady = Boolean(appState && !appState.blocked && (appState.staged || (appState.lastCheck?.newer && appState.lastCheck.latest)));
    const newer = (componentsData.data?.store || []).filter((item) => item.state === 'update');
    if (!appReady) {
      for (const item of newer) if (!await changeComponent(item.id, false)) return;
      toast(t('Components updated'), '');
      render();
      return;
    }
    updatesState.busy = true; render();
    let staged = appState.staged;
    if (!staged) {
      const result = await window.optishadeBridge.downloadAppUpdate();
      if (!result?.ok) { updatesState.busy = false; toast(t('Couldn\'t download the update'), result?.error || ''); void loadUpdates(); return; }
      staged = result.staged;
    }
    if (newer.length) await window.optishadeBridge.writeSettings({ componentsAfterUpdate: true });
    const applied = await window.optishadeBridge.applyAppUpdate();
    updatesState.busy = false;
    if (!applied?.ok) {
      if (newer.length) await window.optishadeBridge.writeSettings({ componentsAfterUpdate: false });
      toast(t('Couldn\'t start the update'), applied?.error || '');
      render();
      return;
    }
    showModal(t('Updating OptiShade…'), newer.length ? t('OptiShade will close now and open again when the update is done. Then it updates your components by itself.') : t('OptiShade will close now and open again when the update is done.'), '', '');
  }

  // Opened again after Update all updated OptiShade: the components it had waiting are updated now, here.
  async function finishUpdateAll() {
    const settings = await window.optishadeBridge?.readSettings?.().catch(() => null);
    if (!settings?.ok || !settings.settings.componentsAfterUpdate) return;
    await window.optishadeBridge.writeSettings({ componentsAfterUpdate: false });
    await loadComponents();
    const newer = (componentsData.data?.store || []).filter((item) => item.state === 'update');
    if (!newer.length) return;
    toast(t('Finishing the update'), t('Updating your components now.'));
    for (const item of newer) if (!await changeComponent(item.id, false)) return;
    toast(t('Components updated'), '');
    render();
  }

  async function reviewAllUpdates(gameIds) {
    showModal(t('Update your games'), t('Checking what will change…'), '<div class="progress-track"><span class="progress-fill"></span></div>', '', { busy: true });
    const result = await window.optishadeBridge.reviewUpdates(gameIds);
    if (!result?.ok) { showModal(t('Can\'t update yet'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
    const view = window.OptiShadeUpdatesView.reviewAll(result.games);
    const any = result.games.some((game) => !game.problem && game.changes.length);
    showModal(t('Update your games'), any ? t('A new OptiShade doesn\'t change your games by itself. Each one gets its new files here. Nothing changes until you press Update.') : t('These games have nothing to update.'), view.body, view.actions, { guard: any });
    void findUpdates();
  }
  // After one for several games: what happened in each.
  function showResults(title, result, note = '') {
    if (result.library) realLibrary = result.library;
    forgetEffectsInventory();
    forgetComponents();
    void findUpdates();
    const failed = result.results.filter((item) => !item.ok).length;
    showModal(failed ? t('{title}, except for {count}', { title, count: failed }) : title, note || t('Here\'s how each game went.'), window.OptiShadeUpdatesView.results(result.results), result.results.some((item) => item.needsAdmin) ? adminButtons() : closeButton());
    render();
  }

  async function loadUpdates() {
    updatesState.loading = true;
    const result = await window.optishadeBridge.updatesStatus();
    updatesState = { ...updatesState, status: result?.ok ? result : { app: { version: environment.appVersion, configured: false, blocked: result?.error || t('Couldn\u2019t check for updates.') }, addons: null }, loading: false };
    if (state.page === 'updates') render();
  }

  async function loadLauncherSettings() {
    if (launcherSettings || !window.optishadeBridge?.readSettings) return;
    launcherSettings = {};
    const result = await window.optishadeBridge.readSettings().catch(() => null);
    launcherSettings = result?.ok ? result.settings : { checkUpdates: true };
    if (state.page === 'settings') render();
  }

  function updatesPage() {
    if (!updatesState.status && !updatesState.loading) void loadUpdates();
    if (!componentsData.data && !componentsData.loading) void loadComponents();
    const intro = pageIntro(t('New versions'), t('Updates'), t('Keep OptiShade, your components and your add-ons up to date. Nothing changes until you say so.'), '');
    return `${intro}${window.OptiShadeUpdatesView.page({ status: updatesState.status, busy: updatesState.busy, components: componentsData.data, found: updatesFound })}`;
  }

  // ---- NVIDIA settings -------------------------------------------------------

  const nvidiaView = window.OptiShadeNvidiaView;
  let nvidiaState = { list: null, gameId: null, settings: null, draft: null, error: null, loading: false, busy: false };

  async function loadNvidia() {
    nvidiaState = { ...nvidiaState, loading: true, error: null };
    const result = await window.optishadeBridge.nvidiaList().catch((error) => ({ ok: false, error: error.message }));
    nvidiaState = { ...nvidiaState, loading: false, list: result?.ok ? result : null, error: result?.ok ? null : result?.error || t('Couldn\u2019t read your graphics card.') };
    const games = nvidiaState.list?.games || [];
    if (!games.some((game) => game.id === nvidiaState.gameId)) nvidiaState.gameId = (games.find((game) => game.id === selectedLibraryGameId) || games.find((game) => game.installed) || games[0])?.id || null;
    if (state.page === 'nvidia') { render(); if (nvidiaState.gameId && hasNvidiaCard()) void loadNvidiaGame(nvidiaState.gameId); }
  }

  async function loadNvidiaGame(gameId) {
    nvidiaState = { ...nvidiaState, gameId, settings: null, draft: null, error: null };
    if (state.page === 'nvidia') render();
    void loadNvidiaDlss(gameId);
    const result = await window.optishadeBridge.nvidiaRead(gameId).catch((error) => ({ ok: false, error: error.message }));
    if (nvidiaState.gameId !== gameId) return;
    nvidiaState = { ...nvidiaState, settings: result?.ok ? result.settings : null, draft: result?.ok ? { ...result.settings.choices } : null, error: result?.ok ? null : result?.error || t('Something went wrong.') };
    if (state.page === 'nvidia') render();
  }

  // An NVIDIA card: one whose power the driver reports, or (a laptop's) one in the PC's own list.
  function hasNvidiaCard() {
    return Boolean(nvidiaState.list?.cards?.length || nvidiaState.list?.nvidiaCards?.length);
  }

  // This game's DLSS versions (NVIDIA page).
  async function loadNvidiaDlss(gameId) {
    nvidiaState = { ...nvidiaState, dlss: { data: null, draft: null, error: null, busy: false } };
    const result = await window.optishadeBridge.nvidiaDlssGame(gameId).catch((error) => ({ ok: false, error: error.message }));
    if (nvidiaState.gameId !== gameId) return;
    nvidiaState = { ...nvidiaState, dlss: { data: result?.ok ? result : null, draft: {}, error: result?.ok ? null : result?.error || t('Couldn\u2019t read this game\u2019s DLSS files.'), busy: false } };
    if (state.page === 'nvidia') render();
  }

  async function nvidiaTask(call, done) {
    nvidiaState = { ...nvidiaState, busy: true };
    render();
    const result = await call().catch((error) => ({ ok: false, error: error.message }));
    nvidiaState = { ...nvidiaState, busy: false };
    if (!result?.ok) { render(); showModal(t('Couldn\'t change the driver settings'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
    nvidiaState = { ...nvidiaState, settings: result.settings, draft: { ...result.settings.choices } };
    const item = nvidiaState.list?.games.find((game) => game.id === nvidiaState.gameId);
    if (item) item.changed = Boolean(result.settings.changed);
    toast(done, t('It takes effect next time the game starts.'));
    render();
  }

  // AMD and Intel cards: their own options in the same place.
  let cardState = { list: null, gameId: null, draft: {}, error: null, busy: false, loading: false };
  async function loadCard() {
    cardState = { ...cardState, loading: true };
    const result = await window.optishadeBridge.cardList().catch((error) => ({ ok: false, error: error.message }));
    const games = result?.ok ? result.games : null;
    cardState = { ...cardState, loading: false, list: games, draft: {}, error: result?.ok ? null : result?.error || t('Something went wrong.') };
    if (games && !games.some((game) => game.id === cardState.gameId)) cardState.gameId = (games.find((game) => game.id === selectedLibraryGameId) || games[0])?.id || null;
    if (state.page === 'nvidia') render();
  }

  async function saveCard() {
    const game = cardState.list?.find((item) => item.id === cardState.gameId);
    if (!game || cardState.busy) return;
    cardState = { ...cardState, busy: true };
    render();
    const result = await window.optishadeBridge.cardSave(game.id, { upscaler: game.upscaler, spoof: game.spoof, ...cardState.draft }).catch((error) => ({ ok: false, error: error.message }));
    cardState = { ...cardState, busy: false, ...(result?.ok ? { list: result.games, draft: {} } : {}) };
    render();
    if (result?.ok) toast(t('Saved'), t('It takes effect next time the game starts.'));
    else showModal(t('Couldn\'t save it'), result?.error || t('Something went wrong.'), '', closeButton());
  }

  function cardPage(card) {
    if (!cardState.list && !cardState.loading && !cardState.error && window.optishadeBridge?.cardList) void loadCard();
    return `${pageIntro(t('Your graphics card'), card.vendor === 'amd' ? t('AMD options') : t('Intel options'), t('What OptiShade does for your card in each game.'))}${cardView.page(cardState, card, realLibrary?.system?.hardware)}`;
  }

  function nvidiaPage() {
    const card = thisCard();
    if (card.vendor === 'amd' || card.vendor === 'intel') return cardPage(card);
    if (!nvidiaState.list && !nvidiaState.loading && !nvidiaState.error && window.optishadeBridge?.nvidiaList) void loadNvidia();
    else if (hasNvidiaCard() && nvidiaState.gameId && !nvidiaState.settings && !nvidiaState.error && !nvidiaState.draft && !nvidiaState.reading) { nvidiaState.reading = true; void loadNvidiaGame(nvidiaState.gameId).finally(() => { nvidiaState.reading = false; }); }
    return `${pageIntro(t('Your graphics driver'), t('Driver settings'), t('Set DLSS presets, a frame limit and power mode for each game. They\u2019re saved in NVIDIA\u2019s own driver.'))}${nvidiaView.page(nvidiaState)}`;
  }

  // ---- A new model or DLSS file, put in the games that use it ------------------
  async function offerSwap(what, title, done) {
    const result = await window.optishadeBridge.reviewSwap(what);
    forgetComponents();
    if (!result?.ok) { toast(title, result?.error || ''); render(); void findUpdates(); return; }
    if (!result.games.length) { toast(title, done); render(); void findUpdates(); return; }
    const rows = result.games.map((game) => `<label class="install-option"><input type="checkbox" data-swap-game="${escapeHtml(game.id)}" ${game.running ? 'disabled' : 'checked'}><span><strong>${escapeHtml(game.name)}</strong><small>${game.running ? th('It\'s running. Close it, then use Updates.') : escapeHtml(game.files.join(', '))}</small></span></label>`).join('');
    showModal(title, t('Add it to these games now? Nothing else in them changes.'), `${rows}<p class="install-footnote">${th('Any game you leave out can get it from Updates, or with its next update.')}</p>`,
      `<button class="button secondary" data-action="swap-later">${th('Later')}</button><button class="button primary" data-action="swap-run" data-id="${what}" ${result.games.some((game) => !game.running) ? '' : 'disabled'}>${th('Add it now')}</button>`, { guard: true });
  }

  // ---- Patch notes ------------------------------------------------------
  // What changed in this version, from the public changelog: by themselves once OptiShade has updated itself (until
  // "Don't show again until the next update" is ticked), and from Updates at any time.
  function patchNotesModal(data) {
    if (!data?.notes) { toast(t('No patch notes for this version'), ''); return; }
    const items = data.notes.items || [];
    const fixed = items.filter((item) => /^Fixed\b/.test(item));
    const better = items.filter((item) => !/^Fixed\b/.test(item));
    const section = (title, list) => list.length
      ? `<div class="changelog-entry"><span class="release-version">${escapeHtml(title)}</span><ul class="patch-notes-list">${list.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : '';
    const message = data.notes.message ? `<p class="patch-notes-message">${escapeHtml(data.notes.message)}</p>` : '';
    const body = `<div class="surface-card changelog-card patch-notes">${message}${section(t('New and improved'), better)}${section(t('Fixes'), fixed)}</div>`
      + `<label class="install-option"><input type="checkbox" id="patchNotesHide" ${data.hidden ? 'checked' : ''}><span><strong>${th('Don\u2019t show again until the next update')}</strong><small>${th('You can open them again from Updates, What\u2019s new.')}</small></span></label>`;
    showModal(t('What\u2019s new in OptiShade {version}', { version: data.notes.version }), data.notes.date ? t('Released {date}', { date: data.notes.date }) : '', body,
      `<button class="button primary" data-action="close-modal">${th('Close')}</button>`);
  }
  function showPatchNotesAfterUpdate() {
    if (!window.optishadeBridge?.patchNotes) return;
    void window.optishadeBridge.patchNotes().then((result) => {
      if (!result?.ok || !result.show) return;
      // Not over another window the launcher has opened (the first-run tour, a review).
      if (byId('modal')?.open) { setTimeout(showPatchNotesAfterUpdate, 4000); return; }
      patchNotesModal(result);
      void window.optishadeBridge.patchNotesShown?.();
    });
  }

  function stagedModal(staged) {
    const files = staged.removed
      ? tn('{count} file change, {removed} removed.', '{count} files change, {removed} removed.', staged.changed, { removed: staged.removed })
      : tn('{count} file change.', '{count} files change.', staged.changed);
    showModal(t('Update to OptiShade {version}?', { version: staged.version }), t('Every file in the update has been checked.'),
      `<p class="install-footnote">${escapeHtml(files)} ${th('OptiShade will close, update and open again by itself. If a file can\u2019t be replaced, the update is undone and you keep this version. Your games aren\u2019t touched.')}</p>`,
      `<button class="button secondary" data-action="close-modal">${th('Later')}</button><button class="button primary" data-action="updates-apply-app">${th('Restart and update')}</button>`);
  }

  // ---- Keybinds ----------------------------------------------------------

  const keybindsView = window.OptiShadeKeybindsView;
  let keysState = { gameId: storage.getItem('optishade.keys.game'), saved: null, draft: null, error: null, loading: false, capturing: null };

  async function loadShortcuts(gameId) {
    keysState = { ...keysState, gameId, saved: null, draft: null, error: null, loading: true, capturing: null };
    render();
    const result = await window.optishadeBridge.readShortcuts(gameId);
    keysState = { ...keysState, loading: false, saved: result?.ok ? result.shortcuts : null, draft: result?.ok ? structuredClone(result.shortcuts.keys) : null, error: result?.ok ? null : (result?.error || t('Couldn\'t read your keys.')) };
    if (showing('keybinds', 'keys')) render();
  }

  function keybindsPage() {
    const games = (realLibrary?.games || []).filter((game) => game.installed);
    if (games.length && !games.some((game) => game.id === keysState.gameId)) keysState.gameId = games[0].id;
    if (keysState.gameId && !keysState.saved && !keysState.loading && !keysState.error) void loadShortcuts(keysState.gameId);
    return `${pageIntro(t('Shortcuts'), t('Keys'), t('Choose the keys OptiShade uses in each game. You can also change them in game: open OptiShade, then Keys.'))}${keybindsView.page({ games, state: keysState, neural: thisCard().dlss })}`;
  }

  // Capturing a key: the next key pressed (with Ctrl / Shift / Alt) becomes the shortcut.
  // Ctrl+K: find a page or a game.
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k' && !keysState.capturing && !byId('modal').open) { event.preventDefault(); showSearch(); }
  });

  document.addEventListener('keydown', (event) => {
    if (!showing('keybinds', 'keys') || !keysState.capturing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { keysState.capturing = null; render(); return; }
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    keysState.draft[keysState.capturing] = { vk: event.keyCode, ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
    keysState.capturing = null;
    render();
  }, true);

  function componentsPage() {
    const intro = pageIntro(t('What OptiShade is made of'), t('Components'), t('Choose a game, then install or remove components in it.'));
    const waiting = componentsState();
    if (waiting) return `${intro}${waiting}`;
    return `${intro}${componentsView.componentsPage(componentsData.data, { busy: componentBusy, gameId: componentGameId, picks: componentPicks, card: thisCard() })}`;
  }

  window.optishadeBridge?.onComponentProgress?.((step) => {
    if (componentBusy?.id !== step.id) return;
    componentBusy.detail = step.detail;
    const line = document.querySelector(`[data-component-progress="${CSS.escape(step.id)}"]`);
    if (line) line.textContent = step.detail;
  });

  // Components into the chosen game, or out of it: the usual review shows every file first (and downloads what's missing).
  function changeInGame(ids, include) {
    const data = componentsData.data;
    const game = data && componentsView.chosenGame(data, componentGameId);
    if (!game || !ids.length) return;
    if (byId('modal').open) closeModal(); // a new review, without an earlier one's choices
    void openInstallReview(game.id, componentsView.installOptions(data, game, ids, include));
  }

  // Downloaded, but the chosen game doesn't have it: say so and offer it, as a download alone does nothing in a game.
  function offerInstall(id) {
    const data = componentsData.data;
    const game = data && componentsView.chosenGame(data, componentGameId);
    if (!game || !componentsView.inGame(data, game, id)?.can) return false;
    showModal(t('{name} is downloaded, but not in your game yet', { name: componentsView.libraryName(id) }), t('Install it in {game} to use it there.', { game: game.name }), '', `<button class="button secondary" data-action="close-modal">${th('Not now')}</button><button class="button primary" data-action="component-into-game" data-id="${escapeHtml(id)}">${th('Install')}</button>`);
    return true;
  }

  // One download, update or removal; the page shows it as it happens. Returns whether it worked.
  async function changeComponent(id, removing) {
    if (componentBusy) return false;
    componentBusy = { id, removing, detail: '' };
    if (state.page === 'components') render();
    const result = await window.optishadeBridge[removing ? 'removeComponent' : 'downloadComponent'](id).catch((error) => ({ ok: false, error: error.message }));
    componentBusy = null;
    const name = componentsView.libraryName(id);
    const isNew = componentsData.data?.store.find((item) => item.id === id)?.state === 'missing';
    const text = removing ? componentsView.removeText(componentsData.data, id) : null;
    // The page stays as it is while the new state is read.
    const fresh = await window.optishadeBridge.listComponents().catch(() => null);
    if (fresh?.ok) componentsData = { data: fresh, error: null, loading: false }; else forgetComponents();
    if (result?.ok) toast(text ? text.done : t('{name} is ready', { name }), text ? text.note : isNew ? t('It isn\'t in a game yet. Choose a game on the Components page to install it.') : t('You can add it to any game it works with.'));
    else showModal(removing ? t('Couldn\'t remove {name}', { name }) : t('Couldn\'t download {name}', { name }), result?.error || t('Something went wrong.'), '', closeButton());
    if (state.page === 'components') render();
    void findUpdates();
    return Boolean(result?.ok);
  }

  // Effect packs in the shared library.
  let packsState = { list: null, busy: null, loading: false };
  async function loadPacks() {
    if (!window.optishadeBridge?.listPacks) return;
    packsState.loading = true;
    const result = await window.optishadeBridge.listPacks().catch(() => null);
    packsState = { list: result?.ok ? result.packs : [], busy: null, loading: false };
    if (state.page === 'image-effects' || state.page === 'components') render();
  }

  function imageEffectsPage() {
    const tab = state.imageEffectsTab === 'fx' ? 'fx' : 'presets';
    void loadIncludedLooks();
    const inventory = currentInventory();
    if (!componentsData.data && !componentsData.loading) void loadComponents();
    if (!packsState.list && !packsState.loading) void loadPacks();
    const view = { library: realLibrary, gameId: effectsGameId, inventory: inventory.data, error: inventory.error, packs: packsState.list || [], packBusy: packsState.busy };
    const fx = effectsView.fxSection(view);
    const lookCount = inventory.data?.lookList ? inventory.data.lookList.length : (includedLooks?.length ?? '·');
    const body = tab === 'presets'
      ? `${effectsView.includedSection({ library: realLibrary, looks: includedLooks, gameId: effectsGameId }).html}${effectsView.yourLooksSection(view)}`
      : fx.html;
    return `${pageIntro(t('Looks and effect files'), t('Image Effects'), t('Looks and effect files for every game you have OptiShade in.'))}
      <div class="manager-tabs" role="tablist" aria-label="${escapeHtml(t('Image Effects library'))}"><button class="manager-tab ${tab === 'presets' ? 'active' : ''}" role="tab" aria-selected="${tab === 'presets'}" data-action="set-effects-tab" data-id="presets">${th('Presets')} <span>${lookCount}</span></button><button class="manager-tab ${tab === 'fx' ? 'active' : ''}" role="tab" aria-selected="${tab === 'fx'}" data-action="set-effects-tab" data-id="fx">${th('FX files')} <span>${fx.total ?? '·'}</span></button></div>
      ${body}
      <div class="page-footer"><span>${th('Create and edit looks in game: press Insert, then open the Look editor')}</span><span>${th('Nothing in a game folder changes until you say so')}</span></div>`;
  }

  function addonsPage() {
    const waiting = componentsState();
    if (waiting) return `${pageIntro(t('Extras for your games'), t('Add-ons'), t('Extras for the games you have OptiShade in.'))}${waiting}`;
    const view = componentsView.addonsPage(componentsData.data, addonGameId);
    addonGameId = view.gameId;
    return `${pageIntro(t('Extras for your games'), t('Add-ons'), t('Extras for the games you have OptiShade in. You see what changes before anything is added or removed.'), view.picker)}${view.body}`;
  }

  // An older launcher still on this PC (looked for when Settings opens; nothing is changed).
  let olderApp = null;
  async function findOlderApp() {
    if (olderApp || !window.optishadeBridge?.findOlderApp) return;
    olderApp = { loading: true };
    const result = await window.optishadeBridge.findOlderApp().catch(() => null);
    olderApp = { loading: false, app: result?.ok ? result.app : null, games: result?.ok ? result.games : [] };
    if (state.page === 'settings' && olderApp.app) render();
  }

  // Language: every language named in its own words (and in English, for anyone who can't read the current one), and
  // two ways back to English: one in the current language, one always in English.
  function languageCard() {
    const current = window.OptiShadeLanguage?.code || 'en';
    const options = (window.OptiShadeLanguage?.languages || [{ code: 'en', name: 'English', english: 'English' }]).map((item) => {
      const label = item.code === 'en' ? item.name : `${item.name} (${item.english})`;
      return `<option value="${escapeHtml(item.code)}" lang="${escapeHtml(item.code)}" ${item.code === current ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
    return `<article class="surface-card os-language-card"><div class="surface-head"><div><h3>${escapeHtml(t('Language'))}</h3><p>${escapeHtml(t('For the launcher, Setup and the in-game menu.'))}</p></div><span class="settings-icon" aria-hidden="true">A</span></div>
      <label class="setting-select"><span><strong>${escapeHtml(t('Language'))}</strong><small>${escapeHtml(t('A game that is open changes the next time it starts.'))}</small></span><select id="languageSelect" class="select-control">${options}</select></label>
      <div class="os-language-reset">${current === 'en' ? '' : `<button class="button secondary" data-action="language-reset">${escapeHtml(t('Reset language'))}</button>`}<button class="button secondary" data-action="language-reset" lang="en">Reset language to English</button></div></article>`;
  }

  async function changeLanguage(code) {
    const result = await window.optishadeBridge?.writeSettings?.({ language: code });
    if (!result?.ok) { toast(t('Language not changed'), result?.error || t('Something went wrong.')); return; }
    try { window.sessionStorage.setItem('optishade-reopen', 'settings'); } catch { /* no session storage */ }
    window.location.reload();
  }

  function settingsPage() {
    void findOlderApp();
    void loadLauncherSettings();
    const olderCard = olderApp?.app ? `<article class="surface-card"><div class="surface-head"><div><h3>${th('Older OptiShade')}</h3><p>${olderApp.app.version ? th('An older launcher ({version}) is on this PC.', { version: escapeHtml(olderApp.app.version) }) : th('An older launcher is on this PC.')}</p></div><span class="settings-icon">↺</span></div>${olderApp.games.length ? `<p class="install-footnote">${th('Still in: {games}. Replace it in those games from the Library first. Its records stay until you do.', { games: escapeHtml(olderApp.games.map((item) => item.name).join(', ')) })}</p>` : ''}<button class="button secondary" data-action="older-app-remove">${th('Remove the older launcher')}</button></article>` : '';
    const themes = [
      { id: 'graphite', name: t('Graphite'), sample: 'theme-graphite' },
      { id: 'plum', name: t('Plum'), sample: 'theme-plum' },
      { id: 'pearl', name: t('Pearl'), sample: 'theme-pearl' },
      // A community theme in AirborneGeek's colours: his name, never translated.
      { id: 'airborne', name: 'AirborneGeek', sample: 'theme-airborne' },
    ];
    return `${pageIntro(t('This launcher'), t('Settings'), t('How the launcher looks and opens. These stay on this PC.'))}
      <div class="settings-grid">
        ${languageCard()}
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Appearance')}</h3><p>${th('Pick a theme and how much things move.')}</p></div><span class="settings-icon">◐</span></div><div class="theme-options">${themes.map((theme) => `<button class="theme-choice ${state.settings.theme === theme.id ? 'selected' : ''}" data-action="set-theme" data-id="${theme.id}" aria-pressed="${state.settings.theme === theme.id}"><span class="theme-preview ${theme.sample}"><i></i><i></i><i></i></span><strong>${escapeHtml(theme.name)}</strong>${state.settings.theme === theme.id ? '<span class="theme-check">✓</span>' : ''}</button>`).join('')}</div><p class="theme-warning">${th('Warning: activating Pearl may flashbang your poor eyeballs. Sorry {name}.', { name: 'AirborneGeek' })}</p><div class="setting-row"><div><strong>${th('Subtle motion')}</strong><p>${th('Turn this off to stop animations.')}</p></div><button class="switch ${state.settings.motion ? 'on' : ''}" data-action="toggle-motion" aria-pressed="${state.settings.motion}" aria-label="${th('Subtle motion')}"><span></span></button></div>${window.OptiShadeChristmas?.inSeason() ? `<div class="setting-row"><div><strong>${th('Christmas theme')}</strong><p>${th('Christmas colours, lights and snow over your own theme. It ends by itself after 6 January.')}</p></div><button class="switch ${state.settings.christmas ? 'on' : ''}" data-action="toggle-christmas" aria-pressed="${state.settings.christmas}" aria-label="${th('Christmas theme')}"><span></span></button></div>` : ''}</article>
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Layout')}</h3><p>${th('How the launcher is laid out.')}</p></div><span class="settings-icon">▦</span></div><label class="setting-select"><span><strong>${th('Start on')}</strong><small>${th('The page you see when the launcher opens.')}</small></span><select id="startPage" class="select-control"><option value="home" ${state.settings.startPage === 'home' ? 'selected' : ''}>${th('Home')}</option><option value="last" ${state.settings.startPage === 'last' ? 'selected' : ''}>${th('The last page you had open')}</option></select></label><div class="setting-choice-row"><div><strong>${th('Text size')}</strong><small>${th('Makes text and controls bigger or smaller.')}</small></div><div class="choice-group">${model.TEXT_SIZES.map((size) => `<button class="choice-button ${state.settings.textSize === size ? 'selected' : ''}" data-action="set-text-size" data-id="${size}" aria-pressed="${state.settings.textSize === size}">${size}%</button>`).join('')}</div></div><div class="setting-choice-row"><div><strong>${th('Card spacing')}</strong><small>${th('How close together the cards sit.')}</small></div><div class="choice-group"><button class="choice-button ${state.settings.density === 'comfortable' ? 'selected' : ''}" data-action="set-density" data-id="comfortable" aria-pressed="${state.settings.density === 'comfortable'}">${th('Comfortable')}</button><button class="choice-button ${state.settings.density === 'compact' ? 'selected' : ''}" data-action="set-density" data-id="compact" aria-pressed="${state.settings.density === 'compact'}">${th('Compact')}</button></div></div></article>
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Updates')}</h3><p>${th('The Updates icon lights up when something is ready.')}</p></div><span class="settings-icon">↻</span></div><div class="setting-row"><div><strong>${th('Look for updates when OptiShade opens')}</strong><p>${th('Each time the launcher opens, it checks once for a new OptiShade, add-on updates and the latest message from the OptiShade team, shown on Home. The in-game menu also checks once, a minute after a game starts, and only tells you: nothing is downloaded or changed while you play.')}</p></div><button class="switch ${launcherSettings?.checkUpdates !== false ? 'on' : ''}" data-action="toggle-update-check" aria-pressed="${launcherSettings?.checkUpdates !== false}" aria-label="${th('Look for updates when OptiShade opens')}"><span></span></button></div></article>
        ${thisCard().dlss ? `<article class="surface-card"><div class="surface-head"><div><h3>${th('In games')}</h3><p>${th('What happens when a game with OptiShade starts.')}</p></div><span class="settings-icon">▶</span></div><div class="setting-row"><div><strong>${th('Start with neural rendering on')}</strong><p>${th('Neural rendering turns on by itself a few seconds after a game starts, as if you pressed its key. This sets it for every game; each game can change it in the in-game Settings. It needs Fusion Engine in the game and the neural rendering model from Components.')}</p></div><button class="switch ${launcherSettings?.neuralAtStart === true ? 'on' : ''}" data-action="toggle-neural-at-start" aria-pressed="${launcherSettings?.neuralAtStart === true}" aria-label="${th('Start with neural rendering on')}"><span></span></button></div></article>` : ''}
        <article class="surface-card"><div class="surface-head"><div><h3>${th('About')}</h3><p>OptiShade ${escapeHtml(environment.appVersion)} · ${environment.buildId ? th('build {id}', { id: escapeHtml(environment.buildId) }) : th('local build')}</p></div><span class="settings-icon">i</span></div><div class="about-lines"><p>${th('OptiShade only runs while you have it open. In a game, only the files it put in that game run, and only while you play.')}</p><p>${th('The launcher\'s data, install records and Troubleshooter reports are kept in {folder}.', { folder: escapeHtml(environment.dataRoot || t('its data folder')) })}</p><p>${th('OptiShade is powered by Fusion Engine. Licences and credits for the open-source projects it uses come with each component.')}</p></div></article>
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Tour')}</h3><p>${th('A quick walk round the launcher. On the way you can install OptiShade in a game you choose, or skip that part.')}</p></div><span class="settings-icon">➜</span></div><button class="button secondary" data-action="tour-replay">${th('Take the tour again')}</button></article>
        ${olderCard}
        <article class="surface-card uninstall-card"><div class="surface-head"><div><h3>${th('Uninstall')}</h3><p>${th('You see everything before it happens. To remove it from just one game, use Uninstall on that game.')}</p></div><span class="settings-icon">⌫</span></div><div class="uninstall-choice"><div><strong>${th('Uninstall OptiShade from all games')}</strong><p>${th('Every game goes back to how it was. The launcher stays.')}</p></div><button class="button secondary" data-action="uninstall-all">${th('Remove from all games…')}</button></div><div class="uninstall-choice"><div><strong>${th('Uninstall OptiShade completely')}</strong><p>${th('Removes it from all games, then removes the launcher.')}</p></div><button class="button secondary" data-action="app-uninstall">${th('Uninstall OptiShade…')}</button></div></article>
      </div>
      <div class="page-footer"><span>${th('These settings are for the launcher')}</span><span>${th('Menu settings are in game: press Insert, then Settings')}</span></div>`;
  }

  // ---- Support: Troubleshooter ------------------------------------------

  let supportState = { result: null, busy: false, error: null };
  // Something Play does before the game starts (FS24 Native Tonemapper's shaders after a sim update).
  window.optishadeBridge?.onPlayStatus?.((status) => toast(status.title, status.text));
  // A newer OptiShade made ready in the background: said once, with a restart straight away on offer.
  window.optishadeBridge?.onUpdateReady?.((ready) => {
    void findUpdates();
    showModal(t('OptiShade {version} is ready', { version: ready.version }), t('It downloaded and was checked by itself. It goes in when you close OptiShade, or restart now.'), '',
      `<button class="button secondary" data-action="close-modal">${th('Later')}</button><button class="button primary" data-action="updates-apply-app">${th('Restart and update')}</button>`);
  });
  // Logs without a description can't be looked into: at least LOGS_MIN_CHARS characters of what happened, or the box
  // says so and stays open.
  const LOGS_MIN_CHARS = 20;
  function logsDescribed() {
    const field = byId('logsDescription');
    const warning = byId('logsWarning');
    const text = (field?.value || '').trim();
    if (text.length >= LOGS_MIN_CHARS) { if (warning) warning.hidden = true; return true; }
    if (warning) {
      warning.textContent = text.length
        ? t('Please describe the issue a little more: at least {min} characters ({count} so far). What were you doing, and what went wrong?', { min: LOGS_MIN_CHARS, count: text.length })
        : t('Please describe the issue first: what you were doing and what went wrong. Without it, nobody can tell what to look for in your logs.');
      warning.hidden = false;
    }
    field?.focus();
    return false;
  }
  window.optishadeBridge?.onUploadProgress?.((step) => {
    const line = byId('uploadProgress');
    if (!line || !step.total) return;
    const percent = Math.min(100, Math.round((step.sent / step.total) * 100));
    line.textContent = step.stage === 'checking' ? t('Checking the zip…') : step.stage === 'confirming' || step.stage === 'done' ? t('Confirming with the diagnostics service…') : t('Sending… {percent}% of {size} MB', { percent, size: (step.total / 1048576).toFixed(1) });
  });

  // Clean up: caches measured when the page opens, cleared after the user confirms.
  // ---- Performance: the in-game benchmark's results, and asking for a run ---------------------------
  let performanceState = { games: null, loading: false, error: null };
  async function loadPerformance() {
    if (!window.optishadeBridge?.listPerformance) return;
    performanceState = { ...performanceState, loading: true };
    const result = await window.optishadeBridge.listPerformance().catch(() => null);
    performanceState = { ...performanceState, loading: false, games: result?.ok ? result.games : [], error: result?.ok ? null : (result?.error || t('Something went wrong.')) };
    if (state.page === 'performance') render();
  }
  function performancePage() {
    if (!performanceState.games && !performanceState.loading && !performanceState.error) void loadPerformance();
    return window.OptiShadePerformanceView.page(performanceState, { pageIntro, vramGb: realLibrary?.system?.hardware?.gpu?.vramGb || null });
  }

  let cleanupState = { items: null, selected: new Set(), busy: false, error: null, result: null };
  async function loadCleanup() {
    if (!window.optishadeBridge?.scanCleanup) return;
    cleanupState = { ...cleanupState, items: null, error: null };
    if (state.page === 'cleanup') render();
    const result = await window.optishadeBridge.scanCleanup().catch((error) => ({ ok: false, error: error.message }));
    const items = result?.ok ? result.items : [];
    const known = new Set(items.map((item) => item.id));
    cleanupState = { ...cleanupState, items: result?.ok ? items : [], error: result?.ok ? null : (result?.error || t('Something went wrong.')), selected: new Set([...cleanupState.selected].filter((id) => known.has(id))) };
    if (state.page === 'cleanup') render();
  }
  function cleanupPage() {
    if (!cleanupState.items && !cleanupState.error && !cleanupState.loading) { cleanupState.loading = true; void loadCleanup().finally(() => { cleanupState.loading = false; }); }
    return window.OptiShadeCleanupView.page(cleanupState, { pageIntro });
  }
  // ids: what to clear (Clear all passes every cache with files; the ticks stay as they were if the user says Not now).
  let cleanupPending = [];
  function confirmCleanup(ids = [...cleanupState.selected]) {
    const chosen = (cleanupState.items || []).filter((item) => ids.includes(item.id));
    cleanupPending = chosen.map((item) => item.id);
    if (!chosen.length) return;
    const total = chosen.reduce((sum, item) => sum + item.bytes, 0);
    const list = `<ul class="os-clean-confirm">${chosen.map((item) => `<li><span>${escapeHtml(item.groupTitle)}: ${th(item.title)}</span><strong>${escapeHtml(window.OptiShadeCleanupView.size(item.bytes))}</strong></li>`).join('')}</ul>`;
    showModal(t('Clear {size}?', { size: window.OptiShadeCleanupView.size(total) }), t('These files are deleted for good, and made again when they\'re needed. Your settings, controls and add-on settings stay.'), list,
      `<button class="button secondary" data-action="close-modal">${th('Not now')}</button><button class="button primary" data-action="cleanup-confirm">${th('Clear them')}</button>`);
  }
  async function runCleanup() {
    const ids = [...cleanupPending];
    closeModal();
    cleanupState = { ...cleanupState, busy: true, result: null };
    render();
    const result = await window.optishadeBridge.runCleanup(ids).catch((error) => ({ ok: false, error: error.message }));
    if (!result?.ok) {
      cleanupState = { ...cleanupState, busy: false };
      toast(t('Clean up didn\'t finish'), result?.error || t('Something went wrong.'));
      render();
      return;
    }
    cleanupState = { items: result.result.items, selected: new Set(), busy: false, error: null, result: result.result };
    render();
  }

  function supportPage() {
    return window.OptiShadeOverviewView.support({ pageIntro, ...supportState });
  }

  async function runTroubleshooterReport() {
    if (supportState.busy || !window.optishadeBridge?.createSupportReport) return;
    supportState = { ...supportState, busy: true, error: null };
    render();
    const result = await window.optishadeBridge.createSupportReport().catch((error) => ({ ok: false, error: error.message }));
    supportState = result?.ok ? { result: result.report, busy: false, error: null } : { result: null, busy: false, error: result?.error || t('Something went wrong.') };
    if (state.page === 'support') render();
    if (result?.ok) toast(t('Check finished'), result.report.findings.length ? tn('{count} thing to look at, listed on this page.', '{count} things to look at, listed on this page.', result.report.findings.length) : t('Nothing to look at.'));
  }

  async function openSupportReports() {
    const result = await window.optishadeBridge.openSupportReports();
    if (!result?.ok) toast(t('Couldn\'t open the folder'), result?.error || t('Something went wrong.'));
  }

  function renderPage() {
    const pages = {
      home: homePage,
      library: libraryPage,
      components: componentsPage,
      'image-effects': imageEffectsPage,
      addons: addonsPage,
      keybinds: keybindsPage,
      updates: updatesPage,
      nvidia: nvidiaPage,
      gallery: galleryPage,
      settings: settingsPage,
      support: supportPage,
      cleanup: cleanupPage,
      performance: performancePage,
    };
    // A page this card has no use for (kept as the last page, say): Home instead.
    return (cardView.pageShown(thisCard(), state.page) && pages[state.page] ? pages[state.page] : homePage)();
  }

  // ---- Moving around: what changes, and how it moves ------------------------------------------------
  // A page change slides the stage up or down, following the rail. Opening a game slides it in from the
  // right, and the picture you clicked grows into the game's banner. A tab change keeps the banner and
  // tabs still: the underline glides to the new tab and only the tab's content slides. The rail and the
  // games shelf stay put; only their highlights move.
  let lastView = null;
  let lastRail = '';
  let lastShelf = '';
  let lastCrumb = '';
  let enteringTimer = null;
  let moveToken = 0;
  let activeTransition = null;
  // While a move animates, the page underneath can't be clicked. A click then ends the animation at once
  // and goes to whatever was under the pointer, so a quick second click is never lost.
  document.addEventListener('pointerdown', (event) => {
    const running = activeTransition;
    if (!running || event.button !== 0 || event.target !== document.documentElement) return;
    const { clientX: x, clientY: y } = event;
    running.skipTransition();
    running.finished.finally(() => requestAnimationFrame(() => document.elementFromPoint(x, y)?.closest('[data-page], [data-action]')?.click()));
  }, true);
  const RAIL_ORDER = model.NAVIGATION.flatMap((group) => group.items.map((item) => item.id));
  const TAB_ORDER = Object.keys(window.OptiShadeGameView?.TAB_LABELS || {});

  function markRail() {
    const nav = byId('primaryNav');
    let here = null;
    for (const stop of nav.querySelectorAll('.os-rail-stop')) {
      const on = stop.dataset.page === state.page;
      stop.classList.toggle('is-here', on);
      if (on) { stop.setAttribute('aria-current', 'page'); here = stop; } else stop.removeAttribute('aria-current');
    }
    const glow = nav.querySelector('.os-rail-glow');
    if (!glow) return;
    glow.classList.toggle('is-shown', Boolean(here));
    // Measured against the rail itself: each set of stops is its own positioned box, so a stop's offsetTop starts again
    // at 0 in every set and the light landed on the first set's stops. Offsets, not screen boxes, so a hovered stop's
    // nudge doesn't move the light.
    if (here) {
      let left = 0, top = 0;
      for (let box = here; box && box !== nav; box = box.offsetParent) { left += box.offsetLeft; top += box.offsetTop; }
      glow.style.transform = `translate(${left - 12}px, ${top + here.offsetHeight / 2 - 11}px)`;
    }
  }

  function markShelf() {
    for (const row of byId('gameShelf').querySelectorAll('.os-shelf-row')) {
      const on = state.page === 'library' && openGameId === row.dataset.id;
      row.classList.toggle('is-open', on);
      if (on) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
    }
  }

  // Opening a game from its picture (shelf, Home or Library): that picture becomes the banner.
  function growFrom(element) {
    if (!state.settings.motion) return;
    const art = element.matches('[data-art]') ? element : element.querySelector('[data-art]');
    if (!art) return;
    const hero = document.querySelector('.game-hero');
    if (hero) hero.style.viewTransitionName = 'none';
    art.style.viewTransitionName = 'os-hero';
    art.classList.add('os-grow-from');
  }

  function render() {
    const heading = pageTitle();
    const root = document.documentElement;
    root.dataset.theme = state.settings.theme;
    root.dataset.motion = state.settings.motion ? 'on' : 'off';
    root.dataset.density = state.settings.density;
    root.dataset.showing = state.page; // not data-page: that's what makes a button open a page
    window.OptiShadeChristmas?.show(state.settings.christmas);
    // Text size: the whole window scaled, so everything stays in proportion.
    root.style.zoom = String((state.settings.textSize || 100) / 100);
    const view = `${state.page}|${state.page === 'library' ? openGameId || '' : ''}|${state.page === 'library' && openGameId ? gameTab : ''}`;
    const was = lastView === null ? null : lastView.split('|');
    const now = view.split('|');
    const moved = was !== null && view !== lastView;
    let move = 'page';
    let backwards = false;
    if (moved) {
      if (was[0] === now[0] && was[1] && was[1] === now[1]) { move = 'tab'; backwards = TAB_ORDER.indexOf(now[2]) < TAB_ORDER.indexOf(was[2]); }
      else if (was[0] === 'library' && now[0] === 'library') { move = 'open'; backwards = Boolean(was[1]) && !now[1]; }
      else backwards = RAIL_ORDER.indexOf(now[0]) < RAIL_ORDER.indexOf(was[0]);
    }
    lastView = view;
    const paint = () => {
      for (const named of document.querySelectorAll('.os-grow-from')) { named.style.viewTransitionName = ''; named.classList.remove('os-grow-from'); }
      const nav = byId('primaryNav');
      const rail = navMarkup();
      if (rail !== lastRail) { nav.innerHTML = `${rail}<i class="os-rail-glow" aria-hidden="true"></i>`; lastRail = rail; }
      markRail();
      const shelf = byId('gameShelf');
      const shelfHtml = shelfMarkup();
      if (shelfHtml !== lastShelf) {
        const first = !lastShelf;
        const shelfScroll = shelf.querySelector('.os-shelf-list')?.scrollTop || 0;
        const finding = document.activeElement?.id === 'shelfFind';
        shelf.innerHTML = shelfHtml;
        lastShelf = shelfHtml;
        const list = shelf.querySelector('.os-shelf-list');
        if (list) list.scrollTop = shelfScroll;
        if (finding) { const input = byId('shelfFind'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
        if (first && state.settings.motion) { shelf.classList.add('is-first'); setTimeout(() => shelf.classList.remove('is-first'), 1600); }
      }
      markShelf();
      applyShelfFind();
      const crumb = crumbMarkup();
      if (crumb !== lastCrumb) { byId('crumbTrail').innerHTML = crumb; lastCrumb = crumb; }
      const icons = window.OptiShadeIcons;
      if (icons && !byId('themeStop').firstChild) { byId('themeStop').innerHTML = icons.svg('theme', 20); byId('searchGlyph').innerHTML = icons.svg('search', 15); }
      const pill = byId('updatePill');
      pill.hidden = !updatesFound.count || state.page === 'updates';
      pill.textContent = tn('{count} update ready', '{count} updates ready', updatesFound.count);
      const pageView = byId('pageView');
      // Cards rise in when you arrive somewhere, and when what a page was still reading arrives; not when
      // the same view only refreshes.
      const reading = () => Boolean(pageView.querySelector('.empty-state.is-loading'));
      const wasReading = !moved && reading();
      if (!moved) delete pageView.dataset.entering;
      pageView.innerHTML = renderPage();
      const arrived = wasReading && !reading();
      if (moved || arrived) {
        if (moved) byId('mainContent').scrollTop = 0;
        pageView.dataset.entering = moved ? move : 'data';
        clearTimeout(enteringTimer);
        enteringTimer = setTimeout(() => { delete pageView.dataset.entering; }, 1200);
      }
      applyGameFilters();
      showArt();
    };
    root.dataset.direction = backwards ? 'back' : 'forward';
    const animate = moved && state.settings.motion && !window.OptiShadeTour?.isRunning() && typeof document.startViewTransition === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (animate) {
      const token = ++moveToken;
      root.dataset.move = move;
      const transition = document.startViewTransition(paint);
      activeTransition = transition;
      transition.finished.finally(() => { if (moveToken === token) { delete root.dataset.move; activeTransition = null; } });
    } else paint();
    document.title = `OptiShade 1.0 · ${heading}`;
  }

  function applyGameFilters() {
    const cards = [...document.querySelectorAll('.game-card')];
    if (!cards.length) return;
    let visible = 0;
    for (const card of cards) {
      const matchesText = card.dataset.gameName.includes(gameSearch);
      const matchesGenre = gameGenre === 'all' || card.dataset.gameGenre === gameGenre;
      const matchesFilter = libraryFilter === 'all' || card.dataset.gameGroup === libraryFilter;
      card.hidden = !(matchesText && matchesGenre && matchesFilter);
      if (!card.hidden) visible += 1;
    }
    for (const section of document.querySelectorAll('[data-game-section]')) section.hidden = ![...section.querySelectorAll('.game-card')].some((card) => !card.hidden);
    byId('libraryCount').textContent = tn('{count} GAME', '{count} GAMES', visible);
    byId('noGamesMatch').hidden = visible > 0;
  }

  function toast(title, message) {
    const item = document.createElement('div');
    item.className = 'toast';
    item.innerHTML = `<span class="toast-check" aria-hidden="true">✓</span><div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(message)}</p></div>`;
    byId('toastStack').appendChild(item);
    window.setTimeout(() => {
      item.classList.add('is-leaving');
      window.setTimeout(() => item.remove(), 250);
    }, 3600);
  }

  // guard: something is being chosen, so only its own buttons close it. busy: work is going on, so nothing does.
  // keep: the same window drawn again (an option changed) stays where it was scrolled to, on the same control.
  let modalState = { guard: false, busy: false, keep: null };
  function controlName(element) {
    if (!element) return null;
    if (element.id) return `#${CSS.escape(element.id)}`;
    for (const name of ['data-install-pack', 'data-install-look', 'data-install-addon']) if (element.hasAttribute?.(name)) return `[${name}="${CSS.escape(element.getAttribute(name))}"]`;
    return null;
  }

  function showModal(title, description, body = '', actions = '', { guard = false, busy = false, keep = null } = {}) {
    const modal = byId('modal');
    const same = Boolean(modal.open && keep && modalState.keep === keep);
    const scrolled = same ? [modal.scrollTop, ...[...modal.querySelectorAll('.install-file-list, .install-pack-grid')].map((item) => item.scrollTop)] : null;
    const opened = same ? [...modal.querySelectorAll('details')].map((item) => item.open) : [];
    const focused = same ? controlName(document.activeElement) : null;
    modalState = { guard, busy, keep };
    modal.innerHTML = `<div class="modal-head"><div><p class="os-kicker">OptiShade</p><h2 id="modalTitle">${escapeHtml(title)}</h2></div><button class="icon-button close-button" data-action="close-modal" aria-label="${th('Close dialog')}">×</button></div><p class="modal-description">${escapeHtml(description)}</p>${body}<div class="modal-actions">${actions}</div>`;
    const cross = modal.querySelector('.close-button');
    if (busy && cross) cross.hidden = true;
    if (!modal.open) modal.showModal();
    if (same) {
      [...modal.querySelectorAll('details')].forEach((item, index) => { item.open = opened[index] === true; });
      const again = focused && modal.querySelector(focused);
      (again || modal).focus({ preventScroll: true });
      modal.scrollTop = scrolled[0];
      [...modal.querySelectorAll('.install-file-list, .install-pack-grid')].forEach((item, index) => { item.scrollTop = scrolled[index + 1] || 0; });
      return;
    }
    modal.scrollTop = 0;
    (modal.querySelector('.modal-actions .button.primary:not([disabled]), .modal-actions .button.update-now:not([disabled])') || modal.querySelector('button'))?.focus({ preventScroll: true });
  }

  function closeModal() {
    // An answer still on its way mustn't open the window again.
    reviewSeq += 1;
    reviewPending = false;
    modalState = { guard: false, busy: false, keep: null };
    if (operationTimer) window.clearInterval(operationTimer);
    operationTimer = null;
    if (activeOperation?.backendOperationId && !operationCommitting) {
      void window.optishadeBridge?.cancelComponentOperation({ operationId: activeOperation.backendOperationId });
    }
    activeOperation = null;
    pendingPresets = [];
    const modal = byId('modal');
    if (modal.open) modal.close();
    modal.replaceChildren();
  }

  function showImageEffectsInstallOptions() {
    const presets = state.presets.filter((preset) => preset.gameId === game().id);
    const options = presets.map((preset) => `<option value="${escapeHtml(preset.id)}">${escapeHtml(preset.name)} · ${(preset.requiredFxPackages || []).length} FX package${(preset.requiredFxPackages || []).length === 1 ? '' : 's'}</option>`).join('');
    const selectedPreset = presets[0];
    const body = `<fieldset class="fx-install-options"><legend>Choose what to include</legend>
      <label><input type="radio" name="fxInstallMode" value="all"><span><strong>Install all FX</strong><small>Include all ${model.FX_PACKAGES.length} available catalog packages for this local test.</small></span></label>
      <label><input type="radio" name="fxInstallMode" value="preset" ${presets.length ? '' : 'disabled'}><span><strong>Install FX required by a preset</strong><small>Choose a local preset to include only its recorded requirements.</small></span></label>
      <label class="setting-select"><span><strong>Local preset</strong><small>Only the FX packages recorded as required by this preset are included.</small></span><select id="fxInstallPreset" class="select-control" ${presets.length ? '' : 'disabled'}>${options || '<option value="">No local presets for this game</option>'}</select></label>
      <label><input type="radio" name="fxInstallMode" value="none" checked><span><strong>Install no extra FX files</strong><small>Install the Image Effects component only. Packages can be added later in its manager.</small></span></label>
      </fieldset><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Local catalog preview</strong><p>The current catalog contains synthetic fixture files for workflow testing. No shader content is downloaded or executed.</p></div></div>`;
    showModal('Install Image Effects', `Choose an FX setup for ${game().shortName}.`, body, '<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="continue-image-effects-install">Review install plan</button>');
  }

  function continueImageEffectsInstall() {
    const mode = byId('modal').querySelector('input[name="fxInstallMode"]:checked')?.value || 'none';
    const presetId = byId('fxInstallPreset')?.value || '';
    const preset = state.presets.find((item) => item.id === presetId && item.gameId === game().id);
    if (mode === 'preset' && !preset) {
      toast('Choose a local preset', 'Select the preset whose required FX packages you want to install.');
      return;
    }
    const selection = mode === 'preset'
      ? { mode, presetId: preset.id, presetName: preset.name, packageIds: preset.requiredFxPackages || [] }
      : { mode, packageIds: [] };
    void previewOperation('install-component', 'image-effects', selection);
  }

  function operationCopy(kind, targetId, gameId = state.selectedGameId) {
    const fxTargetId = ['install-fx', 'remove-fx-package'].includes(kind) ? `fx-${targetId}` : targetId;
    const target = [...model.COMPONENTS, ...model.ADDONS].find((item) => item.id === fxTargetId) || model.FX_PACKAGES.find((item) => item.id === targetId);
    const gameName = model.getGame(gameId).shortName;
    const localScope = usesFileBackedSandbox(gameId);
    const names = {
      'install-game': `Install ${model.getGame(targetId).shortName} in the demo`,
      'remove-game': `Remove ${model.getGame(targetId).shortName} from the demo`,
      'repair-game': `Review ${model.getGame(targetId).shortName} repair flow`,
      'install-component': localScope ? `Install ${target?.name || 'component'} in the local sandbox` : `Add ${target?.name || 'component'} to the demo`,
      'remove-component': localScope ? `Remove ${target?.name || 'component'} from the local sandbox` : `Remove ${target?.name || 'component'} from the demo`,
      'install-fx': localScope ? `Install ${target?.name || 'FX package'} in the local sandbox` : `Add ${target?.name || 'FX package'} to the demo`,
      'remove-fx-package': localScope ? `Remove ${target?.name || 'FX package'} from the local sandbox` : `Remove ${target?.name || 'FX package'} from the demo`,
      'install-addon': localScope ? `Install ${target?.name || 'add-on'} in the local sandbox` : `Add ${target?.name || 'add-on'} to the demo`,
      'remove-addon': localScope ? `Remove ${target?.name || 'add-on'} from the local sandbox` : `Remove ${target?.name || 'add-on'} from the demo`,
      'update-demo': 'Preview launcher update flow',
      'uninstall-demo': 'Preview uninstaller flow',
    };
    return { title: names[kind] || 'Review demo operation', gameName };
  }

  async function previewOperation(kind, targetId, fxInstallSelection = null) {
    if (kind === 'install-component' && targetId === 'image-effects' && !fxInstallSelection) {
      showImageEffectsInstallOptions();
      return;
    }
    const operationGameId = kind === 'install-game' || kind === 'remove-game' || kind === 'repair-game' ? targetId : state.selectedGameId;
    let operation;
    try { operation = model.createOperation(kind, targetId, operationGameId); }
    catch { toast('Unsupported demo action', 'This operation is not available in the local UI demo.'); return; }
    activeOperation = operation;
    const copy = operationCopy(kind, targetId, operationGameId);
    const selectedGame = model.getGame(operationGameId);
    const componentAction = ['install-component', 'remove-component', 'repair-component', 'install-addon', 'remove-addon', 'install-fx', 'remove-fx-package'].includes(kind);
    let demoPreview = null;
    if (componentAction && window.optishadeBridge?.previewComponentOperation) {
      const intent = kind.startsWith('remove-') ? 'remove' : kind === 'repair-component' ? 'repair' : 'install';
      const componentId = ['install-fx', 'remove-fx-package'].includes(kind) ? `fx-${targetId}` : targetId;
      try {
        demoPreview = await window.optishadeBridge.previewComponentOperation({ gameId: state.selectedGameId, componentId, intent, ...(fxInstallSelection ? { fxInstallSelection } : {}) });
      } catch (error) {
        activeOperation = null;
        showModal('Could not prepare demo plan', escapeHtml(error.message || 'The component plan could not be prepared.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
        return;
      }
      if (!demoPreview?.ok) {
        activeOperation = null;
        showModal('Could not prepare demo plan', escapeHtml(demoPreview?.error || 'The component plan could not be prepared.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
        return;
      }
      operation.backendOperationId = demoPreview.operationId;
      operation.backendIntent = intent;
      operation.backendEvidenceClass = demoPreview.evidenceClass;
      operation.reviewFingerprint = demoPreview.planFingerprint || null;
    }

    let body;
    let plan = null;
    let confirmLabel = 'Simulate success';
    if (demoPreview) {
      const localSandbox = demoPreview.evidenceClass === 'local-test-sandbox';
      plan = demoPreview.plan;
      const planActions = (plan.actions || []).map((item) => `<li><code>${escapeHtml(item.kind)}</code> · ${escapeHtml(item.path || item.ownerComponentId || 'No file action')}</li>`).join('') || '<li>No file actions in this plan.</li>';
      const fxPlans = demoPreview.additionalPlans || [];
      const extraFxPlans = fxPlans.length
        ? `<div class="file-panel"><strong>Selected FX packages · ${fxPlans.length}</strong><ul>${fxPlans.map((entry) => `<li><span><strong>${escapeHtml(entry.component.name)}</strong> · ${escapeHtml(entry.plan.status)}</span><span>${(entry.targetPaths || []).map((file) => `<code>${escapeHtml(file)}</code>`).join('<br>')}</span></li>`).join('')}</ul></div>`
        : '';
      const fxSelection = demoPreview.fxInstallSelection
        ? `<div class="plan-summary-row"><span>Image Effects setup</span><strong>${demoPreview.fxInstallSelection.mode === 'all' ? 'All FX packages' : demoPreview.fxInstallSelection.mode === 'preset' ? `Preset: ${escapeHtml(demoPreview.fxInstallSelection.presetName || 'Selected local preset')}` : 'No extra FX files'} · ${demoPreview.fileCount} fixture file${demoPreview.fileCount === 1 ? '' : 's'}</strong></div>`
        : '';
      const reviewItems = (plan.compatibility?.reviewItems || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
      const evidenceLabel = localSandbox ? 'Synthetic files · no compatibility claim' : 'Synthetic profile · no support claim';
      const targetPaths = localSandbox && demoPreview.targetPaths.length
        ? `<div class="plan-summary-row"><span>Exact sandbox files</span><strong>${demoPreview.targetPaths.map((file) => `<code>${escapeHtml(file)}</code>`).join('<br>')}</strong></div>`
        : '';
      const targetDirectory = localSandbox && demoPreview.targetLabel
        ? `<div class="plan-summary-row"><span>Sandbox directory</span><strong><code>${escapeHtml(demoPreview.targetLabel)}</code></strong></div>`
        : '';
      const fingerprintRow = localSandbox && demoPreview.planFingerprint
        ? `<div class="plan-summary-row plan-fingerprint-row"><span>Reviewed plan fingerprint</span><strong><code>${escapeHtml(demoPreview.planFingerprint)}</code></strong></div>`
        : '';
      const sandboxNotice = localSandbox
        ? '<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>File-backed local sandbox</strong><p>Confirming writes or removes only the listed synthetic files under the workspace cleanup folder and records a local receipt. The selected game folder is not accessed.</p></div></div>'
        : '<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>In-memory sample profile</strong><p>Confirming changes only synthetic in-memory state. No game folder is accessed.</p></div></div>';
      body = `<div class="plan-summary"><div class="plan-summary-row"><span>Selected game profile</span><strong>${escapeHtml(selectedGame.shortName)} · local profile</strong></div><div class="plan-summary-row"><span>Plan status</span><strong>${escapeHtml(plan.status)}</strong></div><div class="plan-summary-row"><span>Target scope</span><strong>${escapeHtml(demoPreview.scopeLabel)}</strong></div>${fxSelection}${targetDirectory}${targetPaths}<div class="plan-summary-row"><span>Evidence</span><strong>${evidenceLabel}</strong></div>${fingerprintRow}</div><div class="file-panel"><strong>Planned actions</strong><ul class="operation-action-list">${planActions}</ul></div>${extraFxPlans}${reviewItems ? `<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Review required</strong><ul>${reviewItems}</ul></div></div>` : ''}${sandboxNotice}`;
      confirmLabel = localSandbox
        ? (demoPreview.intent === 'install' ? 'Install in local sandbox' : demoPreview.intent === 'repair' ? 'Verify / repair in local sandbox' : 'Remove from local sandbox')
        : (demoPreview.intent === 'install' ? 'Run demo install' : 'Run demo removal');
    } else {
      body = `<div class="plan-summary"><div class="plan-summary-row"><span>Selected game</span><strong>${escapeHtml(selectedGame.shortName)}</strong></div><div class="plan-summary-row"><span>Illustrative route</span><strong>${escapeHtml(selectedGame.mockRoute)}</strong></div><div class="plan-summary-row"><span>Destination files</span><strong>None · local demo profile</strong></div><div class="plan-summary-row"><span>Operation mode</span><strong>Local simulation only</strong></div></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>No files will be changed</strong><p>This preview changes only the local demo profile. It has no game-folder or runtime connection.</p></div></div>`;
    }
    const blocked = demoPreview && (plan?.status === 'blocked' || (demoPreview.additionalPlans || []).some((entry) => entry.plan?.status === 'blocked'));
    const localSandbox = demoPreview?.evidenceClass === 'local-test-sandbox';
    const repairHasTargets = plan?.actions?.some((item) => item.kind === 'restore-if-absent') || false;
    const failureDisabled = blocked || (localSandbox && demoPreview?.intent === 'repair' && !repairHasTargets);
    const actions = `<button class="button secondary" data-action="close-modal">Keep browsing</button><button class="button secondary" data-action="simulate-operation" data-outcome="cancel">Cancel</button><button class="button danger" data-action="simulate-operation" data-outcome="failure" ${failureDisabled ? 'disabled' : ''}>${localSandbox ? 'Exercise rollback' : 'Simulate failure + rollback'}</button><button class="button primary" data-action="simulate-operation" data-outcome="success" ${blocked ? 'disabled' : ''}>${escapeHtml(confirmLabel)}</button>`;
    showModal(copy.title, localSandbox ? 'Review the exact sandbox plan and synthetic file list before continuing.' : demoPreview ? 'Review the fixture plan and evidence before continuing.' : 'Review a fixture-only operation before choosing a simulated outcome.', body, actions);
  }

  function renderProgress(outcome, stepIndex) {
    const localSandbox = activeOperation?.backendEvidenceClass === 'local-test-sandbox';
    const allSteps = localSandbox
      ? (outcome === 'success' ? (activeOperation?.backendIntent === 'repair' ? ['Recheck sandbox scope', 'Restore missing owned files', 'Verify component integrity'] : ['Recheck sandbox scope', 'Write synthetic fixture files', 'Verify receipt']) : ['Recheck sandbox scope', 'Interrupt fixture transaction', 'Restore prior sandbox state'])
      : (outcome === 'success' ? ['Review mock profile', 'Stage demo change', 'Verify demo state'] : ['Review mock profile', 'Start simulated change', 'Roll back demo state']);
    const current = allSteps[Math.min(stepIndex, allSteps.length - 1)];
    const content = `<div class="progress-track"><span class="progress-fill step-${stepIndex + 1}"></span></div><div class="progress-meta"><span>${escapeHtml(current)}</span><strong>${Math.min(100, (stepIndex + 1) * 34)}%</strong></div><ol class="progress-steps">${allSteps.map((step, index) => `<li class="${index < stepIndex ? 'complete' : index === stepIndex ? 'active' : ''}"><i>${index < stepIndex ? '✓' : index === stepIndex ? '•' : ''}</i>${escapeHtml(step)}</li>`).join('')}</ol><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>${localSandbox ? 'Local sandbox operation' : 'Simulation in progress'}</strong><p>${localSandbox ? 'Only synthetic files in the isolated workspace sandbox can change.' : 'This demo flow changes synthetic local state only.'}</p></div></div>`;
    const actions = `<button class="button secondary" data-action="cancel-running">${localSandbox ? 'Cancel before commit' : 'Cancel operation'}</button>`;
    showModal(localSandbox ? (outcome === 'success' ? 'Updating local sandbox' : 'Exercising rollback') : (outcome === 'success' ? 'Running demo flow' : 'Simulating recovery'), localSandbox ? 'The game folder is not accessed.' : 'Every step shown here is local mock state.', content, actions);
    return allSteps.length;
  }

  async function finishOperation(outcome) {
    if (!activeOperation || operationCommitting) return;
    const operation = activeOperation;
    operationCommitting = true;
    if (operationTimer) window.clearInterval(operationTimer);
    operationTimer = null;
    let backendResult = null;
    if (operation.backendOperationId && window.optishadeBridge) {
      try {
        if (outcome === 'cancel') {
          await window.optishadeBridge.cancelComponentOperation({ operationId: operation.backendOperationId });
        } else {
          backendResult = await window.optishadeBridge.confirmComponentOperation({
            operationId: operation.backendOperationId,
            confirmedLocalDemoOnly: true,
            confirmedPlanFingerprint: operation.reviewFingerprint,
            reviewConfirmed: true,
            simulateFailure: outcome === 'failure',
          });
          const succeeded = outcome === 'success' && ['installed', 'installed-needs-recovery', 'installed-in-demo', 'partially-installed', 'removed', 'removed-from-demo', 'removed-with-preserved-files', 'repaired', 'repaired-with-preserved-files', 'verified', 'preserved-with-review'].includes(backendResult?.status);
          const rolledBack = outcome === 'failure' && backendResult?.status === 'rolled-back';
          if (!succeeded && !rolledBack) {
            activeOperation = null;
            operationCommitting = false;
            showModal('Demo operation stopped', escapeHtml(backendResult?.error || 'The preview became stale. Review a fresh plan.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
            return;
          }
        }
      } catch (error) {
        activeOperation = null;
        operationCommitting = false;
        showModal('Demo operation stopped', escapeHtml(error.message || 'The local demo system did not respond.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
        return;
      }
    }
    const result = model.applyDemoOutcome(state, operation, outcome);
    state = result.state;
    if (backendResult?.snapshot) syncFromSystemSnapshot(backendResult.snapshot);
    save();
    render();
    const titles = {
      success: backendResult?.status === 'partially-installed'
        ? ['Some packages installed', `The Image Effects component and these FX packages completed: ${(backendResult.completedComponents || []).map((id) => model.FX_PACKAGES.find((item) => `fx-${item.id}` === id)?.name || id).join(', ')}. Review the manager and install any remaining package individually.`]
        : backendResult?.status === 'installed-needs-recovery'
        ? ['Install committed; recovery needed', 'The synthetic files and receipt were written, but transaction cleanup needs review. Restart the launcher to retry recovery.']
        : operation.backendIntent === 'repair'
          ? ['Component check complete', backendResult?.status === 'repaired-with-preserved-files' || backendResult?.status === 'preserved-with-review' ? 'Missing files were restored where safe; modified files were left untouched.' : backendResult?.status === 'repaired' ? 'Missing owned files were restored and the component now verifies intact.' : 'All receipt-owned files match their recorded hashes.']
          : ['Component update complete', backendResult?.status === 'removed-with-preserved-files' ? 'The component was removed; modified or unowned files were preserved.' : usesFileBackedSandbox(operation.gameId) ? 'Synthetic files and the local ownership receipt now match the reviewed sandbox plan.' : 'The local sample profile was updated.'],
      cancel: ['Operation cancelled', 'The operation stopped before any sandbox changes were committed.'],
      failure: ['Rollback complete', usesFileBackedSandbox(operation.gameId) ? 'The synthetic sandbox returned to its prior state.' : 'The fixture transaction returned to its starting state.'],
    };
    const [title, detail] = titles[outcome];
    activeOperation = null;
    operationCommitting = false;
    const localSandbox = operation.backendEvidenceClass === 'local-test-sandbox';
    const receiptText = ['installed', 'installed-needs-recovery', 'partially-installed'].includes(backendResult?.status)
      ? (localSandbox ? 'Receipt persisted in the local sandbox' : 'Receipt recorded in memory')
      : ['removed', 'removed-from-demo', 'removed-with-preserved-files'].includes(backendResult?.status)
        ? (backendResult?.status === 'removed-with-preserved-files' ? 'Receipt retained for preserved files' : localSandbox ? 'Receipt-based sandbox removal' : 'Receipt-based demo removal')
        : ['repaired', 'repaired-with-preserved-files', 'verified', 'preserved-with-review'].includes(backendResult?.status)
          ? (localSandbox ? 'Original ownership receipt retained' : 'Local sample state verified')
        : outcome === 'success' ? 'Local sample profile updated' : 'Rollback complete';
    const resultNote = localSandbox ? 'Only synthetic files in the isolated workspace sandbox were changed. No game folder was accessed.' : 'No game folder was accessed.';
    showModal(title, detail, `<div class="result-state ${outcome === 'success' ? 'success-result' : 'rollback-result'}"><span>${outcome === 'success' ? '✓' : '↶'}</span><div><strong>${receiptText}</strong><p>${resultNote}</p></div></div>`, `<button class="button primary" data-action="close-modal">Done</button>`);
  }

  function simulateOperation(outcome) {
    if (!activeOperation) return;
    if (operationTimer) window.clearInterval(operationTimer);
    let stepIndex = 0;
    const totalSteps = renderProgress(outcome, stepIndex);
    operationTimer = window.setInterval(() => {
      stepIndex += 1;
      if (stepIndex >= totalSteps) {
        finishOperation(outcome);
        return;
      }
      activeOperation = model.advanceOperation(activeOperation);
      renderProgress(outcome, stepIndex);
    }, 520);
  }

  function exportPresets(presets) {
    const payload = {
      kind: 'optishade-preset-export',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      demoOnly: true,
      presets: presets.map(({ name, gameId, slot, author }) => ({ name, gameId, slot, author })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `optishade-demo-presets-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Preset export prepared', 'A JSON copy of the selected demo preset was saved locally.');
  }

  function openImportPreview(file) {
    if (!file) return;
    if (file.size > 65536) {
      showModal('File is too large', 'Preset JSON imports are limited to 64 KB in this demo.', '', '<button class="button primary" data-action="close-modal">Got it</button>');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try { parsed = JSON.parse(String(reader.result)); }
      catch {
        showModal('Could not read preset JSON', 'The selected file is not valid JSON. No file content was executed.', '', '<button class="button primary" data-action="close-modal">Close</button>');
        return;
      }
      const validation = model.validatePresetExport(parsed);
      if (!validation.valid) {
        showModal('Preset file not supported', validation.errors.join(' '), '', '<button class="button primary" data-action="close-modal">Close</button>');
        return;
      }
      const existing = new Set(state.presets.map((preset) => `${preset.gameId}:${preset.name.toLowerCase()}`));
      const duplicates = validation.presets.filter((preset) => existing.has(`${preset.gameId}:${preset.name.toLowerCase()}`));
      pendingPresets = validation.presets.filter((preset) => !existing.has(`${preset.gameId}:${preset.name.toLowerCase()}`));
      const body = `<div class="import-preview-list">${validation.presets.map((preset) => `<div class="import-preview-item"><span class="component-icon">▤</span><div><strong>${escapeHtml(preset.name)}</strong><small>${escapeHtml(model.getGame(preset.gameId).shortName)} · ${escapeHtml(preset.slot)}</small></div>${existing.has(`${preset.gameId}:${preset.name.toLowerCase()}`) ? badge('Duplicate', 'warn') : badge('Valid metadata', 'success')}</div>`).join('')}</div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>No content is executed</strong><p>This import reads bounded preset metadata only.</p></div></div>`;
      const actions = `<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="confirm-import" ${pendingPresets.length ? '' : 'disabled'}>Add ${pendingPresets.length} preset${pendingPresets.length === 1 ? '' : 's'} to demo</button>`;
      showModal('Review preset import', `${validation.presets.length} valid record${validation.presets.length === 1 ? '' : 's'}${duplicates.length ? ` · ${duplicates.length} duplicate${duplicates.length === 1 ? '' : 's'} will be skipped` : ''}.`, body, actions);
    };
    reader.onerror = () => showModal('Could not read file', 'The local file could not be read. No changes were made.', '', '<button class="button primary" data-action="close-modal">Close</button>');
    reader.readAsText(file.slice(0, 65536));
  }

  function renderAddonImportPreview() {
    const validation = model.validateAddonImport(pendingAddonFiles.addon64, pendingAddonFiles.addon32);
    const slot = (key, title, architecture) => {
      const file = pendingAddonFiles[key];
      return `<div class="import-slot"><div><strong>${title}</strong><small>${architecture} DLL</small><span>${file ? `${escapeHtml(file.name)} · ${formatBytes(file.size)}` : 'No file selected'}</span></div><button class="button secondary" data-action="choose-${key}">${file ? 'Replace file' : 'Choose file'}</button></div>`;
    };
    const issues = validation.errors.length ? `<div class="import-issues">${validation.errors.map((error) => `<p>${escapeHtml(error)}</p>`).join('')}</div>` : '';
    const entries = validation.entries.length ? `<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Metadata preview only</strong><p>${validation.entries.length} file name${validation.entries.length === 1 ? '' : 's'} will be saved to the demo profile. File contents are not read.</p></div></div>` : '';
    const actions = `<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="confirm-addon-import" ${validation.valid ? '' : 'disabled'}>Add to demo</button>`;
    showModal('Import your own add-ons', 'Pick the add-on files you downloaded.', `${slot('addon64', 'Addon64', '64-bit')}${slot('addon32', 'Addon32', '32-bit')}${issues}${entries}`, actions);
  }

  function openAddonImportPreview() {
    pendingAddonFiles = { addon64: null, addon32: null };
    renderAddonImportPreview();
  }

  function openFxImportPreview(files) {
    const validation = model.validateFxImport(Array.from(files || []));
    if (!validation.valid) {
      showModal('FX files not supported', validation.errors.join(' '), '<p>Use .fx, .fxh, or .zip files within the displayed size limit.</p>', '<button class="button primary" data-action="close-modal">Close</button>');
      return;
    }
    const existing = new Set(state.importedFxFiles.map((item) => item.fileName.toLowerCase()));
    const duplicates = validation.entries.filter((item) => existing.has(item.fileName.toLowerCase()));
    pendingFxFiles = validation.entries.filter((item) => !existing.has(item.fileName.toLowerCase()));
    const body = `<div class="import-preview-list">${validation.entries.map((item) => `<div class="import-preview-item"><span class="component-icon">✧</span><div><strong>${escapeHtml(item.fileName)}</strong><small>${escapeHtml(item.extension)} · ${formatBytes(item.bytes)}</small></div>${existing.has(item.fileName.toLowerCase()) ? badge('Already listed', 'warn') : badge('Name and size only', 'neutral')}</div>`).join('')}</div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>No FX content is read</strong><p>These entries only remember selected file names and sizes; the demo never loads or runs shader code.</p></div></div>`;
    const actions = `<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="confirm-fx-import" ${pendingFxFiles.length ? '' : 'disabled'}>Add ${pendingFxFiles.length} file${pendingFxFiles.length === 1 ? '' : 's'} to demo</button>`;
    showModal('Review FX import', `${validation.entries.length} file${validation.entries.length === 1 ? '' : 's'} selected${duplicates.length ? ` · ${duplicates.length} already listed` : ''}.`, body, actions);
  }

  function openTroubleshooterPreview() {
    activeSupportReport = null;
    const body = `<div class="diagnostic-form"><label class="setting-select"><span><strong>Issue area</strong><small>Choose what you want to describe.</small></span><select id="diagnosticType" class="select-control"><option value="installation">Installation</option><option value="component">Component</option><option value="image-effects">Image Effects</option><option value="performance">Performance</option><option value="other">Other</option></select></label><label class="diagnostic-text"><strong>What happened?</strong><textarea id="diagnosticSummary" class="select-control" maxlength="300" rows="3" placeholder="Describe the issue briefly"></textarea></label><fieldset class="diagnostic-sources"><legend>Review these synthetic report items</legend><label><input id="sourceLauncher" type="checkbox" checked> Launcher demo log · 1.3 KB</label><label><input id="sourceLedger" type="checkbox" checked> Component ledger summary · 620 B</label><label><input id="sourceDump" type="checkbox"> Crash dump example · optional fixture</label></fieldset></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Fixture data only</strong><p>No device logs or game files are read. Nothing is uploaded or sent, and the optional dump is only a synthetic report item.</p></div></div>`;
    showModal('Troubleshooter', 'Choose a problem and review the local report fields before export.', body, '<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="run-diagnostic">Build local report</button>');
  }

  function exportSampleReport() {
    if (!activeSupportReport || !byId('reportReviewed')?.checked) {
      toast('Review required', 'Review the report contents before exporting a local copy.');
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(activeSupportReport, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `optishade-local-report-${game().id}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Local report exported', 'The JSON contains reviewed synthetic metadata only.');
  }

  function showSearch() {
    const pages = model.NAVIGATION.flatMap((group) => group.items).filter((item) => cardView.pageShown(thisCard(), item.id)).map((item) => `<button class="search-result" data-page="${item.id}"><span>${escapeHtml(item.icon)}</span><strong>${escapeHtml(cardView.pageLabel(thisCard(), item))}</strong><small>${th('Launcher page')}</small></button>`).join('');
    showModal(t('Find a page'), t('Go straight to a page.'), `<label class="search-field modal-search"><span aria-hidden="true">⌕</span><input id="modalSearch" type="search" placeholder="${th('Try “Image Effects”')}" autocomplete="off"></label><div id="searchResults" class="search-results">${pages}</div>`, `<button class="button secondary" data-action="close-modal">${th('Close')}</button>`);
    byId('modalSearch').focus();
  }

  function showFxDetails(id) {
    const imported = state.importedFxFiles.find((entry) => entry.id === id);
    if (imported) {
      const body = `<div class="detail-grid"><div><span>Selected file</span><strong>${escapeHtml(imported.fileName)}</strong></div><div><span>File type</span><strong>${escapeHtml(imported.extension)}</strong></div><div><span>Size</span><strong>${formatBytes(imported.bytes)}</strong></div><div><span>Demo status</span><strong>Not installed</strong></div></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>File name and size only</strong><p>The launcher did not read the FX file contents, load the shader, or apply it to a game.</p></div></div>`;
      showModal(imported.fileName, 'Imported file metadata from the local demo profile.', body, '<button class="button secondary" data-action="close-modal">Close</button>');
      return;
    }
    const item = model.FX_PACKAGES.find((entry) => entry.id === id);
    if (!item) return;
    const files = item.files.map((file) => `<li><code>${escapeHtml(file)}</code>${file.endsWith('ColorMath.fxh') && item.conflict ? badge('Name collision fixture', 'warn') : ''}</li>`).join('');
    const installed = fxPackageInstalled(item.id);
    const body = `<div class="detail-grid"><div><span>Version</span><strong>${escapeHtml(item.version)}</strong></div><div><span>Provenance</span><strong>${escapeHtml(item.origin)}</strong></div><div><span>Creator</span><strong>${escapeHtml(item.author)}</strong></div><div><span>Install state</span><strong>${installed ? 'Installed for this local profile' : 'Not installed'}</strong></div></div><div class="hash-panel"><span>Fixture manifest SHA-256</span><code>${escapeHtml(item.digest)}</code><small>This digest is computed from a synthetic fixture identity, not a shader binary.</small></div><div class="file-panel"><strong>Declared fixture files</strong><ul>${files}</ul></div>`;
    showModal(item.name, 'Metadata inspection only. No shader source is opened, downloaded, or executed.', body, `<button class="button secondary" data-action="close-modal">Close</button>`);
  }

  function showComponentDetails(id) {
    const item = model.COMPONENTS.find((entry) => entry.id === id);
    if (!item) return;
    const included = item.includes ? `<div class="file-panel"><strong>Included with Core</strong><ul>${item.includes.map((name) => `<li><code>${escapeHtml(name)}</code></li>`).join('')}</ul></div>` : '';
    const receiptId = systemSnapshot?.receiptsByGame?.[game().id]?.[id];
    const fileBacked = usesFileBackedSandbox(game().id);
    const componentState = state.componentsByGame[game().id][id] || state.addonsByGame[game().id][id]
      ? (fileBacked ? 'Installed in isolated sandbox' : 'Installed in local sample')
      : item.unavailable ? 'Coming soon' : 'Available in local catalog';
    const ownership = fileBacked ? 'File-backed sandbox receipt' : 'Sample receipt';
    const summary = fileBacked
      ? '<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Synthetic package record</strong><p>The local sandbox exercises real file and receipt handling with fixture bytes. It does not establish support for the actual game.</p></div></div>'
      : '<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Synthetic package record</strong><p>This profile uses in-memory sample state. No game folder is accessed.</p></div></div>';
    const body = `<div class="detail-grid"><div><span>Component</span><strong>${escapeHtml(item.name)}</strong></div><div><span>Fixture version</span><strong>${escapeHtml(item.version)}</strong></div><div><span>Selected game</span><strong>${escapeHtml(game().shortName)}</strong></div><div><span>Local test state</span><strong>${escapeHtml(componentState)}</strong></div>${receiptId ? `<div class="detail-wide"><span>${ownership}</span><strong><code>${escapeHtml(receiptId)}</code></strong></div>` : ''}</div>${included}${summary}`;
    const actions = fileBacked && receiptId
      ? `<button class="button secondary" data-action="verify-component" data-id="${escapeHtml(id)}">Verify files</button><button class="button primary" data-action="preview-operation" data-kind="repair-component" data-id="${escapeHtml(id)}">Review repair</button><button class="button secondary" data-action="close-modal">Close</button>`
      : '<button class="button primary" data-action="close-modal">Close</button>';
    showModal(item.name, 'Component details from the local synthetic catalog.', body, actions);
  }

  async function verifyComponentFiles(componentId) {
    if (!window.optishadeBridge?.verifyComponentIntegrity) {
      toast('Verification unavailable', 'Open the local launcher to verify sandbox files.');
      return;
    }
    try {
      const response = await window.optishadeBridge.verifyComponentIntegrity({ gameId: state.selectedGameId, componentId });
      if (!response?.ok) throw new Error(response?.error || 'Component verification failed.');
      const result = response.result;
      const entries = (result.entries || []).map((entry) => `<li><code>${escapeHtml(entry.path)}</code> · ${escapeHtml(entry.status)}</li>`).join('') || '<li>No file entries are associated with this receipt.</li>';
      const body = `<div class="plan-summary"><div class="plan-summary-row"><span>Verification result</span><strong>${escapeHtml(result.status)}</strong></div><div class="plan-summary-row"><span>Ownership receipt</span><strong><code>${escapeHtml(result.receiptId)}</code></strong></div></div><div class="file-panel"><strong>Receipt-owned files</strong><ul class="operation-action-list">${entries}</ul></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Read-only check</strong><p>Only declared sandbox paths were checked. Modified or unrelated files are preserved.</p></div></div>`;
      const actions = `<button class="button secondary" data-action="close-modal">Close</button>${result.status === 'intact' ? '' : `<button class="button primary" data-action="preview-operation" data-kind="repair-component" data-id="${escapeHtml(componentId)}">Review repair plan</button>`}`;
      showModal('Component file verification', 'Hash comparison against the local ownership receipt.', body, actions);
    } catch (error) {
      showModal('Verification could not complete', escapeHtml(error.message || 'The local component could not be verified.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  async function inspectCorePackageForReview(sourceMode = 'download') {
    if (!window.optishadeBridge?.inspectCorePackage || !window.optishadeBridge?.getCorePackageFixture) {
      toast('Package acquisition unavailable', 'Open the local launcher to acquire a Core package.');
      return;
    }
    try {
      const response = sourceMode === 'import'
        ? await window.optishadeBridge.inspectCorePackage()
        : await window.optishadeBridge.getCorePackageFixture();
      if (response?.canceled) return;
      if (!response?.ok) throw new Error(response?.error || 'The selected Core package could not be inspected.');
      const report = response.report;
      const files = (report.files || []).map((file) => `<li><code>${escapeHtml(file.path)}</code><small>${escapeHtml(String(file.size))} bytes · SHA-256 ${escapeHtml(file.sha256)}</small></li>`).join('');
      const sourceNote = response.sourceKind === 'offline-synthetic-feed' ? 'This local demo uses an offline synthetic package feed; no internet download was made.' : 'The selected local package folder is read-only during inspection.';
      const body = `<div class="plan-summary"><div class="plan-summary-row"><span>Package</span><strong>${escapeHtml(report.displayName)} · ${escapeHtml(report.version)}</strong></div><div class="plan-summary-row"><span>Source folder</span><strong>${escapeHtml(report.sourceLabel)}</strong></div><div class="plan-summary-row"><span>Hash integrity</span><strong>${escapeHtml(report.integrity)}</strong></div><div class="plan-summary-row"><span>Authenticity</span><strong>Unverified · signature not checked</strong></div><div class="plan-summary-row"><span>Allowed use</span><strong>Local sandbox only</strong></div></div><div class="file-panel"><strong>Files that will be staged</strong><ul class="operation-action-list">${files}</ul></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Review the package source</strong><p>${escapeHtml(sourceNote)} Matching hashes confirm the files match this manifest. They do not confirm who created the package. The files will be staged inside the E: workspace and installed only into the isolated local sandbox.</p></div></div>`;
      const actions = `<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="stage-core-package" data-review-id="${escapeHtml(response.reviewId)}">Stage Core package</button>`;
      showModal('Review Core package', 'Core is acquired as a separate component package before it is installed.', body, actions);
    } catch (error) {
      showModal('Core package not acquired', escapeHtml(error.message || 'The package could not be inspected.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  async function stageCorePackage(reviewId) {
    if (!window.optishadeBridge?.stageCorePackage) return;
    try {
      const response = await window.optishadeBridge.stageCorePackage({ reviewId });
      if (!response?.ok) throw new Error(response?.error || 'The package could not be staged.');
      syncFromSystemSnapshot(response.snapshot);
      save();
      render();
      const destination = 'delete when work is complete/package-staging/msfs24/core';
      showModal('Core package acquired', 'The package was staged and rechecked. Core is still a separate install action.', `<div class="result-state success-result"><span>✓</span><div><strong>Ready for local sandbox install</strong><p>Package files are under <code>${escapeHtml(destination)}</code>. No game folder was accessed.</p></div></div>`, '<button class="button primary" data-action="close-modal">Done</button>');
    } catch (error) {
      showModal('Core package could not be staged', escapeHtml(error.message || 'The package could not be staged.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  async function selectGameFolder() {
    if (!window.optishadeBridge?.selectGameFolder) return;
    try {
      const response = await window.optishadeBridge.selectGameFolder();
      if (response?.canceled) return;
      if (!response?.ok) throw new Error(response?.error || 'The folder could not be selected.');
      systemSnapshot = { ...systemSnapshot, gamePreflight: response.snapshot };
      render();
      toast('Folder selected', 'No files were read. Review the exact path before requesting inspection.');
    } catch (error) {
      showModal('Folder not selected', escapeHtml(error.message || 'The folder could not be selected.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  function openGameBuildEvidenceForm() {
    const evidence = systemSnapshot?.gamePreflight?.buildEvidence;
    const storefrontPlaceholder = evidence?.storefront ? '' : '<option value="" disabled selected>Choose storefront</option>';
    const sourcePlaceholder = evidence?.source ? '' : '<option value="" disabled selected>Choose source</option>';
    const body = `<div class="form-grid"><label class="form-field">Installed version<input id="gameBuildVersion" class="select-control" maxlength="24" inputmode="decimal" placeholder="For example, 1.9.24.0" value="${escapeHtml(evidence?.version || '')}" required></label><label class="form-field">Storefront<select id="gameBuildStorefront" class="select-control" required>${storefrontPlaceholder}<option value="steam" ${evidence?.storefront === 'steam' ? 'selected' : ''}>Steam</option><option value="microsoft-store" ${evidence?.storefront === 'microsoft-store' ? 'selected' : ''}>Microsoft Store</option><option value="xbox-app" ${evidence?.storefront === 'xbox-app' ? 'selected' : ''}>Xbox app</option><option value="other" ${evidence?.storefront === 'other' ? 'selected' : ''}>Other / unsure</option></select></label><label class="form-field full-field">Where did you read the version?<select id="gameBuildSource" class="select-control" required>${sourcePlaceholder}<option value="in-game-about" ${evidence?.source === 'in-game-about' ? 'selected' : ''}>Simulator About screen</option><option value="store-library" ${evidence?.source === 'store-library' ? 'selected' : ''}>Store library details</option><option value="user-note" ${evidence?.source === 'user-note' ? 'selected' : ''}>Other / not checked</option></select></label></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Local note only</strong><p>This is user-entered and remains unverified. It is kept in memory for this session; no game files are opened or read.</p></div></div>`;
    showModal('Record simulator build details', 'Enter the version you can see in the simulator or storefront.', body, '<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="save-game-build">Save details</button>');
  }

  async function saveGameBuildEvidence() {
    if (!window.optishadeBridge?.recordGameBuildEvidence) return;
    try {
      const response = await window.optishadeBridge.recordGameBuildEvidence({
        version: byId('gameBuildVersion')?.value || '',
        storefront: byId('gameBuildStorefront')?.value || '',
        source: byId('gameBuildSource')?.value || '',
      });
      if (!response?.ok) throw new Error(response?.error || 'Build details could not be saved.');
      systemSnapshot = { ...systemSnapshot, gamePreflight: response.snapshot };
      closeModal();
      render();
      toast('Build details recorded', 'User-provided only; this does not unlock installation.');
    } catch (error) {
      showModal('Build details not saved', escapeHtml(error.message || 'Check the version and try again.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  function reviewGameFolderInspection() {
    const selectedPath = systemSnapshot?.gamePreflight?.selectedPath;
    if (!selectedPath) return;
    const body = `<div class="preflight-selected"><small>Exact selected package root</small><code>${escapeHtml(selectedPath)}</code></div><div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Read-only inspection scope</strong><p>Only direct package names and entry types will be listed. The inspection will not recurse into packages, read file contents, or write to the selected folder.</p></div></div>`;
    showModal('Inspect selected package root?', 'Confirm this bounded, read-only Community2024 check.', body, '<button class="button secondary" data-action="close-modal">Cancel</button><button class="button primary" data-action="inspect-game-folder">Inspect package root — read-only</button>');
  }

  async function inspectGameFolder() {
    if (!window.optishadeBridge?.inspectSelectedGameFolder) return;
    try {
      const response = await window.optishadeBridge.inspectSelectedGameFolder();
      if (!response?.ok) throw new Error(response?.error || 'The selected package root could not be inspected.');
      systemSnapshot = { ...systemSnapshot, gamePreflight: response.snapshot };
      closeModal();
      render();
      toast('Read-only check complete', 'The report lists direct package names only. No files were changed.');
    } catch (error) {
      showModal('Inspection stopped', escapeHtml(error.message || 'The selected package root could not be inspected safely.'), '', '<button class="button primary" data-action="close-modal">Close</button>');
    }
  }

  async function clearGameFolderSelection() {
    if (!window.optishadeBridge?.clearGameFolderSelection) return;
    try {
      const response = await window.optishadeBridge.clearGameFolderSelection();
      systemSnapshot = { ...systemSnapshot, gamePreflight: response.snapshot };
      render();
    } catch (error) {
      toast('Selection not cleared', error.message || 'The in-memory folder selection remains.');
    }
  }

  async function runFixtureDiagnostic() {
    const selectedSources = [];
    if (byId('sourceLauncher')?.checked) selectedSources.push('launcher-demo');
    if (byId('sourceLedger')?.checked) selectedSources.push('component-ledger');
    if (byId('sourceDump')?.checked) selectedSources.push('crash-dump-demo');
    if (!window.optishadeBridge?.runTroubleshooter) {
      toast('Troubleshooter unavailable', 'Open the Electron local demo to build a fixture report.');
      return;
    }
    let result;
    try {
      result = await window.optishadeBridge.runTroubleshooter({
        gameId: state.selectedGameId,
        issueType: byId('diagnosticType')?.value,
        summary: byId('diagnosticSummary')?.value || '',
        selectedSources,
        includeCrashDump: Boolean(byId('sourceDump')?.checked),
      });
    } catch (error) {
      toast('Could not build report', error.message || 'The local diagnostic request failed.');
      return;
    }
    if (!result?.ok) {
      toast('Could not build report', result?.error || 'The local diagnostic request failed.');
      return;
    }
    activeSupportReport = result.report;
    renderTroubleshooterReport(activeSupportReport);
  }

  function renderTroubleshooterReport(report) {
    const findings = report.findings.map((item) => `<div class="finding-row"><span class="finding-icon ${item.status === 'unknown' ? 'unknown' : 'neutral'}">${item.status === 'unknown' ? '?' : '•'}</span><div><strong>${escapeHtml(item.id.replaceAll('-', ' '))}</strong><p>${escapeHtml(item.detail)}</p></div>${badge(escapeHtml(item.status), 'neutral')}</div>`).join('');
    const sources = report.selectedSources.length ? report.selectedSources.map((item) => `<div class="import-preview-item"><span class="component-icon">◷</span><div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.source)} · ${formatBytes(item.sizeBytes)} · content not read</small></div>${badge('Metadata only', 'neutral')}</div>`).join('') : '<p class="empty-copy">No report items selected.</p>';
    const reportId = report.reportId ? `<div class="report-id-row"><input id="reportIdValue" class="select-control" readonly value="${escapeHtml(report.reportId)}"><button class="button secondary" data-action="copy-report-id">Copy id</button></div><p class="settings-note">Local reference only. No report was sent.</p>` : '';
    const body = `<div class="finding-list">${findings}</div><div class="file-panel"><strong>Selected report items</strong><div class="import-preview-list">${sources}</div></div><div class="report-summary"><strong>Issue summary</strong><p>${escapeHtml(report.summary || 'No issue description provided.')}</p><small>Redactions applied: ${report.redactions.map(escapeHtml).join(', ')}</small></div>${report.crashDumpIncluded ? '<div class="notice-card compact-notice"><span class="notice-icon">ⓘ</span><div><strong>Optional dump fixture selected</strong><p>This is a zero-byte synthetic marker. No crash dump was collected.</p></div></div>' : ''}<label class="report-review"><input id="reportReviewed" type="checkbox"> I reviewed the selected fields and redactions.</label>${reportId}`;
    const actions = report.reportId
      ? '<button class="button secondary" data-action="close-modal">Close</button><button class="button primary" data-action="export-report">Export reviewed JSON</button>'
      : '<button class="button secondary" data-action="close-modal">Close</button><button class="button secondary" data-action="export-report">Export reviewed JSON</button><button class="button primary" data-action="create-report-id">Create local report id</button>';
    showModal('Review diagnostic report', 'Everything shown here is synthetic. The report remains on this device until you export it.', body, actions);
  }

  async function makeLocalReportId() {
    if (!activeSupportReport || !byId('reportReviewed')?.checked) {
      toast('Review required', 'Confirm that you reviewed the report and redactions first.');
      return;
    }
    let result;
    try {
      result = await window.optishadeBridge?.createReportId({ report: activeSupportReport, userReviewed: true });
    } catch (error) {
      toast('Could not create local id', error.message || 'The local report request failed.');
      return;
    }
    if (!result?.ok) {
      toast('Could not create local id', result?.error || 'The local report request failed.');
      return;
    }
    activeSupportReport = result.report;
    renderTroubleshooterReport(activeSupportReport);
  }

  async function copyLocalReportId() {
    const value = activeSupportReport?.reportId;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast('Report id copied', 'The local reference id is on your clipboard.');
    } catch {
      const input = byId('reportIdValue');
      input?.select();
      document.execCommand('copy');
      toast('Report id selected', 'Copy the selected local reference id.');
    }
  }

  function addActivity(title, detail) {
    state.activity.unshift({ id: `activity-${Date.now()}`, title, detail, ago: 'Just now' });
    state.activity = state.activity.slice(0, 30);
    save();
  }

  function resetDemo() {
    showModal('Reset local demo?', 'This restores the initial synthetic collection and appearance. It does not change game or system files.', '<div class="notice-card compact-notice"><span class="notice-icon">↶</span><div><strong>Your demo choices will be cleared</strong><p>This action only changes local renderer state.</p></div></div>', '<button class="button secondary" data-action="close-modal">Keep demo</button><button class="button danger" data-action="confirm-reset">Reset demo data</button>');
  }

  function changeTheme(theme) {
    if (!model.THEMES.includes(theme)) return;
    state.settings.theme = theme;
    save();
    render();
    const names = { graphite: t('Graphite'), plum: t('Plum'), pearl: t('Pearl'), airborne: 'AirborneGeek' };
    toast(t('Theme changed'), t('You\'re now using {theme}.', { theme: names[theme] || `${theme.charAt(0).toUpperCase()}${theme.slice(1)}` }));
  }

  // Own add-on files, picked with the button or dropped on the page: checked, kept, then offered for the game.
  function addedOwnAddons(result, target) {
    if (!result?.ok) { toast(t('Couldn\'t add the add-on'), result?.error || ''); return; }
    if (result.cancelled) return;
    forgetComponents();
    render();
    if (result.refused.length) showModal(result.added.length ? t('Some files weren\'t added') : t('Couldn\'t add that file'), t('Each file is checked first.'), `<div class="game-attention">${result.refused.map((item) => `<p>${escapeHtml(item.reason)}</p>`).join('')}</div>`, closeButton());
    const current = target ? libraryGame(target) : null;
    const fits = result.added.filter((item) => item.bitness === (current?.plan?.bitness === 32 ? 32 : 64));
    if (!result.refused.length && current?.installed && current.installed.imageEffects !== false && !current.installed.sharedEffects && fits.length) void openInstallReview(target, { ownAddons: [...new Set([...(current.installed.ownAddons || []), ...fits.map((item) => item.file)])] });
    else if (result.added.length && !result.refused.length) toast(result.added.length === 1 ? t('Add-on saved') : tn('{count} add-on saved', '{count} add-ons saved', result.added.length), t('Add it to a game with its Add button.'));
    void findUpdates();
  }

  // Dropping add-on files: wherever the "Your own add-ons" card is on screen, the window takes .addon64/.addon32 files.
  const dropCard = () => document.querySelector('.own-addons');
  const draggingFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  let dragDepth = 0;
  document.addEventListener('dragenter', (event) => {
    if (!draggingFiles(event) || !dropCard()) return;
    dragDepth += 1;
    dropCard().classList.add('is-dropping');
  });
  document.addEventListener('dragover', (event) => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = dropCard() && !modalState.busy ? 'copy' : 'none';
  });
  document.addEventListener('dragleave', (event) => {
    if (!draggingFiles(event) || !dropCard()) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropCard().classList.remove('is-dropping');
  });
  document.addEventListener('drop', (event) => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    const card = dropCard();
    if (!card || modalState.busy) return;
    card.classList.remove('is-dropping');
    const files = event.dataTransfer.files;
    if (!files?.length) return;
    const target = card.querySelector('[data-action="own-addon-import"]')?.dataset.id || null;
    const paths = Array.from(files).slice(0, 20).map((file) => window.optishadeBridge.pathForDroppedFile(file)).filter(Boolean);
    if (!paths.length) { toast(t('Couldn\'t add the add-on'), t('That file couldn\'t be read. Try Add a file… instead.')); return; }
    void window.optishadeBridge.addOwnAddonPaths(paths).then((result) => addedOwnAddons(result, target));
  });

  document.addEventListener('click', (event) => {
    const pageButton = event.target.closest('[data-page]');
    if (pageButton) {
      const targetPage = pageButton.dataset.page;
      if (modalState.busy) return;
      if (byId('modal').open) closeModal();
      openGameId = null;
      if (targetPage === 'library') libraryFilter = pageButton.dataset.filter || 'all';
      setPage(targetPage);
      if (targetPage === 'components') void refreshComponents();
      return;
    }

    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;
    const { action, id, kind, outcome } = actionButton.dataset;

    switch (action) {
      case 'focus-search': showSearch(); break;
      case 'toggle-theme': changeTheme(state.settings.theme === 'graphite' ? 'plum' : 'graphite'); break;
      case 'select-game':
        if (model.GAMES.some((item) => item.id === id)) {
          state.selectedGameId = id;
          save();
          render();
          toast('Demo game selected', `Now viewing ${game().shortName}.`);
        }
        break;
      case 'preview-operation': void previewOperation(kind, id); break;
      case 'library-scan': scanLibrary(); break;
      case 'library-add': void runLibraryAction(() => window.optishadeBridge.addGame(), t('Couldn\'t add that game')); break;
      case 'library-choose-exe': void openExeChooser(id); break;
      case 'library-browse-exe': closeModal(); void runLibraryAction(() => window.optishadeBridge.chooseGameExecutable(id), t('Couldn\'t use that EXE')); break;
      case 'exe-pick': closeModal(); void runLibraryAction(() => window.optishadeBridge.setGameExecutable(id, Number(actionButton.dataset.index)), t('Couldn\'t use that EXE')); break;
      case 'library-hide':
        void runLibraryAction(async () => {
          const result = await window.optishadeBridge.hideGame(id);
          if (result?.ok) toast(t('Game hidden'), t('To bring it back, open Hidden games at the bottom of the Library.'));
          return result;
        }, t('Couldn\'t hide that game'));
        break;
      case 'library-show': void runLibraryAction(() => window.optishadeBridge.showGame(id), t('Couldn\'t show that game')); break;
      case 'library-select': selectLibraryGame(id); break;
      case 'install-review': void openInstallReview(id); break;
      case 'look-remove': void reviewLookChange(actionButton.dataset.gameId, id, false); break;
      case 'look-add': void reviewLookChange(actionButton.dataset.gameId, id, true); break;
      case 'look-confirm': applyLookChange(actionButton); break;
      case 'look-link': void openLookLink(id, actionButton.dataset.link); break;
      case 'support-run': void runTroubleshooterReport(); break;
      case 'support-send-logs':
        showModal(t('Send your logs'), t('They go to OptiShade\'s private diagnostics service, where only the OptiShade team can see them.'),
          `<label class="logs-field"><span>${th('What happened?')}</span><textarea id="logsDescription" rows="6" maxlength="12000" placeholder="${th('What you were doing, what you expected, and what happened instead.')}"></textarea></label>
           <p class="logs-warning" id="logsWarning" role="alert" hidden></p>
           <label class="logs-check"><input type="checkbox" id="logsDumps"><span><strong>${th('Include crash dumps')}</strong><small>${th('The game\'s newest crash dumps from the last two weeks (up to 64 MB). They can contain parts of the game\'s memory.')}</small></span></label>
           <p class="install-footnote">${th('It holds the Troubleshooter report, OptiShade\'s logs, your PC summary, your settings and what you wrote. Your Windows user folder shows as %USERPROFILE%.')}</p>`,
          `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="support-send-direct">${th('Send to the OptiShade team')}</button>`);
        break;
      case 'tonemapper-licence': void window.optishadeBridge.openToneMapperLicence?.(); break;
      case 'support-send-suggestion': {
        const text = (byId('suggestionText')?.value || '').trim();
        const warning = byId('suggestionWarning');
        if (text.length < 10) {
          if (warning) { warning.textContent = t('Please write a little more, so the team knows what you have in mind.'); warning.hidden = false; }
          byId('suggestionText')?.focus();
          break;
        }
        if (warning) warning.hidden = true;
        actionButton.disabled = true;
        void window.optishadeBridge.sendSuggestion(text).then((result) => {
          actionButton.disabled = false;
          if (!result?.ok) { toast(t('Your suggestion wasn\'t sent'), result?.error || t('Something went wrong.')); return; }
          const box = byId('suggestionText');
          if (box) box.value = '';
          toast(t('Thanks for your suggestion'), t('The OptiShade team has it.'));
        });
        break;
      }
      case 'support-send-direct': {
        if (!logsDescribed()) break;
        const description = byId('logsDescription')?.value || '';
        const includeDumps = Boolean(byId('logsDumps')?.checked);
        showModal(t('Sending your logs…'), t('Keep OptiShade open until it\'s done.'), `<p class="install-footnote" id="uploadProgress">${th('Checking your games and gathering the logs.')}</p>`, '');
        void window.optishadeBridge.sendLogsDirect(description, includeDumps).then((result) => {
          if (!result?.ok) { showModal(t('Your logs weren\'t sent'), result?.error || t('Something went wrong.'), `<p class="install-footnote">${th('Nothing is lost: try again later, and it carries on where it stopped.')}</p>`, `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="support-upload">${th('Try again')}</button>`); return; }
          showModal(t('Logs sent'), t('The OptiShade team has them. Quote this number if you talk to us about it.'), `<p class="report-id"><strong>${escapeHtml(result.reportId)}</strong></p>`, closeButton());
        });
        break;
      }
      case 'support-upload':
        showModal(t('Sending your logs…'), t('Keep OptiShade open until it\'s done.'), `<p class="install-footnote" id="uploadProgress">${th('Checking the zip…')}</p>`, '');
        void window.optishadeBridge.uploadLogs().then((result) => {
          if (!result?.ok) { showModal(t('Your logs weren\'t sent'), result?.error || t('Something went wrong.'), `<p class="install-footnote">${th('Nothing is lost: try again later, and it carries on where it stopped.')}</p>`, `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="support-upload">${th('Try again')}</button>`); return; }
          showModal(t('Logs sent'), t('The OptiShade team has them. Quote this number if you talk to us about it.'), `<p class="report-id"><strong>${escapeHtml(result.reportId)}</strong></p>`, closeButton());
        });
        break;
      case 'support-open-discord': void window.optishadeBridge.openDiscord(); break;
      case 'open-support': void window.optishadeBridge?.openSupportPage?.(); break;
      case 'open-discord': void window.optishadeBridge?.openDiscord?.(); break;
      case 'language-reset': void changeLanguage('en'); break;
      case 'cleanup-rescan': cleanupState = { ...cleanupState, result: null }; void loadCleanup(); break;
      case 'cleanup-run': confirmCleanup(); break;
      case 'cleanup-all':
        confirmCleanup((cleanupState.items || []).filter((item) => item.files).map((item) => item.id));
        break;
      case 'performance-refresh': void loadPerformance(); break;
      case 'cleanup-confirm': void runCleanup(); break;
      case 'message-link': void window.optishadeBridge?.openMessageLink?.(id).then((result) => { if (result && !result.ok) toast(t('Couldn\'t open the link'), result.error); }); break;
      case 'support-open-reports': void openSupportReports(); break;
      case 'effects-open-folder': void openEffectsFolder(id, actionButton.dataset.folder); break;
      case 'install-apply': applyInstall(id, actionButton.dataset.fingerprint, actionButton.dataset.choice); break;
      case 'addon-change': {
        const include = actionButton.dataset.include === '1';
        const addon = actionButton.dataset.addon;
        const known = ['glassFix', 'atmosphere', 'toneMapper', 'imageEffects', 'nvidia', 'optimfg', 'upscalers', 'dlss5', 'xplane'];
        const options = known.includes(addon) ? { [addon]: include } : {};
        void openInstallReview(id, options);
        break;
      }
      case 'keys-change': keysState.capturing = keysState.capturing === id ? null : id; render(); break;
      case 'keys-clear': if (keysState.draft) { keysState.draft[id] = null; render(); } break;
      case 'keys-reload': void loadShortcuts(keysState.gameId); break;
      case 'keys-defaults':
        if (keysState.saved) {
          keysState.draft = { menu: keysState.saved.installed, recovery: { vk: 0x4f, ctrl: true, shift: true, alt: false }, snapshot: null, lookSwap: null, neural: null, frameGen: null, fps: null, fpsCycle: null, navigation: null };
          keysState.capturing = null;
          render();
        }
        break;
      case 'keys-save': {
        const gameId = keysState.gameId;
        void window.optishadeBridge.saveShortcuts(gameId, keysState.draft).then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t save your keys'), result?.error || t('Something went wrong.')); return; }
          keysState = { ...keysState, saved: result.shortcuts, draft: structuredClone(result.shortcuts.keys) };
          toast(t('Keys saved'), t('They take effect next time the game starts.'));
          render();
        });
        break;
      }
      case 'keys-snapshots': setPage('gallery'); break;
      case 'effects-find': void openEffectFinder(id); break;
      case 'effects-fetch': void fetchMissingEffects(id); break;
      case 'effects-import-looks':
      case 'effects-import-fx': {
        const looks = action === 'effects-import-looks';
        void (looks ? window.optishadeBridge.importLooks(id) : window.optishadeBridge.importEffects(id)).then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t add them'), result?.error || t('Something went wrong.')); return; }
          if (!result.added.length) { toast(t('Nothing added'), looks ? t('Pick look files (.ini) that use effects.') : t('Pick .fx files, textures or a zip of them.')); return; }
          toast(looks ? t('Looks added') : t('Added to your effects library'), `${tn('{count} file added.', '{count} files added.', result.added.length)} ${looks ? t('Checking for effects they need…') : t('Every game with Image Effects can use them.')}`);
          forgetEffectsInventory();
          render();
          // A look that needs effects this PC doesn't have: offer just those, straight away.
          if (looks) void openEffectFinder(id);
        });
        break;
      }
      case 'install-packs-needed':
      case 'install-packs-all': {
        // Every pack box at once (the ones a look needs stay ticked), then the review again.
        const all = action === 'install-packs-all';
        for (const box of document.querySelectorAll('input[data-install-pack]')) if (!box.disabled) box.checked = all;
        void openInstallReview(id, { ...installChoicesFromReview(), effectsChoice: actionButton.dataset.choice || undefined });
        break;
      }
      case 'packs-needed':
      case 'packs-all':
        void (async () => {
          const wanted = (packsState.list || []).filter((pack) => !pack.inLibrary && !pack.found && (action === 'packs-all' || pack.usedBy.length));
          for (const pack of wanted) {
            packsState.busy = pack.id;
            render();
            const result = await window.optishadeBridge.addPack(pack.id).catch((error) => ({ ok: false, error: error.message }));
            if (!result?.ok) { toast(t('Couldn\'t add the pack'), result?.error || t('Something went wrong.')); break; }
          }
          forgetEffectsInventory();
          packsState = { list: null, busy: null, loading: false };
          render();
        })();
        break;
      case 'packs-unused': {
        const unused = (packsState.list || []).filter((pack) => pack.inLibrary && !pack.usedBy.length && pack.id !== 'standard');
        showModal(t('Remove packs no look uses?'), unused.map((pack) => pack.name).join(', '),
          `<p class="install-footnote">${th('They leave your effects library, so no game has them. Your looks don\'t use them, and you can add them again any time.')}</p>`,
          `<button class="button secondary" data-action="close-modal">${th('Keep them')}</button><button class="button primary" data-action="packs-unused-run">${th('Remove')}</button>`);
        break;
      }
      case 'packs-unused-run':
        closeModal();
        void (async () => {
          for (const pack of (packsState.list || []).filter((one) => one.inLibrary && !one.usedBy.length && one.id !== 'standard')) {
            const result = await window.optishadeBridge.removePack(pack.id).catch((error) => ({ ok: false, error: error.message }));
            if (!result?.ok) { toast(t('Couldn\'t remove the pack'), result?.error || t('Something went wrong.')); break; }
          }
          forgetEffectsInventory();
          packsState = { list: null, busy: null, loading: false };
          render();
        })();
        break;
      case 'fx-get-missing':
        // Effects this game's looks use and the PC doesn't have: removed ones back from their packs, the packs the
        // looks need, then the free collections OptiShade knows for anything left.
        void (async () => {
          const restored = await window.optishadeBridge.restoreNeededEffects(id).catch(() => null);
          for (const pack of (packsState.list || []).filter((one) => !one.inLibrary && !one.found && one.usedBy.length)) {
            const result = await window.optishadeBridge.addPack(pack.id).catch((error) => ({ ok: false, error: error.message }));
            if (!result?.ok) { toast(t('Couldn\'t add the pack'), result?.error || t('Something went wrong.')); break; }
          }
          if (restored?.ok && restored.restored) toast(t('Effects put back'), tn('{count} effect file you removed is back, because a look uses it.', '{count} effect files you removed are back, because looks use them.', restored.restored));
          forgetEffectsInventory();
          packsState = { list: null, busy: null, loading: false };
          await openEffectFinder(id);
        })();
        break;
      case 'fx-remove-unused':
        void window.optishadeBridge.unusedEffects().then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t look for unused effects'), result?.error || t('Something went wrong.')); return; }
          if (!result.unused.length) { showModal(t('Nothing to remove'), t('Every effect file in your library is used by a look.'), '', closeButton()); return; }
          const byPack = new Map();
          for (const item of result.unused) byPack.set(item.packName, [...(byPack.get(item.packName) || []), item.file]);
          showModal(tn('Remove {count} unused effect file?', 'Remove {count} unused effect files?', result.unused.length), t('No look in any of your games uses them.'),
            `<ul class="fx-rows">${[...byPack].map(([pack, files]) => `<li class="fx-list-row"><div><strong>${escapeHtml(pack)}</strong><small>${escapeHtml(files.join(', '))}</small></div></li>`).join('')}</ul><p class="install-footnote">${th('They stay out of your library until you add their pack again or a look needs them (Download missing FX).')}</p>`,
            `<button class="button secondary" data-action="close-modal">${th('Keep them')}</button><button class="button primary" data-action="fx-remove-unused-run">${th('Remove')}</button>`);
        });
        break;
      case 'fx-remove-unused-run':
        closeModal();
        void window.optishadeBridge.removeUnusedEffects().then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t remove them'), result?.error || t('Something went wrong.')); return; }
          toast(t('Unused effects removed'), tn('{count} effect file removed.', '{count} effect files removed.', result.removed));
          forgetEffectsInventory();
          packsState = { list: null, busy: null, loading: false };
          render();
        });
        break;
      case 'fx-remove-lib': {
        const file = actionButton.dataset.file;
        const usedBy = (currentInventory().data?.usedByLooks || []).find((item) => item.file.toLowerCase() === String(file).toLowerCase());
        showModal(t('Remove {file}?', { file }), usedBy ? t('Used by {looks}. Those looks lose this effect.', { looks: usedBy.looks.join(', ') }) : t('No look in this game uses it.'),
          `<p class="install-footnote">${th('It leaves your effects library, for every game, and stays out until you add its pack again or a look needs it (Download missing FX).')}</p>`,
          `<button class="button secondary" data-action="close-modal">${th('Keep it')}</button><button class="button primary" data-action="fx-remove-lib-run" data-pack="${escapeHtml(actionButton.dataset.pack)}" data-file="${escapeHtml(file)}">${th('Remove')}</button>`);
        break;
      }
      case 'fx-remove-lib-run':
        closeModal();
        void window.optishadeBridge.removeLibraryEffect(actionButton.dataset.pack, actionButton.dataset.file).then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t remove it'), result?.error || t('Something went wrong.')); return; }
          toast(t('Removed'), result.removed);
          forgetEffectsInventory();
          render();
        });
        break;
      case 'fx-remove-added': {
        const file = actionButton.dataset.file;
        const usedBy = (currentInventory().data?.usedByLooks || []).find((item) => item.file.toLowerCase() === String(file).toLowerCase());
        showModal(t('Remove {file}?', { file }), usedBy ? t('Used by {looks}. Those looks lose this effect.', { looks: usedBy.looks.join(', ') }) : t('No look in this game uses it.'),
          `<p class="install-footnote">${th('It goes to the Recycle Bin, so you can get it back from there.')}</p>`,
          `<button class="button secondary" data-action="close-modal">${th('Keep it')}</button><button class="button primary" data-action="fx-remove-added-run" data-id="${escapeHtml(id)}" data-file="${escapeHtml(file)}" data-folder="${escapeHtml(actionButton.dataset.folder || '')}">${th('Remove')}</button>`);
        break;
      }
      case 'fx-remove-added-run':
        closeModal();
        void window.optishadeBridge.removeAddedEffect(id, actionButton.dataset.file, actionButton.dataset.folder).then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t remove it'), result?.error || t('Something went wrong.')); return; }
          toast(t('Moved to the Recycle Bin'), result.removed);
          forgetEffectsInventory();
          render();
        });
        break;
      case 'effects-apply-packs': {
        const picks = [...document.querySelectorAll('input[data-pack-pick]')].filter((box) => box.checked).map((box) => box.dataset.packPick);
        void openInstallReview(id, { effectPacks: picks });
        break;
      }
      case 'dlss-versions-open':
        void window.optishadeBridge.listDlssVersions().then((result) => {
          if (!result?.ok) { toast(t('Couldn\u2019t list DLSS versions'), result?.error || ''); return; }
          const rows = result.versions.map((item) => `<button class="dlss-version-row ${item.tag === result.chosen ? 'is-selected' : ''}" data-action="dlss-version-use" data-id="${escapeHtml(item.tag)}"><strong>DLSS ${escapeHtml(item.version)}</strong><small>${escapeHtml(new Date(item.published).toLocaleDateString())}${item.pinned ? ` · ${th('recommended')}` : ''}${item.tag === result.chosen ? ` · ${th('in use')}` : ''}</small></button>`).join('');
          showModal(t('Choose a DLSS version'), t('Straight from NVIDIA. Games that are closed get it straight away.'), `<div class="dlss-version-list">${rows}</div><p class="install-footnote">${th('Each file is checked against NVIDIA\u2019s own record before it\u2019s saved. Files you added yourself still come first.')}</p>`, `<button class="button secondary" data-action="close-modal">${th('Close')}</button>`);
        });
        break;
      case 'dlss-version-use':
        showModal(t('Getting DLSS from NVIDIA…'), t('About 110 MB the first time.'), '<ul id="installSteps" class="install-steps"></ul>', '');
        installSteps = {};
        void window.optishadeBridge.useDlssVersion(id).then((result) => {
          closeModal();
          if (!result?.ok) { toast(t('Couldn\'t change the DLSS version'), result?.error || ''); return; }
          void offerSwap('dlss', t('DLSS {version} chosen', { version: result.tag.slice(1) }), t('Games with NVIDIA\u2019s DLSS files use it from now on.'));
        });
        break;
      case 'nvidia-own-add':
        if (byId('modal').open) closeModal();
        void window.optishadeBridge.addOwnDlssFiles().then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t add the DLSS files'), result?.error || ''); return; }
          if (result.cancelled) return;
          const added = result.added.map((item) => `${item.label}${item.version ? ` ${item.version}` : ''}`).join(', ');
          const refused = result.refused.map((item) => item.reason).join(' ');
          if (added) void offerSwap('dlss', t('Your DLSS files are added'), `${added}.${refused ? ` ${t('Not added: {reasons}', { reasons: refused })}` : ''}`);
          else toast(t('No DLSS files added'), refused);
          if (state.page === 'nvidia' && nvidiaState.gameId) void loadNvidiaDlss(nvidiaState.gameId);
        });
        break;
      case 'nvidia-own-remove':
        if (byId('modal').open) closeModal();
        void window.optishadeBridge.removeOwnDlssFile(actionButton.dataset.name).then(() => { if (state.page === 'nvidia' && nvidiaState.gameId) void loadNvidiaDlss(nvidiaState.gameId); return offerSwap('dlss', t('Back to NVIDIA\u2019s file'), t('No game was using yours.')); });
        break;
      case 'dlss5-add':
        if (byId('modal').open) closeModal();
        void window.optishadeBridge.addDlss5File().then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t add the DLSS 5 file'), result?.error || t('Something went wrong.')); return; }
          if (result.cancelled) return;
          void offerSwap('model', t('Your neural rendering model is added'), t('Any game you add it to uses it from now on.'));
        });
        break;
      case 'dlss5-remove':
        if (byId('modal').open) closeModal();
        void window.optishadeBridge.removeDlss5File().then(() => offerSwap('model', t('Back to OptiShade\u2019s model'), t('No game was using yours.')));
        break;
      case 'gallery-refresh': galleryState = { ...galleryState, games: null, list: null, error: null }; render(); break;
      case 'gallery-game': void loadGalleryGame(id); break;
      case 'gallery-folder': void window.optishadeBridge.galleryShow(id).then((r) => { if (!r?.ok) toast(t('No snapshots yet'), r?.error || ''); }); break;
      case 'gallery-view': {
        const name = actionButton.dataset.name;
        void window.optishadeBridge.galleryView(id, name).then((result) => {
          if (!result?.ok) { toast(t('Couldn\u2019t open that snapshot'), result?.error || ''); return; }
          const view = galleryView.viewer(id, result);
          showModal(name, t('Snapshot'), view.body, view.actions);
        });
        break;
      }
      case 'gallery-open': void window.optishadeBridge.galleryOpen(id, actionButton.dataset.name); break;
      case 'gallery-copy':
        void window.optishadeBridge.galleryCopy(id, actionButton.dataset.name).then((result) => toast(result?.ok ? t('Snapshot now copied to clipboard') : t('Couldn\'t copy the picture'), result?.ok ? t('Paste it where you want to share it.') : result?.error || t('Something went wrong.')));
        break;
      case 'gallery-show': void window.optishadeBridge.galleryShow(id, actionButton.dataset.name); break;
      case 'gallery-recycle': {
        const name = actionButton.dataset.name;
        showModal(t('Move this snapshot to the Recycle Bin?'), name, `<p class="install-footnote">${th('You can restore it from the Recycle Bin.')}</p>`,
          `<button class="button secondary" data-action="close-modal">${th('Keep it')}</button><button class="button primary" data-action="gallery-recycle-confirm" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name)}">${th('Move to Recycle Bin')}</button>`);
        break;
      }
      case 'gallery-recycle-confirm':
        void window.optishadeBridge.galleryRecycle(id, actionButton.dataset.name).then((r) => {
          closeModal();
          if (!r?.ok) { toast(t('Couldn\'t move it'), r?.error || ''); return; }
          toast(t('Moved to the Recycle Bin'), actionButton.dataset.name);
          galleryState.games = null;
          render();
        });
        break;
      case 'system-recheck':
        void window.optishadeBridge.recheckSystem().then((result) => {
          if (!result?.ok) { toast(t('Couldn\u2019t check your PC'), result?.error || ''); return; }
          realLibrary = result.library;
          toast(t('PC checked'), t('Installs now use what it found.'));
          render();
        });
        break;
      case 'updates-check':
        updatesState.busy = true; render();
        void window.optishadeBridge.checkUpdates().then((result) => {
          updatesState.busy = false;
          forgetComponents();
          if (!result?.ok) toast(t('Couldn\u2019t check for updates'), result?.error || '');
          else { updatesFound = { app: result.app, games: result.games, count: result.count }; if (!result.count) toast(t('Nothing to update'), t('You\'re up to date.')); }
          void loadUpdates();
        });
        break;
      case 'component-download': void changeComponent(id, false).then((ok) => { if (ok && state.page === 'components' && !byId('modal').open) offerInstall(id); }); break;
      case 'components-for-game':
        componentGameId = id;
        storage.setItem('optishade.components.game', id);
        componentPicks.clear();
        openGameId = null;
        setPage('components');
        void refreshComponents();
        break;
      case 'addons-for-game':
        addonGameId = id;
        storage.setItem('optishade.addons.game', id);
        openGameId = null;
        setPage('addons');
        break;
      case 'component-into-game': changeInGame([id], true); break;
      case 'component-out-of-game': changeInGame([id], false); break;
      case 'component-picked-install': changeInGame(componentsView.pickedParts(componentsData.data, componentGameId, componentPicks).install, true); break;
      case 'component-picked-remove': changeInGame(componentsView.pickedParts(componentsData.data, componentGameId, componentPicks).remove, false); break;
      case 'component-tick-none': componentPicks.clear(); render(); break;
      case 'component-tick-all': {
        const game = componentsView.chosenGame(componentsData.data, componentGameId);
        for (const one of componentsView.ORDER) if (componentsView.inGame(componentsData.data, game, one)?.can) componentPicks.add(one);
        render();
        break;
      }
      case 'component-download-all':
        // Every component missing on this PC, one after another. Stops at the first failure.
        void (async () => {
          for (const item of componentsView.storeFor(componentsData.data, thisCard()).filter((one) => (one.state === 'missing' || one.state === 'problem') && one.downloadable !== false)) {
            if (!await changeComponent(item.id, false)) return;
            // Ticked for the chosen game, so installing them is one press away.
            const game = componentsData.data && componentsView.chosenGame(componentsData.data, componentGameId);
            if (game && componentsView.inGame(componentsData.data, game, item.id)?.can) componentPicks.add(item.id);
          }
          render();
        })();
        break;
      case 'component-update-all':
        void (async () => {
          for (const item of (componentsData.data?.store || []).filter((one) => one.state === 'update')) if (!await changeComponent(item.id, false)) break;
        })();
        break;
      case 'component-options':
        showModal(componentsView.libraryName(id), id === 'nvidia' ? t('You pick DLSS versions for each game in Driver settings.') : t('These apply to every game. Games that are closed get changes straight away.'), `<div class="component-options">${componentsView.optionsOf(componentsData.data, id)}</div>`, closeButton());
        break;
      case 'component-remove': {
        const text = componentsView.removeText(componentsData.data, id);
        showModal(text.title, text.what, `<p class="install-footnote">${escapeHtml(text.games)}</p>`, `<button class="button secondary" data-action="close-modal">${th('Keep it')}</button><button class="button primary" data-action="component-remove-run" data-id="${escapeHtml(id)}">${th('Delete download')}</button>`);
        break;
      }
      case 'component-remove-run': closeModal(); void changeComponent(id, true); break;
      case 'updates-all': void reviewAllUpdates(null); break;
      case 'updates-everything': void updateEverything(); break;
      case 'updates-game': void reviewAllUpdates([id]); break;
      case 'updates-all-apply': {
        const picks = [...document.querySelectorAll('input[data-update-game]')].filter((box) => box.checked).map((box) => ({ id: box.dataset.updateGame, fingerprint: box.dataset.fingerprint }));
        if (!picks.length) { toast(t('Nothing ticked'), t('Tick a game to update.')); break; }
        installSteps = {};
        showModal(t('Updating your games…'), t('Working on it. Keep them closed.'), '<ul id="installSteps" class="install-steps"></ul><div class="progress-track"><span class="progress-fill"></span></div>', '', { busy: true });
        void window.optishadeBridge.applyUpdates(picks).then((result) => {
          if (!result?.ok) { showModal(t('Couldn\'t update'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
          showResults(t('Your games are updated'), result);
        });
        break;
      }
      case 'swap-later': closeModal(); render(); void findUpdates(); break;
      case 'swap-run': {
        const picks = [...document.querySelectorAll('input[data-swap-game]')].filter((box) => box.checked).map((box) => box.dataset.swapGame);
        if (!picks.length) { closeModal(); void findUpdates(); break; }
        installSteps = {};
        showModal(t('Adding it to your games…'), t('Working on it. Keep them closed.'), '<ul id="installSteps" class="install-steps"></ul><div class="progress-track"><span class="progress-fill"></span></div>', '', { busy: true });
        void window.optishadeBridge.applySwap(id, picks).then((result) => {
          if (!result?.ok) { showModal(t('Couldn\'t add it'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
          showResults(t('Done'), result, t('It\'s in these games now.'));
        });
        break;
      }
      case 'uninstall-all':
        void window.optishadeBridge.reviewUninstallAll().then((result) => {
          if (!result?.ok) { toast(t('Can\'t do that now'), result?.error || ''); return; }
          if (!result.games.length) { toast(t('Nothing to remove'), t('OptiShade isn\'t in any game.')); return; }
          const view = installView.uninstallAll(result);
          showModal(t('Uninstall OptiShade from all games'), t('The launcher stays. Nothing changes until you press Remove.'), view.body, view.actions, { guard: true });
        });
        break;
      case 'uninstall-all-run': {
        const keys = [...document.querySelectorAll('input[data-uninstall-game]')].filter((box) => box.checked).map((box) => box.dataset.uninstallGame);
        if (!keys.length) { toast(t('Nothing ticked'), t('Tick a game to remove OptiShade from.')); break; }
        const keep = Boolean(byId('uninstallAllKeep')?.checked);
        const nvidia = Boolean(byId('uninstallAllNvidia')?.checked);
        nvidiaState = { ...nvidiaState, list: null, settings: null, draft: null };
        installSteps = {};
        showModal(t('Removing OptiShade…'), t('Working on it. Keep your games closed.'), '<ul id="installSteps" class="install-steps"></ul><div class="progress-track"><span class="progress-fill"></span></div>', '', { busy: true });
        void window.optishadeBridge.uninstallAll(keys, keep, nvidia).then((result) => {
          if (!result?.ok) { showModal(t('Couldn\'t remove OptiShade'), result?.error || t('Something went wrong.'), '', closeButton()); return; }
          for (const item of result.results) if (item.ok) item.warnings = [...(item.problems || []), item.kept.length ? tn('{count} file of yours kept.', '{count} files of yours kept.', item.kept.length) : item.problems?.length ? '' : t('Back to how it was.')].filter(Boolean);
          showResults(t('OptiShade is removed from your games'), result, result.driver ? t('NVIDIA settings weren\'t put back: {reason}', { reason: result.driver }) : t('The launcher stays installed.'));
        });
        break;
      }
      case 'toggle-update-check':
        void window.optishadeBridge.writeSettings({ checkUpdates: launcherSettings?.checkUpdates === false }).then((result) => {
          if (!result?.ok) { toast(t('Settings not saved'), result?.error || t('Something went wrong.')); return; }
          launcherSettings = result.settings;
          render();
        });
        break;
      case 'toggle-neural-at-start': {
        const on = launcherSettings?.neuralAtStart !== true;
        void window.optishadeBridge.writeSettings({ neuralAtStart: on }).then((result) => {
          if (!result?.ok) { toast(t('Settings not saved'), result?.error || t('Something went wrong.')); return; }
          launcherSettings = result.settings;
          render();
          const skipped = result.skipped || [];
          if (skipped.length) toast(t('Close the game first'), tn('{games} is running, so it keeps its choice. Change it there in the in-game Settings, or set this again once the game is closed.', '{games} are running, so they keep their choice. Change it there in the in-game Settings, or set this again once the games are closed.', skipped.length, { games: skipped.join(', ') }));
          else toast(on ? t('Neural rendering starts on') : t('Neural rendering starts off'), t('Set for every game OptiShade is in.'));
        });
        break;
      }
      case 'card-save': void saveCard(); break;
      case 'nvidia-save': void nvidiaTask(() => window.optishadeBridge.nvidiaSave(nvidiaState.gameId, nvidiaState.draft), t('Driver settings saved')); break;
      case 'nvidia-restore': void nvidiaTask(() => window.optishadeBridge.nvidiaRestore(nvidiaState.gameId), t('Driver settings put back')); break;
      case 'nvidia-power': {
        const card = nvidiaState.list?.cards[0];
        if (!card || !nvidiaState.powerDraft) break;
        const watts = nvidiaState.powerDraft;
        nvidiaState = { ...nvidiaState, busy: true };
        render();
        void window.optishadeBridge.nvidiaPowerLimit(card.index, watts).then((result) => {
          nvidiaState = { ...nvidiaState, busy: false, powerDraft: null };
          if (result?.ok) { nvidiaState.list.cards = result.cards; toast(t('Card power limit set'), t('{watts} W until the PC restarts.', { watts })); }
          render();
          if (!result?.ok) showModal(t('Couldn\'t change the power limit'), result?.error || t('Something went wrong.'), '', closeButton());
        });
        break;
      }
      case 'nvidia-reload': void loadNvidia(); break;
      case 'nvidia-dlss-apply': {
        const dlss = nvidiaState.dlss;
        if (!dlss?.data || dlss.busy) break;
        const gameId = nvidiaState.gameId;
        const picks = Object.fromEntries(dlss.data.files.filter((file) => !file.own).map((file) => [file.name, dlss.draft?.[file.name] ?? file.pick]));
        nvidiaState = { ...nvidiaState, dlss: { ...dlss, busy: true } };
        showModal(t('Getting DLSS from NVIDIA…'), t('Just the files you picked, each checked against NVIDIA\u2019s record.'), '<ul id="installSteps" class="install-steps"></ul>', '');
        installSteps = {};
        void window.optishadeBridge.nvidiaDlssApply(gameId, picks).then((result) => {
          closeModal();
          if (!result?.ok) toast(t('Couldn\'t change the DLSS versions'), result?.error || '');
          else if (result.reason === 'running') toast(t('DLSS versions picked'), t('The game is running. Close it, then press Update to add them.'));
          else toast(t('DLSS versions in use'), result.changed ? tn('{count} file changed in the game.', '{count} files changed in the game.', result.changed) : t('The game already had them.'));
          void loadNvidiaDlss(gameId);
        });
        break;
      }
      case 'own-addon-import': {
        const target = id;
        void window.optishadeBridge.addOwnAddons().then((result) => addedOwnAddons(result, target));
        break;
      }
      case 'own-addon-change': {
        const current = libraryGame(id);
        if (!current?.installed) break;
        const names = (current.installed.ownAddons || []).filter((name) => name.toLowerCase() !== actionButton.dataset.file.toLowerCase());
        if (actionButton.dataset.include === '1') names.push(actionButton.dataset.file);
        void openInstallReview(id, { ownAddons: names });
        break;
      }
      case 'own-addon-forget':
        void window.optishadeBridge.removeOwnAddon(actionButton.dataset.file).then((result) => { if (!result?.ok) toast(t('Couldn\'t delete it'), result?.error || ''); else toast(t('OptiShade\'s copy deleted'), actionButton.dataset.file); forgetComponents(); render(); });
        break;
      case 'updates-download-app':
        updatesState.busy = true; render();
        void window.optishadeBridge.downloadAppUpdate().then((result) => {
          updatesState.busy = false;
          if (!result?.ok) { toast(t('Couldn\'t download the update'), result?.error || ''); void loadUpdates(); return; }
          void loadUpdates();
          stagedModal(result.staged);
        });
        break;
      case 'updates-pick-file':
        void window.optishadeBridge.pickUpdateFile().then((result) => {
          if (!result?.ok) { toast(t('That update can\u2019t be used'), result?.error || ''); return; }
          if (result.cancelled) return;
          void loadUpdates();
          stagedModal(result.staged);
        });
        break;
      case 'tonemapper-prepare': {
        const gameId = id;
        showModal(t('Preparing the tone mapper\u2019s shaders…'), t('For Microsoft Flight Simulator 2024 as it is now. This can take a few minutes.'), '', '', { busy: true });
        void window.optishadeBridge.prepareToneMapperShaders(gameId).then((result) => {
          closeModal();
          if (!result?.ok) toast(t('The shaders couldn\'t be prepared'), result?.error || '');
          else toast(t('Shaders prepared'), result.failures ? tn('{count} shader couldn\'t be prepared; the tone mapper uses the game\'s own there.', '{count} shaders couldn\'t be prepared; the tone mapper uses the game\'s own there.', result.failures) : t('The FS24 Native Tonemapper is ready for this version of the sim.'));
          forgetComponents();
          render();
        });
        break;
      }
      case 'smooth-motion-off': {
        const resume = smoothMotionResume;
        if (!resume) break;
        showModal(t('Turning Smooth Motion off…'), t('Only for this game.'), '', '');
        void window.optishadeBridge.nvidiaSave(resume.gameId, { smoothMotion: 'blocked' }).then((result) => {
          if (!result?.ok) toast(t('Smooth Motion wasn\'t changed'), result?.error || '');
          else if (result.settings?.smoothMotionOn) toast(t('Smooth Motion wasn\'t changed'), '');
          else toast(t('Smooth Motion is off for this game'), t('Your other games keep their setting.'));
          closeModal();
          void openInstallReview(resume.gameId, resume.options);
        });
        break;
      }
      case 'smooth-motion-leave': {
        const resume = smoothMotionResume;
        closeModal();
        if (resume) void openInstallReview(resume.gameId, resume.options);
        break;
      }
      case 'updates-notes':
        void window.optishadeBridge.patchNotes().then((result) => { if (result?.ok) patchNotesModal(result); });
        break;
      // Going back to an earlier version of OptiShade (the ones on its GitHub releases page).
      case 'updates-earlier':
        showModal(t('Earlier versions'), t('Looking on GitHub…'), '', `<button class="button secondary" data-action="close-modal">${th('Close')}</button>`);
        void window.optishadeBridge.earlierVersions().then((result) => {
          if (!result?.ok) { closeModal(); toast(t('Couldn\'t list earlier versions'), result?.error || ''); return; }
          const rows = (result.versions || []).map((item) => `<div class="update-row part-row"><div><strong>OptiShade ${escapeHtml(item.version)}</strong><small>${escapeHtml(item.published ? new Date(item.published).toLocaleDateString() : '')}</small></div><div class="update-row-actions"><button class="button secondary" data-action="updates-go-back" data-version="${escapeHtml(item.version)}" ${result.blocked ? 'disabled' : ''}>${th('Go back to this version')}</button></div></div>`).join('');
          showModal(t('Earlier versions'), t('Go back if this version doesn\'t work for you. OptiShade replaces itself with the one you pick, checked against GitHub\'s record, then opens again. Press Update in the Library afterwards to put that version\'s files into your games. Checking for updates when OptiShade opens is turned off, so it stays on that version until you update again.'),
            (result.blocked ? `<p class="addon-reason">${escapeHtml(result.blocked)}</p>` : '') + (rows || `<p class="install-footnote">${th('There are no earlier versions on GitHub right now.')}</p>`),
            `<button class="button secondary" data-action="close-modal">${th('Close')}</button>`);
        });
        break;
      case 'updates-go-back': {
        const version = actionButton.dataset.version;
        showModal(t('Getting OptiShade {version}…', { version }), t('Downloading and checking it. Nothing changes until you restart.'), '', '');
        void window.optishadeBridge.goBackTo(version).then((result) => {
          closeModal();
          if (!result?.ok) { toast(t('Couldn\'t get that version'), result?.error || ''); return; }
          void loadUpdates();
          showModal(t('Go back to OptiShade {version}?', { version: result.staged.version }), t('It has been downloaded and checked.'),
            `<p class="install-footnote">${th('OptiShade will close, switch to this version and open again by itself. Then press Update in the Library for each game. To get the newest again later, turn on checking for updates in Settings or press Check for updates.')}</p>`,
            `<button class="button secondary" data-action="close-modal">${th('Later')}</button><button class="button primary" data-action="updates-apply-app">${th('Restart now')}</button>`);
        });
        break;
      }
      case 'updates-apply-app':
        void window.optishadeBridge.applyAppUpdate().then((result) => {
          if (!result?.ok) { toast(t('Couldn\'t start the update'), result?.error || ''); return; }
          showModal(t('Updating OptiShade…'), t('OptiShade will close now and open again when the update is done.'), '', '');
        });
        break;
      case 'install-choose': void openInstallReview(id, { effectsChoice: actionButton.dataset.choice }); break;
      case 'install-offline':
        if (!byId('antiCheatAgree')?.checked) { toast(t('Tick the box first'), t('In this game, OptiShade can only be installed for offline play.')); break; }
        offlineAgreed.add(id);
        void openInstallReview(id, { offlineOnly: true });
        break;
      case 'library-scan-close': closeModal(); setPage('library'); scanLibrary(); break;
      case 'install-verify': void verifyInstall(id); break;
      case 'install-repair': repairInstall(id); break;
      case 'install-uninstall-review': openUninstall(id); break;
      case 'install-uninstall': uninstallGame(id); break;
      case 'get-core-test-package': void inspectCorePackageForReview('fixture'); break;
      case 'import-core-package': void inspectCorePackageForReview('import'); break;
      case 'stage-core-package': void stageCorePackage(actionButton.dataset.reviewId); break;
      case 'select-game-folder': void selectGameFolder(); break;
      case 'record-game-build': openGameBuildEvidenceForm(); break;
      case 'save-game-build': void saveGameBuildEvidence(); break;
      case 'review-game-folder': reviewGameFolderInspection(); break;
      case 'inspect-game-folder': void inspectGameFolder(); break;
      case 'clear-game-folder': void clearGameFolderSelection(); break;
      case 'continue-image-effects-install': continueImageEffectsInstall(); break;
      case 'simulate-operation': simulateOperation(outcome); break;
      case 'cancel-running': finishOperation('cancel'); break;
      case 'close-modal': if (!modalState.busy) closeModal(); break;
      case 'game-open': growFrom(actionButton); openGame(id); break;
      case 'shelf-home': openGameId = null; setPage('library'); break;
      case 'game-back': openGameId = null; render(); byId('mainContent').scrollTop = 0; break;
      case 'game-tab': gameTab = id; if (id === 'looks') forgetEffectsInventory(); render(); break;
      case 'game-play': if (byId('modal').open) closeModal(); void playGame(id); break;
      case 'game-play-anyway': closeModal(); void playGame(id, true); break;
      case 'game-play-without': closeModal(); void playGame(id, false, true); break;
      case 'game-play-checked': closeModal(); void playGame(id, false, false, true); break;
      case 'nvidia-for-game': closeModal(); nvidiaState = { ...nvidiaState, gameId: id }; setPage('nvidia'); break;
      case 'nvidia-page': if (byId('modal').open) closeModal(); setPage('nvidia'); break;
      case 'library-filter': libraryFilter = id; render(); break;
      case 'install-customise': {
        reviewChoices.customise = !reviewChoices.customise;
        const part = document.querySelector('.install-custom');
        if (part) part.hidden = !reviewChoices.customise;
        actionButton.textContent = reviewChoices.customise ? t('Hide the choices') : t('Customise…');
        actionButton.setAttribute('aria-expanded', String(reviewChoices.customise));
        break;
      }
      case 'api-choose': {
        const current = libraryGame(id);
        if (!current) break;
        const view = installView.chooseApi(current);
        showModal(t('Graphics API for {game}', { game: current.name }), t('Which one does the game use?'), view.body, view.actions);
        break;
      }
      case 'api-switch-update': {
        // The game ran in another API than OptiShade was set up for: that API, then the update's review.
        const current = libraryGame(id);
        closeModal();
        if (current) void runLibraryAction(() => window.optishadeBridge.setGameApi(current.installKey, actionButton.dataset.api, null), t('Couldn\'t change the graphics API')).then(() => openInstallReview(id));
        break;
      }
      case 'api-pick': {
        const current = libraryGame(id);
        const bits = byId('apiBits32') ? (byId('apiBits32').checked ? 32 : 64) : null;
        closeModal();
        if (current) void runLibraryAction(() => window.optishadeBridge.setGameApi(current.installKey, actionButton.dataset.api || null, bits), t('Couldn\'t change the graphics API'));
        break;
      }
      case 'pack-add':
        packsState.busy = id;
        render();
        void window.optishadeBridge.addPack(id).then((result) => { if (!result?.ok) toast(t('Couldn\'t add the pack'), result?.error || t('Something went wrong.')); else { toast(t('Pack added'), t('Every game with Image Effects has it now.')); forgetEffectsInventory(); } packsState = { list: null, busy: null, loading: false }; if (state.page === 'image-effects' || state.page === 'components') render(); });
        break;
      case 'pack-remove':
        void window.optishadeBridge.removePack(id).then((result) => { if (!result?.ok) toast(t('Couldn\'t remove the pack'), result?.error || t('Something went wrong.')); else { toast(t('Pack removed'), t('It\'s gone from your effects library.')); forgetEffectsInventory(); } packsState = { list: null, busy: null, loading: false }; if (state.page === 'image-effects' || state.page === 'components') render(); });
        break;
      case 'older-review': void openOlderReview(id); break;
      case 'older-replace': replaceOlder(id); break;
      case 'install-set-aside': void openInstallReview(id, { setAside: true, loadBeside: false }); break;
      case 'install-beside': void openInstallReview(id, { loadBeside: true, setAside: false }); break;
      case 'restart-admin':
        void window.optishadeBridge.restartAsAdmin().then((result) => { if (!result?.ok) toast(t('Couldn\'t restart'), result?.error || t('Something went wrong.')); });
        break;
      case 'app-uninstall':
        showModal(t('Uninstall OptiShade?'), t('This opens the uninstaller and closes OptiShade.'), `<p class="install-footnote">${th('The uninstaller shows you everything first. It removes OptiShade from your games and puts their own files back, then removes OptiShade itself. Nothing is removed until you confirm.')}</p>`, `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="app-uninstall-open">${th('Open the uninstaller')}</button>`);
        break;
      case 'app-uninstall-open':
        void window.optishadeBridge.openUninstaller().then((result) => { if (!result?.ok) showModal(t('Can\'t uninstall from here'), result?.error || t('Something went wrong.'), '', closeButton()); });
        break;
      case 'older-app-remove':
        void runInstallTask(() => window.optishadeBridge.removeOlderApp(), t('Removing the older launcher…'), t('Removing the older launcher failed'), t('Older launcher removed'), () => t('Its program, shortcuts and downloads are gone. Its records are kept in OptiShade\'s data folder.'), () => { olderApp = null; render(); });
        break;
      case 'export-preset': {
        const preset = state.presets.find((entry) => entry.id === id);
        if (preset) exportPresets([preset]);
        break;
      }
      case 'export-all': exportPresets(state.presets.filter((preset) => preset.gameId === state.selectedGameId)); break;
      case 'import-preset': byId('presetFile').click(); break;
      case 'confirm-import':
        if (pendingPresets.length) {
          state.presets = [...state.presets, ...pendingPresets].slice(0, 100);
          addActivity('Preset imported to demo', `${pendingPresets.length} local preset record${pendingPresets.length === 1 ? '' : 's'} added.`);
          save();
          closeModal();
          render();
          toast('Preset added', 'Validated JSON metadata was added to the local demo.');
        }
        break;
      case 'remove-preset': {
        const preset = state.presets.find((entry) => entry.id === id);
        if (!preset) break;
        state.presets = state.presets.filter((entry) => entry.id !== id);
        addActivity('Preset removed from demo', `${preset.name} was removed from the local preset list.`);
        render();
        toast('Preset removed', 'Only the local demo record was removed.');
        break;
      }
      case 'set-effects-tab':
        if (model.EFFECTS_TABS.includes(id)) {
          state.imageEffectsTab = id;
          // Read the game folder again each time the FX tab opens.
          if (id === 'fx') forgetEffectsInventory();
          save();
          render();
        }
        break;
      case 'inspect-fx': showFxDetails(id); break;
      case 'import-fx': byId('fxFiles').click(); break;
      case 'confirm-fx-import':
        if (pendingFxFiles.length) {
          state.importedFxFiles = [...state.importedFxFiles, ...pendingFxFiles].slice(0, 100);
          addActivity('FX file names imported', `${pendingFxFiles.length} metadata record${pendingFxFiles.length === 1 ? '' : 's'} added to the demo.`);
          pendingFxFiles = [];
          save();
          closeModal();
          render();
          toast('FX records added', 'File names and sizes were saved; no shader content was read.');
        }
        break;
      case 'remove-fx':
        state.importedFxFiles = state.importedFxFiles.filter((item) => item.id !== id);
        save();
        render();
        toast('FX record removed', 'Only local demo metadata was removed.');
        break;
      case 'component-details': showComponentDetails(id); break;
      case 'verify-component': void verifyComponentFiles(id); break;
      case 'dlss-details': setPage('support'); break;
      case 'import-addon-files': openAddonImportPreview(); break;
      case 'choose-addon64': byId('addon64File').click(); break;
      case 'choose-addon32': byId('addon32File').click(); break;
      case 'confirm-addon-import': {
        const validation = model.validateAddonImport(pendingAddonFiles.addon64, pendingAddonFiles.addon32);
        if (validation.valid) {
          state.importedAddons = [...state.importedAddons, ...validation.entries].slice(0, 50);
          addActivity('Add-on DLL names imported', `${validation.entries.length} file metadata record${validation.entries.length === 1 ? '' : 's'} added.`);
          pendingAddonFiles = { addon64: null, addon32: null };
          save();
          closeModal();
          render();
          toast('Add-on names added', 'No DLL bytes were read, loaded, copied, or installed.');
        }
        break;
      }
      case 'remove-addon-record':
        state.importedAddons = state.importedAddons.filter((item) => item.id !== id);
        save();
        render();
        toast('Add-on record removed', 'Only the local demo metadata was removed.');
        break;
      case 'open-troubleshooter': openTroubleshooterPreview(); break;
      case 'check-demo-update':
        addActivity('Demo status checked', 'No online update service is connected.');
        render();
        toast('Offline demo', 'No network request was made.');
        break;
      case 'clear-activity':
        state.activity = [];
        save();
        render();
        toast('Activity cleared', 'Only local demo events were removed.');
        break;
      case 'set-theme': changeTheme(id); break;
      case 'tour-start': closeModal(); startTour(); break;
      case 'tour-later': closeModal(); tourAnswered(); break;
      case 'tour-replay': startTour(); break;
      case 'set-text-size':
        if (model.TEXT_SIZES.includes(Number(id))) {
          state.settings.textSize = Number(id);
          save();
          render();
        }
        break;
      case 'set-density':
        if (model.DENSITIES.includes(id)) {
          state.settings.density = id;
          save();
          render();
        }
        break;
      case 'toggle-motion':
        state.settings.motion = !state.settings.motion;
        save();
        render();
        break;
      case 'toggle-christmas':
        state.settings.christmas = !state.settings.christmas;
        save();
        render();
        break;
      case 'reset-demo': resetDemo(); break;
      case 'confirm-reset':
        state = model.createDefaultState();
        systemSnapshot = null;
        activeSupportReport = null;
        save();
        closeModal();
        render();
        if (window.optishadeBridge?.resetDemoSystems) {
          window.optishadeBridge.resetDemoSystems().then((snapshot) => {
            syncFromSystemSnapshot(snapshot);
            save();
            render();
          }).catch((error) => toast('Demo reset incomplete', error.message || 'The in-memory component store could not be reset.'));
        }
        toast('Demo reset', 'The original local fixture state is back.');
        break;
      case 'run-diagnostic': void runFixtureDiagnostic(); break;
      case 'create-report-id': void makeLocalReportId(); break;
      case 'copy-report-id': void copyLocalReportId(); break;
      case 'export-report': exportSampleReport(); break;
      default: break;
    }
  });

  document.addEventListener('change', (event) => {
    if (event.target?.id === 'patchNotesHide') void window.optishadeBridge?.hidePatchNotes?.(event.target.checked);
    if (event.target.id === 'effectsGameSelect') {
      effectsGameId = event.target.value;
      storage.setItem('optishade.effects.game', effectsGameId);
      render();
      return;
    }
    if (event.target.id === 'gameSelect' && model.GAMES.some((item) => item.id === event.target.value)) {
      state.selectedGameId = event.target.value;
      save();
      render();
    }
    if (event.target.matches?.('[data-install-option]')) {
      if (event.target.id === 'installStartLook') event.target.dataset.touched = '1';
      // A look needs Image Effects: ticking one turns it on, and the review says so.
      if (event.target.matches('[data-install-look]') && event.target.checked && byId('installImageEffects')) byId('installImageEffects').checked = true;
      // Re-review: the file list changes with every tick.
      void openInstallReview(event.target.dataset.gameId, { ...installChoicesFromReview(), effectsChoice: event.target.dataset.choice || undefined });
    }
    if (event.target.matches?.('[data-nvidia-power]')) { nvidiaState.powerDraft = Number(event.target.value); render(); return; }
    if (event.target.id === 'cardGame') { cardState = { ...cardState, gameId: event.target.value, draft: {} }; render(); return; }
    if (event.target.matches?.('[data-card-field]')) { cardState.draft = { ...cardState.draft, [event.target.dataset.cardField]: event.target.value }; render(); return; }
    if (event.target.id === 'nvidiaGame') { void loadNvidiaGame(event.target.value); return; }
    if (event.target.matches?.('[data-dlss-file]') && nvidiaState.dlss) { nvidiaState.dlss = { ...nvidiaState.dlss, draft: { ...(nvidiaState.dlss.draft || {}), [event.target.dataset.dlssFile]: event.target.value } }; render(); return; }
    if (event.target.matches?.('[data-nvidia-field]') && nvidiaState.draft) { nvidiaState.draft[event.target.dataset.nvidiaField] = event.target.value; render(); return; }
    if (event.target.id === 'keysGame') {
      storage.setItem('optishade.keys.game', event.target.value);
      void loadShortcuts(event.target.value);
    }
    if (event.target.id === 'componentGame') {
      componentGameId = event.target.value;
      storage.setItem('optishade.components.game', componentGameId);
      componentPicks.clear();
      render();
      return;
    }
    if (event.target.matches?.('[data-component-tick]')) {
      const part = event.target.dataset.componentTick;
      if (event.target.checked) componentPicks.add(part); else componentPicks.delete(part);
      render();
      return;
    }
    if (event.target.id === 'addonGame') {
      addonGameId = event.target.value;
      storage.setItem('optishade.addons.game', addonGameId);
      render();
    }
    if (event.target.id === 'gameGenre') {
      gameGenre = event.target.value;
      applyGameFilters();
    }
    if (event.target.id === 'languageSelect') { void changeLanguage(event.target.value); return; }
    if (event.target.dataset?.cleanup) {
      const id = event.target.dataset.cleanup;
      if (event.target.checked) cleanupState.selected.add(id); else cleanupState.selected.delete(id);
      render();
      return;
    }
    if (event.target.id === 'startPage' && model.START_PAGES.includes(event.target.value)) {
      state.settings.startPage = event.target.value;
      save();
      toast(t('Start page saved'), t('You\'ll see it next time the launcher opens.'));
    }
    if (event.target.id === 'presetFile') {
      const [file] = event.target.files || [];
      openImportPreview(file);
      event.target.value = '';
    }
    if (event.target.id === 'fxFiles') {
      openFxImportPreview(event.target.files);
      event.target.value = '';
    }
    if (event.target.id === 'addon64File' || event.target.id === 'addon32File') {
      const [file] = event.target.files || [];
      const key = event.target.id === 'addon64File' ? 'addon64' : 'addon32';
      pendingAddonFiles[key] = file ? { name: file.name, size: file.size } : null;
      event.target.value = '';
      renderAddonImportPreview();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'shelfFind') {
      shelfFind = event.target.value;
      applyShelfFind();
    }
    if (event.target.id === 'gameSearch') {
      gameSearch = event.target.value.trim().toLowerCase();
      applyGameFilters();
    }
    if (event.target.id === 'fxSearch') {
      const query = event.target.value.trim().toLowerCase();
      document.querySelectorAll('.fx-column').forEach((column) => {
        let shown = 0;
        column.querySelectorAll('[data-fx-search]').forEach((row) => {
          row.hidden = Boolean(query) && !row.dataset.fxSearch.includes(query);
          if (!row.hidden) shown += 1;
        });
        // Hide pack headings with nothing left under them.
        column.querySelectorAll('[data-fx-group]').forEach((heading) => {
          const list = heading.nextElementSibling;
          heading.hidden = Boolean(list) && ![...list.children].some((row) => !row.hidden);
        });
        const none = column.querySelector('.fx-no-match');
        if (none) none.hidden = !query || shown > 0 || !column.querySelector('[data-fx-search]');
      });
    }
    if (event.target.id === 'presetSearch') {
      presetSearch = event.target.value.trim().toLowerCase();
      document.querySelectorAll('[data-preset-name]').forEach((card) => {
        card.hidden = !card.dataset.presetName.includes(presetSearch);
      });
    }
    if (event.target.id === 'modalSearch') {
      const query = event.target.value.trim().toLowerCase();
      document.querySelectorAll('.search-result').forEach((result) => {
        result.hidden = !result.textContent.toLowerCase().includes(query);
      });
    }
  });

  // ---- The launcher tour (tour-view.js) ----------------------------------------
  function tourAnswered() {
    if (state.settings.tourDone) return;
    state.settings.tourDone = true;
    save();
  }

  function startTour() {
    if (!window.OptiShadeTour || window.OptiShadeTour.isRunning()) return;
    if (byId('modal').open) closeModal();
    window.OptiShadeTour.start({
      // Only pages are opened: nothing is installed or changed.
      openPage(pageId) {
        if (byId('modal').open && !modalState.busy) closeModal();
        openGameId = null;
        if (pageId === 'library') libraryFilter = 'all';
        setPage(pageId);
        if (pageId === 'components') void refreshComponents();
      },
      openGame(gameId, tab) {
        if (!gameId || !libraryGame(gameId)) return;
        if (openGameId === gameId && gameTab === tab && state.page === 'library') return;
        if (tab === 'looks') forgetEffectsInventory();
        openGame(gameId, tab);
      },
      setEffectsTab(tab) {
        if (state.imageEffectsTab === tab || !model.EFFECTS_TABS.includes(tab)) return;
        state.imageEffectsTab = tab;
        if (tab === 'fx') forgetEffectsInventory();
        save();
        render();
      },
      // What the tour needs to know: the page, the game being shown or reviewed, and whether OptiShade is in it.
      state() {
        const games = realLibrary?.games || [];
        const reviewing = byId('modal').open ? reviewChoices.gameId : null;
        const gameId = (state.page === 'library' && openGameId) || reviewing || null;
        const current = gameId ? libraryGame(gameId) : null;
        return {
          page: state.page,
          gameId: current ? gameId : null,
          gameInstalled: Boolean(current?.installed),
          installedId: (current?.installed ? gameId : games.find((item) => item.installed)?.id) || null,
          hasGames: games.length > 0,
          neuralPages: thisCard().dlss,
        };
      },
      done() {
        tourAnswered();
        // Left where the user is when a pop-up is open (an install review, say); otherwise back to Home.
        if (byId('modal').open) return;
        openGameId = null;
        setPage('home');
      },
    });
  }

  // The first start: offered once, when the launcher has opened and nothing else is on screen.
  let tourOffered = false;
  function offerTour() {
    if (tourOffered || state.settings.tourDone || !window.OptiShadeTour) return;
    if (byId('modal').open || environment.tour) { setTimeout(offerTour, 1500); return; }
    tourOffered = true;
    // Offered once: Show me around, Not now, the cross or Esc, it isn't asked again (Settings and Help still have it).
    tourAnswered();
    const prompt = window.OptiShadeTour.promptMarkup();
    showModal(prompt.title, prompt.text, prompt.body, prompt.actions);
  }
  setTimeout(offerTour, 1200);

  // Clicking beside a window never closes it. Escape does, except where something is being chosen or done.
  byId('modal').addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!modalState.guard && !modalState.busy) closeModal();
  });
  window.optishadeBridge?.onBusyClose?.(() => toast(t('OptiShade is changing a game\'s files'), t('You can close it once that\'s done.')));

  render();
  if (window.optishadeBridge?.getDemoSnapshot) {
    window.optishadeBridge.getDemoSnapshot().then((snapshot) => {
      if (syncFromSystemSnapshot(snapshot)) {
        save();
        render();
      }
    }).catch(() => toast('Local systems unavailable', 'The launcher opened without the synthetic component store.'));
  }
  if (window.optishadeBridge?.keptMessages) {
    window.optishadeBridge.keptMessages().then(showMessages)
      .then(() => window.optishadeBridge.refreshMessages?.()).then(showMessages).catch(() => {});
  }
  if (window.optishadeBridge?.getLibrary) {
    window.optishadeBridge.getLibrary().then((result) => {
      if (result?.library?.scannedAt) {
        realLibrary = result.library;
        if (['home', 'library', 'image-effects'].includes(state.page)) render();
        // Older parts in your games show at once; online, OptiShade asks once (Settings turns that off).
        void findUpdates().then(() => findUpdates(() => window.optishadeBridge.checkUpdatesOnOpen?.()));
        setTimeout(showPatchNotesAfterUpdate, 1500);
        setTimeout(() => { void finishUpdateAll(); }, 2500);
      }
    }).catch(() => {});
  }
  // Developer-only (a source run with --tour or --walk): show a game as if OptiShade were in it, in memory
  // only, so the game page and its tabs can be seen on a PC with no installs. Nothing is written anywhere.
  window.__osTourInstall = (gameId) => {
    if (!environment.tour || !realLibrary) return false;
    const at = new Date().toISOString();
    realLibrary = { ...realLibrary, games: realLibrary.games.map((game) => (game.id === gameId && !game.installed ? { ...game, installed: { at, optimfg: false, sharedEffects: false } } : game)) };
    render();
    return true;
  };

  if (window.optishadeBridge?.getEnvironment) {
    window.optishadeBridge.getEnvironment().then((result) => {
      if (result && result.mode === 'local-testing') environment = result;
      if (byId('appVersion')) byId('appVersion').textContent = environment.appVersion || '';
      document.body.dataset.demo = environment.mode;
    }).catch(() => {
      document.body.dataset.demo = 'local-testing';
    });
  }
})();
