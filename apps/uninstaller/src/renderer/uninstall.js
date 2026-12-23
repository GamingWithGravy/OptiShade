// Uninstall OptiShade window: what will happen, choices, progress, result.
(function startUninstallWindow() {
  'use strict';

  const api = window.optishadeUninstall;
  const view = document.getElementById('view');
  const state = { step: 'loading', info: null, keepSettings: false, removeData: true, result: null, error: null };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  const steps = {
    loading: () => `<div class="splash"><div><img class="logo" src="./optishade-logo.png" alt=""><p>${th('Checking your games…')}</p></div></div>`,

    confirm: () => {
      const { games, installed, nvidia } = state.info;
      return `
      <p class="kicker">${th('Uninstall')}</p>
      <h1>${th('Remove OptiShade')}</h1>
      <div class="grow">
        <div class="card"><h3>${games.length ? thn('First, OptiShade is removed from {count} game', 'First, OptiShade is removed from {count} games', games.length) : th('OptiShade isn\'t installed in any game')}</h3>
          ${games.length ? `<ul class="list">${games.map((game) => `<li><span>${escapeHtml(game.name)}</span><small>${thn('{count} files', '{count} files', game.files)}</small></li>`).join('')}</ul>
          <p class="note gap-top">${th('Anything OptiShade replaced is put back. Looks you changed and snapshots you took stay in each game\'s OptiShade folder.')}</p>` : `<p class="note flush">${th('Nothing to put back.')}</p>`}
          ${nvidia?.length ? `<p class="note gap-top">${th('NVIDIA driver settings you changed in OptiShade go back too ({games}). Windows may ask for permission.', { games: escapeHtml(nvidia.join(', ')) })}</p>` : ''}
        </div>
        <div class="card"><h3>${th('Then')}</h3>
          <p class="note gap-bottom">${installed ? th('OptiShade {version}, its shortcuts and its Apps & features entry are removed once this window closes.', { version: escapeHtml(installed.version) }) : th('This copy of OptiShade wasn\'t installed by Setup, so only the games above are changed. Delete its folder yourself afterwards.')}</p>
          <label class="check"><input id="keepSettings" type="checkbox" ${state.keepSettings ? 'checked' : ''}><span>${th('Keep OptiShade\'s settings files in games')}<small>${th('Only if you plan to install OptiShade again.')}</small></span></label>
          <label class="check"><input id="removeData" type="checkbox" ${state.removeData ? 'checked' : ''}><span>${th('Remove OptiShade\'s data')}<small>${th('The shared effects library, everything OptiShade downloaded, backups of game files once they\'re put back, its record of what it installed, and Troubleshooter reports. Backups kept from an older OptiShade stay.')}</small></span></label>
        </div>
        <p class="note">${th('Close any game OptiShade is in before you carry on.')}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="close">${th('Cancel')}</button><button class="primary" data-action="run">${th('Uninstall')}</button></div>`;
    },

    working: () => `<div class="splash"><div><img class="logo" src="./optishade-logo.png" alt=""><p>${th('Removing OptiShade from your games…')}</p></div></div>`,

    done: () => {
      const result = state.result;
      // Each game's result: whole phrases joined with " · ".
      const outcome = (game) => {
        if (game.error) return t('Not finished');
        if (game.gameGone) return t('Game no longer there');
        return [
          t('Removed'),
          game.restored.length && tn('{count} put back', '{count} put back', game.restored.length),
          game.notPutBack?.length && tn('{count} older OptiShade file not put back', '{count} older OptiShade files not put back', game.notPutBack.length),
          game.kept.length && tn('{count} kept', '{count} kept', game.kept.length),
        ].filter(Boolean).join(' · ');
      };
      const games = result.games.map((game) => `<li><span>${escapeHtml(game.name)}</span><small class="${game.error ? 'bad' : 'ok'}">${escapeHtml(outcome(game))}</small></li>`).join('');
      const problems = result.games.filter((game) => game.error).map((game) => `<li><span>${escapeHtml(game.name)}</span><small class="bad">${escapeHtml(game.error)}</small></li>`).join('');
      const title = result.finished ? th('OptiShade is removed') : th('Not finished');
      const detail = result.finished
        ? (result.appRemoved ? t('Its files are deleted as soon as you close this window.') : t('Delete this OptiShade folder yourself to finish.'))
        : result.problem;
      return `
      <div class="grow">
        <div class="done-mark ${result.finished ? '' : 'bad'}">${result.finished ? '✓' : '!'}</div>
        <h1>${title}</h1>
        <p>${escapeHtml(detail)}</p>
        ${games ? `<div class="card"><ul class="list">${games}</ul></div>` : ''}
        ${problems ? `<div class="card"><h3>${th('What stopped it')}</h3><ul class="list">${problems}</ul></div>` : ''}
        ${result.games.flatMap((game) => (game.problems || []).map((text) => `<p class="note">${escapeHtml(`${game.name}: ${text}`)}</p>`)).join('')}
        ${result.driver?.error ? `<p class="note">${th('NVIDIA driver settings weren\'t put back: {error} NVIDIA\'s own app can reset them.', { error: escapeHtml(result.driver.error) })}</p>` : ''}
        ${result.games.some((game) => game.kept.length) ? `<p class="note">${th('Kept files are ones you changed, or settings you chose to keep. They\'re yours now.')}</p>` : ''}
      </div>
      <div class="actions">${result.finished ? '' : `<button class="secondary" data-action="leave">${th('Remove OptiShade anyway')}</button><button class="primary" data-action="run">${th('Try again')}</button>`}<button class="${result.finished ? 'primary' : 'secondary'}" data-action="close">${th('Close')}</button></div>`;
    },

    failed: () => `
      <div class="grow"><div class="done-mark bad">!</div><h1>${th('Something went wrong')}</h1><p>${escapeHtml(state.error)}</p></div>
      <div class="actions"><button class="primary" data-action="close">${th('Close')}</button></div>`,
  };

  function render() {
    view.innerHTML = steps[state.step]();
    for (const bar of view.querySelectorAll('[data-width]')) bar.style.width = `${Number(bar.dataset.width) || 0}%`;
    // Show exactly what will be used, even if the browser restored an older form state.
    const keep = document.getElementById('keepSettings');
    const data = document.getElementById('removeData');
    if (keep) keep.checked = state.keepSettings;
    if (data) data.checked = state.removeData;
    document.querySelector('.close').disabled = state.step === 'working';
  }

  document.addEventListener('change', (event) => {
    if (event.target.id === 'keepSettings') state.keepSettings = event.target.checked;
    if (event.target.id === 'removeData') state.removeData = event.target.checked;
  });

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    if (button.dataset.action === 'close') await api.close();
    if (['run', 'leave'].includes(button.dataset.action)) {
      state.step = 'working';
      render();
      const result = await api.run({ keepSettings: state.keepSettings, removeData: state.removeData, leaveUnfinished: button.dataset.action === 'leave' });
      if (result.ok) { state.result = result; state.step = 'done'; } else { state.error = result.error; state.step = 'failed'; }
      render();
    }
  });

  render();
  api.info().then((result) => {
    if (result.ok) { state.info = result; state.step = 'confirm'; } else { state.error = result.error; state.step = 'failed'; }
    render();
  });
})();
