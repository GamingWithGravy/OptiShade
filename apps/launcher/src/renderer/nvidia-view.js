// NVIDIA settings page: one game's driver settings (DLSS presets, frame limit, power mode).
// Exposes window.OptiShadeNvidiaView for renderer.js.
(function defineNvidiaView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  // Options are [id, label, params]: the label is English (marked with N_) and translated where shown with t(label, params).
  // params false: the label is shown as it is (a number with its unit).
  const LATEST = ['latest', N_('Newest NVIDIA recommends')];
  const preset = (letter) => [letter, N_('Preset {letter}'), { letter }];
  const FIELDS = [
    { id: 'sr', label: N_('DLSS Super Resolution preset'), note: N_('Which DLSS model upscales the game. K is the DLSS 4 transformer model. L and M are newer and heavier, made for Performance and Ultra Performance.'), options: [['default', N_('Game\'s own (driver default)')], LATEST, preset('J'), preset('K'), preset('L'), preset('M')] },
    { id: 'rr', label: N_('DLSS Ray Reconstruction preset'), note: N_('Only for games with ray reconstruction.'), options: [['default', N_('Game\'s own (driver default)')], LATEST, preset('D'), preset('E')] },
    { id: 'fg', label: N_('DLSS Frame Generation preset'), note: N_('Only for games with DLSS frame generation.'), options: [['default', N_('Game\'s own (driver default)')], LATEST, preset('A'), preset('B'), preset('C')] },
    { id: 'maxFps', label: N_('Frame rate limit'), note: N_('Caps the frame rate in this game. Setting it just under your screen\'s refresh rate also keeps your card cooler.'), options: [['default', N_('Off (driver default)')], ...[30, 40, 50, 60, 72, 75, 90, 100, 117, 120, 138, 141, 144, 158, 165, 224, 240].map((fps) => [String(fps), `${fps} fps`, false])] },
    { id: 'smoothMotion', label: N_('NVIDIA Smooth Motion'), note: N_('NVIDIA\'s own frame generation for RTX 40 and 50 cards. With OptiShade in the game it can leave the screen black while the sound keeps playing, so you can block it here. Use OptiMFG or the game\'s own frame generation instead.'), options: [['default', N_('Allowed (driver default)')], ['blocked', N_('Blocked in this game')]] },
    { id: 'powerMode', label: N_('Power management'), note: N_('Normal lets your card slow down when it isn\'t busy.'), options: [['default', N_('Driver default')], ['optimal', N_('Optimal power')], ['adaptive', N_('Normal')], ['max', N_('Prefer maximum performance')]] },
  ];

  // A preset set by another program that isn't in the list here. NVIDIA counts them by letter.
  function otherPreset(id, value) {
    return ['sr', 'rr', 'fg'].includes(id) && value >= 1 && value <= 26 ? t('Preset {letter} (set elsewhere)', { letter: String.fromCharCode(64 + value) }) : t('Set elsewhere ({value})', { value });
  }

  function select(field, value) {
    const options = field.options.some(([id]) => id === value) ? field.options : [...field.options, [value, value.startsWith('other:') ? otherPreset(field.id, Number(value.slice(6))) : field.id === 'maxFps' ? `${value} fps` : value, false]];
    return `<label class="nvidia-field"><span><strong>${escapeHtml(t(field.label))}</strong><small>${escapeHtml(t(field.note))}</small></span><select class="select-control" data-nvidia-field="${field.id}">${options.map(([id, label, params]) => `<option value="${escapeHtml(id)}" ${id === value ? 'selected' : ''}>${escapeHtml(params === false ? label : t(label, params))}</option>`).join('')}</select></label>`;
  }

  // The card's own power limit: shares of its default, from the lowest the card takes.
  function powerCard(card, state) {
    const levels = [100, 90, 85, 80, 75, 70].map((percent) => [percent, Math.round(card.default * percent / 100)]).filter(([, watts]) => watts >= card.min);
    if (!levels.some(([, watts]) => watts === card.min)) levels.push([Math.round(card.min / card.default * 100), card.min]);
    const wanted = state.powerDraft ?? card.limit;
    const options = levels.map(([percent, watts]) => `<option value="${watts}" ${watts === wanted ? 'selected' : ''}>${watts} W · ${percent === 100 ? th('the card\'s default') : `${percent}%`}</option>`);
    if (!levels.some(([, watts]) => watts === wanted)) options.push(`<option value="${wanted}" selected>${wanted} W · ${th('current')}</option>`);
    const fixed = card.min >= card.default;
    return `<article class="surface-card"><div class="surface-head"><div><h3>${th('Card power limit')}</h3><p>${th('The best way to run cooler. The picture stays the same, only the top speed drops a little.')}</p></div></div>
      ${fixed ? `<p class="install-footnote">${th('This card\'s limit can\'t be changed.')}</p>` : `<div class="power-row"><select class="select-control" data-nvidia-power aria-label="${th('Card power limit')}">${options.join('')}</select><button class="button primary" data-action="nvidia-power" ${wanted !== card.limit && !state.busy ? '' : 'disabled'}>${th('Apply')}</button></div>`}
      <p class="install-footnote">${th('Applies to every game. Windows asks for permission, and it resets to the card\'s default when you restart your PC. It never goes above the default. While it\'s set, neural rendering\'s own power limit stays out of the way.')}</p></article>`;
  }

  // This game's DLSS files: the version of each in the game now, and another one from NVIDIA's releases, file by file
  // (what DLSS Swapper does, kept to OptiShade's own copies so the two never fight over the same files).
  function dlssCard(state) {
    const head = `<div class="surface-head"><div><h3>${th('DLSS versions for this game')}</h3><p>${th('Pick a version for upscaling, ray reconstruction and frame generation separately. Straight from NVIDIA.')}</p></div></div>`;
    const dlss = state.dlss;
    if (!dlss || (!dlss.data && !dlss.error)) return `<article class="surface-card">${head}<p class="install-footnote">${th('Reading this game\'s DLSS files…')}</p></article>`;
    if (dlss.error) return `<article class="surface-card">${head}<div class="game-attention danger"><p>${escapeHtml(dlss.error)}</p></div></article>`;
    const data = dlss.data;
    if (!data.installed || !data.hasDlssFiles) {
      return `<article class="surface-card">${head}<p class="install-footnote">${data.installed ? th('This game doesn\'t have OptiShade\'s DLSS files yet.') : th('OptiShade isn\'t in this game yet.')} ${th('Install or update it from the Library with "{option}" ticked, then pick versions here.', { option: th('NVIDIA\'s newest DLSS files') })}</p></article>`;
    }
    const pinned = data.pinned.replace(/^v/, '');
    const swapped = data.files.filter((file) => file.changed);
    const rows = data.files.map((file) => {
      // Each part is a whole phrase, joined with ' · '.
      const now = !file.inGame ? t('Not in this game') : [file.version || t('Unknown version'), file.changed ? (file.swapper ? t('changed by DLSS Swapper') : t('changed by another program')) : ''].filter(Boolean).join(' · ');
      const options = [['default', t('OptiShade\'s ({version}, recommended)', { version: pinned })], ...data.versions.filter((item) => !item.pinned).map((item) => [item.tag, `DLSS ${item.version}${item.published ? ` · ${new Date(item.published).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : ''}`])];
      const value = dlss.draft?.[file.name] ?? file.pick;
      if (!options.some(([id]) => id === value)) options.push([value, `DLSS ${value.replace(/^v/, '')}`]);
      const control = file.own
        ? `<small>${file.own.version ? th('Using your own file ({version}). Remove it below to pick a version.', { version: escapeHtml(file.own.version) }) : th('Using your own file. Remove it below to pick a version.')}</small>`
        : `<select class="select-control" data-dlss-file="${escapeHtml(file.name)}" ${dlss.busy ? 'disabled' : ''}>${options.map(([id, label]) => `<option value="${escapeHtml(id)}" ${id === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
      return `<label class="nvidia-field"><span><strong>${escapeHtml(file.label)}</strong><small>${th('In the game now: {state}', { state: escapeHtml(now) })}</small></span>${control}</label>`;
    }).join('');
    const dirty = data.files.some((file) => !file.own && (dlss.draft?.[file.name] ?? file.pick) !== file.pick);
    const fix = swapped.length && !dirty;
    const ownRows = data.files.filter((file) => file.own).map((file) => `<div class="own-dlss-row"><span>${escapeHtml(file.label)}</span><strong>${th('Yours')}${file.own.version ? ` · ${escapeHtml(file.own.version)}` : ''}</strong><button class="text-action" data-action="nvidia-own-remove" data-name="${escapeHtml(file.name)}">${th('Back to NVIDIA\'s')}</button></div>`).join('');
    const swappedFiles = { files: swapped.map((file) => escapeHtml(file.label)).join(', '), button: th('Put OptiShade\'s back') };
    const swappedText = swapped.some((file) => file.swapper)
      ? th('DLSS Swapper changed OptiShade\'s DLSS files in this game ({files}). Pick versions here instead so only one app manages them, and reset this game in DLSS Swapper. "{button}" fixes them.', swappedFiles)
      : th('Another program changed OptiShade\'s DLSS files in this game ({files}). Pick versions here instead so only one app manages them. "{button}" fixes them.', swappedFiles);
    return `<article class="surface-card">${head}
      ${swapped.length ? `<div class="game-attention"><p>${swappedText}</p></div>` : ''}
      ${data.versionsError ? `<p class="install-footnote">${escapeHtml(data.versionsError)} ${th('You can still pick OptiShade\'s own version.')}</p>` : ''}
      ${rows}
      <div class="nvidia-actions"><button class="button primary" data-action="nvidia-dlss-apply" ${(dirty || fix) && !dlss.busy ? '' : 'disabled'}>${dlss.busy ? th('Getting DLSS…') : fix ? th('Put OptiShade\'s back') : th('Use these versions')}</button></div>
      <p class="install-footnote">${th('Each file comes straight from NVIDIA\'s DLSS repository and is checked against NVIDIA\'s record before use. Only OptiShade\'s copies in the game\'s {folder} folder change. The game\'s own DLSS files stay as they are.', { folder: 'OptiShade\\NVIDIA' })} ${data.running ? th('The game is running, so the new files go in when you close it and press Update.') : th('The game is closed, so it gets them straight away.')}</p>
      <div class="own-dlss">${ownRows}<button class="button secondary" data-action="nvidia-own-add">${th('Add your own DLSS files…')}</button><small>${th('Your own {first}, {second} or {third} are used first, in every game. OptiShade checks each one.', { first: 'nvngx_dlss.dll', second: 'nvngx_dlssd.dll', third: 'nvngx_dlssg.dll' })}</small></div>
    </article>`;
  }

  function page(state) {
    if (!state.list) return state.error ? `<div class="game-attention danger"><p>${escapeHtml(state.error)}</p></div>` : `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Reading your card…')}</h3></div>`;
    const { games, cards, helper } = state.list;
    const nvidiaCards = state.list.nvidiaCards || [];
    if (!helper) return `<div class="empty-state compact"><span>!</span><h3>${th('The driver settings helper is missing')}</h3><p>${th('Reinstall OptiShade. If your antivirus removed it, restore it from quarantine first (with Microsoft Defender: Windows Security > Protection history).')}</p></div>`;
    if (!cards.length && !nvidiaCards.length) return `<div class="empty-state compact"><span>▣</span><h3>${th('No NVIDIA card found')}</h3><p>${th('These are NVIDIA driver settings, so they need a GeForce card.')}</p></div>`;
    if (!games.length) return `<div class="empty-state compact"><span>▦</span><h3>${th('No games yet')}</h3><p>${th('Scan for games in the Library first.')}</p></div>`;
    const picker = `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="nvidiaGame" class="select-control">${games.map((game) => `<option value="${escapeHtml(game.id)}" ${game.id === state.gameId ? 'selected' : ''}>${escapeHtml(game.name)}${game.changed ? ` • ${th('changed by OptiShade')}` : ''}</option>`).join('')}</select></label>`;
    const settings = state.settings;
    const dirty = settings && FIELDS.some((field) => state.draft?.[field.id] !== settings.choices[field.id]);
    const body = state.error
      ? `<div class="game-attention danger"><p>${escapeHtml(state.error)}</p></div>`
      : !settings ? `<p class="install-footnote">${th('Reading this game\'s settings…')}</p>`
        : `${FIELDS.map((field) => select(field, state.draft[field.id])).join('')}
          <div class="nvidia-actions"><button class="button primary" data-action="nvidia-save" ${dirty && !state.busy ? '' : 'disabled'}>${state.busy ? th('Saving…') : th('Save')}</button><button class="button secondary" data-action="nvidia-reload" ${state.busy ? 'disabled' : ''}>${th('Reload')}</button>${settings.changed ? `<button class="button secondary" data-action="nvidia-restore" ${state.busy ? 'disabled' : ''}>${th('Put back what it was')}</button>` : ''}</div>
          <p class="install-footnote">${settings.profile ? th('NVIDIA profile: {profile}.', { profile: escapeHtml(settings.profile) }) : th('This game has no NVIDIA profile yet. Saving creates one.')} ${settings.changed ? th('Changed by OptiShade on {date}.', { date: escapeHtml(new Date(settings.changed.at).toLocaleDateString()) }) : th('OptiShade hasn\'t changed anything here.')} ${th('Close the game before you save. Windows may ask for permission.')}</p>`;
    // A laptop's card: no power figures from the driver, the rest is the same.
    const card = cards[0] || null;
    const cardRows = (card ? [
      [N_('Card'), card.name],
      [N_('Driver'), settings?.driver || '…'],
      [N_('Power now'), t('{using} W of {limit} W', { using: card.using, limit: card.limit })],
      [N_('Default limit'), t('{watts} W (adjustable from {min} to {max} W)', { watts: card.default, min: card.min, max: card.max })],
      [N_('Temperature'), `${card.temperature} °C`],
    ] : [
      [N_('Card'), nvidiaCards[0]],
      [N_('Driver'), settings?.driver || '…'],
      [N_('Power'), t('Set by the laptop')],
    ]).map(([label, value]) => `<div class="pc-row"><span>${escapeHtml(t(label))}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
    return `<div class="nvidia-layout">
        <div class="nvidia-main"><article class="surface-card"><div class="surface-head"><div><h3>${th('Game settings')}</h3><p>${th('Saved in the game\'s NVIDIA profile, the same one the NVIDIA app uses.')}</p></div>${picker}</div>${body}</article>${dlssCard(state)}</div>
        <div class="nvidia-side">
          <article class="surface-card"><div class="surface-head"><div><h3>${th('Your card')}</h3><p>${th('Read from NVIDIA\'s driver just now.')}</p></div></div><div class="pc-rows">${cardRows}</div></article>
          ${card ? powerCard(card, state) : `<article class="surface-card"><div class="surface-head"><div><h3>${th('Card power limit')}</h3></div></div><p class="install-footnote">${th('On a laptop, the power limit is set by the laptop and NVIDIA\'s driver doesn\'t let apps read or change it. Use your laptop maker\'s app (its performance or power modes) instead. The game settings on this page work as normal.')}</p></article>`}
          <article class="surface-card"><div class="surface-head"><div><h3>${th('Good to know')}</h3></div></div><div class="about-lines"><p>${th('A preset changes the game\'s own DLSS, and OptiShade\'s DLSS files if the game uses them.')}</p><p>${th('OptiShade keeps what a game had before. "{button}" or uninstalling OptiShade restores it.', { button: th('Put back what it was') })}</p></div></article>
        </div>
      </div>`;
  }

  window.OptiShadeNvidiaView = Object.freeze({ page, FIELDS: FIELDS.map((field) => field.id) });
})();
