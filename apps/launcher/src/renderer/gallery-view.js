// Gallery page: snapshots by game, like the games library.
// Exposes window.OptiShadeGalleryView for renderer.js.
(function defineGalleryView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  const when = (ms) => (ms ? new Date(ms).toLocaleString() : '');
  const sizeText = (bytes) => (bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

  function page(state, { only = null } = {}) {
    if (state.error) return `<div class="game-attention danger"><p>${escapeHtml(state.error)}</p></div>`;
    if (!state.games) return `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Finding your snapshots…')}</h3></div>`;
    if (!state.games.length) return `<div class="empty-state compact"><span>▣</span><h3>${th('No games with OptiShade yet')}</h3><p>${th('Install OptiShade in a game, set a snapshot key in Keys, and your snapshots show up here.')}</p></div>`;

    const games = state.games.map((game) => `
      <button class="gallery-game ${game.id === state.gameId ? 'is-selected' : ''}" data-action="gallery-game" data-id="${escapeHtml(game.id)}">
        <span class="gallery-game-art">${game.latest ? `<img src="${game.latest}" alt="">` : '<i>▣</i>'}</span>
        <span class="gallery-game-text"><strong>${escapeHtml(game.name)}</strong><small>${game.count ? `${escapeHtml(tn('{count} snapshot', '{count} snapshots', game.count))} · ${escapeHtml(when(game.latestAt))}` : th('No snapshots yet')}</small></span>
      </button>`).join('');

    let grid;
    if (!state.list) grid = `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Loading snapshots…')}</h3></div>`;
    else if (!state.list.pictures.length) grid = `<div class="empty-state compact"><span>▣</span><h3>${th('No snapshots in {game} yet', { game: escapeHtml(state.list.name) })}</h3><p>${th('Take one in game with your snapshot key (set it in Keys).')}</p></div>`;
    else {
      grid = `<div class="gallery-grid">${state.list.pictures.map((pic) => `
        <button class="gallery-shot" data-action="gallery-view" data-id="${escapeHtml(state.gameId)}" data-name="${escapeHtml(pic.name)}" title="${escapeHtml(pic.name)}">
          ${pic.thumb ? `<img src="${pic.thumb}" alt="" loading="lazy">` : '<i>▣</i>'}
          <span>${escapeHtml(when(pic.taken))}</span>
        </button>`).join('')}</div>${state.list.total > state.list.pictures.length ? `<p class="install-footnote">${th('Showing the newest {shown} of {total}. Open the folder to see them all.', { shown: state.list.pictures.length, total: state.list.total })}</p>` : ''}`;
    }
    if (only) {
      return `<div class="effects-toolbar included-head"><div><strong>${th('Snapshots')}</strong><small>${th('Newest first. Click one to view it.')}</small></div><button class="button secondary" data-action="gallery-refresh">${th('Refresh')}</button><button class="button secondary" data-action="gallery-folder" data-id="${escapeHtml(only)}">${th('Open folder')}</button></div>${grid}`;
    }
    const selected = state.games.find((game) => game.id === state.gameId);
    return `<div class="gallery-layout">
        <aside class="gallery-games">${games}</aside>
        <section class="gallery-main">
          <div class="effects-toolbar included-head"><div><strong>${escapeHtml(selected?.name || '')}</strong><small>${th('Newest first. Click a snapshot to view it.')}</small></div><button class="button secondary" data-action="gallery-folder" data-id="${escapeHtml(state.gameId || '')}">${th('Open folder')}</button></div>
          ${grid}
        </section>
      </div>`;
  }

  // The larger view, shown in the launcher's dialog.
  function viewer(gameId, picture) {
    const body = `<div class="gallery-viewer"><img src="${picture.image}" alt=""></div><p class="install-footnote">${escapeHtml(picture.name)} · ${escapeHtml(when(picture.taken))}</p>`;
    const id = escapeHtml(gameId);
    const name = escapeHtml(picture.name);
    const actions = `<button class="button secondary" data-action="gallery-recycle" data-id="${id}" data-name="${name}">${th('Move to Recycle Bin')}</button>
      <button class="button secondary" data-action="gallery-show" data-id="${id}" data-name="${name}">${th('Show in folder')}</button>
      <button class="button secondary" data-action="gallery-copy" data-id="${id}" data-name="${name}">${th('Share')}</button>
      <button class="button primary" data-action="gallery-open" data-id="${id}" data-name="${name}">${th('Open in Photos')}</button>`;
    return { body, actions };
  }

  window.OptiShadeGalleryView = Object.freeze({ page, viewer, sizeText });
})();
