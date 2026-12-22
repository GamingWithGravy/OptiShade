// OptiShade Components and Add-ons pages, from real data (components:list).
// Exposes window.OptiShadeComponentsView for renderer.js.
(function defineComponentsView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  const badge = (label, tone = 'neutral') => `<span class="badge ${tone}"><i></i>${escapeHtml(label)}</span>`;

  function compareVersions(a, b) {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
  }

  function gamesWith(data, test) {
    return data.games.filter((game) => game.installed && test(game)).map((game) => game.name);
  }

  // ---- The component library: one download for every game, like the effects library ----

  const size = (bytes) => (bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const STATES = {
    included: [N_('Included'), 'success'],
    ready: [N_('Downloaded'), 'success'],
    update: [N_('Update ready'), 'warning'],
    missing: [N_('Not downloaded'), 'neutral'],
    problem: [N_('Needs a look'), 'danger'],
  };

  // What each download is. The first two are built by OptiShade and come with it.
  const LIBRARY = {
    optimfg: { name: 'OptiMFG', icon: '◌', what: N_('Multi Frame Generation, 2x to 6x. Set it on the Performance page in game.'), has: (game) => game.optimfg },
    upscalers: { name: N_('XeSS and FSR files'), icon: '▤', what: N_('The newest from Intel and AMD. OptiMFG needs them to use XeSS.'), has: (game) => game.upscalers },
    nvidia: { name: N_('NVIDIA DLSS files'), icon: '▣', what: N_('NVIDIA\'s newest DLSS files for upscaling, ray reconstruction and frame generation, used in place of a game\'s older ones.'), has: (game) => game.nvidia },
    neural: { name: N_('Neural rendering model'), icon: '◆', what: N_('The DLSS 5 neural rendering model for your card. Off in a game until you turn it on in the menu.'), has: (game) => game.dlss5 },
    glassFix: { name: 'GlassFix', by: 'IFreemz', icon: '▱', what: N_('Sharper, steadier glass cockpit screens with DLSS and FSR in Microsoft Flight Simulator 2024.'), has: (game) => game.glassFix },
    atmosphere: { name: 'AtmosphereMod', by: 'tomwhoca', icon: '☼', what: N_('Realistic haze, sky and cloud lighting for Microsoft Flight Simulator 2024. It\'s built from your copy of the sim when you add it.'), has: (game) => game.atmosphere },
    toneMapper: { name: 'FS24 Native Tonemapper', by: 'Lupo', icon: '◐', what: N_('Natural eye, film looks and HDR10 for Microsoft Flight Simulator 2024, controlled from its EFB tablet app. OptiShade downloads the author\'s official release and prepares its shaders. Free, and not part of OptiShade.'), has: (game) => game.toneMapper === 'optishade' },
  };
  // The install choice each component is (neural rendering's is named after its file).
  const OPTION = { neural: 'dlss5' };
  const optionOf = (id) => OPTION[id] || id;
  // In the window's language.
  const libraryName = (id) => (id === 'imageEffects' ? t('Image Effects') : id === 'xplane' ? t('X-Plane depth and motion') : LIBRARY[id]?.name ? t(LIBRARY[id].name) : id);

  /** Before one is removed: what goes, and what stays (in the window's language). */
  function removeText(data, id) {
    const item = data.store.find((one) => one.id === id);
    if (item.state === 'included') return { title: t('Clear the old copies?'), what: t('This frees {size}.', { size: size(item.oldBytes) }), games: t('OptiShade has its own built-in copy, so nothing needs these.'), done: t('Old copies cleared'), note: t('{size} freed.', { size: size(item.oldBytes) }) };
    const users = gamesWith(data, LIBRARY[id].has);
    return {
      title: t('Remove {name} from this PC?', { name: libraryName(id) }),
      what: t('This frees {size}. You can download it again any time.', { size: size((item.bytes || 0) + (item.oldBytes || 0)) }),
      games: users.length ? tn('{games} keeps its own copy and isn\'t changed.', '{games} keep their own copy and aren\'t changed.', users.length, { games: users.join(', ') }) : t('No game is using it.'),
      done: t('{name} removed', { name: libraryName(id) }),
      note: users.length ? t('Your games keep their own copy.') : t('You can download it again any time.'),
    };
  }

  /** The games the Components page can change, and the one chosen (the only one, when there is just one). */
  const installedGames = (data) => data.games.filter((game) => game.installed);
  function chosenGame(data, gameId) {
    const games = installedGames(data);
    return games.find((game) => game.id === gameId) || (games.length === 1 ? games[0] : null);
  }

  /** One component in one game: whether it's in, whether it can go in or out, and why not. */
  function inGame(data, game, id) {
    if (!game) return null;
    const full = game.mode === 'full';
    const fusionOnly = full ? { state: 'available' } : { state: 'unavailable', reason: t('Needs Fusion Engine in this game.') };
    // In games Fusion Engine can't run in, Image Effects is what loads OptiShade, so it stays.
    if (id === 'imageEffects' && !full) return { on: true, can: false, removable: false, why: t('Loads OptiShade in this game.') };
    // Installed from elsewhere (its author's installer, flightsim.to): OptiShade leaves it alone, says whether it's up to
    // date, and only offers its own copy when that would help.
    const found = game.elsewhere?.[id] || null;
    if (id === 'toneMapper' && game.toneMapper === 'own') return { on: true, can: Boolean(found?.offer) && full, removable: false, elsewhere: found, why: found?.text || t('You installed it yourself, so OptiShade leaves it alone.') };
    const offer = id === 'imageEffects' ? (game.offers.imageEffects?.state === 'later' ? game.offers.imageEffects : fusionOnly)
      : id === 'upscalers' ? fusionOnly
        : id === 'toneMapper' ? (game.toneMapper ? fusionOnly : { state: 'unavailable', reason: t('For Microsoft Flight Simulator 2024 only.') })
          : game.offers[id];
    const on = id === 'imageEffects' ? game.imageEffects : id === 'xplane' ? game.xplane : LIBRARY[id].has(game);
    const available = offer?.state === 'available';
    if (found && !on) return { on: found.works, can: found.offer && available, removable: false, elsewhere: found, withEffects: ['glassFix', 'atmosphere'].includes(id) && !game.imageEffects, why: found.text };
    const addon = data.addons.find((item) => item.id === id);
    const update = on && addon?.latest && game.versions?.[id] && compareVersions(addon.latest, game.versions[id]) > 0 ? addon.latest : null;
    const withEffects = ['glassFix', 'atmosphere'].includes(id) && !game.imageEffects;
    return { on, can: !on && available, removable: on, update, withEffects, why: on ? '' : !available ? offer?.reason || t('Not available for this game.') : withEffects ? t('Image Effects goes in too, because it needs it.') : '' };
  }

  /** The install choices that put these components in the game, or take them out. */
  function installOptions(data, game, ids, include) {
    const options = Object.fromEntries(ids.map((id) => [optionOf(id), include]));
    if (include && ids.some((id) => inGame(data, game, id)?.withEffects)) options.imageEffects = true;
    return options;
  }

  /** The ticked components the chosen game can get, and the ones it can lose. */
  function pickedParts(data, gameId, picks) {
    const game = chosenGame(data, gameId);
    const states = [...picks].map((id) => [id, inGame(data, game, id)]).filter(([, state]) => state);
    return { game, install: states.filter(([, state]) => state.can && !state.elsewhere).map(([id]) => id), remove: states.filter(([, state]) => state.on && state.removable).map(([id]) => id) };
  }

  // Every card is the same: a tick, its state in the chosen game, what it is, where it is (this PC, this game), buttons.
  function cardShell({ id = '', icon, label, tone, title, by = '', what, pc, pcTitle = '', here, note = '', actions = '', kind = '', notice = '', noticeKind = '', tick = '', options = '' }) {
    return `
      <article class="component-card surface-card ${kind}" ${id ? `data-component="${escapeHtml(id)}"` : ''}>
        <div class="component-card-top">${tick}<span class="component-icon">${escapeHtml(icon)}</span>${badge(label, tone)}</div>
        <h3>${escapeHtml(title)}${by ? ` <span class="addon-by">${th('by {author}', { author: escapeHtml(by) })}</span>` : ''}</h3>
        <p title="${escapeHtml(what)}">${escapeHtml(what)}</p>
        <div class="component-meta"><span>${th('This PC')}<strong title="${escapeHtml(pcTitle || pc)}">${escapeHtml(pc)}</strong></span><span>${th('This game')}<strong title="${escapeHtml(here)}">${escapeHtml(here)}</strong></span></div>
        ${notice ? `<p class="component-notice ${noticeKind}">${escapeHtml(notice)}</p>` : ''}
        <div class="component-card-actions">${actions || `<small class="component-note">${escapeHtml(note)}</small>`}${options}</div>
      </article>`;
  }

  // What a component is in the chosen game: badge, text, tick and main button.
  function gameSide(data, game, id, { downloaded, off, ticked }) {
    const state = inGame(data, game, id);
    if (!state) return { state, label: downloaded ? t('Downloaded') : t('Not downloaded'), tone: 'neutral', here: t('Choose a game…'), tick: '', button: '' };
    const attrs = `data-id="${escapeHtml(id)}" ${off}`;
    const usable = state.can || (state.on && state.removable);
    const tick = usable ? `<input type="checkbox" class="component-tick" data-component-tick="${escapeHtml(id)}" aria-label="${escapeHtml(libraryName(id))}" ${ticked ? 'checked' : ''} ${off}>` : '';
    if (state.elsewhere) {
      const button = state.can ? `<button class="button ${state.on ? 'secondary' : 'primary'}" data-action="component-into-game" ${attrs}>${state.on ? th('Let OptiShade look after it') : th('Install')}</button>` : '';
      return { state, label: t('Detected'), tone: state.on ? 'success' : 'warning', here: state.on ? t('Installed by you') : t('Not running'), tick: '', button };
    }
    if (state.on) {
      const button = `${state.update ? `<button class="button primary" data-action="component-into-game" ${attrs}>${th('Update')}</button>` : ''}${state.removable ? `<button class="button secondary" data-action="component-out-of-game" ${attrs}>${th('Remove from game')}</button>` : ''}`;
      return { state, label: t('In this game'), tone: 'success', here: state.update ? t('Update ready') : state.why || t('Installed'), tick, button };
    }
    if (!state.can) return { state, label: t('Not for this game'), tone: 'neutral', here: state.why, tick, button: '' };
    return {
      state, tick, label: downloaded ? t('Downloaded, not installed') : t('Not in this game'), tone: downloaded ? 'warning' : 'neutral', here: t('Not installed'),
      button: `<button class="button primary" data-action="component-into-game" ${attrs}>${downloaded ? th('Install') : th('Download and install')}</button>`,
    };
  }

  function storeCard(data, item, { busy, game, picks }) {
    const about = LIBRARY[item.id];
    const working = busy?.id === item.id;
    const id = escapeHtml(item.id);
    const off = busy ? 'disabled' : '';
    const downloaded = ['ready', 'update', 'included'].includes(item.state);
    const side = gameSide(data, game, item.id, { downloaded, off, ticked: picks.has(item.id) });
    const own = item.id === 'neural' && data.dlss5 ? (data.dlss5.version ? t('Yours ({version})', { version: data.dlss5.version }) : t('Yours')) : item.id === 'nvidia' && data.dlssVersion ? t('DLSS {version} (your choice)', { version: data.dlssVersion }) : item.id === 'nvidia' && (data.nvidiaOwn || []).some((file) => file.yours) ? t('{version} and your files', { version: item.version }) : null;
    const version = item.state === 'update' && item.latest ? `${item.version} → ${item.latest}` : own || item.version || '';
    const space = item.state === 'included' ? t('Comes with OptiShade') : item.bytes || item.oldBytes ? t('{size} on this PC', { size: size((item.bytes || 0) + (item.oldBytes || 0)) }) : item.downloadMb ? t('About {mb} MB to download', { mb: item.downloadMb }) : t('Not on this PC');
    const pc = item.state === 'included' ? t('Comes with OptiShade') : t(STATES[item.state]?.[0] || STATES.problem[0]);
    const [label, tone] = working ? [busy.removing ? t('Removing') : t('Downloading'), 'warning'] : [side.label, side.tone];
    const buttons = [];
    if (working) buttons.push(`<small class="component-note" data-component-progress="${id}">${escapeHtml(busy.detail || (busy.removing ? t('Removing…') : t('Starting…')))}</small>`);
    else {
      const stale = item.id === 'toneMapper' && game?.toneMapper === 'optishade' && game.toneMapperStale;
      if (stale) buttons.push(`<button class="button primary" data-action="tonemapper-prepare" data-id="${escapeHtml(game.id)}" ${off}>${th('Prepare shaders again')}</button>`);
      buttons.push(side.button);
      if (item.state === 'missing' && item.downloadable !== false && !side.state?.on) buttons.push(`<button class="button secondary" data-action="component-download" data-id="${id}" ${off}>${side.button ? th('Download only') : th('Download')}</button>`);
      if (item.state === 'update') buttons.push(`<button class="button ${side.button ? 'secondary' : 'primary'}" data-action="component-download" data-id="${id}" ${off}>${th('Update download')}</button>`);
      if (item.state === 'problem') buttons.push(`<button class="button secondary" data-action="component-download" data-id="${id}" ${off}>${th('Download again')}</button>`);
      if (item.state === 'ready') buttons.push(`<button class="button secondary" data-action="component-remove" data-id="${id}" ${off}>${th('Delete download')}</button>`);
      if (item.state === 'included' && item.oldBytes) buttons.push(`<button class="button secondary" data-action="component-remove" data-id="${id}" ${off}>${th('Clear {size}', { size: escapeHtml(size(item.oldBytes)) })}</button>`);
    }
    const notice = working ? '' : item.id === 'toneMapper' && game?.toneMapper === 'optishade' && game.toneMapperStale ? t('Microsoft Flight Simulator 2024 has updated since its shaders were prepared. Prepare them again so it keeps working.') : side.state?.elsewhere || side.state?.can ? side.state.why : '';
    const options = OPTIONS[item.id] && !working ? `<button class="text-action" data-action="component-options" data-id="${id}" ${off}>${th('Options…')}</button>` : '';
    return cardShell({ id: item.id, icon: about.icon, label, tone, title: libraryName(item.id), by: about.by, what: item.problem || t(about.what), pc, pcTitle: [version, space].filter(Boolean).join(' · '), here: side.here, note: t('Nothing to do here'), actions: buttons.join(''), notice, noticeKind: side.state?.elsewhere ? `is-found ${side.state.on && !side.state.can ? 'is-fine' : ''}` : '', tick: working ? '' : side.tick, options, kind: side.state && !side.state.on && !side.state.can ? 'is-unavailable' : side.state?.on ? 'is-in-game' : '' });
  }

  // Built by OptiShade: always on this PC. Fusion Engine is part of every install it can run in.
  function includedCard(data, item, { busy, game, picks }, id = null) {
    const base = { icon: item.icon, title: item.name, what: item.what, pc: t('Comes with OptiShade'), note: t('Updates with OptiShade') };
    if (!id) {
      const on = game?.mode === 'full';
      return cardShell({ ...base, label: !game ? t('Included') : on ? t('In this game') : t('Not for this game'), tone: !game || on ? 'success' : 'neutral', here: !game ? t('Choose a game…') : on ? t('Installed') : t('Not available for this game.'), kind: game ? (on ? 'is-in-game' : 'is-unavailable') : '' });
    }
    const side = gameSide(data, game, id, { downloaded: false, off: busy ? 'disabled' : '', ticked: picks.has(id) });
    // Nothing to download: the button only installs.
    const button = side.state?.can ? `<button class="button primary" data-action="component-into-game" data-id="${escapeHtml(id)}" ${busy ? 'disabled' : ''}>${th('Install')}</button>` : side.button;
    return cardShell({ ...base, id, label: game ? side.label : t('Included'), tone: game ? side.tone : 'success', here: side.here, actions: button, tick: side.tick, kind: side.state?.on ? 'is-in-game' : side.state && !side.state.can ? 'is-unavailable' : '' });
  }

  // What some components let you choose, in a window of its own so the cards stay alike.
  const OPTIONS = { neural: true, nvidia: true };
  function optionsOf(data, id) {
    const pinned = data.core.find((item) => item.id === 'nvidia-runtime')?.version || '';
    return id === 'neural' ? dlss5Row(data.dlss5, data.neuralModels) : id === 'nvidia' ? dlssLink(pinned) : '';
  }

  // DLSS versions are picked per game on the NVIDIA page (file by file, as DLSS Swapper does), so one place looks after them.
  function dlssLink(pinned) {
    return `<div class="component-meta"><span>${th('DLSS version')}<strong>${th('{version} unless you pick another for a game', { version: escapeHtml(pinned.replace(/^DLSS /, '')) })}</strong></span></div><div class="component-dlss5"><button class="button secondary" data-action="nvidia-page">${th('Change DLSS versions in Driver settings')}</button><small>${th('Pick a version for each game, or add your own DLSS files, in Driver settings.')}</small></div>`;
  }

  // The DLSS version games use: OptiShade's pinned one, or another NVIDIA release.
  function versionRow(chosen, pinned) {
    return `<div class="component-meta"><span>${th('DLSS version')}<strong>${chosen ? th('{version} (your choice)', { version: escapeHtml(chosen) }) : th('{version} (newest, recommended)', { version: escapeHtml(pinned.replace(/^DLSS /, '')) })}</strong></span></div><div class="component-dlss5"><button class="button secondary" data-action="dlss-versions-open">${th('Choose a DLSS version…')}</button></div>`;
  }

  // Your own DLSS files in place of NVIDIA's pinned ones (another DLSS version you prefer).
  function ownDlssRows(files, pinned) {
    if (!files) return '';
    const rows = files.map((file) => `<div class="own-dlss-row"><span>${escapeHtml(file.label)}</span><strong>${file.yours ? `${th('Yours')}${file.version ? ` · ${escapeHtml(file.version)}` : ''}` : th('NVIDIA\'s {version}', { version: escapeHtml(pinned) })}</strong>${file.yours ? `<button class="text-action" data-action="nvidia-own-remove" data-name="${escapeHtml(file.name)}">${th('Back to NVIDIA\'s')}</button>` : ''}</div>`).join('');
    return `<div class="own-dlss">${rows}<button class="button secondary" data-action="nvidia-own-add">${th('Add your own DLSS files…')}</button><small>${th('Pick one or more of {first}, {second} or {third}. OptiShade checks each one. Games that are closed get them straight away.', { first: 'nvngx_dlss.dll', second: 'nvngx_dlssd.dll', third: 'nvngx_dlssg.dll' })}</small></div>`;
  }

  // Your own DLSS 5 file (NVIDIA doesn't publish it for download).
  function dlss5Row(info, models) {
    const ours = (models || []).map((model) => th('{model} for RTX {cards}', { model: escapeHtml(model.label), cards: model.families.join('/') })).join(' · ');
    const text = info ? (info.version ? th('Yours ({version})', { version: escapeHtml(info.version) }) : th('Yours')) : th('OptiShade\u2019s, picked for your card');
    const button = info
      ? `<button class="button secondary" data-action="dlss5-remove">${th('Back to OptiShade\u2019s')}</button>`
      : `<button class="button secondary" data-action="dlss5-add">${th('Use your own model…')}</button>`;
    return `<div class="component-meta"><span>${th('DLSS 5 model')}<strong>${text}</strong></span></div><div class="component-dlss5">${button}<small>${th('Picked for your card ({models}). The RTX 50 model comes with OptiShade. The model for other cards is downloaded from GitHub. To use a different version, pick your own {file}. Games that are closed get it straight away.', { models: ours, file: 'nvngx_dlssnr.dll' })}</small></div>`;
  }

  // Only what this PC's card can use. One it can't use stays listed while it's on this PC or in a game, to take it out.
  const RTX_ONLY = ['neural', 'nvidia'];
  function storeFor(data, card) {
    if (!data) return [];
    return data.store.filter((item) => !card || card.dlss || !RTX_ONLY.includes(item.id) || !['missing', 'problem'].includes(item.state) || data.games.some((game) => game.installed && LIBRARY[item.id].has(game)));
  }

  // The components a game can have on this page, in the order they're shown.
  const ORDER = ['imageEffects', 'xplane', 'neural', 'optimfg', 'upscalers', 'nvidia', 'glassFix', 'atmosphere', 'toneMapper'];

  /** @param {object} data components:list  @param {{busy?: object|null, gameId?: string|null, picks?: Set<string>}} view */
  function componentsPage(data, { busy = null, gameId = null, picks = new Set(), card = null } = {}) {
    const store = storeFor(data, card);
    const here = Object.fromEntries(store.map((item) => [item.id, item]));
    const core = Object.fromEntries(data.core.map((item) => [item.id, item]));
    const games = installedGames(data);
    const game = chosenGame(data, gameId);
    const view = { busy, game, picks };
    const off = busy ? 'disabled' : '';
    const cards = [includedCard(data, core['upscaling-runtime'], view), includedCard(data, core['effects-runtime'], view, 'imageEffects')];
    // X-Plane's own part, only shown for X-Plane.
    const xplane = Boolean(game && (game.xplane || game.offers.xplane));
    if (xplane) cards.push(includedCard(data, { icon: '✈', name: libraryName('xplane'), what: t('Adds a small plugin to X-Plane\'s {folder} folder. It only reads the camera and the aircraft\'s position, and lets Fusion Engine read X-Plane\'s depth, so neural rendering and frame generation use X-Plane\'s real depth and motion. The menu\'s Performance page can turn that off, and has DLAA (experimental).', { folder: 'Resources/plugins' }) }, view, 'xplane'));
    // What the chosen game can have first; what it can't is last.
    const shown = ORDER.filter((id) => here[id]);
    const fits = (id) => { const state = inGame(data, game, id); return !state || state.on || state.can; };
    for (const id of [...shown.filter(fits), ...shown.filter((id) => !fits(id))]) cards.push(storeCard(data, here[id], view));
    cards.push(cardShell({ kind: 'component-unannounced', icon: '?', label: t('Coming later'), tone: 'neutral', title: t('Unannounced component'), what: t('Something new for OptiShade is on the way. Details when it\'s ready.'), pc: '–', here: '–', note: t('Nothing to do yet') }));

    const states = game ? ORDER.filter((id) => id === 'imageEffects' || (id === 'xplane' ? xplane : here[id])).map((id) => [id, inGame(data, game, id)]) : [];
    const possible = states.filter(([, state]) => state.on || state.can);
    const open = states.filter(([, state]) => state.can && !state.elsewhere).length;
    const picker = games.length
      ? `<select id="componentGame" class="select-control" ${off}>${game ? '' : `<option value="" selected>${th('Choose a game…')}</option>`}${games.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === game?.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select>`
      : `<button class="button primary" data-page="library">${th('Library')}</button>`;
    const text = !games.length ? [t('No games with OptiShade yet'), t('Install OptiShade in a game from the Library first. Then choose it here.')]
      : !game ? [t('Choose a game first'), t('You then see what it has, and can install or remove components in it.')]
        : [t('{count} of {total} components are in {game}', { count: possible.filter(([, state]) => state.on).length, total: possible.length, game: game.name }), t('Tick several to install or remove them together. You see every file before anything changes.')];
    const bar = `<section class="component-game surface-card ${game ? '' : 'is-asking'}"><div class="component-game-pick"><label for="componentGame">${th('Which game?')}</label>${games.length ? `<span class="select-wrap">${picker}</span>` : picker}</div>
        <div class="component-game-text"><strong>${escapeHtml(text[0])}</strong><small>${escapeHtml(text[1])}</small></div>
        ${open ? `<button class="button secondary" data-action="component-tick-all" ${off}>${th('Tick all not installed')}</button>` : ''}</section>`;

    const ticked = pickedParts(data, gameId, picks);
    const both = ticked.install.length + ticked.remove.length;
    const run = game && both ? `<div class="component-picked surface-card" role="status"><strong>${th('{count} ticked', { count: both })}</strong><div class="component-head-actions"><button class="button secondary" data-action="component-tick-none" ${off}>${th('Untick all')}</button>${ticked.remove.length ? `<button class="button secondary" data-action="component-picked-remove" ${off}>${th('Remove {count} from {game}', { count: ticked.remove.length, game: escapeHtml(game.name) })}</button>` : ''}${ticked.install.length ? `<button class="button primary" data-action="component-picked-install" ${off}>${th('Install {count} in {game}', { count: ticked.install.length, game: escapeHtml(game.name) })}</button>` : ''}</div></div>` : '';

    const have = store.filter((item) => item.state !== 'missing' && item.state !== 'problem');
    // Everything not on this PC yet that can be downloaded here. (Effect packs are on the Image Effects page.)
    const missing = store.filter((item) => (item.state === 'missing' || item.state === 'problem') && item.downloadable !== false).length;
    const newer = store.filter((item) => item.state === 'update');
    const used = store.reduce((sum, item) => sum + (item.bytes || 0) + (item.oldBytes || 0), 0);
    const pc = `<div class="effects-toolbar included-head"><div><strong>${th('{have} of {total} ready on this PC', { have: have.length, total: store.length })}</strong><small>${used ? th('{size} used.', { size: size(used) }) : ''}</small></div>
        <div class="component-head-actions">${missing ? `<button class="button secondary" data-action="component-download-all" ${off}>${thn('Download {count} missing', 'Download all {count} missing', missing, { count: missing })}</button>` : ''}${newer.length ? `<button class="button primary" data-action="component-update-all" ${off}>${newer.length === 1 ? th('Update {name}', { name: escapeHtml(libraryName(newer[0].id)) }) : th('Update all {count}', { count: newer.length })}</button>` : ''}</div></div>`;
    return `${bar}${pc}
      <section class="component-grid real-components">${cards.join('')}</section>${run}
      <aside class="notice-card"><span class="notice-icon">ⓘ</span><div><strong>${th('Downloaded and installed are two things')}</strong><p>${th('Downloading puts one copy on this PC. A game only uses it once it\'s installed in that game. Deleting a download never changes a game.')}</p></div></aside>`;
  }

  // What one of your own add-ons is, as a sentence.
  function ownAddonText(item) {
    if (item.name && item.version) return t('Your add-on: {name} {version}.', { name: item.name, version: item.version });
    if (item.name) return t('Your add-on: {name}.', { name: item.name });
    if (item.version) return t('Your add-on {version}.', { version: item.version });
    return t('Your add-on.');
  }

  /** One game's parts, each with its own add or remove (the game page). */
  function gameParts(data, gameId) {
    const game = data.games.find((item) => item.id === gameId);
    if (!game) return `<div class="empty-state compact is-loading"><span>◈</span><h3>${th('Reading components…')}</h3></div>`;
    const id = escapeHtml(game.id);
    const row = (name, text, tag = '', tone = '') => `<div class="update-row part-row"><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(text)}</small></div>${tag ? badge(tag, tone) : ''}</div>`;
    const about = Object.fromEntries(data.core.map((item) => [item.id, item.what]));
    const vr = game.headset ? [t('Includes VR (experimental): your look, neural rendering and frame generation in your headset.'), game.headsetLog ? t('Last VR session: {details}.', { details: [game.headsetLog.runtime, game.headsetLog.graphics, game.headsetLog.look, game.headsetLog.frames].filter(Boolean).join(' · ') }) : ''].filter(Boolean).join(' ') : '';
    const rows = [
      game.mode === 'full' ? row('Fusion Engine', about['upscaling-runtime'] || '', t('In this game'), 'success') : '',
      ...ORDER.map((part) => [part, inGame(data, game, part)]).filter(([, state]) => state.on || state.elsewhere).map(([part, state]) => row(libraryName(part), state.elsewhere ? state.why : part === 'imageEffects' ? about['effects-runtime'] || '' : LIBRARY[part] ? [t(LIBRARY[part].what), part === 'optimfg' ? vr : ''].filter(Boolean).join(' ') : '', state.elsewhere ? t('Detected') : state.update ? t('Update ready') : t('In this game'), state.update || !state.on ? 'warning' : 'success')),
      ...(game.ownAddons || []).map((file) => row(file, t('Your own add-on'), t('In this game'), 'success')),
    ].join('');
    return `<article class="surface-card"><div class="surface-head"><div><h3>${th('In this game')}</h3><p>${th('Install, update and remove them on the Components page, all in one place.')}</p></div><div class="component-head-actions"><button class="button primary" data-action="components-for-game" data-id="${id}">${th('Change components')}</button><button class="button secondary" data-action="addons-for-game" data-id="${id}">${th('Your own add-ons')}</button></div></div><div class="update-rows">${rows}</div></article>`;
  }

  function offerLine(offer) {
    if (!offer) return '';
    return offer.reason || '';
  }

  // Add-on files the user brought themselves, for any game.
  function ownSection(data, game) {
    const all = data.ownAddons || [];
    const usable = game && !game.sharedEffects;
    const note = !game ? t('Install OptiShade in a game first.')
      : game.sharedEffects ? t('{game} uses your own effects mod, so add-ons go in that mod\'s folder.', { game: game.name })
        : !game.imageEffects ? t('Add-ons need Image Effects, which is off in this game.')
          : t('This game takes {extension} files.', { extension: `.addon${game.bitness}` });
    const rows = all.map((item) => {
      const on = game && (game.ownAddons || []).some((name) => name.toLowerCase() === item.file.toLowerCase());
      const fits = game && item.bitness === game.bitness;
      const users = data.games.filter((other) => (other.ownAddons || []).some((name) => name.toLowerCase() === item.file.toLowerCase())).map((other) => other.name);
      const change = !usable ? '' : on ? `<button class="button secondary" data-action="own-addon-change" data-id="${escapeHtml(game.id)}" data-file="${escapeHtml(item.file)}" data-include="0">${th('Remove from this game')}</button>`
        : !fits ? `<small class="component-note">${th('Not for this game.')}</small>`
          : game.imageEffects ? `<button class="button primary" data-action="own-addon-change" data-id="${escapeHtml(game.id)}" data-file="${escapeHtml(item.file)}" data-include="1">${th('Add to {game}', { game: escapeHtml(game.name) })}</button>` : `<small class="component-note">${th('Needs Image Effects.')}</small>`;
      const forget = users.length ? '' : `<button class="text-action danger-text" data-action="own-addon-forget" data-file="${escapeHtml(item.file)}">${th('Delete OptiShade\'s copy')}</button>`;
      const text = [item.name, item.version, users.length ? t('in {games}', { games: users.join(', ') }) : t('not in any game')].filter(Boolean).join(' · ');
      return `<div class="update-row part-row"><div><strong>${escapeHtml(item.file)}</strong><small>${escapeHtml(text)}</small></div>${badge(on ? t('In this game') : t('Not added'), on ? 'success' : 'neutral')}<div class="update-row-actions">${change}${forget}</div></div>`;
    }).join('');
    return `<article class="surface-card own-addons"><div class="surface-head"><div><h3>${th('Your own add-ons')}</h3><p>${escapeHtml(note)}</p></div><button class="button primary" data-action="own-addon-import" data-id="${escapeHtml(game?.id || '')}">${th('Add a file…')}</button></div>
      <div class="own-addons-drop" aria-hidden="true">${usable ? th('Drag and drop your {extension} here to install', { extension: `.addon${game.bitness}` }) : th('Drag and drop an add-on file here')}</div>
      <div class="update-rows">${rows || `<p class="install-footnote">${th('Nothing added yet. OptiShade checks each file and shows you what changes before it goes in.')}</p>`}</div>
      <p class="install-footnote">${th('Add-ons run inside your game, so only use ones you trust, and never in online games with anti-cheat.')}</p></article>`;
  }

  /** Add-ons for one installed game: OptiMFG, GlassFix, and what isn't available yet. */
  function addonsPage(data, selectedId) {
    const installed = data.games.filter((game) => game.installed);
    const game = installed.find((item) => item.id === selectedId) || installed[0] || null;
    const picker = installed.length
      ? `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="addonGame" class="select-control">${installed.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === game?.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>`
      : '';
    const usable = game ? data.addons.filter((addon) => game[addon.id] || game.offers[addon.id]?.state === 'available' || (addon.id === 'atmosphere' || addon.id === 'glassFix') && game.offers[addon.id]?.state !== 'unavailable') : [];
    const cards = usable.map((addon) => {
      let state = N_('Not available');
      let tone = 'neutral';
      let action = '';
      let reason = '';
      if (!addon.available) {
        reason = addon.unavailableReason || '';
      } else if (!game) {
        reason = t('Install OptiShade in a game first.');
      } else {
        const offer = game.offers[addon.id];
        const on = Boolean(game[addon.id]);
        const found = on ? null : game.elsewhere?.[addon.id] || null;
        const id = escapeHtml(game.id);
        const have = game.versions?.[addon.id] || null;
        const behind = on && addon.latest && have && compareVersions(addon.latest, have) > 0;
        if (behind) {
          state = N_('Update ready');
          tone = 'warning';
          reason = have
            ? t('Version {version} is out (this game has {have}). You see what changes before it updates.', { version: addon.latest, have })
            : t('Version {version} is out. You see what changes before it updates.', { version: addon.latest });
          action = `<button class="button primary" data-action="addon-change" data-id="${id}" data-addon="${escapeHtml(addon.id)}" data-include="1">${th('Update to {version}', { version: escapeHtml(addon.latest) })}</button>`;
        } else if (on) {
          state = N_('Installed');
          tone = 'success';
          action = `<button class="button secondary" data-action="addon-change" data-id="${id}" data-addon="${escapeHtml(addon.id)}" data-include="0">${th('Remove')}</button>`;
        } else if (found && !(found.offer && offer?.state === 'available')) {
          state = N_('Detected');
          tone = found.works ? 'success' : 'warning';
          reason = found.text;
        } else if (offer?.state === 'available') {
          state = found ? N_('Detected') : N_('Available');
          if (found) { tone = found.works ? 'success' : 'warning'; reason = found.text; }
          action = `<button class="button primary" data-action="addon-change" data-id="${id}" data-addon="${escapeHtml(addon.id)}" data-include="1">${th('Add to {game}', { game: escapeHtml(game.name) })}</button>`;
          if (['glassFix', 'atmosphere'].includes(addon.id) && !game.imageEffects) {
            action = `<button class="button secondary" disabled>${th('Needs Image Effects')}</button>`;
            reason = t('Turn on Image Effects for this game first: open it in the Library and press Update.');
          }
        } else {
          reason = offerLine(offer) || t('Not available for this game.');
        }
      }
      const shownState = t(state);
      const credit = addon.attribution ? `<small class="addon-credit">${escapeHtml(addon.attribution)}${addon.link ? ` · ${escapeHtml(addon.link.replace(/^https:\/\//, ''))}` : ''}</small>` : '';
      return `<article class="addon-card surface-card">
          <div class="addon-card-top"><span class="addon-icon">${escapeHtml(addon.icon)}</span><div>${badge(shownState, tone)}<small>${addon.latest ? th('Version {version}', { version: escapeHtml(addon.latest) }) : th('By {author}', { author: escapeHtml(addon.by) })}</small></div></div>
          <h3>${escapeHtml(addon.name)}${addon.by && addon.by !== 'OptiShade' ? ` <span class="addon-by">${th('by {author}', { author: escapeHtml(addon.by) })}</span>` : ''}</h3>
          <p>${escapeHtml(addon.what)}</p>
          ${credit}
          ${reason ? `<p class="addon-reason">${escapeHtml(reason)}</p>` : ''}
          <div class="addon-card-footer"><span class="addon-state ${tone === 'success' ? 'enabled' : ''}"><i></i>${escapeHtml(shownState)}</span>${action}</div>
        </article>`;
    }).join('');
    // FS24 Native Tonemapper by Lupo (Microsoft Flight Simulator 2024 only), laid out like the cards above.
    let toneCard = '';
    if (game?.toneMapper) {
      const mine = game.toneMapper === 'optishade', theirs = game.toneMapper === 'own';
      const stale = mine && game.toneMapperStale;
      const state = stale ? t('Shaders out of date') : mine ? t('Installed') : theirs ? t('Installed by you') : t('Available');
      const tone = stale ? 'warning' : mine || theirs ? 'success' : 'neutral';
      const id = escapeHtml(game.id);
      const action = mine
        ? `${stale ? `<button class="button primary" data-action="tonemapper-prepare" data-id="${id}">${th('Prepare shaders again')}</button>` : ''}<button class="button secondary" data-action="addon-change" data-id="${id}" data-addon="toneMapper" data-include="0">${th('Remove')}</button>`
        : theirs ? '' : `<button class="button primary" data-action="addon-change" data-id="${id}" data-addon="toneMapper" data-include="1">${th('Add to {game}', { game: escapeHtml(game.name) })}</button>`;
      const version = data.toneMapper?.version;
      toneCard = `<article class="addon-card surface-card">
          <div class="addon-card-top"><span class="addon-icon">◐</span><div>${badge(state, tone)}<small>${version ? th('Version {version}', { version: escapeHtml(version) }) : th('By {author}', { author: 'Lupo' })}</small></div></div>
          <h3>FS24 Native Tonemapper <span class="addon-by">${th('by {author}', { author: 'Lupo' })}</span></h3>
          <p>${th('Natural eye, film looks and HDR10 for Microsoft Flight Simulator 2024, controlled from its EFB tablet app. OptiShade downloads the author\'s official release and prepares its shaders. Free, and not part of OptiShade.')}</p>
          <small class="addon-credit">FS24 Native Tonemapper by Lupo · github.com/SVitalini/FS24-Native-Tonemapper</small>
          ${theirs ? `<p class="addon-reason">${game.elsewhere?.toneMapper ? escapeHtml(game.elsewhere.toneMapper.text) : th('You installed it yourself, so OptiShade leaves it alone.')}</p>` : ''}
          ${stale ? `<p class="addon-reason">${th('Microsoft Flight Simulator 2024 has updated since its shaders were prepared. Prepare them again so it keeps working.')}</p>` : ''}
          <div class="addon-card-footer"><span class="addon-state ${tone === 'success' ? 'enabled' : ''}"><i></i>${escapeHtml(state)}</span>${action}</div>
        </article>`;
    }
    const count = usable.length + (toneCard ? 1 : 0);
    // An odd number of cards: the last space says more are on the way.
    const soon = game && count % 2 === 1 ? `<article class="addon-card surface-card addon-soon">
          <div class="addon-card-top"><span class="addon-icon">＋</span><div>${badge(t('Coming soon'), 'neutral')}</div></div>
          <h3>${th('More coming soon')}</h3>
          <p>${th('More add-ons for your games are on the way. Have one in mind? Suggest it in Help.')}</p>
        </article>` : '';
    let empty = installed.length ? '' : `<div class="empty-state compact"><span>＋</span><h3>${th('No games with OptiShade yet')}</h3><p>${th('Install OptiShade in a game from the Library, then add extras here.')}</p></div>`;
    return { picker, body: `${empty}${cards || toneCard ? `<section class="addon-grid">${cards}${toneCard}${soon}</section>` : ''}${ownSection(data, game)}
      <aside class="notice-card"><span class="notice-icon">ⓘ</span><div><strong>${th('You see every change first')}</strong><p>${th('Adding or removing an add-on shows you the exact files first, just like an install. OptiShade changes only those.')}</p></div></aside>`, gameId: game?.id || null };
  }

  window.OptiShadeComponentsView = Object.freeze({ componentsPage, addonsPage, gameParts, removeText, libraryName, optionsOf, chosenGame, inGame, installOptions, pickedParts, storeFor, ORDER });
})();
