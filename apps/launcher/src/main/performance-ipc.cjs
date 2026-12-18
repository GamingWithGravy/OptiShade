'use strict';

// Performance page: the in-game benchmark's last result for each game OptiShade is in (the menu writes
// OptiShade\OptiShadeBenchmark.json). The benchmark runs inside the game, started by the player on the menu's
// Performance page once they're in a flight: only there can the right frames be measured.

const fs = require('node:fs/promises');
const path = require('node:path');

const num = (value, low, high) => (Number.isFinite(Number(value)) ? Math.max(low, Math.min(high, Number(value))) : null);

// What the menu wrote, checked field by field: the window only ever sees numbers and true/false.
function cleanSetting(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    passes: num(item.passes, 1, 5), scale: num(item.scale, 0.1, 1), half: item.half === true, before: item.before === true, turns: item.turns === true,
    fps: num(item.fps, 0, 10000), watts: num(item.watts, -1, 5000), mb: num(item.mb, -1, 1 << 20),
  };
}

function cleanResult(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return null;
  const chosen = cleanSetting(raw.chosen);
  if (!chosen) return null;
  const when = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(String(raw.when)) ? String(raw.when) : null;
  return {
    when, goal: num(raw.goal, 0, 2), kept: raw.kept === true ? true : raw.kept === false ? false : null, cpuBound: raw.cpuBound === true,
    base: cleanSetting({ ...raw.base, passes: 1, scale: 1 }), chosen,
    tried: (Array.isArray(raw.tried) ? raw.tried : []).slice(0, 16).map(cleanSetting).filter(Boolean),
  };
}

function registerPerformanceHandlers({ installer, library, requireTrustedRenderer }) {
  const { ipcMain } = require('electron');
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (event, payload) => {
      requireTrustedRenderer(event);
      try {
        return { ok: true, ...(await handler(payload || {})) };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    });
  };

  async function exeDirOf(game) {
    const receipt = await installer.readReceipt(game.installKey).catch(() => null);
    return receipt?.exeDir || null;
  }


  // Every game OptiShade is in: whether it has neural rendering, the last result and whether a run is asked for.
  handle('performance:list', async () => {
    const planned = await library.getPlanned();
    const games = [];
    for (const game of (planned?.games || []).filter((item) => item.installed)) {
      const exeDir = await exeDirOf(game);
      if (!exeDir) continue;
      const file = path.join(exeDir, 'OptiShade', 'OptiShadeBenchmark.json');
      const stat = await fs.stat(file).catch(() => null);
      const result = stat?.isFile() && stat.size < 64 * 1024 ? cleanResult(await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null)) : null;
      games.push({
        id: game.id,
        name: game.name,
        neural: Boolean(game.installed?.dlss5),
        result,
      });
    }
    return { games };
  });
}

module.exports = { registerPerformanceHandlers, cleanResult };
