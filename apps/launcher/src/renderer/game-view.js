// One game's own page: play it, what OptiShade does in it, its parts, looks, keys and snapshots.
// Exposes window.OptiShadeGameView for renderer.js.
(function defineGameView() {
  'use strict';

  const lib = window.OptiShadeLibraryView;
  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const FEATURES = [
    ['imageEffects', N_('Looks and effects')],
    ['neural', N_('Neural rendering')],
    ['upscaling', N_('Upscaling')],
    ['optimfg', N_('OptiMFG frame generation')],
  ];
  const MARK = { available: '✓', unavailable: '–', later: '◷', conflict: '!', external: '↺' };
  // Who owns each file found in the game folder's loader slots.
  const OWNER_LABEL = {
    optishade: 'OptiShade',
    'effects-injector': N_('Your own effects mod'),
    'upscaler-mod': N_('Another upscaler mod'),
    'framegen-mod': N_('Another frame generation mod'),
    'overlay-mod': N_('Another overlay mod'),
    'translation-layer': N_('Graphics translation layer'),
    'plugin-loader': N_('Plugin loader'),
    'grading-mod': N_('Another colour grading mod'),
    unknown: N_('Unknown mod'),
  };
  // Tab labels are English here (TAB_LABELS too): translate where shown with t(label).
  const TABS = [['overview', N_('Overview')], ['parts', N_('Components')], ['looks', N_('Looks')], ['keys', N_('Keys')], ['snapshots', N_('Snapshots')]];

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function header(game) {
    const id = escapeHtml(game.id);
    const status = game.installed ? lib.STATUS.installed : lib.STATUS[game.plan?.status] || lib.STATUS.unsupported;
    const store = lib.STORE_LABEL[game.store] ? t(lib.STORE_LABEL[game.store]) : game.store;
    const line = [store, lib.detectedLine(game.plan), game.installed ? t('OptiShade installed {date}', { date: new Date(game.installed.at).toLocaleDateString() }) : null].filter(Boolean).join(' · ');
    const buttons = game.installed
      ? `<button class="button primary" data-action="game-play" data-id="${id}">▶ ${th('Play')}</button><button class="button secondary" data-action="install-review" data-id="${id}">${th('Update or change')}</button><button class="button secondary" data-action="install-verify" data-id="${id}">${th('Check files')}</button><button class="button secondary" data-action="install-uninstall-review" data-id="${id}">${th('Uninstall')}</button>`
      : `${lib.mainAction(game)}`;
    return `
      <button class="text-action back-link" data-action="game-back">← ${th('Library')}</button>
      <section class="game-hero" data-art="${id}" data-art-hero="1">
        <div class="game-hero-text">${lib.badge(t(status.label), status.tone)}<h1>${escapeHtml(game.name)}</h1><p>${escapeHtml(line)}</p><div class="hero-actions">${buttons}</div></div>
      </section>`;
  }

  function featureRows(game) {
    const parts = game.plan?.components || {};
    const rows = FEATURES.map(([id, label]) => {
      // Another effects mod starts first (the card above says so): no tick while the looks can't show.
      const blocked = game.plan?.effectsBlocked;
      const item = blocked && (id === 'imageEffects' || (blocked.overLoader && parts[id]?.state === 'available')) ? { state: 'conflict', reason: t('Off: {file} starts first', { file: blocked.file }) } : parts[id];
      if (!item) return '';
      return `<li class="${item.state}"><span class="feature-mark" aria-hidden="true">${MARK[item.state] || '–'}</span><strong>${escapeHtml(t(label))}</strong><span class="feature-reason">${escapeHtml(item.reason)}</span></li>`;
    }).join('');
    return rows ? `<ul class="feature-status">${rows}</ul>` : `<p class="install-footnote">${th('Sort out the points above first, then OptiShade can tell you.')}</p>`;
  }

  function attention(game) {
    const plan = game.plan;
    if (!plan) return '';
    const lines = [];
    if (!['ready', 'installed'].includes(plan.status)) lines.push(plan.headline);
    lines.push(...plan.conflicts.filter((item) => item.blocks !== 'core').map((item) => item.message));
    if (plan.antiCheat?.evidence?.length) lines.push(t('Found: {list}', { list: plan.antiCheat.evidence.join('; ') }));
    if (game.effects?.leftFromOld && !game.installed) lines.push(t('Looks from an older OptiShade are in this game. You can bring them over when you install.'));
    const blocked = plan.effectsBlocked;
    lines.push(...plan.notes.filter((note) => note !== blocked?.message));
    const card = blocked ? `<div class="game-attention effects-blocked"><strong>${blocked.overLoader ? th('OptiShade is off in this game') : th('Image Effects is off in this game')}</strong><p>${escapeHtml(blocked.message)}</p><div><button class="button primary" data-action="install-choose" data-id="${escapeHtml(game.id)}" data-choice="set-aside">${th('Set aside {files}', { files: escapeHtml(blocked.file) })}</button><small>${th('You see every change first. The file goes back when you remove OptiShade.')}</small></div></div>` : '';
    if (!lines.length) return card;
    return `${card}<div class="game-attention ${plan.status === 'blocked' ? 'danger' : ''}">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>`;
  }

  function folderCard(game) {
    const slots = game.loaders?.slots || [];
    const loaders = slots.length
      ? slots.map((slot) => {
        const tone = slot.owner === 'optishade' ? 'success' : slot.owner === 'unknown' ? 'warning' : 'neutral';
        const owner = OWNER_LABEL[slot.owner] || OWNER_LABEL.unknown;
        return `<span class="loader-chip ${tone}">${escapeHtml(t(owner))} <em>${escapeHtml(slot.file)}</em></span>`;
      }).join('')
      : `<span class="loader-clear">${th('No other mods found')}</span>`;
    const exe = game.exePath ? game.exePath.split(/[\\/]/).pop() : t('Not chosen');
    const api = game.plan?.apiName || t('Not known');
    const apiText = game.api?.source === 'user' ? t('{api} (you chose it)', { api }) : api;
    const change = th('Change');
    const rows = [
      [N_('Folder'), `<code>${escapeHtml(game.installDir)}</code>`],
      [N_('Game EXE'), `${escapeHtml(exe)} <button class="text-action" data-action="library-choose-exe" data-id="${escapeHtml(game.installKey)}">${change}</button>`],
      [N_('Graphics API'), `${escapeHtml(apiText)} <button class="text-action" data-action="api-choose" data-id="${escapeHtml(game.id)}">${change}</button>`],
      [N_('Mods found'), `<div class="loader-list">${loaders}</div>`],
    ].map(([label, value]) => `<div class="pc-row"><span>${escapeHtml(t(label))}</span><strong>${value}</strong></div>`).join('');
    return `<article class="surface-card"><div class="surface-head"><div><h3>${th('Game folder')}</h3><p>${th('Only change these if they\'re wrong.')}</p></div></div><div class="pc-rows">${rows}</div><button class="text-action library-hide" data-action="library-hide" data-id="${escapeHtml(game.id)}">${th('Hide this game from the library')}</button></article>`;
  }

  function overview(game) {
    const next = game.installed
      ? `<article class="surface-card"><div class="surface-head"><div><h3>${th('In game')}</h3><p>${th('Start the game and press {insert} to open the OptiShade menu. If the game already uses Insert, press {recovery}.', { insert: '<b>Insert</b>', recovery: '<b>Ctrl + Shift + O</b>' })}</p></div></div></article>`
      : '';
    return `${attention(game)}
      <div class="game-page-grid">
        <article class="surface-card"><div class="surface-head"><div><h3>${th('What OptiShade does in this game')}</h3><p>${th('Based on the game\'s files and your graphics card.')}</p></div></div>${featureRows(game)}</article>
        ${folderCard(game)}
        ${next}
      </div>`;
  }

  /**
   * @param {{game: object, tab: string, body: string}} view body: the open tab's content (Parts, Looks, Keys, Snapshots)
   */
  function page({ game, tab, body }) {
    const tabs = game.installed ? `<div class="manager-tabs" role="tablist" aria-label="${escapeHtml(game.name)}">${TABS.map(([id, label]) => `<button class="manager-tab ${tab === id ? 'active' : ''}" role="tab" aria-selected="${tab === id}" data-action="game-tab" data-id="${id}">${escapeHtml(t(label))}${tab === id ? '<i class="os-tab-line" aria-hidden="true"></i>' : ''}</button>`).join('')}</div>` : '';
    return `${header(game)}${tabs}<div class="os-tab-body">${tab === 'overview' || !game.installed ? overview(game) : body}</div>`;
  }

  window.OptiShadeGameView = Object.freeze({ page, TABS: TABS.map(([id]) => id), TAB_LABELS: Object.fromEntries(TABS) });
})();
