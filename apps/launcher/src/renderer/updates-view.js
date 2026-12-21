// Updates: OptiShade itself, the parts in your games, and add-ons from their authors.
// Exposes window.OptiShadeUpdatesView for renderer.js.
(function defineUpdatesView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  const when = (iso) => (iso ? new Date(iso).toLocaleString() : t('never'));
  const badge = (label, tone) => `<span class="badge ${tone}"><i></i>${escapeHtml(label)}</span>`;

  function summaryCard(data) {
    const found = data.found;
    // Components on this PC with a newer version count too (Update all takes them).
    const componentCount = (data.components?.store || []).filter((item) => item.state === 'update').length;
    const total = (found?.count || 0) + componentCount;
    const title = data.busy ? t('Checking…') : total ? tn('{count} update ready', '{count} updates ready', total) : t('Nothing to update');
    let text = t('OptiShade, your games\' components and their add-ons are all up to date.');
    if (total) {
      const games = found.games.length;
      if (found.app && games) text = tn('OptiShade itself and {count} game. You see exactly what changes first.', 'OptiShade itself and {count} games. You see exactly what changes first.', games);
      else if (found.app) text = t('OptiShade itself. You see exactly what changes first.');
      else if (games) text = tn('{count} game. You see exactly what changes first.', '{count} games. You see exactly what changes first.', games);
      else if (componentCount) text = tn('{count} component on this PC.', '{count} components on this PC.', componentCount);
      else text = `. ${t('You see exactly what changes first.')}`;
    }
    // Update all: OptiShade itself and the components on this PC (games get their own review with Update all games).
    const appState = data.status?.app;
    const appReady = Boolean(appState && !appState.blocked && (appState.staged || (appState.lastCheck?.newer && appState.lastCheck.latest)));
    const componentsReady = (data.components?.store || []).filter((item) => item.state === 'update').length;
    const everything = appReady || componentsReady
      ? `<button class="button update-now" data-action="updates-everything" ${data.busy ? 'disabled' : ''}>${th('Update all')}</button>`
      : '';
    const actions = `${everything}${found?.games?.length ? `<button class="button ${everything ? 'secondary' : 'update-now'}" data-action="updates-all" ${data.busy ? 'disabled' : ''}>${th('Update all games')}</button>` : ''}<button class="button secondary" data-action="updates-check" ${data.busy ? 'disabled' : ''}>${th('Check for updates')}</button>`;
    return `<article class="surface-card update-summary ${total ? 'has-updates' : ''}"><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></div><div class="update-card-actions">${actions}</div></article>`;
  }

  function appCard(appState, busy) {
    const check = appState.lastCheck;
    let state = check && !check.problem && check.configured ? badge(t('Up to date'), 'success') : badge(t('Not checked'), 'neutral');
    let text = th('You have OptiShade {version}.', { version: escapeHtml(appState.version) });
    let actions = '';
    if (appState.staged) {
      state = badge(t('Ready to install'), 'warn');
      const staged = { version: escapeHtml(appState.staged.version), removed: appState.staged.removed };
      text = appState.staged.removed
        ? thn('Version {version} is downloaded, checked and ready: {count} file changes, {removed} removed. OptiShade closes, updates and reopens on its own. If a file can\'t be replaced, the update is undone and you keep this version.', 'Version {version} is downloaded, checked and ready: {count} files change, {removed} removed. OptiShade closes, updates and reopens on its own. If a file can\'t be replaced, the update is undone and you keep this version.', appState.staged.changed, staged)
        : thn('Version {version} is downloaded, checked and ready: {count} file changes. OptiShade closes, updates and reopens on its own. If a file can\'t be replaced, the update is undone and you keep this version.', 'Version {version} is downloaded, checked and ready: {count} files change. OptiShade closes, updates and reopens on its own. If a file can\'t be replaced, the update is undone and you keep this version.', appState.staged.changed, { version: staged.version });
      actions = `<button class="button update-now" data-action="updates-apply-app">${th('Restart and update')}</button>`;
    } else if (check?.newer && check.latest) {
      state = badge(t('Update ready'), 'warn');
      text = th('Version {version} is out (you have {current}). Every file is checked before anything changes.', { version: escapeHtml(check.latest.version), current: escapeHtml(appState.version) });
      actions = `<button class="button update-now" data-action="updates-download-app" ${busy ? 'disabled' : ''}>${busy ? th('Downloading…') : th('Update to {version}', { version: escapeHtml(check.latest.version) })}</button>`;
    } else if (!appState.configured) {
      state = badge(t('Manual for now'), 'neutral');
      text = th('You have OptiShade {version}. Online updates start with OptiShade 1.0. Until then, install any update file you\'re sent.', { version: escapeHtml(appState.version) });
    } else if (check?.problem) {
      text = escapeHtml(check.problem);
    }
    const fileButton = `<button class="button secondary" data-action="updates-pick-file">${th('Install an update file…')}</button><button class="button secondary" data-action="updates-earlier">${th('Earlier versions…')}</button><button class="button secondary" data-action="updates-notes">${th('What\u2019s new')}</button>`;
    const blocked = appState.blocked ? `<p class="addon-reason">${escapeHtml(appState.blocked)}</p>` : '';
    return `<article class="surface-card update-card">
        <div class="surface-head"><div><h3>OptiShade</h3><p>${text}</p></div>${state}</div>${blocked}
        <div class="update-card-actions">${actions}${appState.blocked ? '' : fileButton}</div>
      </article>`;
  }

  // Every game with OptiShade: what is older in it, and one button.
  function gameRows(data) {
    const behind = new Map((data.found?.games || []).map((game) => [game.id, game]));
    const games = (data.components?.games || []).filter((game) => game.installed);
    if (!games.length) return `<p class="install-footnote">${th('OptiShade isn\'t in any game yet.')}</p>`;
    return games.sort((a, b) => behind.has(b.id) - behind.has(a.id) || a.name.localeCompare(b.name)).map((game) => {
      const item = behind.get(game.id);
      const line = item ? item.parts.join(', ') : t('Everything is up to date.');
      return `<div class="update-row part-row"><div><strong>${escapeHtml(game.name)}</strong><small>${escapeHtml(line)}</small></div>${item ? badge(t('Update ready'), 'warn') : badge(t('Up to date'), 'success')}<div class="update-row-actions">${item ? `<button class="button update-now" data-action="updates-game" data-id="${escapeHtml(game.id)}">${th('Update')}</button>` : ''}</div></div>`;
    }).join('');
  }

  function addonRows(data) {
    const addons = data.components?.addons || [];
    const state = data.status?.addons;
    const games = (data.components?.games || []).filter((game) => game.installed);
    return addons.map((addon) => {
      const checked = state?.addons?.find((item) => item.id === addon.id);
      const using = games.filter((game) => game[addon.id]).map((game) => game.name);
      // Each part is a whole phrase, joined with ' · '.
      const line = checked?.error
        ? t('Couldn\'t check: {error}', { error: checked.error })
        : [t('Newest: {version}, from {author}\'s GitHub', { version: addon.latest || t('unknown'), author: addon.by }), using.length ? t('in {games}', { games: using.join(', ') }) : t('not in any of your games')].join(' · ');
      return `<div class="update-row part-row"><div><strong>${escapeHtml(addon.name)} <span class="addon-by">${th('by {author}', { author: escapeHtml(addon.by) })}</span></strong><small>${escapeHtml(line)}</small></div></div>`;
    }).join('');
  }

  function page(data) {
    if (!data.status) return `<div class="empty-state compact is-loading"><span>◷</span><h3>${th('Checking…')}</h3></div>`;
    return `<section class="updates-layout">
        ${summaryCard(data)}
        ${appCard(data.status.app, data.busy)}
        <article class="surface-card update-card">
          <div class="surface-head"><div><h3>${th('Your games')}</h3><p>${th('Fusion Engine, the menu, effects, models, DLSS files and add-ons in each game, checked against the newest this copy of OptiShade has.')}</p></div></div>
          <div class="update-rows">${gameRows(data)}</div>
        </article>
        <article class="surface-card update-card">
          <div class="surface-head"><div><h3>${th('Add-ons')}</h3><p>${th('Checked against each author\'s GitHub releases. Last checked: {date}. If there\'s a newer one, it shows under your games above.', { date: escapeHtml(when(data.status.addons?.checkedAt)) })}</p></div></div>
          <div class="update-rows">${addonRows(data) || `<p class="install-footnote">${th('No add-ons yet.')}</p>`}</div>
        </article>
      </section>`;
  }

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const ACTION_LABEL = { create: N_('Add'), replace: N_('Update'), remove: N_('Remove'), 'set-aside': N_('Set aside') };

  /** "Update all": the exact changes in every game, before anything happens. */
  function reviewAll(games) {
    const ready = games.filter((game) => !game.problem && game.changes.length);
    const downloads = ready.flatMap((game) => game.downloads || []).reduce((map, item) => map.set(item.name, Math.max(map.get(item.name) || 0, item.mb)), new Map());
    const rows = games.map((game) => {
      const files = game.changes.length ? `<details class="file-panel install-files"><summary>${thn('{count} file in {folder}', '{count} files in {folder}', game.changes.length, { folder: `<code>${escapeHtml(game.folder)}</code>` })}</summary><ul class="install-file-list">${game.changes.map((item) => `<li class="install-file ${item.action}"><span class="install-action">${ACTION_LABEL[item.action] ? escapeHtml(t(ACTION_LABEL[item.action])) : item.action}</span><code>${escapeHtml(item.path)}</code><span></span></li>`).join('')}</ul></details>` : '';
      const note = [game.problem || (game.changes.length ? '' : t('Already up to date.')), ...(game.notes || [])].filter(Boolean).join(' ');
      return `<div class="update-all-game"><label class="install-option"><input type="checkbox" data-update-game="${escapeHtml(game.id)}" data-fingerprint="${escapeHtml(game.fingerprint || '')}" ${!game.problem && game.changes.length ? 'checked' : 'disabled'}><span><strong>${escapeHtml(game.name)}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ''}</span></label>${files}</div>`;
    }).join('');
    const note = downloads.size ? `<p class="install-footnote">${th('Downloaded first, once for all games: {list}.', { list: [...downloads].map(([name, mb]) => `${escapeHtml(name)} (${mb} MB)`).join(', ') })}</p>` : '';
    return {
      body: `${rows}${note}<p class="install-footnote">${th('Each game keeps its looks, settings and choices. A game that can\'t be updated is put back as it was and the others carry on.')}</p>`,
      actions: `<button class="button secondary" data-action="close-modal">${ready.length ? th('Cancel') : th('Close')}</button>${ready.length ? `<button class="button update-now" data-action="updates-all-apply">${escapeHtml(tn('Update {count} game', 'Update {count} games', ready.length))}</button>` : ''}`,
    };
  }

  function results(list) {
    return `<ul class="feature-status">${list.map((item) => `<li class="${item.ok ? 'available' : 'conflict'}"><span class="feature-mark" aria-hidden="true">${item.ok ? '✓' : '!'}</span><strong>${escapeHtml(item.name)}</strong><span class="feature-reason">${escapeHtml(item.ok ? (item.warnings || []).join(' ') || t('Done.') : item.error)}</span></li>`).join('')}</ul>`;
  }

  window.OptiShadeUpdatesView = Object.freeze({ page, reviewAll, results });
})();
