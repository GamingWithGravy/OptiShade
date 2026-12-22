'use strict';

// The component library: one copy of each component on this PC, for every game, like the effects library. A component
// is downloaded, updated and removed here without any game; games get their own copy when a part is added to them and
// keep it whatever happens here. Parts OptiShade builds itself come with OptiShade.
//
// Only OptiShade's own download folders are ever touched, and only the ones listed for that component.

const fs = require('node:fs/promises');
const path = require('node:path');
const { remove: steadyRemove } = require('./steady-fs.cjs');
const framegen = require('./framegen-runtime.cjs');
const cockpit = require('./cockpit-addon.cjs');
const atmosphere = require('./atmosphere.cjs');
const addonUpdates = require('./addon-updates.cjs');
const upscalers = require('./upscaler-libraries.cjs');
const nvidia = require('./nvidia-runtime.cjs');
const neural = require('./neural-model.cjs');
const compat = require('./dlssg-compat.cjs');
const toneMapper = require('./tone-mapper.cjs');
const { t } = require('@optishade/i18n');
const { hashFile } = nvidia;

const MB = 1024 * 1024;

async function sizeOf(target) {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat || stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  const entries = await fs.readdir(target).catch(() => []);
  let sum = 0;
  for (const name of entries) sum += await sizeOf(path.join(target, name));
  return sum;
}

async function foldersIn(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

/**
 * @param {{runtimesDir: string, fetchedRuntimesDir: string, updateStateFile?: string|null, series?: () => number|null,
 *   parts?: object}} options series: the RTX series of the chosen card; parts: stand-ins for tests
 */
function createComponentStore({ runtimesDir, fetchedRuntimesDir, updateStateFile = null, series = () => null, parts = {} }) {
  const use = { framegen, cockpit, atmosphere, upscalers, nvidia, neural, compat, toneMapper, ...parts };
  const at = (...names) => path.join(fetchedRuntimesDir, ...names);
  const releasesFor = (id) => (updateStateFile ? addonUpdates.releasesFor(id, updateStateFile) : Promise.resolve(undefined));

  // Deletes one of OptiShade's own download folders (or files) and nothing a link leads to.
  async function clear(...names) {
    const target = at(...names);
    const inside = path.relative(path.resolve(fetchedRuntimesDir), path.resolve(target));
    if (!names.length || !inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(t("Only OptiShade's own downloads can be removed."));
    let here = path.resolve(fetchedRuntimesDir);
    for (const name of inside.split(path.sep)) {
      here = path.join(here, name);
      const stat = await fs.lstat(here).catch(() => null);
      if (!stat) return;
      if (stat.isSymbolicLink()) throw new Error(t("{file} is a link, so it isn't removed.", { file: here }));
    }
    await steadyRemove(target, { recursive: true, force: true });
  }

  // Versions of a component beside the one this OptiShade uses.
  const older = async (folder, now, pattern = /./) => (await foldersIn(at(folder))).filter((name) => name !== now && pattern.test(name));

  const simple = ({ folder, version, label, ready, ensure, downloadMb, pattern, when = () => true }) => ({
    when,
    async read() {
      const old = await older(folder, version, pattern);
      const have = await ready();
      const bytes = have ? await sizeOf(at(folder, version)) : 0;
      let oldBytes = 0;
      for (const name of old) oldBytes += await sizeOf(at(folder, name));
      return { state: have ? 'ready' : old.length ? 'update' : 'missing', version: label, bytes, oldBytes, downloadMb: have ? 0 : downloadMb() };
    },
    async download(onStep) {
      await ensure(onStep);
      for (const name of await older(folder, version, pattern)) await clear(folder, name);
    },
    async remove() {
      await clear(folder, version);
      for (const name of await older(folder, version, pattern)) await clear(folder, name);
    },
  });

  const FRAMEGEN_FILE = ['framegen-runtime', '64', 'OptiMFG.asi'];
  const historyFile = at('framegen-runtime', 'history.json');
  const readHistory = async () => JSON.parse(await fs.readFile(historyFile, 'utf8').catch(() => '{}'));
  const model = () => use.neural.modelFor(series());
  const withStreamline = () => (series() || 0) >= 40;

  // OptiMFG is one component on every card: its engine on RTX 20 and 30 is the community package (the same OptiMFG card,
  // download and removal), elsewhere the unlocker.
  const rtx2030 = () => [20, 30].includes(series());
  const compatEngine = simple({
    folder: 'dlssg-compat', version: use.compat.DLSSG_COMPAT.version, label: use.compat.DLSSG_COMPAT.version, downloadMb: () => 139,
    ready: () => use.compat.hasDlssgCompat(fetchedRuntimesDir), ensure: (onStep) => use.compat.ensureDlssgCompat({ fetchedRuntimesDir, onStep }),
  });
  const unlockerEngine = {
      async read() {
        if (await use.framegen.framegenVersionOf(path.join(runtimesDir, ...FRAMEGEN_FILE)).catch(() => null)) return { state: 'included', version: use.framegen.FRAMEGEN_RELEASES[0].version, bytes: 0 };
        const have = await use.framegen.framegenVersionOf(at(...FRAMEGEN_FILE)).catch(() => null);
        const newest = use.framegen.FRAMEGEN_RELEASES[0].version;
        const history = await readHistory().catch(() => ({}));
        // A release antivirus took away isn't offered as an update.
        const blocked = (history.removed || []).some((item) => item?.version === newest);
        const newer = have && !blocked && addonUpdates.compareVersions(newest, have) > 0;
        return { state: !have ? 'missing' : newer ? 'update' : 'ready', version: have || newest, latest: newer ? newest : null, bytes: have ? await sizeOf(at(...FRAMEGEN_FILE)) : 0, downloadMb: have && !newer ? 0 : 5 };
      },
      async download() {
        const file = at(...FRAMEGEN_FILE);
        const { state } = await this.read();
        if (state !== 'update') { await use.framegen.ensureFramegenRuntime({ runtimesDir, fetchedRuntimesDir }); return; }
        // The one that works stays until the newer one is here and checked.
        const kept = `${file}.kept`;
        await fs.rename(file, kept);
        try {
          const history = await readHistory().catch(() => ({}));
          await fs.writeFile(historyFile, `${JSON.stringify({ ...history, fetched: null }, null, 2)}\n`);
          await use.framegen.ensureFramegenRuntime({ runtimesDir, fetchedRuntimesDir, releases: use.framegen.FRAMEGEN_RELEASES.slice(0, 1) });
          await fs.rm(kept, { force: true });
        } catch (error) {
          await fs.rm(file, { force: true }).catch(() => {});
          await fs.rename(kept, file);
          throw error;
        }
      },
      async remove() {
        await clear(...FRAMEGEN_FILE);
        // Removed by the user, not by antivirus.
        const history = await readHistory().catch(() => ({}));
        await fs.mkdir(path.dirname(historyFile), { recursive: true });
        await fs.writeFile(historyFile, `${JSON.stringify({ ...history, fetched: null }, null, 2)}\n`);
      },
  };

  const items = {
    optimfg: {
      read: () => (rtx2030() ? compatEngine : unlockerEngine).read(),
      download: (onStep) => (rtx2030() ? compatEngine : unlockerEngine).download(onStep),
      remove: () => (rtx2030() ? compatEngine : unlockerEngine).remove(),
    },
    upscalers: simple({
      folder: 'upscaler-libraries', version: use.upscalers.UPSCALER_LIBRARIES.version, label: use.upscalers.UPSCALER_LIBRARIES.label, downloadMb: () => 260,
      ready: () => use.upscalers.hasUpscalerLibraries(fetchedRuntimesDir), ensure: (onStep) => use.upscalers.ensureUpscalerLibraries({ fetchedRuntimesDir, onStep }),
    }),
    nvidia: simple({
      // Only NVIDIA's pinned versions: other releases and files the user picked are in folders of their own.
      folder: 'nvidia', version: path.basename(use.nvidia.nvidiaFolder(fetchedRuntimesDir)), label: `DLSS ${use.nvidia.NVIDIA_VERSION.dlss}`, pattern: /^v\d[\d.]*$/,
      downloadMb: () => (withStreamline() ? 390 : 110),
      ready: async () => { const state = await use.nvidia.readNvidiaRuntime(fetchedRuntimesDir); return state.dlssReady && (!withStreamline() || state.streamlineReady); },
      ensure: (onStep) => use.nvidia.ensureNvidiaRuntime({ fetchedRuntimesDir, streamline: withStreamline(), onStep }),
      when: () => Boolean(series()),
    }),
    neural: {
      when: () => Boolean(model()),
      async read() {
        const now = model();
        const file = use.neural.neuralModelPath(fetchedRuntimesDir, now);
        const own = path.resolve(file).startsWith(path.resolve(at('neural-model')) + path.sep);
        const have = (await hashFile(file)) === now.sha256;
        let oldBytes = 0;
        for (const name of await older('neural-model', own ? now.id : null)) oldBytes += await sizeOf(at('neural-model', name));
        return { state: have ? (own ? 'ready' : 'included') : 'missing', version: now.version || now.label, bytes: have && own ? await sizeOf(at('neural-model', now.id)) : 0, oldBytes, downloadMb: have ? 0 : Math.round((now.archive?.bytes || 0) / MB), downloadable: Boolean(now.archive) };
      },
      async download(onStep) {
        const now = model();
        await use.neural.ensureNeuralModel({ fetchedRuntimesDir, model: now, onStep });
        await items.neural.clean();
      },
      // Copies of models that aren't used any more (an earlier card, or one that now comes with OptiShade).
      async clean() {
        const file = use.neural.neuralModelPath(fetchedRuntimesDir, model());
        const own = path.resolve(file).startsWith(path.resolve(at('neural-model')) + path.sep);
        for (const name of await older('neural-model', own ? model().id : null)) await clear('neural-model', name);
      },
      async remove() {
        for (const name of await foldersIn(at('neural-model'))) await clear('neural-model', name);
      },
    },
    glassFix: {
      async read() {
        const file = at('glass-cockpit-fix', use.cockpit.COCKPIT_ADDON_FILE);
        const sha = await hashFile(file);
        const have = sha ? await addonUpdates.installedVersion('glassFix', sha, { stateFile: updateStateFile, fetchedRuntimesDir }) : null;
        const newest = (await releasesFor('glassFix'))?.[0]?.version || null;
        const newer = have && newest && addonUpdates.compareVersions(newest, have) > 0;
        return { state: !have ? 'missing' : newer ? 'update' : 'ready', version: have || newest, latest: newer ? newest : null, bytes: have ? await sizeOf(file) : 0, downloadMb: have && !newer ? 0 : 2 };
      },
      async download() { await use.cockpit.ensureCockpitAddon({ fetchedRuntimesDir, releases: await releasesFor('glassFix') }); },
      async remove() { await clear('glass-cockpit-fix', use.cockpit.COCKPIT_ADDON_FILE); },
    },
    atmosphere: {
      async read() {
        const newest = (await releasesFor('atmosphere'))?.[0]?.version || null;
        const have = [];
        for (const name of await foldersIn(at('atmosphere-mod'))) if (await fs.stat(at('atmosphere-mod', name, 'verified.json')).catch(() => null)) have.push(name);
        have.sort(addonUpdates.compareVersions);
        const best = have.at(-1) || null;
        const newer = best && newest && addonUpdates.compareVersions(newest, best) > 0;
        return { state: !best ? 'missing' : newer ? 'update' : 'ready', version: best || newest, latest: newer ? newest : null, bytes: best ? await sizeOf(at('atmosphere-mod')) : 0, downloadMb: best && !newer ? 0 : 21 };
      },
      async download(onStep) {
        const release = await use.atmosphere.ensureAtmosphereRelease({ fetchedRuntimesDir, releases: await releasesFor('atmosphere'), onStep });
        for (const name of await older('atmosphere-mod', release.version)) if (await fs.stat(at('atmosphere-mod', name, 'verified.json')).catch(() => null)) await clear('atmosphere-mod', name);
      },
      // The release folders only: what it set up in the sim is recorded beside them.
      async remove() { for (const name of await foldersIn(at('atmosphere-mod'))) if (await fs.stat(at('atmosphere-mod', name, 'verified.json')).catch(() => null)) await clear('atmosphere-mod', name); },
    },
    // FS24 Native Tonemapper: the author's official release, checked and unpacked once on this PC (the same folder the
    // install takes it from), like the other components.
    toneMapper: {
      async read() {
        const newest = (await releasesFor('toneMapper'))?.[0]?.version || null;
        const have = [];
        for (const name of await foldersIn(at('fs24-tonemapper'))) if (await fs.stat(at('fs24-tonemapper', name, 'verified.json')).catch(() => null)) have.push(name);
        have.sort(addonUpdates.compareVersions);
        const best = have.at(-1) || null;
        const newer = best && newest && addonUpdates.compareVersions(newest, best) > 0;
        return { state: !best ? 'missing' : newer ? 'update' : 'ready', version: best || newest, latest: newer ? newest : null, bytes: best ? await sizeOf(at('fs24-tonemapper')) : 0, downloadMb: best && !newer ? 0 : 1 };
      },
      async download(onStep) {
        const release = await use.toneMapper.ensureToneMapperRelease({ fetchedRuntimesDir, releases: await releasesFor('toneMapper'), onStep });
        for (const name of await older('fs24-tonemapper', release.version)) if (await fs.stat(at('fs24-tonemapper', name, 'verified.json')).catch(() => null)) await clear('fs24-tonemapper', name);
      },
      // The release folders only: games that have it keep theirs.
      async remove() { for (const name of await foldersIn(at('fs24-tonemapper'))) if (await fs.stat(at('fs24-tonemapper', name, 'verified.json')).catch(() => null)) await clear('fs24-tonemapper', name); },
    },
  };

  const item = (id) => {
    const found = Object.hasOwn(items, id) ? items[id] : null;
    if (!found) throw new Error(t('No such component.'));
    if (found.when && !found.when()) throw new Error(t("This component isn't for your graphics card."));
    return found;
  };

  return {
    /** Every component this PC can use: {id, state: 'included'|'ready'|'update'|'missing', version, latest, bytes, oldBytes, downloadMb}. */
    async list() {
      const out = [];
      for (const [id, one] of Object.entries(items)) {
        if (one.when && !one.when()) continue;
        try {
          out.push({ id, latest: null, oldBytes: 0, downloadMb: 0, ...(await one.read()) });
        } catch (error) {
          out.push({ id, state: 'problem', version: null, latest: null, bytes: 0, oldBytes: 0, downloadMb: 0, problem: error.message });
        }
      }
      return out;
    },
    /** Downloads it, or replaces an older one. The old one is only removed when the new one is here and checked. */
    async download(id, onStep = () => {}) { await item(id).download(onStep); },
    /** Removes the download. Games that have the part keep theirs. */
    async remove(id) { await item(id).remove(); },
  };
}

module.exports = { createComponentStore };
