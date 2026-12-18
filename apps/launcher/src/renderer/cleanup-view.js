// Clean up page: caches that can cause stutter, crashes or slow starts, each with its size, cleared when the user ticks
// them and confirms. Settings, controls and add-on settings are never touched (packages/cache-cleaner).
// Exposes window.OptiShadeCleanupView for renderer.js.
(function defineCleanupView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  /** A size people read at a glance: GB with one decimal from 1 GB, else MB. */
  function size(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 ** 3) return t('{size} GB', { size: (n / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 1 }) });
    return t('{size} MB', { size: Math.max(n ? 1 : 0, Math.round(n / 1024 ** 2)).toLocaleString() });
  }

  const CLOSE_NAMES = { 'FlightSimulator2024.exe': 'Microsoft Flight Simulator 2024', 'FlightSimulator.exe': 'Microsoft Flight Simulator 2020' };

  function row(item, selected, busy) {
    const id = escapeHtml(item.id);
    const close = item.closeFirst.length
      ? `<small class="os-clean-close">${th('Close {game} first.', { game: escapeHtml(item.closeFirst.map((exe) => CLOSE_NAMES[exe] || exe).join(' / ')) })}</small>`
      : '';
    return `<label class="os-clean-row${item.bytes ? '' : ' is-empty'}">
        <input type="checkbox" id="cleanup-${id}" data-cleanup="${id}" ${selected ? 'checked' : ''} ${busy || !item.files ? 'disabled' : ''}>
        <span class="os-clean-text"><strong>${th(item.title)}</strong><small>${th(item.detail)}</small>${close}</span>
        <span class="os-clean-size" title="${escapeHtml(item.where)}">${item.files ? escapeHtml(size(item.bytes)) : th('Empty')}</span>
      </label>`;
  }

  /**
   * @param {{items: object[]|null, selected: Set<string>, busy: boolean, error: string|null, result: object|null}} state
   * @param {{pageIntro: Function}} helpers
   */
  function page(state, { pageIntro }) {
    const items = state.items || [];
    const chosen = items.filter((item) => state.selected.has(item.id));
    const total = chosen.reduce((sum, item) => sum + item.bytes, 0);
    // Everything with files in it, the same confirmation after.
    const all = items.filter((item) => item.files);
    const allTotal = all.reduce((sum, item) => sum + item.bytes, 0);
    const actions = `<button class="button secondary" data-action="cleanup-rescan" ${state.busy ? 'disabled' : ''}>${th('Look again')}</button>
      <button class="button secondary" data-action="cleanup-all" ${state.busy || !all.length ? 'disabled' : ''}>${all.length ? th('Clear all ({size})', { size: escapeHtml(size(allTotal)) }) : th('Clear all')}</button>
      <button class="button primary" data-action="cleanup-run" ${state.busy || !chosen.length ? 'disabled' : ''}>${chosen.length ? th('Clear {size}', { size: escapeHtml(size(total)) }) : th('Clear selected')}</button>`;
    const intro = pageIntro(t('When things feel slow or broken'), t('Clean up'), t('Old caches can cause stutter, crashes and slow starts. Clear the ones you pick: they\'re made again when needed, so the next start takes a little longer. Your settings, controls and add-on settings are never touched.'), actions);
    let body;
    if (state.error) {
      body = `<div class="empty-state compact"><span>!</span><h3>${th('Couldn\'t look at the caches')}</h3><p>${escapeHtml(state.error)}</p></div>`;
    } else if (!state.items) {
      body = `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Measuring your caches…')}</h3></div>`;
    } else if (!items.length) {
      body = `<div class="empty-state compact"><span>✓</span><h3>${th('Nothing to clear')}</h3></div>`;
    } else {
      const groups = [];
      for (const item of items) {
        let group = groups.find((entry) => entry.id === item.group);
        if (!group) groups.push(group = { id: item.group, title: item.groupTitle, items: [] });
        group.items.push(item);
      }
      body = groups.map((group) => `<article class="surface-card os-clean-card"><div class="surface-head"><div><h3>${escapeHtml(group.title)}</h3></div></div>
        <div class="os-clean-rows">${group.items.map((item) => row(item, state.selected.has(item.id), state.busy)).join('')}</div></article>`).join('');
    }
    const result = state.result ? `<aside class="notice-card"><span class="notice-icon">✓</span><div><strong>${th('Cleared {size}', { size: escapeHtml(size(state.result.bytes)) })}</strong><p>${[
      tn('{count} file removed.', '{count} files removed.', state.result.files),
      state.result.inUse ? tn('{count} file was in use and left alone.', '{count} files were in use and left alone.', state.result.inUse) : '',
      state.result.blocked.length ? t('Close the sim to clear: {items}.', { items: state.result.blocked.map((item) => t(item.title)).join(', ') }) : '',
    ].filter(Boolean).map(escapeHtml).join(' ')}</p></div></aside>` : '';
    return `${intro}${result}<div class="os-clean">${body}</div>
      <p class="install-footnote">${th('Still having problems? The Troubleshooter on the Help page checks OptiShade in your games.')}</p>`;
  }

  window.OptiShadeCleanupView = Object.freeze({ page, size });
})();
