// Graphics card options for AMD and Intel cards: one game's upscaler and which card the game is shown.
// Exposes window.OptiShadeCardView for renderer.js.
(function defineCardView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  /** What this PC's dedicated card means for the launcher. Unknown (no hardware check): everything is shown. */
  function cardOf(hardware) {
    const vendor = hardware?.gpu?.vendor;
    if (!['nvidia', 'amd', 'intel'].includes(vendor)) return { known: false, vendor: null, dlss: true };
    return { known: true, vendor, dlss: Boolean(hardware.capabilities?.dlss) };
  }

  /** Whether a page is for this card. */
  function pageShown(card, id) {
    // The Performance page is the neural rendering benchmark.
    return id !== 'performance' || card.dlss;
  }

  function pageLabel(card, item) {
    return item.id !== 'nvidia' ? t(item.label) : card.vendor === 'amd' ? t('AMD options') : card.vendor === 'intel' ? t('Intel options') : t(item.label);
  }

  function field(id, title, note, options, value, off) {
    return `<label class="nvidia-field"><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span><select class="select-control" data-card-field="${id}" ${off}>${options.map(([key, label]) => `<option value="${key}" ${key === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></label>`;
  }

  /** @param state {list, gameId, draft, error, busy}  @param card cardOf()  @param hardware the PC's own */
  function page(state, card, hardware) {
    if (state.error) return `<div class="game-attention danger"><p>${escapeHtml(state.error)}</p></div>`;
    if (!state.list) return `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Reading your games…')}</h3></div>`;
    const amd = card.vendor === 'amd';
    const gpu = hardware?.gpu || {};
    const game = state.list.find((item) => item.id === state.gameId);
    const side = `<div class="nvidia-side">
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Your card')}</h3><p>${th('The dedicated card OptiShade uses.')}</p></div></div><div class="pc-rows"><div class="pc-row"><span>${th('Card')}</span><strong>${escapeHtml(gpu.name || '')}</strong></div><div class="pc-row"><span>${th('Driver')}</span><strong>${escapeHtml(gpu.driver || '…')}</strong></div></div></article>
        <article class="surface-card"><div class="surface-head"><div><h3>${th('Good to know')}</h3></div></div><div class="about-lines">
          ${amd ? `<p>${th('If this game uses OptiMFG, turn off AMD Fluid Motion Frames for it in AMD Software: two at once stutter.')}</p><p>${th('FSR 4 needs a Radeon RX 9000 card and a recent driver. The FSR version is picked in game, on the menu\'s Performance page.')}</p>` : ''}
          <p>${th('DLSS and neural rendering need an NVIDIA RTX card, so OptiShade leaves their options out here.')}</p></div></article>
      </div>`;
    if (!state.list.length) return `<div class="nvidia-layout"><div class="nvidia-main"><div class="empty-state compact"><span>▦</span><h3>${th('No games with OptiShade yet')}</h3><p>${th('Install OptiShade in a game from the Library first.')}</p></div></div>${side}</div>`;
    const picker = `<label class="select-wrap"><span class="visually-hidden">${th('Game')}</span><select id="cardGame" class="select-control">${state.list.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === state.gameId ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>`;
    const draft = { upscaler: game.upscaler, spoof: game.spoof, ...state.draft };
    const dirty = draft.upscaler !== game.upscaler || draft.spoof !== game.spoof;
    const off = state.busy ? 'disabled' : '';
    const files = game.upscalers ? '' : `<div class="game-attention"><p>${th('The XeSS and FSR files aren\'t in this game yet. They\'re the newest upscalers for your card, and OptiMFG needs them.')}</p><button class="button primary" data-action="components-for-game" data-id="${escapeHtml(game.id)}">${th('Open Components')}</button></div>`;
    return `<div class="nvidia-layout">
        <div class="nvidia-main"><article class="surface-card"><div class="surface-head"><div><h3>${th('Game settings')}</h3><p>${th('Used from the next time the game starts.')}</p></div>${picker}</div>${files}
          ${game.dx11 ? '' : field('upscaler', t('Upscaler'), t('What OptiShade uses when the game\'s DLSS, FSR or XeSS is on. In DirectX 12 games, Automatic picks FSR on cards that run FSR 4 and XeSS on the others.'), [['auto', t('Automatic')], ['fsr', 'FSR'], ['xess', 'XeSS']], draft.upscaler, off)}
          ${field('spoof', t('Show the game an NVIDIA graphics card'), t('On: the game offers DLSS, which OptiShade turns into FSR or XeSS. Off: the game sees your own card and offers its own options, but some OptiShade features may not work. Try Off if a game won\'t start.'), [['auto', t('Automatic')], ['on', t('On')], ['off', t('Off')]], draft.spoof, off)}
          <div class="nvidia-actions"><button class="button primary" data-action="card-save" ${dirty && !state.busy ? '' : 'disabled'}>${state.busy ? th('Saving…') : th('Save')}</button></div></article></div>
        ${side}
      </div>`;
  }

  window.OptiShadeCardView = Object.freeze({ cardOf, pageShown, pageLabel, page });
})();
