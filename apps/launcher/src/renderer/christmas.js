'use strict';

// The Christmas theme: colours, a string of lights, falling snow and ornaments, and a sleigh, laid over the player's own theme (christmas.css), which is
// never changed. It shows until LAST_DAY and then no more, even in a launcher that is never updated. To take it out
// of OptiShade: this file, christmas.css, assets/christmas and the "christmas" setting.

((root, factory) => {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OptiShadeChristmas = api;
})(typeof window === 'undefined' ? globalThis : window, (root) => {
  const LAST_DAY = Object.freeze({ year: 2027, month: 1, day: 6 });
  const BULBS = 22;

  /** Up to and including the last day, by this PC's own calendar. */
  function inSeason(now = new Date()) {
    return now < new Date(LAST_DAY.year, LAST_DAY.month - 1, LAST_DAY.day + 1);
  }

  function layer(className, count) {
    const holder = root.document.createElement('div');
    holder.className = className;
    holder.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < count; index += 1) holder.append(root.document.createElement('i'));
    return holder;
  }

  // ---- The snow: small dots, snowflakes, baubles, hats, stockings and snowballs from ornaments.png ----
  const STAGE = { width: 1920, height: 1080, edge: 84 };
  const TILE = 128;
  const LOOP_MS = 60_000;
  const FRAME_MS = 1000 / 30;
  const TURN = Math.PI * 2;
  // tiles: places in the sheet (none: a dot); sides: kept to the left and right, off the middle of the text.
  const KINDS = [
    { count: 80, tiles: [], opacity: [0.35, 0.8], size: [0.8, 2.8], fast: 0.16 },
    { count: 14, tiles: [0, 1], opacity: [0.6, 0.8], size: [0.5, 1.02], fast: 0.06 },
    { count: 10, tiles: [2, 3, 4], opacity: [0.7, 0.8], size: [0.8, 1.3], sides: true },
    { count: 5, tiles: [5], opacity: [0.7, 0.8], size: [0.85, 1.3], sides: true },
    { count: 5, tiles: [6, 7], opacity: [0.7, 0.8], size: [0.84, 1.25], sides: true },
    { count: 6, tiles: [8], opacity: [0.6, 0.75], size: [0.7, 1.2], sides: true },
    { count: 8, tiles: [9], opacity: [0.4, 0.65], size: [0.58, 1.1] },
  ];
  function flakes(random = Math.random) {
    const between = ([low, high]) => low + random() * (high - low);
    return KINDS.flatMap((kind) => Array.from({ length: kind.count }, (_, index) => ({
      x: kind.sides ? STAGE.width / 2 + (index % 2 ? 1 : -1) * (425 + random() * 475) : random() * STAGE.width,
      phase: (index + random()) / kind.count,
      drift: 12 + random() * 47,
      wave: random() * TURN,
      angle: (random() - 0.5) * 0.8,
      swing: 0.09 + random() * 0.29,
      turns: random() < (kind.fast || 0) ? 2 : 1,
      opacity: between(kind.opacity),
      size: between(kind.size),
      tile: kind.tiles.length ? kind.tiles[index % kind.tiles.length] : null,
    })));
  }

  let snow = null;
  function drawSnow(time) {
    const { canvas, pen, sheets, all } = snow;
    const density = Math.min(root.devicePixelRatio || 1, 2);
    const width = Math.round(canvas.clientWidth * density);
    const height = Math.round(canvas.clientHeight * density);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const pale = root.document.documentElement.dataset.theme === 'pearl';
    const scale = Math.max(0.5 * density, Math.min(width / STAGE.width, height / STAGE.height));
    pen.resetTransform();
    pen.clearRect(0, 0, width, height);
    for (const item of all) {
      const sway = TURN * (time / LOOP_MS * item.turns + item.phase) + item.wave;
      const fallen = time / LOOP_MS * item.turns + item.phase + Math.sin(sway) * 0.045;
      const y = (fallen - Math.floor(fallen)) * (STAGE.height + STAGE.edge * 2) - STAGE.edge;
      pen.setTransform(scale, 0, 0, scale, (item.x + Math.sin(sway) * item.drift) * width / STAGE.width, y * height / STAGE.height);
      pen.globalAlpha = item.opacity;
      if (item.tile === null) {
        pen.fillStyle = pale ? '#8fadcf' : '#f3faff';
        pen.beginPath();
        pen.arc(0, 0, item.size, 0, TURN);
        pen.fill();
      } else {
        pen.rotate(item.angle + Math.sin(sway) * item.swing);
        const size = 64 * item.size;
        pen.drawImage(pale ? sheets.pale : sheets.usual, item.tile * TILE, 0, TILE, TILE, -size / 2, -size / 2, size, size);
      }
    }
  }
  // White snowflakes and sparkles can't be seen on the light theme: the same sheet with those in blue.
  function paleSheet(sheet) {
    const copy = root.document.createElement('canvas');
    copy.width = sheet.naturalWidth;
    copy.height = sheet.naturalHeight;
    const pen = copy.getContext('2d');
    pen.drawImage(sheet, 0, 0);
    pen.globalCompositeOperation = 'source-atop';
    pen.fillStyle = '#6f93c0';
    for (const tile of [0, 1, 9]) pen.fillRect(tile * TILE, 0, TILE, TILE);
    return copy;
  }

  // It moves only while the launcher is in front and motion is on, so it costs a running game nothing.
  const moving = () => root.document.documentElement.dataset.motion === 'on' && root.document.hasFocus() && !root.document.hidden
    && !root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tick(now) {
    if (!snow) return;
    if (!moving()) { snow.running = false; return; }
    root.requestAnimationFrame(tick);
    const passed = now - snow.last;
    if (passed < FRAME_MS - 2) return;
    // After a pause it goes on from where it was.
    snow.time += Math.min(passed, 100);
    snow.last = now;
    drawSnow(snow.time);
  }
  function wake() {
    if (!snow?.sheets || snow.running) return;
    if (moving()) { snow.running = true; snow.last = root.performance.now(); root.requestAnimationFrame(tick); } else drawSnow(snow.time);
  }
  function startSnow(stage) {
    const canvas = root.document.createElement('canvas');
    canvas.className = 'christmas-snow';
    canvas.setAttribute('aria-hidden', 'true');
    stage.append(canvas);
    // While it rests, a window of another size gets the same picture drawn again, not stretched.
    new root.ResizeObserver(() => { if (snow?.canvas === canvas && snow.sheets && !snow.running) drawSnow(snow.time); }).observe(canvas);
    const made = { canvas, pen: canvas.getContext('2d'), all: flakes(), sheets: null, time: Math.random() * LOOP_MS, last: 0, running: false };
    snow = made;
    const sheet = new root.Image();
    sheet.src = '../assets/christmas/ornaments.png';
    sheet.decode().then(() => { if (snow !== made) return; made.sheets = { usual: sheet, pale: paleSheet(sheet) }; wake(); }, () => {});
  }

  // ---- The sleigh, on Home, in the open space beside the heading: it goes with the page, and flies along as it scrolls ----
  const SLEIGH = { tops: [34, 8], width: 212, height: 62, gap: 28 };

  /** The widest free stretch between what is taken, as [from, to]; null when the sleigh doesn't fit. */
  function openSpace(taken, left, right, need = SLEIGH.width) {
    let best = null;
    let from = left;
    for (const [start, end] of [...taken, [right, right]].sort((a, b) => a[0] - b[0])) {
      if (start - from >= need && (!best || start - from > best[1] - best[0])) best = [from, start];
      from = Math.max(from, end);
    }
    return best;
  }
  /** Where text, buttons and pictures are between two heights. Only what reaches that strip is looked into. */
  function takenIn(element, top, bottom, gap, found = []) {
    for (const node of element.childNodes) {
      if (node.nodeType === 3 && node.data.trim()) {
        const range = root.document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) if (box.bottom > top && box.top < bottom) found.push([box.left - gap, box.right + gap]);
      } else if (node.nodeType === 1) {
        const box = node.getBoundingClientRect();
        if (!box.width || box.bottom <= top || box.top >= bottom) continue;
        if (node.matches('button, a, input, select, img, svg, canvas, video')) found.push([box.left - gap, box.right + gap]);
        else takenIn(node, top, bottom, gap, found);
      }
    }
    return found;
  }

  function startSleigh(stage) {
    const page = root.document.getElementById('mainContent');
    const view = root.document.getElementById('pageView');
    if (!page || !view) return;
    const sky = root.document.createElement('div');
    sky.className = 'christmas-sky';
    sky.setAttribute('aria-hidden', 'true');
    const sleigh = root.document.createElement('div');
    sleigh.className = 'christmas-sleigh';
    sleigh.style.visibility = 'hidden'; // until its space is found
    for (const part of ['sleigh', 'reindeer', 'reindeer lead']) { const piece = root.document.createElement('i'); piece.className = part; sleigh.append(piece); }
    sky.append(sleigh);
    stage.append(sky);
    let before = page.scrollTop;
    let height = SLEIGH.tops[0];
    const atHome = () => root.document.documentElement.dataset.showing === 'home';
    const fly = () => {
      if (!atHome()) return;
      const now = page.scrollTop;
      if (now < 1) sleigh.classList.remove('back'); // back where it rests, it turns round again
      else if (Math.abs(now - before) > 2) sleigh.classList.toggle('back', now < before);
      before = now;
      // Across its space by the time it has gone up with the page.
      sleigh.style.transform = `translateY(${-now}px)`;
      sleigh.style.setProperty('--fly', Math.min(1, now / (height + SLEIGH.height)).toFixed(3));
    };
    const place = () => {
      const area = page.getBoundingClientRect();
      const box = view.getBoundingClientRect();
      // Text size zooms the whole window: one pixel of the styles is this many on the screen.
      sleigh.style.width = `${SLEIGH.width}px`;
      const zoom = sleigh.getBoundingClientRect().width / SLEIGH.width || 1;
      // Level with the heading where it fits, else a little higher, above the buttons.
      let space = null;
      for (const down of SLEIGH.tops) {
        const top = area.top + (down - page.scrollTop) * zoom;
        height = down;
        space = openSpace(takenIn(view, top, top + SLEIGH.height * zoom, SLEIGH.gap * zoom), box.left, box.right, SLEIGH.width * zoom);
        if (space) break;
      }
      sky.style.top = `${page.offsetTop}px`;
      if (space && sleigh.style.visibility === 'hidden' && root.document.documentElement.dataset.motion === 'on') sleigh.animate([{ opacity: 0 }, { opacity: 1 }], 500);
      sleigh.style.visibility = space ? '' : 'hidden';
      if (!space) return;
      sleigh.style.top = `${height}px`;
      sleigh.style.left = `${(space[0] - area.left) / zoom}px`;
      sleigh.style.width = `${(space[1] - space[0]) / zoom}px`;
    };
    // A page opened or drawn again, or a window of another size: its space is looked for again.
    let waiting = false;
    let redrawn = false;
    const again = () => {
      if (!sky.isConnected) { drawn.disconnect(); sized.disconnect(); page.removeEventListener('scroll', fly); return; }
      if (waiting) { redrawn = true; return; }
      waiting = true;
      redrawn = false;
      root.requestAnimationFrame(async () => {
        if (!atHome()) {
          // Away from Home it goes back to where it starts, so it doesn't fly in from anywhere next time.
          waiting = false;
          sleigh.style.visibility = 'hidden';
          sleigh.classList.remove('back');
          sleigh.style.setProperty('--fly', '0');
          before = 0;
          return;
        }
        // Measured once the page has stopped sliding in: before that, everything on it is somewhere else.
        const sliding = view.getAnimations({ subtree: true }).filter((item) => Number.isFinite(item.effect?.getComputedTiming().endTime));
        await Promise.race([Promise.allSettled(sliding.map((item) => item.finished)), new Promise((done) => { root.setTimeout(done, 1500); })]);
        waiting = false;
        if (atHome() && !redrawn) { place(); fly(); } else again();
      });
    };
    const drawn = new root.MutationObserver(again);
    const sized = new root.ResizeObserver(again);
    drawn.observe(view, { childList: true });
    sized.observe(view);
    page.addEventListener('scroll', fly, { passive: true });
    again();
  }

  let watching = false;
  function followFocus() {
    root.document.documentElement.dataset.christmasRest = root.document.hasFocus() ? 'off' : 'on';
    wake();
  }

  function show(wanted) {
    const page = root.document;
    const on = Boolean(wanted) && inSeason();
    if ((page.documentElement.dataset.christmas === 'on') === on) { wake(); return on; }
    if (!on) {
      delete page.documentElement.dataset.christmas;
      for (const part of page.querySelectorAll('.christmas-snow, .christmas-lights, .christmas-sky')) part.remove();
      snow = null;
      return on;
    }
    page.documentElement.dataset.christmas = 'on';
    const stage = page.querySelector('.os-stage');
    if (stage) {
      stage.append(layer('christmas-lights', BULBS));
      startSleigh(stage);
      startSnow(stage);
    }
    if (!watching) {
      watching = true;
      root.addEventListener('blur', followFocus);
      // Coming back: Windows can say it's in front before it counts as visible, or the other way round. So both are
      // followed, and looked at once more a moment later.
      const back = () => { followFocus(); root.setTimeout(followFocus, 300); };
      root.addEventListener('focus', back);
      page.addEventListener('visibilitychange', back);
    }
    followFocus();
    return on;
  }

  return Object.freeze({ LAST_DAY, inSeason, show, flakes, openSpace });
});
