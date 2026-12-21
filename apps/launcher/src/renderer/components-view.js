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
    dlssg: { name: N_('RTX 20 and 30 frame generation'), icon: '◍', what: N_('Lets games that only offer DLSS frame generation run it on your card.'), has: (game) => game.optimfg },
    upscalers: { name: N_('XeSS and FSR files'), icon: '▤', what: N_('The newest from Intel and AMD. OptiMFG needs them to use XeSS.'), has: (game) => game.upscalers },
    nvidia: { name: N_('NVIDIA DLSS files'), icon: '▣', what: N_('NVIDIA\'s newest DLSS files for upscaling, ray reconstruction and frame generation, used in place of a game\'s older ones.'), has: (game) => game.nvidia },
    neural: { name: N_('Neural rendering model'), icon: '◆', what: N_('The DLSS 5 neural rendering model for your card. Off in a game until you turn it on in the menu.'), has: (game) => game.dlss5 },
    glassFix: { name: 'GlassFix', by: 'IFreemz', icon: '▱', what: N_('Sharper, steadier glass cockpit screens with DLSS and FSR in Microsoft Flight Simulator 2024.'), has: (game) => game.glassFix },
    atmosphere: { name: 'AtmosphereMod', by: 'tomwhoca', icon: '☼', what: N_('Realistic haze, sky and cloud lighting for Microsoft Flight Simulator 2024. It\'s built from your copy of the sim when you add it.'), has: (game) => game.atmosphere },
  };
  // In the window's language.
  const libraryName = (id) => (LIBRARY[id]?.name ? t(LIBRARY[id].name) : id);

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

  // Every card is the same: icon and state, name, what it is, version and space, then its buttons at the bottom.
  function cardShell({ id = '', icon, label, tone, title, by = '', what, version, space, note = '', actions = '', kind = '', notice = '' }) {
    return `
      <article class="component-card surface-card ${kind}" ${id ? `data-component="${escapeHtml(id)}"` : ''}>
        <div class="component-card-top"><span class="component-icon">${escapeHtml(icon)}</span>${badge(label, tone)}</div>
        <h3>${escapeHtml(title)}${by ? ` <span class="addon-by">${th('by {author}', { author: escapeHtml(by) })}</span>` : ''}</h3>
        <p>${escapeHtml(what)}</p>
        <div class="component-meta"><span>${th('Version')}<strong title="${escapeHtml(version)}">${escapeHtml(version)}</strong></span><span>${th('Space')}<strong title="${escapeHtml(space)}">${escapeHtml(space)}</strong></span></div>
        ${notice ? `<p class="component-notice">${escapeHtml(notice)}</p>` : ''}
        <div class="component-card-actions">${actions || `<small class="component-note">${escapeHtml(note)}</small>`}</div>
      </article>`;
  }

  function storeCard(data, item, busy) {
    const about = LIBRARY[item.id];
    const working = busy?.id === item.id;
    const [label, tone] = working ? [busy.removing ? N_('Removing') : N_('Downloading'), 'warning'] : STATES[item.state] || STATES.problem;
    const id = escapeHtml(item.id);
    const off = busy ? 'disabled' : '';
    const own = item.id === 'neural' && data.dlss5 ? (data.dlss5.version ? t('Yours ({version})', { version: data.dlss5.version }) : t('Yours')) : item.id === 'nvidia' && data.dlssVersion ? t('DLSS {version} (your choice)', { version: data.dlssVersion }) : item.id === 'nvidia' && (data.nvidiaOwn || []).some((file) => file.yours) ? t('{version} and your files', { version: item.version }) : null;
    const version = item.state === 'update' && item.latest ? `${item.version} → ${item.latest}` : own || item.version;
    const space = item.state === 'included' ? t('Comes with OptiShade') : item.bytes || item.oldBytes ? t('{size} on this PC', { size: size((item.bytes || 0) + (item.state === 'included' ? 0 : item.oldBytes || 0)) }) : item.downloadMb ? t('About {mb} MB to download', { mb: item.downloadMb }) : t('Not on this PC');
    const buttons = [];
    if (working) buttons.push(`<small class="component-note" data-component-progress="${id}">${escapeHtml(busy.detail || (busy.removing ? t('Removing…') : t('Starting…')))}</small>`);
    else {
      if (item.state === 'missing' && item.downloadable !== false) buttons.push(`<button class="button primary" data-action="component-download" data-id="${id}" ${off}>${th('Download')}</button>`);
      if (item.state === 'update') buttons.push(`<button class="button primary" data-action="component-download" data-id="${id}" ${off}>${th('Update')}</button>`);
      if (item.state === 'ready' || item.state === 'update') buttons.push(`<button class="button secondary" data-action="component-remove" data-id="${id}" ${off}>${th('Remove')}</button>`);
      if (item.state === 'included' && item.oldBytes) buttons.push(`<button class="button secondary" data-action="component-remove" data-id="${id}" ${off}>${th('Clear {size}', { size: escapeHtml(size(item.oldBytes)) })}</button>`);
      if (item.state === 'problem') buttons.push(`<button class="button secondary" data-action="component-download" data-id="${id}" ${off}>${th('Download again')}</button>`);
      if (OPTIONS[item.id]) buttons.push(`<button class="button secondary" data-action="component-options" data-id="${id}" ${off}>${th('Options…')}</button>`);
    }
    return cardShell({ id: item.id, icon: about.icon, label: t(label), tone, title: libraryName(item.id), by: about.by, what: item.problem || t(about.what), version: version || t('Newest'), space, note: t('Nothing to do here'), actions: buttons.join('') });
  }

  // Built by OptiShade: always here.
  function includedCard(item) {
    const [label, tone] = STATES.included;
    return cardShell({ icon: item.icon, label: t(label), tone, title: item.name, what: item.what, version: item.version, space: t('Comes with OptiShade'), note: t('Updates with OptiShade') });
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

  /** @param {object} data components:list  @param {{busy?: object|null}} view */
  function componentsPage(data, { busy = null } = {}) {
    const here = Object.fromEntries(data.store.map((item) => [item.id, item]));
    const core = Object.fromEntries(data.core.map((item) => [item.id, item]));
    const card = (id) => (here[id] ? storeCard(data, here[id], busy) : '');
    const unannounced = cardShell({ kind: 'component-unannounced', icon: '?', label: t('Coming later'), tone: 'neutral', title: t('Unannounced component'), what: t('Something new for OptiShade is on the way. Details when it\'s ready.'), version: '–', space: '–', note: t('Nothing to do yet') });
    // FS24 Native Tonemapper by Lupo: OptiShade installs the author's official release into Microsoft Flight
    // Simulator 2024 from the game's install review (Library), with his permission. Named as he asks, with its licence.
    const toneGame = data.games.find((game) => game.toneMapper);
    // Its shaders prepared for an older version of the sim (MSFS 2024 updated since): said on the card, with a button.
    const toneStale = toneGame?.toneMapper === 'optishade' && toneGame.toneMapperStale;
    const toneActions = data.games.filter((game) => game.toneMapper).slice(0, 1).map((game) => (game.toneMapper === 'optishade'
      ? `${toneStale ? `<button class="button primary" data-action="tonemapper-prepare" data-id="${escapeHtml(game.id)}">${th('Prepare shaders again')}</button>` : ''}<button class="button secondary" data-action="addon-change" data-id="${escapeHtml(game.id)}" data-addon="toneMapper" data-include="0">${th('Remove')}</button>`
      : `<button class="button primary" data-action="addon-change" data-id="${escapeHtml(game.id)}" data-addon="toneMapper" data-include="1">${th('Install')}</button>`)).join('');
    const toneMapper = cardShell({ kind: 'component-addon', icon: '◐', label: toneStale ? t('Shaders out of date') : toneGame?.toneMapper === 'optishade' ? t('Installed') : t('Available'), tone: toneStale ? 'warn' : toneGame?.toneMapper === 'optishade' ? 'good' : 'neutral', title: 'FS24 Native Tonemapper', by: 'Lupo', what: t('Natural eye, film looks and HDR10 for Microsoft Flight Simulator 2024, controlled from its EFB tablet app. OptiShade downloads the author\'s official release and prepares its shaders. Free, and not part of OptiShade.'), note: toneGame ? '' : t('Install OptiShade in Microsoft Flight Simulator 2024 first.'), version: data.toneMapper?.version || '–', space: t('In the game folder'), actions: toneActions, notice: toneStale ? t('Microsoft Flight Simulator 2024 has updated since its shaders were prepared. Prepare them again so it keeps working.') : '' });
    const cards = [
      includedCard(core['upscaling-runtime']), includedCard(core['effects-runtime']), card('neural'),
      card('optimfg'), card('upscalers'), card('nvidia'),
      card('dlssg'), card('glassFix'), card('atmosphere'), toneMapper, unannounced,
    ].join('');
    const have = data.store.filter((item) => item.state !== 'missing' && item.state !== 'problem');
    // Everything not on this PC yet that can be downloaded here. (Effect packs are on the Image Effects page.)
    const missing = data.store.filter((item) => (item.state === 'missing' || item.state === 'problem') && item.downloadable !== false).length;
    const newer = data.store.filter((item) => item.state === 'update');
    const used = data.store.reduce((sum, item) => sum + (item.bytes || 0) + (item.oldBytes || 0), 0);
    const head = `<div class="effects-toolbar included-head"><div><strong>${th('{have} of {total} ready on this PC', { have: have.length, total: data.store.length })}</strong><small>${used ? `${th('{size} used.', { size: size(used) })} ` : ''}${th('Download once, use in every game. Add one to a game from that game\'s page.')}</small></div>
        <div class="component-head-actions">${missing ? `<button class="button primary" data-action="component-download-all" ${busy ? 'disabled' : ''}>${thn('Download {count} missing', 'Download all {count} missing', missing, { count: missing })}</button>` : ''}${newer.length ? `<button class="button primary" data-action="component-update-all" ${busy ? 'disabled' : ''}>${newer.length === 1 ? th('Update {name}', { name: escapeHtml(libraryName(newer[0].id)) }) : th('Update all {count}', { count: newer.length })}</button>` : ''}<button class="button secondary" data-page="library">${th('Library')}</button></div></div>`;
    return `${head}
      <section class="component-grid real-components">${cards}</section>
      <aside class="notice-card"><span class="notice-icon">ⓘ</span><div><strong>${th('Downloads and games are separate')}</strong><p>${th('Downloading, updating or removing something here never changes a game. A game gets its own copy when you add it, and anything missing is downloaded then. Nothing runs in the background.')}</p></div></aside>`;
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
    const full = game.mode === 'full';
    const addon = (name) => data.addons.find((item) => item.id === name);
    const behind = (name) => Boolean(game[name] && addon(name)?.latest && game.versions?.[name] && compareVersions(addon(name).latest, game.versions[name]) > 0);
    const vr = game.offers.headset?.state === 'available' || game.headset;
    const optimfgText = [
      game.offers.optimfg?.builtIn === true ? game.offers.optimfg.reason : t('Multi Frame Generation, set on the Performance page in game.'),
      vr ? t('Includes VR (experimental): your look, neural rendering and frame generation in your headset.') : '',
      vr && game.headsetLog ? t('Last VR session: {details}.', { details: [game.headsetLog.runtime, game.headsetLog.graphics, game.headsetLog.look, game.headsetLog.frames].filter(Boolean).join(' · ') }) : '',
    ].filter(Boolean).join(' ');
    const parts = [
      full && { id: 'imageEffects', name: t('Image Effects'), text: t('Looks, effect packs and the Look editor. GlassFix, AtmosphereMod and part of neural rendering run inside it, so they pause while it\'s off.'), on: game.imageEffects, offer: { state: 'available' } },
      { id: 'dlss5', name: t('Neural rendering model'), text: t('DLSS 5 neural rendering for your card. Off until you turn it on in the menu.'), on: game.dlss5, offer: game.offers.neural },
      { id: 'optimfg', name: t('OptiMFG frame generation'), text: optimfgText, on: game.optimfg, offer: game.offers.optimfg },
      { id: 'nvidia', name: t('NVIDIA\'s newest DLSS files'), text: t('Used in place of the game\'s older ones. The game\'s own files aren\'t touched.'), on: game.nvidia, offer: game.offers.nvidia },
      full && { id: 'upscalers', name: t('XeSS and FSR files'), text: t('The newest from Intel and AMD. OptiMFG needs them to use XeSS.'), on: game.upscalers, offer: { state: 'available' } },
      (game.xplane || game.offers.xplane) && { id: 'xplane', name: t('X-Plane depth and motion'), text: t('Adds a small plugin to X-Plane\'s {folder} folder. It only reads the camera and the aircraft\'s position, and lets Fusion Engine read X-Plane\'s depth, so neural rendering and frame generation use X-Plane\'s real depth and motion. The menu\'s Performance page can turn that off, and has DLAA (experimental).', { folder: 'Resources/plugins' }), on: game.xplane, offer: game.offers.xplane },
      addon('glassFix') && game.offers.glassFix?.state !== 'unavailable' && { id: 'glassFix', name: t('GlassFix by IFreemz'), text: addon('glassFix').what, on: game.glassFix, offer: game.offers.glassFix, needsEffects: true, update: behind('glassFix') ? addon('glassFix').latest : null },
      addon('atmosphere') && game.offers.atmosphere?.state !== 'unavailable' && { id: 'atmosphere', name: t('AtmosphereMod by tomwhoca'), text: addon('atmosphere').what, on: game.atmosphere, offer: game.offers.atmosphere, needsEffects: true, update: behind('atmosphere') ? addon('atmosphere').latest : null },
    ].filter(Boolean);
    const yours = game.sharedEffects ? [] : (data.ownAddons || []).filter((item) => item.bitness === game.bitness);
    for (const item of yours) parts.push({ id: `own:${item.file}`, name: item.file, text: ownAddonText(item), on: (game.ownAddons || []).some((name) => name.toLowerCase() === item.file.toLowerCase()), own: item.file, offer: { state: 'available' }, needsEffects: true });
    const rows = parts.map((part) => {
      let action;
      if (part.own && (part.on || game.imageEffects)) action = `<button class="button ${part.on ? 'secondary' : 'primary'}" data-action="own-addon-change" data-id="${id}" data-file="${escapeHtml(part.own)}" data-include="${part.on ? 0 : 1}">${part.on ? th('Remove') : th('Add')}</button>`;
      else if (part.on) action = `${part.update ? `<button class="button primary" data-action="addon-change" data-id="${id}" data-addon="${part.id}" data-include="1">${th('Update to {version}', { version: escapeHtml(part.update) })}</button>` : ''}<button class="button secondary" data-action="addon-change" data-id="${id}" data-addon="${part.id}" data-include="0">${th('Remove')}</button>`;
      else if (part.offer?.state !== 'available') action = `<small class="component-note">${escapeHtml(part.offer?.reason || t('Not available for this game.'))}</small>`;
      else if (part.needsEffects && !game.imageEffects) action = `<small class="component-note">${th('Needs Image Effects.')}</small>`;
      else action = `<button class="button primary" data-action="addon-change" data-id="${id}" data-addon="${part.id}" data-include="1">${th('Add')}</button>`;
      return `<div class="update-row part-row"><div><strong>${escapeHtml(part.name)}</strong><small>${escapeHtml(part.text)}</small></div>${badge(part.on ? t('In this game') : t('Not added'), part.on ? 'success' : 'neutral')}<div class="update-row-actions">${action}</div></div>`;
    }).join('');
    return `<article class="surface-card"><div class="surface-head"><div><h3>${th('Components')}</h3><p>${th('Add or remove each one on its own. You see what changes first.')}</p></div>${game.sharedEffects ? '' : `<button class="button secondary" data-action="own-addon-import" data-id="${id}">${th('Add your own add-on…')}</button>`}</div><div class="update-rows">${rows}</div></article>`;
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
        } else if (offer?.state === 'available') {
          state = N_('Available');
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
          ${theirs ? `<p class="addon-reason">${th('You installed it yourself, so OptiShade leaves it alone.')}</p>` : ''}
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

  window.OptiShadeComponentsView = Object.freeze({ componentsPage, addonsPage, gameParts, removeText, libraryName, optionsOf });
})();
