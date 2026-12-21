// Home and Support pages, built from the real library and Troubleshooter results.
// Exposes window.OptiShadeOverviewView for renderer.js.
(function defineOverviewView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function badge(label, tone = 'neutral') {
    return `<span class="badge ${tone}"><i></i>${escapeHtml(label)}</span>`;
  }

  const ATTENTION = window.OptiShadeLibraryView.ATTENTION;

  // Your PC, from the hardware check the splash runs, and what it means for OptiShade.
  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const FRAME_GEN = {
    'native-mfg': N_('Your card\'s own Multi Frame Generation, set from the in-game menu with OptiMFG'),
    'mfg-unlock': N_('DLSS Multi Frame Generation, unlocked by OptiMFG'),
    'xess-fg': N_('XeSS Frame Generation through Fusion Engine'),
  };

  function pcCard(hw) {
    if (!hw) return `<article class="activity-card pc-card"><div class="activity-card-head"><div><h3>${th('Your PC')}</h3><p>${th('The hardware check didn\'t run. Press Check again.')}</p></div><button class="text-action" data-action="system-recheck">${th('Check again')} <span>→</span></button></div></article>`;
    const gpu = hw.gpu;
    const cap = hw.capabilities || {};
    const display = (hw.displays || []).find((item) => item.primary) || hw.displays?.[0];
    const unknown = t('Unknown');
    const rows = [
      [N_('Graphics'), gpu ? `${gpu.name}${gpu.vramGb ? ` · ${gpu.vramGb} GB` : ''}` : t('No graphics card found')],
      [N_('Driver'), gpu?.driver ? `${gpu.vendor === 'nvidia' ? 'NVIDIA ' : ''}${gpu.driver}` : unknown],
      [N_('Processor'), hw.cpu?.name ? `${hw.cpu.name}${hw.cpu.threads ? ` · ${tn('{count} threads', '{count} threads', hw.cpu.threads)}` : ''}` : unknown],
      [N_('Memory'), hw.memoryGb ? `${hw.memoryGb} GB` : unknown],
      ['Windows', hw.windows ? [hw.windows.name, hw.windows.version, hw.windows.build ? t('build {build}', { build: hw.windows.build }) : null].filter(Boolean).join(' · ') : unknown],
      [N_('Display'), display ? `${display.width} × ${display.height}${display.refresh ? ` · ${display.refresh} Hz` : ''}` : unknown],
    ].map(([label, value]) => `<div class="pc-row"><span>${escapeHtml(t(label))}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
    const others = (hw.otherGpus || []).filter((item) => item.name);
    const chips = [
      cap.dlss ? t('DLSS upscaling and ray reconstruction') : t('FSR and XeSS upscaling'),
      FRAME_GEN[cap.frameGeneration] ? t(FRAME_GEN[cap.frameGeneration]) : null,
    ].filter(Boolean).map((text) => `<span>${escapeHtml(text)}</span>`).join('');
    const warning = cap.driverOld ? `<p class="pc-warning">${th('Your NVIDIA driver is older than {version}. Update it to use DLSS 4 and Multi Frame Generation.', { version: escapeHtml(cap.driverMinimum) })}</p>` : '';
    const checked = others.length
      ? th('Checked when OptiShade started. Using {gpu}, not {others}.', { gpu: escapeHtml(gpu?.name || ''), others: escapeHtml(others.map((item) => item.name).join(', ')) })
      : th('Checked when OptiShade started.');
    return `<article class="activity-card pc-card">
      <div class="activity-card-head"><div><h3>${th('Your PC')}</h3><p>${checked}</p></div><button class="text-action" data-action="system-recheck">${th('Check again')} <span>→</span></button></div>
      <div class="pc-rows">${rows}</div>
      <div class="pc-caps"><small>${th('What OptiShade uses on this PC')}</small><div class="core-includes">${chips}</div></div>${warning}
    </article>`;
  }

  // Home: built around your games. Up next (the game you last set up), what needs you, this PC, and the keys.
  function greeting() {
    const hour = new Date().getHours();
    return hour < 5 ? t('Late night?') : hour < 12 ? t('Good morning.') : hour < 18 ? t('Good afternoon.') : t('Good evening.');
  }

  function gameTile(game, big) {
    const id = escapeHtml(game.id);
    const label = (window.OptiShadeLibraryView.STATUS[game.plan?.status] || {}).label;
    const status = game.installed ? t('With OptiShade') : label ? t(label) : '';
    const action = game.installed
      ? `<button class="button primary" data-action="game-play" data-id="${id}">${th('Play')}</button><button class="button secondary" data-action="game-open" data-id="${id}">${th('Open')}</button>`
      : `<button class="button ${big ? 'primary' : 'secondary'}" data-action="game-open" data-id="${id}">${big ? th('Set it up') : th('Open')}</button>`;
    return `<article class="os-tile ${big ? 'os-tile-big' : ''}" data-art="${id}" data-art-hero="1">
        <div class="os-tile-shade"></div>
        <div class="os-tile-text"><small>${escapeHtml(status)}</small><strong>${escapeHtml(game.name)}</strong><div class="os-tile-actions">${action}</div></div>
      </article>`;
  }

  // The message from the OptiShade team: current issues and notices, from a file on GitHub (main process checks it).
  // Plain text only; a link opens by the message's id.
  const MESSAGE_TONE = { warning: 'warn', good: 'good', info: 'info' };
  function teamMessages(messages) {
    if (!Array.isArray(messages) || !messages.length) return '';
    return `<section class="os-team" aria-label="${th('Messages from OptiShade')}">${messages.map((message) => `
      <article class="os-team-note tone-${MESSAGE_TONE[message.level] || 'info'}">
        <span class="os-team-mark" aria-hidden="true">${message.level === 'warning' ? '!' : message.level === 'good' ? '&#10003;' : 'i'}</span>
        <div class="os-team-text"><p class="os-kicker">${escapeHtml(message.from || t('From the OptiShade team'))}</p><strong>${escapeHtml(message.title)}</strong>${message.text ? `<p>${escapeHtml(message.text).replace(/\n/g, '<br>')}</p>` : ''}</div>
        ${message.link ? `<button class="button secondary" data-action="message-link" data-id="${escapeHtml(message.id)}">${escapeHtml(message.link.label)}</button>` : ''}
      </article>`).join('')}</section>`;
  }

  /** @param {{library: object|null, scanning: boolean, messages?: object[]}} view */
  function home(view) {
    const games = view.library?.games || [];
    const installed = games.filter((game) => game.installed).sort((a, b) => String(b.installed.at).localeCompare(String(a.installed.at)));
    const attention = games.filter((game) => !game.installed && ATTENTION.has(game.plan?.status));
    const ready = games.filter((game) => !game.installed && game.plan?.status === 'ready');
    // Whole sentences per count, so each language can say it its own way.
    const summary = [tn('{count} game on this PC', '{count} games on this PC', games.length), tn('{count} with OptiShade', '{count} with OptiShade', installed.length), attention.length ? tn('{count} needs you', '{count} need you', attention.length) : null].filter(Boolean).join(' · ');
    const next = installed[0] || null;
    const lead = next
      ? `<section class="os-today-lead"><p class="os-label">${escapeHtml(t('Up next'))}</p>${gameTile(next, true)}${installed.length > 1 ? `<div class="os-tile-row">${installed.slice(1, 5).map((game) => gameTile(game, false)).join('')}</div>` : ''}</section>`
      : `<section class="os-today-lead"><p class="os-label">${escapeHtml(t('Start with one of these'))}</p>${ready[0] ? gameTile(ready[0], true) : `<article class="os-tile os-tile-big os-tile-empty"><div class="os-tile-text"><strong>${escapeHtml(view.scanning ? t('Looking for your games…') : t('No games found yet'))}</strong><div class="os-tile-actions"><button class="button primary" data-action="library-add">${escapeHtml(t('Add a game'))}</button></div></div></article>`}${ready.length > 1 ? `<div class="os-tile-row">${ready.slice(1, 5).map((game) => gameTile(game, false)).join('')}</div>` : ''}</section>`;
    const needs = attention.length
      ? attention.slice(0, 6).map((game) => `<button class="os-need" data-action="game-open" data-id="${escapeHtml(game.id)}"><span class="os-need-art" data-art="${escapeHtml(game.id)}"></span><span><strong>${escapeHtml(game.name)}</strong><small>${escapeHtml(game.plan?.headline || '')}</small></span><i aria-hidden="true">›</i></button>`).join('')
      : `<p class="os-all-clear">${escapeHtml(t('Nothing waiting on you.'))}</p>`;
    return `
      <header class="os-head os-today-head"><div class="os-head-text"><p class="os-head-trail">${escapeHtml(t('Home'))}</p><h1>${greeting()}</h1><p class="os-head-note">${escapeHtml(summary)}</p></div>
        <div class="page-actions os-head-actions"><button class="button discord" data-action="open-discord">${escapeHtml(t('OptiShade Discord'))}</button><button class="button coffee" data-action="open-support"><span aria-hidden="true">☕</span> ${escapeHtml(t('Buy me a coffee'))}</button></div></header>
      ${teamMessages(view.messages)}
      <div class="os-today">
        ${lead}
        <aside class="os-today-side">
          <section class="surface-card os-needs"><div class="surface-head"><div><h3>${escapeHtml(t('Needs you'))}</h3><p>${escapeHtml(t('These games need a choice from you before OptiShade can go in.'))}</p></div></div>${needs}</section>
          ${pcCard(view.library?.system?.hardware)}
        </aside>
      </div>
      <section class="os-keys-strip">
        <div><p class="os-label">${escapeHtml(t('In game'))}</p><strong>${escapeHtml(t('Open the OptiShade menu'))}</strong></div>
        <div class="os-keys"><kbd>Insert</kbd><span>${escapeHtml(t('or'))}</span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>O</kbd></div>
        <div class="os-keys-what"><span>${escapeHtml(t('Looks'))}</span><span>${escapeHtml(t('Image Effects'))}</span><span>${escapeHtml(t('Neural rendering'))}</span><span>OptiMFG</span></div>
      </section>`;
  }

  const LEVEL = {
    problem: { label: N_('Problem'), tone: 'danger', icon: '!' },
    warning: { label: N_('Check'), tone: 'warn', icon: '!' },
    info: { label: N_('Note'), tone: 'neutral', icon: 'i' },
    ok: { label: N_('OK'), tone: 'success', icon: '✓' },
  };

  function finding(item) {
    const level = LEVEL[item.level] || LEVEL.info;
    return `<article class="finding-row ${item.level}"><span class="finding-icon">${level.icon}</span><div><div class="finding-title"><strong>${escapeHtml(item.game ? `${item.game}: ${item.title}` : item.title)}</strong>${badge(t(level.label), level.tone)}</div>${item.detail ? `<p>${escapeHtml(item.detail)}</p>` : ''}${item.fix ? `<small>${th('What to do: {fix}', { fix: escapeHtml(item.fix) })}</small>` : ''}</div></article>`;
  }

  /** @param {{pageIntro: Function, result: object|null, busy: boolean, error: string|null}} view */
  function support(view) {
    const actions = `<button class="button secondary" data-action="tour-replay">${th('Take the tour')}</button><button class="button secondary" data-action="support-send-logs">${th('Send logs')}</button><button class="button primary" data-action="support-run" ${view.busy ? 'disabled' : ''}>${view.busy ? th('Checking…') : view.result ? th('Check again') : th('Run Troubleshooter')}</button>`;
    let body;
    if (view.error) {
      body = `<div class="empty-state compact"><span>!</span><h3>${th('The Troubleshooter couldn\'t finish')}</h3><p>${escapeHtml(view.error)}</p></div>`;
    } else if (!view.result) {
      body = `<section class="support-overview"><div class="support-status-art"><span>?</span></div><div><p class="os-kicker">${th('Troubleshooter')}</p><h3>${th('Check every game that has OptiShade')}</h3><p>${th('It checks OptiShade\'s files, other mods in each game folder, the effects your looks need and OptiShade\'s logs, and shows what it found here. Nothing is sent unless you press Send logs.')}</p></div></section>`;
    } else {
      const created = new Date(view.result.createdAt).toLocaleString();
      body = `<div class="section-heading"><div><h3>${th('Findings')}</h3><p>${escapeHtml(tn('Checked {date} · {count} game with OptiShade', 'Checked {date} · {count} games with OptiShade', view.result.games.length, { date: created }))}</p></div></div>
        <section class="finding-list">${view.result.findings.map(finding).join('')}</section>
        <aside class="notice-card"><span class="notice-icon">✓</span><div><strong>${th('Need help with something here?')}</strong><p>${th('Press Send logs. It sends these findings together with your logs, so the OptiShade team sees everything at once.')}</p></div><button class="button primary" data-action="support-send-logs">${th('Send logs')}</button></aside>`;
    }
    return `${view.pageIntro(t('When something goes wrong'), t('Help'), t('Find and fix problems with OptiShade in your games.'), actions)}
      ${body}
      <section class="suggestion-box">
        <div><p class="os-kicker">${th('Suggestions')}</p><h3>${th('Got an idea for OptiShade?')}</h3><p>${th('Tell the OptiShade team what you\'d like to see. Only what you write and your OptiShade version are sent, no logs.')}</p></div>
        <label class="logs-field"><span>${th('Your suggestion')}</span><textarea id="suggestionText" rows="4" maxlength="2000" placeholder="${th('What would make OptiShade better for you?')}"></textarea></label>
        <p class="logs-warning" id="suggestionWarning" role="alert" hidden></p>
        <div class="suggestion-actions"><button class="button primary" data-action="support-send-suggestion">${th('Send suggestion')}</button></div>
      </section>
      <div class="support-grid">
        <article class="support-topic"><span class="topic-icon">▦</span><h3>${th('Game won\'t start')}</h3><p>${th('Uninstall OptiShade from that game in the Library and check the game starts. Then run the Troubleshooter.')}</p></article>
        <article class="support-topic"><span class="topic-icon">✧</span><h3>${th('Menu doesn\'t open')}</h3><p>${th('Press Insert in game. If something else uses Insert, press Ctrl+Shift+O. When the game starts, check the message at the top of the screen.')}</p></article>
        <article class="support-topic"><span class="topic-icon">◈</span><h3>${th('Effects missing')}</h3><p>${th('The FX files tab on Image Effects shows which effects your looks need and which are missing.')}</p></article>
      </div>
      <div class="page-footer"><span>${th('Troubleshooter reports are saved on this PC')}</span><span>${th('Logs and suggestions are sent only when you press Send')}</span></div>`;
  }

  window.OptiShadeOverviewView = Object.freeze({ home, support });
})();
