// Performance page: for each game OptiShade is in, the in-game benchmark's last result (Best settings for this PC on
// the menu's Neural rendering page) and a way to ask for a run the next time the game starts. The benchmark runs
// inside the game, where the game's frames can be measured. Exposes window.OptiShadePerformanceView for renderer.js.
(function definePerformanceView() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  // Marks text for translation where it's written; it's translated where shown.
  const N_ = (text) => text;

  const GOALS = [
    { id: 0, name: N_('Best look'), help: N_('The best picture that costs at most about a third of your frame rate.') },
    { id: 1, name: N_('Balanced'), help: N_('A great picture that costs at most about a fifth of your frame rate, with graphics memory to spare.') },
    { id: 2, name: N_('Light'), help: N_('The least power and graphics memory that still looks good.') },
  ];

  /** "2 passes, full size, every second frame", as the in-game menu says it. */
  function describe(setting) {
    const parts = [tn('{count} pass', '{count} passes', setting.passes || 1)];
    parts.push(setting.scale >= 0.995 ? t('full size') : t('model at {percent}%', { percent: Math.round((setting.scale || 1) * 100) }));
    if (setting.half) parts.push(t('every second frame'));
    if (setting.turns) parts.push(t('passes take turns'));
    if (setting.before) parts.push(t('before upscaling'));
    return parts.join(', ');
  }

  /** A setting in everyday words: a short name, and what it does to the picture and the frame rate. */
  function plain(setting) {
    const passes = setting.passes || 1;
    const smaller = (setting.scale || 1) < 0.995;
    const name = passes > 1 ? tn('Stronger: {count} pass', 'Stronger: {count} passes', passes)
      : setting.before ? t('Before upscaling')
        : smaller ? t('Smaller picture ({percent}%)', { percent: Math.round((setting.scale || 1) * 100) })
          : t('Standard');
    const what = [];
    if (passes > 1) what.push(tn('The model goes over the picture {count} time for a stronger look.', 'The model goes over the picture {count} times for a stronger look.', passes));
    if (setting.turns) what.push(t('The passes take turns, one each frame, so together they cost about one.'));
    if (setting.half) what.push(t('The model runs every second frame, and the frame between reuses its result.'));
    if (setting.before) what.push(t('The model works on the picture before DLSS enlarges it: faster, with a little less fine detail.'));
    if (smaller) what.push(t('The model works on a smaller copy of the picture and enlarges its result: faster, a little softer.'));
    if (!what.length) what.push(t('The model goes over the full picture once, after DLSS. The usual setting.'));
    return { name, what: what.join(' ') };
  }

  /** "39 FPS" (and watts when they could be read), with what it costs next to the game without neural rendering. */
  function numbers(setting, base) {
    const fps = `${t('{fps} FPS', { fps: setting.fps })}${setting.watts > 0 ? ` · ${setting.watts} W` : ''}`;
    const lost = base && base.fps > 0 && setting !== base ? Math.round((1 - setting.fps / base.fps) * 100) : null;
    const cost = lost === null ? '' : lost <= 0 ? t('No frames lost') : t('{percent}% fewer frames', { percent: lost });
    return `<span class="os-perf-numbers"><strong>${escapeHtml(fps)}</strong>${cost ? `<small>${escapeHtml(cost)}</small>` : ''}</span>`;
  }

  /** Graphics memory, said once for the whole run: it is the game's own use on the card, not the benchmark's size. */
  function memoryLine(r, vramGb) {
    const used = [r.base, r.chosen, ...r.tried].map((item) => item.mb).filter((mb) => mb > 0);
    if (!used.length) return '';
    const gb = (mb) => (mb / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 });
    const low = Math.min(...used), high = Math.max(...used);
    const range = Math.abs(high - low) < 103 ? gb(high) : `${gb(low)}–${gb(high)}`;
    const line = vramGb ? t('Graphics memory in use while measuring: {range} GB of your card\'s {total} GB.', { range, total: vramGb }) : t('Graphics memory in use while measuring: {range} GB.', { range });
    return `<p class="os-perf-note">${escapeHtml(line)} ${th('That is the whole game on your graphics card, not space on your drive. It rises as the game loads more, so small differences between settings don\'t matter.')}</p>`;
  }

  function when(text) {
    const date = text ? new Date(text) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  }

  function result(game, vramGb) {
    const r = game.result;
    if (!r) return `<p class="os-perf-none">${th('No benchmark yet. Run one in the game once you\'re flying: OptiShade menu, Performance, Best settings for this PC.')}</p>`;
    const goal = GOALS.find((item) => item.id === r.goal);
    const status = r.kept === true ? `<span class="loader-chip success">${th('Kept')}</span>`
      : r.kept === false ? `<span class="loader-chip">${th('You went back to your own settings')}</span>`
        : `<span class="loader-chip warning">${th('Not kept yet: open the menu in the game to keep it')}</span>`;
    return `<div class="os-perf-result">
        <div class="os-perf-meta"><span>${escapeHtml(when(r.when))}${goal ? ` · ${th('Goal: {goal}', { goal: th(goal.name) })}` : ''}</span>${status}</div>
        <div class="setting-row"><div><strong>${th('Without neural rendering')}</strong><p>${th('Your game as it is: what each setting is measured against.')}</p></div>${numbers(r.base, null)}</div>
        <div class="setting-row os-perf-chosen"><div><strong>${escapeHtml(plain(r.chosen).name)} <span class="loader-chip success">${th('Picked for you')}</span></strong><p>${escapeHtml(plain(r.chosen).what)}</p></div>${numbers(r.chosen, r.base)}</div>
        ${r.tried.filter((item) => describe(item) !== describe(r.chosen)).length ? `<p class="os-perf-also">${th('Also tried')}</p>` : ''}
        ${r.tried.filter((item) => describe(item) !== describe(r.chosen)).map((item) => `<div class="setting-row os-perf-tried"><div><strong>${escapeHtml(plain(item).name)}</strong><p>${escapeHtml(plain(item).what)}</p></div>${numbers(item, r.base)}</div>`).join('')}
        ${memoryLine(r, vramGb)}
        ${r.cpuBound ? `<p class="os-perf-note">${th('This game waits on the processor, not the graphics card, so the full model costs almost no frames.')}</p>` : ''}
      </div>`;
  }

  // Started in the game, by the player, once they're in a flight: only then is the right thing on screen.
  function howToRun(game) {
    if (!game.neural) return `<p class="os-perf-note">${th('Neural rendering isn\'t in this game. Add it from the game\'s page (Update or change).')}</p>`;
    return `<div class="setting-row"><div><strong>${th('Run it in the game')}</strong><p>${th('Once you\'re in a flight or a drive, open the OptiShade menu, go to Performance and press Start under Best settings for this PC. Neural rendering needs to be on.')}</p></div></div>`;
  }

  function page(state, { pageIntro, vramGb = null }) {
    const intro = pageIntro(t('Neural rendering'), t('Performance'), t('The best neural rendering settings for your PC: more frames, less power and graphics memory, still a great picture. Optional: nothing runs unless you ask.'));
    if (state.error) return `${intro}<div class="notice-card"><span class="notice-icon">!</span><div><strong>${th('Couldn\'t read your games')}</strong><p>${escapeHtml(state.error)}</p></div></div>`;
    if (!state.games) return `${intro}<p class="os-perf-none">${th('Looking at your games…')}</p>`;
    if (!state.games.length) return `${intro}<div class="notice-card"><span class="notice-icon">ⓘ</span><div><strong>${th('No games with OptiShade yet')}</strong><p>${th('Install OptiShade in a game from the Library first.')}</p></div></div>`;
    const cards = state.games.map((game) => `<article class="surface-card os-perf-game"><div class="surface-head"><div><h3>${escapeHtml(game.name)}</h3>${game.result ? `<p>${th('Last benchmark')}</p>` : ''}</div></div>
        ${result(game, vramGb)}
        ${howToRun(game)}
      </article>`).join('');
    return `${intro}
      <div class="os-perf-how"><p>${th('The benchmark runs in the game for about two minutes. It measures your frame rate without neural rendering, then with each setting, and picks the best one for your goal. Nothing changes until you keep it in the game\'s menu.')}</p>
      <button class="button secondary" data-action="performance-refresh">${th('Look again')}</button></div>
      <div class="settings-grid">${cards}</div>`;
  }

  window.OptiShadePerformanceView = { page, describe };
})();
