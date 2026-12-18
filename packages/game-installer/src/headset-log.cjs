'use strict';

// What the headset view wrote in one game (OptiShade\\View.log), in short. Nothing is guessed: what isn't in it is null.

const fs = require('node:fs/promises');
const path = require('node:path');
const { t } = require('@optishade/i18n');

const MOST = 256 * 1024;

// The check of the eyes' pictures, as it ended.
function checkText(text) {
  const done = /Check done: (\d+) pictures copied, (\d+) left out, (\d+) failed(?:, ([^;\r\n]{1,100}))?; ([\d.]+) ms of the card each/.exec(text);
  if (done) return Number(done[1]) > 0 && Number(done[3]) === 0 ? t('eye copies work ({ms} ms)', { ms: done[5] }) : t('eye copies: {result}', { result: done[4] || t('some failed') });
  if (/check of the eyes' pictures is left out/.test(text)) return t('eye check left out this time');
  if (/check of the eyes' pictures needs DirectX 12/.test(text)) return t('eye check needs DirectX 12');
  return null;
}

// Whether the look reached the headset.
function lookText(text) {
  const why = /The look isn't shown in the headset: ([^\r\n]{1,120}?)\. The game's own/.exec(text);
  if (why) return t('look not shown: {reason}', { reason: why[1] });
  if (/The look is left out of the headset this time/.test(text)) return t('look left out this time');
  const frames = [...text.matchAll(/(?:the look: in|The look was shown in) (\d+) frames of (\d+)/g)].at(-1);
  if (!frames) return null;
  const share = Number(frames[2]) > 0 ? Math.round((Number(frames[1]) / Number(frames[2])) * 100) : 0;
  return t('look in {share} of the frames', { share: `${share}%` });
}

// Whether pictures were made for it.
function framesText(text) {
  const why = /No frames are made in the headset: ([^\r\n]{1,120}?)\. The game's own/.exec(text);
  if (why) return t('no frames made: {reason}', { reason: why[1] });
  if (/No frames are made this time/.test(text)) return t('frames left out this time');
  const last = [...text.matchAll(/frames in the headset: (\d+) made, (\d+) of the game's, (\d+) shown again/g)].at(-1);
  return last ? t("frames: {made} made and {game} of the game's a second", { made: (Number(last[1]) / 10).toFixed(0), game: (Number(last[2]) / 10).toFixed(0) }) : null;
}

/**
 * @param {string} exeDir the game's folder
 * @returns {Promise<null|{at: string, runtime: string|null, graphics: string|null, eyes: string|null, fps: number|null, depth: boolean, check: string|null, look: string|null, frames: string|null}>}
 */
async function readHeadsetLog(exeDir) {
  const file = path.join(exeDir, 'OptiShade', 'View.log');
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size, mtime } = await handle.stat();
    const bytes = Buffer.alloc(Math.min(size, MOST));
    await handle.read(bytes, 0, bytes.length, 0);
    const text = bytes.toString('utf8');
    const found = (pattern) => pattern.exec(text)?.[1]?.trim() || null;
    const rates = [...text.matchAll(/Last 10 seconds: ([\d.]+) frames a second/g)];
    return {
      at: mtime.toISOString(),
      runtime: found(/ {2}Runtime: ([^\r\n]{1,80})/),
      graphics: found(/ {2}Session: ([^,\r\n]{1,40}), result 0/),
      // The size the game gives each eye, from the frames themselves.
      eyes: found(/view 0: chain \d+ layer \d+ at -?\d+,-?\d+ (\d+x\d+)/),
      fps: rates.length ? Number(rates.at(-1)[1]) : null,
      depth: /view 0: [^\r\n]*, depth /.test(text),
      check: checkText(text),
      look: lookText(text),
      frames: framesText(text),
    };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

module.exports = { readHeadsetLog };
