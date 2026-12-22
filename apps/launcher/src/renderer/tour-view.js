// The launcher tour: on the first start, OptiShade offers a walk round the launcher. It dims the window, outlines one
// thing at a time and explains it. Part of it is done for real: the user picks a game and installs OptiShade into it
// through the usual review (Customise included); those steps let clicks through to the launcher and move on by
// themselves once the user has done what they ask. Everything else only opens pages. Esc ends it, the arrow keys and
// Enter move through the steps that explain, and it can be taken again from Settings or Help.
// Exposes window.OptiShadeTour for renderer.js.
(function defineTour() {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  // The window's translator (i18n.js); English, with {name} filled in, where there is none (the tests).
  const t = (text, params) => (typeof window.t === 'function'
    ? window.t(text, params)
    : String(text).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => (params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole)));
  // Marks text in the tables below; it is translated where it is drawn, with t(text, names()).
  const N_ = (text) => text;
  // The buttons, pages and keys the tour quotes, in the same words as the launcher shows them.
  const names = () => ({
    home: t('Home'), library: t('Library'), ready: t('Ready to install'), install: t('Install'), next: t('Next'),
    customise: t('Customise'), notNow: t('Not now'), play: t('Play'), keys: t('Keys'), snapshots: t('Snapshots'),
    uninstall: t('Uninstall'), update: t('Update or change'), check: t('Check files'), settings: t('Settings'), help: t('Help'),
    insert: 'Insert', find: 'Ctrl+K',
  });

  // What the launcher shows now, read from the page itself and from renderer.js (api.state()).
  function modalKind() {
    const modal = document.getElementById('modal');
    if (!modal?.open) return null;
    if (modal.querySelector('#installSteps')) return 'busy';
    if (modal.querySelector('[data-action="install-apply"]')) return 'review';
    if (modal.querySelector('.modal-actions [data-action="game-play"]') && modal.querySelector('.modal-actions [data-action="close-modal"]')) return 'ready';
    return 'other';
  }
  const customiseOpen = () => Boolean(document.querySelector('#modal .install-custom:not([hidden])'));

  // The steps. page: opens a launcher page. game: 'installed' opens the game being shown (the one just installed, or
  // one that already has OptiShade). tab: that game's tab. effectsTab: the Image Effects page's tab. target: what is
  // outlined; area: a page lit beside it. do: a step the user does (wait: done when it returns true; skip: where
  // "Skip this part" goes). free: the launcher can be used during the step (its hint says what), and Next moves on.
  // when: the step is left out when it returns false. then: where Next goes instead.
  const STEPS = Object.freeze([
    {
      id: 'welcome', page: 'home',
      title: N_('Welcome to the new OptiShade launcher'),
      text: N_('This takes a few minutes. You\'ll see where your games are, how to add OptiShade to one, and where everything else lives. On the way, you\'ll install it into a game you choose.'),
    },
    {
      id: 'rail', page: 'home', target: '.os-rail',
      title: N_('Every page, down the left'),
      text: N_('Each icon is a page. Point at one to see its name. The logo at the top always takes you back to {home}.'),
    },
    {
      id: 'today', page: 'home', target: '[data-page="home"].os-rail-stop', area: '#pageView',
      title: N_('Home'),
      text: N_('OptiShade opens here: games ready to go, anything that needs you, and your PC at a glance.'),
    },
    {
      id: 'shelf', page: 'home', target: '#gameShelf',
      title: N_('Your games'),
      text: N_('OptiShade finds the games on your PC by itself and keeps the ones it\'s in at the top. Use + to add a game it missed, the arrows to look again, and the search box to find one by name.'),
    },
    {
      id: 'pick', page: 'library', target: '#gameShelf', area: '#pageView',
      title: N_('Pick a game'),
      text: N_('Let\'s add OptiShade to a game. Click one you play, here on the left or in the {library}. Games marked "{ready}" are the easiest start.'),
      noGames: N_('OptiShade hasn\'t found any games yet. Press + at the top of this list to add one, then click it.'),
      // Opening a game, or pressing Install on it straight from the Library list, both carry on.
      do: { hint: N_('Click a game to carry on'), wait: (s) => Boolean(s.gameId) || modalKind() === 'review' },
      skip: (s) => (s.installedId ? 'tabs' : 'components'),
      then: (s) => (modalKind() === 'review' ? 'review' : s.gameInstalled ? 'tabs' : 'gamepage'),
    },
    {
      id: 'gamepage', target: '#pageView .game-hero', area: '#pageView',
      title: N_('The game\'s page'),
      text: N_('Everything about this game is here: what OptiShade can do in it on your graphics card, and the game folder it found. Nothing in the game has changed yet.'),
      when: () => modalKind() !== 'review',
    },
    {
      id: 'install', target: '#pageView .hero-actions .button.primary',
      title: N_('Install'),
      text: N_('Press {install}. You\'ll see a review first, and nothing goes into the game until you say so. If the button asks you something first, like which file starts the game, answer that, then install.'),
      reopened: N_('The review closed before anything was installed, so the game hasn\'t changed. Press {install} to open it again, or skip this part.'),
      do: { hint: N_('Press the button to carry on'), wait: () => modalKind() === 'review' },
      skip: (s) => (s.installedId ? 'tabs' : 'components'),
      when: () => modalKind() !== 'review',
    },
    {
      id: 'review', dock: true, target: '#modal .install-included', fallback: '#modal',
      title: N_('The review'),
      text: N_('This is what OptiShade will add to the game, picked for your graphics card: looks and effects, plus upscaling, neural rendering and frame generation where your card supports them.'),
      when: () => modalKind() === 'review',
    },
    {
      id: 'files', dock: true, target: '#modal .install-files', fallback: '#modal .install-totals',
      title: N_('Every file, before anything changes'),
      text: N_('Every file that goes into the game folder is listed here, and downloads show their size. Anything OptiShade replaces is backed up and put back if you remove it.'),
      free: { hint: N_('Open the list if you like, then press {next}') },
      when: () => modalKind() === 'review',
    },
    {
      id: 'customise-open', target: '#modal [data-action="install-customise"]',
      title: N_('Customise'),
      text: N_('Want to choose for yourself? Press {customise}.'),
      do: { hint: N_('Press {customise} to carry on'), wait: () => customiseOpen() },
      skip: 'install-go',
      when: () => modalKind() === 'review' && !customiseOpen(),
    },
    {
      id: 'customise', dock: true, target: '#modal .install-custom',
      title: N_('Your choices'),
      text: N_('Tick or untick any part: Image Effects and its starting looks, neural rendering, OptiMFG frame generation, NVIDIA\'s newest DLSS files, XeSS and FSR files, effect packs, and add-ons like GlassFix. Each one says what it does, and the review updates as you go. Happy with the picks? Press {next}.'),
      free: { hint: N_('Change your choices if you like, then press {next}') },
      when: () => modalKind() === 'review' && customiseOpen(),
    },
    {
      id: 'install-go', target: '#modal [data-action="install-apply"]',
      title: N_('Install it'),
      text: N_('Happy with it? Press {install}. OptiShade downloads what it needs (just once, more on that later), checks every file, then adds them to the game.'),
      do: { hint: N_('Press {install} to carry on'), wait: (s) => ['busy', 'ready'].includes(modalKind()) || s.gameInstalled },
      skip: (s) => (s.installedId ? 'tabs' : 'components'),
      when: () => modalKind() === 'review',
    },
    {
      id: 'installing', dock: true, target: '#modal',
      title: N_('Installing'),
      text: N_('Each step ticks off as it finishes. Keep the game closed until it\'s done. If a part can\'t be installed, you\'ll be told which one, and the rest still goes in.'),
      do: { hint: N_('Wait for it to finish'), wait: (s) => modalKind() === 'ready' || (s.gameInstalled && modalKind() !== 'busy') },
      skip: (s) => (s.installedId ? 'tabs' : 'components'),
      when: (s) => modalKind() === 'busy' || (!s.gameInstalled && modalKind() !== 'ready'),
    },
    {
      id: 'ready', dock: true, target: '#modal .modal-actions [data-action="close-modal"]', area: '#modal',
      title: N_('Ready to play'),
      text: N_('Done. This shows what\'s switched on and the keys to remember: {insert} opens OptiShade\'s menu in game. Press {notNow} and the tour will show you the game\'s page. You can play straight after.'),
      do: { hint: N_('Press {notNow} to carry on'), wait: () => modalKind() !== 'ready' },
      skip: 'tabs',
      when: () => modalKind() === 'ready',
    },
    {
      id: 'tabs', game: 'installed', tab: 'overview', target: '#pageView .manager-tabs',
      title: N_('Your game, with OptiShade'),
      text: N_('Once OptiShade is in a game, its page gets these tabs. Let\'s go through them.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'tab-overview', game: 'installed', tab: 'overview', target: '#pageView .os-tab-body',
      title: N_('Overview'),
      text: N_('What OptiShade is doing in this game, the folder and program it uses, and anything that needs a look. Press {play} to start the game from here.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'tab-parts', game: 'installed', tab: 'parts', target: '#pageView .os-tab-body',
      title: N_('Components'),
      text: N_('The parts in this game. Press Change components to add or remove some, and you\'ll see the review first.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'tab-looks', game: 'installed', tab: 'looks', target: '#pageView .os-tab-body',
      title: N_('Looks'),
      text: N_('This game\'s looks. Pick the one it starts with, add more, or bring in your own. You switch between them in game from the menu.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'tab-keys', game: 'installed', tab: 'keys', target: '#pageView .os-tab-body', mentions: ['keybinds'],
      title: N_('Keys'),
      text: N_('The keys for this game: open the menu, take a snapshot, switch looks and more. Change them here while the game is closed, or in game from the menu. The {keys} page on the left has them for every game.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'tab-snapshots', game: 'installed', tab: 'snapshots', target: '#pageView .os-tab-body', mentions: ['gallery'],
      title: N_('Snapshots'),
      text: N_('Pictures you take in this game with the snapshot key. The {snapshots} page on the left shows them for all your games.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'uninstall', game: 'installed', tab: 'overview', target: '#pageView [data-action="install-uninstall-review"]', area: '#pageView .hero-actions',
      title: N_('Taking it out again'),
      text: N_('{uninstall} removes OptiShade from this game and puts back everything it replaced. You\'ll see the list first. {update} opens the review again, and {check} makes sure nothing is missing or changed.'),
      when: (s) => Boolean(s.installedId),
    },
    {
      id: 'components', page: 'components', target: '[data-page="components"].os-rail-stop', area: '#pageView',
      title: N_('Components: downloaded once'),
      text: N_('Things like OptiMFG, the neural rendering model and NVIDIA\'s DLSS files are downloaded once and kept on your PC, then copied into each game you install OptiShade into. Here you can see what you have, how much space it takes, and update or remove any of it.'),
    },
    {
      id: 'looks', page: 'image-effects', effectsTab: 'presets', target: '[data-page="image-effects"].os-rail-stop', area: '#pageView',
      title: N_('Image Effects: looks'),
      text: N_('All your looks in one place: the ones OptiShade comes with, and your own. Pick the looks a game starts with, and import looks people send you.'),
    },
    {
      id: 'fx-library', page: 'image-effects', effectsTab: 'fx', target: '#pageView .manager-tabs', area: '#pageView',
      title: N_('The FX library'),
      text: N_('Looks are built from effect files. OptiShade downloads them once from their authors into one FX library on your PC, and every game with Image Effects shares it. This tab shows which effects each look needs and fetches any that are missing.'),
    },
    {
      id: 'addons', page: 'addons', target: '[data-page="addons"].os-rail-stop', area: '#pageView',
      title: N_('Add-ons'),
      text: N_('Extras from other authors that OptiShade installs and keeps up to date, like GlassFix and AtmosphereMod for Flight Simulator, plus add-on files of your own.'),
    },
    {
      id: 'updates', page: 'updates', target: '[data-page="updates"].os-rail-stop', area: '#pageView',
      title: N_('Updates'),
      text: N_('New versions of OptiShade and of the parts in your games. This icon lights up when something\'s ready. Changes to a game always go through the review first.'),
    },
    {
      id: 'driver', page: 'nvidia', target: '[data-page="nvidia"].os-rail-stop', area: '#pageView',
      title: N_('Your graphics card'),
      text: N_('Options for the card in this PC. NVIDIA: DLSS presets, a frame limit and power settings for each game, saved in NVIDIA\'s own driver. AMD and Intel: the upscaler OptiShade uses and what the game sees. Anything you change can be undone.'),
    },
    {
      id: 'settings', page: 'settings', target: '[data-page="settings"].os-rail-stop', area: '#pageView',
      title: N_('Settings'),
      text: N_('How the launcher looks, which page it opens on, update checks, and removing OptiShade from every game. You can take this tour again from here.'),
    },
    {
      id: 'performance', when: (s) => s.neuralPages !== false, page: 'performance', target: '[data-page="performance"].os-rail-stop', area: '#pageView',
      title: N_('Performance'),
      text: N_('Find the best neural rendering settings for your PC. You start the benchmark in the game, once you\'re flying; here you see each game\'s last result.'),
    },
    {
      id: 'cleanup', page: 'cleanup', target: '[data-page="cleanup"].os-rail-stop', area: '#pageView',
      title: N_('Clean up'),
      text: N_('Stutter, crashes or slow starts? Clear old shader caches and Microsoft Flight Simulator\'s caches here. Your settings and controls are never touched.'),
    },
    {
      id: 'help', page: 'support', target: '[data-page="support"].os-rail-stop', area: '#pageView',
      title: N_('Help'),
      text: N_('Something not right? Run the Troubleshooter. It checks every game OptiShade is in and saves a report on your PC that you can share if you need help.'),
    },
    {
      id: 'finish', page: 'home',
      title: N_('You\'re all set'),
      text: N_('Start your game and press {insert} to open OptiShade\'s menu. Looks, frame generation, neural rendering and settings are all there. In the launcher, {find} finds any page or game.'),
    },
  ]);

  const LABELS = Object.freeze({
    next: N_('Next'), back: N_('Back'), skip: N_('Skip tour'), skipPart: N_('Skip this part'), done: N_('Finish'), count: N_('{step} of {total}'),
    promptTitle: N_('New launcher'),
    promptText: N_('Want a quick tour of the new launcher? You\'ll install OptiShade into a game on the way.'),
    promptYes: N_('Show me around'), promptNo: N_('Not now'),
    promptNote: N_('You can take the tour any time from {settings} or {help}.'),
  });

  let active = null; // { index, api, root, timer, lastRect, observer }

  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';
  const stepIndex = (id) => STEPS.findIndex((step) => step.id === id);
  // The steps that happen inside the install review.
  const REVIEW_STEPS = ['review', 'files', 'customise-open', 'customise', 'install-go'];
  const resolve = (value, s) => (typeof value === 'function' ? value(s) : value);

  function rectOf(selector) {
    if (!selector) return null;
    const element = document.querySelector(selector);
    if (!element) return null;
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return null;
    // Only the part that can be seen: a long list in a scrolling window (the install review's choices or files) is
    // cut to that window, so the outline never runs past it.
    let left = box.left;
    let top = box.top;
    let right = box.right;
    let bottom = box.bottom;
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
      const clip = parent.getBoundingClientRect();
      left = Math.max(left, clip.left);
      top = Math.max(top, clip.top);
      right = Math.min(right, clip.right);
      bottom = Math.min(bottom, clip.bottom);
    }
    // The install window's own button bar stays over the list's bottom: the outline stops above it.
    const bar = element.closest('#modal') && !element.closest('.modal-actions') ? document.querySelector('#modal .modal-actions') : null;
    if (bar) {
      const edge = bar.getBoundingClientRect();
      if (edge.height > 0 && edge.top < bottom && edge.bottom >= bottom - 1) bottom = Math.max(top, edge.top);
    }
    if (right - left < 2 || bottom - top < 2) return { left, top, width: 0, height: 0, element };
    return { left, top, width: right - left, height: bottom - top, element };
  }

  // The outline: a little bigger than the thing, kept inside the window.
  function frame(box) {
    const pad = 6;
    const left = Math.max(4, box.left - pad);
    const top = Math.max(4, box.top - pad);
    const right = Math.min(window.innerWidth - 4, box.left + box.width + pad);
    const bottom = Math.min(window.innerHeight - 4, box.top + box.height + pad);
    return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }

  // The card: beside the outline where there's room (right, then left, below, above), else over its lower right.
  // Beside the install window (right, then left), level with its top; on a narrow screen, the window's lower right
  // corner. It doesn't move as the window's content scrolls.
  function dockCard(card, modal) {
    const gap = 16;
    const margin = 12;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const top = Math.min(Math.max(margin, modal.top + 24), vh - ch - margin);
    if (modal.left + modal.width + gap + cw + margin <= vw) return { left: modal.left + modal.width + gap, top, side: 'dock-right' };
    if (modal.left - gap - cw - margin >= 0) return { left: modal.left - gap - cw, top, side: 'dock-left' };
    return { left: vw - cw - margin, top: vh - ch - margin, side: 'dock-corner' };
  }

  function placeCard(card, box, low = false) {
    const gap = 16;
    const margin = 12;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!box) return { left: (vw - cw) / 2, top: (vh - ch) / 2, side: 'middle' };
    const clampTop = (top) => Math.min(Math.max(margin, top), vh - ch - margin);
    const clampLeft = (left) => Math.min(Math.max(margin, left), vw - cw - margin);
    // A rail icon whose page is shown: beside the rail at the bottom, over the games list, so the page stays clear.
    if (low && box.left + box.width + gap + cw + margin <= vw && box.width < 120) return { left: box.left + box.width + gap, top: vh - ch - 20, side: 'right-low' };
    const level = box.height > vh * 0.5 ? box.top + 60 : box.top + box.height / 2 - ch / 2;
    if (box.left + box.width + gap + cw + margin <= vw) return { left: box.left + box.width + gap, top: clampTop(level), side: 'right' };
    if (box.left - gap - cw - margin >= 0) return { left: box.left - gap - cw, top: clampTop(level), side: 'left' };
    if (box.top + box.height + gap + ch + margin <= vh) return { left: clampLeft(box.left + box.width / 2 - cw / 2), top: box.top + box.height + gap, side: 'below' };
    if (box.top - gap - ch - margin >= 0) return { left: clampLeft(box.left + box.width / 2 - cw / 2), top: box.top - gap - ch, side: 'above' };
    return { left: clampLeft(box.left + box.width - cw - 24), top: clampTop(box.top + box.height - ch - 24), side: 'inside' };
  }

  function stepText(step, s) {
    if (step.noGames && !s.hasGames) return step.noGames;
    if (step.reopened && active?.reopen) return step.reopened;
    return step.text;
  }

  // The tour sits in the launcher's open pop-up while there is one (pop-ups are drawn above everything else), and
  // goes back to the page when it closes. Called often: a pop-up redrawn loses it.
  function home() {
    if (!active) return;
    const modal = document.getElementById('modal');
    const host = modal?.open ? modal : document.body;
    if (active.root.parentNode !== host) {
      const focused = active.root.contains(document.activeElement);
      host.appendChild(active.root);
      if (focused || !STEPS[active.index].do) active.root.querySelector('[data-tour="next"]:not([hidden])')?.focus({ preventScroll: true });
    }
  }

  function draw() {
    if (!active) return;
    const s = active.api.state();
    const step = STEPS[active.index];
    const root = active.root;
    const last = active.index === STEPS.length - 1;
    const doing = Boolean(step.do);
    // The launcher can be used during this step: one the user does, or one they're free to (Customise).
    const open = doing || Boolean(step.free);
    const card = root.querySelector('.os-tour-card');
    root.classList.toggle('is-doing', open);
    card.querySelector('.os-tour-count').textContent = t(LABELS.count, { step: active.index + 1, total: STEPS.length });
    card.querySelector('.os-tour-title').textContent = t(step.title);
    card.querySelector('.os-tour-text').textContent = t(stepText(step, s), names());
    const hint = card.querySelector('.os-tour-hint');
    hint.hidden = !open;
    hint.textContent = doing ? t(step.do.hint, names()) : step.free ? t(step.free.hint, names()) : '';
    // Back never goes into a step that has been done (it would only move on again).
    const previous = previousIndex(active.index, s);
    card.querySelector('[data-tour="back"]').hidden = previous < 0 || Boolean(STEPS[previous].do) || doing;
    const next = card.querySelector('[data-tour="next"]');
    next.hidden = doing;
    next.textContent = last ? t(LABELS.done) : t(LABELS.next);
    card.querySelector('[data-tour="part"]').hidden = !doing;
    card.querySelector('[data-tour="skip"]').hidden = last;
    card.querySelector('.os-tour-dots').innerHTML = STEPS.map((_, i) => `<i class="${i === active.index ? 'is-on' : i < active.index ? 'is-past' : ''}"></i>`).join('');
    home();
    const target = document.querySelector(step.target) || (step.fallback && document.querySelector(step.fallback));
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    position(true);
    if (!doing) next.focus({ preventScroll: true });
  }

  // Keeps the outline and the card on their thing as things move, and moves on when a step the user does is done.
  function position(force = false) {
    if (!active) return;
    home();
    const step = STEPS[active.index];
    if (step.do && !active.moving) {
      const s = active.api.state();
      if (step.do.wait(s)) { forward(s); return; }
    }
    // The review closed before installing (Cancel, Esc, a click away): back to Install on the game's page, saying so,
    // instead of skipping ahead.
    if (REVIEW_STEPS.includes(step.id) && !active.moving) {
      const s = active.api.state();
      if (modalKind() === 'review' && s.gameId) active.reviewGameId = s.gameId;
      if (modalKind() === null && !s.gameInstalled) {
        active.reopen = true;
        if (active.reviewGameId) active.api.openGame(active.reviewGameId, 'overview');
        go(stepIndex('install'), 1);
        return;
      }
    }
    // A step the launcher could be used in that no longer applies (Install pressed while customising, say): the
    // tour catches up.
    if (step.free && step.when && !active.moving) {
      const s = active.api.state();
      if (!step.when(s)) { go(active.index + 1, 1); return; }
    }
    const outline = active.root.querySelector('.os-tour-hole');
    const card = active.root.querySelector('.os-tour-card');
    const target = rectOf(step.target) || rectOf(step.fallback);
    const area = rectOf(step.area);
    const key = JSON.stringify([target && [target.left, target.top, target.width, target.height], area && [area.left, area.top, area.width, area.height], window.innerWidth, window.innerHeight, active.index, card.offsetHeight]);
    if (!force && key === active.lastRect) return;
    active.lastRect = key;
    // The dimming: the whole window, with the outlined thing clear and a page beside it only lightly dimmed.
    const svg = active.root.querySelector('.os-tour-dim');
    svg.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
    const setRect = (name, box) => {
      const rect = svg.querySelector(`[data-cut="${name}"]`);
      if (!box) { rect.setAttribute('width', '0'); rect.setAttribute('height', '0'); return; }
      for (const [k, value] of Object.entries({ x: box.left, y: box.top, width: box.width, height: box.height })) rect.setAttribute(k, String(Math.round(value)));
    };
    setRect('area', area ? frame(area) : null);
    // Scrolled out of view (inside the install window, say): no outline until it's back.
    const seen = target ? frame(target) : null;
    const shown = seen && seen.width > 12 && seen.height > 12 ? seen : null;
    if (shown) {
      Object.assign(outline.style, { left: `${shown.left}px`, top: `${shown.top}px`, width: `${shown.width}px`, height: `${shown.height}px` });
      outline.hidden = false;
      setRect('target', shown);
    } else {
      outline.hidden = true;
      setRect('target', null);
    }
    // Steps about the install window keep the card beside the window, still, whatever is scrolled inside it.
    const modal = step.dock ? rectOf('#modal') : null;
    const place = modal ? dockCard(card, modal) : placeCard(card, shown, Boolean(area));
    card.dataset.side = place.side;
    Object.assign(card.style, { left: `${Math.round(place.left)}px`, top: `${Math.round(place.top)}px` });
  }

  function previousIndex(index, s) {
    for (let i = index - 1; i >= 0; i -= 1) if (!STEPS[i].when || STEPS[i].when(s)) return i;
    return -1;
  }

  // The next step to show from `index` on, going `by` (1 or -1), leaving out the ones that don't apply now.
  function settle(index, by, s) {
    let i = index;
    while (i >= 0 && i < STEPS.length && STEPS[i].when && !STEPS[i].when(s)) i += by;
    return i;
  }

  function forward(s = active.api.state()) {
    const step = STEPS[active.index];
    const jump = step.then ? resolve(step.then, s) : null;
    go(jump ? stepIndex(jump) : active.index + 1, 1);
  }

  function go(index, by = 1) {
    if (!active) return;
    const s = active.api.state();
    const at = settle(index, by, s);
    if (at < 0) return;
    if (at >= STEPS.length) { finish(); return; }
    active.index = at;
    active.moving = true;
    if (STEPS[at].id !== 'install') active.reopen = false;
    const step = STEPS[at];
    // A page that fails to draw never stops the tour: the step is still shown.
    try {
      if (step.page) active.api.openPage(step.page);
      if (step.game === 'installed') active.api.openGame(s.gameInstalled ? s.gameId : s.installedId, step.tab || 'overview');
      if (step.effectsTab) active.api.setEffectsTab(step.effectsTab);
    } catch (error) {
      console.error('tour: the page could not be opened', error);
    }
    active.root.querySelector('.os-tour-card').classList.add('is-moving');
    setTimeout(() => {
      if (!active) return;
      active.moving = false;
      draw();
      active.root.querySelector('.os-tour-card').classList.remove('is-moving');
    }, reducedMotion() ? 0 : 260);
  }

  function finish() {
    if (!active) return;
    const { api, root, timer, observer } = active;
    clearInterval(timer);
    observer?.disconnect();
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey, true);
    active = null;
    root.classList.add('is-leaving');
    setTimeout(() => root.remove(), reducedMotion() ? 0 : 180);
    api.done();
  }

  function onResize() { position(true); }

  function onKey(event) {
    if (!active) return;
    const doing = Boolean(STEPS[active.index].do);
    // While the user does a step (or is free to use the launcher), their keys go to it (a pop-up's own Esc included).
    if ((doing || STEPS[active.index].free) && !active.root.contains(event.target)) return;
    // Otherwise the launcher's keys (Ctrl+K and the rest) wait; Enter and Space still press the card's buttons.
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); finish(); return; }
    if (doing) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); forward(); return; }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const back = previousIndex(active.index, active.api.state());
      if (back >= 0 && !STEPS[back].do) go(back, -1);
      return;
    }
    if (event.key === 'Tab') {
      const buttons = [...active.root.querySelectorAll('.os-tour-card button:not([hidden])')];
      const at = buttons.indexOf(document.activeElement);
      event.preventDefault();
      buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    }
  }

  /**
   * Starts the tour.
   * @param {{openPage: (id: string) => void, openGame: (id: string, tab: string) => void, setEffectsTab: (tab: string) => void,
   *   state: () => {page: string, gameId: string|null, gameInstalled: boolean, installedId: string|null, hasGames: boolean},
   *   done: () => void}} api
   */
  function start(api) {
    if (active) return;
    const root = document.createElement('div');
    root.className = 'os-tour';
    root.innerHTML = `
      <svg class="os-tour-dim" aria-hidden="true" preserveAspectRatio="none">
        <defs><mask id="osTourMask" maskUnits="userSpaceOnUse">
          <rect x="0" y="0" width="100%" height="100%" fill="#fff"></rect>
          <rect data-cut="area" rx="22" fill="#5a5a5a" width="0" height="0"></rect>
          <rect data-cut="target" rx="14" fill="#000" width="0" height="0"></rect>
        </mask></defs>
        <rect class="os-tour-shade" x="0" y="0" width="100%" height="100%" mask="url(#osTourMask)"></rect>
      </svg>
      <div class="os-tour-hole" hidden></div>
      <section class="os-tour-card" role="dialog" aria-labelledby="osTourTitle" aria-describedby="osTourText">
        <div class="os-tour-top"><span class="os-tour-count"></span><div class="os-tour-dots" aria-hidden="true"></div></div>
        <h2 class="os-tour-title" id="osTourTitle"></h2>
        <p class="os-tour-text" id="osTourText" aria-live="polite"></p>
        <p class="os-tour-hint" hidden></p>
        <div class="os-tour-actions">
          <button class="os-tour-skip" type="button" data-tour="skip">${escapeHtml(t(LABELS.skip))}</button>
          <span class="os-tour-gap"></span>
          <button class="button secondary" type="button" data-tour="part" hidden>${escapeHtml(t(LABELS.skipPart))}</button>
          <button class="button secondary" type="button" data-tour="back">${escapeHtml(t(LABELS.back))}</button>
          <button class="button primary" type="button" data-tour="next">${escapeHtml(t(LABELS.next))}</button>
        </div>
      </section>`;
    // While a step explains, clicks on the launcher behind wait; only the card's buttons work. While the user does a
    // step, clicks go through (the card's own still work).
    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tour]');
      if (!active) return;
      if (!button) { if (!STEPS[active.index].do && !STEPS[active.index].free) event.stopPropagation(); return; }
      event.stopPropagation();
      const s = active.api.state();
      if (button.dataset.tour === 'next') forward(s);
      else if (button.dataset.tour === 'back') go(previousIndex(active.index, s), -1);
      else if (button.dataset.tour === 'part') go(stepIndex(resolve(STEPS[active.index].skip, s)), 1);
      else if (button.dataset.tour === 'skip') finish();
    });
    document.body.appendChild(root);
    active = { index: 0, api, root, timer: setInterval(() => position(), 200), lastRect: null, moving: false };
    // A pop-up redrawn takes the tour out of it: put it straight back.
    const modal = document.getElementById('modal');
    if (modal && typeof MutationObserver === 'function') {
      active.observer = new MutationObserver(() => home());
      active.observer.observe(modal, { childList: true });
    }
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => root.classList.add('is-in'));
    go(0);
  }

  // The first-start question, as the launcher's own pop-up.
  function promptMarkup() {
    return {
      title: t(LABELS.promptTitle),
      text: t(LABELS.promptText),
      body: `<p class="install-footnote">${escapeHtml(t(LABELS.promptNote, names()))}</p>`,
      actions: `<button class="button secondary" data-action="tour-later">${escapeHtml(t(LABELS.promptNo))}</button><button class="button primary" data-action="tour-start">${escapeHtml(t(LABELS.promptYes))}</button>`,
    };
  }

  window.OptiShadeTour = Object.freeze({ start, promptMarkup, isRunning: () => Boolean(active), STEPS, LABELS });
})();
