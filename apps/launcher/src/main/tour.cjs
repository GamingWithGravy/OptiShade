'use strict';

// Developer-only: opens every launcher page (and a game's page, its tabs and the light theme) and saves a
// screenshot of each into a folder, so a design change can be seen and compared. Runs only from source, with
// --tour=<folder>; a packaged OptiShade never has it. Nothing is clicked that changes a game: only navigation.

const fs = require('node:fs/promises');
const path = require('node:path');

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runTour(window, folder) {
  await fs.mkdir(folder, { recursive: true });
  const js = (code) => window.webContents.executeJavaScript(code, true);
  // Text wider than its box (a longer language), written to clipped.txt beside the pictures. Game names may shorten
  // with "…" by design, so the games shelf and game tiles are left out.
  const FIND_CLIPPED = `(() => {
    const out = [];
    for (const el of document.querySelectorAll('#pageView *, #primaryNav *, .os-topbar *, dialog *')) {
      if (el.closest('.os-shelf, .os-tile, .os-need, .os-shelf-row, .game-hero-title, .visually-hidden')) continue;
      const own = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
      if (!own || !el.offsetParent) continue;
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2 && getComputedStyle(el).overflow === 'hidden') {
        // Shortened with "…" on purpose (long names and versions) is listed apart from text that is cut off.
        const shortened = getComputedStyle(el).textOverflow === 'ellipsis';
        out.push((shortened ? 'shortened ' : 'CLIPPED ') + (el.className || el.tagName) + ': ' + el.textContent.trim().slice(0, 80));
      }
    }
    return out;
  })()`;
  const shot = async (name) => {
    await pause(900);
    const image = await window.webContents.capturePage();
    await fs.writeFile(path.join(folder, `${name}.png`), image.toPNG());
    const clipped = await js(FIND_CLIPPED).catch(() => []);
    if (clipped.length) await fs.appendFile(path.join(folder, 'clipped.txt'), `${name}\n${clipped.map((line) => `  ${line}`).join('\n')}\n`);
  };
  await pause(4000);
  const pages = await js("[...new Set([...document.querySelectorAll('#primaryNav [data-page], nav [data-page]')].map((b) => b.dataset.page))]");
  let index = 0;
  for (const page of pages) {
    await js(`document.querySelector('[data-page="${page}"]')?.click()`);
    // Clean up measures the caches when it opens (several GB can take a few seconds).
    if (page === 'cleanup') await pause(8000);
    await shot(`${String(++index).padStart(2, '0')}-${page}`);
  }
  // A game's own page and its tabs, when the library has one.
  await js("document.querySelector('[data-page=\"library\"]')?.click()");
  await pause(700);
  const opened = await js("(() => { const card = document.querySelector('[data-action=\"library-select\"], [data-action=\"game-open\"]'); if (!card) return false; card.click(); return true; })()");
  if (opened) {
    await shot(`${String(++index).padStart(2, '0')}-game`);
    const tabs = await js("[...document.querySelectorAll('[data-tab]')].map((b) => b.dataset.tab)");
    for (const tab of tabs) {
      await js(`document.querySelector('[data-tab="${tab}"]')?.click()`);
      await shot(`${String(++index).padStart(2, '0')}-game-${tab}`);
    }
  }
  // The other theme, on the home page.
  await js("document.querySelector('[data-page=\"home\"]')?.click(); document.querySelector('[data-action=\"toggle-theme\"]')?.click()");
  await shot(`${String(++index).padStart(2, '0')}-home-other-theme`);
  await js("document.querySelector('[data-action=\"toggle-theme\"]')?.click()");
  // Pearl, the light theme, on Settings and Home; then back to the theme it had.
  const was = await js('document.documentElement.dataset.theme');
  await js("document.querySelector('[data-page=\"settings\"]')?.click()");
  await pause(500);
  await js("document.querySelector('[data-action=\"set-theme\"][data-id=\"pearl\"]')?.click()");
  await shot(`${String(++index).padStart(2, '0')}-settings-pearl`);
  await js("document.querySelector('[data-page=\"home\"]')?.click()");
  await shot(`${String(++index).padStart(2, '0')}-home-pearl`);
  await js("document.querySelector('[data-page=\"settings\"]')?.click()");
  await pause(500);
  await js(`document.querySelector('[data-action="set-theme"][data-id="${was}"]')?.click()`);
  return index;
}

// Developer-only: a first-time user's walk through the launcher with the real mouse, catching frames in the
// middle of each animation (named with the milliseconds since the click), plus any console errors.
async function runWalk(window, folder) {
  await fs.mkdir(folder, { recursive: true });
  const js = (code) => window.webContents.executeJavaScript(code, true);
  const errors = [];
  window.webContents.on('console-message', (...args) => {
    const detail = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : { level: args[1], message: args[2] };
    if (detail.level === 'error' || detail.level === 3) errors.push(String(detail.message));
  });
  let count = 0;
  const save = async (name) => {
    const image = await window.webContents.capturePage();
    await fs.writeFile(path.join(folder, `${String(++count).padStart(3, '0')}-${name}.png`), image.toPNG());
  };
  const where = (selector) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const hover = async (selector) => {
    const at = await where(selector);
    if (!at) return false;
    window.webContents.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
    return at;
  };
  // Click like a person, then catch frames as the change plays out.
  const click = async (name, selector, frames = [40, 140, 260, 420, 800]) => {
    const at = await hover(selector);
    if (!at) { errors.push(`walk: nothing at ${selector}`); return; }
    await pause(120);
    window.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    const start = Date.now();
    for (const at of frames) {
      const wait = at - (Date.now() - start);
      if (wait > 0) await pause(wait);
      await save(`${name}-${Date.now() - start}ms`);
    }
  };

  await pause(150);
  await save('open-0');
  await pause(350);
  await save('open-500');
  await pause(3500);
  await save('open-settled');

  await hover('.os-shelf-row:nth-of-type(3)');
  await pause(500);
  await save('hover-shelf-row');
  await click('rail-library', '#primaryNav [data-page="library"]');
  await click('rail-gallery-down', '#primaryNav [data-page="gallery"]');
  await click('rail-today-up', '#primaryNav [data-page="home"]');
  await click('shelf-open-game', '.os-shelf-row[data-id]', [40, 120, 220, 340, 500, 900]);
  await click('shelf-open-other-game', '.os-shelf-row[data-id]:not(.is-open)', [40, 140, 300, 600]);
  const id = await js("document.querySelector('.os-shelf-row.is-open')?.dataset.id || null");
  if (id && await js(`window.__osTourInstall(${JSON.stringify(id)})`)) {
    await pause(900);
    await save('game-with-tabs');
    for (const tab of ['parts', 'looks', 'keys', 'snapshots', 'overview']) {
      await click(`tab-${tab}`, `.manager-tab[data-id="${tab}"]`, [40, 120, 240, 420, 800]);
    }
  } else errors.push('walk: could not show a game with tabs');
  await hover('.os-stage .button.primary');
  await pause(450);
  await save('hover-primary-button');
  await click('rail-library-from-game', '#primaryNav [data-page="library"]');
  await click('library-row-open', '.game-card.real-game .game-art', [40, 140, 300, 600]);
  await click('today-from-game', '#primaryNav [data-page="home"]');
  await click('today-tile-open', '.os-tile-big .button, .os-tile-big [data-action="game-open"]', [40, 140, 300, 600]);
  // Impatient clicking: three pages in quick succession must still land cleanly.
  const rapid = [];
  for (const page of ['components', 'addons', 'settings']) {
    const at = await where(`#primaryNav [data-page="${page}"]`);
    window.webContents.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
    const hit = await js(`(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return e ? (e.closest('[data-page]')?.dataset.page || e.tagName) : null; })()`);
    window.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await pause(90);
    rapid.push({ clicked: page, hit, transition: await js('document.documentElement.dataset.move || null'), now: await js("document.querySelector('.os-rail-stop.is-here')?.dataset.page || null") });
  }
  await pause(1200);
  await save('rapid-clicks-settled');
  const stuck = await js("({ move: document.documentElement.dataset.move || null, page: document.querySelector('.os-crumb.is-last')?.textContent, here: document.querySelector('.os-rail-stop.is-here')?.dataset.page })");
  await fs.writeFile(path.join(folder, 'walk.json'), JSON.stringify({ errors, stuck, rapid }, null, 2));
  return count;
}

module.exports = { runTour, runWalk };
