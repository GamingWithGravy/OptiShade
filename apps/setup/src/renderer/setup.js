// OptiShade Setup window: splash, agreement, the older OptiShade (when there is one), location, install, done.
(function startSetupWindow() {
  'use strict';

  const api = window.optishadeSetup;
  const view = document.getElementById('view');
  const state = { info: null, step: 'splash', agreed: false, startMenu: true, desktop: true, progress: { done: 0, total: 0 }, result: null, error: null, older: null, replaceOlder: true, replaced: null, replacing: null };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // The language, on the first screen: every language named in its own words (and in English), and two ways back to
  // English, one in the chosen language and one always in English.
  function languageRow() {
    const current = window.OptiShadeLanguage?.code || 'en';
    const options = (window.OptiShadeLanguage?.languages || [{ code: 'en', name: 'English', english: 'English' }]).map((item) => {
      const label = item.code === 'en' ? item.name : `${item.name} (${item.english})`;
      return `<option value="${escapeHtml(item.code)}" lang="${escapeHtml(item.code)}" ${item.code === current ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
    const reset = current === 'en' ? '' : `<button class="secondary small" data-action="language-reset">${escapeHtml(t('Reset language'))}</button><button class="secondary small" data-action="language-reset" lang="en">Reset language to English</button>`;
    return `<div class="language-row"><label><span>${escapeHtml(t('Language'))}</span><select id="setupLanguage">${options}</select></label>${reset}</div>`;
  }

  async function changeLanguage(code) {
    try {
      await api.setLanguage(code);
    } catch { /* stays as it is */ }
    window.location.reload();
  }

  const steps = {
    total: () => (state.older?.found ? 3 : 2),
    splash: () => `
      <div class="splash"><div><img class="logo" src="./optishade-logo.png" alt=""><h2>Opti<span>Shade</span></h2><p>${th('Getting Setup ready…')}</p>
        ${state.scanName ? `<p class="note">${th('Looking for an older OptiShade in {game}…', { game: escapeHtml(state.scanName) })}</p>` : ''}
        ${state.slowStart ? `<p class="note">${state.info ? th('This is taking longer than usual. You can carry on: any game it hasn\'t looked at yet can have its older OptiShade replaced later from OptiShade.') : th('This is taking longer than usual.')}</p>${state.info ? `<div class="actions"><button class="primary" data-action="skip-older">${th('Continue')}</button></div>` : ''}` : ''}
      </div></div>`,

    agree: () => `
      ${languageRow()}
      <p class="kicker">${th('Step {step} of {total}', { step: 1, total: steps.total() })}</p>
      <h1>${th('Before you install')}</h1>
      <div class="grow">
        <div class="card"><h3>${th('What OptiShade does')}</h3><ul>
          <li>${th('Adds OptiShade to the games you pick. You see every file and say yes before anything in a game folder changes.')}</li>
          <li>${th('Backs up anything it replaces, and puts it back when you remove OptiShade from a game.')}</li>
          <li>${th('Only runs while you have it open, or inside a game while you play it. Nothing runs in the background.')}</li>
        </ul></div>
        <div class="card"><h3>${th('Online games and anti-cheat')}</h3><ul>
          <li>${th('Don\'t use OptiShade in online games with anti-cheat. It can get your account banned. OptiShade blocks the ones it knows about, but it can\'t know every game.')}</li>
        </ul></div>
        <label class="check"><input id="agree" type="checkbox" ${state.agreed ? 'checked' : ''}><span>${th('I understand and agree')}<small>${th('Including not using OptiShade in games with anti-cheat.')}</small></span></label>
      </div>
      <div class="actions"><button class="secondary" data-action="close">${th('Cancel')}</button><button class="primary" data-action="to-location" ${state.agreed ? '' : 'disabled'}>${th('Next')}</button></div>`,

    older: () => {
      const { older } = state;
      const games = older.games.filter((game) => game.state === 'found');
      const away = older.games.filter((game) => game.state !== 'found');
      const gameCard = (game) => {
        const c = game.counts;
        const kept = [c.looks && tn('{count} look', '{count} looks', c.looks), c.snapshots && tn('{count} snapshot', '{count} snapshots', c.snapshots), c.effects && tn('{count} added effect file', '{count} added effect files', c.effects)].filter(Boolean).join(', ');
        const summary = [tn('{count} file removed', '{count} files removed', c.remove), c.restore && tn('{count} original put back', '{count} originals put back', c.restore), kept && t('{list} kept', { list: kept })].filter(Boolean).join(', ');
        return `<details class="old-game"><summary><strong>${escapeHtml(game.name)}</strong><small>${escapeHtml(summary)}</small></summary>
          <p class="note"><code>${escapeHtml(game.folder)}</code></p>
          <ul class="old-files">${game.files.map((file) => `<li><span>${escapeHtml(file.what)}</span><code>${escapeHtml(file.path)}</code>${file.note ? `<small>${escapeHtml(file.note)}</small>` : ''}</li>`).join('')}</ul></details>`;
      };
      return `
      <p class="kicker">${th('Step {step} of {total}', { step: 2, total: 3 })}</p>
      <h1>${th('An older OptiShade is on this PC')}</h1>
      <div class="grow">
        <label class="check"><input id="replaceOlder" type="checkbox" ${state.replaceOlder ? 'checked' : ''}><span>${th('Replace it with OptiShade {version} (recommended)', { version: escapeHtml(state.info?.version) })}<small>${th('Two versions in one game stop each other working. Your looks, snapshots and added effects are kept, and the games\' own files are put back before the new OptiShade is installed.')}</small></span></label>
        ${older.app ? `<div class="card"><h3>${th('The old launcher')}</h3><p class="note flush">${older.app.version ? `${th('Version {version}.', { version: escapeHtml(older.app.version) })} ` : ''}${th('Its program, downloads, shortcuts and start-with-Windows setting are removed. Its record of what it installed is kept in OptiShade\'s data folder.')}</p></div>` : ''}
        ${games.length ? `<div class="card"><h3>${thn('Files in {count} game', 'Files in {count} games', games.length)}</h3>${games.map(gameCard).join('')}</div>` : ''}
        ${older.incomplete ? `<div class="card"><h3>${th('Not looked at')}</h3><p class="note flush">${th('The games it was in couldn\'t all be checked in time (a drive that\'s gone or asleep). Replace the older OptiShade in them later from OptiShade.')}</p></div>` : ''}
        ${away.length ? `<div class="card"><h3>${th('Not looked at')}</h3><p class="note flush">${away.map((game) => escapeHtml(game.folder)).join('<br>')}<br>${th('Their drive isn\'t connected, or didn\'t answer in time. Replace the older OptiShade there later from OptiShade.')}</p></div>` : ''}
        ${older.open.length ? `<div class="problem">${th('The old OptiShade is still running ({programs}). Setup can close it for you, or close it yourself from the tray by the clock.', { programs: escapeHtml(older.open.join(', ')) })}</div>` : ''}
        <p class="note">${th('Close your games first. If anything can\'t be replaced, that game is put back exactly as it was and Setup tells you why.')}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="to-agree">${th('Back')}</button>${older.open.length ? `<button class="secondary" data-action="rescan-older">${th('Check again')}</button><button class="primary" data-action="close-older">${th('Close it for me')}</button>` : ''}<button class="primary" data-action="to-location" ${older.open.length && state.replaceOlder ? 'disabled' : ''}>${th('Next')}</button></div>`;
    },

    replacing: () => {
      const { done, total, name } = state.replacing || { done: 0, total: 0, name: '' };
      return `
      <p class="kicker">${th('Replacing the older OptiShade')}</p>
      <h1>${th('Putting your games back…')}</h1>
      <div class="grow centred">
        <div class="bar"><span data-width="${total ? Math.round((done / total) * 100) : 0}"></span></div>
        <p class="note gap-top">${escapeHtml(name || t('Preparing…'))}</p>
      </div>`;
    },

    'replace-problem': () => {
      const bad = state.replaced.games.filter((game) => game.status !== 'replaced' && game.status !== 'nothing');
      const launcher = state.replaced.launcher;
      return `
      <p class="kicker">${th('Replacing the older OptiShade')}</p>
      <h1>${th('Some of it couldn\'t be replaced')}</h1>
      <div class="grow">
        ${bad.map((game) => `<div class="card"><h3>${escapeHtml(game.name)}</h3><p class="note flush">${escapeHtml(game.error || t('Not finished.'))}</p></div>`).join('')}
        ${['open', 'failed', 'partly'].includes(launcher.status) ? `<div class="card"><h3>${th('The old launcher')}</h3><p class="note flush">${escapeHtml(launcher.error || t('Left in place: {files}', { files: launcher.left.join(', ') }))}</p></div>` : ''}
        <p class="note">${th('You can install OptiShade now and replace the older one in these games later. OptiShade marks them "Older OptiShade" and replaces it with one button.')}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="rescan-older">${th('Try again')}</button><button class="primary" data-action="install-anyway">${th('Install OptiShade')}</button></div>`;
    },

    location: () => {
      const info = state.info;
      const update = info.existing ? th('OptiShade {version} is installed here. Setup updates it and keeps your games and settings.', { version: escapeHtml(info.existing.version) }) : th('About {size} MB. No administrator rights needed.', { size: escapeHtml(info.sizeMb) });
      return `
      <p class="kicker">${th('Step {step} of {total}', { step: steps.total(), total: steps.total() })}</p>
      <h1>${info.existing ? th('Update OptiShade') : th('Where to install')}</h1>
      <div class="grow">
        <div class="card"><h3>${th('Install folder')}</h3>
          <div class="folder"><code title="${escapeHtml(info.targetDir)}">${escapeHtml(info.targetDir)}</code><button class="secondary" data-action="choose" ${info.existing ? 'disabled' : ''}>${th('Change…')}</button></div>
          ${info.problem ? `<div class="problem">${escapeHtml(info.problem)}</div>` : `<p class="note gap-top">${update}</p>`}
        </div>
        <div class="card"><h3>${th('Shortcuts')}</h3>
          <label class="check"><input id="startMenu" type="checkbox" ${state.startMenu ? 'checked' : ''}><span>${th('Start menu')}</span></label>
          <label class="check"><input id="desktop" type="checkbox" ${state.desktop ? 'checked' : ''}><span>${th('Desktop')}</span></label>
        </div>
        <p class="note">${th('OptiShade keeps its data (backups, reports and a record of what it installed) in {folder} in your user folder. To remove OptiShade later, use "{uninstall}" in the Start menu, OptiShade\'s Settings, or Windows\' Apps & features.', { folder: escapeHtml('AppData\\Local\\OptiShade 1.0'), uninstall: escapeHtml('Uninstall OptiShade 1.0') })}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="back-from-location">${th('Back')}</button><button class="primary" data-action="install" ${info.problem ? 'disabled' : ''}>${info.existing ? th('Update') : th('Install')}</button></div>`;
    },

    installing: () => {
      const { done, total, phase, version } = state.progress;
      const percent = total ? Math.round((done / total) * 100) : 0;
      // A newer OptiShade than this Setup's is released: it is downloaded first, then installed.
      if (phase === 'download') {
        const mb = (bytes) => escapeHtml(Math.round(bytes / 1048576));
        return `
      <p class="kicker">${th('Installing')}</p>
      <h1>${th('Getting the newest OptiShade ({version})…', { version: escapeHtml(version) })}</h1>
      <div class="grow centred">
        <div class="bar"><span data-width="${percent}"></span></div>
        <p class="note gap-top">${th('{done} of {total} MB downloaded', { done: mb(done), total: mb(total) })}</p>
      </div>`;
      }
      return `
      <p class="kicker">${th('Installing')}</p>
      <h1>${th('Installing OptiShade…')}</h1>
      <div class="grow centred">
        <div class="bar"><span data-width="${percent}"></span></div>
        <p class="note gap-top">${total ? th('{done} of {total} files copied and checked', { done: escapeHtml(done), total: escapeHtml(total) }) : th('Preparing…')}</p>
      </div>`;
    },

    done: () => `
      <div class="grow centred">
        <div class="done-mark">✓</div>
        <h1>${state.result.updated ? th('OptiShade is updated') : th('OptiShade is installed')}</h1>
        <p>${thn('Version {version} · {count} files checked.', 'Version {version} · {count} files checked.', state.result.files, { version: escapeHtml(state.result.version) })}</p>
        ${state.replaced ? `<p class="note">${thn('The older OptiShade was replaced in {count} game(s). Install OptiShade {version} in them from the Library. Your looks are already there.', 'The older OptiShade was replaced in {count} game(s). Install OptiShade {version} in them from the Library. Your looks are already there.', state.replaced.games.filter((game) => game.status === 'replaced').length, { version: escapeHtml(state.result.version) })}</p>` : ''}
        ${(state.result.skipped || []).length ? `<p class="note warn">${th('Your antivirus kept out {file}. OptiShade works without it: only Driver settings in OptiShade need it. To add it, allow it in your antivirus (with Microsoft Defender: Windows Security > Protection history), then run Setup again.', { file: escapeHtml(state.result.skipped.map((item) => item.split('/').pop()).join(', ')) })}</p>` : ''}
        <p class="note">${th('Open OptiShade, pick a game and press Install. Then start the game and press {key} to open the OptiShade menu.', { key: 'Insert' })}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="close">${th('Close')}</button><button class="primary" data-action="launch">${th('Open OptiShade')}</button></div>`,

    failed: () => `
      <div class="grow centred">
        <div class="done-mark bad">!</div>
        <h1>${th('Setup couldn\'t finish')}</h1>
        <p>${escapeHtml(state.error)}</p>
        <p class="note">${th('A failed first install leaves nothing behind, and a failed update keeps the version you had. You can safely try again.')}</p>
      </div>
      <div class="actions"><button class="secondary" data-action="close">${th('Close')}</button><button class="primary" data-action="to-location">${th('Try again')}</button></div>`,
  };

  let shownStep = null;
  function render() {
    const same = shownStep === state.step;
    const scrolled = same ? view.querySelector('.grow')?.scrollTop || 0 : 0;
    const opened = same ? [...view.querySelectorAll('details')].map((item) => item.open) : [];
    const focusId = same ? document.activeElement?.id : null;
    view.innerHTML = steps[state.step]();
    shownStep = state.step;
    for (const bar of view.querySelectorAll('[data-width]')) bar.style.width = `${Number(bar.dataset.width) || 0}%`;
    [...view.querySelectorAll('details')].forEach((item, index) => { item.open = opened[index] === true; });
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    if (same && view.querySelector('.grow')) view.querySelector('.grow').scrollTop = scrolled;
    const replace = document.getElementById('replaceOlder');
    if (replace) replace.checked = state.replaceOlder;
    // Show exactly what will be used, even if the browser restored an older form state.
    for (const [id, value] of [['agree', state.agreed], ['startMenu', state.startMenu], ['desktop', state.desktop]]) {
      const box = document.getElementById(id);
      if (box) box.checked = value;
    }
    document.querySelector('.close').disabled = ['installing', 'replacing'].includes(state.step);
  }

  // A Yes / No question in Setup's own style, over the page. Resolves true for Yes.
  function askInPage(text) {
    return new Promise((resolve) => {
      const shade = document.createElement('div');
      shade.className = 'ask-shade';
      shade.innerHTML = `<div class="ask" role="alertdialog" aria-modal="true" aria-labelledby="askText"><p id="askText">${escapeHtml(text)}</p><div class="actions"><button class="secondary" data-answer="no">${th('No')}</button><button class="primary" data-answer="yes">${th('Yes')}</button></div></div>`;
      shade.addEventListener('click', (event) => {
        const answer = event.target.closest('[data-answer]')?.dataset.answer;
        if (!answer) return;
        shade.remove();
        resolve(answer === 'yes');
      });
      document.querySelector('.window').append(shade);
      shade.querySelector('[data-answer="yes"]').focus();
    });
  }

  async function install({ skipOlder = false } = {}) {
    // Once, when Install (or Update) is pressed: OptiShade downloads parts it needs later. No closes Setup.
    if (!state.downloadsAgreed) {
      if (!await askInPage(t('OptiShade will now download required additional files from the Official GitHub, would you like to continue?'))) { await api.close(); return; }
      state.downloadsAgreed = true;
    }
    if (state.older?.found && state.replaceOlder && !state.replaced && !skipOlder) {
      state.step = 'replacing';
      state.replacing = null;
      render();
      const result = await api.replaceOlder();
      if (!result.ok) { state.error = result.error; state.step = 'failed'; render(); return; }
      state.replaced = result.replaced;
      const bad = state.replaced.games.some((game) => !['replaced', 'nothing'].includes(game.status)) || ['open', 'failed', 'partly'].includes(state.replaced.launcher.status);
      if (bad) { state.step = 'replace-problem'; render(); return; }
    }
    state.step = 'installing';
    state.progress = { done: 0, total: state.info.files };
    render();
    const result = await api.install({ startMenu: state.startMenu, desktop: state.desktop, agreed: state.agreed });
    if (result.ok) {
      state.result = result.result;
      state.step = 'done';
    } else {
      state.error = result.error;
      state.step = 'failed';
    }
    render();
  }

  api.onReplacing((progress) => {
    state.replacing = progress;
    if (state.step === 'replacing') render();
  });

  async function scanOlder() {
    const result = await api.older().catch(() => null);
    state.older = result?.ok ? result.older : { found: false, games: [], open: [], app: null };
  }

  api.onProgress((progress) => {
    state.progress = progress;
    if (state.step === 'installing') render();
  });

  document.addEventListener('change', (event) => {
    if (event.target.id === 'replaceOlder') { state.replaceOlder = event.target.checked; render(); }
    if (event.target.id === 'agree') { state.agreed = event.target.checked; render(); }
    if (event.target.id === 'setupLanguage') void changeLanguage(event.target.value);
    if (event.target.id === 'startMenu') state.startMenu = event.target.checked;
    if (event.target.id === 'desktop') state.desktop = event.target.checked;
  });

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    switch (button.dataset.action) {
      case 'close': await api.close(); break;
      case 'language-reset': void changeLanguage('en'); break;
      case 'to-agree': state.step = 'agree'; render(); break;
      case 'to-location':
        if (!state.info) { window.location.reload(); break; }
        state.step = state.step === 'agree' && state.older?.found ? 'older' : 'location';
        render();
        break;
      case 'back-from-location': state.step = state.older?.found && !state.replaced ? 'older' : 'agree'; render(); break;
      case 'close-older': {
        button.disabled = true;
        button.textContent = t('Closing…');
        const closed = await api.closeOlder().catch(() => null);
        if (closed?.ok && closed.older) state.older = closed.older;
        else await scanOlder();
        render();
        break;
      }
      case 'rescan-older':
        button.disabled = true;
        state.replaced = null;
        await scanOlder();
        state.step = state.older.found ? 'older' : 'location';
        render();
        break;
      case 'install-anyway': void install({ skipOlder: true }); break;
      case 'skip-older':
        // The check didn't finish: Setup carries on without it.
        state.older = { found: false, games: [], open: [], app: null };
        state.step = 'agree';
        render();
        break;
      case 'choose': {
        const result = await api.chooseFolder();
        if (result.ok) {
          state.info.targetDir = result.targetDir;
          state.info.problem = result.problem && result.picked ? `${result.problem} (${result.picked})` : result.problem;
          render();
        }
        break;
      }
      case 'install': void install(); break;
      case 'launch': await api.launch(); break;
      default: break;
    }
  });

  api.onScanProgress?.((step) => { state.scanName = step.name; if (state.step === 'splash') render(); });
  render();
  const started = Date.now();
  // Taking long (a slow or sleeping drive): the splash says so, and once Setup itself is ready offers to carry on.
  setTimeout(() => { if (state.step === 'splash') { state.slowStart = true; render(); } }, 15_000);
  const info = api.info().then((result) => {
    if (result.ok) { state.info = result; if (state.slowStart && state.step === 'splash') render(); }
    return result;
  });
  Promise.all([info, scanOlder()]).then(([result]) => {
    // Let the splash show briefly, then move on (unless the user already carried on without the older check).
    setTimeout(() => {
      if (state.step !== 'splash') return;
      if (!result.ok) { state.error = result.error; state.step = 'failed'; } else { state.info = result; state.step = 'agree'; }
      render();
    }, Math.max(0, 1400 - (Date.now() - started)));
  });
})();
